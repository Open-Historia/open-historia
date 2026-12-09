/*! Open Historia — forces: the army a country keeps, and calling up the rest © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "troops shouldnt just be deployed along borders for stuff, you should need to
// manually deploy them there" (the owner, 2026-11-14). The old engine raised an
// army for each battlefield the day a war touched a border, lined up along it,
// and a country in three wars had three armies.
//
// Here a country has one army, in the world, in peace as in war:
//
//   how big        what it can field in all is its weight (its people and what
//                  its forces have to spend: runtime/countryWeight.js) times
//                  FORMATIONS_PER_POINT. In peace it keeps STANDING_SHARE of
//                  that under arms
//   where          at home, in bases: "the random scattered troops is super
//                  wierd. there is no organization seemingly" (the owner,
//                  2026-11-15). An army is not sprinkled a formation a town.
//                  It stands in a few bases, a body of formations each
//                  (BASE_SIZE), at its capital first and then its largest
//                  towns, drawn up on the golden spiral round each and
//                  stationed there (state.js MODES): dug in as a base is,
//                  and one mark on the map from afar. Never along a border.
//                  Whoever commands it sends it where it is wanted, and it
//                  has to march there
//   calling up     the rest is called up when its commander says (the player,
//                  or the staff of a country nobody plays when it goes to
//                  war). The men come in over weeks, by the country's
//                  mustering curve (runtime/mustering.js), and each new
//                  formation forms up in one of its towns
//
// Pure, and runs in bare node.

import { BASE_WORKS_MOST, FORMATIONS_PER_OWNER_MOST, SPREAD_KM } from "./constants.js";
import { offsetBy, spiralStep } from "./globe.js";
import { nameKey } from "./parties.js";

// The formations a country fields for each point of its weight when all are called up, and the share it keeps in peace.
// "there are so few formations and troops, make it so there are like 4 times more" (the owner, 2026-11-26): it was
// 6, and is four times that. A formation is as many men as ever (constants.js MEN_PER_FORMATION), so a country has
// four times the men under arms too, as far as its people can give them (begin.js, run.js callUp).
export const FORMATIONS_PER_POINT = 24;
// What it was before that, for a save whose armies were raised then (state.js perPoint).
export const FORMATIONS_PER_POINT_FIRST = 6;
export const STANDING_SHARE = 0.25;
export const ARMY_LEAST = 2;
// The share of a country's formations that are armour (horse, before the tank) and artillery, by era.
export const ARMOUR_SHARE = Object.freeze([0.15, 0.15, 0.1, 0.3]);
export const ARTILLERY_SHARE = Object.freeze([0.1, 0.1, 0.15, 0.15]);
// The capital counts as this many people more, when troops are shared out among a country's towns.
const CAPITAL_PEOPLE = 2000000;
// How many of its towns a country's army stands in at most, and how many formations a base holds: a body four
// times what it was when armies were a quarter the size, so that a country has as many bases as it had, each the
// larger.
const STATIONS_MOST = 12;
export const BASE_SIZE = 16;
// In a base its formations stand closer than they do sent somewhere in the field (SPREAD_KM): this share of it.
const BASE_GAP_SHARE = 0.5;

// All a country can field, and what it keeps in peace. `perPoint`, the formations a point of weight stands for:
// the game's own (FORMATIONS_PER_POINT) unless what an older save was raised at is asked.
export const armySizeOf = (weight, perPoint = FORMATIONS_PER_POINT) => Math.min(FORMATIONS_PER_OWNER_MOST, Math.max(ARMY_LEAST, Math.round((Number(weight) > 0 ? Number(weight) : 1) * perPoint)));
export const standingSizeOf = (weight, perPoint = FORMATIONS_PER_POINT) => Math.max(1, Math.round(armySizeOf(weight, perPoint) * STANDING_SHARE));

// A key that spreads equal things evenly: the fractional part of a multiple of the golden ratio.
const spread = (index) => {
  const turned = (index + 1) * 0.6180339887498949;
  return turned - Math.floor(turned);
};

// The kinds of `count` formations: so many armour and so many artillery,
// spread through the list rather than bunched at one end, the rest infantry.
//   mix   a country's own shares ({ armour, artillery }, each 0 to 1 or null for the era's)
export const kindsOf = (count, era, mix = null) => {
  const armourShare = mix && Number.isFinite(mix.armour) && mix.armour !== null ? mix.armour : ARMOUR_SHARE[era];
  const artilleryShare = mix && Number.isFinite(mix.artillery) && mix.artillery !== null ? mix.artillery : ARTILLERY_SHARE[era];
  const armour = Math.min(count, Math.round(count * armourShare));
  const artillery = Math.min(count - armour, Math.round(count * artilleryShare));
  const ranked = Array.from({ length: count }, (_, index) => index).sort((a, b) => spread(a) - spread(b) || a - b);
  const kinds = new Array(count).fill("infantry");
  ranked.forEach((rank, turn) => {
    if (turn < armour) kinds[rank] = "armor";
    else if (turn < armour + artillery) kinds[rank] = "artillery";
  });
  return kinds;
};

// What `count` formations are raised as: [{ kind, unitType }], the kinds of kindsOf, with so many of them of the
// country's own troop types where the scenario gives a type a share of its fielders' armies (troopTypes.js
// mixTypesOf): each type round(count * share) of them, in the list's order, no more in all than `count`. They take
// the places last in kindsOf's spread, those of its infantry first, so that a country's armour and artillery are
// what its mix says for as long as its types leave room for them, and each takes its type's base kind.
//   types   the country's own mix of troop types ([] or none: kindsOf's kinds, each of no type)
export const makeupOf = (count, era, mix = null, types = []) => {
  const kinds = kindsOf(count, era, mix);
  const makeup = kinds.map((kind) => ({ kind, unitType: "" }));
  const own = Array.isArray(types) ? types.filter((type) => Number(type?.share) > 0) : [];
  if (own.length === 0 || count <= 0) return makeup;
  const ranked = Array.from({ length: count }, (_, index) => index).sort((a, b) => spread(a) - spread(b) || a - b).reverse();
  let next = 0;
  for (const type of own) {
    const many = Math.min(count - next, Math.round(count * Number(type.share)));
    for (let turn = 0; turn < many; turn += 1) makeup[ranked[next + turn]] = { kind: type.base, unitType: type.id };
    next += many;
  }
  return makeup;
};

// `count` things shared among holders by their weights, whole numbers that add
// up to it: what is left over goes to the largest remainders, the earlier first.
export const shareOut = (count, weights) => {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (!(total > 0) || !(count > 0)) return weights.map(() => 0);
  const exact = weights.map((weight) => (count * Math.max(0, weight)) / total);
  const shares = exact.map((value) => Math.floor(value));
  let left = count - shares.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => index).sort((a, b) => (exact[b] - shares[b]) - (exact[a] - shares[a]) || a - b);
  for (let turn = 0; left > 0; turn += 1, left -= 1) shares[order[turn % order.length]] += 1;
  return shares;
};

// The region each town of a map lies in, found once for that map and that list of towns: a call-up asks for its
// country's stations every day it musters, in every copy of a war its commander tries a plan on, and finding every
// town's region afresh each time was most of the time a commander took to look at a war of a whole world.
const townRegions = new WeakMap();
const townRegionsOf = (atlas, towns) => {
  let byAtlas = townRegions.get(towns);
  if (!byAtlas) {
    byAtlas = new WeakMap();
    townRegions.set(towns, byAtlas);
  }
  let regions = byAtlas.get(atlas);
  if (!regions || regions.length !== towns.length) {
    regions = towns.map((city) => atlas.regionAt(Number(city?.lng), Number(city?.lat)));
    byAtlas.set(atlas, regions);
  }
  return regions;
};

// The places a country's army stands at home: its own towns on ground it
// holds (its capital first, then the larger), or, on a map with no towns of
// its, the middles of its largest regions. [{ lng, lat, weight, region }]
//   cities     [{ name, lng, lat, population, capital }]
//   holderOf   (region index) => who holds it
export const stationsOf = (atlas, owner, { cities = [], holderOf } = {}) => {
  const key = nameKey(owner);
  // (Each region asked of once: a country's towns are many to a region.)
  const asked = new Map();
  const mine = (region) => {
    if (region < 0) return false;
    let yes = asked.get(region);
    if (yes === undefined) {
      yes = nameKey(holderOf(region)) === key;
      asked.set(region, yes);
    }
    return yes;
  };
  const stations = [];
  const towns = Array.isArray(cities) ? cities : [];
  const regions = townRegionsOf(atlas, towns);
  for (let at = 0; at < towns.length; at += 1) {
    const city = towns[at];
    const lng = Number(city?.lng);
    const lat = Number(city?.lat);
    const region = regions[at];
    if (!mine(region)) continue;
    stations.push({ lng, lat, region, weight: Math.sqrt(Math.max(10000, Number(city.population) || 0) + (city.capital ? CAPITAL_PEOPLE : 0)), name: String(city.name ?? "") });
  }
  if (stations.length === 0) {
    for (const region of atlas.regions) {
      if (mine(region.index)) stations.push({ lng: region.at[0], lat: region.at[1], region: region.index, weight: Math.sqrt(Math.max(1, region.areaKm2)), name: region.name || region.id });
    }
  }
  stations.sort((one, other) => other.weight - one.weight || (one.name < other.name ? -1 : one.name > other.name ? 1 : one.region - other.region));
  return stations.slice(0, STATIONS_MOST);
};

// The stations an army of so many formations stands in: its bases. As many as hold it a body of BASE_SIZE
// each, the first of its stations first.
export const basesFor = (stations, count) => {
  const places = Array.isArray(stations) ? stations : [];
  return places.slice(0, Math.max(1, Math.min(places.length, Math.ceil(count / BASE_SIZE))));
};

// "make it so troops cant be stacked on top of each other and they do the golden spiral thing that the other things
// do" (the owner, 2026-11-26). A base stood in a square block round its station, and a place of the block off the
// station's own region (in the sea off a coastal town, across a border) was given up for the station itself: a
// great country's base at a port was a hundred formations and more on one point. Now its formations stand on the
// golden spiral round the station (globe.js spiralStep), as anything gathered round one place is spread, each with
// as much ground as a square of the base's spacing gave it (a step of the spiral that spacing over the square root
// of pi), and a place of the spiral off ground the owner may stand on is passed over for the next one, so that no
// two stand on one place.
const SQRT_PI = Math.sqrt(3.141592653589793);
// How many places of the spiral are looked at, at most, for each formation a base is to hold.
const SPIRAL_LOOK = 8;
const SPIRAL_LOOK_LEAST = 256;
// The base's spacing: how far apart its formations stand (BASE_GAP_SHARE of what they stand apart sent somewhere).
export const baseGap = (era) => SPREAD_KM[Math.max(0, Math.min(SPREAD_KM.length - 1, Math.round(Number(era) || 0)))] * BASE_GAP_SHARE;
// A step of a base's spiral, in km: the ground a square of the base's spacing gives each, round.
export const baseSpiralStep = (era) => baseGap(era) / SQRT_PI;

// The region each place of a station's spiral lies in, found once for a map: the places are the same every time.
const spirals = new WeakMap();
const spiralOf = (atlas, station, era, scale) => {
  let byAtlas = spirals.get(atlas);
  if (!byAtlas) {
    byAtlas = new Map();
    spirals.set(atlas, byAtlas);
  }
  const key = `${station.lng}|${station.lat}|${era}|${scale}`;
  let spiral = byAtlas.get(key);
  if (!spiral) {
    spiral = { places: [], regions: [], gap: scale * baseSpiralStep(era) };
    byAtlas.set(key, spiral);
  }
  return spiral;
};
const spiralPlace = (atlas, station, spiral, step) => {
  while (spiral.places.length <= step) {
    const [east, north] = spiralStep(spiral.places.length);
    const place = offsetBy(station.lng, station.lat, east * spiral.gap, north * spiral.gap, atlas.measure);
    spiral.places.push(place);
    spiral.regions.push(atlas.regionAt(place[0], place[1]));
  }
  return spiral.places[step];
};
// Where a station's ground is too small to hold its base at the base's spacing (a town on a little island), the
// spiral is drawn tighter, by halves, as far as this: its formations stand closer, but never two on one place.
const SCALES = [1, 1 / 2, 1 / 4, 1 / 8, 1 / 16, 1 / 32];

// Where the `index`th formation at a station stands: the `index`th place of the golden spiral round it that lies on
// the station's own region, or where `standOn(region)` says (ground of the owner's round it: begin.js, run.js).
// Where too few places of the spiral near it are on such ground, the spiral drawn tighter (SCALES); where even the
// tightest has too few, its `index`th place, whatever ground it is on. (Wherever it is put, separation.js keeps it
// from standing nearer another than formations ever stand: begin.js, run.js.)
export const stationPlace = (atlas, station, index, era, { standOn = null } = {}) => {
  const wanted = Math.max(0, Math.floor(Number(index) || 0));
  const fits = (region) => region >= 0 && (region === station.region || (typeof standOn === "function" && standOn(region)));
  const most = Math.max(SPIRAL_LOOK_LEAST, (wanted + 1) * SPIRAL_LOOK);
  let spiral = null;
  for (const scale of SCALES) {
    spiral = spiralOf(atlas, station, era, scale);
    let found = -1;
    for (let step = 0; step < most; step += 1) {
      const place = spiralPlace(atlas, station, spiral, step);
      if (!fits(spiral.regions[step])) continue;
      found += 1;
      if (found === wanted) return place;
    }
  }
  return spiralPlace(atlas, station, spiral, wanted);
};

// The formations of a country's army as it stands at home, to be added to a
// world's forces: [{ owner, kind, lng, lat, mode, works }], `count` of them,
// shared among its bases by their weight, stationed there. [] where it has
// nowhere to stand them.
//   holderOf   (region index) => who holds it: a base spreads onto the owner's ground round its station's region
//   types      the country's own mix of troop types (makeupOf)
export const armyAtHome = (atlas, owner, count, { stations, era = 2, mix = null, types = [], already = null, holderOf = null } = {}) => {
  const places = basesFor(stations, count);
  if (places.length === 0 || !(count > 0)) return [];
  const shares = shareOut(count, places.map((station) => station.weight));
  const makeup = makeupOf(count, era, mix, types);
  const key = nameKey(owner);
  const standOn = typeof holderOf === "function" ? (region) => nameKey(holderOf(region)) === key : null;
  const formations = [];
  places.forEach((station, at) => {
    // (Those already standing there keep their places: the newcomers form up beyond them.)
    const taken = already instanceof Map ? already.get(station) ?? 0 : 0;
    for (let index = 0; index < shares[at]; index += 1) {
      const [lng, lat] = stationPlace(atlas, station, taken + index, era, { standOn });
      const { kind, unitType } = makeup[formations.length];
      formations.push({ owner, kind, ...(unitType ? { unitType } : {}), lng, lat, mode: "station", works: BASE_WORKS_MOST });
    }
  });
  return formations;
};

// The share of a call-up that has come in after so many days: by the country's
// mustering table (the share of its levy called up on each day since the
// call-up began), or all at once where it has none.
export const calledUp = (table, days) => {
  if (!Array.isArray(table) || table.length === 0) return 1;
  if (!(days >= 0)) return 0;
  const day = Math.floor(days);
  return day >= table.length ? 1 : table[day];
};
