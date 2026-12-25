/*! Open Historia — the war room's shading of the ground on the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the war room shades on the map (WarRoomLayers.jsx warroom-shade-fill), read from the forces engine's own
// ground as a world keeps it (runtime/forces/tree/saved.js): who holds a place is asked of it, place by place, as
// everything that asks who holds a place asks it.
//
//   rehearsalShade   the days ahead rehearsed (AI/forcesApply.js rehearseForces): the ground the player would gain
//                    (green) and lose (red) by the end of them, against the ground as it stands now. "show the
//                    projected front as a faint overlay" (the owner's list of the old engine's rehearsal)
//
// A region is read across in rows, a place to a step of its own size, and each run of places along a row that the
// player gains or loses is a strip of it; a region gained or lost whole is its own outline. Nothing is cut: the
// strips lie side by side, and a strip's area is its share of the region's.
//
// Pure, and runs in bare node.

import { savedGround } from "../../runtime/forces/tree/saved.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { acrossLink } from "../../runtime/forces/atlas.js";
import { arrivesAt, networkOf, readLevels, releaseMorning } from "../../runtime/forces/supply.js";
import { armsReader } from "../../runtime/forces/arms.js";
import { commandSea } from "../../runtime/forces/naval.js";
import { regionPolygons } from "./forcesGroundJobs.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
const list = (value) => (Array.isArray(value) ? value : []);
// Whether a place lies inside some polygons (a MultiPolygon's coordinates, holes and all): (lng, lat) => boolean.
const insideOf = (polygons) => (lng, lat) => {
  let inside = false;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
        const [ax, ay] = ring[before];
        const [bx, by] = ring[at];
        if ((ay > lat) !== (by > lat) && lng < ((bx - ax) * (lat - ay)) / (by - ay) + ax) inside = !inside;
      }
    }
  }
  return inside;
};
// A region is read across in this many rows over its longer side.
export const SHADE_ROWS = 40;

// The box round some polygons: [west, south, east, north].
const boxOf = (polygons) => {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const polygon of list(polygons)) {
    for (const [lng, lat] of list(polygon[0])) {
      if (lng < west) west = lng;
      if (lng > east) east = lng;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  }
  return [west, south, east, north];
};

// A region read across in rows: each place asked `kindAt(lng, lat)`, a kind or "" for none. Returns its features
// ([{ kind, polygon }], the whole region where every place of it is one kind) and the km² of each kind.
export const shadeRegion = (atlas, index, kindAt, { rows = SHADE_ROWS } = {}) => {
  const region = atlas.regions[index];
  const polygons = regionPolygons(atlas, region.id) ?? [];
  if (polygons.length === 0) return { features: [], km2: {} };
  const inside = insideOf(polygons);
  const [west, south, east, north] = boxOf(polygons);
  const kx = Number(region.kx) || 111.32;
  const ky = Number(region.ky) || 111.32;
  const step = Math.max((east - west) * kx, (north - south) * ky) / rows;
  if (!(step > 0)) return { features: [], km2: {} };
  const dx = step / kx;
  const dy = step / ky;
  const strips = [];
  const counts = new Map();
  let places = 0;
  for (let y = south; y < north; y += dy) {
    let run = null;
    const close = () => {
      if (run) strips.push({ kind: run.kind, polygon: [[[run.from, y], [run.to, y], [run.to, y + dy], [run.from, y + dy], [run.from, y]]] });
      run = null;
    };
    for (let x = west; x < east; x += dx) {
      const cx = x + dx / 2;
      const cy = y + dy / 2;
      if (!inside(cx, cy)) {
        close();
        continue;
      }
      places += 1;
      const kind = kindAt(cx, cy);
      if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
      if (!kind) close();
      else if (run && run.kind === kind) run.to = x + dx;
      else {
        close();
        run = { kind, from: x, to: x + dx };
      }
    }
    close();
  }
  const share = (count) => (places > 0 ? Math.round((Number(region.areaKm2) || 0) * (count / places)) : 0);
  const km2 = Object.fromEntries([...counts].map(([kind, count]) => [kind, share(count)]));
  // (Every place of it one kind: the region's own outline, not its strips.)
  if (counts.size === 1 && [...counts.values()][0] === places) return { features: polygons.map((polygon) => ({ kind: [...counts.keys()][0], polygon })), km2 };
  return { features: strips, km2 };
};

const collect = (shaded) => {
  const features = [];
  const km2 = {};
  for (const { features: some, km2: areas } of shaded) {
    for (const { kind, polygon } of some) features.push({ type: "Feature", properties: { kind }, geometry: { type: "Polygon", coordinates: polygon } });
    for (const [kind, area] of Object.entries(areas)) km2[kind] = (km2[kind] ?? 0) + area;
  }
  return { shade: features.length > 0 ? { type: "FeatureCollection", features } : EMPTY, km2 };
};

// The supply of the player's ground and the enemy's, by area, as the engine works it out each morning
// (runtime/forces/supply.js networkOf: how far each region is from a source along laid ground; none reaches a pocket),
// for the war room's Supply key, as the old room shaded it (warRoomCells.js supplyShading):
//   stretched   the player's ground where its line is not laid in full, or less than full supply arrives
//   cut         the player's ground no line reaches: cut off
//   theirs-cut  the ground of those it is at war with that their own lines do not reach
// { shade: FeatureCollection of { kind, region }, km2: { stretched, cut, "theirs-cut" } }.
//   atlas, holders, ground   the engine's reading of the ground (runtime/forces/report.js readGround)
//   relations                runtime/forces/parties.js relationsOf, for the wars and who feeds whom
//   lines                    world.forces.lines: { regionId: 0..1 } for every region not laid in full
//   cities, capitalOf        the towns, and the capital the game names of a country: where its lines begin
//   era                      the war's era, for how far supply carries (constants.js SUPPLY_FULL_KM)
//   seaOpen                  (owner) => false where it cannot bring supply in by sea (a blockade), as the run is told
//   unitTypes                the unit types the war at sea is fought with (runtime/unitTypeSets.js armsOf)
//   fleets                   world.forces.fleets: whose warships command which water, which opens or shuts each coast
//                            to a country's shipping as the run's morning has it (runtime/forces/naval.js commandSea)
export const supplyShade = ({ atlas, holders, ground, relations, lines = null, cities = [], capitalOf = null, era = 2, player = "", seaOpen = null, fleets = [], unitTypes = [] } = {}) => {
  // (What each fleet can do is its unit type's: runtime/forces/arms.js.)
  const arms = armsReader(unitTypes);
  const own = nameKey(player);
  if (!atlas || !holders || !ground || !relations || !own) return { shade: EMPTY, km2: {} };
  // A morning of the engine's, as networkOf reads one: the ground, the lines and the towns.
  const cityRegions = new Uint8Array(atlas.regions.length);
  const towns = new Map();
  for (const city of list(cities)) {
    const region = atlas.regionAt(Number(city?.lng), Number(city?.lat));
    if (region < 0 || !city?.name) continue;
    cityRegions[region] = 1;
    if (!towns.has(region)) towns.set(region, []);
    towns.get(region).push({ name: String(city.name), capital: city.capital === true });
  }
  const seats = new Map();
  const morning = {
    networks: new Map(),
    atlas,
    holders,
    ground,
    relations,
    level: readLevels(atlas, lines),
    seaOpen: typeof seaOpen === "function" ? seaOpen : null,
    era,
    // (The fleets as the run enlists them, at their countries' ordinary worth: naval.js enlistFleets.)
    fleets: list(fleets)
      .filter((fleet) => Number.isFinite(fleet?.lng) && Number.isFinite(fleet?.lat))
      .map((fleet) => ({ ...fleet, quality: 1, attack: 1, gone: false, fig: arms.ship(fleet) })),
    cityRegions,
    anyCity: towns.size > 0,
    // (The region a country's capital is in, as the run finds it: run.js capitalRegionOf.)
    capitalRegionOf: (name) => {
      const key = nameKey(name);
      if (seats.has(key)) return seats.get(key);
      const said = typeof capitalOf === "function" ? nameKey(capitalOf(name)) : "";
      let seat = -1;
      for (const [region, found] of towns) {
        if (found.some((town) => (said ? nameKey(town.name) === said : town.capital && nameKey(holders.sovereign(region)) === key))) {
          seat = region;
          break;
        }
      }
      seats.set(key, seat);
      return seat;
    },
  };
  // Which coasts are open to whose shipping this morning: a blockade the world records shuts a country's sea, else the
  // fleets' command of the water decides, coast by coast (run.seaOpenAt, as networkOf asks it).
  commandSea(morning);
  const enemies = new Set(relations.enemiesOf(player).map((name) => nameKey(name)));
  const nets = new Map();
  const netOf = (name) => {
    const key = nameKey(name);
    if (!nets.has(key)) nets.set(key, networkOf(morning, name));
    return nets.get(key);
  };
  const features = [];
  const km2 = {};
  try {
    shadeRegions(atlas, holders, morning, own, enemies, netOf, era, features, km2);
  } finally {
    // (Its nets were made in the engine's core: let go.)
    releaseMorning(morning);
  }
  return { shade: features.length > 0 ? { type: "FeatureCollection", features } : EMPTY, km2 };
};
const shadeRegions = (atlas, holders, morning, own, enemies, netOf, era, features, km2) => {
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const holder = holders.holder(region);
    const key = nameKey(holder);
    let kind = "";
    if (key === own) {
      const net = netOf(holder);
      const far = net.far[region];
      // (A region whose line is still being laid is fed from the railhead, from a neighbour of its own the net reaches.)
      const laying = morning.level[region] < 1;
      const fed = laying ? (atlas.regions[region].links ?? []).some((at) => {
        const next = acrossLink(atlas.links[at], region);
        return nameKey(holders.holder(next)) === own && net.far[next] < Infinity;
      }) : far < Infinity;
      if (!fed) kind = "cut";
      else if (laying || arrivesAt(far, era) < 1) kind = "stretched";
    } else if (enemies.has(key) && !(netOf(holder).far[region] < Infinity)) kind = "theirs-cut";
    if (!kind) continue;
    const id = atlas.regions[region].id;
    const polygons = regionPolygons(atlas, id);
    if (!polygons?.length) continue;
    features.push({ type: "Feature", properties: { kind, region: id }, geometry: { type: "MultiPolygon", coordinates: polygons } });
    km2[kind] = (km2[kind] ?? 0) + Math.round(Number(atlas.regions[region].areaKm2) || 0);
  }
};

// A rehearsal's gains and losses for the player. { shade: FeatureCollection of { kind: "gained" | "lost" }, km2:
// { gained, lost } }.
//   atlas, holders   the map, and who holds each region by the records now (runtime/forces/report.js readGround)
//   before           the forces as they stand (their `tree`, `bases`, `shares`)
//   after            the forces at the end of the rehearsal (its result's `forces`)
//   flips            the regions handed over whole in it ([{ regionId, to }], in the order they fell)
export const rehearsalShade = ({ atlas, holders, before = {}, after = {}, flips = [], player = "" } = {}) => {
  const own = nameKey(player);
  if (!atlas || !holders || !own) return { shade: EMPTY, km2: {} };
  // Who holds each region by the records at the end of it: as now, but for the regions handed over whole.
  const handed = new Map();
  for (const flip of list(flips)) {
    const index = atlas.indexOf.get(String(flip?.regionId));
    if (index !== undefined && flip.to) handed.set(index, flip.to);
  }
  const holdersAfter = { ...holders, holder: (index) => (handed.has(index) ? handed.get(index) : holders.holder(index)) };
  const then = savedGround(atlas, holders, before);
  const later = savedGround(atlas, holdersAfter, after);
  const regions = new Set([...handed.keys(), ...then.regions(), ...later.regions()]);
  const shaded = [...regions].sort((one, other) => one - other).map((index) => shadeRegion(atlas, index, (lng, lat) => {
    const was = nameKey(then.holderAt(lng, lat, index)) === own;
    const will = nameKey(later.holderAt(lng, lat, index)) === own;
    return will && !was ? "gained" : was && !will ? "lost" : "";
  }));
  return collect(shaded);
};
