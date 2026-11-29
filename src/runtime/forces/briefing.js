/*! Open Historia — forces: what a general is told of his army and the ground it stands on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets add generals, but don't even look at how the old system worked cause it
// was so dogshit and the generals didn't know what was going on" (the owner,
// 2026-11-15).
//
// A general is the commander of an army (state.js `armies`). Before he says a
// word he is briefed, and the briefing is the engine's own reading of the game
// (report.js readGround over ground.js), never a guess and never a model's
// memory of an earlier turn:
//
//   his formations   each by a label he can name it by, with its kind, its
//                    strength, its supply, what it is doing, its mode (state.js
//                    MODES), the order it is under, where it stands (the town it
//                    is nearest, how far and which way; the region), and whose
//                    ground that is
//   his orders       those that stand over his formations, and what became of
//                    the last few that ended
//   the ground       the towns within reach and who holds the ground each stands
//                    on; the regions his formations are in and the ones next to
//                    them, with how much of each every holder has
//   the enemy        the enemy's formations near his own: whose, what kind, how
//                    strong, where, how far from which of his
//   his line         which of his formations are linked with which (lines.js),
//                    which stand at ease and hold no line, and where the gaps are
//   the wars         how each war his country is in stands
//   names            the exact names he may use for formations, towns, regions
//                    and enemy countries. Nothing in it is an id
//
// It comes back as a record (for the game: the names resolve an order he gives)
// and as text (for the prompt). The same record, the same text.
//
// Pure, and runs in bare node.

import { regionsAround } from "./atlas.js";
import { CLEAR_SHARE, CONTACT_KM, LINK_KM, STOCK_DAYS } from "./constants.js";
import { formationPhrase } from "./formationNames.js";
import { bearingOf, kmBetween } from "./globe.js";
import { linksAmong } from "./lines.js";
import { nameKey, relationsOf } from "./parties.js";
import { readGround, warStanding } from "./report.js";
import { modeOf } from "./state.js";
import { troopTypeName, troopTypesOf } from "./troopTypes.js";

// Towns this near one of his formations are told, and no more than so many (the largest first).
export const BRIEF_TOWNS_KM = 250;
export const BRIEF_TOWNS_MOST = 40;
// A place is said by the town it is near when one is this near it.
const NEAR_TOWN_KM = 80;
// Regions this many borders from one he stands in are told, and no more than so many.
const REGION_STEPS = 2;
export const BRIEF_REGIONS_MOST = 60;
// The enemy is told this many times the reach of a link from his formations, the nearest so many.
const ENEMY_REACHES = 3;
export const BRIEF_ENEMY_MOST = 30;
// The most of the enemy's deployments near him he is told of (the formations they are in).
export const BRIEF_DEPLOYED_MOST = 6;
// A gap in a line is told up to this many times the reach of a link.
const GAP_REACHES = 3;
const ENDED_ORDERS_TOLD = 4;
// What a standing order's formations turned aside for on the way (intent.js): the latest so many.
const NOTES_TOLD = 3;
// An army of more formations than this is told by them in groups of those alike, its line by how many links it
// has, and an order's formations by how many they are where they are more than BRIEF_LABELS_MOST: armies are four
// times as large as they were (muster.js FORMATIONS_PER_POINT), and a general's briefing is not to grow with them
// line by line. The gaps in his line told, the widest first.
export const BRIEF_FORMATIONS_LISTED = 40;
const BRIEF_LABELS_MOST = 12;
const BRIEF_GAPS_MOST = 30;
// The word that stands for every formation of the army.
export const ALL_FORMATIONS = "ALL";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : []);
const numberOf = (id) => Number(/(\d+)$/.exec(String(id ?? ""))?.[1] ?? 0);
const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const percent = (share) => `${Math.round(share * 100)}%`;

const WINDS = Object.freeze(["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]);
// The way one place lies from another, as a word.
export const wayWord = (bearing) => WINDS[Math.round((((Number(bearing) % 360) + 360) % 360) / 45) % 8];

const KIND_WORDS = Object.freeze({ infantry: "Infantry", armor: "Armor", artillery: "Artillery", garrison: "Garrison" });
const STATE_WORDS = Object.freeze({ ready: "standing ready", moving: "on the march", fighting: "fighting", "falling-back": "broken and falling back", "cut-off": "cut off with no supply", "at-sea": "at sea" });
export const MODE_WORDS = Object.freeze({ ease: "at ease", station: "stationed", defend: "defending", attack: "attacking", conquer: "conquering" });
const GIVER_WORDS = Object.freeze({ player: "the commander's order", general: "your own order", staff: "an order of the staff", story: "an order from the capital" });
const ORDER_STATE_WORDS = Object.freeze({ standing: "given", "under-way": "under way", done: "done", stopped: "stopped" });

// What each formation of an army is called: its own name where it has one that no other has, else its kind
// (its troop type's name, where it is of one of the scenario's own: troopTypes.js; never the id it keeps it by) and
// a number. Map of id -> label.
//   unitTypes   the scenario's own unit types (world.unitTypes)
export const formationLabels = (formations, unitTypes = []) => {
  const types = troopTypesOf(unitTypes);
  const used = new Set([nameKey(ALL_FORMATIONS)]);
  const labels = new Map();
  for (const formation of formations) {
    const name = clean(formation.name);
    if (!name || used.has(nameKey(name))) continue;
    used.add(nameKey(name));
    labels.set(formation.id, name);
  }
  const counts = new Map();
  for (const formation of formations) {
    if (labels.has(formation.id)) continue;
    const word = troopTypeName(types, formation.unitType) || KIND_WORDS[formation.kind] || KIND_WORDS.infantry;
    let number = counts.get(word) ?? 0;
    let label = "";
    do {
      number += 1;
      label = `${word} ${number}`;
    } while (used.has(nameKey(label)));
    counts.set(word, number);
    used.add(nameKey(label));
    labels.set(formation.id, label);
  }
  return labels;
};

// A region's own name: "" where the map gives it none (it is then known to the game by its id, which nobody is shown).
const regionNameOf = (atlas, index) => {
  const region = atlas.regions[index];
  return region && region.name && region.name !== region.id ? clean(region.name) : "";
};

// What the towns and regions told are called, each by a name nothing else told carries: a name alone where it
// is the only one, with its kind in front where a town and a region share it ("city: X", "region: X"), and for
// regions of one name the town each lies round ("region: X (round T)"; "region: X (with no large town)").
const nameThem = (towns, regions) => {
  const shared = new Map();
  const count = (name, kind) => {
    const key = nameKey(name);
    const entry = shared.get(key) ?? { town: 0, region: 0 };
    entry[kind] += 1;
    shared.set(key, entry);
  };
  for (const town of towns) count(town.name, "town");
  for (const region of regions) count(region.name, "region");
  const used = new Set();
  const unique = (handle) => {
    let found = handle;
    for (let number = 2; used.has(nameKey(found)); number += 1) found = `${handle} (${number})`;
    used.add(nameKey(found));
    return found;
  };
  for (const town of towns) {
    const entry = shared.get(nameKey(town.name));
    const plain = entry.town === 1 && entry.region === 0;
    town.handle = unique(plain ? town.name : entry.town > 1 && town.regionName ? `city: ${town.name} (in ${town.regionName})` : `city: ${town.name}`);
  }
  for (const region of regions) {
    const entry = shared.get(nameKey(region.name));
    const plain = entry.region === 1 && entry.town === 0;
    region.handle = unique(plain ? region.name : entry.region > 1 ? `region: ${region.name} (${region.town ? `round ${region.town}` : "with no large town"})` : `region: ${region.name}`);
  }
};

// A briefing for the general of an army.
//   atlas, cities, era                                     the map, its towns, the era (Game/AI/forcesApply.js forcesSetting)
//   forces                                                 the world's forces (state.js)
//   wars                                                   the world's wars
//   army                                                   { id, owner, name, general }
//   date                                                   today, as the game writes it for a reader
//   controllerOf, sovereignOf, groupOf, isGroup, capitalOf, kinOf   who holds what by the records (report.js readGround)
//   unitTypes                                              the scenario's own unit types (world.unitTypes): a
//                                                          formation of a troop type is told by its type's name
// null where the army has no formations.
export const buildBriefing = ({ atlas = null, cities = [], era = 2, forces = null, wars = [], army = null, date = "", controllerOf = null, sovereignOf = null, groupOf = null, isGroup = null, capitalOf = null, kinOf = null, unitTypes = [] } = {}) => {
  if (!atlas || !army) return null;
  const owner = clean(army.owner);
  const ownerKey = nameKey(owner);
  const everybody = list(forces?.formations);
  const body = everybody.filter((formation) => formation.army === army.id && nameKey(formation.owner) === ownerKey)
    .sort((one, other) => numberOf(one.id) - numberOf(other.id) || (one.id < other.id ? -1 : 1));
  if (body.length === 0) return null;
  const reading = readGround({ atlas, cities, capitalOf, forces, controllerOf, sovereignOf, groupOf, isGroup });
  const { ground, holders } = reading;
  const { measure } = atlas;
  const relations = relationsOf({ wars, kinOf });
  const types = troopTypesOf(unitTypes);
  const labels = formationLabels(body, types);
  // A formation's kind as he is told it: its troop type's name and the kind that is, or its kind.
  const kindOf = (formation) => {
    const name = troopTypeName(types, formation.unitType);
    return name ? `${name} (${formation.kind})` : formation.kind;
  };
  const mine = new Set(body.map((formation) => formation.id));
  const reach = LINK_KM[era];
  const kmFrom = (formation, lng, lat) => kmBetween(formation.lng, formation.lat, lng, lat, measure);
  // The nearest of his formations to a place: { formation, km }.
  const nearestOfMine = (lng, lat) => {
    let best = null;
    let least = Infinity;
    for (const formation of body) {
      const km = kmFrom(formation, lng, lat);
      if (km < least) {
        least = km;
        best = formation;
      }
    }
    return { formation: best, km: least };
  };

  // ---- the towns told: those within reach of his formations, and the capitals of his country and of its enemies
  const enemies = [...new Set(relations.enemiesOf(owner))];
  const enemyNames = new Map();
  for (const formation of everybody) if (relations.hostile(owner, formation.owner) && !enemyNames.has(nameKey(formation.owner))) enemyNames.set(nameKey(formation.owner), formation.owner);
  for (const war of list(wars)) {
    for (const name of [...list(war?.sideA), ...list(war?.sideB)]) if (enemies.includes(nameKey(name)) && !enemyNames.has(nameKey(name))) enemyNames.set(nameKey(name), clean(name));
  }
  const seatOf = (name) => {
    const said = reading.capitalOf ? nameKey(reading.capitalOf(name)) : "";
    return reading.towns.find((town) => (said ? nameKey(town.name) === said : town.capital && nameKey(holders.sovereign(town.region)) === nameKey(name))) ?? null;
  };
  const seats = new Map();
  for (const name of [owner, ...enemyNames.values()]) {
    const seat = seatOf(name);
    if (seat) seats.set(seat, name);
  }
  const reached = [];
  for (const town of reading.towns) {
    const { formation, km } = nearestOfMine(town.lng, town.lat);
    if (km > BRIEF_TOWNS_KM && !seats.has(town)) continue;
    reached.push({ town, formation, km, weight: town.population + (town.capital ? 1e12 : 0) + (seats.has(town) ? 1e13 : 0) });
  }
  reached.sort((one, other) => other.weight - one.weight || one.km - other.km || (one.town.name < other.town.name ? -1 : 1));
  const towns = reached.slice(0, BRIEF_TOWNS_MOST).sort((one, other) => one.km - other.km || (one.town.name < other.town.name ? -1 : 1)).map(({ town, formation, km }) => ({
    name: town.name,
    lng: town.lng,
    lat: town.lat,
    region: town.region,
    regionName: regionNameOf(atlas, town.region),
    heldBy: ground.holderAt(town.lng, town.lat, town.region),
    km: Math.round(km),
    way: wayWord(bearingOf(formation.lng, formation.lat, town.lng, town.lat, measure)),
    from: labels.get(formation.id),
    capitalOf: seats.get(town) ?? (town.capital ? holders.sovereign(town.region) : ""),
    handle: "",
  }));

  // ---- the regions told: those he stands in, those within a few borders of them, and those of the towns told
  const standsIn = new Map();
  for (const formation of body) {
    const region = atlas.regionAt(formation.lng, formation.lat);
    if (region >= 0) standsIn.set(region, (standsIn.get(region) ?? 0) + 1);
  }
  const far = new Map();
  for (const region of standsIn.keys()) {
    for (const found of regionsAround(atlas, region, REGION_STEPS)) if (!far.has(found.region) || far.get(found.region) > found.steps) far.set(found.region, found.steps);
  }
  for (const town of towns) if (!far.has(town.region)) far.set(town.region, REGION_STEPS + 1);
  const largestTown = new Map();
  for (const town of reading.towns) {
    const weight = town.population + (town.capital ? 1e12 : 0);
    if (!largestTown.has(town.region) || largestTown.get(town.region).weight < weight) largestTown.set(town.region, { name: town.name, weight });
  }
  const regions = [...far].filter(([region]) => regionNameOf(atlas, region))
    .map(([region, steps]) => ({ region, steps, km: nearestOfMine(atlas.regions[region].at[0], atlas.regions[region].at[1]).km }))
    .sort((one, other) => one.steps - other.steps || one.km - other.km || one.region - other.region)
    .slice(0, BRIEF_REGIONS_MOST)
    .map(({ region }) => {
      const shares = [...ground.sharesOf(region).values()].filter((entry) => entry.share > CLEAR_SHARE).sort((one, other) => other.share - one.share || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1));
      return {
        index: region,
        id: atlas.regions[region].id,
        name: regionNameOf(atlas, region),
        at: atlas.regions[region].at,
        town: largestTown.get(region)?.name ?? "",
        lawful: holders.sovereign(region),
        holders: shares.map((entry) => ({ name: entry.owner || "nobody", share: entry.share })),
        formations: standsIn.get(region) ?? 0,
        handle: "",
      };
    });
  nameThem(towns, regions);
  const regionHandle = new Map(regions.map((region) => [region.index, region.handle]));

  // Where a place is, as it is said: by the nearest town told, where one is near, and its region.
  const whereOf = (lng, lat) => {
    let near = null;
    let least = NEAR_TOWN_KM;
    for (const town of towns) {
      const km = kmBetween(lng, lat, town.lng, town.lat, measure);
      if (km <= least) {
        least = km;
        near = town;
      }
    }
    const region = atlas.regionAt(lng, lat);
    const at = !near ? "" : least < 3 ? `at ${near.handle}` : `${Math.round(least)} km ${wayWord(bearingOf(near.lng, near.lat, lng, lat, measure))} of ${near.handle}`;
    return { at, region, regionHandle: region >= 0 ? regionHandle.get(region) ?? regionNameOf(atlas, region) : "", town: near ? near.handle : "" };
  };
  const placeWord = (place) => {
    const where = whereOf(place[0], place[1]);
    return where.town || where.regionHandle || "a place on the map";
  };

  // ---- his orders (and the formation one is part of, where it was laid out in one: formationNames.js)
  const orderWords = (order) => {
    const words = plainOrderWords(order);
    return order.shape ? `${words}, as part of ${formationPhrase(order.shape, order.shapeAt)}` : words;
  };
  const plainOrderWords = (order) => {
    const those = order.regions.map((id) => regionHandle.get(atlas.indexOf.get(id)) ?? regionNameOf(atlas, atlas.indexOf.get(id))).filter(Boolean);
    const line = Array.isArray(order.path) && order.path.length >= 2 ? `the line from ${placeWord(order.path[0])} to ${placeWord(order.path.at(-1))}` : "";
    const there = Array.isArray(order.to) ? placeWord(order.to) : "";
    if (order.kind === "move") return line ? `form up along ${line}` : `move to ${there || "a place on the map"}`;
    if (order.kind === "withdraw") return `fall back to ${there || "a place on the map"}`;
    if (order.kind === "take") return `take ${those.length > 0 ? listed(those) : "the ground marked"}`;
    if (order.kind === "attack") return those.length > 0 ? `attack the enemy in ${listed(those)}` : order.target ? `attack the troops of ${order.target}` : `attack toward ${there || "a place on the map"}`;
    if (order.kind === "man") return "man a fortified line";
    return line ? `hold along ${line}` : there ? `hold at ${there}` : "hold where they stand";
  };
  const orderOf = new Map();
  const standing = [];
  const ended = [];
  for (const order of list(forces?.orders)) {
    if (nameKey(order.owner) !== ownerKey) continue;
    const live = order.state === "standing" || order.state === "under-way";
    const under = live ? body.filter((formation) => formation.order === order.id) : body.filter((formation) => order.units.includes(formation.id));
    if (under.length === 0) continue;
    // (And what its formations turned aside for on the way, the latest few: intent.js.)
    const aside = list(order.notes).slice(-NOTES_TOLD).map((entry) => clean(entry?.text)).filter(Boolean);
    const told = { id: order.id, words: orderWords(order), by: GIVER_WORDS[order.by] ?? GIVER_WORDS.player, state: ORDER_STATE_WORDS[order.state] ?? order.state, reason: clean(order.reason), aside, formations: under.map((formation) => labels.get(formation.id)) };
    if (live) {
      standing.push(told);
      orderOf.set(order.id, told);
    } else ended.push(told);
  }

  // ---- his line (lines.js): only a country at war holds one, and only with formations that are not at ease
  const atWar = relations.atWar(owner);
  const stands = (formation) => modeOf(formation) !== "ease" && formation.state !== "falling-back" && atlas.regionAt(formation.lng, formation.lat) >= 0;
  const friends = atWar
    ? everybody.filter((formation) => relations.together(owner, formation.owner) && stands(formation)
      && (mine.has(formation.id) || body.some((own) => kmFrom(own, formation.lng, formation.lat) <= GAP_REACHES * reach)))
      .map((formation, at) => ({ ...formation, at }))
    : [];
  const nameOfFriend = (formation) => labels.get(formation.id) ?? `a formation of ${formation.owner} that is not yours to command`;
  const links = [];
  const gaps = [];
  const linkedWith = new Map(body.map((formation) => [formation.id, []]));
  for (const link of linksAmong(friends, { reach: GAP_REACHES * reach, measure, linked: (one, other) => relations.together(one.owner, other.owner) })) {
    if (!mine.has(link.a.id) && !mine.has(link.b.id)) continue;
    const entry = { a: nameOfFriend(link.a), b: nameOfFriend(link.b), km: Math.round(link.km) };
    if (link.km <= reach) {
      links.push(entry);
      if (mine.has(link.a.id)) linkedWith.get(link.a.id).push(entry.b);
      if (mine.has(link.b.id)) linkedWith.get(link.b.id).push(entry.a);
    } else gaps.push(entry);
  }

  // ---- his formations
  const formations = body.map((formation) => {
    const where = whereOf(formation.lng, formation.lat);
    const order = orderOf.get(formation.order) ?? null;
    return {
      id: formation.id,
      label: labels.get(formation.id),
      kind: kindOf(formation),
      strength: Math.round(formation.strength),
      stock: Math.round(formation.stock * 10) / 10,
      state: formation.state,
      mode: modeOf(formation),
      order: order ? `${order.words} (${order.by}, ${order.state})` : "",
      at: where.at,
      region: where.regionHandle,
      heldBy: where.region >= 0 ? ground.holderAt(formation.lng, formation.lat, where.region) : "",
      atSea: where.region < 0,
      linked: linkedWith.get(formation.id),
      inLine: atWar && stands(formation),
    };
  });

  // ---- the enemy near him
  const seen = [];
  for (const other of everybody) {
    if (!relations.hostile(owner, other.owner)) continue;
    const { formation, km } = nearestOfMine(other.lng, other.lat);
    if (km > ENEMY_REACHES * reach) continue;
    const where = whereOf(other.lng, other.lat);
    seen.push({
      id: other.id,
      owner: other.owner,
      kind: kindOf(other),
      strength: Math.round(other.strength),
      state: other.state,
      km: Math.round(km),
      way: wayWord(bearingOf(formation.lng, formation.lat, other.lng, other.lat, measure)),
      from: labels.get(formation.id),
      at: where.at,
      region: where.regionHandle,
      contact: km <= CONTACT_KM[era],
    });
  }
  seen.sort((one, other) => one.km - other.km || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1));
  const enemy = seen.slice(0, BRIEF_ENEMY_MOST).map(({ id: _id, ...rest }) => rest);
  // How the enemy near him has deployed: the formations his orders are part of (formationNames.js), by the places named.
  const near = new Set(seen.map((entry) => entry.id));
  const deployed = [];
  for (const order of list(forces?.orders)) {
    if (!order?.shape || (order.state !== "standing" && order.state !== "under-way") || !relations.hostile(owner, order.owner)) continue;
    if (!list(order.units).some((id) => near.has(id))) continue;
    const words = `${clean(order.owner)} deploys in ${formationPhrase(order.shape, order.shapeAt)}`;
    if (!deployed.includes(words)) deployed.push(words);
  }

  // ---- the wars his country is in
  const told = [];
  for (const war of list(wars)) {
    if (clean(war?.status || "active") !== "active") continue;
    const sides = [list(war.sideA), list(war.sideB)];
    const own = sides.findIndex((side) => side.some((name) => nameKey(name) === ownerKey));
    if (own < 0) continue;
    const standingOf = warStanding(reading, war, forces);
    told.push({ name: clean(war.name), ours: standingOf[own], theirs: standingOf[1 - own] });
  }

  const briefing = {
    general: clean(army.general),
    army: clean(army.name),
    owner,
    date: clean(date),
    era,
    reach,
    stockDays: STOCK_DAYS[era],
    atWar,
    formations,
    orders: { standing, ended: ended.slice(-ENDED_ORDERS_TOLD).reverse() },
    towns,
    regions,
    enemy,
    enemyUnseen: seen.length - enemy.length,
    enemyDeployed: deployed.slice(0, BRIEF_DEPLOYED_MOST),
    line: { links, gaps },
    wars: told,
    names: {
      formations: formations.map((formation) => formation.label),
      towns: towns.map((town) => town.handle),
      regions: regions.map((region) => region.handle),
      enemies: [...enemyNames.values()].sort((one, other) => (nameKey(one) < nameKey(other) ? -1 : 1)),
    },
    // What each name stands for (for the game alone: nothing here is ever shown to a model).
    lookup: {
      formations: new Map(formations.map((formation) => [formation.label, formation.id])),
      towns: towns.map((town) => ({ handle: town.handle, name: town.name, at: [town.lng, town.lat] })),
      regions: regions.map((region) => ({ handle: region.handle, name: region.name, id: region.id, at: region.at })),
    },
    text: "",
  };
  briefing.text = briefingText(briefing);
  return briefing;
};

const partyLine = (party) => {
  const parts = [`${party.name}: ${party.formations} formations${party.formations > 0 ? ` at ${party.strength}% strength` : ""}`];
  if (party.own > 0) {
    parts.push(party.ownWhole === party.own
      ? `holds all ${party.own} regions of its own land`
      : `holds ${party.ownWhole} of the ${party.own} regions of its own land${party.ownPart > 0 ? ` and part of ${party.ownPart} more` : ""}`);
  }
  const amount = ({ whole, part }) => (whole > 0 && part > 0 ? `${whole} and part of ${part}` : whole > 0 ? `${whole}` : `part of ${part}`);
  if (party.takenFromThem.whole > 0 || party.takenFromThem.part > 0) parts.push(`has taken ${amount(party.takenFromThem)} of the other side's regions`);
  if (party.lostToThem.whole > 0 || party.lostToThem.part > 0) parts.push(`has lost ${amount(party.lostToThem)} of its own regions to the other side`);
  if (party.capital) parts.push(party.capital.stands ? `its capital ${party.capital.name} is in its own hands` : `its capital ${party.capital.name} is held by ${party.capital.heldBy || "nobody"}`);
  return `${parts.join("; ")}.`;
};

// The briefing as the prompt reads it.
export const briefingText = (briefing) => {
  const lines = [];
  const say = (line = "") => lines.push(line);
  say(`You are ${briefing.general || "the general"} of ${briefing.owner}, commanding ${briefing.army || "an army"}: ${briefing.formations.length} formations. Today is ${briefing.date || "not known"}.`);
  say();
  // (What every one of them is doing, where it stands and whose ground that is: the same in a line for each, or for
  // each group of those alike.)
  const doing = (formation) => [
    STATE_WORDS[formation.state] ?? formation.state,
    MODE_WORDS[formation.mode] ?? formation.mode,
    formation.order ? `order: ${formation.order}` : "under no order",
    formation.atSea ? "at sea" : formation.at || "far from any town told below",
    formation.atSea ? "no region" : formation.region ? `in ${formation.region}` : "in a region with no name of its own",
    formation.atSea ? "no ground" : `ground held by ${formation.heldBy || "nobody"}`,
  ];
  const grouped = briefing.formations.length > BRIEF_FORMATIONS_LISTED;
  if (!grouped) {
    say("YOUR FORMATIONS (label | kind | strength | days of supply carried | what it is doing | mode | order | where it stands | region | whose ground it stands on | linked with)");
    for (const formation of briefing.formations) {
      say(`- ${[
        formation.label,
        formation.kind,
        `${formation.strength}%`,
        `${formation.stock} of ${briefing.stockDays}`,
        ...doing(formation),
        !formation.inLine ? "in no line" : formation.linked.length > 0 ? `linked with ${listed(formation.linked)}` : "linked with nobody",
      ].join(" | ")}`);
    }
  } else {
    // A large army is told by its formations in groups: those of one kind doing one thing in one place, a line each.
    say("YOUR FORMATIONS, those of one kind doing the same in the same place together (labels | kind | strength | days of supply carried | what they are doing | mode | order | where they stand | region | whose ground they stand on | in your line or not)");
    const groups = new Map();
    for (const formation of briefing.formations) {
      const key = [formation.kind, ...doing(formation), formation.inLine].join("\u001f");
      (groups.get(key) ?? groups.set(key, []).get(key)).push(formation);
    }
    const span = (values, write) => {
      const least = Math.min(...values);
      const most = Math.max(...values);
      return least === most ? write(least) : `${write(least)} to ${write(most)}`;
    };
    for (const members of groups.values()) {
      const first = members[0];
      say(`- ${[
        members.length === 1 ? first.label : `${listed(members.map((formation) => formation.label))} (${members.length} formations)`,
        first.kind,
        span(members.map((formation) => formation.strength), (value) => `${value}%`),
        `${span(members.map((formation) => formation.stock), (value) => `${value}`)} of ${briefing.stockDays}`,
        ...doing(first),
        first.inLine ? "in the line" : "in no line",
      ].join(" | ")}`);
    }
  }
  // Those an order is over, by name while they are few, else by how many (their own lines say which).
  const whose = (labels) => (labels.length <= BRIEF_LABELS_MOST ? listed(labels) : `${labels.length} of your formations (their lines above say which)`);
  say();
  say("YOUR ORDERS");
  if (briefing.orders.standing.length === 0) say("No order stands over your formations: each stands where it is.");
  for (const order of briefing.orders.standing) say(`- Standing: ${order.words}; ${order.by}; ${order.state}; for ${whose(order.formations)}.${order.aside.length > 0 ? ` On the way: ${order.aside.join("; ")}.` : ""}`);
  for (const order of briefing.orders.ended) say(`- Ended: ${order.words}; ${order.by}; ${order.state}${order.reason ? `: ${order.reason}` : ""}.`);
  say();
  say("TOWNS (name | who holds the ground it stands on | how far and which way from the nearest of your formations)");
  if (briefing.towns.length === 0) say("No town is within reach of your formations.");
  for (const town of briefing.towns) say(`- ${town.handle} | held by ${town.heldBy || "nobody"}${town.capitalOf ? ` | the capital of ${town.capitalOf}` : ""} | ${town.km < 3 ? `where ${town.from} stands` : `${town.km} km ${town.way} of ${town.from}`}`);
  say();
  say("REGIONS (name | who holds how much of it | whose land it lawfully is | how many of your formations stand in it)");
  for (const region of briefing.regions) {
    const held = region.holders.length === 1 ? `all held by ${region.holders[0].name}` : region.holders.map((holder) => `${holder.name} holds ${percent(holder.share)}`).join(", ");
    say(`- ${region.handle} | ${held} | lawfully ${region.lawful || "nobody"}'s | ${region.formations}`);
  }
  say();
  say("THE ENEMY NEAR YOU (whose | kind | strength | what it is doing | how far and which way from which of your formations | where)");
  if (briefing.enemy.length === 0) say(briefing.wars.length === 0 ? "Your country is at war with nobody." : `No enemy formation is within ${ENEMY_REACHES * briefing.reach} km of your formations.`);
  for (const other of briefing.enemy) {
    say(`- ${other.owner} | ${other.kind} | ${other.strength}% | ${STATE_WORDS[other.state] ?? other.state} | ${other.km} km ${other.way} of ${other.from}${other.contact ? " (in contact)" : ""} | ${[other.at, other.region ? `in ${other.region}` : ""].filter(Boolean).join(", ") || "far from any town told"}`);
  }
  if (briefing.enemyUnseen > 0) say(`(${briefing.enemyUnseen} more enemy formations are within that distance, farther off than these.)`);
  if (list(briefing.enemyDeployed).length > 0) say(`How the enemy near you has deployed: ${briefing.enemyDeployed.join("; ")}.`);
  say();
  say(`YOUR LINE (two formations of one side no more than ${briefing.reach} km apart, with none of their side between them, are linked)`);
  if (!briefing.atWar) say("Your country is at peace: no line is held.");
  else {
    if (briefing.line.links.length === 0) say("None of your formations is linked with another.");
    else if (grouped) say(`- ${briefing.line.links.length} links join your formations into a line, each pair no more than ${briefing.reach} km apart.`);
    else for (const link of briefing.line.links) say(`- ${link.a} and ${link.b} are linked: ${link.km} km apart.`);
    // (The gaps, the widest first where there are more than can be told.)
    const gaps = briefing.line.gaps.length <= BRIEF_GAPS_MOST ? briefing.line.gaps : [...briefing.line.gaps].sort((one, other) => other.km - one.km).slice(0, BRIEF_GAPS_MOST);
    for (const gap of gaps) say(`- A gap: ${gap.a} and ${gap.b} are ${gap.km} km apart, too far to be linked. The ground between them is open.`);
    if (gaps.length < briefing.line.gaps.length) say(`- And ${briefing.line.gaps.length - gaps.length} narrower gaps.`);
    const idle = briefing.formations.filter((formation) => !formation.inLine && !formation.atSea).map((formation) => formation.label);
    if (idle.length > 0) say(`- In no line (at ease, or broken): ${whose(idle)}.`);
  }
  say();
  say("THE WARS YOUR COUNTRY IS IN");
  if (briefing.wars.length === 0) say("None. Your country is at peace.");
  for (const war of briefing.wars) {
    say(`- ${war.name || `${listed(war.ours.map((party) => party.name))} against ${listed(war.theirs.map((party) => party.name))}`}`);
    for (const party of war.ours) say(`  Your side: ${partyLine(party)}`);
    for (const party of war.theirs) say(`  The other side: ${partyLine(party)}`);
  }
  say();
  say("NAMES YOU MAY USE (write each exactly as it is written here)");
  say(`Formations: ${briefing.names.formations.join("; ")}; or ${ALL_FORMATIONS} for all of them.`);
  say(`Towns: ${briefing.names.towns.join("; ") || "none"}.`);
  say(`Regions: ${briefing.names.regions.join("; ") || "none"}.`);
  say(`Enemy countries: ${briefing.names.enemies.join("; ") || "none"}.`);
  return lines.join("\n");
};
