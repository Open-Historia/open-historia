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
// Here there is one reading, made from the same ground the engine fights on
// (ground.js: the ground troops have taken, over who holds each region in the
// world's records), and everything that asks reads it:
//
//   holdingsOf     for a country or a group: how much of its own land it still
//                  holds, who holds the rest (whole regions and parts of
//                  regions: a border runs wherever troops have pushed it),
//                  what of others' it holds, and who holds its capital
//   warStanding    for a war: the same for each party against the other side,
//                  with its formations and their strength
//   bodyReport     for an army (or any formations): how many, how strong, how
//                  supplied, whose ground each of them stands on, the towns
//                  within reach of them and who holds each, the enemy in
//                  contact, and what became of their orders
//
// A group holds ground like a country does. Owning it is a separate fact
// (the lawful owner), and both are said.
//
// Pure, and runs in bare node.

import { formationRegion } from "./state.js";
import { regionNamer } from "./atlas.js";
import { CLEAR_SHARE, CONTACT_KM, STOCK_DAYS } from "./constants.js";
import { kmBetween } from "./globe.js";
import { savedGround } from "./tree/saved.js";
import { holdersOf, nameKey, relationsOf } from "./parties.js";

// A town counts as within reach of a body of troops when one of them is this near it.
export const TOWN_REACH_KM = 60;
// A region counts as held whole by whoever has all but this share of it.
const WHOLE_SHARE = 1 - CLEAR_SHARE;
const NAMES_MOST = 12;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : []);

// The world as this file reads it: the ground, where each town is and who holds it.
//   atlas, controllerOf, sovereignOf, groupOf, isGroup   as a run takes them (run.js)
//   forces      the world's forces, for the ground troops have taken (its `tree`: tree/saved.js)
//   cities      [{ name, lng, lat, population, capital }]
//   capitalOf   (owner) => the name of its capital, where the game knows it (else a town marked `capital` on its lawful land)
export const readGround = ({ atlas, cities = [], capitalOf = null, forces = null, ...holding } = {}) => {
  const holders = holdersOf(atlas, holding);
  const ground = savedGround(atlas, holders, forces);
  const towns = [];
  for (const city of list(cities)) {
    const name = clean(city?.name);
    const lng = Number(city?.lng);
    const lat = Number(city?.lat);
    const region = atlas.regionAt(lng, lat);
    if (!name || region < 0) continue;
    towns.push({ name, lng, lat, region, capital: city.capital === true, population: Number(city.population) || 0 });
  }
  // (What each region is called: atlas.js regionNamer, never its id.)
  const largest = new Map();
  for (const town of towns) if (!largest.has(town.region) || town.population + (town.capital ? 1e12 : 0) > largest.get(town.region).weight) largest.set(town.region, { name: town.name, weight: town.population + (town.capital ? 1e12 : 0) });
  const nameOf = regionNamer(atlas, { townIn: (region) => largest.get(region)?.name ?? "", landOf: (region) => holders.land(region) || holders.holder(region) });
  return { atlas, holders, ground, towns, nameOf, capitalOf: typeof capitalOf === "function" ? capitalOf : null };
};

// What a reading calls a region (readGround's nameOf; a reading made otherwise, its own name).
const namerOf = (ground) => (typeof ground.nameOf === "function" ? ground.nameOf : (region) => clean(ground.atlas.regions[region]?.name));

// Whole regions and parts of regions, by holder: [{ name, whole, part }], the most first.
const tallied = (map) => [...map].map(([, entry]) => entry).sort((one, other) => other.whole - one.whole || other.part - one.part || (one.name < other.name ? -1 : 1));
const tally = (map, name, whole) => {
  const key = nameKey(name);
  const entry = map.get(key) ?? { name: name || "nobody", whole: 0, part: 0 };
  if (whole) entry.whole += 1;
  else entry.part += 1;
  map.set(key, entry);
};

// What a country or a group holds.
//   { name, own, ownWhole, ownPart, ownShare, lost: [{ name, whole, part }], lostRegions: [names],
//     taken: [{ name, whole, part }], takenRegions: [names], capital: { name, heldBy, stands } | null }
// `own` is how many regions are lawfully its (for a group, none: it owns
// nothing); of them it holds `ownWhole` whole and part of `ownPart`, `ownShare`
// of that land in all; `lost` is who holds the rest; `taken` whose lawful land
// it holds, whole regions and parts.
export const holdingsOf = (ground, name) => {
  const { atlas, holders, towns } = ground;
  const nameOf = namerOf(ground);
  const key = nameKey(name);
  let own = 0;
  let ownWhole = 0;
  let ownPart = 0;
  let ownHeld = 0;
  const lost = new Map();
  const taken = new Map();
  const lostRegions = [];
  const takenRegions = [];
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const lawful = holders.sovereign(region);
    const lawfullyMine = nameKey(lawful) === key;
    const shares = ground.ground.sharesOf(region);
    const mine = shares.get(key)?.share ?? 0;
    if (!lawfullyMine && !(mine > CLEAR_SHARE)) continue;
    if (lawfullyMine) {
      own += 1;
      ownHeld += mine;
      if (mine >= WHOLE_SHARE) ownWhole += 1;
      else if (mine > CLEAR_SHARE) ownPart += 1;
      let any = false;
      for (const [other, entry] of shares) {
        if (other === key || !(entry.share > CLEAR_SHARE)) continue;
        tally(lost, entry.owner, entry.share >= WHOLE_SHARE);
        any = true;
      }
      if (any && lostRegions.length < NAMES_MOST) lostRegions.push(nameOf(region));
    } else {
      tally(taken, lawful, mine >= WHOLE_SHARE);
      if (takenRegions.length < NAMES_MOST) takenRegions.push(nameOf(region));
    }
  }
  // Its capital: the town the game names, else the one marked a capital on its lawful land. Held by whoever holds the ground it stands on.
  const said = ground.capitalOf ? nameKey(ground.capitalOf(name)) : "";
  const seat = towns.find((town) => (said ? nameKey(town.name) === said : town.capital && nameKey(holders.sovereign(town.region)) === key));
  const seatHolder = seat ? ground.ground.holderAt(seat.lng, seat.lat, seat.region) : "";
  const capital = seat ? { name: seat.name, heldBy: seatHolder, stands: nameKey(seatHolder) === key } : null;
  return { name: clean(name), own, ownWhole, ownPart, ownShare: own > 0 ? ownHeld / own : null, lost: tallied(lost), lostRegions, taken: tallied(taken), takenRegions, capital };
};

// How a war stands: for each party of each side, what it holds of its own and
// what it has lost to and taken from the other side, and what it has under arms.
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
      const count = (rows) => rows.filter((row) => others.has(nameKey(row.name))).reduce((sum, row) => ({ whole: sum.whole + row.whole, part: sum.part + row.part }), { whole: 0, part: 0 });
      const arms = under.get(nameKey(name)) ?? { formations: 0, strength: 0 };
      return {
        name,
        own: holdings.own,
        ownWhole: holdings.ownWhole,
        ownPart: holdings.ownPart,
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
// `regions` says whose ground the formations themselves stand on: one region
// may be listed twice, where some stand on ground of it their own side holds
// and some on ground the enemy holds.
export const bodyReport = (ground, formations, { forces = null, wars = [], era = 2 } = {}) => {
  const { atlas, towns } = ground;
  const nameOf = namerOf(ground);
  const body = list(formations);
  if (body.length === 0) return { count: 0, strength: 0, stock: 0, stockDays: STOCK_DAYS[era], states: {}, regions: [], towns: [], facing: [], orders: [] };
  const owner = body[0].owner;
  const relations = relationsOf({ wars });
  const states = {};
  const standing = new Map();
  let strength = 0;
  let stock = 0;
  for (const formation of body) {
    strength += formation.strength;
    stock += formation.stock;
    states[formation.state] = (states[formation.state] ?? 0) + 1;
    const region = formationRegion(atlas, formation);
    if (region < 0) continue;
    const heldBy = ground.ground.holderAt(formation.lng, formation.lat, region);
    const key = `${region}|${nameKey(heldBy)}`;
    const entry = standing.get(key) ?? { region, name: nameOf(region), heldBy, formations: 0 };
    entry.formations += 1;
    standing.set(key, entry);
  }
  const regions = [...standing.values()].sort((one, other) => other.formations - one.formations || one.region - other.region).slice(0, NAMES_MOST)
    .map(({ name, heldBy, formations: count }) => ({ name, heldBy, formations: count }));
  // The towns within reach of any of them, the largest first, each with who holds the ground it stands on.
  const near = [];
  for (const town of towns) {
    let least = Infinity;
    for (const formation of body) {
      const km = kmBetween(formation.lng, formation.lat, town.lng, town.lat, atlas.measure);
      if (km < least) least = km;
    }
    if (least <= TOWN_REACH_KM) near.push({ name: town.name, heldBy: ground.ground.holderAt(town.lng, town.lat, town.region), km: Math.round(least), capital: town.capital, weight: town.population + (town.capital ? 1e12 : 0) });
  }
  near.sort((one, other) => other.weight - one.weight || one.km - other.km || (one.name < other.name ? -1 : 1));
  // The enemy in contact with any of them.
  const facing = new Map();
  for (const other of list(forces?.formations)) {
    if (!relations.hostile(owner, other.owner)) continue;
    if (!body.some((formation) => kmBetween(formation.lng, formation.lat, other.lng, other.lat, atlas.measure) <= CONTACT_KM[era])) continue;
    facing.set(other.owner, (facing.get(other.owner) ?? 0) + 1);
  }
  const mine = new Set(body.map((formation) => formation.id));
  const orders = list(forces?.orders).filter((order) => order.units.some((id) => mine.has(id)))
    .map((order) => ({ id: order.id, kind: order.kind, state: order.state, reason: order.reason, regions: order.regions.map((id) => (atlas.indexOf.has(id) ? nameOf(atlas.indexOf.get(id)) : "")).filter(Boolean), formations: order.units.filter((id) => mine.has(id)).length }));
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
// "3", "part of 2", "3 and part of 2".
const amount = (whole, part) => (whole > 0 && part > 0 ? `${whole} and part of ${part}` : whole > 0 ? `${whole}` : `part of ${part}`);

// A country's or a group's holdings in a sentence or two, for a prompt.
export const holdingsText = (holdings) => {
  const parts = [];
  if (holdings.own > 0) {
    parts.push(holdings.lost.length === 0
      ? `${holdings.name} holds all ${holdings.own} regions of its own land`
      : `${holdings.name} holds ${holdings.ownWhole} of the ${holdings.own} regions of its own land${holdings.ownPart > 0 ? ` and part of ${holdings.ownPart} more` : ""}; ${listed(holdings.lost.map((row) => `${row.name} holds ${amount(row.whole, row.part)}`))}`);
  } else parts.push(`${holdings.name} owns no land of its own`);
  if (holdings.taken.length > 0) parts.push(`it holds ${listed(holdings.taken.map((row) => `${amount(row.whole, row.part)} of ${row.name}'s`))}`);
  else if (holdings.own === 0) parts.push("and holds none");
  if (holdings.capital) parts.push(holdings.capital.stands ? `its capital ${holdings.capital.name} stands` : `its capital ${holdings.capital.name} is held by ${holdings.capital.heldBy || "nobody"}`);
  return `${parts.join("; ")}.`;
};

// A body of troops in a line or two, for a prompt: where it is, on whose ground, by which towns and whose they are.
export const bodyText = (report) => {
  if (report.count === 0) return "no formations";
  const parts = [`${report.count === 1 ? "1 formation" : `${report.count} formations`} at ${report.strength}% strength with ${report.stock} of ${report.stockDays} days of supply`];
  if (report.regions.length > 0) parts.push(`standing in ${listed(report.regions.map((row) => `${row.name} (on ground ${row.heldBy ? `held by ${row.heldBy}` : "held by nobody"}: ${row.formations})`))}`);
  if (report.towns.length > 0) parts.push(`within reach of ${listed(report.towns.map((town) => `${town.name} (${town.capital ? "a capital, " : ""}${town.heldBy ? `held by ${town.heldBy}` : "held by nobody"}, ${town.km} km)`))}`);
  parts.push(report.facing.length > 0 ? `in contact with ${listed(report.facing.map((row) => `${row.formations} of ${row.owner}'s`))}` : "not in contact with the enemy");
  return `${parts.join("; ")}.`;
};
