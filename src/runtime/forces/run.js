/*! Open Historia — forces: the one run, a day at a time © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets architecturally reconstruct the war engine and how it works" (the
// owner, 2026-11-14). The old engine had a battlefield for each war, each with
// its own cells, its own two sides, its own supply and its own troops, and
// three different loops that fought a day (a turn's, a rehearsal's, peace's).
//
// This is the whole of the new one. There is one world: every formation of
// every country is a point on the world map, the map's own regions are the
// ground, and the wars the world records say who is whose enemy. There is one
// run: given the world and a number of days it works them out one at a time,
// and it is the same run whether it is a rehearsal in the war room, the
// forecast a time skip's story is written from, or the turn itself. The same
// world, the same orders and the same seed give the same days on every
// machine, and the first k days of a run of n are a run of k.
//
// A day:
//   1. what happens today      the orders, wars and changes the caller put on this day (`onDay`), and what the
//                              story has said of the ground: the troops it sends, the region that is another's
//                              from today (director.js); the strikes whose day it is, from outside the countries'
//                              own forces or the story's by aircraft (strikeFire.js)
//   2. the staffs              a country nobody plays looks at its war and orders its own formations (`staff`)
//   3. the lines               which formations stand in a line with which (lines.js)
//   4. supply comes up         lines are laid a day further, every formation's supply is worked out (supply.js)
//   5. orders become tasks     each formation learns what it is to do today (tasks.js)
//   6. marching                everybody moves, and halts at the enemy, at his line and at fortified lines (march.js);
//                              at the end of it nobody stands on another's place (separation.js)
//   7. fighting                those in contact fight; lines assaulted wear (combat.js, works.js)
//   8. taking ground           formations that are conquering make their own what they and their line covered
//                              today; towns on it are taken, regions finished or cut off are handed over
//                              (taking.js, ground.js)
//   9. the evening             digging in, rest, replacements, the day's supply used, the broken rally
//
// And at sea, on the same day (naval.js): ships launched from the yards and the admiralties' orders in the morning,
// who commands the water before supply comes up (a coast the enemy commands brings nothing in), the fleets' sailing
// beside the marching, their battles beside the fighting, transports putting troops ashore, and the blockades pressed.
//
// Its result is the forces as they now stand, the regions that changed hands,
// what there is to tell (the fights, by place; the log), and what it cost each
// country. Nothing in it is a battlefield.
//
// Pure, and runs in bare node.

import { regionNamer } from "./atlas.js";
import { CONTACT_KM, FORMATIONS_MOST, FULL_STRENGTH, GONE_AT, IDLE_WAKE_OF_SEEK, MEN_PER_FORMATION, RALLY_AT, RALLY_DAYS, REPLACE_IN_FIGHT, REPLACE_PER_DAY, SEEK_KM, STOCK_DAYS, STRETCH_KM, FULL_FIDELITY, TRIAL_FIDELITY } from "./constants.js";
import { fightDay } from "./combat.js";
import { PLAIN_SHIPPING, normalizeShipping } from "../unitTypeSets.js";
import { createSkies, frozenOn, groundOf, iceOf, skyOn, tireDay, weatherLossOf } from "./conditions.js";
import { createDirector } from "./director.js";
import { giveDueParts } from "./deploy.js";
import { markPockets, staffsBetweenLooks, wearPockets } from "./pockets.js";
import { watchStalls } from "./front.js";
import { kmBetween } from "./globe.js";
import { createGround } from "./ground.js";
import { jointStaff } from "./jointStaff.js";
import { leftAlone } from "./advised.js";
import { dropTroops, flyTo, flyTroops, interceptCarried, resumeFlights, savedFlight } from "./air.js";
import { airMissions, airMorning, enlistAir, layDownWings, rebaseWing, sendWings, wingsEvening, wingsResult } from "./airWar.js";
import { seaFires } from "./fires.js";
import { mineDay } from "./mines.js";
import { deliverStores, openFactories, productionResult, rosterRoom } from "./production.js";
import { canEquip, equip } from "../factoryLine.js";
import { commandSea, supplyOverBeach, enlistFleets, fightAtSea, fleetEvening, fleetsResult, landCargo, landTroops, launchFleets, layDown, orderFleets, pressBlockades, raiseFleet, sailFleets, seaResult, stowCargo } from "./naval.js";
import { drawLines } from "./lines.js";
import { fileForces, inSheetScope, sheetOf } from "./nearby.js";
import { markDanger, moveTroops } from "./march.js";
import { basesFor, calledUp, makeupOf, stationPlace, stationsOf } from "./muster.js";
import { activeIncursions } from "./activeFighting.js";
import { holdersOf, nameKey, relationsOf } from "./parties.js";
import { keepRunApart } from "./separation.js";
import { createStore } from "./store.js";
import { hiddenSeen, seeDay } from "./sight.js";
import { receiveDrafts, recoverFront, samePosting } from "./reinforcement.js";
import { armyCommand, enlistUnder, markArmyCommand, supersedeCommand } from "./armyCommand.js";
import { FORCES_VERSION, MODES, SEATED, formationRecord, formationRegion, marches, modeFitsOrder, modeForOrder, modeOf, normalizeForces, orderRecord, reinforcingArmies, sendsAway } from "./state.js";
import { consume, feedTroops, keptNets, readLevels, resumeNets, writeLevels } from "./supply.js";
import { copier, mapParts, pager } from "./copy.js";
import { bystanderTo, claimGround, releaseRules, settleGround } from "./taking.js";
import { readEdge } from "./tilt.js";
import { finishStaffAttacks, standDownAfterWar } from "./peaceOrders.js";
import { assignTasks, closeOrder } from "./tasks.js";
import { createTrackRecorder, writeTracks } from "./tracks.js";
import { fieldableTypes, mixTypesOf, troopFigures, troopTypeOf, troopTypesOf } from "./troopTypes.js";
import { dug, manLines, placeOnLine, readLines, worksMostOf, writeLines } from "./works.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";
import { enlistStrikes, fireStrikes, strikesLeft } from "./strikeFire.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const ORDINARY = Object.freeze({ attack: 1, toughness: 1, speed: 1 });

// The terrain level of each region: the hardest of the scenario's terrain
// areas ([{ level, rings }], runtime/warGeography.js) that its inside place lies in.
// (Exported for the Workshop's Ground tab, which draws the going the run reads: Editor/warPreview.js.)
export const terrainOf = (atlas, areas) => {
  const terrain = new Float64Array(atlas.regions.length);
  for (const area of list(areas)) {
    const level = Number(area?.level);
    const rings = list(area?.rings).filter((ring) => Array.isArray(ring) && ring.length >= 3);
    if (!(level > 0) || rings.length === 0) continue;
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const point of rings[0]) {
      if (point[0] < west) west = point[0];
      if (point[0] > east) east = point[0];
      if (point[1] < south) south = point[1];
      if (point[1] > north) north = point[1];
    }
    for (const region of atlas.regions) {
      const [lng, lat] = region.at;
      if (lng < west || lng > east || lat < south || lat > north || terrain[region.index] >= level) continue;
      let odd = false;
      for (const ring of rings) {
        for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
          if ((ring[at][1] > lat) === (ring[before][1] > lat)) continue;
          if (lng < ring[at][0] + ((lat - ring[at][1]) * (ring[before][0] - ring[at][0])) / (ring[before][1] - ring[at][1])) odd = !odd;
        }
      }
      if (odd) terrain[region.index] = level;
    }
  }
  return terrain;
};

// A run over a world.
//   atlas            the map (atlas.js buildAtlas)
//   forces           the world's forces (state.js)
//   wars             the world's wars ([{ id, status, sideA, sideB }])
//   date, dateOf     the day the run begins on; (day) => the date of the run's day `day`, as the game writes dates
//   daysSince        (date) => how many days before the run's first day a date was (for a line still being built)
//   seed             what the run's fortune is drawn from
//   era              0 to 3 (runtime/unitMotion.js eraOf)
//   cities           [{ name, lng, lat, population, capital }]
//   controllerOf, sovereignOf, groupOf, isGroup, kinOf   who holds what as the run begins (parties.js)
//   access           (owner, host) => whether host lets owner's troops onto its ground
//   fortifications   the world's fortified lines (runtime/warGeography.js)
//   walls            false where the scenario's walls switch is off: the lines count for nothing in the war (none bars,
//                    shelters or is worn; a staff asks for none), and are handed back as they came
//   terrainAreas     the scenario's hard ground
//   weather          { seed, zones }, where the scenario has seasons and weather: the campaign's own seed (the map's
//                    weather is drawn from it) and its climate zones; the day's weather in each region slows marches,
//                    blunts attacks, tires and wears troops out in it, and grounds aircraft (conditions.js skyOn); and
//                    `freezing`: [{ id, box }], the water it lets freeze, crossed on foot when frozen (iceOf)
//   airTransport     false where the scenario carries no troops by air (its Wars feature's air transport switch): no
//                    formation is flown anywhere, a player's drop, the story's airlift and a staff's alike (air.js)
//   attrition        false where the scenario's attrition switch is off: the weather's cold and heat wear nobody down
//                    (conditions.js weatherLossOf; the result's `attrition` is empty, and so the turn's ledger of it,
//                    Game/AI/warAndPeace.js). Anything else: as ever. (The weather still slows, blunts and tires.)
//   fatigue          false where the scenario's fatigue switch is off: nobody tires (conditions.js tireDay), and one
//                    that comes to the run tired is fresh. Anything else: troops tire and rest as ever
//   regionTypes      the scenario's region types (world.regionTypes): each region's type, by the Workshop's Pathfinding
//                    Speed, makes its ground slow or fast going and worth the more to its defenders (conditions.js)
//   qualityOf        (owner) => what its troops are worth against an ordinary country's (1)
//   figuresOf        (formation) => { attack, toughness, speed, ground } of a formation of no troop type the run is
//                    told of (unitTypes): those of one are its type's
//   unitTypes        the scenario's own unit types (world.unitTypes): a formation of one of them that is a troop type
//                    (troopTypes.js) has its figures, a call-up may name one, and a country's call-ups are partly of
//                    those it may field that the scenario gives a share of its fielders' armies (muster.js makeupOf)
//   menLeft          (owner) => the men it can still call on for replacements (Infinity where nobody counts)
//   edgeOf           (owner) => its edge (tilt.js): { power, pace, mend } on its troops as each is enlisted, power on
//                    how hard they strike and are hurt, pace on their march, mend on their replacements, at rest and in a fight (reserves is
//                    the caller's, on armySizeOf). None, every figure 1
//   seaOpen          (owner) => false where a blockade the world records as the period begins shuts its whole coast
//                    (Game/AI/forcesTurnCore.js seaOpenOf of world.blockades). Read with the fleets' command of each
//                    coast in the one place a coast is open or closed: naval.js commandSea, run.seaOpenAt
//   shipping         { km, lift, feeds }: the scenario's merchant shipping (runtime/unitTypeSets.js), which carries
//                    troops that sail by themselves and feeds an army through a port
//   seaWorthOf       (owner) => what its ships are worth against an ordinary country's (1); 0 where it has no navy
//   seas             the seas the map names: [{ name, aliases, point: [lng, lat] }], for the story's orders to a sea and
//                    for what a battle at sea is called (naval.js)
//   armySizeOf       (owner) => all the formations it can field (muster.js armySizeOf of its weight)
//   musterOf         (owner) => { table }: the share of a call-up that has come in on each day since it began
//   mixOf            (owner) => { armour, artillery }: its own shares of each kind, or null for its era's
//   script           what the story says of the ground: [{ day, regionId, land }] (that region is that country's
//                    from that day of the run) and [{ day, from, land }] (every region `from` holds). The run
//                    makes it so (director.js)
//   players          the countries people play: the script orders none of their formations
//   onDay            (run, day) => what the caller puts on this day (orders through run.give, wars through run.setWars)
//   strikes          strike orders for this run alone, besides those the forces keep (strikeOrders.js: each on its
//                    day)
//   waitingStrikes   the orders waiting, in place of the forces' own (a theatre's run is given them whole, not cut to
//                    its own units as its forces are read: theatres.js restrictInput)
//   staff            (run, day) => the orders of countries nobody plays
//   heldOff          (owner, region) => whether the story pulled owner's troops back from that region, so its staff
//                    sends none there (staff.js readWar)
//   standing         { postures(), holdOff() }: what the story told the staffs, as the run's forces are to keep it
//   recordTracks     whether the way each formation goes is kept, for the map's arrows (tracks.js): only for a run
//                    whose forces the world keeps
//   fidelity         how finely the ground is worked out (constants.js FULL_FIDELITY, TRIAL_FIDELITY): in full but
//                    for a commander's copy of the war trying a plan (planner.js), the one switch every costly step
//                    of the ground reads (taking.js)
//   ids              { offset, step }: the numbers new formations, orders and fleets are given ids by, from the forces'
//                    `next` plus `offset`, `step` apart. A war fought in theatres (theatres.js) gives each theatre its
//                    own, so that no two give one id. None: from `next`, one apart. (`of`: (letter, owner) => the number
//                    of the next id of a country's, in place of `next`: the tests' own, theatres.test.js)
// `from`: a checkpoint of a run (run.checkpoint): the run goes on from the morning it was taken on, as that run would
// have, with this input from then on. Only the same war may be gone on with: the same world, map, seed and script,
// and the same days and dates and what happens on them until that morning (Game/AI/forcesTurn.js resumeDayOf says
// which morning a turn's run may be gone on from). The forces and wars it is given are not read again.
export const createForcesRun = (input = {}, from = null) => {
  const { atlas } = input;
  // (The checkpoint copied for this run alone: it may be gone on from again.)
  const was = from ? resumedFrom(from, atlas) : null;
  const era = Math.max(0, Math.min(3, Math.round(Number(input.era) || 0)));
  // (Whether troops tire: the scenario's fatigue switch, input.fatigue.)
  const tiring = input.fatigue !== false;
  // (Whether the weather wears troops down: the scenario's attrition switch, input.attrition.)
  const wearing = input.attrition !== false;
  const stored = normalizeForces(input.forces);
  const dateOf = typeof input.dateOf === "function" ? input.dateOf : (day) => `day ${day}`;
  // The incursions made today ("owner|victim", by their names as compared: parties.js), read each morning
  // (markIncursions), and what the relations ask of them.
  const incursionPairs = new Set();
  const incursion = (one, other) => incursionPairs.size > 0 && incursionPairs.has(`${one}|${other}`);
  // (Changed whenever the incursions are read again: what the relations asked of a pair is asked again. parties.js)
  let incursionsRead = 0;
  const incursionStamp = () => incursionsRead;
  // (Who each is set against by them, either way: kept until the pairs are read again.)
  let foesKept = null;
  const incursionFoes = (key) => {
    if (incursionPairs.size === 0) return [];
    if (!foesKept) {
      foesKept = new Map();
      for (const pair of incursionPairs) {
        const [one, other] = pair.split("|");
        (foesKept.get(one) ?? foesKept.set(one, []).get(one)).push(other);
        (foesKept.get(other) ?? foesKept.set(other, []).get(other)).push(one);
      }
    }
    return foesKept.get(key) ?? [];
  };
  const run = {
    atlas,
    // (What it was given, and the wars as they now stand: a commander that tries a plan makes a copy from them. planner.js)
    input,
    factories: openFactories(input.industry),
    wars: input.wars,
    era,
    seed: clean(input.seed),
    fidelity: input.fidelity === TRIAL_FIDELITY ? TRIAL_FIDELITY : FULL_FIDELITY,
    day: 0,
    dateOf,
    relations: relationsOf({ wars: input.wars, access: input.access, kinOf: input.kinOf, incursion, incursionFoes, incursionStamp }),
    // (And of the wars alone: who is at peace with whom, for what an order makes an incursion on.)
    warRelations: relationsOf({ wars: input.wars, access: input.access, kinOf: input.kinOf }),
    incursionPairs,
    // (A number that changes whenever the incursions are read again: what was asked of who is hostile to whom is
    // kept until then, parties.js; and the run's views of a country's enemies, lines.js foesNear.)
    incursionStamp,
    // Each incursion made in the run, by "owner|victim": { by, on, date, regions: Set of region names }.
    incursionLog: new Map(),
    holders: holdersOf(atlas, input),
    level: readLevels(atlas, stored.lines),
    // (None where the scenario's lines count for nothing: input.walls. The world's are handed back as they came, writeLines.)
    walls: input.walls !== false,
    // (Whether troops are flown anywhere at all: input.airTransport, air.js.)
    airTransport: input.airTransport !== false,
    lines: input.walls === false ? [] : readLines(input.fortifications, atlas.measure),
    terrain: terrainOf(atlas, input.terrainAreas),
    cutOff: new Map(),
    // What fell this run for being surrounded (taking.js fillSurrounded), for the map to show closing in: a
    // pocket each. With `drawFills` the leaves each fill took (ground.js fill) are handed out in fillsMade with its
    // pocket's place in `filled`, for the turn to make a pocket's one shape (Game/Map/forcesFillShapes.js).
    filled: [],
    drawFills: input.drawFills === true,
    // Where each formation is at the end of every day, with `recordTracks` (tracks.js): its result's forces keep it.
    tracker: input.recordTracks === true ? createTrackRecorder() : null,
    fillsMade: [],
    captures: [],
    // What came of the story's orders (storyOrders.js), as the turn carried them out: [{ day, line, done, reason? }].
    storyOrders: [],
    openPlaces: new Map(),
    networks: new Map(),
    networksStale: false,
    // (The blockades the world records as the period begins: read with the fleets' command of the sea, naval.js commandSea.)
    seaOpen: typeof input.seaOpen === "function" ? input.seaOpen : null,
    danger: new Map(),
    driven: new Map(),
    links: [],
    linksBy: new Map(),
    byRegion: new Map(),
    troops: [],
    orders: [],
    armies: stored.armies,
    flips: [],
    founded: [],
    log: [],
    incidents: [],
    battles: [],
    openBattles: new Map(),
    losses: new Map(),
    drawn: new Map(),
    trespassed: new Set(),
  };
  // The number the next id is given by (`next`): one apart, or a theatre's `step` apart (input.ids). Whoever gives an
  // id adds one to it (naval.js too): that is a step. (A checkpoint keeps it as the number it is: putId.)
  const idStep = Math.max(1, Math.round(Number(input.ids?.step) || 1));
  let nextId = stored.next + Math.max(0, Math.round(Number(input.ids?.offset) || 0));
  Object.defineProperty(run, "next", {
    enumerable: true,
    get: () => nextId,
    set: (value) => {
      nextId = value > nextId ? nextId + idStep * Math.round(value - nextId) : value;
    },
  });
  const mint = typeof input.ids?.of === "function" ? input.ids.of : null;
  const putId = (value) => {
    nextId = value;
  };
  // The ground of every region: its type's and the scenario's hard ground, what each makes of a march and of a
  // defence, and where nobody goes (conditions.js groundOf).
  const ground = groundOf(atlas, { levels: run.terrain, types: input.regionTypes });
  run.groundPace = ground.pace;
  run.groundDefence = ground.defence;
  run.barred = ground.barred;
  // The day's weather in each region, where the scenario has seasons and weather (conditions.js skyOn): what it does to
  // a march, an attack, tiredness and those out in it; and whether aircraft fly there today, for the air war.
  // ONE weather: this is the weather the land war is fought in, what the air war flies in (air.js fliesAt reads
  // weatherAt: nothing flies where its `air` is 0, in a storm, a blizzard or fog), and what the war room shows ahead
  // (Game/GameUI/forcesWeather.js reads the same skies, of the same seed and zones, region by region). Made from the
  // input again for a run gone on with from a checkpoint (UNKEPT): the same input, the same weather.
  run.skies = createSkies(atlas, input.weather);
  run.weatherAt = (region, day = run.day) => skyOn(run.skies, region, dateOf(day));
  // (Today's, kept by region for the day: the evening asks it of every formation, and the date's sums are not small.)
  let skyDay = -1;
  let skyFor = null;
  let skyKept = null;
  run.sky = (region) => {
    if (skyDay !== run.day || skyFor !== run.skies) {
      skyDay = run.day;
      skyFor = run.skies;
      skyKept = new Map();
    }
    let sky = skyKept.get(region);
    if (sky === undefined) {
      sky = run.weatherAt(region, run.day);
      skyKept.set(region, sky);
    }
    return sky;
  };
  run.grounded = (region) => !(run.weatherAt(region, run.day).air > 0);
  // The water the scenario lets freeze, and the crossings of it that are frozen today (conditions.js iceOf): walked
  // over in winter, at ICE_SPEED (march.js).
  run.ice = run.skies ? iceOf(atlas, input.weather?.freezing) : null;
  let iceDay = -1;
  let iceList = [];
  run.iceToday = run.ice ? () => {
    if (iceDay !== run.day) {
      iceDay = run.day;
      const frozen = run.ice.waters.map((water) => frozenOn(run.skies, water, dateOf(run.day)));
      iceList = run.ice.crossings.filter((crossing) => frozen[crossing.water]);
    }
    return iceList;
  } : null;
  // What the weather took of each country's formations, in strength (also counted in its losses).
  run.attrition = new Map();

  // The towns of each region: the place a taker makes for, and the names an event can say. (Which region each
  // town lies in is found once for a list of towns on a map, and kept with the map: a commander's copies of a
  // run are given the same list.)
  const towns = new Map();
  run.cityRegions = new Uint8Array(atlas.regions.length);
  const cityList = list(input.cities);
  if (!atlas.townRegions) atlas.townRegions = new WeakMap();
  let cityAt = atlas.townRegions.get(cityList);
  if (!cityAt) {
    cityAt = cityList.map((city) => atlas.regionAt(Number(city?.lng), Number(city?.lat)));
    atlas.townRegions.set(cityList, cityAt);
  }
  for (let index = 0; index < cityList.length; index += 1) {
    const city = cityList[index];
    const region = cityAt[index];
    const name = clean(city?.name);
    if (region < 0 || !name) continue;
    run.cityRegions[region] = 1;
    if (!towns.has(region)) towns.set(region, []);
    towns.get(region).push({ name, lng: Number(city.lng), lat: Number(city.lat), weight: (Number(city.population) || 0) + (city.capital ? 1e12 : 0), capital: city.capital === true });
  }
  for (const found of towns.values()) found.sort((one, other) => other.weight - one.weight || (one.name < other.name ? -1 : 1));
  run.anyCity = towns.size > 0;
  run.townOf = atlas.regions.map((region) => {
    const first = towns.get(region.index)?.[0];
    return first ? [first.lng, first.lat] : null;
  });
  run.townsOf = (region) => (towns.get(region) ?? []).slice(0, 3).map((town) => town.name);
  run.capitalIn = (region) => (towns.get(region) ?? []).some((town) => town.capital);
  // What a region is called wherever anybody is told of it (atlas.js regionNamer): never its id. Its lands are those of
  // the world's records as the period begins, the same for a run gone on with from a checkpoint.
  run.regionName = regionNamer(atlas, { townIn: (region) => towns.get(region)?.[0]?.name ?? "", landOf: (region) => run.holders.land(region) || run.holders.holder(region) });

  // The ground: who holds each region in the records, with what has been taken inside them (ground.js).
  if (was) run.holders.resume(was.holders);
  // (A copy of the war trying a plan is made on the war's tree as it stands, `input.groundState`: planner.js.)
  run.ground = was
    ? createGround(atlas, run.holders, { resume: was.ground, daily: run.fidelity !== TRIAL_FIDELITY })
    : createGround(atlas, run.holders, { clock: stored.clock, tree: stored.tree, claims: stored.claims, bases: stored.bases, state: input.groundState ?? null, daily: run.fidelity !== TRIAL_FIDELITY });
  // The run's formations in the engine's core, a row each, kept across its days (store.js): what every part of the day
  // worked out in the core reads of them.
  run.store = createStore();
  // Each town with who holds the ground it stands on, to tell the day that changes.
  for (const [region, found] of towns) for (const town of found) town.holder = run.ground.holderAt(town.lng, town.lat, region);
  run.townsIn = (region) => towns.get(region) ?? [];
  // The region a country's capital is in: the town the game names, else one marked a capital on its lawful land. -1 where none is known.
  const seats = new Map();
  run.capitalRegionOf = (name) => {
    const key = nameKey(name);
    if (seats.has(key)) return seats.get(key);
    const said = typeof input.capitalOf === "function" ? nameKey(input.capitalOf(name)) : "";
    let seat = -1;
    for (const [region, found] of towns) {
      if (seat >= 0) break;
      if (found.some((town) => (said ? nameKey(town.name) === said : town.capital && nameKey(run.holders.sovereign(region)) === key))) seat = region;
    }
    seats.set(key, seat);
    return seat;
  };

  // A line still being built stands from the day it is done.
  const daysSince = typeof input.daysSince === "function" ? input.daysSince : null;
  const readyOn = new Map(run.lines.map((line) => {
    if (!line.building || !daysSince) return [line, 0];
    const worked = Number(daysSince(line.building.since));
    return [line, Number.isFinite(worked) ? Math.max(0, line.building.days - worked) : 0];
  }));
  run.standing = (line) => run.day >= readyOn.get(line);
  run.stretchPlace = (line, stretch) => placeOnLine(line, (stretch + 0.5) * STRETCH_KM, atlas.measure);
  run.stretchRegion = (line, stretch) => {
    if (!line.regions) line.regions = new Int32Array(line.count).fill(-2);
    if (line.regions[stretch] === -2) {
      const place = run.stretchPlace(line, stretch);
      line.regions[stretch] = atlas.regionAt(place[0], place[1]);
    }
    return line.regions[stretch];
  };

  const qualityOf = typeof input.qualityOf === "function" ? input.qualityOf : () => 1;
  const figuresOf = typeof input.figuresOf === "function" ? input.figuresOf : () => ORDINARY;
  // (The scenario's troop types, as data: a copy of the war is handed them as they are. planner.js)
  const unitTypes = troopTypesOf(input.unitTypes);
  run.unitTypes = unitTypes;
  const menLeft = typeof input.menLeft === "function" ? input.menLeft : () => Infinity;
  const edgeOf = typeof input.edgeOf === "function" ? (owner) => readEdge(input.edgeOf(owner)) : () => readEdge(null);

  run.say = (entry) => run.log.push({ day: run.day, date: dateOf(run.day), ...entry });

  // What a formation fights and marches with, by its troop type (or none), its country's quality and its edge.
  const figuresFor = (formation) => {
    const type = troopTypeOf(unitTypes, formation.unitType);
    const figures = type ? troopFigures(type) : figuresOf(formation) ?? ORDINARY;
    const quality = Number(qualityOf(formation.owner));
    const ground = Number(figures.ground);
    const edge = edgeOf(formation.owner);
    return {
      quality: (quality > 0 ? quality : 1) * edge.power,
      attack: Number(figures.attack) > 0 ? Number(figures.attack) : 1,
      toughness: (Number(figures.toughness) > 0 ? Number(figures.toughness) : 1) * edge.power,
      speed: (Number(figures.speed) > 0 ? Number(figures.speed) : 1) * edge.pace,
      // (How fast it is brought back up to strength, against an ordinary formation's: its country's edge, tilt.js.)
      mend: edge.mend,
      // How broad the ground it takes is, against an ordinary formation's: its troop type's (taking.js); 0 takes none.
      brush: Number.isFinite(ground) && ground >= 0 ? ground : 1,
    };
  };
  const enlist = (formation) => {
    const troop = {
      ...formation,
      at: run.troops.length,
      key: nameKey(formation.owner),
      // (`placed`: the regions a copy's formations are known to stand in, by their ids. planner.js)
      region: input.placed?.get(formation.id) ?? formationRegion(atlas, formation),
      ...figuresFor(formation),
      mode: modeOf(formation),
      orderId: formation.order,
      out: formation.state === "falling-back",
      gone: false,
      fate: "",
      task: null,
      route: null,
      routeGoal: null,
      leg: 0,
      refuge: null,
      sweepGoal: null,
      // The enemy formation it is going for (tasks.js preyFor): kept from day to day while he stands there.
      quarry: null,
      // Its place round him among those that go for him with it (tasks.js formUp).
      post: null,
      // The errand off its way it is on, under a player's order (intent.js), and the days it has been held in contact.
      detour: null,
      held: 0,
      // Where it set out from under the order it is under, for how far it has come with its group (intent.js).
      setOut: null,
      fromLng: formation.lng,
      fromLat: formation.lat,
      fromRegion: -1,
      wall: null,
      barred: null,
      home: null,
      drive: null,
      line: null,
      lineLevel: 0,
      stand: false,
      feed: 1,
      seaFed: false,
      moved: 0,
      forced: false,
      // Whether it marched with the enemy about it today (march.js wary).
      wary: false,
      fought: false,
      pinned: false,
      stuck: "",
      pairs: 0,
      quiet: 0,
      // Whether it is squeezed or shut in a pocket this morning, and the days it has been in one (pockets.js).
      cornered: "",
      // (A war fought without fatigue: nobody is tired, whatever it was.)
      ...(input.fatigue === false ? { tired: 0 } : {}),
      pocket: Number(formation.pocket) || 0,
      // (Where it came ashore from the sea, while nothing reaches it by land: naval.js supplyOverBeach.)
      beach: formation.beach ?? "",
    };
    run.troops.push(troop);
    return troop;
  };
  let mobilized = stored;
  if (!was) for (const army of stored.armies) {
    if (!army.reinforce) continue;
    const atWar = foe => run.warRelations.hostile(army.owner, foe);
    mobilized = recoverFront(mobilized, army, atWar);
    if (mobilized.formations.some(f => f.awaiting && f.owner === army.owner))
      mobilized = receiveDrafts(mobilized, army, { date: dateOf(0), atWar });
  }
  for (const formation of mobilized.formations) enlist(formation);
  const byId = new Map(run.troops.map((troop) => [troop.id, troop]));
  for (const order of mobilized.orders) {
    // (One that does not march, under an order that sends it anywhere from before that was the rule, leaves it: state.js
    // marches. An order left with none under it is closed the first morning: tasks.js.)
    const away = sendsAway(order);
    for (const id of order.units) {
      const troop = byId.get(id);
      if (troop && troop.orderId === order.id && away && !marches(troop)) troop.orderId = "";
    }
    const troops = order.units.map((id) => byId.get(id)).filter((troop) => troop && troop.orderId === order.id);
    run.orders.push({ ...order, troops });
    if (order.stand) for (const troop of troops) troop.stand = true;
  }
  // The fleets, and those aboard them (naval.js).
  const seaWorthOf = typeof input.seaWorthOf === "function" ? input.seaWorthOf : () => 1;
  // (What each fleet can do is its unit type's, and merchant shipping the scenario's: runtime/unitTypeSets.js armsOf.)
  run.merchant = normalizeShipping(input.shipping) ?? PLAIN_SHIPPING;
  enlistFleets(run, stored, { unitTypes: input.unitTypes, qualityOf: (owner) => seaWorthOf(owner), daysSince: input.daysSince });
  // What a country can carry by sea is its transports' where the game keeps navies, its shipping where it does not.
  run.seaWorthOf = seaWorthOf;
  run.naviesKept = input.navies === true;
  // The wings of the air forces, at their airfields and on their carriers (airWar.js), each as good as its country's
  // aircraft are (`airOf`: 0 for a country with no air force: its wings fly as an ordinary country's).
  // (And the formations a player asked flown in, as time passes: air.js dropTroops.)
  run.drops = list(stored.drops);
  // (And the strikes from outside the countries' own forces, a mod's, waiting for their day, with any the caller hands
  // this run (`strikes`): strikeOrders.js, carried out by strikeFire.js each morning.)
  enlistStrikes(run, Array.isArray(input.waitingStrikes) ? input.waitingStrikes : stored.strikes, input.strikes);
  // (The minefields on the sea lanes: mines.js.)
  run.mines = list(stored.mines).map((field) => ({ ...field }));
  enlistAir(run, stored, { qualityOf: typeof input.airOf === "function" ? (owner) => Number(input.airOf(owner)) || 1 : null, daysSince: input.daysSince, airfields: input.airfields });
  resumeFlights(run);
  // Update from base figures, never yesterday's adjusted strength. Keep
  // every destination, order, casualty and day of mobilisation in place.
  run.refreshReadiness = changed => {
    for (const troop of run.troops) {
      if (changed.has(troop.key)) troop.quality = figuresFor(troop).quality;
    }
    for (const ship of run.fleets) {
      if (!changed.has(ship.key)) continue;
      const quality = Number(seaWorthOf(ship.owner));
      ship.quality = quality > 0 ? quality : 1;
    }
    for (const wing of run.wings) {
      if (changed.has(wing.key)) wing.quality = run.airQualityOf(wing.owner);
    }
  };
  // The parts of formations that wait to step off (deploy.js), each on the day of this run its date falls on.
  // What each staff last did (staff.js), by its country's name as compared: { owner, looked, foes, struck, mobilised },
  // each date as the run's day it was (below its first day for one before the run; -Infinity where the date cannot be
  // counted), and the date as it was written, kept where the run changes nothing of it.
  const dayOfDate = (date) => {
    const worked = date && daysSince ? Number(daysSince(date)) : NaN;
    return Number.isFinite(worked) ? -worked : -Infinity;
  };
  // The day of the run a date falls on (below its first day for one before the run), NaN where it cannot be counted: how
  // old an order is (front.js watchStalls).
  run.dayOfDate = (date) => {
    const worked = date && daysSince ? Number(daysSince(date)) : NaN;
    return Number.isFinite(worked) ? -worked : NaN;
  };
  run.staffs = new Map(stored.staffs.map((entry) => [nameKey(entry.owner), {
    owner: entry.owner,
    looked: dayOfDate(entry.looked),
    lookedDate: entry.looked,
    foes: entry.foes,
    struck: entry.struck,
    mobilised: dayOfDate(entry.mobilised),
    mobilisedDate: entry.mobilised ?? "",
    ...(entry.last ? { last: { ...entry.last } } : {}),
    // (The joint plan its commander gave, standing until it next looks: jointStaff.js. Its region kept by its id.)
    ...(entry.joint ? { joint: { plan: entry.joint.plan, at: atlas.indexOf.get(entry.joint.at) ?? -1 } } : {}),
  }]));
  // (A copy of the war trying a plan is told how many of its days off each is, `after`: planner.js.)
  run.formationParts = stored.parts.map(({ due, after, ...part }) => {
    const worked = Number.isFinite(after) ? -after : daysSince && due ? Number(daysSince(due)) : 0;
    return { ...part, day: Number.isFinite(worked) ? Math.max(0, -worked) : 0 };
  });

  // ---- what the caller and the staffs may do on a day ------------------------------------

  // An order given during the run: the formations it names leave whatever they were under. (Those that do not march are
  // left out of an order that sends them anywhere, as withOrder leaves them: state.js marches.)
  run.give = (given) => {
    const owner = clean(given?.owner);
    const wanted = new Set(list(given?.units));
    const army = clean(given?.army);
    const away = sendsAway(given);
    const troops = run.troops.filter((troop) => !troop.gone && troop.key === nameKey(owner) && (wanted.has(troop.id) || (army && troop.army === army)) && (!away || marches(troop)));
    if (troops.length === 0) return null;
    const record = orderRecord({ ...given, owner: troops[0].owner, id: `o${mint ? mint("o", troops[0].owner) : run.next}`, units: troops.map((troop) => troop.id), issued: given?.issued || dateOf(run.day), state: "standing", reason: "", closed: "" });
    if (!record) return null;
    if (!mint) run.next += 1;
    markArmyCommand(record, run.troops);
    const left = new Set(troops.map((troop) => troop.orderId).filter(Boolean));
    for (const troop of troops) {
      troop.orderId = record.id;
      delete troop.awaiting;
      troop.stand = record.stand;
      troop.route = null;
      troop.sweepGoal = null;
      // (Under it they are in the mode it calls for: to take is to conquer, to attack is to attack, to hold is to defend.)
      troop.mode = modeForOrder(record.kind, troop.mode);
    }
    for (const other of run.orders) {
      if (!left.has(other.id) || (other.state !== "standing" && other.state !== "under-way")) continue;
      other.troops = other.troops.filter((troop) => troop.orderId === other.id);
      if (other.troops.length > 0) {
        const updated = supersedeCommand(other, record);
        if (updated !== other) other.commands = updated.commands;
        continue;
      }
      other.state = "stopped";
      other.reason = ORDER_REASON_TEXTS.superseded;
      other.closed = dateOf(run.day);
    }
    const order = { ...record, troops };
    run.orders.push(order);
    run.wake(owner);
    return order;
  };
  // Formations put in a mode during the run (state.js MODES). One under an order its new mode does not fit leaves it.
  run.setMode = (owner, units, mode) => {
    if (!MODES.includes(mode)) return 0;
    const wanted = new Set(list(units));
    const kinds = new Map(run.orders.map((order) => [order.id, order.kind]));
    let changed = 0;
    for (const troop of run.troops) {
      if (troop.gone || troop.key !== nameKey(owner) || !wanted.has(troop.id) || troop.mode === mode) continue;
      troop.mode = mode;
      if (troop.orderId && !modeFitsOrder(mode, kinds.get(troop.orderId))) troop.orderId = "";
      changed += 1;
    }
    if (changed > 0) run.wake(owner);
    return changed;
  };
  // A fleet raised during the run, an order given a country's fleets, and ships laid down in its yards (naval.js).
  run.raiseFleet = (given) => raiseFleet(run, given);
  run.orderFleets = (owner, fleets, given) => orderFleets(run, owner, fleets, given);
  run.layDown = (owner, count, given) => layDown(run, owner, count, given);
  run.landTroops = (owner, given) => landTroops(run, owner, given);
  // (And its wings sent, and formations flown: air.js.)
  run.sendWings = (owner, given) => sendWings(run, owner, given);
  run.rebaseWing = (wing, given) => rebaseWing(run, wing, given);
  run.layDownWings = (owner, count, given) => layDownWings(run, owner, count, given);
  run.flyTo = (owner, given) => flyTo(run, owner, given);
  // A formation raised during the run.
  const receiving = reinforcingArmies(run.armies);
  run.raise = (given, destination = null) => {
    const record = formationRecord({ stock: 0, ...given, id: `f${mint ? mint("f", given?.owner) : run.next}` });
    if (!record) return null;
    if (!mint) run.next += 1;
    // An explicit choice belongs to the batch. If its army disbands, keep
    // the troops at home rather than diverting them to another army.
    if (!record.army && destination !== "reserve") record.army = destination
      ? run.armies.find(a => a.id === destination && nameKey(a.owner) === nameKey(record.owner))?.id ?? ""
      : receiving.get(nameKey(record.owner)) ?? "";
    if (!record.army && !record.order && destination === "" && marches(record)) record.awaiting = true;
    const army = record.army && !record.order && run.armies.find(a => a.id === record.army && nameKey(a.owner) === nameKey(record.owner));
    const command = army && armyCommand({ orders: run.orders, formations: run.troops }, army);
    const mode = command && enlistUnder(command.order, command.body, record, foe => foe
      ? run.relations.hostile(record.owner, foe) : run.relations.fights(record.owner));
    const troop = enlist(mode ? { ...record, order: command.order.id, mode } : record);
    if (mode) {
      troop.stand = command.order.stand;
      command.order.troops.push(troop);
      run.wake(troop.owner);
    }
    byId.set(troop.id, troop);
    raisedToday.add(troop);
    return troop;
  };
  // The wars as they now stand (a war begun, joined, ended or stilled during the run).
  run.setWars = (wars) => {
    const before = run.relations;
    run.wars = wars;
    run.relations = relationsOf({ wars, access: input.access, kinOf: input.kinOf, incursion, incursionFoes, incursionStamp });
    // (Whoever it changes the enemies of is woken today: markIdle.)
    const seen = new Set();
    for (const troop of run.troops) {
      if (troop.gone || seen.has(troop.key)) continue;
      seen.add(troop.key);
      if (before.enemiesOf(troop.key).sort().join("|") !== run.relations.enemiesOf(troop.key).sort().join("|")) run.wake(troop.key);
    }
    const warsBefore = run.warRelations;
    run.warRelations = relationsOf({ wars, access: input.access, kinOf: input.kinOf });
    standDownAfterWar(run, warsBefore);
    run.networksStale = true;
  };
  // The incursions made today, read each morning before the staffs look and again before the day's tasks (the
  // orders they gave count too: tasks.js assignTasks), by the one rule (parties.js): every formation that is
  // conquering or attacking, and is not leaving, makes one on each country at peace with its owner on whose ground
  // it stands without leave, and on each its order sends it against. An order keeps, from the first morning any of
  // its formations is conquering or attacking under it, the countries it sends them against (`against`: parties.js
  // incursionsOf), so that the ground it takes on the way does not end it. While it lasts, the incursion's two are
  // hostile on the ground. Once its formations are done with it (back home, in a peaceful mode, the order done or
  // stopped), they are at peace again, and what was taken stays taken.
  run.markIncursions = () => {
    incursionPairs.clear();
    incursionsRead += 1;
    foesKept = null;
    const found = activeIncursions(run, {
      remember: true,
      stop: (order, atWar) => closeOrder(run, order, "stopped", atWar ? ORDER_REASON_TEXTS.calledOff : ORDER_REASON_TEXTS.warOver),
    });
    // A country an incursion is made on, whose troops go after those making it onto their own country's ground, is
    // defending itself: that is the first incursion's, and no second one (unless both began the same morning).
    for (const [key, { owner, name, regions }] of found) {
      const reverse = `${nameKey(name)}|${nameKey(owner)}`;
      const theirs = run.incursionLog.get(reverse);
      const mine = run.incursionLog.get(key);
      if (found.has(reverse) && theirs && (!mine || theirs.day < mine.day)) continue;
      incursionPairs.add(key);
      let entry = mine;
      if (!entry) {
        entry = { by: owner, on: name, day: run.day, date: dateOf(run.day), regions: new Set() };
        run.incursionLog.set(key, entry);
      }
      for (const region of regions) entry.regions.add(region);
    }
    incursionsRead += 1;
  };
  // The countries making an incursion on a country today (by their names as compared), for its staff (staff.js).
  run.incursionsOn = (name) => {
    const key = nameKey(name);
    const by = [];
    for (const pair of incursionPairs) {
      const [one, other] = pair.split("|");
      if (other === key) by.push(one);
    }
    return by.sort();
  };
  // Ground the story itself moved (an annexation, a treaty): it is so from this day. (`keep`: the ground others hold
  // in it stays theirs: one holder's part of a region was handed over, not the region: director.js.)
  run.setHolder = (regionId, { land, group, keep = false } = {}) => {
    const region = atlas.indexOf.get(clean(regionId));
    if (region === undefined) return;
    const before = run.holders.holder(region);
    if (land !== undefined) run.holders.setLand(region, land);
    if (group !== undefined) run.holders.setGroup(region, group);
    if (nameKey(run.holders.holder(region)) === nameKey(before)) return;
    run.wake(before);
    run.wake(run.holders.holder(region));
    // (Handed over, not fought for: where it goes to one who was beside its old holder the line stands.)
    if (!run.relations.together(before, run.holders.holder(region))) run.level[region] = 0;
    // (The records say whose it is now: what troops had taken of it is let go. A part of a country at war with neither
    // is its own still: taking.js bystanderTo.)
    if (!keep) run.ground.drop(region, bystanderTo(run.relations, [before, run.holders.holder(region)]));
    run.ground.touch(region);
    run.cutOff.delete(region);
    run.networksStale = true;
  };

  // ---- formations with nothing to do ---------------------------------------------------------

  // "make 4 true when those troops dont have orders" (the owner, 2026-11-28): a formation under no order with no enemy
  // near it has nothing to do but stand, and is given a light day. Each morning, once the staffs have looked and the
  // day's levies are in, one is idle (`troop.idle`) when
  //   it is under no order that stands, on no errand, not falling back and not sent by the story (director.js)
  //   it stands on land, and was not raised today
  //   no formation of anybody it is hostile to stands within IDLE_WAKE_OF_SEEK of SEEK_KM of it (a country no war and
  //   no incursion sets against anybody has nobody near it to fear)
  //   nothing today woke its country: a war begun, joined or ended that changes whom it fights, a call-up, an order or
  //   a change of mode given it (the story's, a staff's, a player's), ground of its handed over (run.wake)
  // An idle formation is not marched (it stands where it is), looks for nobody to go for, and is no party to the day's
  // fighting (combat.js): none of the enemy can come within contact of it by evening from beyond where it looks, and
  // one that does is found by the enemy's own looking. Supply, digging in, rest and replacements are its as anybody's.
  // So what it does is what it would have done: the day is the same day, only quicker.
  const awake = new Set();
  run.wake = (name) => {
    const key = nameKey(name);
    if (key) awake.add(key);
  };
  const raisedToday = new Set();
  const markIdle = () => {
    const live = new Set();
    for (const order of run.orders) if (order.state === "standing" || order.state === "under-way") live.add(order.id);
    const wake = IDLE_WAKE_OF_SEEK * SEEK_KM[era];
    // (Each country's foes, and where their formations stand, filed once a morning for those that have any.)
    const foesOf = new Map();
    const filedOf = new Map();
    const foesNear = (troop) => {
      let foes = foesOf.get(troop.key);
      if (!foes) {
        foes = new Set(run.relations.foesOf(troop.owner));
        foesOf.set(troop.key, foes);
      }
      if (foes.size === 0) return false;
      const filedKey = [...foes].sort().join("|");
      let filed = filedOf.get(filedKey);
      if (!filed) {
        filed = sheetOf(atlas.measure);
        for (const other of run.troops) if (!other.gone && foes.has(other.key) && Number.isFinite(other.lng) && Number.isFinite(other.lat)) filed.add(other);
        filedOf.set(filedKey, filed);
      }
      for (const other of filed.near(troop.lng, troop.lat, wake)) {
        if (!other.gone && kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure) <= wake) return true;
      }
      return false;
    };
    let count = 0;
    for (const troop of run.troops) {
      troop.idle = false;
      if (troop.gone || troop.region < 0 || troop.out || troop.drive || troop.detour || raisedToday.has(troop)) continue;
      if (troop.orderId && live.has(troop.orderId)) continue;
      if (awake.has(troop.key) || foesNear(troop)) continue;
      troop.idle = true;
      count += 1;
    }
    run.idleCount = count;
    awake.clear();
    raisedToday.clear();
  };

  // ---- calling up -----------------------------------------------------------------------------

  const worked = (since) => {
    const days = daysSince ? Number(daysSince(since)) : 0;
    return Number.isFinite(days) ? days : 0;
  };
  // (One that carries no date yet, as begin.js makes an army up with, begins on the run's first day, and is dated so.)
  run.callups = stored.callups.map((callup) => (callup.since ? { ...callup, began: -worked(callup.since) } : { ...callup, since: dateOf(0), began: 0 }));
  // (A run that is not told how big a country's army may be has nothing more to call up.)
  const fieldable = typeof input.armySizeOf === "function" ? input.armySizeOf : () => 0;
  // The formations a country's people can still give: the men it can call on, less those it has called on this run,
  // a formation's worth each, less those already coming.
  const comingOf = (key) => run.callups.reduce((count, callup) => count + (nameKey(callup.owner) === key ? callup.want - callup.raised : 0), 0);
  const peopleGive = (owner, coming) => Math.floor(Math.max(0, (Number(menLeft(owner)) - (run.drawn.get(nameKey(owner))?.men ?? 0)) / MEN_PER_FORMATION[era] - coming));
  // How many more formations a country could still call up: all it can field, less those under arms and those coming,
  // and never more than its people can give.
  run.reserveOf = (owner) => {
    const key = nameKey(owner);
    const under = run.troops.reduce((count, troop) => count + (!troop.gone && troop.key === key ? 1 : 0), 0);
    const coming = comingOf(key);
    return Math.max(0, Math.min(Math.floor(Number(fieldable(owner)) - under - coming), peopleGive(owner, coming)));
  };
  // All a country can field (muster.js armySizeOf of its weight), and how many it has under arms and coming: what a
  // staff's call-up by need is measured against (staff.js mobilise).
  run.armySizeOf = (owner) => Math.max(0, Number(fieldable(owner)) || 0);
  run.underArmsOf = (owner) => {
    const key = nameKey(owner);
    return run.troops.reduce((count, troop) => count + (!troop.gone && troop.key === key ? 1 : 0), 0) + comingOf(key);
  };
  // A country calls up so many formations more, from today: as many of them as it has left to call. Returns how many.
  // The most formations one call-up of the story's asks for at once (four times the 200 it was, with the armies: muster.js FORMATIONS_PER_POINT).
  const FORMATIONS_MOST_CALLED = 800;
  // (The story's call-up, storyOrders.js: `near`, a place to form up nearest; `beyond`, as many as its people can
  // give, past the army it keeps in peace. "all" is Infinity: every man it can still call on. `unitType`, a troop
  // type they are all to be of, by its id or its name: one the country may not field, or no troop type of the
  // scenario's, calls up nobody.)
  run.callUp = (owner, count, { near = null, beyond = false, unitType = "", destination = "" } = {}) => {
    const key = nameKey(owner);
    if (destination && destination !== "reserve" && !run.armies.some(a => a.id === destination && nameKey(a.owner) === key)) return 0;
    const type = unitType ? troopTypeOf(fieldableTypes(unitTypes, owner), unitType) : null;
    if (unitType && !type) return 0;
    const people = peopleGive(owner, comingOf(key));
    const room = beyond ? Math.min(FORMATIONS_MOST_CALLED, people) : run.reserveOf(owner);
    const asked = count === Infinity ? room : Math.round(Number(count) || 0);
    const more = Math.min(Math.max(0, asked), room);
    if (!(more > 0)) return 0;
    run.wake(owner);
    const typeId = type?.id ?? "";
    // (Men asked for again while an earlier call-up is still coming in are a call-up of their own, from today: added to
    // the earlier one they came in on its old days, most of them the next morning.)
    const known = run.callups.find((callup) => nameKey(callup.owner) === key && (callup.unitType ?? "") === typeId && callup.began === run.day &&
      samePosting(callup, destination, near));
    if (known) known.want += more;
    else run.callups.push({ owner: clean(owner), since: dateOf(run.day), want: more, raised: 0, began: run.day, ...(destination && { destination }), ...(typeId ? { unitType: typeId } : {}) });
    if (Array.isArray(near)) (known ?? run.callups[run.callups.length - 1]).near = near;
    return more;
  };
  // A call-up is a claim on men: what it still has to bring in is held to what its country's people can still give (the
  // men it can call on, less those it has called on this run, a formation's worth each: the first call-ups first), and
  // to a country that still holds ground to form up on (muster.js stationsOf). What cannot be met is given up, and said
  // (`call-up cut`, with how many and why), and a call-up with nothing more to come is over. Settled as the run is made
  // and every morning before the levies come in, so that a call-up never stands for men that will never come: what a
  // staff counts as coming (staff.js strengthOdds) and what is held back from replacements (evening) are real.
  const settleCallups = () => {
    if (run.callups.length === 0) return;
    const room = new Map();
    const grounds = new Map();
    for (const callup of run.callups) {
      const key = nameKey(callup.owner);
      if (!room.has(key)) room.set(key, Math.floor(Math.max(0, Number(menLeft(callup.owner)) - (run.drawn.get(key)?.men ?? 0)) / MEN_PER_FORMATION[era]));
      if (!grounds.has(key)) grounds.set(key, stationsOf(atlas, callup.owner, { cities: input.cities, holderOf: run.holders.holder }).length > 0);
      const owed = Math.max(0, callup.want - callup.raised);
      const met = grounds.get(key) ? Math.min(owed, room.get(key)) : 0;
      room.set(key, room.get(key) - met);
      if (met === owed) continue;
      callup.want = callup.raised + met;
      run.say({ k: "call-up cut", owner: callup.owner, count: owed - met, why: grounds.get(key) ? "people" : "ground" });
    }
    run.callups = run.callups.filter((callup) => callup.raised < callup.want);
  };
  settleCallups();
  // The day's levies: each call-up brings in what its country's mustering curve says has come by now, formed up in its
  // towns, each kept from standing on another's place (separation.js).
  const muster = () => {
    settleCallups();
    deliverStores(run);
    if (run.callups.length === 0) return;
    let room = run.factories ? rosterRoom(run.troops, FORMATIONS_MOST) : Infinity;
    const raised = new Set();
    for (const callup of run.callups) {
      const table = typeof input.musterOf === "function" ? input.musterOf(callup.owner)?.table : null;
      const due = Math.min(callup.want, Math.floor(callup.want * calledUp(table, run.day - callup.began) + 1e-9)) - callup.raised;
      if (!(due > 0)) continue;
      const key = nameKey(callup.owner);
      // (They form up in the country's bases: as many of its stations as its whole army, with those coming, fills.
      // Its formations counted once: in all, and in each region.)
      let under = 0;
      const inRegion = new Map();
      for (const troop of run.troops) {
        if (troop.gone || troop.key !== key) continue;
        under += 1;
        inRegion.set(troop.region, (inRegion.get(troop.region) ?? 0) + 1);
      }
      // (Where the story said, those of its towns nearest that place first.)
      const towns = stationsOf(atlas, callup.owner, { cities: input.cities, holderOf: run.holders.holder });
      if (Array.isArray(callup.near)) towns.sort((one, other) => kmBetween(one.lng, one.lat, callup.near[0], callup.near[1], atlas.measure) - kmBetween(other.lng, other.lat, callup.near[0], callup.near[1], atlas.measure) || one.region - other.region);
      // A chosen town is the anchor for this batch, independent of how
      // many divisions already serve elsewhere in the country.
      const stations = basesFor(towns, callup.near ? callup.want : under + callup.want - callup.raised);
      if (stations.length === 0) continue;
      // (Of the troop type it names, every one; else as the country's mix is, of its kinds and its own troop types.)
      const named = callup.unitType ? troopTypeOf(unitTypes, callup.unitType) : null;
      const makeup = named ? null : makeupOf(callup.want, era, typeof input.mixOf === "function" ? input.mixOf(callup.owner) : null, mixTypesOf(unitTypes, callup.owner));
      const standing = stations.map((station) => inRegion.get(station.region) ?? 0);
      const entry = run.drawn.get(key) ?? { owner: callup.owner, men: 0 };
      // (Each forms up at the next place of its base's spiral, muster.js stationPlace; where another stands there
      // already, it is kept apart from him once all have come in, below.)
      const standOn = (region) => nameKey(run.holders.holder(region)) === key;
      const stock = run.factories?.get(key)?.state;
      let came = 0;
      for (let turn = 0; turn < due && room > 0; turn += 1) {
        if (menLeft(callup.owner) - entry.men < MEN_PER_FORMATION[era]) break;
        const at = (callup.raised + came) % stations.length;
        const [lng, lat] = stationPlace(atlas, stations[at], standing[at], era, { standOn });
        standing[at] += 1;
        const { kind, unitType } = named ? { kind: named.base, unitType: named.id } : makeup[callup.raised + came];
        if (!canEquip(stock, kind)) break;
        const troop = run.raise({ owner: callup.owner, kind, ...(unitType ? { unitType } : {}), lng, lat, strength: FULL_STRENGTH, stock: STOCK_DAYS[era], mode: "station" }, callup.destination ?? "");
        if (!troop) break;
        room--;
        equip(stock, kind);
        raised.add(troop);
        entry.men += MEN_PER_FORMATION[era];
        came += 1;
      }
      if (came === 0) continue;
      run.drawn.set(key, entry);
      callup.raised += came;
      run.say({ k: "called-up", owner: callup.owner, count: came, left: callup.want - callup.raised });
    }
    run.callups = run.callups.filter((callup) => callup.raised < callup.want);
    // (Those who stood there before keep their places, and those come in stand apart from them.)
    if (raised.size > 0) keepRunApart(run, { fresh: raised });
  };

  // The formations a call-up still has to bring in, as muster will raise them: of the troop type it names, or of its
  // country's mix (makeupOf, the same makeup muster raises by), each fresh, at full strength and with its stock, with the
  // figures it will fight with (figuresFor). What a staff counts as coming (staff.js strengthOdds). (Made once for each
  // call-up as it then stands.)
  const comingKept = new WeakMap();
  run.coming = (callup) => {
    const stamp = `${callup.want}|${callup.raised}`;
    const kept = comingKept.get(callup);
    if (kept && kept.stamp === stamp) return kept.troops;
    const named = callup.unitType ? troopTypeOf(unitTypes, callup.unitType) : null;
    const makeup = named ? null : makeupOf(callup.want, era, typeof input.mixOf === "function" ? input.mixOf(callup.owner) : null, mixTypesOf(unitTypes, callup.owner));
    const troops = [];
    for (let at = callup.raised; at < callup.want; at += 1) {
      const { kind, unitType } = named ? { kind: named.base, unitType: named.id } : makeup[at];
      const formation = { owner: callup.owner, kind, ...(unitType ? { unitType } : {}) };
      troops.push({ ...formation, key: nameKey(callup.owner), ...figuresFor(formation), strength: FULL_STRENGTH, stock: STOCK_DAYS[era], tired: 0, gone: false, out: false, drive: null, cornered: "" });
    }
    comingKept.set(callup, { stamp, troops });
    return troops;
  };

  // ---- what the day's parts tell the run ---------------------------------------------------

  const ledger = (map, troop) => {
    let entry = map.get(troop.key);
    if (!entry) {
      entry = { owner: troop.owner, strength: 0, destroyed: 0, surrendered: 0 };
      map.set(troop.key, entry);
    }
    return entry;
  };
  // Keep the source alongside the actual loss. A country can be fighting
  // several wars. The diary and the service roll must agree on its cost.
  const opposed = (troop, by, points) => {
    if (!by || !(points > 0) || run.fidelity === TRIAL_FIDELITY) return;
    const entry = ledger(run.losses, troop);
    entry.against ??= new Map();
    const foe = nameKey(by);
    const war = run.relations.fought.find(row => row.sideA.includes(troop.key) && row.sideB.includes(foe)
      || row.sideB.includes(troop.key) && row.sideA.includes(foe));
    const key = JSON.stringify([war?.id ?? "", foe]);
    let row = entry.against.get(key);
    if (!row) {
      row = { owner: by, ...(war?.id && { warId: war.id }), strength: 0 };
      entry.against.set(key, row);
    }
    row.strength += points;
  };
  // Strength lost. One worn to nothing is gone.
  run.lose = (troop, points, by = "") => {
    if (troop.gone || !(points > 0)) return;
    const lost = Math.min(troop.strength, points);
    opposed(troop, by, troop.strength - lost <= GONE_AT ? troop.strength : lost);
    troop.strength -= lost;
    ledger(run.losses, troop).strength += lost;
    // With no supply reaching it and nowhere to go it is made prisoner; else it is destroyed in the field.
    if (troop.strength <= GONE_AT) run.finish(troop, troop.feed > 0 ? "destroyed" : "surrendered");
    else run.store.place(troop);
  };
  // What a day's toll took of a formation, as the engine's core worked it out of run.lose's sums (fight.rs take_toll):
  // what it lost, in the ledger, and its end where it came to one ("destroyed" or "surrendered", else "").
  run.took = (troop, lost, fate) => {
    troop.strength -= lost;
    ledger(run.losses, troop).strength += lost;
    if (fate) run.finish(troop, fate);
    else run.store.place(troop);
  };
  // Which side takes a surrender, within three times the distance of contact.
  run.captorOf = (troop) => {
    if (troop.region < 0) return "";
    const reach = 3 * CONTACT_KM[era];
    let best = "", nearest = reach;
    for (const region of atlas.regionsNear(troop.lng, troop.lat, reach)) {
      for (const other of run.byRegion.get(region) ?? []) {
        if (other.gone || !run.relations.hostile(troop.owner, other.owner)) continue;
        const km = kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure);
        if (km <= nearest) {
          nearest = km;
          best = other.owner;
        }
      }
    }
    return best;
  };
  // A formation is no more: destroyed, or surrendered. What was left of it is lost with it.
  run.finish = (troop, fate, by = "") => {
    if (troop.gone) return;
    opposed(troop, by, troop.strength);
    troop.gone = true;
    troop.fate = fate;
    ledger(run.losses, troop)[fate] += 1;
    ledger(run.losses, troop).strength += troop.strength;
    troop.strength = 0;
    run.store.place(troop);
    run.say({ k: fate, id: troop.id, owner: troop.owner, at: troop.region });
  };
  // A formation that went onto ground it had no leave to be on: told once for each country it does it to.
  run.entered = (troop, region) => {
    const holder = run.holders.holder(region);
    // Crossing another district on a checked way out of the same host
    // country is not a new entry. Any other country is still reported.
    if (troop.task?.leaving && troop.task.leaving === nameKey(holder)) return;
    if (!holder || run.relations.mayEnter(troop.owner, holder) || run.relations.mayEnter(troop.owner, run.holders.land(region))) return;
    const key = `${troop.key}|${nameKey(holder)}`;
    if (run.trespassed.has(key)) return;
    run.trespassed.add(key);
    run.incidents.push({ day: run.day, date: dateOf(run.day), owner: troop.owner, on: holder, regionId: atlas.regions[region].id, name: atlas.regions[region].name });
  };
  // A day's fight between two formations, kept by the place it was at: the region of the one attacked.
  run.noteFight = (pair, onA, onB) => {
    opposed(pair.a, pair.b.owner, onA);
    opposed(pair.b, pair.a.owner, onB);
    const region = pair.aWants && !pair.bWants ? pair.b.region : pair.bWants && !pair.aWants ? pair.a.region : pair.b.region;
    let battle = run.openBattles.get(region);
    if (!battle || battle.to < run.day - 1) {
      battle = { region, regionId: atlas.regions[region]?.id ?? "", name: run.regionName(region), towns: region >= 0 ? run.townsOf(region) : [], from: run.day, to: run.day, fromDate: dateOf(run.day), toDate: dateOf(run.day), sides: new Map() };
      run.openBattles.set(region, battle);
      run.battles.push(battle);
    }
    battle.to = run.day;
    battle.toDate = dateOf(run.day);
    for (const [troop, lost, pressed] of [[pair.a, onA, pair.aWants], [pair.b, onB, pair.bWants]]) {
      let side = battle.sides.get(troop.key);
      if (!side) {
        side = { owner: troop.owner, lost: 0, formations: new Set(), attacked: false };
        battle.sides.set(troop.key, side);
      }
      side.lost += lost;
      side.formations.add(troop.id);
      if (pressed) side.attacked = true;
    }
  };

  // (`whole`: the morning, when the run's store of its formations is written whole from them, store.js; through the day
  // the store is kept as the day moves them, and written only where the list has grown.)
  const index = (whole = false) => {
    run.byRegion = new Map();
    for (const troop of run.troops) {
      if (troop.gone || troop.region < 0) continue;
      const here = run.byRegion.get(troop.region);
      if (here) here.push(troop);
      else run.byRegion.set(troop.region, [troop]);
    }
    // (And by the square of the map each stands in, for asking who is near a place: the formations handed to the core
    // and filed there, nearby.js.)
    run.nearby?.release?.();
    run.nearby = fileForces(run, null, whole);
  };

  const evening = () => {
    // (The men each country's call-ups still to come have claimed: asked once a country.)
    const claims = new Map();
    const claimed = (key) => {
      let men = claims.get(key);
      if (men === undefined) {
        men = comingOf(key) * MEN_PER_FORMATION[era];
        claims.set(key, men);
      }
      return men;
    };
    // (Whose countries are at war today, or in an incursion: asked once a country.)
    const warring = new Map();
    const atWar = (troop) => {
      let found = warring.get(troop.key);
      if (found === undefined) {
        found = run.relations.foesOf(troop.owner).length > 0;
        warring.set(troop.key, found);
      }
      return found;
    };
    for (const troop of run.troops) {
      if (troop.gone) continue;
      const still = troop.moved <= 2;
      // Field works: dug where it stands still and is not under fire, lost where it leaves them.
      if (!still) troop.works = 0;
      else if (!troop.fought && !troop.out && troop.task.kind === "stand") troop.works = dug(troop.works, era, worksMostOf(troop.mode));
      if (troop.fought) troop.quiet = 0;
      else troop.quiet += 1;
      // What the day did to how tired it is: marching, attacking, defending, or resting, in its weather (conditions.js).
      const sky = run.sky(troop.region);
      // (Advancing: it marched with the enemy about it, or fought where he is about. march.js wary)
      // (Not in a war fought without fatigue: input.fatigue.)
      if (tiring) tireDay(troop, era, troop.wary || (troop.fought && troop.region >= 0 && run.danger.get(troop.key)?.[troop.region] === 1), sky);
      // And what its cold or heat took of it, out in the field in a war (conditions.js weatherLossOf): not stationed in
      // its base or standing at ease, and not at peace, when it is under a roof.
      const sheltered = troop.mode === "station" || (troop.mode === "ease" && still);
      const weathered = wearing && sky.cold + sky.heat > 0 && !sheltered && atWar(troop) ? weatherLossOf(troop, sky, era) : 0;
      if (weathered > 0) {
        const entry = run.attrition.get(troop.key) ?? run.attrition.set(troop.key, { owner: troop.owner, strength: 0 }).get(troop.key);
        entry.strength += Math.min(troop.strength, weathered);
        run.lose(troop, weathered);
        if (troop.gone) continue;
      }
      // Replacements reach one at rest where supply does; and, a little, one in a fight, from its country's reserves,
      // where supply reaches it at all: each by its edge's `mend` (the difficulty's, put on it as it was enlisted). (Of
      // the men its call-ups have not claimed: settleCallups.)
      const replace = !troop.fought && still && troop.feed >= 0.5 ? REPLACE_PER_DAY * troop.mend * troop.feed : troop.fought && !troop.out && troop.feed > 0 ? REPLACE_IN_FIGHT * troop.mend * troop.feed : 0;
      if (replace > 0 && troop.strength < FULL_STRENGTH) {
        const wanted = Math.min(FULL_STRENGTH - troop.strength, replace);
        const men = (wanted / FULL_STRENGTH) * MEN_PER_FORMATION[era];
        const entry = run.drawn.get(troop.key) ?? { owner: troop.owner, men: 0 };
        if (menLeft(troop.owner) - entry.men - claimed(troop.key) >= men) {
          const site = run.factories?.get(troop.key);
          const fraction = equip(site?.state, troop.kind, wanted / FULL_STRENGTH);
          if (fraction > 0) {
            // Damage suffered today can draw from a previously idle stockpile.
            if (site) site.changed = true;
            troop.strength += fraction * FULL_STRENGTH;
            run.store.place(troop);
            entry.men += fraction * MEN_PER_FORMATION[era];
            run.drawn.set(troop.key, entry);
          }
        }
      }
      // (Never while it is still on ground the story has settled on its enemy: it goes on falling back until it is
      // out of it, director.js.)
      const settledOn = troop.region >= 0 ? run.driven.get(troop.region) : null;
      const leaving = Boolean(settledOn?.settled) && run.relations.hostile(troop.owner, settledOn.to);
      if (troop.out && !leaving && (troop.strength >= RALLY_AT || troop.quiet >= RALLY_DAYS)) {
        troop.out = false;
        run.store.place(troop);
        troop.refuge = null;
        troop.route = null;
      }
    }
    consume(run);
    for (const troop of run.troops) {
      if (troop.gone) continue;
      troop.state = troop.flight ? "flying" : troop.region < 0 ? "at-sea" : troop.out ? "falling-back" : troop.fought ? "fighting" : troop.dry > 0 && !(troop.feed > 0) ? "cut-off" : troop.moved > 2 ? "moving" : "ready";
    }
    // An order that cannot be carried out says why, once: nobody under it can get anywhere.
    for (const order of run.orders) {
      if (order.state !== "under-way" || order.troops.length === 0) continue;
      const stuck = order.troops.filter((troop) => !troop.gone && troop.stuck);
      if (stuck.length < order.troops.filter((troop) => !troop.gone).length || stuck.length === 0) continue;
      closeOrder(run, order, "stopped", stuck[0].stuck);
    }
  };

  const direct = createDirector({ script: input.script, players: input.players, settled: input.settled });

  // A day is its morning, the staffs' looks, and the rest of it (`step`).
  const morning = () => {
    if (run.day === 0) standDownAfterWar(run);
    if (typeof input.onDay === "function") input.onDay(run, run.day);
    // (The strikes from outside whose day it is, after the day's moments: strikeFire.js.)
    if (run.strikes.length > 0) fireStrikes(run);
    index(true);
    direct(run);
    // (The parts of formations laid out on an earlier day, or an earlier turn, whose day has come step off: deploy.js.
    // The run gives them, whoever laid them out: a played country's the story sent in a formation as much as a staff's.)
    giveDueParts(run);
    // (The incursions made this morning, before the staffs look: the country one is made on defends itself. staff.js)
    run.markIncursions();
    finishStaffAttacks(run);
  };
  // (What the day files by place in the engine's core is let go when the day is done: nearby.js inSheetScope.)
  run.step = () => inSheetScope(() => {
    morning();
    if (typeof input.staff === "function") input.staff(run, run.day);
    rest();
  });
  // (The fleets and the wings of a played country whose advisor commands them are ordered as a country's nobody
  // plays: advised.js.)
  const playedAtSea = leftAlone(input.players, input.advised, "sea");
  const playedInAir = leftAlone(input.players, input.advised, "air");
  // (A country nobody plays sends troops by sea only where its side holds the water: air.js embarkRefusal.)
  run.playedSea = playedAtSea;
  // (And whose wings: a joint plan's air part orders none of a played country's: jointStaff.js.)
  run.playedAir = playedInAir;
  const rest = () => {
    muster();
    // (Ships done in the yards put to sea.)
    launchFleets(run);
    index();
    markIdle();
    drawLines(run);
    markDanger(run);
    // (What each side has found of the other's ships and aircraft this morning, where they lie and where its wings
    // flew yesterday: what is not found is not aimed at, sight.js.)
    seeDay(run);
    // (Who commands the water this morning: what comes in by sea comes through a coast its side keeps open.)
    commandSea(run);
    // (The joint staffs of the countries nobody plays: one look at the war at sea and in the air, its fleets and its
    // wings ordered from it: jointStaff.js.)
    jointStaff(run, { played: { sea: playedAtSea, air: playedInAir } });
    // (Where each wing flies today, and who holds the sky over each place: airWar.js.)
    if (run.drops.length > 0) dropTroops(run);
    airMorning(run);
    feedTroops(run);
    // (And those ashore that nothing reaches by land, over the beach where their side holds the water: naval.js.)
    supplyOverBeach(run);
    // (Who is squeezed or shut in a pocket this morning, and the staffs between their looks drawing in on those near
    // them and answering a spearhead: pockets.js.)
    markPockets(run);
    const staff = staffsBetweenLooks(run);
    assignTasks(run, staff);
    sailFleets(run);
    moveTroops(run);
    flyTroops(run);
    // (However close they passed by one another on the way, at the end of the day nobody stands on another's place;
    // those aboard a ship are where it is.)
    keepRunApart(run);
    stowCargo(run);
    run.tracker?.day(run);
    index();
    manLines(run.lines, run.troops, { friendly: run.relations.together, standing: run.standing, measure: atlas.measure });
    // (The day's missions in the air, then the sea and the shore firing on each other, and only then the land's battles,
    // which feel what they did: airWar.js, fires.js.)
    airMissions(run);
    seaFires(run);
    fightDay(run);
    fightAtSea(run);
    // (Minefields laid, struck and swept: mines.js.)
    mineDay(run);
    // (And those afloat or flying that the enemy's wings, or his ships, catch on the way.)
    interceptCarried(run);
    // (Those aboard a ship a battle held are where it was held.)
    stowCargo(run);
    landCargo(run);
    // (The lines as the day leaves them: where everybody now stands, less those broken in the day's fighting.)
    drawLines(run);
    claimGround(run);
    settleGround(run);
    evening();
    fleetEvening(run);
    pressBlockades(run);
    wingsEvening(run);
    // (What being squeezed or shut in a pocket costs: pockets.js.)
    wearPockets(run);
    // (Orders that come to nothing given up, and those nobody gave again in months lapsed: front.js.)
    watchStalls(run);
    // (The evening: what the day changed of the ground kept for the map, and the halves alike joined again: ground.js.)
    run.ground.tick();
    run.day += 1;
  };

  // `theatre`: the run of one theatre of a war fought in theatres (theatres.js), whose result is laid together with the
  // others' before it is written: the forces as they are before they are read through (`fields`), and what is written
  // of all of them at once (`raw`: the ways kept, the ground's days, the day each battle began and each incursion was made).
  // What the run keeps in the engine's core, let go: its ground, its formations and what it files by place (nearby.js).
  // Called once the war is done with, by whoever made the run (endedRun; planner.js trialOf).
  run.release = () => {
    run.nearby?.release?.();
    run.seaSheet?.release?.();
    run.fleetSheet?.release?.();
    releaseRules(run);
    run.ground.release?.();
    run.store.release();
  };

  run.result = ({ theatre = false } = {}) => {
    const formations = run.troops.filter((troop) => !troop.gone).map((troop) => formationRecord({
      id: troop.id,
      owner: troop.owner,
      kind: troop.kind,
      unitType: troop.unitType,
      name: troop.name,
      lng: troop.lng,
      lat: troop.lat,
      strength: troop.strength,
      stock: troop.stock,
      tired: troop.tired,
      works: troop.works,
      mode: troop.mode,
      army: troop.army,
      order: troop.orderId,
      awaiting: troop.awaiting,
      // Reaching the enemy after a march or fighting it is normal progress.
      // Only a stationary stand-off needs support. Only a failed route needs
      // replanning. Bind both notices to the actual order, not the division.
      stalled: troop.state === "ready" && troop.stuck && troop.stuck !== ORDER_REASON_TEXTS.noSupply ? troop.orderId : "",
      heldByEnemy: troop.state === "ready" && !troop.stuck &&
        (troop.pinned || troop.barred || troop.wall) ? troop.orderId : "",
      state: troop.state,
      ...savedFlight(atlas, troop),
      dry: troop.dry,
      pocket: troop.pocket,
      beach: troop.beach,
    })).filter(Boolean);
    const kept = run.ground.write();
    const fleets = fleetsResult(run);
    const seas = seaResult(run);
    const fields = {
      v: FORCES_VERSION,
      next: run.next,
      formations,
      armies: run.armies,
      orders: run.orders.map(({ troops: _troops, ...order }) => order),
      lines: writeLevels(atlas, run.level),
      clock: kept.clock,
      tree: kept.tree,
      ...(kept.days ? { days: kept.days } : {}),
      bases: kept.bases,
      shares: kept.shares,
      spots: run.ground.spots(),
      callups: run.callups.map(({ began: _began, ...callup }) => callup),
      // (The Board's operations whose troops were sent, as the caller left them: operations.js carryOutOperations.)
      sent: Array.isArray(run.sent) ? run.sent : stored.sent,
      // (What the story, or a scenario's fronts, told the staffs and stands, as the period leaves it: the caller's, else
      // as it was. state.js)
      postures: typeof input.standing?.postures === "function" ? input.standing.postures() : stored.postures,
      holdOff: typeof input.standing?.holdOff === "function" ? input.standing.holdOff() : stored.holdOff,
      // (The parts still waiting to step off, each with the date it does: deploy.js.)
      parts: (run.formationParts ?? []).map(({ day, ...part }) => ({ ...part, due: dateOf(day) })),
      // (What each staff last did, its dates as written: staff.js.)
      staffs: [...run.staffs.values()].map((entry) => ({ owner: entry.owner, looked: entry.lookedDate, foes: entry.foes, struck: entry.struck, ...(entry.mobilisedDate ? { mobilised: entry.mobilisedDate } : {}), ...(entry.last ? { last: { ...entry.last } } : {}), ...(entry.joint ? { joint: { plan: entry.joint.plan, ...(entry.joint.at >= 0 ? { at: atlas.regions[entry.joint.at].id } : {}) } } : {}) })),
      // (Who has been given its peacetime army, and at what size, goes on as it came: begin.js reads it next turn.)
      mustered: stored.mustered,
      guessed: stored.guessed,
      perPoint: stored.perPoint,
      // (Kept apart as the run began, and at the end of every day of it.)
      seated: SEATED,
      filled: run.filled,
      tracks: writeTracks(run.tracker, { days: run.day, from: input.date, ids: new Set([...formations.map((formation) => formation.id), ...fleets.map((fleet) => fleet.id)]) }),
      fleets,
      navies: stored.navies,
      yards: run.yards.map(({ began: _began, ...entry }) => entry),
      seas,
      // (The wings, as the run leaves them; who has been given its peacetime air force; and the day's fire between
      // ships, shore and air for the map, kept by no copy of the war trying a plan: airWar.js, fires.js.)
      wings: wingsResult(run),
      airs: stored.airs,
      hangars: run.hangars.map(({ began: _began, ...entry }) => entry),
      drops: run.drops,
      strikes: strikesLeft(run),
      mines: run.mines,
      paths: run.fidelity === TRIAL_FIDELITY ? [] : run.airPaths,
      sightings: hiddenSeen(run),
    };
    const forces = normalizeForces(fields);
    const losses = [...run.losses.values()].map(entry => ({
      owner: entry.owner, strength: Math.round(entry.strength * 100) / 100,
      men: Math.round((entry.strength / FULL_STRENGTH) * MEN_PER_FORMATION[era]),
      destroyed: entry.destroyed, surrendered: entry.surrendered,
      ...(entry.against?.size && { against: [...entry.against.values()].map(row => ({ ...row })) }),
    }));
    const result = {
      days: run.day,
      forces,
      flips: run.flips,
      captures: run.captures,
      storyOrders: run.storyOrders,
      founded: run.founded,
      log: run.log,
      incidents: run.incidents,
      // The incursions made in the run: who went against whom at peace, from when, for which regions, and the regions
      // of the victim's its troops took whole ([{ by, on, date, regions, taken }]). No war came of any of them here.
      incursions: [...run.incursionLog.values()].map((entry) => ({
        by: entry.by,
        on: entry.on,
        date: entry.date,
        regions: [...entry.regions],
        taken: [...new Set(run.flips.filter((flip) => flip.kind === "control" && nameKey(flip.from) === nameKey(entry.on) && nameKey(flip.to) === nameKey(entry.by)).map((flip) => flip.name).filter(Boolean))],
      })),
      battles: run.battles.map((battle) => ({
        regionId: battle.regionId,
        name: battle.name,
        towns: battle.towns,
        fromDate: battle.fromDate,
        toDate: battle.toDate,
        days: battle.to - battle.from + 1,
        sides: [...battle.sides.values()].map((side) => ({ owner: side.owner, attacked: side.attacked, formations: side.formations.size, lost: Math.round(side.lost * 100) / 100 })),
      })),
      losses,
      // Of those losses, what the weather took: [{ owner, strength, men }] (conditions.js weatherLossOf).
      attrition: [...run.attrition.values()].map((entry) => ({ owner: entry.owner, strength: Math.round(entry.strength * 100) / 100, men: Math.round((entry.strength / FULL_STRENGTH) * MEN_PER_FORMATION[era]) })),
      ...productionResult(run.factories, run.dateOf(run.day)),
      drawn: [...run.drawn.values()].map((entry) => ({ owner: entry.owner, men: Math.round(entry.men) })),
      fortifications: writeLines(input.fortifications, run.lines),
      // (Not kept in the world: the outlines of each pocket's fills, for the turn to join, forcesApply.js.)
      fillsMade: run.fillsMade,
      // What was done at sea (naval.js seaResult): its battles, the blockades pressed, the water commanded. null for nothing.
      seas,
      // What was done in the air: how many missions were flown and how many wings were lost. null for nothing.
      air: run.wings.length > 0 ? { flown: run.airPaths.filter((path) => path.k !== "bombard" && path.k !== "coast").length, lost: run.wings.filter((wing) => wing.gone).length } : null,
      // (Not kept in the world: the fortified lines staffs asked to have built, for the turn to build: forces/engineer.js.)
      fortify: run.fortifyAsked ?? [],
      // (Not kept in the world: the large things the commander of an advised country proposes and its player has not
      // decided, for the turn to ask them: advised.js.)
      asks: run.asks ?? [],
    };
    if (!theatre) return result;
    return {
      ...result,
      fields,
      raw: {
        ways: run.tracker ? [...run.tracker.ways] : null,
        days: run.ground.daysRaw(),
        battles: run.battles.map((battle) => battle.from),
        incursions: [...run.incursionLog.values()].map((entry) => entry.day),
        touched: run.ground.touchedEver(),
      },
    };
  };

  // A checkpoint of the run as this morning finds it (the evening before, once a day is done): everything it holds
  // that changes as it goes, copied (copy.js), for a run made from it (createForcesRun's `from`) to go on from here
  // as this one would. What the map is, and what the ground reads once and never changes, is pointed at, not copied.
  // Its input is not kept: the run gone on with is given its own. The ground tree's arrays are kept in pages, each page
  // as it was at the checkpoint before the very page kept then (copy.js pager), so that a run may be checkpointed
  // often. `bytes`: what this one made new, as copy.js guesses it.
  run.checkpoint = () => {
    const copy = pages(mapParts(atlas));
    const ground = run.ground.checkpoint(copy);
    // (What only grows, a day at a time, is pointed at with how far it had come: the run's histories (GROWING), each
    // entry made once and as it was made by the evening it was made, and the ways kept, a point a day. A run gone on
    // with takes as much of each as there was. A battle that is over (none fought in it yesterday: it is never fought
    // in again, run.noteFight) is pointed at as it is; one still open is copied. Copied, a checkpoint on day k held k
    // days of history: the checkpoints of a skip, days² of it.)
    const shared = [...ground.shared];
    const grown = {};
    for (const key of GROWING) {
      if (!Array.isArray(run[key])) continue;
      grown[key] = [run[key], run[key].length];
      shared.push(run[key]);
    }
    for (const battle of run.battles) if (battle.to < run.day - 1) shared.push(battle);
    const ways = [];
    if (run.tracker) {
      for (const [id, way] of run.tracker.ways) {
        ways.push([id, way, way.days.length]);
        shared.push(way, way.days, way.lngs, way.lats, way.back);
      }
    }
    const data = {};
    for (const key of Object.keys(run)) {
      if (typeof run[key] === "function" || UNKEPT.has(key) || key in grown) continue;
      data[key] = run[key];
    }
    const townHolders = [];
    for (const found of towns.values()) for (const town of found) townHolders.push(town.holder);
    for (const thing of shared) copy.keep(thing);
    const made = {
      day: run.day,
      shared,
      ground: ground.state,
      run: copy(data),
      grown,
      holders: copy(run.holders.kept()),
      nearby: run.nearby ? copy(run.nearby.kept()) : null,
      // (What each formation keeps through the run for its taking, the core's: store.js.)
      store: run.store.kept(),
      // (Each side's supply net, kept in the engine's core: supply.js networkOf.)
      nets: copy(keptNets(run)),
      tracker: run.tracker ? ways : null,
      director: copy(direct.kept()),
      staff: typeof input.staff?.kept === "function" ? copy(input.staff.kept(run)) : null,
      onDay: typeof input.onDay?.kept === "function" ? copy(input.onDay.kept()) : null,
      own: copy({ incursionsRead, awake, raisedToday, townHolders, ready: run.lines.map((line) => readyOn.get(line)), admiralty: run.admiraltyRead === undefined ? "" : run.admiraltyRead === run.relations ? "current" : "stale" }),
    };
    made.bytes = copy.made();
    return made;
  };
  const pages = pager();

  if (was) {
    // Going on from a checkpoint: what the run held then, in place of what it was made with.
    for (const [key, value] of Object.entries(was.run)) {
      if (key === "incursionPairs") {
        incursionPairs.clear();
        for (const pair of value) incursionPairs.add(pair);
      } else if (key === "next") putId(value);
      else run[key] = value;
    }
    for (const [key, [entries, length]] of Object.entries(was.grown)) run[key] = entries.slice(0, length);
    incursionsRead = was.own.incursionsRead;
    foesKept = null;
    awake.clear();
    for (const key of was.own.awake) awake.add(key);
    raisedToday.clear();
    for (const troop of was.own.raisedToday) raisedToday.add(troop);
    let at = 0;
    for (const found of towns.values()) for (const town of found) town.holder = was.own.townHolders[at++];
    seats.clear();
    readyOn.clear();
    run.lines.forEach((line, index) => readyOn.set(line, was.own.ready[index]));
    byId.clear();
    for (const troop of run.troops) byId.set(troop.id, troop);
    run.relations = relationsOf({ wars: run.wars, access: input.access, kinOf: input.kinOf, incursion, incursionFoes, incursionStamp });
    run.warRelations = relationsOf({ wars: run.wars, access: input.access, kinOf: input.kinOf });
    // (The joint staff looks again the morning the wars change: as this run's relations, those it read are the same.)
    if (was.own.admiralty === "current") run.admiraltyRead = run.relations;
    else if (was.own.admiralty === "stale") run.admiraltyRead = {};
    run.store.put(was.store);
    run.nearby = was.nearby ? fileForces(run, was.nearby) : null;
    // (The store as the formations stand, the filing as it was made.)
    run.store.sync(run, true);
    resumeNets(run, was.nets);
    run.tracker = input.recordTracks === true
      ? createTrackRecorder(new Map((was.tracker ?? []).map(([id, way, length]) => [id, { days: way.days.slice(0, length), lngs: way.lngs.slice(0, length), lats: way.lats.slice(0, length), back: way.back.slice(0, length) }])))
      : null;
    direct.resume(was.director);
    if (was.staff && typeof input.staff?.resume === "function") input.staff.resume(was.staff, run);
    if (was.onDay && typeof input.onDay?.resume === "function") input.onDay.resume(was.onDay);
    return run;
  }

  // Whatever the run is handed (a save, a copy of a war), nobody in it stands on another's place (separation.js).
  inSheetScope(() => keepRunApart(run));
  return run;
};

// What a checkpoint does not keep of a run: its input and map, what is made again from what it does keep (who is
// whose enemy, from the wars; who holds what, the ground, the formations filed by place, the ways kept, each from what
// it keeps of itself), and what a commander's copies of the war are told once a run (planner.js), told again.
// (Nor the day's filing of the warships by place, which commandSea makes again each morning before anything asks it, and
// whose ways of asking point at the run it was made in; nor which relations the joint staff last read, which is told
// as whether they are the run's own: naval.js, jointStaff.js. Nor the ground's going and the weather, read from the input
// alone and made again with it, the day's weather worked out again from the date: conditions.js. Nor the readers of
// the run's unit types, made again from its input: naval.js enlistFleets.)
const UNKEPT = new Set(["input", "atlas", "relations", "warRelations", "holders", "ground", "store", "tracker", "nearby", "trialSetting", "seaSheet", "admiraltyRead", "skies", "seen", "found", "skyOver", "portRegions", "fleetSheet", "landingsDue", "arms", "ice", "groundPace", "groundDefence", "barred"]);

// What a run's histories are that only grow, each entry as it was once the day it was made is done (a log entry, a flip
// of a region, a town taken, an incident, the sea's log, a path flown or fired, of the day it was flown): a checkpoint
// points at each, with how long it was (run.checkpoint). A history whose entries change later (the incursions, whose
// regions grow) is copied with the rest.
const GROWING = Object.freeze(["log", "flips", "captures", "incidents", "seaLog", "airPaths"]);

// A checkpoint copied for a run that goes on from it: the copy points where the checkpoint pointed, at its own copies.
const resumedFrom = (from, atlas) => {
  const copy = copier([...mapParts(atlas), ...(from.shared ?? [])]);
  return copy({ ...from, shared: null });
};

// A run used and then let go (run.release), whatever comes of it: `fight(run)`, its answer, or a Promise of it, given
// back once what the run keeps in the engine's core is freed. Whoever makes a run ends it so: what the core keeps of a
// run is outside JavaScript's own memory, and waiting for nothing to point at the run any more let a turn's war lie
// there long after it was over. What `fight` gives must be data of its own (a result, a checkpoint), never the run.
export const endedRun = (run, fight) => {
  let given;
  try {
    given = fight(run);
  } catch (error) {
    run.release();
    throw error;
  }
  if (typeof given?.then === "function") return given.finally(() => run.release());
  run.release();
  return given;
};

// A world's forces over so many days: the run, stepped, and its result.
export const runForces = (input = {}) => {
  return endedRun(createForcesRun(input), (run) => {
    const days = Math.max(0, Math.round(Number(input.days) || 0));
    for (let day = 0; day < days; day += 1) run.step();
    return run.result();
  });
};
