/*! Open Historia — forces: one reading of who holds what, for everything that asks © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Countries wont acknowledge that i have taken all their land when playing as
// a group" and "generals dont seem to understand which cities or regions are
// under control and by who" (players' reports, 2026-11-14). In the old engine
// eight places answered "who holds this" and each prompt and rule read
// whichever was nearest: a chat counted owners against lawful owners, which a
// group's conquest never touched, so a country that had lost 31 of its 32
// regions was told the enemy held none; and a general's place was the town
// nearest the average of all his troops, with nobody asked who held it.
//
// Here there is one reading, made from the same holders the engine fights by
// (parties.js: the group in whose area a region lies, else the country whose
// land it is), and everything that asks reads it:
//
//   holdingsOf     for a country or a group: what it holds, what of its own it
//                  has lost and to whom, what of others' it holds, the share
//                  of its own land it still has, and whether its capital stands
//   warStanding    for a war: each party's holdings against the other side,
//                  its formations and their strength
//   bodyReport     for an army (or any formations): how many, how strong, how
//                  supplied, the regions they stand in and who holds each, the
//                  towns within reach of them and who holds each, the enemy in
//                  contact, and what became of their orders
//
// A group holds ground like a country does. Owning it is a separate fact
// (the lawful owner), and both are said.
//
// Pure, and runs in bare node.

import { CONTACT_KM, STOCK_DAYS } from "./constants.js";
import { kmBetween } from "./globe.js";
import { holdersOf, nameKey, relationsOf } from "./parties.js";

// A town counts as within reach of a body of troops when one of them is this near it.
export const TOWN_REACH_KM = 60;
const NAMES_MOST = 12;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : []);

// The world as this file reads it: who holds each region, where each town is and who holds it.
//   atlas, controllerOf, sovereignOf, groupOf, isGroup   as a run takes them (run.js)
//   cities   [{ name, lng, lat, population, capital, country? }]
//   capitalOf   (owner) => the name of its capital, where the game knows it (else a town marked `capital` on its lawful land)
export const readGround = ({ atlas, cities = [], capitalOf = null, ...holding } = {}) => {
  const holders = holdersOf(atlas, holding);
  const towns = [];
  for (const city of list(cities)) {
    const name = clean(city?.name);
    const lng = Number(city?.lng);
    const lat = Number(city?.lat);
    const region = atlas.regionAt(lng, lat);
    if (!name || region < 0) continue;
    towns.push({ name, lng, lat, region, capital: city.capital === true, population: Number(city.population) || 0 });
  }
  return { atlas, holders, towns, capitalOf: typeof capitalOf === "function" ? capitalOf : null };
};

const tally = (map, name) => map.set(name, (map.get(name) ?? 0) + 1);
const ranked = (map) => [...map].sort((one, other) => other[1] - one[1] || (one[0] < other[0] ? -1 : 1)).map(([name, regions]) => ({ name, regions }));

// What a country or a group holds.
//   { name, holds, own, ownHeld, ownShare, lost: [{ name, regions }], lostRegions: [names],
//     taken: [{ name, regions }], takenRegions: [names], capital: { name, heldBy, stands } | null }
// `own` is its lawful land (for a group, none: it owns nothing); `lost` whom its
// lawful land is now held by; `taken` whose lawful land it holds.
export const holdingsOf = (ground, name) => {
  const { atlas, holders, towns } = ground;
  const key = nameKey(name);
  let holds = 0;
  let own = 0;
  let ownHeld = 0;
  const lost = new Map();
  const taken = new Map();
  const lostRegions = [];
  const takenRegions = [];
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const holder = holders.holder(region);
    const lawful = holders.sovereign(region);
    const mine = nameKey(holder) === key;
    const lawfullyMine = nameKey(lawful) === key;
    if (mine) holds += 1;
    if (lawfullyMine) {
      own += 1;
      if (mine) ownHeld += 1;
      else {
        tally(lost, holder || "nobody");
        if (lostRegions.length < NAMES_MOST) lostRegions.push(atlas.regions[region].name);
      }
    } else if (mine) {
      tally(taken, lawful || "nobody");
      if (takenRegions.length < NAMES_MOST) takenRegions.push(atlas.regions[region].name);
    }
  }
  // Its capital: the town the game names, else the one marked a capital on its lawful land.
  const said = ground.capitalOf ? nameKey(ground.capitalOf(name)) : "";
  const seat = towns.find((town) => (said ? nameKey(town.name) === said : town.capital && nameKey(holders.sovereign(town.region)) === key));
  const capital = seat ? { name: seat.name, heldBy: holders.holder(seat.region), stands: nameKey(holders.holder(seat.region)) === key } : null;
  return { name: clean(name), holds, own, ownHeld, ownShare: own > 0 ? ownHeld / own : null, lost: ranked(lost), lostRegions, taken: ranked(taken), takenRegions, capital };
};

// How a war stands: for each party of each side, what it holds and what it has
// lost to and taken from the other side, and what it has under arms.
//   forces   the world's forces (state.js)
export const warStanding = (ground, war, forces) => {
  const sides = [list(war?.sideA).map(clean).filter(Boolean), list(war?.sideB).map(clean).filter(Boolean)];
  const under = new Map();
  for (const formation of list(forces?.formations)) {
    const entry = under.get(nameKey(formation.owner)) ?? { formations: 0, strength: 0 };
    entry.formations += 1;
    entry.strength += formation.strength;
    under.set(nameKey(formation.owner), entry);
  }
  return sides.map((members, side) => {
    const others = new Set(sides[1 - side].map(nameKey));
    return members.map((name) => {
      const holdings = holdingsOf(ground, name);
      const count = (rows) => rows.filter((row) => others.has(nameKey(row.name))).reduce((sum, row) => sum + row.regions, 0);
      const arms = under.get(nameKey(name)) ?? { formations: 0, strength: 0 };
      return {
        name,
        holds: holdings.holds,
        own: holdings.own,
        ownShare: holdings.ownShare,
        lostToThem: count(holdings.lost),
        takenFromThem: count(holdings.taken),
        capital: holdings.capital,
        formations: arms.formations,
        strength: arms.formations > 0 ? Math.round(arms.strength / arms.formations) : 0,
      };
    });
  });
};

// A body of troops as its commander, a prompt or the war room is told of it.
//   formations   those of the body (an army's, or any picked)
//   forces       the world's forces, for its orders and the enemy near it
//   wars         the world's wars, for who its enemies are
//   era          for how many days of supply a full stock is, and how near contact is
// { count, strength, stock, stockDays, states, regions: [{ name, heldBy, formations }],
//   towns: [{ name, heldBy, km, capital }], facing: [{ owner, formations }], orders: [{ kind, state, reason, formations }] }
export const bodyReport = (ground, formations, { forces = null, wars = [], era = 2 } = {}) => {
  const { atlas, holders, towns } = ground;
  const body = list(formations);
  if (body.length === 0) return { count: 0, strength: 0, stock: 0, stockDays: STOCK_DAYS[era], states: {}, regions: [], towns: [], facing: [], orders: [] };
  const owner = body[0].owner;
  const relations = relationsOf({ wars });
  const states = {};
  const inRegion = new Map();
  let strength = 0;
  let stock = 0;
  for (const formation of body) {
    strength += formation.strength;
    stock += formation.stock;
    states[formation.state] = (states[formation.state] ?? 0) + 1;
    const region = atlas.regionAt(formation.lng, formation.lat);
    if (region >= 0) inRegion.set(region, (inRegion.get(region) ?? 0) + 1);
  }
  const regions = [...inRegion].sort((one, other) => other[1] - one[1] || one[0] - other[0]).slice(0, NAMES_MOST)
    .map(([region, count]) => ({ name: atlas.regions[region].name, heldBy: holders.holder(region), formations: count }));
  // The towns within reach of any of them, the nearest first, each with who holds it.
  const near = [];
  for (const town of towns) {
    let least = Infinity;
    for (const formation of body) {
      const km = kmBetween(formation.lng, formation.lat, town.lng, town.lat, atlas.measure);
      if (km < least) least = km;
    }
    if (least <= TOWN_REACH_KM) near.push({ name: town.name, heldBy: holders.holder(town.region), km: Math.round(least), capital: town.capital, weight: town.population + (town.capital ? 1e12 : 0) });
  }
  near.sort((one, other) => other.weight - one.weight || one.km - other.km || (one.name < other.name ? -1 : 1));
  // The enemy in contact with any of them.
  const facing = new Map();
  for (const other of list(forces?.formations)) {
    if (!relations.hostile(owner, other.owner)) continue;
    if (!body.some((formation) => kmBetween(formation.lng, formation.lat, other.lng, other.lat, atlas.measure) <= CONTACT_KM[era])) continue;
    tally(facing, other.owner);
  }
  const mine = new Set(body.map((formation) => formation.id));
  const orders = list(forces?.orders).filter((order) => order.units.some((id) => mine.has(id)))
    .map((order) => ({ id: order.id, kind: order.kind, state: order.state, reason: order.reason, regions: order.regions.map((id) => atlas.regions[atlas.indexOf.get(id)]?.name ?? "").filter(Boolean), formations: order.units.filter((id) => mine.has(id)).length }));
  return {
    count: body.length,
    strength: Math.round(strength / body.length),
    stock: Math.round((stock / body.length) * 10) / 10,
    stockDays: STOCK_DAYS[era],
    states,
    regions,
    towns: near.slice(0, NAMES_MOST).map(({ weight: _weight, ...town }) => town),
    facing: [...facing].sort((one, other) => other[1] - one[1] || (one[0] < other[0] ? -1 : 1)).map(([name, count]) => ({ owner: name, formations: count })),
    orders,
  };
};

const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// A country's or a group's holdings in a sentence or two, for a prompt.
export const holdingsText = (holdings) => {
  const parts = [];
  if (holdings.own > 0) {
    const lostAll = holdings.lost.reduce((sum, row) => sum + row.regions, 0);
    parts.push(lostAll === 0
      ? `${holdings.name} holds all ${holdings.own} regions of its own land`
      : `${holdings.name} holds ${holdings.ownHeld} of the ${holdings.own} regions of its own land; ${listed(holdings.lost.map((row) => `${row.name} holds ${row.regions}`))}`);
  } else parts.push(`${holdings.name} owns no land of its own`);
  if (holdings.taken.length > 0) parts.push(`it holds ${listed(holdings.taken.map((row) => `${row.regions} of ${row.name}'s`))}`);
  else if (holdings.own === 0) parts.push(holdings.holds > 0 ? `it holds ${holdings.holds} regions` : "and holds none");
  if (holdings.capital) parts.push(holdings.capital.stands ? `its capital ${holdings.capital.name} stands` : `its capital ${holdings.capital.name} is held by ${holdings.capital.heldBy || "nobody"}`);
  return `${parts.join("; ")}.`;
};

// A body of troops in a line or two, for a prompt: where it is, on whose ground, by which towns and whose they are.
export const bodyText = (report) => {
  if (report.count === 0) return "no formations";
  const parts = [`${report.count === 1 ? "1 formation" : `${report.count} formations`} at ${report.strength}% strength with ${report.stock} of ${report.stockDays} days of supply`];
  if (report.regions.length > 0) parts.push(`standing in ${listed(report.regions.map((row) => `${row.name} (${row.heldBy ? `held by ${row.heldBy}` : "held by nobody"}: ${row.formations})`))}`);
  if (report.towns.length > 0) parts.push(`within reach of ${listed(report.towns.map((town) => `${town.name} (${town.capital ? "a capital, " : ""}${town.heldBy ? `held by ${town.heldBy}` : "held by nobody"}, ${town.km} km)`))}`);
  parts.push(report.facing.length > 0 ? `in contact with ${listed(report.facing.map((row) => `${row.formations} of ${row.owner}'s`))}` : "not in contact with the enemy");
  return `${parts.join("; ")}.`;
};
