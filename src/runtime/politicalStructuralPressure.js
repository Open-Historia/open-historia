/*! Open Historia — structural world-to-politics pressure derivation (Continuum) */

import { getPoliticalProfileKey } from "./politicalActors.js";
import { compareGameDates, compareGameDatesNewestFirst, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { NATIONAL_NATIVE_METRICS } from "./statIndexDefinitions.js";
import { buildOwnerAliasMap, createOwnerResolver, regionBaseOwner } from "./ownerNames.js";
import { normalizeWarRecords } from "./warRecord.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round1 = (value) => Math.round(Number(value) * 10) / 10;
const asArray = (value) => Array.isArray(value) ? value : [];

const finite = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;

// Read the native owner, independent of dashboard definitions and custom copies.
const nativeReading = (record, metric, history = false) => {
  const definition = NATIONAL_NATIVE_METRICS[metric];
  const path = definition.path;
  const raw = history ? record?.[path.at(-1)] : path.reduce((value, key) => value?.[key], record);
  const value = finite(raw);
  return value !== null && value >= definition.minimum && value <= definition.maximum ? value : null;
};

const exposureMultiplier = (persistence, months) => {
  const p = clamp(Number(persistence) || 0, 0, 0.9999);
  const elapsed = Math.max(0, Number(months) || 0);
  if (elapsed <= 0) return 0;
  return (1 - Math.pow(p, elapsed)) / (1 - p);
};

const scaledSignal = ({ issue, salience, strain, lean = 0, persistence, source }, months) => {
  const multiplier = exposureMultiplier(persistence, months);
  const nextSalience = round1(clamp((Number(salience) || 0) * multiplier, 0, 100));
  const nextStrain = round1(clamp((Number(strain) || 0) * multiplier, 0, 100));
  if (nextSalience <= 0 && nextStrain <= 0) return null;
  return {
    issue,
    salience: nextSalience,
    strain: nextStrain,
    lean: round1(clamp(Number(lean) || 0, -100, 100)),
    persistence,
    source,
  };
};

const append = (signalsByPolity, polityKey, signal) => {
  if (!polityKey || !signal) return;
  if (!signalsByPolity[polityKey]) signalsByPolity[polityKey] = [];
  signalsByPolity[polityKey].push(signal);
};

// One resolver per derivation: every stats key, relation side and war participant
// names a polity, and the same few hundred names repeat across thousands of
// rows. An exact Political Actor key answers at once; anything else goes through
// the full profile lookup once and is remembered for the rest of the call.
const polityKeyResolver = (world) => {
  const byPolity = world?.politicalActors?.byPolity || {};
  const known = new Map();
  return (token) => {
    const name = clean(token);
    if (!name) return "";
    const key = Object.hasOwn(byPolity, name) ? name : (known.has(name) ? known.get(name) : getPoliticalProfileKey(world, name));
    known.set(name, key);
    return key && clean(world?.polityOverrides?.[key]?.status).toLowerCase() !== "dissolved" ? key : "";
  };
};

const source = ({ id, date, note }) => ({
  kind: "structural",
  id: clean(id),
  date: clean(date),
  note: clean(note),
});


// Exact canonical key wins; a sole legacy alias may be read, but two aliases
// without an authoritative key do not supply a defensible single reading.
const singleSourceByPolity = (records, polityKeyFor) => {
  const sources = new Map();
  for (const [key, record] of Object.entries(records || {})) {
    const polity = polityKeyFor(key);
    if (!polity) continue;
    const entries = sources.get(polity) || [];
    entries.push({ key, record });
    sources.set(polity, entries);
  }
  return new Map([...sources].flatMap(([polity, entries]) => {
    const source = entries.find(entry => entry.key === polity) || (entries.length === 1 ? entries[0] : null);
    return source ? [[polity, source.record]] : [];
  }));
};

const previousStatsSample = (series, fromDate, updatedAt) => {
  if (!isCanonicalGameDate(updatedAt)) return null;
  return asArray(series)
    .filter(entry => isCanonicalGameDate(entry?.date)
      && compareGameDates(entry.date, updatedAt) < 0
      && (!fromDate || compareGameDates(entry.date, fromDate) <= 0))
    .sort((left, right) => compareGameDatesNewestFirst(left.date, right.date))[0] || null;
};

// A threshold breach is ongoing exposure; an observed change is a bounded
// one-off increment. Never multiply a newly observed shock by the whole skip.
const economicSignal = (spec, months, persistentSeverity, shockSeverity) => {
  const make = (severity, duration) => severity === null ? null : scaledSignal({
    ...spec,
    salience: spec.salience[0] + spec.salience[1] * severity,
    strain: spec.strain[0] + spec.strain[1] * severity,
  }, duration);
  const ongoing = make(persistentSeverity, months);
  const shock = make(shockSeverity, Math.min(1, months));
  if (!ongoing || !shock) return ongoing || shock;
  return { ...ongoing, salience: Math.max(ongoing.salience, shock.salience), strain: Math.max(ongoing.strain, shock.strain) };
};

// The Politics view and the simulation use the same thresholds. A movement
// needs two readings; a high level (or a contraction) stands on its own.
const economicReadings = (sheet, previous, history) => {
  const reading = (key, high, jump) => {
    const value = nativeReading(sheet, key);
    const prior = nativeReading(previous, key, history);
    const change = value !== null && prior !== null ? value - prior : null;
    const ongoing = value !== null && (key === "gdpGrowth" ? value < 0 : value >= high);
    const shock = jump !== undefined && change !== null && change >= jump;
    return { key, value, prior, change, ongoing, shock };
  };
  return {
    growth: reading("gdpGrowth"),
    prices: reading("inflation", 8, 2),
    jobs: reading("unemployment", 10, 1.5),
  };
};

// Public readings only. Never hand the drawer (or an Advisor draft) political
// actors, private issue weights, structural sources, custom copies or forecasts.
export const domesticEconomySnapshot = ({ sheet, history, date } = {}) => {
  if (!isCanonicalGameDate(date) || !sheet || sheet.continuity?.progressionBlocked
    || sheet.continuity?.territorialPendingRegionIds?.length) return null;
  const { assessedDate, lastProgressedDate } = sheet.continuity || {};
  if ([assessedDate, lastProgressedDate].some(value => value && (!isCanonicalGameDate(value) || compareGameDates(value, date) > 0))) return null;
  const previous = previousStatsSample(history, null, date);
  const rows = Object.values(economicReadings(sheet, previous, true))
    .filter(row => row.value !== null)
    .map(({ key, value, change, ongoing, shock }) => ({ key, value, change, pressure: ongoing || shock }));
  if (!rows.length) return null;
  return { rows, since: rows.some(row => row.change !== null) ? previous.date : null };
};

const statsSignals = ({ world, previousWorld, fromDate, months, updatedAt, signalsByPolity, polityKeyFor }) => {
  const sheets = singleSourceByPolity(world.countryStats, polityKeyFor);
  const priorSheets = previousWorld ? singleSourceByPolity(previousWorld.countryStats, polityKeyFor) : null;
  const histories = priorSheets ? null : singleSourceByPolity(world.countryStatsHistory, polityKeyFor);
  for (const [polityKey, sheet] of sheets) {
    if (!sheet || typeof sheet !== "object") continue;
    const previous = priorSheets ? priorSheets.get(polityKey) : previousStatsSample(histories.get(polityKey), fromDate, updatedAt);
    const { growth, prices, jobs } = economicReadings(sheet, previous, !priorSheets);

    if (growth.ongoing) {
      const gdpGrowth = growth.value;
      const severity = clamp((-gdpGrowth) / 8, 0, 1);
      append(signalsByPolity, polityKey, scaledSignal({
        issue: "economic_stress",
        salience: 4 + (8 * severity),
        strain: 5 + (12 * severity),
        lean: 100,
        persistence: 0.8,
        source: source({ id: `stats:${polityKey}:gdp-growth`, date: updatedAt, note: `Negative GDP growth (${gdpGrowth}%).` }),
      }, months));
    }

    if (prices.ongoing || prices.shock) {
      const { value: inflation, prior: previousInflation } = prices;
      const persistent = prices.ongoing ? clamp((inflation - 8) / 20, 0, 1) : null;
      const shock = prices.shock ? clamp(prices.change / 10, 0, 1) : null;
      append(signalsByPolity, polityKey, economicSignal({
        issue: "cost_of_living",
        salience: [3, 10],
        strain: [4, 14],
        lean: 100,
        persistence: 0.78,
        source: source({ id: `stats:${polityKey}:inflation`, date: updatedAt, note: persistent !== null ? `Elevated inflation (${inflation}%).` : `Inflation rose from ${previousInflation}% to ${inflation}%.` }),
      }, months, persistent, shock));
      append(signalsByPolity, polityKey, economicSignal({
        issue: "economic_stress",
        salience: [2, 5],
        strain: [2, 8],
        lean: 100,
        persistence: 0.8,
        source: source({ id: `stats:${polityKey}:inflation-stress`, date: updatedAt, note: `Inflation contributes to broader economic stress (${inflation}%).` }),
      }, months, persistent, shock));
    }

    if (jobs.ongoing || jobs.shock) {
      const { value: unemployment, prior: previousUnemployment } = jobs;
      const persistent = jobs.ongoing ? clamp((unemployment - 10) / 15, 0, 1) : null;
      const shock = jobs.shock ? clamp(jobs.change / 8, 0, 1) : null;
      append(signalsByPolity, polityKey, economicSignal({
        issue: "unemployment",
        salience: [3, 9],
        strain: [4, 12],
        lean: 100,
        persistence: 0.82,
        source: source({ id: `stats:${polityKey}:unemployment`, date: updatedAt, note: persistent !== null ? `Elevated unemployment (${unemployment}%).` : `Unemployment rose from ${previousUnemployment}% to ${unemployment}%.` }),
      }, months, persistent, shock));
      append(signalsByPolity, polityKey, economicSignal({
        issue: "economic_stress",
        salience: [2, 4],
        strain: [3, 7],
        lean: 100,
        persistence: 0.8,
        source: source({ id: `stats:${polityKey}:unemployment-stress`, date: updatedAt, note: `Labour-market weakness contributes to broader economic stress (${unemployment}% unemployment).` }),
      }, months, persistent, shock));
    }

    const stability = nativeReading(sheet, "nationalStability");
    const previousStability = nativeReading(previous, "nationalStability", !priorSheets);
    const stabilityDrop = stability != null && previousStability != null ? previousStability - stability : 0;
    if (stability != null && (stability <= 35 || stabilityDrop >= 8)) {
      const persistent = stability <= 35 ? clamp((35 - stability) / 25, 0, 1) : null;
      const shock = stabilityDrop >= 8 ? clamp(stabilityDrop / 30, 0, 1) : null;
      append(signalsByPolity, polityKey, economicSignal({
        issue: "institutional_trust",
        salience: [2, 6],
        strain: [5, 12],
        lean: 0,
        persistence: 0.84,
        source: source({ id: `stats:${polityKey}:stability`, date: updatedAt, note: persistent !== null ? `Low national stability (${stability}/100).` : `National stability fell from ${previousStability} to ${stability}/100.` }),
      }, months, persistent, shock));
    }
  }
};

const relationSignals = ({ world, months, updatedAt, signalsByPolity, polityKeyFor, ownerKeyFor }) => {
  const pairs = new Map();
  for (const relation of asArray(world?.relations)) {
    const score = finite(relation?.score);
    if (score == null || score < -100 || score > 100) continue;
    const left = ownerKeyFor(relation?.a);
    const right = ownerKeyFor(relation?.b);
    const sides = [left, right].sort();
    if (!sides[0] || sides[0] === sides[1]) continue;
    const key = JSON.stringify(sides);
    const exact = clean(relation.a) === left && clean(relation.b) === right;
    const prior = pairs.get(key);
    // Prefer canonical endpoints. At equal authority, the last record wins,
    // as in the diplomatic director's pair map. Apply the threshold afterwards.
    if (!prior || exact || !prior.exact) pairs.set(key, { sides, score, exact });
  }
  const byPolity = new Map();
  for (const { sides, score } of pairs.values()) {
    if (score > -40) continue;
    for (const token of sides) {
      const polityKey = polityKeyFor(token);
      if (!polityKey) continue;
      const current = byPolity.get(polityKey) || { worst: 0, count: 0 };
      current.worst = Math.min(current.worst, score);
      current.count += 1;
      byPolity.set(polityKey, current);
    }
  }

  for (const [polityKey, state] of byPolity) {
    const severity = clamp((-40 - state.worst) / 60, 0, 1);
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "security",
      salience: 2 + (6 * severity) + Math.min(4, Math.max(0, state.count - 1)),
      strain: 1 + (4 * severity),
      lean: 45 + (35 * severity),
      persistence: 0.76,
      source: source({ id: `relations:${polityKey}`, date: updatedAt, note: `${state.count} materially strained/hostile bilateral relationship(s); worst score ${state.worst}.` }),
    }, months));
  }
};

const MONTH_DAYS = 365.2425 / 12;
const activeWar = war => clean(war?.status).toLowerCase() === "active";
const warSignals = ({ world, previousWorld, fromDate, months, updatedAt, signalsByPolity, polityKeyFor }) => {
  const byPolity = new Map();
  const priorWars = new Map(normalizeWarRecords(previousWorld?.wars)
    .map(war => [war.id, new Set(activeWar(war) ? [...war.sideA, ...war.sideB].map(polityKeyFor).filter(Boolean) : [])]));
  for (const war of normalizeWarRecords(world?.wars)) {
    if (!activeWar(war)) continue;
    const ageDays = diffGameDays(war.startedDate, updatedAt);
    if (ageDays !== null && ageDays < 0) continue;
    const participants = new Set([...war.sideA, ...war.sideB].map(polityKeyFor).filter(Boolean));
    for (const polityKey of participants) {
      const wasFighting = priorWars.get(war.id)?.has(polityKey);
      let exposure = ageDays === null ? (wasFighting ? months : Math.min(1, months)) : Math.min(months, ageDays / MONTH_DAYS);
      // A new participant in an older war has no known join date here.
      // Bound the exposure instead of assigning the entire war's history.
      if (previousWorld && !wasFighting && (priorWars.has(war.id) || !isCanonicalGameDate(war.startedDate)
        || !isCanonicalGameDate(fromDate) || compareGameDates(war.startedDate, fromDate) < 0)) exposure = Math.min(exposure, 1);
      const state = byPolity.get(polityKey) || { count: 0, longestDays: 0, exposure: 0, sumExposure: 0 };
      state.count += 1;
      state.longestDays = Math.max(state.longestDays, ageDays ?? 0);
      state.exposure = Math.max(state.exposure, exposure);
      state.sumExposure += exposure;
      byPolity.set(polityKey, state);
    }
  }

  for (const [polityKey, state] of byPolity) {
    const concurrency = state.exposure > 0 ? Math.max(0, state.sumExposure / state.exposure - 1) : 0;
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "security",
      salience: 8 + Math.min(8, concurrency * 2),
      strain: 7 + Math.min(8, concurrency * 2),
      lean: 75,
      persistence: 0.88,
      source: source({ id: `wars:${polityKey}:active`, date: updatedAt, note: `Direct belligerent in ${state.count} active war(s).` }),
    }, state.exposure));

    // Compatibility for unnormalized worlds with no native weariness ledger.
    if (!Array.isArray(world.warWeariness) && state.longestDays >= 90) {
      const ageSeverity = clamp((state.longestDays - 90) / 720, 0, 1);
      append(signalsByPolity, polityKey, scaledSignal({
        issue: "war_weariness",
        salience: 2 + (10 * ageSeverity),
        strain: 4 + (14 * ageSeverity),
        lean: 100,
        persistence: 0.91,
        source: source({ id: `wars:${polityKey}:weariness`, date: updatedAt, note: `Sustained active war exposure (${state.longestDays} days).` }),
      }, Math.min(state.exposure, (state.longestDays - 90) / MONTH_DAYS)));
    }
  }

  // The settled native war ledger is sparse by design: no row means zero.
  // Its score already incorporates actual war conditions. Do not add a second
  // age-based estimate on top, and let residual weariness matter after peace.
  const weariness = singleSourceByPolity(Object.fromEntries(asArray(world.warWeariness)
    .map(row => [clean(row?.country), row?.value])), polityKeyFor);
  for (const [polityKey, value] of weariness) {
    if (finite(value) === null || value <= 0 || value > 100) continue;
    const severity = value / 100;
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "war_weariness",
      salience: 12 * severity,
      strain: 18 * severity,
      lean: 100,
      persistence: 0.91,
      source: source({ id: `wars:${polityKey}:weariness`, date: updatedAt, note: `Native war weariness (${value}/100).` }),
    }, byPolity.get(polityKey)?.exposure ?? months));
  }
};

const ownerResolver = (world, polityKeyFor) => {
  const fold = createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
  return token => polityKeyFor(token) || fold(token);
};

// A compact catalog represents the rendered region partition. Without it
// only explicit owner rows are known; never treat sparse overrides as the map.
export const politicalTerritorySnapshot = (world, regionCatalog = [], polityKeyFor = polityKeyResolver(world), ownerKeyFor = ownerResolver(world, polityKeyFor)) => {
  const overrides = world?.regionOwnershipOverrides || {};
  const regions = new Map(asArray(regionCatalog).filter(row => clean(row?.id)).map(row => [clean(row.id), row]));
  const owners = new Map();
  const held = {};
  const add = (id, token) => {
    const owner = ownerKeyFor(token);
    if (!owner) return;
    owners.set(id, owner);
    const key = polityKeyFor(owner);
    if (key) held[key] = (held[key] || 0) + 1;
  };
  let basis = "";
  if (regions.size) {
    // Identify the exact partition and baked ownership, not the current
    // mutable overrides, when comparing clock snapshots after a worker gap.
    let hash = 2166136261;
    for (const id of [...regions.keys()].sort()) {
      const base = regionBaseOwner(regions.get(id));
      for (const char of JSON.stringify([id, base])) {
        hash ^= char.codePointAt(0);
        hash = Math.imul(hash, 16777619);
      }
      add(id, Object.hasOwn(overrides, id) ? overrides[id] : base);
    }
    if (owners.size === regions.size) basis = `catalog:${regions.size}:${(hash >>> 0).toString(16)}`;
  } else {
    for (const [id, token] of Object.entries(overrides)) add(id, token);
  }
  return { owners, held, basis };
};

export const heldRegionCounts = (world, polityKeyFor = polityKeyResolver(world), regionCatalog = []) =>
  politicalTerritorySnapshot(world, regionCatalog, polityKeyFor).held;

// How much of a polity an area is: its share of what the polity administers
// when that is known, else a plain region count.
const areaSeverity = (count, total) => (total > 0
  ? clamp((count / total) * 3, 0, 1)
  : clamp(count / 30, 0, 1));

// Groups (world.groupAreas) controlling regions a polity administers: a state
// that does not hold its own ground faces regional and security pressure.
const groupControlSignals = ({ world, months, updatedAt, signalsByPolity, polityKeyFor, territory }) => {
  const { owners, held, basis } = territory;
  const byPolity = new Map();
  for (const [regionId, group] of Object.entries(world?.groupAreas || {})) {
    const polityKey = clean(group) ? polityKeyFor(owners.get(regionId)) : "";
    if (!polityKey) continue;
    const state = byPolity.get(polityKey) || { regions: 0, groups: new Set() };
    state.regions += 1;
    state.groups.add(clean(group));
    byPolity.set(polityKey, state);
  }

  for (const [polityKey, state] of byPolity) {
    const severity = areaSeverity(state.regions, basis ? held[polityKey] || 0 : 0);
    const note = `${state.regions} region(s) controlled by ${state.groups.size} group(s) outside the government's control.`;
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "regionalism",
      salience: 3 + (9 * severity),
      strain: 3 + (10 * severity),
      lean: 55,
      persistence: 0.86,
      source: source({ id: `groups:${polityKey}:regionalism`, date: updatedAt, note }),
    }, months));
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "security",
      salience: 4 + (8 * severity),
      strain: 3 + (9 * severity),
      lean: 65,
      persistence: 0.86,
      source: source({ id: `groups:${polityKey}:security`, date: updatedAt, note }),
    }, months));
  }
};

// Ground a polity is sovereign over but does not hold (an occupation), and
// ground it claims that another polity holds, press on sovereignty and
// national identity; an occupation far more than a standing claim.
const unheldTerritorySignals = ({ world, months, updatedAt, signalsByPolity, polityKeyFor, ownerKeyFor, territory }) => {
  const { owners, held, basis } = territory;
  const sovereigns = world?.regionSovereigntyOverrides || {};
  const occupied = new Map();
  const claimed = new Map();
  const count = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  for (const [regionId, sovereign] of Object.entries(sovereigns)) {
    const polityKey = polityKeyFor(sovereign);
    const holder = owners.get(regionId);
    if (polityKey && holder && holder !== polityKey) count(occupied, polityKey);
  }
  for (const [regionId, claimants] of Object.entries(world?.regionClaimants || {})) {
    const holder = owners.get(regionId);
    if (!holder) continue;
    const sovereign = ownerKeyFor(sovereigns[regionId]) || holder;
    for (const polityKey of new Set(asArray(claimants).map(polityKeyFor))) {
      if (polityKey && polityKey !== holder && polityKey !== sovereign) count(claimed, polityKey);
    }
  }

  for (const [polityKey, regions] of occupied) {
    const severity = areaSeverity(regions, basis ? (held[polityKey] || 0) + regions : 0);
    const note = `${regions} region(s) under its sovereignty held by another power.`;
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "sovereignty",
      salience: 4 + (10 * severity),
      strain: 5 + (12 * severity),
      lean: 85,
      persistence: 0.88,
      source: source({ id: `territory:${polityKey}:occupied`, date: updatedAt, note }),
    }, months));
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "national_identity",
      salience: 3 + (8 * severity),
      strain: 3 + (9 * severity),
      lean: 65,
      persistence: 0.88,
      source: source({ id: `territory:${polityKey}:occupied-identity`, date: updatedAt, note }),
    }, months));
  }

  for (const [polityKey, regions] of claimed) {
    const severity = clamp(regions / 20, 0, 1);
    const note = `Claims ${regions} region(s) another polity holds.`;
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "sovereignty",
      salience: 1 + (4 * severity),
      strain: 1 + (3 * severity),
      lean: 60,
      persistence: 0.8,
      source: source({ id: `territory:${polityKey}:claims`, date: updatedAt, note }),
    }, months));
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "national_identity",
      salience: 2 + (5 * severity),
      strain: 1 + (4 * severity),
      lean: 55,
      persistence: 0.8,
      source: source({ id: `territory:${polityKey}:claims-identity`, date: updatedAt, note }),
    }, months));
  }
};

// An open puppet feels its overlord's direction as a sovereignty question, the
// more so the less loyal it is. A covert arrangement is not public, so it moves
// no public opinion.
const puppetSignals = ({ world, months, updatedAt, signalsByPolity, polityKeyFor }) => {
  for (const row of asArray(world?.puppets)) {
    if (clean(row?.status).toLowerCase() !== "active" || clean(row?.secrecy).toLowerCase() === "covert") continue;
    const polityKey = polityKeyFor(row?.puppet);
    if (!polityKey || polityKey === polityKeyFor(row?.overlord)) continue;
    const loyalty = finite(row?.loyalty);
    const severity = clamp(1 - ((loyalty ?? 50) / 100), 0, 1);
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "sovereignty",
      salience: 4 + (6 * severity),
      strain: 3 + (9 * severity),
      lean: 80,
      persistence: 0.9,
      source: source({ id: `puppets:${polityKey}`, date: updatedAt, note: `Openly directed by a foreign overlord (${clean(row?.kind) || "subordinate"}).` }),
    }, months));
  }
};

// A net loss is an observed transition, not an increase/decrease in the
// number of override rows. An untagged legacy clock has no comparable map.
const territoryLossSignals = ({ world, previousWorld, regionCatalog, months, updatedAt, signalsByPolity, polityKeyFor, ownerKeyFor, territory }) => {
  const net = new Map();
  let beforeCounts = {};
  if (previousWorld) {
    const before = politicalTerritorySnapshot(previousWorld, regionCatalog, polityKeyFor, ownerKeyFor);
    beforeCounts = before.held;
    const change = (key, delta) => { if (key) net.set(key, (net.get(key) || 0) + delta); };
    for (const [id, oldOwner] of before.owners) {
      const newOwner = territory.owners.get(id);
      if (!newOwner || newOwner === oldOwner) continue;
      change(polityKeyFor(oldOwner), 1);
      change(polityKeyFor(newOwner), -1);
    }
  } else if (territory.basis && world?.politicalSimulation?.heldRegionBasis === territory.basis) {
    beforeCounts = Object.fromEntries(singleSourceByPolity(world.politicalSimulation.heldRegions, polityKeyFor));
    for (const [polityKey, before] of Object.entries(beforeCounts)) {
      if (finite(before) !== null) net.set(polityKey, before - (territory.held[polityKey] || 0));
    }
  }
  for (const [polityKey, lost] of net) {
    if (lost <= 0) continue;
    const share = territory.basis ? (lost / Math.max(1, beforeCounts[polityKey] || 0)) * 4 : 0;
    const severity = clamp(Math.max(share, lost / 20), 0, 1);
    append(signalsByPolity, polityKey, scaledSignal({
      issue: "national_identity",
      salience: 3 + (9 * severity),
      strain: 3 + (10 * severity),
      lean: 75,
      persistence: 0.85,
      source: source({ id: `territory:${polityKey}:lost`, date: updatedAt, note: `Lost ${lost} region(s) since the last political update.` }),
    }, Math.min(1, months)));
  }
};

// This is a DERIVATION boundary only. It reads canonical world ledgers/stats and
// emits already-structured pressure signals for existing Political Actors. It
// never creates actors, edits Stats/war/diplomatic state, or emits timeline news.
// `groups` false while groups are switched off for the game
// (server/gameFeatures.js): their areas press on no one, as puppets do not.
export const derivePoliticalStructuralSignals = (world, { months = 0, updatedAt = "", fromDate = "", previousWorld = null, regionCatalog = [], territorySnapshot = null, groups = true } = {}) => {
  const elapsed = Math.max(0, Number(months) || 0);
  const signalsByPolity = {};
  if (elapsed <= 0 || !world?.politicalActors?.byPolity) return signalsByPolity;

  const polityKeyFor = polityKeyResolver(world);
  const ownerKeyFor = ownerResolver(world, polityKeyFor);
  const territory = territorySnapshot || politicalTerritorySnapshot(world, regionCatalog, polityKeyFor, ownerKeyFor);
  const context = { world, previousWorld, fromDate, months: elapsed, updatedAt, signalsByPolity, polityKeyFor, ownerKeyFor, regionCatalog, territory };
  statsSignals(context);
  relationSignals(context);
  warSignals(context);
  if (groups) groupControlSignals(context);
  unheldTerritorySignals(context);
  puppetSignals(context);
  territoryLossSignals(context);

  return Object.fromEntries(
    Object.entries(signalsByPolity)
      .filter(([, signals]) => signals.length)
      .sort(([left], [right]) => left.localeCompare(right)),
  );
};
