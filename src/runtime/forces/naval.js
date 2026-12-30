/*! Open Historia — forces: the war at sea, a day at a time © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets build a full naval war system into the war engine" (the owner, 2026-11-29). The war at sea had an engine of
// its own (runtime/naval/), over a sheet of cells, fighting the world's units a turn at a time beside the land war.
// Here it is part of the one run (run.js): the same days, the same seed, the same map read from the regions' own
// shapes, the same ways by sea (sealanes.js), and what it does shows ashore the same day.
//
// A day at sea, in the run's day:
//   the yards          ships a country is building are launched when their days are done, in its harbour nearest
//                      where it asked for them (launchFleets)
//   the joint staff    a country nobody plays orders its own fleets and wings from one look at the war (jointStaff.js)
//   who commands the   each warship commands the water as far as its type finds ships; a coast is closed to a country's
//   water              shipping where its enemies' warships there outweigh its own side's (commandSea). Supply that
//                      comes in by sea comes only through a coast its side keeps open (supply.js): an army overseas
//                      lives on the sea lanes its fleets hold, and a blockaded island starves
//   sailing            each fleet goes where its order sends it, over open water and from harbour to harbour round
//                      the land (fleetCourse), at its kind's pace; a fleet attacking makes for the enemy's nearest
//                      fleet, an escort keeps with what it covers, a blockade keeps its station off the coast. A
//                      transport takes aboard the formations it is to carry where they are come to it, sails with
//                      them to the beach and puts them ashore (sailFleets, landCargo): they land conquering, under an
//                      order to take the region they landed in
//   fighting           hostile fleets within reach of a weapon one has for the other may be brought to battle, the keener the likelier; every
//                      warship of the two sides near joins; the side outweighed loses more; a fleet worn to SUNK_AT
//                      goes down (with whatever it carried), one badly mauled breaks off for its port. Troops at sea
//                      that an enemy warship comes upon with none of their own side's warships about are cut up
//                      (fightAtSea)
//   blockades          a fleet blockading a country it is at war with presses on its coast as the old war at sea
//                      did (runtime/naval/blockade.js dayPressure): the share of its coast closed, less what its own
//                      fleets tie down, by how much it lives by the sea. The run adds the days up for the turn to
//                      charge to the country's economy (pressBlockades)
//   the evening        a fleet in a port of its own side's is made good; one that fought refits
//
// Fleets never stand on land, and nobody ashore is asked whether one is at sea: they are the run's `fleets`, beside
// its `troops`. Land formations aboard a transport are troops at sea (region -1) that do not march: they are where it is.
//
// Pure, the same on every machine, and runs in bare node.

import { rosterRoom } from "./production.js";
import { deliveredUnit } from "../industry.js";
import { workDone } from "../factoryLine.js";
import { PREYS_ON_UNARMED, armsReader, navyOf, roleOf, weaponOn } from "./arms.js";
import { FLEETS_MOST, YARDS_MOST, BREAKS_AT, CONVOY_LOSS, DOCKYARD_PER_DAY, ENGAGE_LEAST, ENGAGE_SPAN, EVADES, FULL_STRENGTH, KEEN, LOST_UNDER, PORT_KM, REFIT_DAYS, SEA_BATTLE_LOSS, SEA_DETOUR, SEA_DETOUR_KM, SORTIE_COMMANDS, SUNK_AT, BLOCKADE_STATIONS } from "./constants.js";
import { fleetOrderOf, fleetRecord, liftOf } from "./fleets.js";
import { drawFrom, kmBetween, pointBetween } from "./globe.js";
import { sheetOf } from "./nearby.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";
import { nameKey } from "./parties.js";
import { OFFSHORE_KM, harboursOf, joinsSea, nearestHarbour, offshoreOf, seaCourse, waterAt, waterNear, waterOf } from "./sealanes.js";
import { keepApart, separationKm } from "./separation.js";
import { BLOCKADE_LEAST, dayPressure, seaShareOf, stationsOf } from "../naval/blockade.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const LIVE = new Set(["standing", "under-way"]);
// A fleet is where it was sent when it is this near it.
const THERE_KM = 6;
// A blockade's station is looked for among this many of the enemy's harbours nearest it.
const BLOCKADE_TRIES = 6;
// A goal that has moved less than this keeps the course already found to it.
const SAME_GOAL_KM = 20;
// A formation within this of the transport that is to carry it goes aboard.
const EMBARK_KM = 40;
// A transport waits this many days at most for those it is to carry to come aboard, then sails with those that have.
const EMBARK_WAIT_DAYS = 12;
// The least weight that closes the water to an enemy's shipping (a fleet at a fifth of its strength, a lone escort).
const COMMAND_LEAST = 30;
// A battle is called by a sea the map names within this, else by the town it was fought off within NAMED_TOWN_KM.
const NAMED_SEA_KM = 900;
const NAMED_TOWN_KM = 400;
// The most battles a run keeps for the telling.
export const SEA_BATTLES_MOST = 40;

// ---- where a fleet goes ---------------------------------------------------------------------

// A place a little out to sea from a harbour: sealanes.js.
export { offshoreOf };

// Whether a harbour is one a fleet may lie in: water lies off it, and that water is the sea (sealanes.js joinsSea: a
// region's "coast" is every edge no other region shares, a gap in a hand-drawn map and a lake among them).
export const opensOnSea = (atlas, at) => joinsSea(atlas, at);

// The harbours of the regions a country holds that open on the sea: [{ node, lng, lat, region }].
export const harboursHeldBy = (run, owner) => {
  const sea = harboursOf(run.atlas);
  const key = nameKey(owner);
  const found = [];
  for (const [region, nodes] of sea.byRegion) {
    if (nameKey(run.holders.holder(region)) !== key) continue;
    for (const node of nodes) if (opensOnSea(run.atlas, node)) found.push({ node, ...sea.nodes[node] });
  }
  return found.sort((one, other) => one.node - other.node);
};

// A country's harbour nearest a place (its capital, where none is given), as a place off it: null where it has no coast.
// Of its harbours on one water only, where `water` is given (sealanes.js waterOf).
export const homePortOf = (run, owner, near = null, water = null) => {
  const held = harboursHeldBy(run, owner).filter((harbour) => water === null || waterOf(run.atlas, harbour.node) === water);
  if (held.length === 0) return null;
  let at = near;
  if (!at) {
    const seat = run.capitalRegionOf(owner);
    at = seat >= 0 ? run.atlas.regions[seat].at : null;
  }
  let best = held[0];
  if (at) {
    let least = Infinity;
    for (const harbour of held) {
      const km = kmBetween(harbour.lng, harbour.lat, at[0], at[1], run.atlas.measure);
      if (km < least) {
        least = km;
        best = harbour;
      }
    }
  }
  return offshoreOf(run.atlas, best);
};

// A fleet's own port, on the water it is on: its home port where that lies on its water, else its country's harbour
// on its water nearest it (a navy on two seas is two navies: the Pacific fleet's port is no Baltic one). null where
// its country holds no harbour on that water.
export const portOf = (run, ship) => {
  const water = waterAt(run.atlas, ship.lng, ship.lat);
  if (water < 0) return ship.port ?? homePortOf(run, ship.owner, [ship.lng, ship.lat]);
  if (ship.port && waterAt(run.atlas, ship.port[0], ship.port[1]) === water) return ship.port;
  return homePortOf(run, ship.owner, [ship.lng, ship.lat], water);
};

// Where a fleet sent to a place sails: the place itself, or where it lies on no water (ashore: a place on the coast
// clicked in the war room) the water off it nearest, of the water the fleet is on. A place on another water is kept:
// no sea leads there.
const afloatAt = (run, ship, place) => {
  const water = waterAt(run.atlas, ship.lng, ship.lat);
  if (water < 0 || waterAt(run.atlas, place[0], place[1]) >= 0) return place;
  return waterNear(run.atlas, place, water) ?? place;
};

// THE RANGE OF A SHIP. A type with a `range` (a galley that keeps to the coast) goes no farther than that from a harbour
// its side holds: a course with a place along it beyond that is not sailed. 0 means anywhere. Its side's harbours are
// filed once a day.
const RANGE_LOOK_KM = 25;
const friendlyHarbours = (run, owner) => {
  const memo = run.friendlyHarbours && run.friendlyHarbours.day === run.day ? run.friendlyHarbours : (run.friendlyHarbours = { day: run.day, of: new Map() });
  const key = nameKey(owner);
  let sheet = memo.of.get(key);
  if (!sheet) {
    sheet = sheetOf(run.atlas.measure, null, 1);
    const sea = harboursOf(run.atlas);
    for (const [region, nodes] of sea.byRegion) {
      const holder = run.holders.holder(region);
      if (!holder || !(nameKey(holder) === key || run.relations.together(owner, holder))) continue;
      for (const at of nodes) sheet.add({ lng: sea.nodes[at].off[0], lat: sea.nodes[at].off[1] });
    }
    memo.of.set(key, sheet);
  }
  return sheet;
};
export const keepsInRange = (run, ship, course) => {
  const range = ship.fig.range;
  if (!(range > 0) || !Array.isArray(course)) return true;
  const sheet = friendlyHarbours(run, ship.owner);
  const { measure } = run.atlas;
  const near = (place) => sheet.near(place[0], place[1], range).some((harbour) => kmBetween(harbour.lng, harbour.lat, place[0], place[1], measure) <= range);
  for (let leg = 0; leg + 1 < course.length; leg += 1) {
    const [from, to] = [course[leg], course[leg + 1]];
    const km = kmBetween(from[0], from[1], to[0], to[1], measure);
    const looks = Math.max(1, Math.ceil(km / Math.min(RANGE_LOOK_KM, range / 4)));
    for (let look = leg === 0 ? 0 : 1; look <= looks; look += 1) if (!near(look === 0 ? from : look === looks ? to : pointBetween(from[0], from[1], to[0], to[1], look / looks, measure))) return false;
  }
  return true;
};

// Whether a fleet at a place reaches another by sea not far round: by a way no longer than SEA_DETOUR times the
// straight one and SEA_DETOUR_KM (never round a continent to a coast on another sea).
export const withinReach = (run, from, to) => {
  const way = run.courseKm(from, to);
  return way !== null && way <= SEA_DETOUR * kmBetween(from[0], from[1], to[0], to[1], run.atlas.measure) + SEA_DETOUR_KM;
};

// The course a fleet sails from a place at sea to another: straight where the water between is open, else along the
// ways by sea round the land (sealanes.js seaCourse), [[lng, lat]...]. null where no water joins them (a lake, another
// ocean the map closes off).
export const fleetCourse = (atlas, from, to) => {
  if (kmBetween(from[0], from[1], to[0], to[1], atlas.measure) <= THERE_KM) return [from, to];
  return seaCourse(atlas, from, to);
};

// ---- the run's fleets -----------------------------------------------------------------------

// The run's fleets, from the forces kept: each with what the day asks of it. Formations a transport carries are
// marked aboard it and stand where it is. Called once, as the run is made.
//   daysSince   (date) => how many days before the run's first day a date was (run.js)
//   unitTypes   the scenario's unit types: what each fleet can do is its type's (arms.js)
export const enlistFleets = (run, stored, { unitTypes = [], qualityOf, daysSince } = {}) => {
  run.arms = armsReader(unitTypes);
  run.fleets = [];
  run.fleetById = new Map();
  run.seaBattles = [];
  run.blockadeLog = new Map();
  run.seaLog = [];
  const enlist = (fleet) => {
    const quality = typeof qualityOf === "function" ? Number(qualityOf(fleet.owner)) : 1;
    // (What it can do: its type's figures, arms.js. Its type is kept by its id where it has one.)
    const fig = run.arms.ship(fleet);
    const ship = {
      ...fleet,
      unitType: fleet.unitType || fig.id,
      key: nameKey(fleet.owner),
      quality: quality > 0 ? quality : 1,
      fig,
      attack: fig.attack,
      toughness: fig.toughness,
      speed: fig.speed,
      order: fleetOrderOf(fleet.order),
      cargo: [...list(fleet.cargo)],
      gone: false,
      fate: "",
      course: null,
      courseGoal: null,
      fromLng: fleet.lng,
      fromLat: fleet.lat,
      fought: false,
      out: false,
      // (The days a transport has waited for those it is to carry: counted from its order's day, so that a wait goes on
      // across turns and not from nought each one.)
      waited: fleet.order?.kind === "transport" && !fleet.order.sailed && fleet.order.issued && typeof daysSince === "function" ? Math.max(0, Number(daysSince(fleet.order.issued)) || 0) : 0,
    };
    run.fleets.push(ship);
    run.fleetById.set(ship.id, ship);
    return ship;
  };
  for (const fleet of list(stored.fleets)) enlist(fleet);
  // (Fleets an old save kept on land, moved to a harbour or struck off as it was first read: told now. begin.js)
  for (const note of list(stored.seas?.log)) run.seaLog.push({ ...note, day: 0, date: run.dateOf(0) });
  run.enlistFleet = enlist;
  // How long a fleet's way between two places at sea is (fleetCourse), in km, or null where no water joins them; and
  // whether any does. Asked by the joint staff: kept for the run.
  const courses = new Map();
  run.courseKm = (from, to) => {
    const key = `${Math.round(from[0] * 10)}|${Math.round(from[1] * 10)}|${Math.round(to[0] * 10)}|${Math.round(to[1] * 10)}`;
    if (!courses.has(key)) {
      const way = fleetCourse(run.atlas, from, to);
      let length = way ? 0 : null;
      if (way) for (let at = 1; at < way.length; at += 1) length += kmBetween(way[at - 1][0], way[at - 1][1], way[at][0], way[at][1], run.atlas.measure);
      courses.set(key, length);
    }
    return courses.get(key);
  };
  run.courseKnown = (from, to) => run.courseKm(from, to) !== null;
  // (Those aboard a transport go where it goes.)
  const byId = new Map(run.troops.map((troop) => [troop.id, troop]));
  for (const ship of run.fleets) {
    ship.cargo = ship.cargo.filter((id) => byId.has(id));
    for (const id of ship.cargo) {
      const troop = byId.get(id);
      troop.aboard = ship.id;
      troop.region = -1;
      troop.lng = ship.lng;
      troop.lat = ship.lat;
      run.store.place(troop);
    }
  }
  // Ships being built, each dated from the day it began (as a call-up is).
  run.yards = list(stored.yards).map((entry) => ({ ...entry, began: entry.since && typeof daysSince === "function" ? -(Number(daysSince(entry.since)) || 0) : 0 }));
};

// A fleet raised during the run: its id is the forces'.
export const raiseFleet = (run, given) => {
  const fleet = fleetRecord({ strength: FULL_STRENGTH, state: "in-port", ...given, id: `f${run.next}` });
  if (!fleet) return null;
  run.next += 1;
  return run.enlistFleet(fleet);
};

// An order given a country's fleets during the run (`fleets`: their ids): each leaves whatever it was doing. Returns
// the fleets that took it.
export const orderFleets = (run, owner, fleets, given) => {
  const order = fleetOrderOf({ ...given, issued: given?.issued || run.dateOf(run.day), state: "standing" });
  if (!order) return [];
  const wanted = new Set(list(fleets));
  const took = [];
  for (const ship of run.fleets) {
    if (ship.gone || ship.owner !== clean(owner) || !wanted.has(ship.id)) continue;
    // (Only a ship that carries troops carries; a warship told to carry escorts the transports instead.)
    if (order.kind === "transport" && !(ship.fig.lift > 0)) continue;
    ship.order = { ...order };
    ship.course = null;
    ship.waited = 0;
    took.push(ship);
  }
  if (took.length > 0) run.wake(owner);
  return took;
};

// Ships a country is to build, from today: launched in its harbour nearest `near` (its capital's, where none is said)
// once the days of their type are done (`days`, where the caller says otherwise). `kind` is the type to build, by its
// id, or a role: none, and the navy's own shares decide (arms.js navyOf). Returns how many were laid down.
export const layDown = (run, owner, count, { kind = "", near = null, days = null } = {}) => {
  const asked = Math.max(0, Math.round(Number(count) || 0));
  if (!(asked > 0) || run.yards.length + asked > YARDS_MOST || harboursHeldBy(run, owner).length === 0) return 0;
  if (run.factories?.has(nameKey(owner))) {
    if (run.yards.length + asked > rosterRoom(run.fleets, FLEETS_MOST)) return 0;
    days = null;
  }
  const named = kind ? run.arms.of(kind) ?? run.arms.seaRole(roleOf(kind), owner) : null;
  if (kind && (!named || named.base !== "naval")) return 0;
  const types = named ? Array(asked).fill(named) : navyOf(run.arms, owner, asked);
  for (const each of types) {
    const took = days === null || days === undefined ? each.days : Math.max(0, Math.round(days));
    run.yards.push({ owner: clean(owner), kind: each.role, unitType: each.id, since: run.dateOf(run.day), days: Math.max(0, Math.round(took)), began: run.day, ...(Array.isArray(near) ? { near } : {}) });
  }
  if (types.length > 0) run.wake(owner);
  return types.length;
};

// The day's launches: ships whose days are done put to sea in their country's harbour nearest where they were asked
// for. One whose country holds no coast any more is never launched.
export const launchFleets = (run) => {
  if (run.yards.length === 0) return;
  const kept = [];
  let room = rosterRoom(run.fleets, FLEETS_MOST);
  for (const entry of run.yards) {
    const factory = run.factories?.get(nameKey(entry.owner));
    if (room <= 0 || (factory ? entry.paused || !factory.port || !workDone(entry) : run.day - entry.began < entry.days)) {
      kept.push(entry);
      continue;
    }
    const port = homePortOf(run, entry.owner, entry.near ?? null);
    if (!port) {
      if (factory) kept.push(entry);
      continue;
    }
    const ship = raiseFleet(run, { owner: entry.owner, kind: entry.kind, unitType: entry.unitType ?? "", lng: port[0], lat: port[1], port });
    if (ship) room--;
    if (factory && ship) deliveredUnit(factory, run.dateOf(run.day + 1), "sea", entry.unitType);
    if (ship) run.say({ k: "launched", id: ship.id, owner: ship.owner, kind: ship.kind });
    else if (factory) kept.push(entry);
  }
  run.yards = kept;
};

// ---- who commands the water ----------------------------------------------------------------

const commandOf = (ship) => (ship.strength / FULL_STRENGTH) * ship.fig.command * ship.quality * ship.attack * FULL_STRENGTH;
// How far a warship holds the water about it: as far as it finds ships.
const holdsKm = (ship) => ship.fig.seesShips;

// The day's command of the sea: every warship filed by where it is, and whether a country's shipping may come and go
// by a region's coast (run.seaOpenAt): it may where at least one of the region's harbours has no more of its enemies'
// weight within their command of it than its own side has, or less than COMMAND_LEAST. Kept for the day.
// The one place a coast is open or closed: a blockade the world records as the period begins (the run's `seaOpen`,
// Game/AI/forcesTurnCore.js seaOpenOf of world.blockades) shuts every coast of the country it is laid on, whatever
// fleets are about; else the fleets' command of the water decides, coast by coast.
export const commandSea = (run) => {
  // (Kept by the run until the next morning's, and then let go: nearby.js.)
  run.seaSheet?.release?.();
  const sheet = sheetOf(run.atlas.measure, null, undefined, { lasting: true });
  let any = false;
  let reach = 0;
  for (const ship of run.fleets) {
    if (ship.gone || !ship.fig.armed) continue;
    sheet.add(ship);
    any = true;
    if (holdsKm(ship) > reach) reach = holdsKm(ship);
  }
  run.seaSheet = sheet;
  run.seaReach = reach;
  const sea = any ? harboursOf(run.atlas) : null;
  const known = new Map();
  const recorded = typeof run.seaOpen === "function" ? run.seaOpen : null;
  // (The answer kept or known without working it out, else undefined.)
  const keptAnswer = (owner, region) => {
    if (recorded && recorded(owner) === false) return false;
    if (!any) return true;
    if (!sea.byRegion.get(region)) return true;
    return known.get(`${nameKey(owner)}|${region}`);
  };
  const workOut = (owner, region) => {
    const nodes = sea.byRegion.get(region);
    let open = false;
    for (const at of nodes) {
      const node = sea.nodes[at];
      let foes = 0;
      let friends = 0;
      for (const ship of sheet.near(node.lng, node.lat, reach)) {
        if (ship.gone || kmBetween(node.lng, node.lat, ship.lng, ship.lat, run.atlas.measure) > holdsKm(ship)) continue;
        if (run.relations.hostile(owner, ship.owner)) foes += commandOf(ship);
        else if (run.relations.together(owner, ship.owner)) friends += commandOf(ship);
      }
      if (foes < COMMAND_LEAST || foes <= friends) {
        open = true;
        break;
      }
    }
    return open;
  };
  run.seaOpenAt = (owner, region) => {
    const kept = keptAnswer(owner, region);
    if (kept !== undefined) return kept;
    const open = workOut(owner, region);
    known.set(`${nameKey(owner)}|${region}`, open);
    return open;
  };
  // (What seaOpenAt would answer now, kept nowhere; and an answer kept as seaOpenAt keeps its own, where it would. The
  // supply nets are worked out in the engine's core, told every coast a net may ask as it stands, and keep only those it
  // asked: supply.js networkOf.)
  run.seaOpenPeek = (owner, region) => keptAnswer(owner, region) ?? workOut(owner, region);
  run.seaOpenKeep = (owner, region, open) => {
    if (keptAnswer(owner, region) === undefined) known.set(`${nameKey(owner)}|${region}`, open === true);
  };
};

// THE SEA CONTROL TABLE (the day's step 5): whether a country's side holds the water at a place today: its enemies'
// warships within what they find ships from of it weigh no more than its own side's there, or less than COMMAND_LEAST.
// Asked only where somebody asks (a landing's lane, a staff's reading), and kept for the day.
export const seaHeld = (run, owner, lng, lat) => {
  const sheet = run.seaSheet;
  if (!sheet || !(run.seaReach > 0)) return true;
  let foes = 0;
  let friends = 0;
  for (const ship of sheet.near(lng, lat, run.seaReach)) {
    if (ship.gone || kmBetween(lng, lat, ship.lng, ship.lat, run.atlas.measure) > holdsKm(ship)) continue;
    if (run.relations.hostile(owner, ship.owner)) foes += commandOf(ship);
    else if (run.relations.together(owner, ship.owner)) friends += commandOf(ship);
  }
  return foes < COMMAND_LEAST || foes <= friends;
};
// Whether a side holds every place of a way by sea ([[lng, lat]...]): looked at every LANE_STEP_KM along it.
const LANE_STEP_KM = 150;
export const laneHeld = (run, owner, points) => {
  const way = list(points);
  for (let at = 0; at < way.length; at += 1) {
    if (!seaHeld(run, owner, way[at][0], way[at][1])) return false;
    const next = way[at + 1];
    if (!next) break;
    const far = kmBetween(way[at][0], way[at][1], next[0], next[1], run.atlas.measure);
    for (let step = LANE_STEP_KM; step < far; step += LANE_STEP_KM) {
      const place = pointBetween(way[at][0], way[at][1], next[0], next[1], step / far, run.atlas.measure);
      if (!seaHeld(run, owner, place[0], place[1])) return false;
    }
  }
  return true;
};

// A fleet given a new home: the harbour its side holds nearest the place asked for, where the sea leads from where it
// is; it makes for it. Where there is none, the order is given up.
const rehome = (run, ship) => {
  const home = homePortOf(run, ship.owner, ship.order.to);
  if (!home || !run.courseKnown([ship.lng, ship.lat], home)) {
    ship.order.state = "stopped";
    ship.order.reason = ORDER_REASON_TEXTS.noHarbourThere;
    return;
  }
  ship.port = home;
  ship.order = { kind: "port", by: ship.order.by, issued: ship.order.issued, state: "standing" };
  ship.course = null;
};

// OVER THE BEACH. A formation that came ashore from the sea and that nothing reaches by land since (a beachhead on the
// enemy's coast, a port not yet taken) is fed over the beach, BEACH_FEED of a day's supply, while it stands in a region on the coast of water its side
// holds by it (seaHeld) and its country has ships to bring it: a transport afloat, or, where the game keeps no navies,
// any navy at all. Asked each morning after the supply by land (supply.js feedTroops).
export const BEACH_FEED = 0.5;
export const supplyOverBeach = (run) => {
  if (!run.seaSheet) return;
  const sea = harboursOf(run.atlas);
  const shipping = new Map();
  const hasShips = (troop) => {
    if (!shipping.has(troop.key)) shipping.set(troop.key, run.naviesKept ? run.fleets.some((ship) => !ship.gone && ship.key === troop.key && ship.fig.lift > 0) : run.seaWorthOf(troop.owner) > 0);
    return shipping.get(troop.key);
  };
  for (const troop of run.troops) {
    // (Only a beachhead: troops that came ashore from the sea and that no supply by land has reached since.)
    if (troop.gone || !troop.beach || troop.region < 0) continue;
    if (troop.feed > 0) {
      troop.beach = "";
      continue;
    }
    const nodes = sea.byRegion.get(troop.region);
    if (!nodes || !hasShips(troop)) continue;
    let best = null;
    let least = Infinity;
    for (const at of nodes) {
      const node = sea.nodes[at];
      const far = kmBetween(node.lng, node.lat, troop.lng, troop.lat, run.atlas.measure);
      if (far < least) {
        least = far;
        best = node;
      }
    }
    if (best && seaHeld(run, troop.owner, best.lng, best.lat)) {
      troop.feed = BEACH_FEED;
      troop.seaFed = true;
    }
  }
};

// A LANDING'S DAY. A fleet shelling a beach for a landing, and a wing covering it, act from the day before its
// transports come to the beach (they are within two days' sail of it, laden) and while its troops stand there ashore;
// not before, so that the blow falls together (ops.js landing). Asked once a day a landing.
export const landingDue = (run, owner, landing) => {
  if (!landing) return true;
  const memo = run.landingsDue && run.landingsDue.day === run.day ? run.landingsDue : (run.landingsDue = { day: run.day, of: new Map() });
  const key = `${nameKey(owner)}|${landing}`;
  if (memo.of.has(key)) return memo.of.get(key);
  const index = run.atlas.indexOf.get(landing);
  // (Its troops ashore there, or flying in to it.)
  let due = run.troops.some((troop) => !troop.gone && (troop.beach === landing || (troop.flight && troop.flight.region === index)) && run.relations.together(owner, troop.owner));
  if (!due) {
    const region = run.atlas.indexOf.get(landing);
    const at = region === undefined ? null : run.atlas.regions[region].at;
    for (const ship of run.fleets) {
      if (ship.gone || ship.order?.kind !== "transport" || ship.order.landing !== landing || !(ship.cargo.length > 0) || !run.relations.together(owner, ship.owner) || !at) continue;
      const goal = ship.courseGoal ?? at;
      if (kmBetween(ship.lng, ship.lat, goal[0], goal[1], run.atlas.measure) <= 2 * ship.fig.pace * ship.speed) {
        due = true;
        break;
      }
    }
  }
  memo.of.set(key, due);
  return due;
};

// ---- sailing --------------------------------------------------------------------------------

// Where a fleet's order sends it today: a place at sea, or null to lie where it is.
const goalOf = (run, ship) => {
  const order = ship.order;
  if (!order || !LIVE.has(order.state)) return null;
  if (order.kind === "sail" || order.kind === "patrol" || order.kind === "mine") return order.to ? afloatAt(run, ship, order.to) : null;
  if (order.kind === "port") {
    // (Its port on the water it is on becomes its home: the one it makes for, and is in port in.)
    const port = portOf(run, ship);
    if (port) ship.port = port;
    return port;
  }
  if (order.kind === "blockade") {
    if (!order.to) {
      // Its station: off the blockaded country's coast nearest it that it reaches by sea not far round, on the water it
      // is on (never his coast across a continent, nor on a lake).
      const water = waterAt(run.atlas, ship.lng, ship.lat);
      const here = [ship.lng, ship.lat];
      const held = harboursHeldBy(run, order.against).filter((harbour) => waterOf(run.atlas, harbour.node) === water)
        .map((harbour) => ({ harbour, far: kmBetween(harbour.lng, harbour.lat, ship.lng, ship.lat, run.atlas.measure) }))
        .sort((one, other) => one.far - other.far || one.harbour.node - other.harbour.node);
      const best = held.slice(0, BLOCKADE_TRIES).find(({ harbour }) => withinReach(run, here, offshoreOf(run.atlas, harbour, OFFSHORE_KM * 3)))?.harbour;
      if (!best) {
        order.state = "stopped";
        order.reason = ORDER_REASON_TEXTS.noCoastInReach;
        return null;
      }
      order.to = offshoreOf(run.atlas, best, OFFSHORE_KM * 3);
    }
    return order.to;
  }
  if (order.kind === "attack") {
    // The nearest of the enemy's fleets it is sent against within its sortie, else the place it was sent to.
    const reach = holdsKm(ship) * SORTIE_COMMANDS;
    const about = order.to ?? [ship.lng, ship.lat];
    let prey = null;
    let least = Infinity;
    for (const other of run.fleets) {
      // (Only what its side has found: sight.js.)
      if (other.gone || !run.relations.hostile(ship.owner, other.owner) || !found(run, ship, other)) continue;
      if (order.against && nameKey(other.owner) !== nameKey(order.against)) continue;
      if (kmBetween(other.lng, other.lat, about[0], about[1], run.atlas.measure) > reach) continue;
      const km = kmBetween(other.lng, other.lat, ship.lng, ship.lat, run.atlas.measure);
      if (km < least) {
        least = km;
        prey = other;
      }
    }
    return prey ? [prey.lng, prey.lat] : order.to ?? null;
  }
  if (order.kind === "hunt") {
    // The nearest of the enemy's troops at sea within its sortie of where it was sent (his transports laden with them
    // among them), else that place: it falls on them as any warship does (fightAtSea).
    const reach = holdsKm(ship) * SORTIE_COMMANDS;
    const about = order.to ?? [ship.lng, ship.lat];
    let prey = null;
    let least = Infinity;
    const consider = (lng, lat, owner) => {
      if (!run.relations.hostile(ship.owner, owner)) return;
      if (order.against && nameKey(owner) !== nameKey(order.against)) return;
      if (kmBetween(lng, lat, about[0], about[1], run.atlas.measure) > reach) return;
      const km = kmBetween(lng, lat, ship.lng, ship.lat, run.atlas.measure);
      if (km < least) {
        least = km;
        prey = [lng, lat];
      }
    };
    for (const troop of run.troops) if (!troop.gone && troop.region < 0 && !troop.aboard && !troop.flight) consider(troop.lng, troop.lat, troop.owner);
    for (const other of run.fleets) if (!other.gone && other.cargo.length > 0) consider(other.lng, other.lat, other.owner);
    return prey ?? order.to ?? null;
  }
  if (order.kind === "bombard") {
    // Its station: off the coast nearest the place it is to shell (fires.js fires once its guns reach it).
    if (!order.station) {
      // (Of the harbours on the water it is on: never a lake's beside the place, nor a coast across the land.)
      const water = waterAt(run.atlas, ship.lng, ship.lat);
      const sea = harboursOf(run.atlas);
      let harbour = null;
      let least = Infinity;
      for (const node of sea.nodes) {
        if (node.region < 0 || waterOf(run.atlas, node.at) !== water) continue;
        const km = kmBetween(node.lng, node.lat, order.to[0], order.to[1], run.atlas.measure);
        if (km < least) {
          least = km;
          harbour = node;
        }
      }
      order.station = harbour ? offshoreOf(run.atlas, harbour) : null;
    }
    return order.station ?? null;
  }
  if (order.kind === "escort") {
    // The middle of what it covers that is still afloat or still to sail.
    let lng = 0;
    let lat = 0;
    let count = 0;
    for (const id of order.cover) {
      const other = run.fleetById.get(id) ?? run.troopById?.get(id);
      if (!other || other.gone) continue;
      // (Troops ashore are covered no more: they have landed.)
      if (other.region !== undefined && other.region >= 0 && !run.fleetById.has(id)) continue;
      lng += other.lng;
      lat += other.lat;
      count += 1;
    }
    if (count === 0) {
      order.state = "done";
      return null;
    }
    return [lng / count, lat / count];
  }
  if (order.kind === "transport") {
    // Off the shore those it carries come to, then to the beach.
    return order.to ?? null;
  }
  return null;
};

// The beach a transport puts its cargo ashore on: of its landing region's harbours, the nearest it that the sea leads
// to from where it is (shoreNear's own test: a region with a coast on a lake and one on the sea is landed on from the
// water the transport is on), as a place a little off it. null where none is.
const beachOf = (run, ship) => {
  const region = run.atlas.indexOf.get(ship.order.landing);
  if (region === undefined) return null;
  const sea = harboursOf(run.atlas);
  const here = [ship.lng, ship.lat];
  const nodes = (sea.byRegion.get(region) ?? []).filter((at) => opensOnSea(run.atlas, at)).map((at) => sea.nodes[at])
    .map((node) => ({ node, far: kmBetween(node.lng, node.lat, ship.lng, ship.lat, run.atlas.measure) }))
    .sort((one, other) => one.far - other.far || one.node.at - other.node.at);
  for (const { node } of nodes) {
    const at = offshoreOf(run.atlas, node);
    if (run.courseKnown(here, at)) return { region, node, at };
  }
  return null;
};

// A laden transport whose landing cannot go on (no beach the sea leads to, no way to it) turns back: it makes for its
// port on the water it is on and puts those aboard ashore there (landCargo). With no port of its side's on that
// water, it lands them on its side's coast nearest it that the sea leads to. Troops are never left aboard for good.
const turnBack = (run, ship, reason) => {
  const was = ship.order;
  ship.course = null;
  const port = portOf(run, ship);
  if (port && run.courseKnown([ship.lng, ship.lat], port)) {
    ship.port = port;
    ship.order = { kind: "port", by: was?.by ?? "staff", issued: run.dateOf(run.day), state: "standing", reason };
    return;
  }
  const harbour = nearestHarbour(run.atlas, ship.lng, ship.lat, (region) => run.relations.together(ship.owner, run.holders.holder(region)));
  if (harbour) {
    putAshore(run, ship, harbour.region, [ship.lng, ship.lat]);
    ship.order = { kind: "port", by: was?.by ?? "staff", issued: run.dateOf(run.day), state: "done", reason };
    return;
  }
  if (was) {
    was.state = "stopped";
    was.reason = reason;
  }
};

// A transport's day before it sails: those it is to carry that are come to it go aboard, as many as it lifts; it
// sails once all are aboard, or those still to come cannot, or it has waited long enough.
const embark = (run, ship) => {
  const order = ship.order;
  if (order.sailed) return;
  const lift = liftOf(ship, run.arms);
  const waiting = [];
  for (const id of list(order.carry)) {
    const troop = run.troopById.get(id);
    if (!troop || troop.gone || troop.aboard) continue;
    if (ship.cargo.length < lift && troop.region >= 0 && kmBetween(troop.lng, troop.lat, ship.lng, ship.lat, run.atlas.measure) <= EMBARK_KM) {
      ship.cargo.push(troop.id);
      troop.aboard = ship.id;
      troop.region = -1;
      troop.lng = ship.lng;
      troop.lat = ship.lat;
      run.store.place(troop);
      troop.route = null;
      run.say({ k: "embarked", id: troop.id, owner: troop.owner, on: ship.id });
      continue;
    }
    waiting.push(troop);
  }
  ship.waited += 1;
  const full = ship.cargo.length >= lift;
  if (ship.cargo.length > 0 && (full || waiting.length === 0 || ship.waited > EMBARK_WAIT_DAYS)) {
    const beach = beachOf(run, ship);
    if (!beach) {
      carryOn(run, ship);
      turnBack(run, ship, ORDER_REASON_TEXTS.noBeach);
      return;
    }
    order.to = beach.at;
    order.sailed = true;
    order.state = "under-way";
  } else if (ship.cargo.length === 0 && (waiting.length === 0 || ship.waited > EMBARK_WAIT_DAYS)) {
    order.state = "stopped";
    order.reason = ORDER_REASON_TEXTS.nobodyAboard;
    carryOn(run, ship);
  }
};

// The day's sailing: every fleet goes where its order sends it, as far as its pace takes it along its course, and
// those aboard a transport with it. At the end of it no two fleets lie on one place (separation.js).
export const sailFleets = (run) => {
  if (!run.troopById) run.troopById = new Map();
  run.troopById.clear();
  for (const troop of run.troops) run.troopById.set(troop.id, troop);
  const { measure } = run.atlas;
  // (Those escorting sail last, to where what they cover has got to today.)
  const escorting = (ship) => ship.order?.kind === "escort" && LIVE.has(ship.order.state);
  for (const ship of [...run.fleets.filter((each) => !escorting(each)), ...run.fleets.filter(escorting)]) {
    if (ship.gone) continue;
    ship.fromLng = ship.lng;
    ship.fromLat = ship.lat;
    // (The places of its course it passes today, from where it began: its day's way, as mines.js follows it.)
    ship.track = [[ship.lng, ship.lat]];
    ship.fought = false;
    // (A new home harbour: its side's harbour nearest the place asked for, if the sea leads there; then it makes for it.)
    if (ship.order && LIVE.has(ship.order.state) && ship.order.kind === "home") rehome(run, ship);
    if (ship.order && LIVE.has(ship.order.state) && ship.order.kind === "transport") {
      // (A landing the war room ordered says only who is carried and where to: where they go aboard is found now.)
      if (!ship.order.sailed && !ship.order.to) gather(run, ship);
      if (LIVE.has(ship.order.state)) embark(run, ship);
    }
    // (Troops are never left at sea aboard a ship with nowhere to go: one laden with no order standing turns back.)
    if (ship.cargo.length > 0 && !(ship.order && LIVE.has(ship.order.state))) turnBack(run, ship, ORDER_REASON_TEXTS.landingCameToNothing);
    const goal = goalOf(run, ship);
    if (!goal) continue;
    if (ship.order?.state === "standing") ship.order.state = "under-way";
    if (!ship.course || !ship.courseGoal || kmBetween(ship.courseGoal[0], ship.courseGoal[1], goal[0], goal[1], measure) > SAME_GOAL_KM) {
      ship.course = fleetCourse(run.atlas, [ship.lng, ship.lat], goal);
      ship.courseGoal = goal;
      ship.leg = 0;
      // (Beyond its range from its side's harbours it does not go: a fleet going home always may.)
      if (ship.course && ship.order.kind !== "port" && !keepsInRange(run, ship, ship.course)) {
        ship.course = null;
        if (ship.cargo.length > 0) turnBack(run, ship, ORDER_REASON_TEXTS.beachBeyondRange);
        else {
          ship.order.state = "stopped";
          ship.order.reason = ORDER_REASON_TEXTS.beyondRange;
        }
        continue;
      }
      if (!ship.course) {
        if (ship.cargo.length > 0 && ship.order.kind !== "port") {
          turnBack(run, ship, ORDER_REASON_TEXTS.noSeaToBeach);
          continue;
        }
        ship.order.state = "stopped";
        ship.order.reason = ORDER_REASON_TEXTS.noSea;
        if (ship.order.kind === "transport" && !ship.order.sailed) carryOn(run, ship);
        continue;
      }
    }
    // (A fleet that broke off goes home slower: it limps.)
    let left = ship.fig.pace * ship.speed * (ship.refit > 0 ? 0.7 : 1);
    while (left > 1e-6 && ship.leg + 1 < ship.course.length) {
      const end = ship.course[ship.leg + 1];
      const far = kmBetween(ship.lng, ship.lat, end[0], end[1], measure);
      if (far <= left) {
        ship.lng = end[0];
        ship.lat = end[1];
        ship.track.push([end[0], end[1]]);
        left -= far;
        ship.leg += 1;
        continue;
      }
      [ship.lng, ship.lat] = pointBetween(ship.lng, ship.lat, end[0], end[1], left / far, measure);
      left = 0;
    }
    if (ship.leg + 1 >= ship.course.length) ship.course = null;
  }
  // (No two lie on one place: those that lay still keep theirs, and the rest stand off them at sea.)
  const still = run.fleets.filter((ship) => !ship.gone && ship.fromLng === ship.lng && ship.fromLat === ship.lat);
  const went = run.fleets.filter((ship) => !ship.gone && !(ship.fromLng === ship.lng && ship.fromLat === ship.lat));
  const apartKm = separationKm(run.era);
  keepApart([...still, ...went], {
    atlas: run.atlas,
    apartKm,
    // (Never on land: one with no free water about it lies where it is.)
    ashore: () => false,
    move: (ship, place) => {
      ship.lng = place[0];
      ship.lat = place[1];
    },
  });
  stowCargo(run);
};

// Those aboard a transport stand where it is (after the day's marching and keeping apart, which they take no part in).
export const stowCargo = (run) => {
  for (const ship of run.fleets) {
    if (ship.gone || ship.cargo.length === 0) continue;
    for (const id of ship.cargo) {
      const troop = run.troopById?.get(id);
      if (!troop || troop.gone) continue;
      troop.lng = ship.lng;
      troop.lat = ship.lat;
      troop.region = -1;
      run.store.place(troop);
      troop.moved = 0;
    }
  }
};

// A transport come to its beach puts its cargo ashore: each formation stands a little inland of the beach and is
// ordered to take the region it landed in, conquering (an amphibious landing: run.give, as any order is). Its order
// is done, and it makes for its port.
export const landCargo = (run) => {
  for (const ship of run.fleets) {
    if (ship.gone || ship.cargo.length === 0 || !ship.order) continue;
    const order = ship.order;
    // At the beach of a landing: ashore there, conquering.
    if (order.kind === "transport" && order.sailed && order.to) {
      if (kmBetween(ship.lng, ship.lat, order.to[0], order.to[1], run.atlas.measure) > THERE_KM + 1) continue;
      const region = run.atlas.indexOf.get(order.landing);
      if (region === undefined) continue;
      const ashore = putAshore(run, ship, region, order.to);
      if (ashore.length > 0) run.give({ owner: ship.owner, by: order.by === "staff" ? "staff" : order.by, kind: "take", units: ashore, regions: [order.landing] });
      run.seaLog.push({ k: "landing", day: run.day, date: run.dateOf(run.day), owner: ship.owner, on: run.holders.holder(region), regionId: order.landing, name: run.regionName(region), formations: ashore.length });
      ship.order = { kind: "port", by: order.by, issued: run.dateOf(run.day), state: "standing" };
      ship.course = null;
      continue;
    }
    // Turned back (beaten off on the way): those aboard go ashore again in its port, under no order.
    if (order.kind === "port" && ship.port && kmBetween(ship.lng, ship.lat, ship.port[0], ship.port[1], run.atlas.measure) <= PORT_KM) {
      const harbour = nearestHarbour(run.atlas, ship.port[0], ship.port[1]);
      if (!harbour || !run.relations.together(ship.owner, run.holders.holder(harbour.region))) continue;
      putAshore(run, ship, harbour.region, ship.port);
      run.seaLog.push({ k: "turned-back", day: run.day, date: run.dateOf(run.day), owner: ship.owner, name: run.regionName(harbour.region) });
    }
  }
};

// Those aboard a ship put ashore in a region from the water off it (`from`): each a little inland of the beach.
// Returns their ids.
const putAshore = (run, ship, region, from) => {
  const inside = run.atlas.regions[region].at;
  const ashore = [];
  ship.cargo.forEach((id, index) => {
    const troop = run.troopById.get(id);
    if (!troop || troop.gone) return;
    const share = 0.08 + 0.04 * (index % 4);
    const [lng, lat] = pointBetween(from[0], from[1], inside[0], inside[1], share, run.atlas.measure);
    const at = run.atlas.regionAt(lng, lat) === region ? [lng, lat] : pointBetween(from[0], from[1], inside[0], inside[1], 0.3, run.atlas.measure);
    troop.lng = at[0];
    troop.lat = at[1];
    troop.region = region;
    run.store.place(troop);
    troop.aboard = "";
    troop.route = null;
    troop.works = 0;
    troop.beach = run.atlas.regions[region].id;
    run.say({ k: "landed", id: troop.id, owner: troop.owner, at: region, on: run.holders.holder(region) });
    run.entered(troop, region);
    ashore.push(troop.id);
  });
  ship.cargo = [];
  return ashore;
};

// ---- fighting -------------------------------------------------------------------------------

// What a fleet brings to a fight against the ships of the other side: its strength, its country and its type, and
// what its weapons are worth against each of them (arms.js weaponOn: none for a kind of ship it has no weapon for). A
// hidden ship among ships that cannot shoot back preys on them.
const powerOn = (ship, other) => {
  const weapon = weaponOn(ship.fig, other.fig.target);
  if (!weapon) return 0;
  return weapon.power * (ship.fig.hidden && !other.fig.armed ? PREYS_ON_UNARMED : 1);
};
const weightOf = (ship, against) => {
  let match = 0;
  if (against.length > 0) {
    let sum = 0;
    for (const other of against) sum += powerOn(ship, other);
    match = sum / against.length;
  }
  return (ship.strength / FULL_STRENGTH) * ship.quality * ship.attack * match * (ship.refit > 0 ? 0.6 : 1);
};
// From how far a fleet may bring another to battle: its weapon's reach on that kind of ship.
const contactKm = (ship, other) => weaponOn(ship.fig, other.fig.target)?.reach ?? 0;
// Whether the side of `ship` has found `other` today (sight.js). A run that has made no table finds everything.
const found = (run, ship, other) => (typeof run.found === "function" ? run.found(ship.owner, other) : true);
// How much more the side whose weapons reach the farther weighs, its first volley fired before the other can reply,
// at no reach at all for the other side.
export const STANDOFF = 0.5;
const keenOf = (ship) => (ship.order && LIVE.has(ship.order.state) ? KEEN[ship.order.kind] ?? 0.4 : KEEN.sail);
const nameOf = (run, ship) => ship.name || `${ship.owner} ${(ship.fig.name || ship.kind).toLowerCase()}`;

// What a place at sea is called: a sea the map knows within NAMED_SEA_KM, else off the nearest town, else "at sea".
export const seaPlaceName = (run, lng, lat) => {
  let best = null;
  for (const sea of list(run.input?.seas)) {
    const point = Array.isArray(sea?.point) ? sea.point : null;
    if (!point || !clean(sea.name)) continue;
    const km = kmBetween(lng, lat, point[0], point[1], run.atlas.measure);
    if (km <= NAMED_SEA_KM && (!best || km < best.km)) best = { km, name: `in the ${clean(sea.name).replace(/^the\s+/i, "")}` };
  }
  if (best) return best.name;
  for (const town of list(run.input?.cities)) {
    const km = kmBetween(lng, lat, Number(town?.lng), Number(town?.lat), run.atlas.measure);
    if (Number.isFinite(km) && km <= NAMED_TOWN_KM && clean(town?.name) && (!best || km < best.km)) best = { km, name: `off ${clean(town.name)}` };
  }
  return best ? best.name : "at sea";
};

// A fleet gone down: what it carried goes down with it.
const sink = (run, ship) => {
  ship.gone = true;
  ship.fate = "sunk";
  for (const id of ship.cargo) {
    const troop = run.troopById.get(id);
    if (troop && !troop.gone) run.finish(troop, "destroyed");
  }
  ship.cargo = [];
  run.say({ k: "sunk", id: ship.id, owner: ship.owner, kind: ship.kind });
};

// Where a fleet (or troops at sea) was a share of the way through the day: on the straight line from where it began
// the day to where it ended it.
const SHARES = Object.freeze([0, 0.25, 0.5, 0.75, 1]);
const placeAt = (run, thing, share) => (share >= 1 ? [thing.lng, thing.lat] : pointBetween(thing.fromLng, thing.fromLat, thing.lng, thing.lat, share, run.atlas.measure));
// How near two came to each other during the day, and when: { km, share }. Two fleets that crossed each other's
// course in the night met, whatever lies between where each began and ended the day.
const closest = (run, one, two) => {
  // (Two that lay still all day were as near all day as they are now.)
  if (one.sailedKm === 0 && two.sailedKm === 0) return { km: kmBetween(one.lng, one.lat, two.lng, two.lat, run.atlas.measure), share: 0 };
  let best = { km: Infinity, share: 1 };
  for (const share of SHARES) {
    const a = placeAt(run, one, share);
    const b = placeAt(run, two, share);
    const km = kmBetween(a[0], a[1], b[0], b[1], run.atlas.measure);
    if (km < best.km) best = { km, share };
  }
  return best;
};

// The day's fighting at sea: battles between hostile fleets that came within contact of each other at any time of
// the day, and troops at sea caught unescorted.
export const fightAtSea = (run) => {
  const { measure } = run.atlas;
  const live = run.fleets.filter((ship) => !ship.gone);
  if (live.length === 0) return;
  const sheet = sheetOf(measure);
  let travelled = 0;
  // (The longest reach any ship afloat has on another: how far round each the others are looked for.)
  let reach = 0;
  for (const ship of live) {
    for (const kind of ["ships", "submarines"]) if ((ship.fig.weapons[kind]?.reach ?? 0) > reach) reach = ship.fig.weapons[kind].reach;
    sheet.add(ship);
    ship.sailedKm = ship.fromLng === ship.lng && ship.fromLat === ship.lat ? 0 : kmBetween(ship.fromLng, ship.fromLat, ship.lng, ship.lat, measure);
    travelled = Math.max(travelled, ship.sailedKm);
  }
  const near = (lng, lat, km) => sheet.near(lng, lat, km).filter((ship) => !ship.gone && kmBetween(lng, lat, ship.lng, ship.lat, measure) <= km);
  // Every pair that came within contact, nearest first, each looked at once. (Each is filed at places along its day's
  // way, no farther apart than SAMPLE_KM: two that came within a reach of each other at any time of the day have
  // places within that reach and SAMPLE_KM of each other, and only those are looked at closer.)
  const SAMPLE_KM = Math.max(40, reach / 2);
  const along = sheetOf(measure);
  const samples = [];
  for (const ship of live) {
    const steps = Math.max(1, Math.ceil(ship.sailedKm / SAMPLE_KM));
    for (let step = 0; step <= steps; step += 1) {
      const at = step === steps ? [ship.lng, ship.lat] : step === 0 ? [ship.fromLng, ship.fromLat] : pointBetween(ship.fromLng, ship.fromLat, ship.lng, ship.lat, step / steps, measure);
      const place = { lng: at[0], lat: at[1], ship };
      along.add(place);
      samples.push(place);
      if (ship.sailedKm === 0) break;
    }
  }
  const candidates = new Map();
  for (const place of samples) {
    for (const other of along.near(place.lng, place.lat, reach + SAMPLE_KM)) {
      const [one, two] = place.ship.id < other.ship.id ? [place.ship, other.ship] : [other.ship, place.ship];
      if (one === two) continue;
      const key = `${one.id}|${two.id}`;
      if (!candidates.has(key)) candidates.set(key, [one, two]);
    }
  }
  const pairs = [];
  for (const [one, two] of candidates.values()) {
    {
      if (!run.relations.hostile(one.owner, two.owner)) continue;
      // (Two with nothing to fight each other with do not meet: each within reach of a weapon the other has for it.)
      // (And one must have found the other: what is not found cannot be aimed at, sight.js.)
      const within = Math.max(found(run, one, two) ? contactKm(one, two) : 0, found(run, two, one) ? contactKm(two, one) : 0);
      if (!(within > 0)) continue;
      // (Never nearer in the day than where they stand now less the way each came: no need to look closer.)
      if (kmBetween(one.lng, one.lat, two.lng, two.lat, measure) - one.sailedKm - two.sailedKm > within) continue;
      const met = closest(run, one, two);
      if (met.km <= within) pairs.push({ one, two, ...met });
    }
  }
  pairs.sort((a, b) => a.km - b.km || (a.one.id < b.one.id ? -1 : a.one.id > b.one.id ? 1 : a.two.id < b.two.id ? -1 : 1));
  for (const { one, two, share: when } of pairs) {
    if (one.gone || two.gone || one.fought || two.fought) continue;
    // (A fleet that fought lately is refitting: it seeks no battle, and keeps clear of one where it can. Two that are
    // both refitting do not meet; one that is not may bring the other to battle, the less likely for its keeping clear.)
    if (one.refit > 0 && two.refit > 0) continue;
    let chance = ENGAGE_LEAST + ENGAGE_SPAN * Math.max(one.refit > 0 ? 0 : keenOf(one), two.refit > 0 ? 0 : keenOf(two));
    if (one.refit > 0 || two.refit > 0) chance *= EVADES;
    // A hidden ship not looking for a fight slips away, unless what it met hunts its kind (it finds submarines).
    const slips = (sub, other) => sub.fig.hidden && keenOf(sub) < KEEN.attack && !(other.fig.seesSubmarines > 0);
    if (slips(one, two) || slips(two, one)) chance *= EVADES;
    if (drawFrom(`${run.seed}|sea|${run.day}|${one.id}|${two.id}`) >= chance) continue;
    // They met where each was then, and the battle holds them there.
    for (const ship of [one, two]) [ship.lng, ship.lat] = placeAt(run, ship, when);
    const lng = (one.lng + two.lng) / 2;
    const lat = (one.lat + two.lat) / 2;
    // Every fleet of the two sides near joins: one with whoever it is not hostile to and the other is.
    const sides = [[one], [two]];
    for (const ship of near(lng, lat, reach)) {
      if (ship === one || ship === two || ship.fought) continue;
      const withOne = run.relations.hostile(ship.owner, two.owner) && !run.relations.hostile(ship.owner, one.owner);
      const withTwo = run.relations.hostile(ship.owner, one.owner) && !run.relations.hostile(ship.owner, two.owner);
      if (withOne) sides[0].push(ship);
      else if (withTwo) sides[1].push(ship);
    }
    // (Each fires only on those its side has found; the side whose weapons reach the farther fires first, and the
    // more so the shorter the other's reach: STANDOFF.)
    const aimed = sides.map((side, index) => sides[1 - index].filter((other) => side.some((ship) => found(run, ship, other))));
    const reaches = sides.map((side, index) => side.reduce((most, ship) => Math.max(most, ...aimed[index].map((other) => contactKm(ship, other))), 0));
    const first = reaches[0] > reaches[1] ? 0 : reaches[1] > reaches[0] ? 1 : -1;
    const weights = sides.map((side, index) => side.reduce((sum, ship) => sum + weightOf(ship, aimed[index]), 0)
      * (first === index ? 1 + STANDOFF * (1 - reaches[1 - index] / reaches[index]) : 1)
      * (0.85 + 0.3 * drawFrom(`${run.seed}|sea-luck|${run.day}|${one.id}|${two.id}|${index}`)));
    const total = weights[0] + weights[1];
    if (!(total > 0)) continue;
    const share = weights[0] / total;
    const hard = 0.5 + 0.7 * Math.max(...sides.flat().map(keenOf));
    const told = sides.map((side, index) => {
      const mine = index === 0 ? share : 1 - share;
      const loss = (SEA_BATTLE_LOSS * hard * (1 - mine) * 2) / Math.sqrt(side.length);
      return side.map((ship) => {
        const before = ship.strength;
        // (A side nobody could fire on, for nobody found it, loses nothing.)
        const lost = weights[1 - index] > 0 ? Math.min(ship.strength, Math.max(1, loss) / ship.toughness) : 0;
        ship.strength -= lost;
        ship.fought = true;
        ship.refit = REFIT_DAYS;
        let broke = false;
        if (ship.strength <= SUNK_AT) {
          ship.strength = 0;
          sink(run, ship);
        } else if (mine < LOST_UNDER || ship.strength < BREAKS_AT) {
          broke = true;
          ship.order = { kind: "port", by: ship.order?.by ?? "staff", issued: run.dateOf(run.day), state: "standing", reason: ORDER_REASON_TEXTS.brokeOff };
          ship.course = null;
        }
        return { name: nameOf(run, ship), owner: ship.owner, before: Math.round(before), after: Math.round(ship.strength), ...(ship.gone ? { sunk: true } : {}), ...(broke ? { broke: true } : {}) };
      });
    });
    if (run.seaBattles.length < SEA_BATTLES_MOST) {
      run.seaBattles.push({
        // (By the two fleets that met: a fleet fights once a day, and its id is the war's alone. Counted by the run's own
        // battles, two theatres' runs fighting at sea the same day gave the same id: theatres.js lays them together.)
        id: `sea:${run.dateOf(run.day)}:${one.id}:${two.id}`,
        day: run.day,
        date: run.dateOf(run.day),
        place: seaPlaceName(run, lng, lat),
        lng,
        lat,
        warId: warIdOf(run, one.owner, two.owner),
        sides: sides.map((side) => [...new Set(side.map((ship) => ship.owner))]),
        fleets: told,
        winner: share >= 1 - LOST_UNDER ? 0 : share <= LOST_UNDER ? 1 : -1,
        ...(first >= 0 ? { first } : {}),
      });
    }
  }
  // Troops at sea that a hostile warship has come upon today, with none of their own side's warships about to screen
  // them, are cut up as they sail (or go down, with their ships). Those aboard a transport are its to lose: above.
  for (const troop of run.troops) {
    // (Those flying are the air's to catch: air.js.)
    if (troop.gone || troop.region >= 0 || troop.aboard || troop.flight) continue;
    let attack = 0;
    let screened = false;
    const sailed = kmBetween(troop.fromLng, troop.fromLat, troop.lng, troop.lat, measure);
    for (const ship of near(troop.lng, troop.lat, 2 * reach + sailed + travelled)) {
      // (Troops afloat are shipping: what a ship's guns for ships are worth, twice for a hidden one's.)
      const guns = weaponOn(ship.fig, "ships");
      if (!guns) continue;
      const { km } = closest(run, troop, ship);
      if (km <= 2 * guns.reach && run.relations.together(troop.owner, ship.owner)) screened = true;
      else if (km <= guns.reach && run.relations.hostile(troop.owner, ship.owner) && ship.refit <= 0) attack += (ship.strength / FULL_STRENGTH) * guns.power * (ship.fig.hidden ? PREYS_ON_UNARMED : 1) * ship.quality * ship.attack;
    }
    if (screened || !(attack > 0)) continue;
    const before = troop.strength;
    run.lose(troop, CONVOY_LOSS * Math.min(2, attack));
    run.seaLog.push({ k: "convoy", day: run.day, date: run.dateOf(run.day), owner: troop.owner, lost: Math.round(Math.min(before, CONVOY_LOSS * Math.min(2, attack))), sunk: troop.gone, place: seaPlaceName(run, troop.lng, troop.lat) });
  }
};

const warIdOf = (run, one, two) => {
  for (const war of list(run.wars)) {
    if (clean(war?.status) === "ended") continue;
    const a = list(war.sideA).map(nameKey);
    const b = list(war.sideB).map(nameKey);
    if ((a.includes(nameKey(one)) && b.includes(nameKey(two))) || (a.includes(nameKey(two)) && b.includes(nameKey(one)))) return clean(war.id);
  }
  return "";
};

// ---- blockades ------------------------------------------------------------------------------

// The places a country's coast is read at for a blockade, and how much it lives by the sea: its harbours (thinned to
// BLOCKADE_STATIONS), against its land borders with countries it is not at war with. Kept for the day.
const coastOf = (run, name) => {
  if (!run.coasts) run.coasts = new Map();
  const key = nameKey(name);
  if (run.coasts.has(key)) return run.coasts.get(key);
  const held = harboursHeldBy(run, name);
  let border = 0;
  const { atlas, holders } = run;
  for (let region = 0; region < atlas.regions.length; region += 1) {
    if (nameKey(holders.holder(region)) !== key) continue;
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      if (link.kind !== "land") continue;
      const other = holders.holder(link.a === region ? link.b : link.a);
      if (other && nameKey(other) !== key && !run.relations.hostile(name, other)) border += 1;
    }
  }
  const coast = { stations: stationsOf(held.map((harbour) => [harbour.lng, harbour.lat]), BLOCKADE_STATIONS), seaShare: seaShareOf(held.length, border) };
  run.coasts.set(key, coast);
  return coast;
};

// The day's blockades: each country fleets are blockading, with the pressure they lay on it today (dayPressure),
// added to the run's tally (run.blockadeLog).
export const pressBlockades = (run) => {
  run.coasts = null;
  const by = new Map();
  for (const ship of run.fleets) {
    if (ship.gone || !(ship.fig.blockade > 0) || ship.order?.kind !== "blockade" || !LIVE.has(ship.order.state)) continue;
    if (!run.relations.hostile(ship.owner, ship.order.against)) continue;
    const key = nameKey(ship.order.against);
    (by.get(key) ?? by.set(key, { name: ship.order.against, ships: [] }).get(key)).ships.push(ship);
  }
  if (by.size === 0) return;
  const km = (lngA, latA, lngB, latB) => kmBetween(lngA, latA, lngB, latB, run.atlas.measure);
  for (const [key, { name, ships }] of [...by].sort((one, other) => (one[0] < other[0] ? -1 : 1))) {
    const coast = coastOf(run, name);
    if (coast.stations.length === 0) continue;
    let reach = 0;
    const blockaders = ships.map((ship) => {
      const mine = ship.strength * ship.fig.blockade * ship.quality * ship.attack;
      const holds = holdsKm(ship);
      if (holds > reach) reach = holds;
      // (Less what the blockaded side's warships about it tie down.)
      let tied = 0;
      for (const other of run.seaSheet?.near(ship.lng, ship.lat, holds) ?? []) {
        if (other.gone || !run.relations.hostile(other.owner, ship.owner) || other.order?.kind === "port") continue;
        if (km(other.lng, other.lat, ship.lng, ship.lat) <= holds) tied += other.strength * (weaponOn(other.fig, "ships")?.power ?? 0) * other.quality * other.attack;
      }
      return { lng: ship.lng, lat: ship.lat, weight: mine > 0 ? (mine * mine) / (mine + tied) : 0, owner: ship.owner };
    });
    const today = dayPressure({ stations: coast.stations, blockaders, reach, km, seaShare: coast.seaShare });
    if (!(today.pressure > 0)) continue;
    const entry = run.blockadeLog.get(key) ?? { country: name, by: new Set(), sum: 0, covered: 0, days: 0, from: run.day };
    entry.sum += today.pressure;
    entry.covered += today.covered;
    entry.days += 1;
    for (const ship of ships) entry.by.add(ship.owner);
    run.blockadeLog.set(key, entry);
  }
};

// ---- the evening ----------------------------------------------------------------------------

// A fleet in a port its side holds is made good, and refits; a transport's or another's order that is done is let go.
export const fleetEvening = (run) => {
  for (const ship of run.fleets) {
    if (ship.gone) continue;
    // (One worn to nothing by fire from the air or the shore goes down: fires.js, airWar.js.)
    if (ship.strength <= SUNK_AT) {
      ship.strength = 0;
      sink(run, ship);
      continue;
    }
    if (ship.refit > 0) ship.refit -= 1;
    // A harbour the enemy has taken is no home: its fleets are given their side's nearest, and one lying in it with
    // none to go to is lost. (A fleet under an order goes on with it; one with none makes for its new home.)
    if (ship.port && run.relations.hostile(ship.owner, portHolder(run, ship.port))) {
      const water = waterAt(run.atlas, ship.lng, ship.lat);
      const home = homePortOf(run, ship.owner, ship.port, water < 0 ? null : water);
      if (home && run.courseKnown(home, [ship.lng, ship.lat])) {
        ship.port = home;
        if (!(ship.order && LIVE.has(ship.order.state))) {
          ship.order = { kind: "port", by: "staff", issued: run.dateOf(run.day), state: "standing", reason: ORDER_REASON_TEXTS.harbourTaken };
          ship.course = null;
        }
        run.say({ k: "rehomed", id: ship.id, owner: ship.owner });
      } else if (ship.state === "in-port") {
        ship.strength = 0;
        sink(run, ship);
        ship.fate = "taken";
        continue;
      } else {
        ship.port = null;
      }
    }
    const port = ship.port;
    const inPort = port && kmBetween(ship.lng, ship.lat, port[0], port[1], run.atlas.measure) <= PORT_KM && run.relations.together(ship.owner, portHolder(run, port));
    if (inPort && ship.strength < FULL_STRENGTH && !ship.fought) ship.strength = Math.min(FULL_STRENGTH, ship.strength + DOCKYARD_PER_DAY);
    if (ship.order?.kind === "port" && inPort && LIVE.has(ship.order.state)) ship.order.state = "done";
    if (ship.order?.kind === "sail" && ship.order.to && LIVE.has(ship.order.state)) {
      const goal = afloatAt(run, ship, ship.order.to);
      if (kmBetween(ship.lng, ship.lat, goal[0], goal[1], run.atlas.measure) <= THERE_KM) ship.order.state = "done";
    }
    ship.state = ship.fought ? "fighting" : inPort ? "in-port" : ship.refit > 0 ? "refitting" : "at-sea";
  }
};
// (Which harbour a port is, found once a run a port; who holds it, asked each time.)
const portHolder = (run, port) => {
  const ports = run.portRegions ?? (run.portRegions = new Map());
  const key = `${port[0]}|${port[1]}`;
  if (!ports.has(key)) ports.set(key, nearestHarbour(run.atlas, port[0], port[1])?.region ?? -1);
  const region = ports.get(key);
  return region >= 0 ? run.holders.holder(region) : "";
};

// ---- what the run keeps -------------------------------------------------------------------

// The fleets as the run leaves them (fleets.js records).
export const fleetsResult = (run) => run.fleets.filter((ship) => !ship.gone).map((ship) => fleetRecord({
  id: ship.id,
  owner: ship.owner,
  kind: ship.kind,
  unitType: ship.unitType,
  name: ship.name,
  lng: ship.lng,
  lat: ship.lat,
  strength: ship.strength,
  port: ship.port,
  refit: ship.refit,
  cargo: ship.cargo,
  order: ship.order && (LIVE.has(ship.order.state) || ship.order.reason) ? ship.order : null,
  state: ship.state,
  hidden: ship.fig.hidden,
})).filter(Boolean);

// What the run did at sea, for the turn to keep and tell and the map to draw: its battles; the blockades it pressed,
// each the mean of the run's days (runtime/naval/blockade.js withTurnBlockades keeps them, days and all). null where
// the run had no fleet and fought nothing at sea.
export const seaResult = (run) => {
  const days = Math.max(1, run.day);
  const blockades = [];
  for (const entry of run.blockadeLog.values()) {
    const pressure = entry.sum / days;
    if (!(pressure >= BLOCKADE_LEAST)) continue;
    blockades.push({ country: entry.country, by: [...entry.by].sort(), pressure: Math.round(pressure * 1000) / 1000, covered: Math.round((entry.covered / entry.days) * 1000) / 1000, days: entry.days });
  }
  if (run.fleets.length === 0 && run.seaBattles.length === 0 && blockades.length === 0 && run.seaLog.length === 0) return null;
  return { battles: run.seaBattles, blockades, log: run.seaLog };
};

// ---- a landing --------------------------------------------------------------------------------

// Formations sent across the sea to take a region by landing there (the story's `land`, the war room's Land): of the
// country's transports that are free, as many as lift them are ordered to carry them, and they are sent to the
// transports' port to go aboard; its warships nearest them are ordered to escort the transports. A country with no
// transports free sends them all the same, by whatever shipping it can find: they sail by themselves (march.js) under
// an order to take the region, and its warships escort them. Returns { carried, sailing, escorts } or null where
// there is nothing to send or nowhere to land.
//   troops   the formations sent (run troops)
//   region   the region to land in (atlas index)
//   by       who gave it: story, player or staff
export const landTroops = (run, owner, { troops, region, by = "story", escorts = 2 } = {}) => {
  const sent = list(troops).filter((troop) => !troop.gone && !troop.aboard && troop.owner === clean(owner));
  if (sent.length === 0 || region === undefined || region < 0) return null;
  const landing = run.atlas.regions[region];
  const free = run.fleets.filter((ship) => !ship.gone && ship.owner === clean(owner) && ship.fig.lift > 0 && ship.cargo.length === 0 && !(ship.order && LIVE.has(ship.order.state) && ship.order.kind === "transport"));
  const mid = sent.reduce((sum, troop) => [sum[0] + troop.lng / sent.length, sum[1] + troop.lat / sent.length], [0, 0]);
  free.sort((one, other) => kmBetween(one.lng, one.lat, mid[0], mid[1], run.atlas.measure) - kmBetween(other.lng, other.lat, mid[0], mid[1], run.atlas.measure) || (one.id < other.id ? -1 : 1));
  const covered = [];
  let carried = 0;
  let left = [...sent];
  for (const ship of free) {
    if (left.length === 0) break;
    const lift = liftOf(ship, run.arms);
    const load = left.slice(0, lift);
    left = left.slice(lift);
    // (It lies off the shore nearest them that it can sail to and sail from to the landing, and they go down to it to
    // go aboard.)
    const shore = shoreNear(run, owner, load, ship, landing);
    orderFleets(run, owner, [ship.id], { kind: "transport", by, landing: landing.id, landingName: landing.name, carry: load.map((troop) => troop.id), ...(shore ? { to: shore.off } : {}) });
    run.give({ owner, by, kind: "move", units: load.map((troop) => troop.id), to: shore ? shore.on : [ship.lng, ship.lat] });
    covered.push(ship.id);
    carried += load.length;
  }
  // Those no transport could take sail by whatever shipping there is, to take the region where they land.
  if (left.length > 0) {
    run.give({ owner, by, kind: "take", units: left.map((troop) => troop.id), regions: [landing.id] });
    for (const troop of left) covered.push(troop.id);
  }
  // The warships nearest them escort them.
  const warships = run.fleets.filter((ship) => !ship.gone && ship.owner === clean(owner) && ship.fig.armed && !(ship.fig.lift > 0) && !(ship.order && LIVE.has(ship.order.state) && ship.order.by !== "staff" && ship.order.by !== by));
  warships.sort((one, other) => (one.fig.role === "escort" ? 0 : 1) - (other.fig.role === "escort" ? 0 : 1) || kmBetween(one.lng, one.lat, mid[0], mid[1], run.atlas.measure) - kmBetween(other.lng, other.lat, mid[0], mid[1], run.atlas.measure) || (one.id < other.id ? -1 : 1));
  const guard = warships.slice(0, Math.max(0, escorts));
  if (guard.length > 0 && covered.length > 0) orderFleets(run, owner, guard.map((ship) => ship.id), { kind: "escort", by, cover: covered });
  return { carried, sailing: left.length, escorts: guard.length };
};
// Where formations go aboard: of the harbours of its own side's ground, the nearest the middle of them that the
// transport can sail to and from which there is water to the landing, as the place a transport lies off it (`off`)
// and the place on the shore they wait at (`on`). null where it has none.
const SHORES_TRIED = 12;
const shoreNear = (run, owner, troops, ship, landing) => {
  const mid = troops.reduce((sum, troop) => [sum[0] + troop.lng / troops.length, sum[1] + troop.lat / troops.length], [0, 0]);
  const sea = harboursOf(run.atlas);
  const found = [];
  for (const [region, nodes] of sea.byRegion) {
    if (!run.relations.together(owner, run.holders.holder(region))) continue;
    for (const at of nodes) if (opensOnSea(run.atlas, at)) found.push({ node: sea.nodes[at], at, km: kmBetween(sea.nodes[at].lng, sea.nodes[at].lat, mid[0], mid[1], run.atlas.measure) });
  }
  found.sort((one, other) => one.km - other.km || one.at - other.at);
  const beach = (sea.byRegion.get(landing.index) ?? []).filter((at) => opensOnSea(run.atlas, at)).map((at) => offshoreOf(run.atlas, sea.nodes[at]));
  for (const { node } of found.slice(0, SHORES_TRIED)) {
    const off = offshoreOf(run.atlas, node);
    if (!run.courseKnown([ship.lng, ship.lat], off) || (beach.length > 0 && !beach.some((place) => run.courseKnown(off, place)))) continue;
    const inside = run.atlas.regions[node.region].at;
    return { off, on: pointBetween(node.lng, node.lat, inside[0], inside[1], 0.1, run.atlas.measure) };
  }
  return null;
};

// A transport told whom to carry and where to land them, and no more (a landing the war room ordered: ops.js): it
// lies off the shore nearest them it can sail from to the landing, and they are sent down to it to go aboard.
const gather = (run, ship) => {
  const order = ship.order;
  const troops = list(order.carry).map((id) => run.troopById.get(id)).filter((troop) => troop && !troop.gone && !troop.aboard && troop.region >= 0);
  const region = run.atlas.indexOf.get(order.landing);
  const shore = troops.length > 0 && region !== undefined ? shoreNear(run, ship.owner, troops, ship, run.atlas.regions[region]) : null;
  if (!shore) {
    order.state = "stopped";
    order.reason = troops.length > 0 ? ORDER_REASON_TEXTS.noSea : ORDER_REASON_TEXTS.nobodyAboard;
    carryOn(run, ship);
    return;
  }
  order.to = shore.off;
  run.give({ owner: ship.owner, by: order.by, kind: "move", units: troops.map((troop) => troop.id), to: shore.on });
};

// A transport's order that came to nothing before it sailed: those it was to carry who are not aboard go by
// whatever shipping there is, under an order to take the region it was to land them in (march.js sails them).
const carryOn = (run, ship) => {
  const order = ship.order;
  const left = list(order.carry).map((id) => run.troopById?.get(id)).filter((troop) => troop && !troop.gone && !troop.aboard);
  if (left.length > 0 && order.landing) run.give({ owner: ship.owner, by: order.by, kind: "take", units: left.map((troop) => troop.id), regions: [order.landing] });
};
