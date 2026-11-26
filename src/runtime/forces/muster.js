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
//                  towns, drawn up in a block and stationed there (state.js
//                  MODES): dug in as a base is, and one mark on the map from
//                  afar. Never along a border. Whoever commands it sends it
//                  where it is wanted, and it has to march there
//   calling up     the rest is called up when its commander says (the player,
//                  or the staff of a country nobody plays when it goes to
//                  war). The men come in over weeks, by the country's
//                  mustering curve (runtime/mustering.js), and each new
//                  formation forms up in one of its towns
//
// Pure, and runs in bare node.

import { BASE_WORKS_MOST, FORMATIONS_PER_OWNER_MOST, SPREAD_KM } from "./constants.js";
import { offsetBy } from "./globe.js";
import { nameKey } from "./parties.js";

// The formations a country fields for each point of its weight when all are called up, and the share it keeps in peace.
// "there are so few formations and troops, make it so there are like 4 times more" (the owner, 2026-11-26): it was
// 6, and was made four times that, 24; then "make it so there are 4 times the troops again" (the same day): 96. A
// formation is as many men as ever (constants.js MEN_PER_FORMATION), so a country has sixteen times the men under
// arms it first had too, as far as its people can give them (begin.js, run.js callUp).
export const FORMATIONS_PER_POINT = 96;
// What it was first, for a save whose armies were raised then and that says nothing of it (state.js perPoint).
export const FORMATIONS_PER_POINT_FIRST = 6;
export const STANDING_SHARE = 0.25;
export const ARMY_LEAST = 2;
// The share of a country's formations that are armour (horse, before the tank) and artillery, by era.
export const ARMOUR_SHARE = Object.freeze([0.15, 0.15, 0.1, 0.3]);
export const ARTILLERY_SHARE = Object.freeze([0.1, 0.1, 0.15, 0.15]);
// The capital counts as this many people more, when troops are shared out among a country's towns.
const CAPITAL_PEOPLE = 2000000;
// How many of its towns a country's army stands in at most, and how many formations a base holds: a body sixteen
// times what it was when armies were a sixteenth the size (FORMATIONS_PER_POINT), so that a country has as many
// bases as it had, each the larger.
const STATIONS_MOST = 12;
export const BASE_SIZE = 64;
// In a base its formations stand closer than they do sent somewhere in the field (SPREAD_KM): this share of it. A
// fifth, since a big country's base became some two to four hundred formations (FORMATIONS_PER_POINT): its block stays
// within the forty kilometres the map tells one base by (Game/Map/forcesFeatures.js BASE_NEAR_KM).
const BASE_GAP_SHARE = 0.2;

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
      if (mine(region.index)) stations.push({ lng: region.at[0], lat: region.at[1], region: region.index, weight: Math.sqrt(Math.max(1, region.areaKm2)), name: region.name });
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

// Where the `index`th formation of a block stands, in steps east and north of its middle: the first on it, and
// each ring of the square round it filled in turn (the eight round the first, then the sixteen round those), so
// that a block of any size is as broad as it is deep and those added later stand round those already there.
export const blockStep = (index) => {
  const at = Math.max(0, Math.floor(Number(index) || 0));
  if (at === 0) return [0, 0];
  const ring = Math.ceil((Math.sqrt(at + 1) - 1) / 2);
  const side = 2 * ring;
  const along = at - (side - 1) * (side - 1);
  const leg = Math.floor(along / side);
  const step = along % side;
  if (leg === 0) return [-ring + 1 + step, ring];
  if (leg === 1) return [ring, ring - 1 - step];
  if (leg === 2) return [ring - 1 - step, -ring];
  return [-ring, -ring + 1 + step];
};

// Where the `index`th formation at a station stands: drawn up in a square block round the station (blockStep), kept
// inside the station's own region.
export const stationPlace = (atlas, station, index, era) => {
  const gap = SPREAD_KM[era] * BASE_GAP_SHARE;
  const [east, north] = blockStep(index);
  const place = offsetBy(station.lng, station.lat, east * gap, north * gap, atlas.measure);
  return atlas.regionAt(place[0], place[1]) === station.region ? place : [station.lng, station.lat];
};

// The formations of a country's army as it stands at home, to be added to a
// world's forces: [{ owner, kind, lng, lat, mode, works }], `count` of them,
// shared among its bases by their weight, stationed there. [] where it has
// nowhere to stand them.
export const armyAtHome = (atlas, owner, count, { stations, era = 2, mix = null, already = null } = {}) => {
  const places = basesFor(stations, count);
  if (places.length === 0 || !(count > 0)) return [];
  const shares = shareOut(count, places.map((station) => station.weight));
  const kinds = kindsOf(count, era, mix);
  const formations = [];
  places.forEach((station, at) => {
    // (Those already standing there keep their places: the newcomers form up beyond them.)
    const taken = already instanceof Map ? already.get(station) ?? 0 : 0;
    for (let index = 0; index < shares[at]; index += 1) {
      const [lng, lat] = stationPlace(atlas, station, taken + index, era);
      formations.push({ owner, kind: kinds[formations.length], lng, lat, mode: "station", works: BASE_WORKS_MOST });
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
