/*! Open Historia Continuum — R2.35 country Stats worker kernel.
 * Pure deterministic preparation only. No DOM, React, canonical writes, or AI calls.
 */
import { toCountryName } from "../../runtime/ownerNames.js";
import { buildPolityIdentityIndex, resolvePolityIdentity } from "../../runtime/polityIdentity.js";
import {
  COUNTRY_STATS_POPULATION_CALIBRATION_VERSION,
  isCompleteCountryStatSheet,
  normalizeCountryStatSheet,
} from "../../runtime/countryStats.js";
import { gameDateDayNumber, parseGameDate } from "../../runtime/gameDates.js";
import { standardStatsPreviousSummary } from "../../runtime/countryStatsOwnership.js";
import { landAmount, landIn, landShares } from "../../runtime/dividedRegions.js";
import { regionOwnerName } from "./regionVocab.js";
import { STATS_DEMOGRAPHIC_TAGS, STATS_ECONOMIC_TAGS, eventConcernsTarget, eventHasAnyTag } from "./statsEventEvidence.js";

const normalizeString = (value) => String(value ?? "").trim();
const normalizeArray = (value) => (Array.isArray(value) ? value : []);

// Every token resolved here used to build the identity index again, reading
// every polity and every region's owner: one stats pass resolves hundreds of
// tokens, and a 7-day skip spent over 4 s of the worker in countOwnedRegions
// (2026-10-28). One index per world object, as diplomaticIdentityIndexOf does.
const statsIdentityIndexes = new WeakMap();
const statsIdentityIndexOf = (world) => {
  if (!world || typeof world !== "object") return null;
  let index = statsIdentityIndexes.get(world);
  if (!index) {
    index = buildPolityIdentityIndex(world);
    statsIdentityIndexes.set(world, index);
  }
  return index;
};

// The regions held in parts (runtime/dividedRegions.js landShares), read once per
// world object like the identity index: a stats pass goes over every country,
// and each counts its land from the same shares.
const statsLandByWorld = new WeakMap();
const statsLandOf = (world) => {
  if (!world || typeof world !== "object") return new Map();
  let land = statsLandByWorld.get(world);
  if (!land) {
    land = landShares(world, (regionId) => normalizeString(world.groupAreas?.[regionId]) || normalizeString(world.regionOwnershipOverrides?.[regionId]));
    statsLandByWorld.set(world, land);
  }
  return land;
};

// How much land a list of territory rows is: a row of a part counts its share.
const landOfRows = (regions) => normalizeArray(regions).reduce((sum, region) => sum + (Number.isFinite(region?.share) ? region.share : 1), 0);

const canonicalStatsPolity = (token, world) => {
  const text = normalizeString(token);
  if (!text) return "";
  const resolved = resolvePolityIdentity(text, world, {
    allowUnknown: true,
    requireActive: false,
    allowStockBase: true,
    identityIndex: statsIdentityIndexOf(world),
  });
  return normalizeString(resolved?.resolved) || toCountryName(text) || text;
};

const stableStatsHash = (value) => {
  let hash = 2166136261;
  const text = String(value ?? "");
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};


const STATS_MACRO_MAX_BUCKETS = 12;
const STATS_MACRO_TARGET_COMPONENTS = 30;
const STATS_MACRO_SAMPLE_NAMES = 10;
const STATS_MACRO_PARTIAL_SAMPLE_REGIONS = 4;
// At or below this many components the model splits a macro bucket between its
// components semantically; above it (large empires) the native weights do. On the
// built-in modern map the largest polities have 12 and 195 of 207 have one.
export const STATS_COMPONENT_SPLIT_MAX_COMPONENTS = 24;

const statsSphericalVector = (lng, lat) => {
  const lon = (Number(lng) || 0) * Math.PI / 180;
  const phi = (Number(lat) || 0) * Math.PI / 180;
  const cosPhi = Math.cos(phi);
  return [cosPhi * Math.cos(lon), cosPhi * Math.sin(lon), Math.sin(phi)];
};

const statsVectorDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const statsVectorNormalize = (value) => {
  const length = Math.hypot(value[0], value[1], value[2]) || 1;
  return [value[0] / length, value[1] / length, value[2] / length];
};
const statsVectorLngLat = (value) => {
  const unit = statsVectorNormalize(value);
  return {
    lng: Math.atan2(unit[1], unit[0]) * 180 / Math.PI,
    lat: Math.asin(Math.max(-1, Math.min(1, unit[2]))) * 180 / Math.PI,
  };
};

// A coordinate, or null when there is none. `Number(null)` is 0, and 0 is
// finite, so the old `Number.isFinite(Number(value))` test turned every region
// the map gave no point into a region AT 0°N 0°E: on the built-in maps, which
// carry no centroid property, that was all of them, and every macro bucket was
// described to the model as centred off the coast of West Africa.
const coordinateOrNull = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

// The outer ring's area-weighted centroid (planar lng/lat — regions are small),
// falling back to the mean of its vertices for a degenerate ring.
const ringCentroid = (ring) => {
  const points = normalizeArray(ring).filter((point) =>
    Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])));
  if (!points.length) return null;
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x0, y0] = points[index].map(Number);
    const [x1, y1] = points[(index + 1) % points.length].map(Number);
    const cross = x0 * y1 - x1 * y0;
    twiceArea += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(twiceArea) > 1e-12) {
    return { lng: cx / (3 * twiceArea), lat: cy / (3 * twiceArea), area: Math.abs(twiceArea) / 2 };
  }
  const sum = points.reduce((acc, point) => [acc[0] + Number(point[0]), acc[1] + Number(point[1])], [0, 0]);
  return { lng: sum[0] / points.length, lat: sum[1] / points.length, area: 0 };
};

/**
 * A point for a region the map gives only as a shape: the centroid of its
 * largest polygon's outer ring. The largest part rather than an average of all
 * parts, so an archipelago region sits on its main island and a region split at
 * the antimeridian is not averaged into the middle of the Pacific.
 */
export const geometryCentroid = (geometry) => {
  if (!geometry || typeof geometry !== "object") return null;
  if (geometry.type === "Point") {
    const lng = coordinateOrNull(geometry.coordinates?.[0]);
    const lat = coordinateOrNull(geometry.coordinates?.[1]);
    return lng === null || lat === null ? null : { lng, lat };
  }
  const polygons = geometry.type === "Polygon"
    ? [geometry.coordinates]
    : geometry.type === "MultiPolygon"
      ? normalizeArray(geometry.coordinates)
      : [];
  let best = null;
  for (const polygon of polygons) {
    const centroid = ringCentroid(normalizeArray(polygon)[0]);
    if (centroid && (!best || centroid.area > best.area)) best = centroid;
  }
  return best ? { lng: best.lng, lat: best.lat } : null;
};

// Every region of the map weighs the same in the plan. A region's weight was
// read from English words inside its imported tags and its author's type name
// ("capital", "urban", "desert", "island"), which a map tagged or typed in any
// other language never matched, and "capitalist" or "Desert Island Resort"
// matched wrongly; the map carries no structured density to read in their place.
// "there should be absolutely no keywording done in this game anywhere" (the
// owner, 2026-11-13).
const REGION_WEIGHT = 1;

const buildStatsMacroPlan = (plannedRows = []) => {
  const rows = normalizeArray(plannedRows)
    .map((row, index) => {
      const geography = normalizeString(row?.geography || row?.baseGeography);
      if (!geography) return null;
      const hasLng = row?.lng !== null && row?.lng !== undefined && row?.lng !== "";
      const hasLat = row?.lat !== null && row?.lat !== undefined && row?.lat !== "";
      const lng = Number(row?.lng);
      const lat = Number(row?.lat);
      const hasPoint = hasLng && hasLat && Number.isFinite(lng) && Number.isFinite(lat);
      const held = normalizeArray(row?.regions);
      return {
        sourceIndex: index,
        index: Number(row?.index) || index + 1,
        geography,
        // How much of this base geography the polity actually holds. The prompt
        // must say so: "Ukraine" alone reads as all of Ukraine (see macroMemberLabel).
        heldRegions: held.length,
        totalRegions: Math.max(held.length, Math.trunc(Number(row?.total) || 0)),
        sampleRegionNames: [...held]
          .sort((a, b) => (Number(b?.weight) || 1) - (Number(a?.weight) || 1) || normalizeString(a?.name).localeCompare(normalizeString(b?.name)))
          .slice(0, STATS_MACRO_PARTIAL_SAMPLE_REGIONS)
          .map((region) => normalizeString(region?.name))
          .filter(Boolean),
        located: hasPoint,
        lng: hasPoint ? lng : ((index * 137.508) % 360) - 180,
        lat: hasPoint ? lat : 0,
        weight: Math.max(0.1, Number(row?.weight) || 1),
        vector: statsSphericalVector(hasPoint ? lng : ((index * 137.508) % 360) - 180, hasPoint ? lat : 0),
        regionIds: normalizeArray(row?.regions).map((region) => normalizeString(region?.id)).filter(Boolean),
        adjacencyIds: normalizeArray(row?.regions).flatMap((region) => normalizeArray(region?.adjacencies).map(normalizeString)).filter(Boolean),
      };
    })
    .filter(Boolean);
  if (!rows.length) return [];

  // The golden-angle stand-in positions above keep a FEW unlocated rows from
  // collapsing onto one point among located ones. When the catalog has no points
  // at all (the main-thread fallback's catalog carries none), splitting on them
  // would group components by nothing but their list order — so keep each block
  // whole, which is what every such plan effectively got while missing points
  // were all read as 0°N 0°E.
  const anyLocated = rows.some((row) => row.located);

  const clusterSpatially = (subset, bucketCount) => {
    if (!subset.length) return [];
    const count = anyLocated ? Math.max(1, Math.min(bucketCount, subset.length)) : 1;
    if (count === 1) {
      const vector = subset.reduce((sum, row) => [
        sum[0] + row.vector[0] * row.weight,
        sum[1] + row.vector[1] * row.weight,
        sum[2] + row.vector[2] * row.weight,
      ], [0, 0, 0]);
      return [{ members: subset, ...statsVectorLngLat(vector) }];
    }

    const centers = [];
    let first = subset[0];
    for (const row of subset) {
      if (row.weight > first.weight || (row.weight === first.weight && row.geography.localeCompare(first.geography) < 0)) first = row;
    }
    centers.push(first.vector);
    while (centers.length < count) {
      let choice = null;
      let choiceScore = -Infinity;
      for (const row of subset) {
        let nearestDistance = Infinity;
        for (const center of centers) {
          const distance = 1 - Math.max(-1, Math.min(1, statsVectorDot(row.vector, center)));
          if (distance < nearestDistance) nearestDistance = distance;
        }
        const score = nearestDistance * Math.sqrt(row.weight);
        if (score > choiceScore || (score === choiceScore && row.geography.localeCompare(choice?.geography || "") < 0)) {
          choice = row;
          choiceScore = score;
        }
      }
      centers.push(choice?.vector || subset[centers.length % subset.length].vector);
    }

    let assignments = new Array(subset.length).fill(0);
    for (let iteration = 0; iteration < 5; iteration += 1) {
      assignments = subset.map((row) => {
        let best = 0;
        let bestDot = -Infinity;
        for (let centerIndex = 0; centerIndex < centers.length; centerIndex += 1) {
          const similarity = statsVectorDot(row.vector, centers[centerIndex]);
          if (similarity > bestDot) {
            bestDot = similarity;
            best = centerIndex;
          }
        }
        return best;
      });
      for (let centerIndex = 0; centerIndex < centers.length; centerIndex += 1) {
        const members = subset.filter((_, rowIndex) => assignments[rowIndex] === centerIndex);
        if (!members.length) continue;
        const vector = members.reduce((sum, row) => [
          sum[0] + row.vector[0] * row.weight,
          sum[1] + row.vector[1] * row.weight,
          sum[2] + row.vector[2] * row.weight,
        ], [0, 0, 0]);
        centers[centerIndex] = statsVectorNormalize(vector);
      }
    }
    return centers.map((center, centerIndex) => ({
      members: subset.filter((_, rowIndex) => assignments[rowIndex] === centerIndex),
      ...statsVectorLngLat(center),
    })).filter((bucket) => bucket.members.length);
  };

  // Preserve major disconnected territorial blocks before spatial clustering.
  // This prevents a nearby colony (e.g. North Africa) from being blended into the
  // metropole merely because a global k-means center falls across the sea.
  const rowByRegionId = new Map();
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    for (const id of rows[rowIndex].regionIds) rowByRegionId.set(id, rowIndex);
  }
  const graph = rows.map(() => new Set());
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    for (const adjacentId of rows[rowIndex].adjacencyIds) {
      const other = rowByRegionId.get(adjacentId);
      if (other == null || other === rowIndex) continue;
      graph[rowIndex].add(other);
      graph[other].add(rowIndex);
    }
  }
  const visited = new Set();
  const connected = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    if (visited.has(rowIndex)) continue;
    const queue = [rowIndex];
    visited.add(rowIndex);
    const memberIndexes = [];
    while (queue.length) {
      const current = queue.shift();
      memberIndexes.push(current);
      for (const next of graph[current]) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
      }
    }
    connected.push(memberIndexes.map((index) => rows[index]));
  }

  const majorCandidates = connected.filter((component) => component.length >= 4).sort((a, b) => b.length - a.length);
  const originalTinyRows = connected.filter((component) => component.length < 4).flat();
  const reserveForTiny = originalTinyRows.length || majorCandidates.length > STATS_MACRO_MAX_BUCKETS ? 1 : 0;
  const majorLimit = Math.max(0, STATS_MACRO_MAX_BUCKETS - reserveForTiny);
  const major = majorCandidates.slice(0, majorLimit);
  const tinyRows = [
    ...originalTinyRows,
    ...majorCandidates.slice(majorLimit).flat(),
  ];
  const baseDesired = Math.max(1, Math.min(STATS_MACRO_MAX_BUCKETS, Math.ceil(rows.length / STATS_MACRO_TARGET_COMPONENTS)));
  const tinyCapacity = Math.max(0, STATS_MACRO_MAX_BUCKETS - major.length);
  const tinyMinimum = tinyRows.length ? Math.min(tinyCapacity, 3, Math.ceil(tinyRows.length / 10)) : 0;
  const minimumForLandmasses = major.length + tinyMinimum;
  const desired = Math.max(1, Math.min(STATS_MACRO_MAX_BUCKETS, Math.max(baseDesired, minimumForLandmasses)));

  const allocations = major.map(() => 1);
  let tinyAllocation = tinyMinimum;
  let remaining = desired - allocations.reduce((sum, value) => sum + value, 0) - tinyAllocation;
  while (remaining > 0) {
    let bestType = "major";
    let bestIndex = -1;
    let bestPressure = tinyRows.length && tinyAllocation > 0 ? tinyRows.length / tinyAllocation : -1;
    for (let index = 0; index < major.length; index += 1) {
      const pressure = major[index].length / allocations[index];
      if (pressure > bestPressure) {
        bestPressure = pressure;
        bestIndex = index;
      }
    }
    if (bestIndex >= 0) allocations[bestIndex] += 1;
    else if (tinyRows.length) tinyAllocation += 1;
    else break;
    remaining -= 1;
  }

  const buckets = [];
  major.forEach((component, index) => buckets.push(...clusterSpatially(component, allocations[index])));
  if (tinyRows.length && tinyAllocation > 0) {
    buckets.push(...clusterSpatially(tinyRows, tinyAllocation));
  } else if (tinyRows.length && buckets.length) {
    // Pathological case with more major disconnected landmasses than the hard
    // macro cap: retain the cap and attach overflow rows to their nearest bucket.
    for (const row of tinyRows) {
      let nearest = buckets[0];
      let best = -Infinity;
      for (const bucket of buckets) {
        const center = statsSphericalVector(bucket.lng, bucket.lat);
        const similarity = statsVectorDot(row.vector, center);
        if (similarity > best) {
          best = similarity;
          nearest = bucket;
        }
      }
      nearest.members.push(row);
    }
  }
  if (!buckets.length) buckets.push(...clusterSpatially(rows, desired));

  buckets.sort((a, b) => b.lat - a.lat || a.lng - b.lng || a.members[0].geography.localeCompare(b.members[0].geography));
  // Members in the order the prompt lists them, numbered [C1]..[Cn] across the
  // whole plan: the id a per-component split row answers with.
  let componentNumber = 0;
  return buckets.map((bucket, index) => ({
    index: index + 1,
    ...bucket,
    members: orderMacroMembers(bucket.members).map((member) => ({ ...member, componentId: `C${(componentNumber += 1)}` })),
  }));
};

// A component is named by its base geography — the country its map regions
// originally belong to — which is only the whole story when the polity holds all
// of it. Russia holding Crimea is the component "Ukraine" with 16 of Ukraine's
// 144 regions, and a field report's model, shown just "Russia, Ukraine", added the
// whole of Ukraine: 143.5M + 45.4M = a 188.8M Russia. So every component says how
// much of it is held, and a partial one names what it is.
const macroMemberIsPartial = (member) =>
  Number(member?.totalRegions) > 0 && Number(member?.heldRegions) < Number(member?.totalRegions);

// The one order the members of a bucket are shown and numbered in: partial
// components first, then by weight, then by name.
const orderMacroMembers = (members) => {
  const byWeight = (a, b) => b.weight - a.weight || a.geography.localeCompare(b.geography);
  return [
    ...members.filter(macroMemberIsPartial).sort(byWeight),
    ...members.filter((member) => !macroMemberIsPartial(member)).sort(byWeight),
  ];
};

const macroMemberLabel = (member) => {
  const held = Number(member?.heldRegions) || 0;
  const total = Number(member?.totalRegions) || 0;
  if (!total) return member.geography;
  if (!macroMemberIsPartial(member)) return `${member.geography} (whole, ${total} region${total === 1 ? "" : "s"})`;
  const names = normalizeArray(member?.sampleRegionNames);
  const more = held - names.length;
  return `${member.geography} (PARTIAL: only ${held} of its ${total} regions`
    + `${names.length ? ` — ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}` : ""}`
    + `; count ONLY these, not all of ${member.geography})`;
};

// Where a bucket is, from the members that have a real point — never from the
// stand-in positions — or nothing, rather than a made-up 0°N 0°E.
const macroBucketCenterText = (members) => {
  const located = members.filter((member) => member.located);
  if (!located.length) return "";
  const center = statsVectorLngLat(located.reduce((sum, member) => [
    sum[0] + member.vector[0] * member.weight,
    sum[1] + member.vector[1] * member.weight,
    sum[2] + member.vector[2] * member.weight,
  ], [0, 0, 0]));
  return `; center ${Math.abs(center.lat).toFixed(1)}°${center.lat >= 0 ? "N" : "S"}, ${Math.abs(center.lng).toFixed(1)}°${center.lng >= 0 ? "E" : "W"}`;
};

// With few components (componentDetail) every one is listed with its [C#] id, so
// the model can split the bucket between them. A huge empire keeps the bounded
// "representative places" sample: per-component output would not scale.
const buildStatsMacroContext = (macroPlan = [], { componentDetail = false } = {}) => normalizeArray(macroPlan).map((bucket) => {
  const members = orderMacroMembers(normalizeArray(bucket?.members));
  const head = `[M${bucket.index}] ${members.length} live component(s)${macroBucketCenterText(members)}`;
  if (componentDetail) {
    return `${head}; components: ${members.map((member) => `[${member.componentId}] ${macroMemberLabel(member)}`).join("; ")}`;
  }
  // Partial components first and never cut, however many whole ones the bucket
  // has: they are the ones a name alone misrepresents.
  const partialCount = members.filter(macroMemberIsPartial).length;
  const shown = members.slice(0, Math.max(partialCount, STATS_MACRO_SAMPLE_NAMES));
  const unshown = members.length - shown.length;
  const places = shown.map(macroMemberLabel).join("; ")
    + (unshown > 0 ? `; and ${unshown} more whole component(s)` : "");
  return `${head}; representative places: ${places}`;
}).join("\n");

const statsPolityAliases = (world, canonicalName) => {
  const values = new Set([normalizeString(canonicalName)]);
  const target = normalizeString(canonicalName).toLowerCase();
  for (const [key, polity] of Object.entries(world?.polityOverrides || {})) {
    const candidates = [key, polity?.code, polity?.name, ...normalizeArray(polity?.aliases)]
      .map(normalizeString)
      .filter(Boolean);
    const belongs = candidates.some((candidate) => {
      const resolved = canonicalStatsPolity(candidate, world);
      return normalizeString(resolved).toLowerCase() === target;
    });
    if (belongs) candidates.forEach((candidate) => values.add(candidate));
  }
  return [...values].filter(Boolean);
};


// R2.41 — deterministic Stats middle-stage context runs off the UI thread.
const STATS_ECONOMIC_EVENT_SCAN_LIMIT = 64;
const STATS_ECONOMIC_EVIDENCE_LIMIT = 12;
const STATS_ACCOUNTED_EVENT_LIMIT = 64;
// Whether the country a Stats sheet is for is `token`: an exact identity check
// on a name the records write, never a search of prose (statsEventEvidence.js).
const statsTargetTest = (world, target) => {
  const targetKey = normalizeString(target).toLowerCase();
  return (token) => Boolean(normalizeString(token))
    && normalizeString(canonicalStatsPolity(token, world)).toLowerCase() === targetKey;
};

// Any game date, BC included (runtime/gameDates.js).
const parseIsoDateKernel = (value) => parseGameDate(value);
const statsDateMillisKernel = (value) => {
  const dayNumber = gameDateDayNumber(value);
  return dayNumber === null ? null : dayNumber * 86400000;
};

const statsTerritorialPlanMatchesSheetKernel = (sheet, plan = []) => {
  const expected = normalizeArray(plan)
    .map((entry) => normalizeString(entry?.geography).toLowerCase())
    .filter(Boolean)
    .sort();
  if (!expected.length) return true;
  const actual = normalizeArray(sheet?.territorialComponents)
    .map((entry) => normalizeString(entry?.geography).toLowerCase())
    .filter(Boolean)
    .sort();
  if (actual.length !== expected.length) return false;
  return expected.every((geography, index) => actual[index] === geography);
};

const buildStatsPreviousMacroContextKernel = (previous, macroPlan = []) => {
  const byGeography = new Map(
    normalizeArray(previous?.territorialComponents)
      .map((component) => [normalizeString(component?.geography).toLowerCase(), component]),
  );
  const lines = [];
  for (const bucket of normalizeArray(macroPlan)) {
    const components = normalizeArray(bucket?.members)
      .map((member) => byGeography.get(normalizeString(member?.geography).toLowerCase()))
      .filter(Boolean);
    if (!components.length) continue;
    const population = components.reduce(
      (sum, component) => sum + Math.max(0, Number(component?.population) || 0), 0,
    );
    const gdp = components.reduce(
      (sum, component) => sum +
        Math.max(0, Number(component?.population) || 0) *
        Math.max(0, Number(component?.gdpPerCapita) || 0),
      0,
    );
    const groups = new Map();
    for (const component of components) {
      groups.set(
        component.group,
        (groups.get(component.group) || 0) + Math.max(0, Number(component.population) || 0),
      );
    }
    const group = [...groups.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "core";
    lines.push(
      `[M${bucket.index}] group=${group}; population=${Math.round(population)}; ` +
      `gdpPerCapita=${population > 0 ? Math.round(gdp / population) : 0}; ` +
      `matched=${components.length}/${normalizeArray(bucket.members).length}`,
    );
  }
  return lines.join("\n");
};

const buildTargetEconomicEvidenceKernel = ({ bundle, statCode, previous, world }) => {
  const target = canonicalStatsPolity(statCode, world) || normalizeString(statCode);
  const accounted = new Set(
    normalizeArray(previous?.continuity?.accountedEventIds)
      .map(normalizeString)
      .filter(Boolean),
  );
  const sameTarget = statsTargetTest(world, target);
  const playerIsTarget = sameTarget(bundle?.game?.country);

  const recent = normalizeArray(bundle?.events).slice(-STATS_ECONOMIC_EVENT_SCAN_LIMIT);
  const relevant = [];
  for (const event of recent) {
    const id = normalizeString(event?.id);
    if (!id) continue;
    const impacts = event?.impacts && typeof event.impacts === "object" ? event.impacts : {};
    const statImpact = normalizeArray(impacts.polityChanges).some((change) =>
      change?.stats && sameTarget(change?.code || change?.name));
    const legalTerritoryImpact = normalizeArray(impacts.regionTransfers).some((transfer) =>
      sameTarget(transfer?.fromCode) || sameTarget(transfer?.toCode));
    // An economic, disaster or war event the country is a party to, by the
    // event's own tags and structure (statsEventEvidence.js).
    const economicEvent = eventHasAnyTag(event, STATS_ECONOMIC_TAGS)
      && eventConcernsTarget(event, sameTarget, { playerIsTarget });
    if (!(statImpact || legalTerritoryImpact || economicEvent)) continue;
    relevant.push({
      id,
      date: normalizeString(event?.date),
      title: normalizeString(event?.title) || "Economic development",
      description: normalizeString(event?.description),
      importance: normalizeString(event?.importance),
      directStatImpact: statImpact,
      legalTerritoryImpact,
    });
  }

  const unaccounted = relevant.filter((event) => !accounted.has(event.id));
  const selectedFresh = unaccounted.slice(-STATS_ECONOMIC_EVIDENCE_LIMIT);
  const deferredCount = Math.max(0, unaccounted.length - selectedFresh.length);
  const lines = selectedFresh.map((event) => {
    const detail = event.description.length > 360
      ? `${event.description.slice(0, 359).trimEnd()}…`
      : event.description;
    const flags = [
      event.directStatImpact ? "event carries explicit stats impact" : "",
      event.legalTerritoryImpact ? "legal-territory change" : "",
    ].filter(Boolean).join(", ");
    return `- [${event.id}] ${event.date || "undated"} — ${event.title}${flags ? ` [${flags}]` : ""}${detail ? `: ${detail}` : ""}`;
  });
  if (deferredCount > 0) {
    lines.unshift(`- ${deferredCount} earlier fresh relevant economic event(s) are intentionally deferred by the bounded evidence window; do not invent their details.`);
  }
  return {
    text: lines.join("\n"),
    relevantIds: relevant.map((event) => event.id).slice(-STATS_ACCOUNTED_EVENT_LIMIT),
    selectedFreshIds: selectedFresh.map((event) => event.id),
    unaccountedCount: unaccounted.length,
  };
};

const STATS_CALIBRATION_STARTING_TEXT_LIMIT = 5000;
const STATS_CALIBRATION_PREGAME_EVENT_LIMIT = 12;
const STATS_CALIBRATION_CAMPAIGN_EVENT_LIMIT = 16;
const STATS_CALIBRATION_HISTORY_LIMIT = 8;
const STATS_CALIBRATION_CONSOLIDATED_LIMIT = 10;

const compactStatsCalibrationEventKernel = (event) => {
  const date = normalizeString(event?.date) || "undated";
  const title = normalizeString(event?.title) || "Untitled event";
  const description = normalizeString(event?.description);
  const detail = description.length > 240
    ? `${description.slice(0, 239).trimEnd()}…`
    : description;
  return `- ${date} — ${title}${detail ? `: ${detail}` : ""}`;
};

const buildStatsPopulationCalibrationCanonKernel = ({ bundle, statCode, world }) => {
  const target = canonicalStatsPolity(statCode, world) || normalizeString(statCode);
  const startDate = normalizeString(bundle?.game?.startDate || bundle?.game?.gameDate);
  const currentDate = normalizeString(bundle?.game?.gameDate || startDate);
  const events = normalizeArray(bundle?.events);

  const sameTarget = statsTargetTest(world, target);
  const playerIsTarget = sameTarget(bundle?.game?.country);
  const isBeforeStart = (event) => {
    if (normalizeString(event?.source).toLowerCase() === "pregame") return true;
    const eventDate = normalizeString(event?.date);
    if (parseIsoDateKernel(eventDate) && parseIsoDateKernel(startDate)) {
      return statsDateMillisKernel(eventDate) < statsDateMillisKernel(startDate);
    }
    return false;
  };

  const pregame = events.filter(isBeforeStart).slice(-STATS_CALIBRATION_PREGAME_EVENT_LIMIT);
  const campaignRelevant = events
    .filter((event) => !isBeforeStart(event))
    .filter((event) => {
      const impacts = event?.impacts && typeof event.impacts === "object" ? event.impacts : {};
      const directStats = normalizeArray(impacts.polityChanges).some((change) =>
        change?.stats && sameTarget(change?.code || change?.name));
      const territory = normalizeArray(impacts.regionTransfers).some((transfer) =>
        sameTarget(transfer?.fromCode) || sameTarget(transfer?.toCode));
      const combatant = normalizeArray(event?.combatants).some(sameTarget);
      // A war or a disaster the country is a party to, by the event's own tags
      // and structure (statsEventEvidence.js).
      const demographic = eventHasAnyTag(event, STATS_DEMOGRAPHIC_TAGS)
        && eventConcernsTarget(event, sameTarget, { playerIsTarget });
      return directStats || territory || combatant || demographic;
    })
    .slice(-STATS_CALIBRATION_CAMPAIGN_EVENT_LIMIT);

  const startingTimelineText = normalizeString(world?.startingTimelineText);
  const historySummaries = normalizeArray(world?.simulationHistory)
    .map((entry) => {
      const rawSummary = normalizeString(entry?.summary);
      if (!rawSummary) return "";
      const summary = rawSummary.length > 600 ? `${rawSummary.slice(0, 599).trimEnd()}…` : rawSummary;
      const fromDate = normalizeString(entry?.fromDate);
      const toDate = normalizeString(entry?.toDate || entry?.date);
      const mode = normalizeString(entry?.mode);
      return `- ${fromDate || "?"}${toDate && toDate !== fromDate ? ` → ${toDate}` : ""}${mode ? ` [${mode}]` : ""}: ${summary}`;
    })
    .filter(Boolean)
    .slice(-STATS_CALIBRATION_HISTORY_LIMIT);

  const consolidatedAll = normalizeArray(world?.consolidatedHistory)
    .map((entry) => {
      const rawSummary = normalizeString(entry?.summary);
      if (!rawSummary) return "";
      const summary = rawSummary.length > 700 ? `${rawSummary.slice(0, 699).trimEnd()}…` : rawSummary;
      const throughDate = normalizeString(entry?.throughDate);
      const round = Number(entry?.throughRound);
      return `- through ${throughDate || "?"}${Number.isFinite(round) ? ` (round ${Math.trunc(round)})` : ""}: ${summary}`;
    })
    .filter(Boolean);

  const consolidatedHistory = (() => {
    if (consolidatedAll.length <= STATS_CALIBRATION_CONSOLIDATED_LIMIT) return consolidatedAll;
    const selected = [];
    for (let index = 0; index < STATS_CALIBRATION_CONSOLIDATED_LIMIT; index += 1) {
      const sourceIndex = Math.round(
        index * (consolidatedAll.length - 1) / (STATS_CALIBRATION_CONSOLIDATED_LIMIT - 1),
      );
      selected.push(consolidatedAll[sourceIndex]);
    }
    return [...new Set(selected)];
  })();

  const blocks = [
    `Scenario start: ${startDate || "unknown"}. Current campaign date: ${currentDate || "unknown"}.`,
    "Use this canon to locate the latest genuinely shared historical frontier. A changed polity name, changed borders, a different war outcome, a surviving/dissolved regime, or any other supplied contradiction is evidence that later real-world history belongs to another timeline.",
  ];
  if (startingTimelineText) {
    blocks.push(`SCENARIO AUTHOR'S WORLD-BEFORE-ROUND-ONE BRIEFING (highest-priority pre-start canon):\n${startingTimelineText.slice(0, STATS_CALIBRATION_STARTING_TEXT_LIMIT)}`);
  }
  if (pregame.length) {
    blocks.push(`CANONICAL PRE-GAME EVENTS (${pregame.length} shown):\n${pregame.map(compactStatsCalibrationEventKernel).join("\n")}`);
  }
  if (consolidatedHistory.length) {
    blocks.push(`LONG-CAMPAIGN CONSOLIDATED CANON (${consolidatedHistory.length} chronological coverage samples):\n${consolidatedHistory.join("\n")}`);
  }
  if (historySummaries.length) {
    blocks.push(`RECENT CAMPAIGN HISTORY CHECKPOINTS (${historySummaries.length} shown):\n${historySummaries.join("\n")}`);
  }
  if (campaignRelevant.length) {
    blocks.push(`TARGET/DEMOGRAPHIC CAMPAIGN EVENTS AFTER START (${campaignRelevant.length} shown):\n${campaignRelevant.map(compactStatsCalibrationEventKernel).join("\n")}`);
  }
  if (!startingTimelineText && !pregame.length) {
    blocks.push("No explicit pre-start divergence text/events are available. Do NOT interpret that absence as proof that same-date real history is canonical: the live polity identity and authoritative territorial basis may themselves demonstrate an alternate scenario. If they materially conflict with real history, treat the divergence frontier as earlier/unknown and estimate forward from shared regional priors plus scenario state instead of copying a historical headline total.");
  }
  return blocks.join("\n\n");
};

const buildStatsWorkerMiddleContext = ({
  bundle,
  code,
  territorialBasis,
  forceReassess = false,
}) => {
  const world = bundle?.world || {};
  const previous = normalizeCountryStatSheet(world?.countryStats?.[code]);
  const previousComplete = isCompleteCountryStatSheet(previous);
  const territorialPlan = normalizeArray(territorialBasis?.plan);
  const territorialMacroPlan = normalizeArray(territorialBasis?.macroPlan);
  const territorialFingerprint = normalizeString(territorialBasis?.fingerprint);
  const previousTerritorialFingerprint = normalizeString(previous?.continuity?.territorialFingerprint);
  const previousStateFingerprint = normalizeString(previous?.continuity?.stateFingerprint);
  const territorialCoverageMatches = !previousComplete
    ? true
    : statsTerritorialPlanMatchesSheetKernel(previous, territorialPlan);
  const previousComponentCount = normalizeArray(previous?.territorialComponents).length;
  const previousPopulationCalibrationVersion = Math.max(
    0,
    Math.trunc(Number(previous?.continuity?.populationCalibrationVersion) || 0),
  );
  const currentDate = normalizeString(bundle?.game?.gameDate || bundle?.game?.startDate);
  const campaignStartDate = normalizeString(bundle?.game?.startDate) || currentDate;
  const currentRound = Math.max(0, Math.trunc(Number(bundle?.game?.round) || 0));
  const atScenarioStartState = Boolean(
    campaignStartDate && currentDate === campaignStartDate && currentRound <= 1,
  );
  const legacyComponentCapPoison = Boolean(
    previousComplete &&
    territorialPlan.length > 64 &&
    previousComponentCount === 64 &&
    previousTerritorialFingerprint &&
    previousTerritorialFingerprint === territorialFingerprint &&
    !territorialCoverageMatches,
  );
  const startPopulationCalibrationUpgrade = Boolean(
    previousComplete &&
    Boolean(territorialFingerprint) &&
    atScenarioStartState &&
    previousPopulationCalibrationVersion < COUNTRY_STATS_POPULATION_CALIBRATION_VERSION,
  );
  const rebuildNumericBaseline = Boolean(
    forceReassess || legacyComponentCapPoison || startPopulationCalibrationUpgrade,
  );
  const populationCalibrationRequested = Boolean(
    territorialFingerprint && (!previousComplete || rebuildNumericBaseline),
  );
  const legacyContinuityBootstrap = Boolean(previousComplete && !previousStateFingerprint);
  const legacyMappedTerritoryBootstrap = Boolean(
    legacyContinuityBootstrap && Boolean(territorialFingerprint),
  );

  const rawEconomicEvidence = buildTargetEconomicEvidenceKernel({
    bundle,
    statCode: code,
    previous,
    world,
  });

  const previousContext = !rebuildNumericBaseline && previous
    ? (() => {
        const normalizedPrevious = normalizeCountryStatSheet(previous) || previous;
        const previousSummary = standardStatsPreviousSummary(normalizedPrevious);
        const macroSummary = buildStatsPreviousMacroContextKernel(
          normalizedPrevious,
          territorialMacroPlan,
        );
        return [
          "Previous whole-sheet metadata / derived aggregates:",
          JSON.stringify(previousSummary, null, 2),
          macroSummary ? `Previous bounded regional macro roll-up:\n${macroSummary}` : "",
        ].filter(Boolean).join("\n");
      })()
    : "";

  const statsScenarioCalibrationCanon = populationCalibrationRequested
    ? buildStatsPopulationCalibrationCanonKernel({ bundle, statCode: code, world })
    : "";

  return {
    prepared: true,
    rawEconomicEvidence,
    previousContext,
    statsScenarioCalibrationCanon,
  };
};

// The one implementation of the Stats territorial basis. The worker runs it
// straight through; the main-thread fallback (gameplay.js, when no worker is
// available) passes `pause`, an async UI budget awaited inside the per-region
// loops, because on a 4,848-region map this takes ~850 ms and must not freeze the
// page. `debug` turns on the full component-plan dump.
export const buildTargetStatsTerritorialBasisKernel = async ({
  bundle,
  code,
  scenarioCatalog = [],
  fallbackCatalog = [],
  pause = null,
  debug = false,
} = {}) => {
  const world = bundle?.world || {};
  const target = canonicalStatsPolity(code, world);
  if (!target) {
    return {
      context: "No target polity was resolved.",
      plan: [],
      macroPlan: [],
      mode: "none",
      referenceContext: "",
    };
  }

  // 8B.2.14: Stats must use the SAME scenario geography that the player actually
  // sees. loadRegionCatalog() is deliberately broad: stock GADM rows are merged
  // with scenario/custom rows and its cache may outlive individual runtime fetches.
  // That is useful for name resolution, but it is not authoritative enough for
  // territorial accounting on hybrid maps. The rendered regionsGeojson is the
  // current map partition and therefore wins whenever it exists. Stock/merged
  // catalog data is retained only as a compatibility fallback for maps that do not
  // expose a rendered region FeatureCollection.
  // 8B.2.18.1 performance: the rendered scenario map is authoritative, so do
  // not eagerly load/merge the broad stock region catalog in parallel. That fallback
  // can be much larger than the active scenario and used to block Stats even when it
  // was immediately discarded.
  // R2.31 performance: never reopen / parse the giant scenario GeoJSON merely to
  // inspect another country's Stats. Nations already projects the exact rendered
  // scenario partition into a compact non-geometry catalog. Use that authoritative
  // projection directly; stock merged catalog remains fallback-only.
  const liveScenarioCatalog = normalizeArray(scenarioCatalog);

  const renderedCatalog = [];
  for (const region of liveScenarioCatalog) {
    const id = normalizeString(region?.id);
    const name = normalizeString(region?.name) || id;

    if (id && name) {
      const countryCode = normalizeString(region?.countryCode);
      const mappedCountryCode = countryCode
        ? normalizeString(toCountryName(countryCode))
        : "";
      const resolvedCodeGeography =
        mappedCountryCode && mappedCountryCode.toLowerCase() !== countryCode.toLowerCase()
          ? mappedCountryCode
          : "";

      const country = normalizeString(region?.country);
      const baseGeography = country || resolvedCodeGeography || name || id;
      const baseOwner = country || resolvedCodeGeography || mappedCountryCode || "";

      renderedCatalog.push({
        id,
        name,
        countryCode,
        baseGeography,
        baseOwner,
        lng: coordinateOrNull(region?.lng),
        lat: coordinateOrNull(region?.lat),
        weight: REGION_WEIGHT,
        adjacencies: normalizeArray(region?.adjacencies).map(normalizeString).filter(Boolean),
      });
    }

    if (pause) await pause();
  }

  const mergedCatalog = renderedCatalog.length ? [] : normalizeArray(fallbackCatalog);

  const projectedFallbackCatalog = normalizeArray(mergedCatalog)
    .map((region) => {
      const id = normalizeString(region?.id);
      const name = normalizeString(region?.name) || id;
      if (!id || !name) return null;

      const rawCountryCode = normalizeString(region?.countryCode);
      const mappedCountryCode = rawCountryCode
        ? normalizeString(toCountryName(rawCountryCode))
        : "";
      const resolvedCodeGeography =
        mappedCountryCode && mappedCountryCode.toLowerCase() !== rawCountryCode.toLowerCase()
          ? mappedCountryCode
          : "";
      const country = normalizeString(region?.country);
      const baseGeography = country || resolvedCodeGeography || name || id;
      const baseOwner = country || resolvedCodeGeography || mappedCountryCode || "";

      const centroid = region?.centroid?.coordinates;
      const lng = coordinateOrNull(Array.isArray(centroid) ? centroid[0] : region?.lng ?? region?.longitude);
      const lat = coordinateOrNull(Array.isArray(centroid) ? centroid[1] : region?.lat ?? region?.latitude);
      return {
        id,
        name,
        countryCode: rawCountryCode,
        baseGeography,
        baseOwner,
        lng,
        lat,
        weight: REGION_WEIGHT,
        adjacencies: normalizeArray(region?.adjacencies).map(normalizeString).filter(Boolean),
      };
    })
    .filter(Boolean);

  const catalog = renderedCatalog.length > 0 ? renderedCatalog : projectedFallbackCatalog;
  if (!catalog.length) {
    return {
      context: "No region catalog is available; use existing campaign records conservatively.",
      plan: [],
      macroPlan: [],
      mode: "none",
      referenceContext: "",
    };
  }

  // 8B.2.18.1 performance: target membership is the hot path over every map
  // feature. Do not invoke the full polity identity resolver 2-4 times per region.
  // Resolve the target once, build its known identity/alias set once, and compare raw
  // map ownership tokens against that set. Keep a tiny generic resolver cache only
  // for the rare displaced-sovereign/donor comparisons that truly need it.
  const targetIdentityKeys = new Set([
    target,
    code,
    ...statsPolityAliases(world, target),
  ].map((value) => normalizeString(value).toLowerCase()).filter(Boolean));
  const mappedTargetCode = normalizeString(toCountryName(code));
  if (mappedTargetCode) targetIdentityKeys.add(mappedTargetCode.toLowerCase());

  const sameTarget = (value) => {
    const raw = normalizeString(value);
    if (!raw) return false;
    const key = raw.toLowerCase();
    if (targetIdentityKeys.has(key)) return true;
    const mapped = normalizeString(toCountryName(raw)).toLowerCase();
    return Boolean(mapped && targetIdentityKeys.has(mapped));
  };

  const canonicalCache = new Map();
  const canonicalCached = (value) => {
    const raw = normalizeString(value);
    if (!raw) return "";
    const key = raw.toLowerCase();
    if (canonicalCache.has(key)) return canonicalCache.get(key);
    const resolved = canonicalStatsPolity(raw, world);
    canonicalCache.set(key, resolved);
    return resolved;
  };
  const same = (a, b) =>
    normalizeString(canonicalCached(a)).toLowerCase() ===
    normalizeString(canonicalCached(b)).toLowerCase();

  const totalByBase = new Map();
  const legalByBase = new Map();
  const controlledByBase = new Map();
  const displacedSovereigns = new Set();

  let occupiedByTarget = 0;
  let targetOccupiedByOthers = 0;
  let nativeHomelandControlled = 0;

  const land = statsLandOf(world);
  const pushRegion = (map, baseGeography, region) => {
    if (!map.has(baseGeography)) map.set(baseGeography, []);
    map.get(baseGeography).push(region);
  };

  for (let catalogIndex = 0; catalogIndex < catalog.length; catalogIndex += 1) {
    if (pause) await pause();
    const region = catalog[catalogIndex];
    const regionId = normalizeString(region?.id);
    const baseGeography = normalizeString(region?.baseGeography) || normalizeString(region?.name) || regionId;
    if (!regionId || !baseGeography) continue;

    totalByBase.set(baseGeography, (totalByBase.get(baseGeography) || 0) + 1);

    const baseOwner = normalizeString(region?.baseOwner);
    const controller = normalizeString(
      world.regionOwnershipOverrides?.[regionId] || baseOwner,
    );
    // 8B.2.14: regionSovereigntyOverrides is intentionally SPARSE. normalizeWorldState
    // drops an explicit sovereignty entry whenever legal sovereign === current controller
    // to avoid persisting thousands of redundant normal-ownership rows. Therefore, when
    // no explicit sovereignty anchor exists, the CURRENT CONTROLLER is the effective legal
    // sovereign. A genuine wartime occupation is safe because its old legal sovereign is
    // preserved as an explicit differing sovereignty override before control flips.
    const sovereign = normalizeString(
      world.regionSovereigntyOverrides?.[regionId] || controller || baseOwner,
    );

    const row = {
      id: regionId,
      name: normalizeString(region?.name) || regionId,
      sovereign,
      lng: coordinateOrNull(region?.lng),
      lat: coordinateOrNull(region?.lat),
      weight: Math.max(0.1, Number(region?.weight) || 1),
      adjacencies: normalizeArray(region?.adjacencies).map(normalizeString).filter(Boolean),
    };

    // How much of the region the target holds on the ground: all or none of it,
    // or, of a region held in parts (runtime/dividedRegions.js), its share. A part
    // is controlled land as an occupation is; the title stays with the sovereign.
    const parts = land.get(regionId);
    const held = parts
      ? parts.reduce((sum, part) => sum + (sameTarget(part.name) ? part.share : 0), 0)
      : (sameTarget(controller) ? 1 : 0);

    if (held > 0) {
      const percent = parts ? parts.filter((part) => sameTarget(part.name)).reduce((sum, part) => sum + part.percent, 0) : 100;
      pushRegion(controlledByBase, baseGeography, held < 1
        ? { ...row, name: `${row.name} (${percent}% of it)`, weight: row.weight * held, share: held }
        : row);

      if (!sameTarget(sovereign)) {
        occupiedByTarget += held;
        if (sovereign) displacedSovereigns.add(sovereign);

        // Strong native evidence that the controlled land is the polity's own
        // homeland/base geography rather than an arbitrary foreign occupation.
        if (sameTarget(baseGeography)) nativeHomelandControlled += held;
      }
    }

    if (sameTarget(sovereign) && held < 1 && (parts || (controller && !sameTarget(controller)))) {
      targetOccupiedByOthers += 1 - held;
    }

    if (sameTarget(sovereign)) pushRegion(legalByBase, baseGeography, row);

  }

  const targetOverrideEntry = Object.entries(world.polityOverrides || {})
    .find(([key, record]) => [
      key,
      record?.code,
      record?.name,
      ...normalizeArray(record?.aliases),
    ].some((value) => value && sameTarget(value)));

  const targetOverride = targetOverrideEntry?.[1] || null;
  const targetExplicitlyActive =
    normalizeString(targetOverride?.status).toLowerCase() === "active";

  // Structured lifecycle evidence is universal and identity-safe. Merely being a
  // CREATEd/RESTOREd polity is not by itself enough (a government-in-exile or newly
  // created foreign invader must not absorb whatever it happens to occupy). Stronger
  // evidence exists when the establishing event ALSO assigns territory/control to the
  // polity. No country names, historical keywords, or scenario-specific ids.
  let lifecycleEstablished = false;
  let foundingTerritoryEstablished = false;
  for (const event of normalizeArray(bundle?.events)) {
    if (pause) await pause();
    const changes = normalizeArray(event?.impacts?.polityChanges);
    const establishesTarget = changes.some((change) => {
      const operation = normalizeString(change?.operation).toLowerCase();
      return ["create", "restore"].includes(operation) &&
        (sameTarget(change?.code) || sameTarget(change?.name));
    });

    if (!establishesTarget) continue;
    lifecycleEstablished = true;

    const grantsControl = normalizeArray(event?.impacts?.regionControlOps)
      .some((operation) =>
        normalizeString(operation?.op).toLowerCase() === "control" &&
        sameTarget(operation?.toCode));

    const grantsSovereignty = normalizeArray(event?.impacts?.regionTransfers)
      .some((transfer) => sameTarget(transfer?.toCode));

    if (grantsControl || grantsSovereignty) foundingTerritoryEstablished = true;
  }

  // Canonical war context is supporting evidence, especially for older saves whose
  // lifecycle-establishing event may have been consolidated away. It is NOT enough
  // by itself to convert a normal foreign occupation into national Stats scope.
  let opposedToDisplacedSovereign = false;
  for (const war of normalizeArray(world?.wars)) {
    if (!["active", "ceasefire"].includes(normalizeString(war?.status).toLowerCase())) continue;

    const sideA = normalizeArray(war?.sideA);
    const sideB = normalizeArray(war?.sideB);
    const targetInA = sideA.some((party) => sameTarget(party));
    const targetInB = sideB.some((party) => sameTarget(party));
    if (!targetInA && !targetInB) continue;

    const opponents = targetInA ? sideB : sideA;
    if (opponents.some((party) =>
      [...displacedSovereigns].some((sovereign) => same(party, sovereign)))) {
      opposedToDisplacedSovereign = true;
      break;
    }
  }

  const legalRegionCount = [...legalByBase.values()]
    .reduce((sum, regions) => sum + regions.length, 0);
  const controlledRegionCount = landAmount([...controlledByBase.values()]
    .reduce((sum, regions) => sum + landOfRows(regions), 0));

  // Universal de-facto-state rule.
  //
  // Normal states stay on LEGAL SOVEREIGNTY accounting, even while occupying
  // foreign territory. Controller-based accounting is selected ONLY when:
  //   1) there is no usable legal-sovereign mapped basis;
  //   2) the polity actually controls mapped territory;
  //   3) it is an explicitly active campaign polity; and
  //   4) native evidence identifies those holdings as its territorial state base,
  //      not ordinary foreign occupation.
  const deFactoStatehoodEvidence = Boolean(
    nativeHomelandControlled > 0 ||
    foundingTerritoryEstablished ||
    (lifecycleEstablished && opposedToDisplacedSovereign)
  );

  const useDeFactoStateBasis = Boolean(
    legalRegionCount === 0 &&
    controlledRegionCount > 0 &&
    targetExplicitlyActive &&
    deFactoStatehoodEvidence,
  );

  const selectedByBase = useDeFactoStateBasis ? controlledByBase : legalByBase;
  const mode = useDeFactoStateBasis ? "de_facto_state" : "legal";

  if (useDeFactoStateBasis) {
    console.info(
      `[stats 8B.2.18.1] ${target}: DE-FACTO STATE ADMINISTRATION selected — ` +
        `${controlledRegionCount} controlled region(s), 0 legal-sovereign region(s), ` +
        `rendered-geography=${renderedCatalog.length ? "yes" : "fallback"}, ` +
        `own-base=${nativeHomelandControlled}, lifecycle=${lifecycleEstablished ? "yes" : "no"}, ` +
        `founding-territory=${foundingTerritoryEstablished ? "yes" : "no"}, ` +
        `war-with-displaced-sovereign=${opposedToDisplacedSovereign ? "yes" : "no"}.`,
    );
  } else if (legalRegionCount === 0 && controlledRegionCount > 0) {
    console.info(
      `[stats 8B.2.18.1] ${target}: ${controlledRegionCount} controlled region(s) excluded from national Stats; ` +
        `de-facto state qualification failed (active=${targetExplicitlyActive ? "yes" : "no"}, ` +
        `own-base=${nativeHomelandControlled}, lifecycle=${lifecycleEstablished ? "yes" : "no"}, ` +
        `founding-territory=${foundingTerritoryEstablished ? "yes" : "no"}, ` +
        `war-with-displaced-sovereign=${opposedToDisplacedSovereign ? "yes" : "no"}).`,
    );
  }

  const rows = [...selectedByBase.entries()]
    .map(([baseGeography, regions]) => ({
      baseGeography,
      regions,
      total: totalByBase.get(baseGeography) || regions.length,
    }))
    .sort((a, b) =>
      landOfRows(b.regions) - landOfRows(a.regions) ||
      a.baseGeography.localeCompare(b.baseGeography));

  if (!rows.length) {
    return {
      context: [
        `Target: ${target}`,
        "Accounting mode: NON-TERRITORIAL",
        "No legally sovereign national map regions were resolved for this polity.",
        controlledRegionCount > 0
          ? `The polity controls ${controlledRegionCount} region(s), but native statehood safeguards did NOT classify those holdings as a de-facto national administrative basis. Ordinary occupation therefore remains excluded from national population/GDP.`
          : "No de-facto controlled mapped regions were resolved either.",
        "Do not silently substitute modern borders. This is an explicit NON-TERRITORIAL Stats basis: estimate a distributed/non-map population or economy only when campaign canon supports one; otherwise return no quantitative scope.",
      ].join("\n"),
      plan: [],
      macroPlan: [],
      mode: "nonterritorial",
      referenceContext: "",
    };
  }

  const plannedRows = rows.map((row, index) => {
    const located = row.regions.filter((region) =>
      region?.lng !== null && region?.lng !== undefined && region?.lng !== "" &&
      region?.lat !== null && region?.lat !== undefined && region?.lat !== "" &&
      Number.isFinite(Number(region.lng)) && Number.isFinite(Number(region.lat))
    );
    const weight = row.regions.reduce((sum, region) => sum + Math.max(0.1, Number(region?.weight) || 1), 0);
    const vector = located.reduce((sum, region) => {
      const localWeight = Math.max(0.1, Number(region?.weight) || 1);
      const local = statsSphericalVector(region.lng, region.lat);
      return [sum[0] + local[0] * localWeight, sum[1] + local[1] * localWeight, sum[2] + local[2] * localWeight];
    }, [0, 0, 0]);
    const point = located.length ? statsVectorLngLat(vector) : { lng: null, lat: null };
    return {
      index: index + 1,
      geography: row.baseGeography,
      regions: row.regions,
      total: row.total,
      lng: point.lng,
      lat: point.lat,
      weight,
    };
  });

  const macroPlan = buildStatsMacroPlan(plannedRows);
  const componentDetail = plannedRows.length <= STATS_COMPONENT_SPLIT_MAX_COMPONENTS;
  const macroContext = buildStatsMacroContext(macroPlan, { componentDetail });
  console.info(
    `[stats 8B.2.18.1] ${target}: ${plannedRows.length} authoritative live component(s) -> ${macroPlan.length} bounded demographic macro bucket(s) (${mode}); AI output no longer scales with province count.`,
  );
  if (debug) {
    console.debug(
      `[stats 8B.2.18.1 debug] ${target}: full authoritative component plan`,
      plannedRows.map((row) => ({
        index: row.index,
        geography: row.geography,
        coverage: `${landAmount(landOfRows(row.regions))}/${row.total}`,
        regions: row.regions.map((region) => `${region.name} [${region.id}]`),
      })),
    );
    console.debug(`[stats 8B.2.18.1 debug] ${target}: macro plan`, macroPlan);
  }

  const lines = [
    `Target: ${target}`,
    `Accounting mode: ${useDeFactoStateBasis ? "DE-FACTO STATE ADMINISTRATION" : "LEGAL SOVEREIGNTY"}`,
    useDeFactoStateBasis
      ? `De-facto administered mapped regions: ${controlledRegionCount}. Legal-sovereign mapped regions: 0.`
      : `Legally sovereign mapped regions: ${legalRegionCount}.`,
    `Exact live-map accounting components held natively: ${plannedRows.length}.`,
    `Bounded demographic macro buckets for this AI assessment: ${macroPlan.length}.`,
    "The macro buckets below are native spatial groupings used only to bound demographic/economic estimation. They do NOT redefine sovereignty, province identity, or constitutional status.",
    macroContext,
  ];

  if (useDeFactoStateBasis) {
    lines.push(
      "SPECIAL STATEHOOD RULE: native code selected controller-based Stats because this active polity has no usable legal-sovereign map basis but does administer territory as a state actor. Count ONLY the controlled territory represented by the macro buckets. This rule must NOT be generalized by the model to ordinary foreign occupation.",
    );
    lines.push(
      `Native qualification evidence: own-base controlled regions=${nativeHomelandControlled}; lifecycle create/restore=${lifecycleEstablished ? "yes" : "no"}; founding event granted territory/control=${foundingTerritoryEstablished ? "yes" : "no"}; active/ceasefire conflict with displaced sovereign=${opposedToDisplacedSovereign ? "yes" : "no"}.`,
    );
  }

  if (!useDeFactoStateBasis && occupiedByTarget > 0) {
    lines.push(
      `Temporary occupations held by ${target} but legally sovereign to others: ${landAmount(occupiedByTarget)} region(s) — DO NOT add these inhabitants/GDP to the national component total.`,
    );
  }

  if (targetOccupiedByOthers > 0) {
    lines.push(
      `Legally sovereign ${target} regions under temporary foreign control: ${landAmount(targetOccupiedByOthers)} region(s) — keep them in legal population/GDP scope, but current occupation may economically depress/disrupt them if campaign evidence supports it.`,
    );
  }

  // For a de-facto state, the displaced legal sovereign often already has a mature
  // component ledger for the same geography. Expose exact canonical donor rows as
  // continuity anchors. This is universal data reuse, not scenario-specific data.
  const referenceLines = [];
  if (useDeFactoStateBasis) {
    for (const row of plannedRows) {
      const sourcePolities = [...new Set(
        row.regions
          .map((region) => canonicalCached(region?.sovereign))
          .filter((source) => source && !same(source, target)),
      )];

      for (const source of sourcePolities) {
        const sourceSheet = normalizeCountryStatSheet(world?.countryStats?.[source]);
        const sourceComponents = normalizeArray(sourceSheet?.territorialComponents);
        const donor = sourceComponents.find((component) =>
          normalizeString(component?.geography).toLowerCase() ===
          normalizeString(row.geography).toLowerCase());

        const donorPopulation = Number(donor?.population);
        const donorGdpPerCapita = Number(donor?.gdpPerCapita);
        if (
          !donor ||
          !Number.isFinite(donorPopulation) ||
          donorPopulation < 0 ||
          !Number.isFinite(donorGdpPerCapita) ||
          donorGdpPerCapita <= 0
        ) {
          continue;
        }

        const full = landOfRows(row.regions) >= row.total;
        referenceLines.push(
          `[${row.index}] ${row.geography} ← ${source}: canonical donor component population=${Math.round(donorPopulation)}, gdpPerCapita=${donorGdpPerCapita}. ${
            full
              ? "Current scope is FULL/NEAR-FULL for this base bucket; treat this as a strong pre-separation continuity anchor."
              : `Current scope is PARTIAL (${landAmount(landOfRows(row.regions))}/${row.total}); DO NOT copy the donor's whole population. Estimate ONLY the listed controlled subregions while using donor productivity/demography as context.`
          }`,
        );
      }
    }
  }

  if (referenceLines.length) {
    console.info(`[stats 8B.2.18.1] ${target}: ${referenceLines.length} donor/reference component anchor(s) available.`);
    if (debug) {
      console.debug(`[stats 8B.2.18.1 debug] ${target}: donor/reference component anchors`, referenceLines);
    }
  }

  const fingerprintSource = [
    `mode=${mode}`,
    `geographySource=${renderedCatalog.length ? "rendered" : "fallback"}`,
    ...plannedRows.map((row) => [
      row.geography,
      row.total,
      row.regions.map((region) => region.id).sort().join(","),
    ].join("|")),
  ].join("\n");

  return {
    context: lines.join("\n"),
    plan: plannedRows.map((row) => ({ index: row.index, geography: row.geography })),
    macroPlan: macroPlan.map((bucket) => ({
      index: bucket.index,
      lng: bucket.lng,
      lat: bucket.lat,
      members: bucket.members.map((member) => ({
        componentId: member.componentId,
        geography: member.geography,
        // Which slice of the geography a stored split was made for (gameplay.js).
        heldRegions: member.heldRegions,
        weight: member.weight,
      })),
    })),
    // Few enough components for the model to split each bucket between them
    // (gameplay.js decides WHEN a split is asked for).
    componentDetail,
    fingerprint: `territory-${stableStatsHash(fingerprintSource)}`,
    mode,
    referenceContext: referenceLines.slice(0, 24).join("\n") + (referenceLines.length > 24 ? `\n(+${referenceLines.length - 24} more donor anchors retained natively but omitted from the bounded AI context)` : ""),
  };
};


// How much land the target holds, counted over the whole map. Most regions carry
// no ownership override: their owner is the base owner on the catalog row
// (regionOwnerName), so counting overrides alone said a polity held nothing once
// any other polity had one, and "its modern-day territory" in 1871 when none had.
// Controlled is who holds a region now; lawful sovereign is the sparse
// sovereignty anchor, else the controller (normalizeWorldState drops the anchor
// when the two agree). Owners are compared exactly, after the same code-to-name
// canonicalisation regionOwnerName applies. A region held in parts
// (runtime/dividedRegions.js) counts as much of it as the target holds, to a tenth.
const DOSSIER_REGION_NAMES = 40;
const regionCount = (count) => (landAmount(count) === 1 ? "1 region" : `${landAmount(count)} regions`);
const describeDossierTerritory = (world, code, catalog) => {
  const overrides = world?.regionOwnershipOverrides ?? {};
  const sovereignty = world?.regionSovereigntyOverrides ?? {};
  const target = toCountryName(code);
  const isTarget = (owner) => {
    const name = normalizeString(owner);
    return Boolean(name) && (name === code || name === target || toCountryName(name) === target);
  };

  if (!catalog.length) {
    // No map to count over: the overrides are all there is.
    const held = Object.values(overrides).filter(isTarget).length;
    return [held
      ? `Territory: holds at least ${regionCount(held)} (the region catalog was unavailable, so only changed regions were counted).`
      : "Territory: the region catalog was unavailable, so its holdings could not be counted."];
  }

  let controlled = 0;
  let lawful = 0;
  let heldAsSovereign = 0;
  let lostToOthers = 0;
  const beyondStart = [];
  const land = statsLandOf(world);
  for (const region of catalog) {
    const regionId = normalizeString(region?.id);
    if (!regionId) continue;
    const baseOwner = regionOwnerName(region, null);
    const controller = regionOwnerName(region, overrides);
    const sovereign = normalizeString(sovereignty[regionId]) || controller;
    const held = landIn(land, regionId, controller).reduce((sum, part) => sum + (isTarget(part.name) ? part.share : 0), 0);
    if (held > 0) {
      controlled += held;
      if (!isTarget(baseOwner)) beyondStart.push(region);
      if (isTarget(sovereign)) heldAsSovereign += held;
    }
    if (isTarget(baseOwner) && held < 1) lostToOthers += 1 - held;
    if (isTarget(sovereign)) lawful += 1;
  }
  controlled = landAmount(controlled);
  heldAsSovereign = landAmount(heldAsSovereign);
  lostToOthers = landAmount(lostToOthers);

  if (!controlled && !lawful) return [`Territory: holds no regions on the current map.`];
  const lines = [
    // Equal counts are not enough: one region occupied and another lost to an
    // occupier leave the two numbers equal over different regions.
    lawful === controlled && heldAsSovereign === controlled
      ? `Territory: holds ${regionCount(controlled)} on the current map, and is their lawful sovereign.`
      : `Territory: holds ${regionCount(controlled)} on the current map, and is the lawful sovereign of ${lawful}.`,
  ];
  if (beyondStart.length) {
    const names = beyondStart.slice(0, DOSSIER_REGION_NAMES).map((region) => {
      const name = normalizeString(region?.name) || normalizeString(region?.id);
      return region?.country ? `${name} (${region.country})` : name;
    });
    const more = beyondStart.length > names.length;
    lines.push(`Held beyond its starting territory in this scenario: ${regionCount(beyondStart.length)}${more ? ", including" : ""}: ${names.join(", ")}${more ? ", …" : ""}`);
  }
  if (lostToOthers) lines.push(`Of its starting territory in this scenario, ${regionCount(lostToOthers)} ${lostToOthers === 1 ? "is" : "are"} now held by others.`);
  return lines;
};

export const buildTargetDossierKernel = ({ bundle, code, scenarioCatalog = [], fallbackCatalog = [] } = {}) => {
  const world = bundle?.world || {};
  const lines = [];

  const polity = code ? world.polityOverrides?.[code] : null;
  if (polity) {
    lines.push(
      `Polity: ${polity.name || code} (code ${code})${
        polity.aliases?.length > 0 ? ` — also known as ${polity.aliases.join(", ")}` : ""
      }`,
    );
    if (polity.note) lines.push(`Notes: ${polity.note}`);
    // What the scenario's author gives as its people when the scenario begins (runtime/populationFigure.js).
    if (Number(polity.population) > 0) lines.push(`Population when the scenario begins, as its author gives it: ${Math.round(Number(polity.population))}. Take that as given, and move it only by what has happened since.`);
  }

  if (code) {
    const catalog = normalizeArray(scenarioCatalog).length
      ? normalizeArray(scenarioCatalog)
      : normalizeArray(fallbackCatalog);
    lines.push(...describeDossierTerritory(world, code, catalog));
  }

  const units = normalizeArray(bundle?.world?.units).filter((unit) => unit?.ownerCode === code);
  if (units.length > 0) {
    const byType = new Map();
    let strength = 0;
    for (const unit of units) {
      byType.set(unit.type, (byType.get(unit.type) || 0) + 1);
      strength += Number(unit.strength) || 0;
    }
    const composition = Array.from(byType.entries())
      .map(([type, count]) => `${count} ${type}`)
      .join(", ");
    lines.push(`Deployed forces: ${units.length} units (${composition}), combined strength ${strength}.`);
  } else {
    lines.push("Deployed forces: none currently on the map.");
  }

  return lines.join("\n");
};


export const projectCountryStatsScenarioCatalog = (geojson) => {
  const entries = [];
  for (const feature of geojson?.features || []) {
    const props = feature?.properties || {};
    const id =
      props?.id != null
        ? String(props.id)
        : props?.GID_1 != null
          ? String(props.GID_1)
          : "";
    if (!id) continue;

    const rawName = props?.name ?? props?.NAME_1 ?? props?.name_1;
    const name = normalizeString(rawName) || id;
    const centroid = props?.centroid?.coordinates;
    let lng = coordinateOrNull(Array.isArray(centroid) ? centroid[0] : props?.lng ?? props?.longitude);
    let lat = coordinateOrNull(Array.isArray(centroid) ? centroid[1] : props?.lat ?? props?.latitude);
    // The built-in maps carry no point at all, only the shape — which this
    // worker has already parsed, so a centroid costs the page nothing.
    if (lng === null || lat === null) {
      const fromShape = geometryCentroid(feature?.geometry);
      lng = fromShape?.lng ?? null;
      lat = fromShape?.lat ?? null;
    }

    entries.push({
      country: props?.country ? String(props.country) : "",
      countryCode:
        props?.gid0 != null
          ? String(props.gid0)
          : props?.GID_0 != null
            ? String(props.GID_0)
            : "",
      id,
      name,
      lng: Number.isFinite(lng) ? lng : null,
      lat: Number.isFinite(lat) ? lat : null,
      tags: Array.isArray(props?.tags)
        ? props.tags.map((value) => String(value))
        : [],
      type: props?.type ? String(props.type) : "",
      adjacencies: Array.isArray(props?.adjacencies)
        ? props.adjacencies.map((value) => String(value)).filter(Boolean)
        : [],
    });
  }
  return entries;
};

export const prepareCountryStatsKernel = async (payload = {}) => {
  const common = {
    bundle: payload.bundle || {},
    code: payload.code || "",
    scenarioCatalog: payload.scenarioCatalog || [],
    fallbackCatalog: payload.fallbackCatalog || [],
  };

  const territorialBasis = await buildTargetStatsTerritorialBasisKernel(common);
  return {
    territorialBasis,
    dossier: buildTargetDossierKernel(common),
    middle: buildStatsWorkerMiddleContext({
      bundle: common.bundle,
      code: common.code,
      territorialBasis,
      forceReassess: Boolean(payload.forceReassess),
    }),
  };
};
