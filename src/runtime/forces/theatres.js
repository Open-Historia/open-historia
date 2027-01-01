/*! Open Historia — forces: a world's wars fought each in a theatre of its own, on cores of their own © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A world at war in several places at once (Russia and Ukraine, India and Pakistan, China and Vietnam) fought every
// formation of every country in one run, one day at a time, on one core: the run of a world war was the sum of its
// wars. Wars that have nothing to do with one another can be fought apart, at the same time.
//
// A THEATRE is the countries that may have anything to do with one another in a period: those on either side of a
// war, open now or to be opened on a day of it, with their kin and those that hold, own or are given each other's
// regions; and those whose troops may stand on each other's ground (`access`), where both are at war. Each theatre
// is fought as a run of its own (run.js) on the whole map, with its own countries' formations, orders, call-ups and
// wars, and nobody else's; everybody else, the countries at peace, is one theatre more (the rest). A theatre's run
// gives its new formations, orders and fleets ids of its own (run.js `ids`: from the forces' `next` plus the
// theatre's place among them, as many apart as there are theatres): no two theatres give one id.
//
// What one theatre's run does is what the one run of the world would have done for those countries, so long as
// nothing of another theatre came into it. Whether anything did is read off the theatres' runs as they went
// (createTheatreRecorder), every way one country's war reaches another's in the engine:
//
//   a war        a war in a theatre's run (one the story opens on a day of it) with a side outside it
//   an incursion troops of a theatre conquering or attacking on the ground of a country outside it (parties.js)
//   kin          a country of a theatre whose kin (a group and the country whose force it is) is outside it
//   a place      formations of two theatres closer than formations ever stand at the end of a day (separation.js),
//                or than twice that where either moved; a place a formation was sent to (tasks.js standApart) as
//                near another theatre's formation, or the place sent to one of it, as places are kept apart
//   ground       a region whose ground, holder, lines or days a theatre changed that a country outside it held, that
//                another theatre changed too, or that another theatre's formations stood in
//   a line       a fortified line two theatres changed
//   the sea, the air  (in the plan) fleets that could meet on one water, wings within reach of each other's
//   the sky      where the game has an air war, a region two theatres' formations at war stood in or beside on one day
//
// Where any of them did, the two theatres were one: their countries are fought together again from the first day
// (where one of them is the rest, the countries of it that it reached go over to the other, with everybody tied to
// them), until none does. Then each theatre's run is that of the one run of the world for its countries, and they
// are laid together into its result (mergeTheatres): every formation, order, region and day as the one run would
// have left it, but for the ids the theatres gave and the order of what happened on one day in two of them.
//
// The theatres, the order of them and every run's day are the same however many cores fight them: a war fought on
// one core, theatre after theatre, is the war fought on sixteen, to the byte (runTheatres). A world with one war
// worth a theatre of its own is fought as one run, as it always was (planTheatres: null).
//
//   planTheatres(input, { links, busy, least })   the theatres of a run's input, or null for one run
//   restrictInput(input, job)                    the input of one theatre's run
//   runTheatrePart(input, job)                   one theatre's run fought out, as runTheatres is given it
//   fightTheatrePart(input, job, { pause })      the same in a worker, a day at a time
//   createTheatreRecorder, theatreSnapshot, theatrePartOf   the same, a part at a time, for a caller's own loop
//   localTheatres(inputOf)                       theatres fought in this thread, one after another
//   couplingsAt(day, ...), couplingsAtEnd(...)   where theatres' runs reached into each other
//   joinCouplings(theatres, couplings, plan)     the theatres with those that did joined
//   mergeTheatres(parts, ...)                    their results laid together
//   runTheatres({ input, execute, ... })         all of it: theatres planned, fought (`execute`), joined where they
//                                                reached into each other, and laid together
//
// Pure, the same on every machine, and runs in bare node.

import { airfieldsOf } from "./airForces.js";
import { PLAIN_RANGE_KM } from "./airWar.js";
import { FLEETS_MOST, FORMATIONS_MOST, HANGARS_MOST, SPREAD_KM, YARDS_MOST } from "./constants.js";
import { WINGS_MOST } from "./wings.js";
import { kmBetween } from "./globe.js";
import { writeGroundDays } from "./ground.js";
import { sheetOf } from "./nearby.js";
import { holdersOf, nameKey } from "./parties.js";
import { createForcesRun, endedRun } from "./run.js";
import { SEA_BATTLES_MOST } from "./naval.js";
import { harboursOf, nearestHarbour, waterOf } from "./sealanes.js";
import { separationKm } from "./separation.js";
import { normalizeForces } from "./state.js";
import { writeLevels } from "./supply.js";
import { APART_SHARE } from "./tasks.js";
import { createTrackRecorder, writeTracks } from "./tracks.js";
import { readCells, writeCells } from "./tree/painted.js";
import { writeLines } from "./works.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const OPEN = new Set(["active", "ceasefire"]);
const isOpen = (war) => OPEN.has(clean(war?.status) || "active");
const isFought = (war) => (clean(war?.status) || "active") === "active";
const sidesOf = (war) => [...list(war?.sideA), ...list(war?.sideB)].map(clean).filter(Boolean);
const LIVE = new Set(["standing", "under-way"]);

// The fewest formations a busy group of countries (at war, or under an order to take or attack) is a theatre of its
// own with: one smaller is fought with the rest, where the cost of a run of its own would be more than its war.
export const THEATRE_LEAST = 30;

// ---- which countries are in which theatre ----------------------------------------------------------------------

// Whether a name is of a theatre: one of its countries (`keys`), or, for the rest, none of the others' (`not`).
export const memberTest = (job) => {
  if (job?.rest) {
    const not = new Set(list(job.not));
    return (name) => {
      const key = nameKey(name);
      return Boolean(key) && !not.has(key);
    };
  }
  const keys = new Set(list(job?.keys));
  return (name) => keys.has(nameKey(name));
};

// The theatres of a run's input: [{ keys, rest, offset, step }] in their order (the rest last), or null where the run
// is one theatre (fewer than two busy enough to be a theatre of their own).
//   links   [[name, name, ...]]: those the period ties together besides what the input says (the story's orders and
//           the places they name, the wars the ledger opens on a day of it, the regions it hands over: forcesTurn.js)
//   busy    names busy in the period besides those at war as it begins (a war opened on a day of it)
//   least   THEATRE_LEAST
//   fewest  how many busy theatres there must be for a run to be fought in theatres (2: a war and the rest is one run)
// What ties two countries (joined), whatever is busy:
//   the sides of every open war; a country and its kin; the holder, the land, the lawful owner and the group of each
//   region; two at war that give each other leave on their ground (`access`); the land of the story's script and the
//   region it names or the country it takes from; an order that stands and the country it is against and the regions
//   it names; a wing and the region of its airfield; those at war whose fleets could meet on one water or whose
//   wings could meet in the air
export const planTheatres = (input = {}, { links = [], busy = [], least = THEATRE_LEAST, fewest = 2 } = {}) => {
  const { atlas } = input;
  if (!atlas) return null;
  const stored = normalizeForces(input.forces);
  const parent = new Map();
  const spelt = new Map();
  const add = (name) => {
    const key = nameKey(name);
    if (key && !parent.has(key)) {
      parent.set(key, key);
      spelt.set(key, clean(name));
    }
    return key;
  };
  const find = (key) => {
    let at = key;
    while (parent.get(at) !== at) at = parent.get(at);
    let walk = key;
    while (parent.get(walk) !== at) {
      const up = parent.get(walk);
      parent.set(walk, at);
      walk = up;
    }
    return at;
  };
  const join = (one, other) => {
    const a = add(one);
    const b = add(other);
    if (!a || !b) return;
    const x = find(a);
    const y = find(b);
    if (x === y) return;
    if (x < y) parent.set(y, x);
    else parent.set(x, y);
  };
  const joinAll = (names) => {
    const kept = list(names).map(clean).filter(Boolean);
    for (const name of kept) add(name);
    for (let at = 1; at < kept.length; at += 1) join(kept[0], kept[at]);
  };
  const holders = holdersOf(atlas, input);
  const regionIndex = (id) => atlas.indexOf.get(clean(id));
  const holdersIn = (region) => (region === undefined || region < 0 ? [] : [holders.holder(region), holders.land(region), holders.sovereign(region), holders.group(region)]);
  const regionAtPlace = (lng, lat) => (Number.isFinite(Number(lng)) && Number.isFinite(Number(lat)) ? atlas.regionAt(Number(lng), Number(lat)) : -1);
  // Who is busy: at war as the period begins, or in it, or under an order to take or attack.
  const busyKeys = new Set();
  for (const name of list(busy)) busyKeys.add(add(name));
  // Every country there is: of the formations, the orders, the call-ups, the fleets, the wings, the wars, the regions.
  for (const formation of stored.formations) add(formation.owner);
  // A sponsor's last shift and a host's first shift must agree on
  // one controller and one date, even in otherwise unrelated theatres.
  for (const site of list(input.industry)) {
    for (const row of list(site.state?.builds)) {
      if (row.host && site.access?.hosts?.includes(row.host)) join(site.owner, row.host);
    }
  }
  for (const war of list(input.wars)) {
    if (!isOpen(war)) continue;
    joinAll(sidesOf(war));
    if (isFought(war)) for (const name of sidesOf(war)) busyKeys.add(add(name));
  }
  for (let region = 0; region < atlas.regions.length; region += 1) joinAll(holdersIn(region));
  if (typeof input.kinOf === "function") for (const key of [...parent.keys()]) joinAll([spelt.get(key), input.kinOf(spelt.get(key))]);
  for (const order of stored.orders) {
    if (!LIVE.has(order.state)) continue;
    const names = [order.owner, order.target, ...list(order.against)];
    for (const id of list(order.regions)) names.push(...holdersIn(regionIndex(id)));
    joinAll(names);
    if (order.kind === "take" || order.kind === "attack") busyKeys.add(add(order.owner));
  }
  for (const entry of list(input.script)) {
    joinAll([entry?.land, entry?.from, entry?.heldBy, ...holdersIn(regionIndex(entry?.regionId))]);
    busyKeys.add(add(entry?.land));
  }
  for (const wing of stored.wings) joinAll([wing.owner, ...holdersIn(regionAtPlace(wing.base?.[0], wing.base?.[1]))]);
  for (const names of list(links)) joinAll(names);
  // Two at war that let each other's troops onto their ground.
  if (typeof input.access === "function") {
    const atWar = [...busyKeys].filter(Boolean).sort();
    for (let at = 0; at < atWar.length; at += 1) {
      for (let next = at + 1; next < atWar.length; next += 1) {
        if (find(atWar[at]) === find(atWar[next])) continue;
        const one = spelt.get(atWar[at]);
        const other = spelt.get(atWar[next]);
        if (input.access(one, other) || input.access(other, one)) join(one, other);
      }
    }
  }
  // Those at war whose fleets could ever meet on one water, or whose wings could ever meet in the air, are fought
  // together: fleets and wings fight only their enemies, but they reach from their harbours and airfields wherever
  // the sea and their range take them (sealanes.js waterOf: the open sea is one water; each wing as far as the longest
  // range of the scenario's aircraft).
  const warring = [...busyKeys].filter(Boolean).sort();
  const sea = harboursOf(atlas);
  const naval = new Set([...stored.fleets.map((fleet) => nameKey(fleet.owner)), ...stored.yards.map((entry) => nameKey(entry.owner))]);
  const waters = new Map();
  const onWater = (key, at) => {
    if (at === null || at === undefined || at < 0) return;
    const water = waterOf(atlas, at);
    (waters.get(water) ?? waters.set(water, []).get(water)).push(key);
  };
  for (const key of warring) {
    if (!naval.has(key)) continue;
    // (Its harbours, a water of each shore, and where its fleets lie.)
    const shores = new Set();
    for (const [region, nodes] of sea.byRegion) {
      if (nameKey(holders.holder(region)) !== key) continue;
      for (const at of nodes) {
        const shore = `${region}|${sea.nodes[at].shore}`;
        if (shores.has(shore)) continue;
        shores.add(shore);
        onWater(key, at);
      }
    }
    for (const fleet of stored.fleets) if (nameKey(fleet.owner) === key) onWater(key, nearestHarbour(atlas, fleet.lng, fleet.lat)?.at ?? null);
  }
  for (const keys of waters.values()) joinAll(keys.map((key) => spelt.get(key) ?? key));
  const airborne = new Set([...stored.wings.map((wing) => nameKey(wing.owner)), ...stored.hangars.map((entry) => nameKey(entry.owner))]);
  const range = Math.max(PLAIN_RANGE_KM, ...list(input.unitTypes).filter((type) => type?.base === "air").map((type) => Number(type.range) || 0));
  const fields = [];
  for (const key of warring) {
    if (!airborne.has(key)) continue;
    for (const field of airfieldsOf(atlas, spelt.get(key) ?? key, { cities: input.cities, holderOf: holders.holder, marks: input.airfields })) fields.push({ key, at: field.at });
    for (const wing of stored.wings) if (nameKey(wing.owner) === key && Array.isArray(wing.base)) fields.push({ key, at: wing.base });
  }
  for (let at = 0; at < fields.length; at += 1) {
    for (let next = at + 1; next < fields.length; next += 1) {
      const one = fields[at];
      const other = fields[next];
      if (one.key === other.key || find(one.key) === find(other.key)) continue;
      if (kmBetween(one.at[0], one.at[1], other.at[0], other.at[1], atlas.measure) <= 2 * range) join(spelt.get(one.key) ?? one.key, spelt.get(other.key) ?? other.key);
    }
  }
  // The groups of countries, each by its least name; which are busy, and how many formations each has.
  const groups = new Map();
  for (const key of [...parent.keys()].sort()) {
    const root = find(key);
    const group = groups.get(root) ?? groups.set(root, { keys: [], busy: false, weight: 0 }).get(root);
    group.keys.push(key);
    if (busyKeys.has(key)) group.busy = true;
  }
  for (const formation of stored.formations) {
    const group = groups.get(find(nameKey(formation.owner)));
    if (group) group.weight += 1;
  }
  const own = [...groups.values()].filter((group) => group.busy && group.weight >= least).sort((one, other) => (one.keys[0] < other.keys[0] ? -1 : 1));
  if (own.length < Math.max(1, fewest)) return null;
  // A group at peace whose land borders one busy theatre's and no other's is fought with it: the troops of a war walk
  // over a border beside it as often as not (an incursion), and its run is little more for it. (One that borders two
  // is left to the rest: what it reaches is found as the runs go, couplingsAt.)
  const theatreOfKey = new Map();
  own.forEach((group, index) => {
    for (const key of group.keys) theatreOfKey.set(key, index);
  });
  const rootOf = (name) => {
    const key = nameKey(name);
    return key && parent.has(key) ? find(key) : null;
  };
  const beside = new Map();
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const root = rootOf(holders.holder(region));
    const group = root ? groups.get(root) : null;
    if (!group || theatreOfKey.has(group.keys[0])) continue;
    for (const at of atlas.regions[region].links ?? []) {
      const link = atlas.links[at];
      const other = link.a === region ? link.b : link.a;
      const theatre = theatreOfKey.get(rootOf(holders.holder(other)) ?? "");
      if (theatre === undefined) continue;
      (beside.get(group) ?? beside.set(group, new Set()).get(group)).add(theatre);
    }
  }
  const keysOf = own.map((group) => [...group.keys]);
  for (const [group, theatres] of beside) if (theatres.size === 1) keysOf[[...theatres][0]].push(...group.keys);
  const owned = new Set(keysOf.flat());
  const step = own.length + 1;
  const theatres = keysOf.map((keys, index) => ({ keys: keys.sort(), rest: false, offset: index, step }));
  theatres.push({ keys: null, rest: true, not: [...owned].sort(), offset: own.length, step });
  // (Each country's group, for what reaches across theatres to move with it: joinCouplings.)
  const groupOf = new Map();
  for (const group of groups.values()) for (const key of group.keys) groupOf.set(key, group.keys);
  return { theatres, groupOf };
};

// ---- one theatre's run ---------------------------------------------------------------------------------------------

// The input of one theatre's run: the forces of its countries alone, the wars any of them fights, the story's script
// for them, their fleets and wings, and the ids it gives (`ids`). Everything else (the map, the ground as the world
// has it, the readers) as it is: a theatre's run is fought on the whole map.
export const restrictInput = (input = {}, job = {}) => {
  const mine = memberTest(job);
  const stored = normalizeForces(input.forces);
  const ofMine = (entries) => list(entries).filter((entry) => mine(entry?.owner));
  const formations = ofMine(stored.formations);
  const forces = {
    ...stored,
    formations,
    orders: ofMine(stored.orders),
    callups: ofMine(stored.callups),
    parts: ofMine(stored.parts),
    staffs: ofMine(stored.staffs),
    postures: ofMine(stored.postures),
    holdOff: ofMine(stored.holdOff),
    fleets: ofMine(stored.fleets),
    yards: ofMine(stored.yards),
    wings: ofMine(stored.wings),
    hangars: ofMine(stored.hangars),
    drops: ofMine(stored.drops),
    mines: ofMine(stored.mines),
    sightings: Object.fromEntries(Object.entries(stored.sightings ?? {}).filter(([name]) => mine(name))),
    // (The strikes waiting are handed to the run whole, below: kept in its forces, those naming units would be cut to
    // the theatre's own as they are read, and each theatre would leave others waiting.)
    strikes: [],
  };
  return {
    ...input,
    forces,
    ...(input.industry && { industry: ofMine(input.industry) }),
    // Every strike waiting, whole, in every theatre (each hits its own countries' with it: strikeOrders.js answers), in
    // place of its forces' (run.js `waitingStrikes`): every theatre leaves the same ones waiting, and the merge keeps
    // them once (mergeTheatres).
    waitingStrikes: list(stored.strikes),
    wars: list(input.wars).filter((war) => sidesOf(war).some(mine)),
    script: list(input.script).filter((entry) => mine(entry?.land) || (entry?.from && mine(entry.from))),
    ids: { ...(input.ids ?? {}), offset: Number(job.offset) || 0, step: Number(job.step) || 1 },
  };
};

// What a theatre's run leaves of the ground and the lines, for what it changed of them: the ground tree's rows (each
// region's painted leaves, by name), each region's holder in the records and shares and spots, the lines' levels and
// the fortified lines.
export const theatreSnapshot = (run) => {
  const written = run.ground.write();
  const names = list(written.tree?.names);
  const rows = {};
  for (const [id, row] of Object.entries(written.tree?.regions ?? {})) rows[id] = JSON.stringify([readCells(row, names), readCells(row?.s, names)]);
  const kept = run.holders.kept();
  return {
    rows,
    bases: written.bases,
    shares: written.shares,
    spots: run.ground.spots(),
    holders: atlasHolders(kept),
    levels: writeLevels(run.atlas, run.level),
    lines: writeLines(run.input.fortifications, run.lines),
  };
};
const atlasHolders = (kept) => kept.land.map((land, region) => [land, kept.sovereign[region], kept.group[region]]);

// The regions (by id) whose ground a theatre's run changed, from its snapshot as it began to its snapshot as it ended.
// (`fields`: what of them is asked: the tree's rows alone may change where nothing of the ground did, a leaf over a
// border halved for the ground across it.)
const changedRegions = (atlas, before, after, fields = ["rows", "bases", "shares", "spots", "levels"]) => {
  const out = new Set();
  const same = (one, other) => JSON.stringify(one ?? null) === JSON.stringify(other ?? null);
  for (const field of fields) {
    for (const id of new Set([...Object.keys(before[field]), ...Object.keys(after[field])])) if (!same(before[field][id], after[field][id])) out.add(id);
  }
  for (let region = 0; region < after.holders.length; region += 1) if (!same(before.holders[region], after.holders[region])) out.add(atlas.regions[region].id);
  return out;
};

// What a theatre's run is watched for, day by day, for anything of another theatre it might have reached. `day()` after
// each day of it gives that day's record (as data, for a worker to send):
//   day                the day it was (1 the first)
//   owners             the countries of its formations first seen today, each given the next number (`who` reads them)
//   at, who, moved     every formation's place at the end of the day, its country's number, and whether it moved or
//                      was new (Float64Array of lng, lat; Int32Array; Uint8Array)
//   places, placeWho   the places formations were sent to stand at (tasks.js standApart), and whose
//   fighting           where the game has an air war: the regions its formations at war stood in, else null
//   strangers          [[key, by]]: countries outside the theatre it met today, first: a side of a war it fights, one an
//                      incursion was made on or by, a country's kin
//   changed            [[regionId, names]]: the regions whose ground or holder it changed today, with every name that
//                      held them as the run began or holds them now
//   stood              [[region, key]]: a region and a country of its formations stood in it, first today
// `kept()` and `resume(kept)`: what it has read so far, for a run gone on with from a checkpoint (Game/AI/forcesTurn.js).
export const createTheatreRecorder = (run, job) => {
  const mine = memberTest(job);
  const { atlas } = run;
  const seen = new Set();
  const was = new Map();
  const stood = new Set();
  const air = (run.wings?.length ?? 0) > 0 || run.input?.airArms === true;
  const owners = [];
  const ownerIndex = new Map();
  const startHolders = atlasHolders(run.holders.kept());
  let holdersNow = startHolders.map((entry) => [...entry]);
  const touchesNow = new Map();
  let day = 0;
  const record = () => {
    day += 1;
    const fresh = [];
    const ownerOf = (key) => {
      let index = ownerIndex.get(key);
      if (index === undefined) {
        index = owners.length;
        owners.push(key);
        fresh.push(key);
        ownerIndex.set(key, index);
      }
      return index;
    };
    const strangers = [];
    const stranger = (name, by) => {
      const key = nameKey(name);
      if (key && !mine(name) && !seen.has(key)) {
        seen.add(key);
        strangers.push([key, nameKey(by)]);
      }
    };
    // (The wars it fights today, every side of them (a war none of its countries fights is nothing to its run); the
    // incursions made; the kin of its countries.)
    for (const war of list(run.wars)) {
      if (!isOpen(war)) continue;
      const sides = sidesOf(war);
      const ours = sides.find((name) => mine(name));
      if (ours) for (const name of sides) stranger(name, ours);
    }
    for (const entry of run.incursionLog.values()) {
      stranger(entry.on, entry.by);
      stranger(entry.by, entry.on);
    }
    const live = run.troops.filter((troop) => !troop.gone && Number.isFinite(troop.lng) && Number.isFinite(troop.lat));
    const at = new Float64Array(live.length * 2);
    const who = new Int32Array(live.length);
    const moved = new Uint8Array(live.length);
    const places = [];
    const placeWho = [];
    const fighting = air ? new Set() : null;
    const stoodToday = [];
    const kinAsked = new Set();
    live.forEach((troop, index) => {
      at[index * 2] = troop.lng;
      at[index * 2 + 1] = troop.lat;
      who[index] = ownerOf(troop.key);
      const before = was.get(troop.id);
      moved[index] = !before || before[0] !== troop.lng || before[1] !== troop.lat ? 1 : 0;
      was.set(troop.id, [troop.lng, troop.lat]);
      if (troop.region >= 0) {
        const pair = `${troop.region}|${troop.key}`;
        if (!stood.has(pair)) {
          stood.add(pair);
          stoodToday.push([troop.region, troop.key]);
        }
        if (fighting && run.relations.fights(troop.owner)) fighting.add(troop.region);
      }
      const place = troop.apart?.place;
      if (place && Number.isFinite(place[0]) && Number.isFinite(place[1])) {
        places.push(place[0], place[1]);
        placeWho.push(who[index]);
      }
      if (typeof run.input?.kinOf === "function" && !kinAsked.has(troop.key)) {
        kinAsked.add(troop.key);
        const kin = clean(run.input.kinOf(troop.owner));
        if (kin) stranger(kin, troop.owner);
      }
    });
    // (The regions whose ground was touched today, or whose holder changed.)
    const changed = new Set();
    for (const [region, count] of run.ground.touches()) {
      if (touchesNow.get(region) === count) continue;
      touchesNow.set(region, count);
      changed.add(region);
    }
    const holders = atlasHolders(run.holders.kept());
    for (let region = 0; region < holders.length; region += 1) {
      const [land, sovereign, group] = holders[region];
      const [wasLand, wasSovereign, wasGroup] = holdersNow[region];
      if (land !== wasLand || sovereign !== wasSovereign || group !== wasGroup) changed.add(region);
    }
    holdersNow = holders;
    return {
      day,
      owners: fresh,
      at,
      who,
      moved,
      places: Float64Array.from(places),
      placeWho: Int32Array.from(placeWho),
      fighting: fighting ? [...fighting].sort((one, other) => one - other) : null,
      strangers,
      changed: [...changed].sort((one, other) => one - other).map((region) => [atlas.regions[region].id, [...new Set([...startHolders[region], ...holders[region]].filter(Boolean))]]),
      stood: stoodToday,
    };
  };
  return {
    day: record,
    // (What it kept, for a run gone on with from a checkpoint to go on watching as it would have: Game/AI/forcesTurn.js.)
    kept: () => ({ seen: [...seen], was: [...was], stood: [...stood], owners: [...owners], holdersNow, touchesNow: [...touchesNow], day }),
    resume: (state) => {
      seen.clear();
      for (const key of state.seen) seen.add(key);
      was.clear();
      for (const [id, place] of state.was) was.set(id, place);
      stood.clear();
      for (const pair of state.stood) stood.add(pair);
      owners.length = 0;
      ownerIndex.clear();
      for (const key of state.owners) {
        ownerIndex.set(key, owners.length);
        owners.push(key);
      }
      holdersNow = state.holdersNow;
      touchesNow.clear();
      for (const [region, count] of state.touchesNow) touchesNow.set(region, count);
      day = state.day;
    },
  };
};

// A theatre's run as runTheatres is given it: its result (as its run gives it to be laid together: run.js result
// `theatre`), and what it changed (`changed`, by region id, with every name that held each; of them `held`, those
// whose holders changed, not only their tree's rows; by fortified line), from its snapshot as it began
// (theatreSnapshot) to the one it ends with.
//   extra   the caller's own, beside it (a turn's: what it counted)
export const theatrePartOf = (run, { job, before, extra = null }) => {
  const result = run.result({ theatre: true });
  const after = theatreSnapshot(run);
  // (What of the ground changed: who holds it, in the records and on the ground; and its tree's rows besides.)
  const held = changedRegions(run.atlas, before, after, ["bases", "shares", "spots", "levels"]);
  for (const region of result.raw.touched) held.add(run.atlas.regions[region].id);
  const changed = new Set([...held, ...changedRegions(run.atlas, before, after, ["rows"])]);
  const heldBy = {};
  for (const id of changed) {
    const region = run.atlas.indexOf.get(id);
    if (region !== undefined) heldBy[id] = [...new Set([...before.holders[region], ...after.holders[region]].filter(Boolean))];
  }
  const lines = [];
  for (let at = 0; at < after.lines.length; at += 1) if (JSON.stringify(after.lines[at]) !== JSON.stringify(before.lines[at])) lines.push(at);
  return { job, result, after, changed: [...changed].sort(), held: [...held].sort(), heldBy, lines, extra };
};

// One theatre's run fought out, from its input (the whole run's: restricted here) and its job ({ keys | rest, not,
// offset, step }, of planTheatres), over `days`; each day's record to `onDay(record, run)`.
export const runTheatrePart = (input, job, { days = input.days, onDay = null } = {}) => {
  return endedRun(createForcesRun(restrictInput(input, job)), (run) => {
    const before = theatreSnapshot(run);
    const recorder = createTheatreRecorder(run, job);
    const count = Math.max(0, Math.round(Number(days) || 0));
    for (let day = 0; day < count; day += 1) {
      run.step();
      const record = recorder.day();
      if (typeof onDay === "function") onDay(record, run);
    }
    return theatrePartOf(run, { job, before });
  });
};

// The same, in a worker: `pause()` (a Promise) between days, where an abort is heard (it throws) and the worker's
// messages let in.
export const fightTheatrePart = async (input, job, { days = input.days, onDay = null, pause = null } = {}) => {
  return endedRun(createForcesRun(restrictInput(input, job)), async (run) => {
    const before = theatreSnapshot(run);
    const recorder = createTheatreRecorder(run, job);
    const count = Math.max(0, Math.round(Number(days) || 0));
    for (let day = 0; day < count; day += 1) {
      if (typeof pause === "function") await pause();
      run.step();
      const record = recorder.day();
      if (typeof onDay === "function") onDay(record, run);
    }
    return theatrePartOf(run, { job, before });
  });
};

// Theatres fought in this thread, one after another (runTheatres `execute`): each theatre's input from `inputOf(job)`
// (the whole run's input, its parts that keep anything between days made for the theatre alone: its staff).
export const localTheatres = (inputOf) => (job, { onDay = null } = {}) => ({
  done: Promise.resolve().then(() => runTheatrePart(inputOf(job), job, { onDay: (record, run) => onDay?.(record, run) })),
  abort: () => {},
});

// ---- whether theatres reached into each other ------------------------------------------------------------------------

// What reached across theatres is found as a list of { a: [theatre, key], b: [theatre, key], why }: countries of two
// theatres (by their places in the list of theatres), each pair once; "" for a key is that whole theatre (where nothing
// narrower is known).
const couplingList = () => {
  const found = new Map();
  const couple = (one, other, oneTheatre, otherTheatre, why) => {
    if (oneTheatre === otherTheatre || oneTheatre < 0 || otherTheatre < 0) return;
    const a = [oneTheatre, nameKey(one)];
    const b = [otherTheatre, nameKey(other)];
    const [first, second] = a[0] < b[0] ? [a, b] : [b, a];
    const key = `${first[0]}|${first[1]}|${second[0]}|${second[1]}`;
    if (!found.has(key)) found.set(key, { a: first, b: second, why });
  };
  return { couple, list: () => [...found.values()] };
};

// What reached across theatres on day `day` of their runs (1 the first), by the records of each (createTheatreRecorder:
// `days`, its records, `owners` the countries' numbers, `theatre` as planned).
//   a war, kin, an incursion     a country met that is another theatre's
//   the ground                   a region changed today whose holder is another theatre's, or that another theatre
//                                changed or stood in by today; a region stood in today that another theatre changed
//   places                       formations of two theatres closer at the end of the day than formations ever stand
//                                (twice that where either moved), and a place sent to as near another theatre's
//                                formation (that evening or the one before) or place as places are kept apart
//   the sky                      two theatres' formations at war in one region, or in regions beside each other
export const couplingsAt = (day, theatres, { atlas, era = 3 }) => {
  const { measure } = atlas;
  const tests = theatres.map((entry) => memberTest(entry.theatre));
  const theatreOf = (name) => tests.findIndex((test) => test(name));
  const { couple, list: found } = couplingList();
  const recordOf = (entry, at) => entry.days[at - 1] ?? null;
  const ownerName = (entry, index) => entry.owners[index] ?? "";
  // Wars, incursions and kin.
  theatres.forEach((entry, index) => {
    for (const [key, by] of recordOf(entry, day)?.strangers ?? []) couple(by, key, index, theatreOf(key), `war, day ${day}`);
  });
  // The ground, by today.
  const changedBy = new Map();
  const stoodBy = new Map();
  theatres.forEach((entry, index) => {
    for (let at = 1; at <= day; at += 1) {
      const record = recordOf(entry, at);
      if (!record) continue;
      for (const [id] of record.changed) {
        const region = atlas.indexOf.get(id);
        const by = changedBy.get(region) ?? changedBy.set(region, new Set()).get(region);
        by.add(index);
      }
      for (const [region, key] of record.stood) {
        const by = stoodBy.get(region) ?? stoodBy.set(region, new Map()).get(region);
        if (!by.has(index)) by.set(index, key);
      }
    }
  });
  theatres.forEach((entry, index) => {
    const record = recordOf(entry, day);
    if (!record) return;
    for (const [id, names] of record.changed) {
      const region = atlas.indexOf.get(id);
      for (const name of names) if (!tests[index](name)) couple("", name, index, theatreOf(name), `ground of ${id}, day ${day}`);
      for (const other of changedBy.get(region) ?? []) couple("", "", other, index, `ground of ${id} changed by two, day ${day}`);
      for (const [other, key] of stoodBy.get(region) ?? []) couple("", key, index, other, `ground of ${id} stood in, day ${day}`);
    }
    for (const [region, key] of record.stood) for (const other of changedBy.get(region) ?? []) couple(key, "", index, other, `stood in ${atlas.regions[region].id}, day ${day}`);
  });
  // Places.
  const least = separationKm(era);
  const apart = APART_SHARE * SPREAD_KM[Math.max(0, Math.min(SPREAD_KM.length - 1, Math.round(Number(era) || 0)))];
  if (theatres.length > 1) {
    const sheet = sheetOf(measure);
    theatres.forEach((entry, index) => {
      for (const at of [day - 1, day]) {
        const record = recordOf(entry, at);
        if (!record) continue;
        for (let n = 0; n < record.who.length; n += 1) sheet.add({ lng: record.at[n * 2], lat: record.at[n * 2 + 1], theatre: index, owner: ownerName(entry, record.who[n]), moved: record.moved[n] === 1, today: at === day, place: false });
        if (at === day) for (let n = 0; n < record.placeWho.length; n += 1) sheet.add({ lng: record.places[n * 2], lat: record.places[n * 2 + 1], theatre: index, owner: ownerName(entry, record.placeWho[n]), moved: true, today: true, place: true });
      }
    });
    theatres.forEach((entry, index) => {
      const record = recordOf(entry, day);
      if (!record) return;
      const ask = (lng, lat, owner, moved, place) => {
        for (const other of sheet.near(lng, lat, apart)) {
          if (other.theatre === index) continue;
          const reach = place || other.place ? apart : other.today && (moved || other.moved) ? 2 * least : other.today ? least : 0;
          if (!(reach > 0)) continue;
          const km = kmBetween(lng, lat, other.lng, other.lat, measure);
          if (km < reach) couple(owner, other.owner, index, other.theatre, `${place || other.place ? "a place sent to" : "formations"} ${km.toFixed(2)} km apart at ${lng.toFixed(3)}, ${lat.toFixed(3)}, day ${day}`);
        }
      };
      for (let n = 0; n < record.who.length; n += 1) ask(record.at[n * 2], record.at[n * 2 + 1], ownerName(entry, record.who[n]), record.moved[n] === 1, false);
      for (let n = 0; n < record.placeWho.length; n += 1) ask(record.places[n * 2], record.places[n * 2 + 1], ownerName(entry, record.placeWho[n]), true, true);
    });
  }
  // The sky.
  const sky = new Map();
  theatres.forEach((entry, index) => {
    for (const region of recordOf(entry, day)?.fighting ?? []) {
      for (const near of [region, ...atlas.regions[region].links.map((at) => (atlas.links[at].a === region ? atlas.links[at].b : atlas.links[at].a))]) {
        const there = sky.get(near) ?? sky.set(near, new Set()).get(near);
        for (const other of there) couple("", "", other, index, `sky over ${atlas.regions[near].id}, day ${day}`);
        there.add(index);
      }
    }
  });
  return found();
};

// What reached across theatres by what their runs left (theatrePartOf), once all of them are done: a region whose
// ground, holder, shares or lines two theatres changed, one changed whose holder is another theatre's, one changed that
// another theatre's formations stood in on some day (`stood`: each theatre's regions stood in, by its records), and a
// fortified line two changed.
export const couplingsAtEnd = (parts, theatres, { atlas }) => {
  const tests = theatres.map((entry) => memberTest(entry.theatre));
  const theatreOf = (name) => tests.findIndex((test) => test(name));
  const { couple, list: found } = couplingList();
  const changedBy = new Map();
  const heldBy = new Map();
  parts.forEach((part, index) => {
    const held = new Set(part.held ?? part.changed);
    for (const id of part.changed) {
      if (held.has(id)) {
        for (const name of part.heldBy[id] ?? []) if (!tests[index](name)) couple("", name, index, theatreOf(name), `ground of ${id}`);
        (heldBy.get(id) ?? heldBy.set(id, []).get(id)).push(index);
      }
      const by = changedBy.get(id) ?? changedBy.set(id, []).get(id);
      for (const other of by) couple("", "", other, index, `ground of ${id} changed by two`);
      by.push(index);
    }
  });
  theatres.forEach((entry, index) => {
    for (const record of entry.days) {
      for (const [region, key] of record.stood) for (const other of heldBy.get(atlas.regions[region].id) ?? []) if (other !== index) couple(key, "", index, other, `stood in ${atlas.regions[region].id}`);
    }
  });
  const lineBy = new Map();
  parts.forEach((part, index) => {
    for (const line of part.lines) {
      for (const other of lineBy.get(line) ?? []) couple("", "", other, index, `line ${line} changed by two`);
      (lineBy.get(line) ?? lineBy.set(line, []).get(line)).push(index);
    }
  });
  return found();
};

// The theatres again, with those that reached into each other joined: two busy theatres are one (the first's ids), and
// countries of the rest that reached into a busy theatre go over to it, with every country tied to them (its group,
// planTheatres); where the rest reached into one as a whole, all of it does.
export const joinCouplings = (theatres, couplings, { groupOf = new Map() } = {}) => {
  const out = theatres.map((theatre) => ({ ...theatre, keys: theatre.keys ? [...theatre.keys] : null, not: theatre.not ? [...theatre.not] : null }));
  const into = out.map((_, index) => index);
  const home = (index) => {
    let at = index;
    while (into[at] !== at) at = into[at];
    return at;
  };
  const rest = out.findIndex((theatre) => theatre.rest);
  const moving = new Map();
  for (const { a, b } of couplings) {
    const x = home(a[0]);
    const y = home(b[0]);
    if (x === y) continue;
    if (x !== rest && y !== rest) {
      const [keep, gone] = x < y ? [x, y] : [y, x];
      into[gone] = keep;
      continue;
    }
    const [restSide, busySide] = x === rest ? [a, b] : [b, a];
    const target = home(busySide[0]);
    if (!restSide[1]) {
      // (Reached into as a whole: all of the rest joins it.)
      into[rest] = target;
      continue;
    }
    const keys = groupOf.get(restSide[1]) ?? [restSide[1]];
    for (const key of keys) if (!moving.has(key)) moving.set(key, target);
  }
  // (Countries going over to a theatre that is joined to another go to that one.)
  for (const [key, target] of moving) moving.set(key, home(target));
  const joined = [];
  const restGone = home(rest) !== rest;
  out.forEach((theatre, index) => {
    if (theatre.rest || home(index) !== index) return;
    const keys = new Set(theatre.keys);
    out.forEach((other, at) => {
      if (at !== index && home(at) === index && !other.rest) for (const key of other.keys) keys.add(key);
    });
    for (const [key, target] of moving) if (target === index) keys.add(key);
    joined.push({ ...theatre, keys: [...keys].sort(), restJoined: restGone && home(rest) === index ? true : theatre.restJoined === true });
  });
  if (restGone) {
    // (The rest joined a busy theatre whole: that theatre is everybody but the other busy theatres.)
    const target = joined.find((theatre) => theatre.restJoined);
    const others = joined.filter((theatre) => !theatre.restJoined).flatMap((theatre) => theatre.keys);
    const merged = { keys: null, rest: true, not: [...new Set(others)].sort(), offset: target.offset, step: target.step };
    return joined.map((theatre) => (theatre.restJoined ? merged : theatre)).filter((theatre) => !theatre.rest || theatre === merged);
  }
  const busyKeys = joined.flatMap((theatre) => theatre.keys);
  joined.push({ ...out[rest], not: [...new Set(busyKeys)].sort() });
  return joined;
};

// A theatre as it is told apart from another: its countries and its ids.
export const theatreName = (theatre) => JSON.stringify([theatre.rest ? ["rest", ...list(theatre.not)] : list(theatre.keys), theatre.offset, theatre.step]);

// ---- the theatres' runs laid together --------------------------------------------------------------------------------

const byDayStable = (entries, dayOf) => entries.map((entry, at) => [dayOf(entry, at), at, entry]).sort((one, other) => one[0] - other[0] || one[1] - other[1]).map((triple) => triple[2]);
const sameOrder = (lists) => lists.flat();
// Arrays end to end, records key by key, laid together the same way: what a part of the war at sea or in the air
// gives (naval.js seaResult, air.js airResult), whatever its shape.
const layTogether = (values) => {
  const given = values.filter((value) => value !== null && value !== undefined);
  if (given.length === 0) return values.length > 0 ? values[0] ?? null : null;
  if (given.every(Array.isArray)) return given.flat();
  if (given.every((value) => value && typeof value === "object" && !Array.isArray(value))) {
    const out = {};
    for (const key of [...new Set(given.flatMap((value) => Object.keys(value)))]) out[key] = layTogether(given.map((value) => value[key]));
    return out;
  }
  return given[0];
};

// What the theatres' runs did at sea, laid together: the battles in the order they were fought, and no more of them than
// the one run keeps (naval.js SEA_BATTLES_MOST: its first), where each theatre's run kept as many of its own.
export const seasTogether = (values) => {
  const seas = layTogether(values);
  if (!Array.isArray(seas?.battles)) return seas;
  return { ...seas, battles: byDayStable(seas.battles, (battle) => Number(battle.day) || 0).slice(0, SEA_BATTLES_MOST) };
};

// The log laid together with each strike told once (strikeFire.js fireOne: { k: "strike" | "strike refused" }), as the
// one run tells it: every theatre carries out every strike (restrictInput), each on the same day and in the same order,
// so the n-th strike line of a day in one theatre is that of every other. The first theatre's line is kept where it
// stands, with what every theatre's hit counted together.
//   log      the theatres' logs laid together by day, each theatre's lines in its theatres' order (byDayStable)
//   count    how many theatres
const strikeLine = (entry) => entry?.k === "strike" || entry?.k === "strike refused";
export const strikesToldOnce = (log, count) => {
  if (count < 2 || !log.some(strikeLine)) return log;
  // Each day's strike lines, in order, theatre by theatre: the theatres' logs are laid by day with each theatre's
  // lines in the theatres' order, so a day's strike lines come in `count` runs of the same length.
  const byDay = new Map();
  for (const entry of log) if (strikeLine(entry)) (byDay.get(entry.day) ?? byDay.set(entry.day, []).get(entry.day)).push(entry);
  const kept = new Map();
  for (const lines of byDay.values()) {
    const each = lines.length / count;
    if (!Number.isInteger(each)) {
      // (Not as every theatre told them: told as they are, rather than guessed together.)
      for (const line of lines) kept.set(line, line);
      continue;
    }
    for (let at = 0; at < each; at += 1) {
      const first = lines[at];
      if (first.k !== "strike") {
        kept.set(first, first);
        continue;
      }
      let armies = 0;
      let fleets = 0;
      for (let theatre = 0; theatre < count; theatre += 1) {
        armies += Number(lines[theatre * each + at].armies) || 0;
        fleets += Number(lines[theatre * each + at].fleets) || 0;
      }
      kept.set(first, { ...first, armies, fleets });
    }
  }
  const out = [];
  for (const entry of log) {
    if (!strikeLine(entry)) out.push(entry);
    else if (kept.has(entry)) out.push(kept.get(entry));
  }
  return out;
};

// The theatres' runs laid together into the result of the one run (run.js result), as written.
//   parts     each theatre's part (theatrePartOf), in the theatres' order
//   input     the whole run's input
export const mergeTheatres = (parts, { input }) => {
  const { atlas } = input;
  const stored = normalizeForces(input.forces);
  // Which part each region and fortified line is taken from: the one that changed it (else the first, as all left it).
  const fromPart = new Map();
  parts.forEach((part, index) => {
    for (const id of part.changed) if (!fromPart.has(id)) fromPart.set(id, index);
  });
  const sourceOf = (id) => parts[fromPart.get(id) ?? 0];
  const lineFrom = new Map();
  parts.forEach((part, index) => {
    for (const line of part.lines) if (!lineFrom.has(line)) lineFrom.set(line, index);
  });
  // The ground, region by region in the map's order.
  const ids = new Set();
  for (const part of parts) for (const field of ["rows", "bases", "shares", "spots", "levels"]) for (const id of Object.keys(part.after[field])) ids.add(id);
  const ordered = [...ids].filter((id) => atlas.indexOf.has(id)).sort((one, other) => atlas.indexOf.get(one) - atlas.indexOf.get(other));
  const tree = { v: 1, names: [], regions: {} };
  const table = new Map();
  const bases = {};
  const shares = {};
  const spots = {};
  const levels = {};
  for (const id of ordered) {
    const source = sourceOf(id).after;
    if (source.rows[id] !== undefined) {
      const [own, side] = JSON.parse(source.rows[id]);
      const ownRow = writeCells(own, table, tree.names);
      const sideRow = writeCells(side, table, tree.names);
      if (ownRow || sideRow) tree.regions[id] = { ...(ownRow ?? {}), ...(sideRow ? { s: sideRow } : {}) };
    }
    if (source.bases[id] !== undefined) bases[id] = source.bases[id];
    if (source.shares[id] !== undefined) shares[id] = source.shares[id];
    if (source.spots[id] !== undefined) spots[id] = source.spots[id];
    if (source.levels[id] !== undefined) levels[id] = source.levels[id];
  }
  const holderAt = (region) => {
    const [land, , group] = sourceOf(atlas.regions[region].id).after.holders[region];
    return group || land || "";
  };
  // The ground's days, each region's from the part that changed it, written once (ground.js writeGroundDays).
  const start = new Map();
  const each = [];
  parts.forEach((part) => {
    const raw = part.result.raw.days;
    if (!raw) return;
    for (const [region, entry] of raw.start) if (!start.has(region)) start.set(region, entry);
    raw.each.forEach((day, at) => {
      const into = each[at] ?? (each[at] = new Map());
      for (const [region, entry] of day) if (!into.has(region)) into.set(region, entry);
    });
  });
  const days = parts.some((part) => part.result.raw.days) ? writeGroundDays({ start, each }, { atlas, holderOf: holderAt }) : null;
  // The formations, orders and fleets: those the world had first, in its order, then each theatre's new ones.
  const field = (name) => parts.map((part) => list(part.result.fields[name]));
  // (New orders by the day each was given: of those closed, the latest are kept, state.js.)
  const dayOfDate = new Map();
  if (typeof input.dateOf === "function") for (let day = parts[0].result.days; day >= 0; day -= 1) dayOfDate.set(input.dateOf(day), day);
  const inStoredOrder = (name, storedList, dayOf = null) => {
    const byId = new Map();
    for (const entries of field(name)) for (const entry of entries) byId.set(entry.id, entry);
    const known = new Set(storedList.map((entry) => entry.id));
    const out = [];
    for (const entry of storedList) if (byId.has(entry.id)) out.push(byId.get(entry.id));
    const made = [];
    for (const entries of field(name)) for (const entry of entries) if (!known.has(entry.id)) made.push(entry);
    return [...out, ...(dayOf ? byDayStable(made, dayOf) : made)];
  };
  const formations = inStoredOrder("formations", stored.formations);
  const orders = inStoredOrder("orders", stored.orders, (order) => dayOfDate.get(order.issued) ?? 0);
  const fleets = inStoredOrder("fleets", stored.fleets);
  const wings = inStoredOrder("wings", stored.wings);
  const fields = parts.map((part) => part.result.fields);
  const lines = writeLines(input.fortifications, []).map((line, at) => (lineFrom.has(at) ? parts[lineFrom.get(at)].after.lines[at] : parts[0].after.lines[at] ?? line));
  // (Each pocket's fills told by its place in the pockets laid together.)
  const filled = [];
  const fillsMade = [];
  parts.forEach((part) => {
    const shift = filled.length;
    filled.push(...list(part.result.fields.filled));
    for (const made of list(part.result.fillsMade)) fillsMade.push({ ...made, pocket: made.pocket + shift });
  });
  const ways = new Map();
  for (const part of parts) for (const [id, way] of part.result.raw.ways ?? []) ways.set(id, way);
  const daysRun = parts[0].result.days;
  const tracked = new Set([...formations.map((formation) => formation.id), ...fleets.map((fleet) => fleet.id)]);
  const sent = [...new Set(fields.flatMap((entry) => list(entry.sent)))].sort();
  const merged = {
    v: fields[0].v,
    next: Math.max(...fields.map((entry) => Number(entry.next) || 0)),
    formations,
    armies: stored.armies,
    orders,
    lines: levels,
    clock: fields[0].clock,
    tree,
    ...(days ? { days } : {}),
    bases,
    shares,
    spots,
    callups: sameOrder(field("callups")),
    sent: sent.length > 0 ? sent : stored.sent,
    postures: sameOrder(field("postures")),
    holdOff: sameOrder(field("holdOff")),
    parts: sameOrder(field("parts")),
    staffs: sameOrder(field("staffs")),
    mustered: stored.mustered,
    guessed: stored.guessed,
    perPoint: stored.perPoint,
    seated: fields[0].seated,
    filled,
    tracks: writeTracks(input.recordTracks === true ? createTrackRecorder(ways) : null, { days: daysRun, from: input.date, ids: tracked }),
    fleets,
    navies: stored.navies,
    yards: sameOrder(field("yards")),
    seas: seasTogether(fields.map((entry) => entry.seas)),
    wings,
    airs: stored.airs,
    hangars: sameOrder(field("hangars")),
    drops: sameOrder(field("drops")),
    // (Every theatre is given every strike whole and hits its own countries' with it (restrictInput); each leaves the
    // same ones waiting, the same days on, and they are kept once.)
    strikes: field("strikes")[0] ?? [],
    mines: sameOrder(field("mines")),
    paths: sameOrder(field("paths")),
    sightings: Object.assign({}, ...fields.map((entry) => entry.sightings ?? {})),
  };
  const results = parts.map((part) => part.result);
  const byDay = (name) => byDayStable(results.flatMap((result) => list(result[name])), (entry) => Number(entry.day) || 0);
  // (Battles and incursions by the day each began: run.js result `raw`.)
  const battles = byDayStable(results.flatMap((result) => result.battles.map((battle, at) => [battle, result.raw.battles[at]])), (entry) => entry[1]).map((entry) => entry[0]);
  const incursions = byDayStable(results.flatMap((result) => result.incursions.map((entry, at) => [entry, result.raw.incursions[at]])), (entry) => entry[1]).map((entry) => entry[0]);
  return {
    days: daysRun,
    forces: normalizeForces(merged),
    flips: byDay("flips"),
    captures: byDay("captures"),
    storyOrders: byDay("storyOrders"),
    founded: results.flatMap((result) => list(result.founded)),
    log: strikesToldOnce(byDay("log"), results.length),
    incidents: byDay("incidents"),
    incursions,
    battles,
    losses: results.flatMap((result) => list(result.losses)),
    attrition: results.flatMap((result) => list(result.attrition)),
    drawn: results.flatMap((result) => list(result.drawn)),
    ...(results.some(result => result.production) && { production: results.flatMap(result => list(result.production)) }),
    fortifications: lines,
    fillsMade,
    seas: seasTogether(results.map((result) => result.seas)),
    // (How many missions were flown and wings lost: the theatres' together.)
    air: results.some((result) => result.air) ? { flown: results.reduce((sum, result) => sum + (result.air?.flown ?? 0), 0), lost: results.reduce((sum, result) => sum + (result.air?.lost ?? 0), 0) } : null,
    fortify: results.flatMap((result) => list(result.fortify)),
    asks: results.flatMap((result) => list(result.asks)),
  };
};

// ---- all of it ------------------------------------------------------------------------------------------------------

// A run's input fought in theatres: planned, each theatre's run fought (`execute(job, { onDay })` => { done: a Promise
// of its part, abort() }: on whatever core, each day's record of it to onDay as it is done: localTheatres, or the
// caller's own), those that reached into each other joined, and the parts laid together. null where the run is one
// theatre (planTheatres): the caller fights it as one run.
//
// Whether theatres reached into each other is asked a day at a time, of every theatre's record of that day, in the
// order of the days: the first day anything did, those theatres are joined, the joined theatre is fought from its first
// day, and the days are asked again from the first. So what is joined, and when, is what fighting every theatre a day
// at a time together would join, whichever core fights which theatre and however far each has got: a theatre a core has
// fought past the day it is joined on is let go (abort), and its days past it were never asked of. As the last day is
// done, what the runs left is asked (couplingsAtEnd), the same way.
//   links, busy, least, fewest   as planTheatres
//   merge                (parts, theatres) => the result laid together (mergeTheatres, where none is given)
//   onJoin               (couplings, theatres) => void, as theatres are joined, with what reached across them (couplingsAt,
//                        each theatre by its name) and the theatres as they now are: for what is told of it
//   joins                how many times theatres are joined at most: past it, the run is fought whole
//   pause                () => a Promise, between days asked: where an abort is heard (it throws: every theatre's run is
//                        let go)
//   begin                the theatres an earlier run of the same period ended with (`theatres` of its return: the
//                        forecast's, for the applied run of the same turn), begun with as they are, their countries and
//                        their ids: a theatre is told apart by both (theatreName), and planned afresh, the theatres and
//                        their ids would be others than the forecast's wherever it had joined any. Only what the plan
//                        now ties together besides (the story's links) joins them, as a run's own joins do; a war the
//                        story begins among the rest's countries is fought in the rest
// Returns { result, theatres, parts, joined }; `whole` (and no result) where they came to be one, or were joined too
// often: the caller fights the one run.
export const THEATRE_JOINS_MOST = 12;
export const runTheatres = async ({ input, execute, links = [], busy = [], least = THEATRE_LEAST, fewest = 2, merge = null, onJoin = null, joins = THEATRE_JOINS_MOST, pause = null, begin = null } = {}) => {
  const given = Array.isArray(begin) && begin.length >= 2 ? begin : null;
  // (Begun with theatres, the plan is asked only what it ties together: one busy theatre and the rest is theatres still,
  // as a run's joins may leave them.)
  const plan = planTheatres(input, given ? { links: [...links, ...given.filter((theatre) => !theatre.rest).map((theatre) => theatre.keys)], busy, least, fewest: 1 } : { links, busy, least, fewest });
  if (!plan) return null;
  let theatres = plan.theatres;
  let joined = 0;
  if (given) {
    // (What the plan puts in one theatre that the earlier run had in two: those two reach into each other.)
    const tests = given.map(memberTest);
    const found = [];
    for (const theatre of plan.theatres) {
      if (theatre.rest) continue;
      let first = null;
      for (const key of theatre.keys) {
        const at = tests.findIndex((test) => test(key));
        if (at < 0) continue;
        if (!first) first = [at, key];
        else if (at !== first[0]) found.push({ a: first[0] < at ? first : [at, key], b: first[0] < at ? [at, key] : first, why: "tied together by the period" });
      }
    }
    theatres = given;
    if (found.length > 0) {
      joined += 1;
      const next = joinCouplings(given, found, plan);
      if (typeof onJoin === "function") onJoin(found.map((entry) => ({ ...entry, a: [given[entry.a[0]], entry.a[1]], b: [given[entry.b[0]], entry.b[1]] })), next);
      if (next.length < 2) return { result: null, theatres: next, parts: [], joined, whole: true };
      theatres = next;
    }
  }
  const count = Math.max(0, Math.round(Number(input.days) || 0));
  const entries = new Map();
  const start = (theatre) => {
    const name = theatreName(theatre);
    if (entries.has(name)) return entries.get(name);
    const entry = { theatre, name, days: [], owners: [], part: null, error: null, waiting: [], abort: () => {} };
    entries.set(name, entry);
    const wake = () => {
      for (const resolve of entry.waiting.splice(0)) resolve();
    };
    const handle = execute({ keys: theatre.keys, rest: theatre.rest, not: theatre.not, offset: theatre.offset, step: theatre.step }, {
      onDay: (record) => {
        entry.owners.push(...record.owners);
        entry.days.push(record);
        wake();
      },
    });
    entry.abort = () => {
      try {
        handle?.abort?.();
      } catch {
        // (gone already)
      }
    };
    entry.done = Promise.resolve(handle?.done).then((part) => {
      entry.part = part;
      wake();
      return part;
    }, (error) => {
      entry.error = error ?? new Error("A theatre's run failed.");
      wake();
      return null;
    });
    return entry;
  };
  const reach = async (entry, day) => {
    while (entry.days.length < day && !entry.part && !entry.error) await new Promise((resolve) => entry.waiting.push(resolve));
    if (entry.error) throw entry.error;
    if (entry.days.length < day) throw new Error("A theatre's run ended before its days were done.");
  };
  const letGo = (keep = new Set()) => {
    for (const entry of [...entries.values()]) {
      if (keep.has(entry.name)) continue;
      entry.abort();
      entries.delete(entry.name);
    }
  };
  let current = theatres.map(start);
  let day = 1;
  try {
    for (;;) {
      if (typeof pause === "function") await pause();
      let found;
      if (day <= count) {
        await Promise.all(current.map((entry) => reach(entry, day)));
        found = couplingsAt(day, current, input);
        if (found.length === 0) {
          day += 1;
          continue;
        }
      } else {
        await Promise.all(current.map((entry) => entry.done));
        for (const entry of current) if (entry.error) throw entry.error;
        found = couplingsAtEnd(current.map((entry) => entry.part), current, input);
        if (found.length === 0) break;
      }
      joined += 1;
      const next = joinCouplings(theatres, found, plan);
      if (typeof onJoin === "function") onJoin(found.map((entry) => ({ ...entry, a: [theatres[entry.a[0]], entry.a[1]], b: [theatres[entry.b[0]], entry.b[1]] })), next);
      if (next.length < 2 || joined > joins) {
        letGo();
        return { result: null, theatres: next, parts: [], joined, whole: true };
      }
      letGo(new Set(next.map(theatreName)));
      theatres = next;
      current = theatres.map(start);
      day = 1;
    }
  } catch (error) {
    letGo();
    throw error;
  }
  const parts = current.map((entry) => entry.part);
  // Two theatres can each see the last free place in a global roster.
  // Resolve that rare collision as one run before charging either side.
  if (input.industry?.length) {
    const limits = { wings: WINGS_MOST, fleets: FLEETS_MOST, formations: FORMATIONS_MOST, hangars: HANGARS_MOST, yards: YARDS_MOST };
    for (const [field, most] of Object.entries(limits)) {
      if (parts.reduce((n, part) => n + list(part.result?.fields?.[field]).length, 0) <= most) continue;
      letGo();
      return { result: null, theatres, parts: [], joined, whole: true };
    }
  }
  const result = typeof merge === "function" ? merge(parts, theatres) : mergeTheatres(parts, { input });
  return { result, theatres, parts, joined, records: current.map((entry) => ({ owners: entry.owners, days: entry.days })) };
};
