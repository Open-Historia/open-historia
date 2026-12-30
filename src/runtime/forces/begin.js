/*! Open Historia — forces: a world's armies as a game on the new engine first finds them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A world comes to the forces engine in one of two ways, and leaves here with
// its forces made:
//
//   a new game    every country (and every group that holds an area) is given
//                 the army it keeps in peace, standing in its own towns
//                 (muster.js). Nothing is put on a border
//   an old save   one played on the old engine has its wars' troops inside
//                 battlefield records, each a list packed against that
//                 battlefield's own sheet of cells. They are read out once,
//                 each troop placed where it stood on the world map, and
//                 become formations of the countries that had them. The land
//                 units of the world's own list (a named field army) come with
//                 them. Whoever had no troops on a battlefield is given its
//                 peacetime army like anyone in a new game
//   its fleets    "get rid of the old units system that existed in parallel
//                 to warfronts" (the owner, 2026-11-29): the fleets of the
//                 world's own old list of units become fleets of the forces,
//                 once, where they lay (fleets.js); and every country with a
//                 coast that has never had one is given the navy it keeps in
//                 peace, in its harbours nearest its capital
//   its scenario  the forces its author placed (world.startingForces: runtime/
//                 startingForces.js) are made formations, armies, fleets and
//                 wings once, when its forces are first found (forcesFromStarting
//                 below): each where and as it was placed. A country that placed
//                 any of an arm is given nothing of it at home
//
// The battlefields themselves, their cells, sides and private supply, are read
// for nothing else and are not kept by the new engine.
//
// Pure, and runs in bare node.

import { TROOP_KINDS } from "../fronts/constants.js";
import { decodeTroops } from "../fronts/codec.js";
import { projectorOf } from "../fronts/frame.js";
import { BASE_WORKS_MOST, FIELD_WORKS_MOST, FLEETS_PER_POINT, FULL_STRENGTH, LAND_KINDS, MEN_PER_FORMATION, NAVY_MOST, SPREAD_KM, STOCK_DAYS } from "./constants.js";
import { armsReader, navyOf } from "./arms.js";
import { raiseStandingAir, wingsFromUnits } from "./airForces.js";
import { airfieldsOf } from "../warSettings.js";
import { offshoreOf, opensOnSea } from "./naval.js";
import { atOpenSea, coastsOf, harbourNearest, harboursOf, seesOpenSea } from "./sealanes.js";
import { homeLng, kmBetween } from "./globe.js";
import { FORMATIONS_PER_POINT, armyAtHome, armySizeOf, basesFor, standingSizeOf, stationsOf } from "./muster.js";
import { nameKey, relationsOf } from "./parties.js";
import { seatForces } from "./separation.js";
import { mixTypesOf, troopTypesOf } from "./troopTypes.js";
import { modeOf, normalizeForces, withArmy, withFleets, withFormations } from "./state.js";
import { normalizeStartingForces } from "../startingForces.js";

// A troop of an old battlefield that stood in the sea of the map as the atlas
// reads it (its sheet was coarser than the coast) comes ashore at the nearest
// region within this far, or is left out.
const ASHORE_KM = 60;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const onLand = (atlas, lng, lat) => {
  if (atlas.regionAt(lng, lat) >= 0) return [lng, lat];
  let best = null;
  let least = Infinity;
  for (const region of atlas.regionsNear(lng, lat, ASHORE_KM)) {
    const place = atlas.regions[region].at;
    const km = kmBetween(lng, lat, place[0], place[1], atlas.measure);
    if (km < least) {
      least = km;
      best = place;
    }
  }
  return best;
};

// The forces with the troops of the old engine's battlefields, and the world's
// own land units, added as formations: [forces, { taken, left }] (`left` those
// that stood where the map has no land near).
//   battlefields   world.battlefields (runtime/fronts/record.js)
//   units          the land units of the world's old list (gameState.js formerUnits): they come too
export const forcesFromBattlefields = (forces, { atlas, battlefields = [], units = [], era = 2 } = {}) => {
  const seeds = [];
  let left = 0;
  const add = (seed, lng, lat) => {
    const place = onLand(atlas, atlas.measure.flat ? lng : homeLng(lng), lat);
    if (!place) {
      left += 1;
      return;
    }
    seeds.push({ ...seed, lng: place[0], lat: place[1], stock: STOCK_DAYS[era] });
  };
  for (const record of list(battlefields)) {
    if (!record?.frame || !Array.isArray(record.troops) || clean(record.status) === "closed") continue;
    let place = null;
    try {
      place = projectorOf(record.frame);
    } catch {
      continue;
    }
    record.troops.forEach((text, side) => {
      const members = list(record.sides?.[side]).map(clean);
      for (const troop of decodeTroops(text)) {
        const owner = members[troop.owner] ?? members[0];
        // (A named troop is a formation of the world's own list standing on the battlefield: it comes with the units, below.
        // One that stood on a front comes over holding it: defending, not at ease.)
        if (!owner || troop.named || !(troop.strength > 0)) continue;
        const [lng, lat] = place.toLngLat(troop.x, troop.y);
        add({ owner, kind: TROOP_KINDS[troop.kind] ?? "infantry", strength: troop.strength, works: Math.min(FIELD_WORKS_MOST, troop.dig * FIELD_WORKS_MOST), mode: "defend" }, lng, lat);
      }
    });
  }
  for (const unit of list(units)) {
    const owner = clean(unit?.ownerCode ?? unit?.owner);
    if (!owner || !LAND_KINDS.includes(unit?.type) || !(Number(unit.strength) > 0)) continue;
    add({ owner, kind: unit.type, unitType: clean(unit.unitType), name: clean(unit.name), strength: Number(unit.strength) }, Number(unit.lng), Number(unit.lat));
  }
  const [next, added] = withFormations(normalizeForces(forces), seeds);
  return [next, { taken: added.length, left }];
};

// The forces with the land formations a scenario's author placed (world.startingForces: runtime/startingForces.js),
// each where it was placed (ashore at the nearest region where that is off the map's land, as an old save's troops
// come: onLand), of its kind and type, with its name and strength, in the mode it was given (at ease, holding a base
// or defending) and dug in as deep as it was; and its author's armies, each of the formations he put in it, under its
// general. [forces, { taken, left }] (`left` those placed where the map has no land near).
//   starting   the starting forces, read (runtime/startingForces.js normalizeStartingForces)
export const forcesFromStarting = (forces, { atlas, starting = null, era = 2 } = {}) => {
  let next = normalizeForces(forces);
  const made = new Map();
  let left = 0;
  // (One at a time, so that each is known by the one it was placed as: the ids come as they would all at once.)
  for (const placed of list(starting?.formations)) {
    const place = onLand(atlas, atlas.measure.flat ? placed.lng : homeLng(placed.lng), placed.lat);
    if (!place) {
      left += 1;
      continue;
    }
    const works = Math.max(0, Math.min(BASE_WORKS_MOST, Number(placed.works) || 0));
    const [more, added] = withFormations(next, [{ owner: placed.owner, kind: placed.kind, unitType: placed.unitType, name: placed.name, strength: placed.strength, lng: place[0], lat: place[1], stock: STOCK_DAYS[era],
      ...(works > 0 ? { works } : {}), ...(placed.mode && placed.mode !== "ease" ? { mode: placed.mode } : {}) }]);
    next = more;
    if (added[0]) made.set(placed.id, added[0].id);
  }
  for (const army of list(starting?.armies)) {
    const units = list(starting.formations).filter((placed) => placed.army === army.id && made.has(placed.id)).map((placed) => made.get(placed.id));
    if (units.length > 0) [next] = withArmy(next, { owner: army.owner, name: army.name, general: army.general, units });
  }
  return [next, { taken: made.size, left }];
};

// Who placed anything of each arm, by name key (parties.js nameKey): { land, sea, air }, Sets. The scenario's starting
// forces, and an old list's (the land units and ships kept apart, world.formerUnits; the air units of the world's own).
// Such a country begins with only what it placed of that arm: nothing raised at home (the arms' standing forces below,
// airForces.js), and none on a front (scenarioFronts.js `asPlaced`).
export const placedArmsOf = (world) => {
  const placed = { land: new Set(), sea: new Set(), air: new Set() };
  const add = (arm, owner) => {
    const key = nameKey(owner);
    if (key) placed[arm].add(key);
  };
  const starting = world?.startingForces;
  for (const row of list(starting?.formations)) if (Number(row?.strength ?? 100) > 0) add("land", row?.owner);
  for (const row of list(starting?.fleets)) if (Number(row?.strength ?? 100) > 0) add("sea", row?.owner);
  for (const row of list(starting?.wings)) if (Number(row?.strength ?? 100) > 0) add("air", row?.owner);
  for (const unit of list(world?.formerUnits)) {
    if (LAND_KINDS.includes(unit?.type) && Number(unit?.strength) > 0) add("land", unit?.ownerCode ?? unit?.owner);
    else if (unit?.type === "naval") add("sea", unit?.ownerCode ?? unit?.owner);
  }
  for (const unit of list(world?.units)) if (unit?.type === "air") add("air", unit?.ownerCode ?? unit?.owner);
  return placed;
};

// Whether a country placed its army, as scenarioFronts.js `asPlaced` asks it.
export const placedLandOf = (world) => {
  const land = placedArmsOf(world).land;
  return (name) => land.has(nameKey(name));
};

// Starting fleets and wings as the units of an old list read them (fleetsFromUnits, airForces.js wingsFromUnits): the
// one door every placed ship and aircraft comes by.
const startingShips = (starting) => list(starting?.fleets).map((fleet) => ({ id: fleet.id, type: "naval", ownerCode: fleet.owner, unitType: fleet.unitType, name: fleet.name, strength: fleet.strength, lng: fleet.lng, lat: fleet.lat,
  ...(fleet.patrol ? { posture: "patrol" } : {}), ...(fleet.at === "port" ? { inPort: true } : {}) }));
const startingWings = (starting) => list(starting?.wings).map((wing) => ({ id: wing.id, type: "air", ownerCode: wing.owner, unitType: wing.unitType, name: wing.name, strength: wing.strength, lng: wing.lng, lat: wing.lat,
  ...(wing.carrier ? { deck: wing.carrier } : {}), ...(wing.grounded ? { mission: "grounded" } : {}) }));

// The forces with a peacetime army, at home, for every holder of ground that has never had one. Who has been
// given one is kept (state.js `mustered`): a country whose army has been destroyed, or stood down, is not given
// another for nothing the next time this is asked. One that has formations already (carried over from an old
// save, raised by a call-up) has its army, and is given none. Its army is as large as its weight says, and no
// larger than its people can give (`menOf`), but never nothing; save for a country that keeps no army at all (its
// people give none: land 0, Game/AI/forcesTurn.js menOfPeople), which is given none and has only what was placed.
//
// Armies raised when a point of weight stood for fewer formations (state.js `perPoint`: a save from before they
// were made four times as large) are made up once to what they would be now: each country that still holds ground
// and has an army calls up the difference, as far as its people can give it, through the door every call-up comes
// by (run.js callUp: it comes in over the weeks of its mustering curve, forming up in its towns). One whose army
// is gone is given nothing, as above.
//
// A country whose people nobody knows yet weighs the middle of the others' (runtime/countryWeight.js middleWeight),
// and a world whose scenario gives nobody's people gave every country the same army: the built-in Modern Day did,
// a game's armies being raised on its first skip, before any country's figures had come. Such an army is kept as
// raised on a guess (state.js `guessed`), and put right once its country's figures come (putRight).
//   holderOf   (region index) => who holds it (the group in whose area it lies, else its country)
//   weightOf   (name) => its weight in a land war (runtime/countryWeight.js)
//   weighed    (name) => whether that weight is its own, its people known (Game/AI/frontTurn.js); none: all are
//   mixOf      (name) => its own shares of armour and artillery, or null
//   menOf      (name) => all the men its people can give under arms (Infinity, or no reader, where nobody counts)
//   unitTypes  the scenario's own unit types (world.unitTypes): each army is partly of those its country may field that
//              the scenario gives a share of its fielders' armies (muster.js makeupOf)
//   players    the countries people play: their armies are never brought down here
//   wars       the world's wars: a country at war in them keeps its whole army
export const raiseStandingArmies = (forces, { atlas, cities = [], holderOf, weightOf, weighed = null, mixOf = null, menOf = null, era = 2, unitTypes = [], players = [], wars = [] } = {}) => {
  const all = normalizeForces(forces);
  const played = new Set(list(players).map(nameKey));
  const fighting = relationsOf({ wars: list(wars) });
  const atWar = (owner) => fighting.atWar(owner);
  const types = troopTypesOf(unitTypes);
  const weight = (owner) => (typeof weightOf === "function" ? weightOf(owner) : 1);
  const ownWeight = (owner) => typeof weighed !== "function" || weighed(owner) === true;
  const men = MEN_PER_FORMATION[era];
  const underArms = new Map();
  for (const formation of all.formations) underArms.set(nameKey(formation.owner), (underArms.get(nameKey(formation.owner)) ?? 0) + (formation.strength / FULL_STRENGTH) * men);
  // The formations its people can still give: all they can, less the men under arms.
  const peopleGive = (owner) => {
    const most = typeof menOf === "function" ? Number(menOf(owner)) : Infinity;
    return Number.isFinite(most) ? Math.max(0, Math.floor((most - (underArms.get(nameKey(owner)) ?? 0)) / men)) : Infinity;
  };
  // (A country that keeps no army, land 0, is one its people give none at all: Game/AI/forcesTurn.js menOfPeople.)
  const keepsNone = (owner) => typeof menOf === "function" && !(Number(menOf(owner)) > 0);
  const holders = new Map();
  for (const region of atlas.regions) {
    const holder = clean(holderOf(region.index));
    if (holder && !holders.has(nameKey(holder))) holders.set(nameKey(holder), holder);
  }
  const known = new Set(all.mustered.map((name) => nameKey(name)));
  const armed = new Set(all.formations.map((formation) => nameKey(formation.owner)));
  const seeds = [];
  const mustered = [...all.mustered];
  const guessed = [...all.guessed];
  for (const key of [...holders.keys()].sort()) {
    if (known.has(key)) continue;
    const owner = holders.get(key);
    // (One that keeps no army, its people giving none at all, is given none, and is not counted as given one: should
    // the story give it an army's figures later, its peacetime army is raised then. menOf.)
    if (keepsNone(owner)) continue;
    known.add(key);
    mustered.push(owner);
    if (armed.has(key)) continue;
    const stations = stationsOf(atlas, owner, { cities, holderOf });
    const count = Math.max(1, Math.min(standingSizeOf(weight(owner)), peopleGive(owner)));
    const army = armyAtHome(atlas, owner, count, { stations, era, mix: typeof mixOf === "function" ? mixOf(owner) : null, types: mixTypesOf(types, owner), holderOf });
    // Even the smallest garrison gets a counter. It represents the actual
    // contingent, never a free full-strength division beyond the census.
    const strength = count === 1 && typeof menOf === "function"
      ? Math.min(FULL_STRENGTH, Math.floor(menOf(owner) * FULL_STRENGTH * 100 / men) / 100)
      : FULL_STRENGTH;
    for (const seed of army) seeds.push({ ...seed, strength, stock: STOCK_DAYS[era] });
    if (army.length > 0 && !ownWeight(owner)) guessed.push(owner);
  }
  // Those raised on a guess whose figures have come since: put right now, at the size they would be given now.
  const righted = new Set(all.guessed.filter((owner) => holders.has(nameKey(owner)) && ownWeight(owner)).map(nameKey));
  const scaled = all.perPoint < FORMATIONS_PER_POINT ? madeUp(all, { holders, weight, peopleGive, except: righted }) : all.callups;
  let next = withFormations(all, seeds)[0];
  let callups = scaled;
  const home = { atlas, cities, holderOf, era, atWar };
  if (righted.size > 0) [next, callups] = putRight(next, callups, { owners: righted, weight, menOf, men, home });
  // Armies raised when a point stood for more formations than it does now (the day it stood for 96, sixteen times the
  // first: "Back to 4x", the owner, 2026-11-26) are brought down once to what they would be given now: their call-ups
  // still to come cut first, then those idle at home, never one in the field. A country at war is brought down to
  // its whole army, not its army in peace; a country somebody plays is left as it is (its formations are his).
  if (all.perPoint > FORMATIONS_PER_POINT) {
    const larger = new Set(next.formations.map((formation) => nameKey(formation.owner)).filter((key) => holders.has(key) && !righted.has(key) && !played.has(key)));
    if (larger.size > 0) [next, callups] = putRight(next, callups, { owners: larger, weight, menOf, men, trimOnly: true, home });
  }
  const left = guessed.filter((owner) => !righted.has(nameKey(owner)));
  if (seeds.length === 0 && mustered.length === all.mustered.length && left.length === all.guessed.length && callups === all.callups && all.perPoint === FORMATIONS_PER_POINT) return all;
  return normalizeForces({ ...next, mustered, guessed: left, callups, perPoint: FORMATIONS_PER_POINT });
};

// Armies raised on a guess put right, now that their countries' figures have come: [forces, callups]. Each is
// made what it would be given now (its peacetime army by its weight, no larger than its people can give, never
// nothing), against the formations it has and those it is calling up:
//   too few    it calls up the difference, through the door every call-up comes by (as madeUp below)
//   too many   what it is still calling up is called off first, then formations standing at home stand down,
//              the newest first, as the war room's own stand-down stands them down (ops.js `standdown`: under
//              no order, they are simply no more): those it has sent somewhere, and those holding a line,
//              attacking or conquering, are never stood down here, so a country at war keeps every formation
//              in the field
// A country at war that has lost formations since has them made up too, once: its army was never the one it should
// have had, and nothing tells the ones it lost from the ones it was given too few.
//   owners   the name keys of those to put right
//   trimOnly   only bring down those with more than they would be given now; give none more
//   home     { atlas, cities, holderOf, era, atWar }: where its bases are, and whether it is at war. A formation is at
//            home where it stands among its bases, as a call-up forms them up (muster.js): within as far of a base's
//            town as the spiral its share of the army stands on reaches. Under no order and stationed or at ease is not
//            enough: one the player marched to a border and left there, or that a staff's order brought to the front and
//            that order then ended, is in the field all the same. A country at war is made its whole army, not the one
//            it keeps in peace.
const putRight = (forces, callupsIn, { owners, weight, menOf, men, trimOnly = false, home = null }) => {
  const callups = callupsIn.map((callup) => ({ ...callup }));
  const byOwner = new Map([...owners].map((key) => [key, []]));
  for (const formation of forces.formations) byOwner.get(nameKey(formation.owner))?.push(formation);
  const gone = new Set();
  for (const key of [...owners].sort()) {
    const mine = byOwner.get(key);
    const owner = mine[0]?.owner ?? forces.guessed.find((name) => nameKey(name) === key) ?? key;
    const most = typeof menOf === "function" ? Number(menOf(owner)) : Infinity;
    // (One that keeps no army has what it has, as its author placed it: nothing called up, nothing stood down.)
    if (!(most > 0)) continue;
    const size = home?.atWar?.(owner) ? armySizeOf(weight(owner)) : standingSizeOf(weight(owner));
    const want = Math.max(1, Math.min(size, Number.isFinite(most) ? Math.floor(most / men) : Infinity));
    // (Its call-up of no type named: one of a troop type the story or the player asked for is theirs.)
    const known = callups.find((callup) => nameKey(callup.owner) === key && !callup.unitType);
    const coming = known ? Math.max(0, known.want - known.raised) : 0;
    const have = mine.length + coming;
    if (want > have) {
      if (trimOnly) continue;
      if (known) known.want += want - have;
      else callups.push({ owner, since: "", want: want - have, raised: 0 });
      continue;
    }
    let over = have - want;
    if (known && coming > 0) {
      const cut = Math.min(over, coming);
      known.want -= cut;
      over -= cut;
    }
    const atHome = homeOf(owner, mine, home);
    const idle = mine
      .filter((formation) => !formation.order && (modeOf(formation) === "station" || modeOf(formation) === "ease") && atHome(formation))
      .sort((one, other) => idNumber(other.id) - idNumber(one.id))
      .slice(0, Math.min(over, mine.length - 1));
    for (const formation of idle) gone.add(formation.id);
  }
  const next = gone.size > 0 ? normalizeForces({ ...forces, formations: forces.formations.filter((formation) => !gone.has(formation.id)) }) : forces;
  return [next, callups.filter((callup) => callup.want > callup.raised)];
};
const idNumber = (id) => Number(/(\d+)$/.exec(String(id))?.[1]) || 0;
// Whether a formation of a country stands at home, among its bases (putRight `home`). Where the map is not given, as
// it always was: anywhere.
const homeOf = (owner, mine, home) => {
  if (!home?.atlas || typeof home.holderOf !== "function") return () => true;
  const bases = basesFor(stationsOf(home.atlas, owner, { cities: home.cities, holderOf: home.holderOf }), mine.length);
  if (bases.length === 0) return () => false;
  const era = Math.max(0, Math.min(3, Math.round(Number(home.era) || 0)));
  const reach = SPREAD_KM[era] * (Math.sqrt(Math.ceil(mine.length / bases.length)) + 1);
  return (formation) => bases.some((base) => kmBetween(formation.lng, formation.lat, base.lng, base.lat, home.atlas.measure) <= reach);
};

// The call-ups that make an older save's armies up to the size they are now (raiseStandingArmies): for each country
// with an army that still holds ground, the peacetime army it would be given now less the one it was given then,
// added to what it is calling up already. Undated: the run that first reads them dates them its first day.
//   except   the name keys of those put right another way (putRight)
const madeUp = (all, { holders, weight, peopleGive, except = new Set() }) => {
  const callups = all.callups.map((callup) => ({ ...callup }));
  const owners = new Map();
  for (const formation of all.formations) if (!owners.has(nameKey(formation.owner))) owners.set(nameKey(formation.owner), formation.owner);
  for (const [key, owner] of [...owners].sort((one, other) => (one[0] < other[0] ? -1 : one[0] > other[0] ? 1 : 0))) {
    if (!holders.has(key) || except.has(key)) continue;
    const known = callups.find((callup) => nameKey(callup.owner) === key && !callup.unitType);
    const coming = known ? known.want - known.raised : 0;
    const more = Math.min(standingSizeOf(weight(owner)) - standingSizeOf(weight(owner), all.perPoint), peopleGive(owner) - coming);
    if (!(more > 0)) continue;
    if (known) known.want += more;
    else callups.push({ owner, since: "", want: more, raised: 0 });
  }
  return callups;
};

// The forces with the fleets of the world's old list of units carried over (gameState.js formerUnits, the naval ones),
// each where it lay (at the nearest open water, where that was ashore as the atlas reads the coast), of the scenario's
// type it was of where it had one, else of its country's capital ships (what its ships were was a line of free text
// nothing reads: no word of it is matched), its port its country's harbour nearest it. A fleet that was patrolling
// patrols there still; any other's orders are its country's to give again. One its author put in port (a starting fleet:
// `inPort`) lies in its country's harbour nearest where he put it, where its country holds one. [forces, carried, fleetOf]: `fleetOf`,
// Map(old unit id => the id of the fleet it became), for the wings the designer put on its deck (airForces.js
// wingsFromUnits).
export const fleetsFromUnits = (forces, { atlas, units = [], holderOf = null, unitTypes = [] } = {}) => {
  const seeds = [];
  const from = [];
  const arms = armsReader(unitTypes);
  for (const unit of list(units)) {
    const owner = clean(unit?.ownerCode ?? unit?.owner);
    const lng = Number(unit?.lng);
    const lat = Number(unit?.lat);
    if (!owner || unit?.type !== "naval" || !(Number(unit.strength) > 0) || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const type = arms.of(clean(unit.unitType));
    const figures = type?.base === "naval" ? type : arms.seaRole("capital", owner);
    const kind = figures?.role || "capital";
    let at = [atlas.measure.flat ? lng : homeLng(lng), lat];
    const berth = unit.inPort === true ? portOf(atlas, owner, holderOf, at) : null;
    if (berth) {
      seeds.push({ owner, kind, unitType: figures?.id ?? "", name: clean(unit.name), lng: berth[0], lat: berth[1], strength: Number(unit.strength), port: berth, state: "in-port" });
      from.push(clean(unit.id));
      continue;
    }
    // (One that stood ashore, or in a gap of the map that is no water, lies off its country's harbour nearest there,
    // else off the nearest harbour there is.)
    if (!atOpenSea(atlas, at[0], at[1])) {
      const berth = portOf(atlas, owner, holderOf, at) ?? harbourNear(atlas, at);
      if (!berth) continue;
      at = berth;
    }
    const port = portOf(atlas, owner, holderOf, at);
    seeds.push({ owner, kind, unitType: figures?.id ?? "", name: clean(unit.name), lng: at[0], lat: at[1], strength: Number(unit.strength), ...(port ? { port } : {}), state: "at-sea",
      ...(clean(unit.posture) === "patrol" ? { order: { kind: "patrol", to: at, by: "player", state: "standing" } } : {}) });
    from.push(clean(unit.id));
  }
  let next = normalizeForces(forces);
  const fleetOf = new Map();
  let carried = 0;
  // (One at a time, the ids given as they always were, so that each is known by the unit it was.)
  seeds.forEach((seed, at) => {
    const [more, added] = withFleets(next, [seed]);
    next = more;
    if (added.length === 0) return;
    carried += 1;
    if (from[at]) fleetOf.set(from[at], added[0].id);
  });
  return [next, carried, fleetOf];
};

// A country's harbour nearest a place, as the place off it a fleet puts into: null where it holds no coast.
const portOf = (atlas, owner, holderOf, near) => {
  if (typeof holderOf !== "function") return null;
  const sea = harboursOf(atlas);
  const key = nameKey(owner);
  let best = null;
  let least = Infinity;
  for (const [region, nodes] of sea.byRegion) {
    if (nameKey(holderOf(region)) !== key) continue;
    for (const at of nodes) {
      if (!opensOnSea(atlas, at)) continue;
      const node = sea.nodes[at];
      const km = kmBetween(node.lng, node.lat, near[0], near[1], atlas.measure);
      if (km < least || (km === least && best && at < best.at)) {
        least = km;
        best = { ...node, at };
      }
    }
  }
  return best ? offshoreOf(atlas, best) : null;
};

// Any harbour nearest a place, as the place off it: null on a map with none.
const harbourNear = (atlas, near) => {
  const node = harbourNearest(atlas, near[0], near[1]);
  return node ? offshoreOf(atlas, node) : null;
};

// Where a country bases its navy: of the waters it has a coast on (sealanes.js coastsOf), the one where it has the
// most of it and its largest ports (a town within PORT_TOWN_KM of a harbour is a port, weighed by its people), and on
// that water the harbours by its largest port, else those nearest its capital. Never simply the harbour nearest the
// capital: Poland's capital is nearer a gap in a map than the Baltic. [{ lng, lat, at }], the best first; [] for a
// country with no harbour.
const PORT_TOWN_KM = 40;
const PORT_PEOPLE = 250000;
export const navalBasesOf = (atlas, owner, { cities = [], holderOf, seat = null } = {}) => {
  const sea = harboursOf(atlas);
  const key = nameKey(owner);
  const held = [];
  for (const [region, nodes] of sea.byRegion) {
    if (nameKey(holderOf(region)) !== key) continue;
    for (const at of nodes) if (opensOnSea(atlas, at)) held.push(at);
  }
  if (held.length === 0) return [];
  // (Each harbour's port: the largest town near it.)
  const towns = list(cities).filter((city) => Number.isFinite(Number(city?.lng)) && Number.isFinite(Number(city?.lat)));
  const portOfHarbour = new Map();
  for (const at of held) {
    const node = sea.nodes[at];
    let people = 0;
    for (const town of towns) {
      // (Not a degree of latitude off, on a globe: nowhere near.)
      if (!atlas.measure.flat && (town.lat - node.lat > 1 || node.lat - town.lat > 1)) continue;
      if (kmBetween(node.lng, node.lat, Number(town.lng), Number(town.lat), atlas.measure) > PORT_TOWN_KM) continue;
      people = Math.max(people, Number(town.population) || 0, town.capital ? PORT_PEOPLE : 0);
    }
    portOfHarbour.set(at, people);
  }
  // (Each water by its share of the country's ports and of its coast, the ports counting the more; a closed water,
  // which sees no place of the open sea, half.)
  const allPorts = held.reduce((sum, at) => sum + portOfHarbour.get(at), 0);
  let best = null;
  for (const coast of coastsOf(atlas, held)) {
    const ports = allPorts > 0 ? coast.reduce((sum, at) => sum + portOfHarbour.get(at), 0) / allPorts : 0;
    const open = coast.some((at) => seesOpenSea(atlas, at));
    const score = (0.7 * ports + 0.3 * (coast.length / held.length)) * (open ? 1 : 0.5);
    if (!best || score > best.score) best = { coast, score };
  }
  const largest = best.coast.reduce((most, at) => (portOfHarbour.get(at) > portOfHarbour.get(most) ? at : most), best.coast[0]);
  const anchor = portOfHarbour.get(largest) > 0 ? [sea.nodes[largest].lng, sea.nodes[largest].lat] : seat ? [seat.lng, seat.lat] : [sea.nodes[largest].lng, sea.nodes[largest].lat];
  return best.coast
    .map((at) => ({ ...sea.nodes[at], at, km: kmBetween(sea.nodes[at].lng, sea.nodes[at].lat, anchor[0], anchor[1], atlas.measure) }))
    .sort((one, other) => one.km - other.km || one.at - other.at);
};

// The forces with a peacetime navy for every holder of a coast that has never had one (state.js `navies`, as
// `mustered` is for armies: a navy sunk is not given back for nothing). Its size goes by its weight and by what its
// country's ships are worth (`seaWorthOf`: 0 for one with no navy at all), FLEETS_PER_POINT a point, never more than
// NAVY_MOST; its types by their shares (arms.js navyOf). They lie in the harbours of the water it has the most
// coast and its largest ports on (navalBasesOf), a few harbours shared out.
//   holderOf    (region index) => who holds it
//   weightOf    (name) => its weight
//   seaWorthOf  (name) => what its ships are worth (1 an ordinary country's)
//   unitTypes   the scenario's unit types: a navy is raised of its country's sea types, in their shares (arms.js
//               navyOf). A country with none, or a scenario with none, has no navy
export const raiseStandingNavies = (forces, { atlas, cities = [], holderOf, weightOf, seaWorthOf = null, unitTypes = [] } = {}) => {
  const arms = armsReader(unitTypes);
  const all = normalizeForces(forces);
  const sea = harboursOf(atlas);
  const holders = new Map();
  for (const [region, nodes] of sea.byRegion) {
    // (Only a coast on water a fleet sails: harbours that open on it.)
    if (!nodes.some((at) => opensOnSea(atlas, at))) continue;
    const holder = clean(holderOf(region));
    if (holder && !holders.has(nameKey(holder))) holders.set(nameKey(holder), holder);
  }
  const known = new Set(all.navies.map((name) => nameKey(name)));
  const afloat = new Set(all.fleets.map((fleet) => nameKey(fleet.owner)));
  const navies = [...all.navies];
  const seeds = [];
  for (const key of [...holders.keys()].sort()) {
    if (known.has(key)) continue;
    const owner = holders.get(key);
    navies.push(owner);
    if (afloat.has(key)) continue;
    const worth = typeof seaWorthOf === "function" ? Number(seaWorthOf(owner)) : 1;
    if (!(worth > 0)) continue;
    const weight = typeof weightOf === "function" ? Number(weightOf(owner)) || 0 : 1;
    const count = Math.max(1, Math.min(NAVY_MOST, Math.round(weight * FLEETS_PER_POINT * worth)));
    const ports = navalBasesOf(atlas, owner, { cities, holderOf, seat: stationsOf(atlas, owner, { cities, holderOf })[0] ?? null });
    const bases = ports.slice(0, Math.max(1, Math.min(3, Math.ceil(count / 4))));
    navyOf(arms, owner, count).forEach((type, index) => {
      const base = bases[index % bases.length];
      // (In its harbour: the run stands those of one harbour apart on the water off it, separation.js.)
      const port = offshoreOf(atlas, base);
      seeds.push({ owner, kind: type.role || "capital", unitType: type.id, lng: port[0], lat: port[1], strength: FULL_STRENGTH, port, state: "in-port" });
    });
  }
  if (seeds.length === 0 && navies.length === all.navies.length) return all;
  const [next] = withFleets(all, seeds);
  return normalizeForces({ ...next, navies });
};

// FLEETS ON LAND. A save from before a harbour had to open on real water (sealanes.js joinsSea) may keep fleets lying
// in a gap of the map inland, or ashore, and home ports that are none. Once (state.js `berthed`), each such fleet is
// moved to its owner's harbour nearest it, its port with it; one whose owner holds no harbour at all is struck off.
// [forces, { moved: [{ owner, name }], lost: [{ owner, name }] }]: for the turn to tell.
export const BERTHED = 1;
export const berthFleets = (forces, { atlas, holderOf } = {}) => {
  const all = normalizeForces(forces);
  if (all.berthed >= BERTHED) return [all, { moved: [], lost: [] }];
  const moved = [];
  const lost = [];
  const fleets = [];
  const gone = new Set();
  for (const fleet of all.fleets) {
    const afloat = atOpenSea(atlas, fleet.lng, fleet.lat);
    const port = fleet.port && atOpenSea(atlas, fleet.port[0], fleet.port[1]) ? fleet.port : null;
    if (afloat && (port || !fleet.port)) {
      fleets.push(fleet);
      continue;
    }
    const berth = portOf(atlas, fleet.owner, holderOf, [fleet.lng, fleet.lat]);
    if (!berth && !afloat) {
      lost.push({ owner: fleet.owner, name: fleet.name, kind: fleet.kind });
      for (const id of list(fleet.cargo)) gone.add(id);
      continue;
    }
    if (afloat) {
      // (At sea, its home port only was none: its country's nearest, or none where it has none.)
      const { port: _port, ...rest } = fleet;
      fleets.push(berth ? { ...fleet, port: berth } : rest);
      continue;
    }
    moved.push({ owner: fleet.owner, name: fleet.name, kind: fleet.kind });
    fleets.push({ ...fleet, lng: berth[0], lat: berth[1], port: berth, order: null, state: "in-port" });
  }
  // (Ships building for a country with no harbour are never launched: naval.js launchFleets.)
  // (Told by the run that next fights: state.js seasOf keeps them until then.)
  const notes = [...moved.map((entry) => ({ k: "berthed", ...entry })), ...lost.map((entry) => ({ k: "struck", ...entry }))];
  const seas = notes.length > 0 ? { battles: [], blockades: [], command: [], ...(all.seas ?? {}), log: [...list(all.seas?.log), ...notes] } : all.seas;
  return [normalizeForces({ ...all, fleets, seas, formations: gone.size > 0 ? all.formations.filter((formation) => !gone.has(formation.id)) : all.formations, berthed: BERTHED }), { moved, lost }];
};

// The forces with every fleet of a type of the scenario's: one that has none (a save from before ships were unit
// types kept only a kind) is of the type of its role its country may field, and so is a ship building. The same
// forces back where every one has.
export const withFleetTypes = (forces, unitTypes) => {
  const all = normalizeForces(forces);
  if (all.fleets.every((fleet) => fleet.unitType) && all.yards.every((entry) => entry.unitType)) return all;
  const arms = armsReader(unitTypes);
  const typed = (entry) => {
    if (entry.unitType) return entry;
    const figures = arms.seaRole(entry.kind, entry.owner);
    return figures ? { ...entry, unitType: figures.id } : entry;
  };
  return normalizeForces({ ...all, fleets: all.fleets.map(typed), yards: all.yards.map(typed) });
};

// A world's forces as the engine first finds them: what it already keeps, else
// read out of its old battlefields, and an army at home for everybody left without one.
// { forces, carried, raised, placed }: `placed` the ids of the formations, fleets and wings made of what the world's
// scenario placed or an old save kept (none of them raised by the engine), for the Workshop's preview.
//   world     its forces, battlefields and units, and the forces its scenario's author placed (startingForces)
//   readers   controllerOf, groupAreas, strengthOf, weighed, militaryMix (frontTurn.js frontWorldReaders, and mixOf of its figures)
//   menOf     (name) => all the men its people can give under arms (Game/AI/forcesTurn.js menOfPeople)
//   navies    whether the war at sea is fought (the Wars feature's navies): with it, the old list's fleets are carried
//             over and every country with a coast is given its peacetime navy (raiseStandingNavies)
//   seaWorthOf   (name) => what its ships are worth
//   players   the countries people play (raiseStandingArmies)
//   unitTypes   the unit types the war is fought with (runtime/unitTypeSets.js armsOf: the world's own, an old save's
//               carried-over set among them); the world's own where none is given
//   air         whether the war in the air is fought (the Wars feature's aircraft): with it, an old save's air units are
//               carried over once as wings and every country is given its peacetime air force (airForces.js)
//   airWorthOf  (name) => what its aircraft are worth (0 for none)
export const beginForces = ({ world = {}, atlas, cities = [], holderOf, weightOf, weighed = null, mixOf = null, menOf = null, era = 2, navies = false, seaWorthOf = null, players = [], unitTypes = null, air = false, airWorthOf = null } = {}) => {
  const types = unitTypes ?? world.unitTypes;
  let forces = normalizeForces(world.forces);
  let carried = { taken: 0, left: 0 };
  // (Which fleet each of the old list's ships became, for a wing put on its deck.)
  let fleetOf = null;
  // (The old list of units, as the world was last read: gameState.js keeps what it had of land and sea for this door.)
  const former = list(world.formerUnits);
  // (And what the scenario's author placed, until the game's forces are first written: runtime/startingForces.js. Each
  // arm only where its country's forces of it have never been found: nobody's army, navy or air force yet.)
  const starting = normalizeStartingForces(world.startingForces, { types: [...list(world.unitTypes), ...list(types)] });
  // (What was placed or carried over, by its id: what the engine made of a scenario's author's forces, and not of its own.)
  const known = new Set([...forces.formations, ...forces.fleets, ...forces.wings].map((entry) => entry.id));
  const placed = [];
  const keep = () => {
    for (const entry of [...forces.formations, ...forces.fleets, ...forces.wings]) {
      if (known.has(entry.id)) continue;
      known.add(entry.id);
      placed.push(entry.id);
    }
  };
  if (forces.formations.length === 0 && (list(world.battlefields).length > 0 || former.some((unit) => LAND_KINDS.includes(unit?.type)))) {
    [forces, carried] = forcesFromBattlefields(forces, { atlas, battlefields: world.battlefields, units: former, era });
  }
  if (starting && starting.formations.length > 0 && forces.mustered.length === 0) {
    let stood = null;
    [forces, stood] = forcesFromStarting(forces, { atlas, starting, era });
    carried = { ...carried, taken: carried.taken + stood.taken, left: carried.left + stood.left };
  }
  keep();
  const ships = starting && forces.navies.length === 0 ? startingShips(starting) : [];
  if (navies) {
    if (forces.fleets.length === 0 && (former.some((unit) => unit?.type === "naval") || ships.length > 0)) {
      let fleets = 0;
      [forces, fleets, fleetOf] = fleetsFromUnits(forces, { atlas, units: [...former, ...ships], holderOf, unitTypes: types });
      carried = { ...carried, fleets };
    }
    keep();
    // (Fleets a save kept on land, or in a gap of the map: moved once to a harbour that is one.)
    let berthed = null;
    [forces, berthed] = berthFleets(forces, { atlas, holderOf });
    if (berthed.moved.length > 0 || berthed.lost.length > 0) carried = { ...carried, berthed };
    forces = withFleetTypes(raiseStandingNavies(forces, { atlas, cities, holderOf, weightOf, seaWorthOf, unitTypes: types }), types);
  }
  if (air) {
    // (After the navies: a wing based on a deck goes aboard its country's carrier.)
    // (The world's air units, an old save's and any put on the map since, are wings from now: the turn that applies
    // this takes them off its list of units, Game/AI/forcesApply.js withTurnForces.)
    const aircraft = starting && list(forces.airs).length === 0 ? startingWings(starting) : [];
    if (list(world.units).some((unit) => unit?.type === "air") || aircraft.length > 0) {
      let wings = 0;
      [forces, wings] = wingsFromUnits(forces, { atlas, units: [...list(world.units), ...aircraft], ships: [...former, ...ships], fleetOf, cities, holderOf, unitTypes: types, marks: airfieldsOf(world) });
      carried = { ...carried, wings };
    }
    keep();
    forces = raiseStandingAir(forces, { atlas, cities, holderOf, weightOf, airWorthOf, unitTypes: types, marks: airfieldsOf(world) });
  }
  const before = forces.formations.length;
  forces = raiseStandingArmies(forces, { atlas, cities, holderOf, weightOf, weighed, mixOf, menOf, era, unitTypes: world.unitTypes, players, wars: world.wars });
  // (Nobody on another's place: the bases raised, the troops carried over, and a save from before they were kept
  // apart, re-seated once round where they stood, each with its works. separation.js)
  forces = seatForces(forces, { atlas, holderOf, era });
  return { forces, carried, raised: forces.formations.length - before, placed };
};
