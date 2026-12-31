/*! Open Historia — a turn's land war, handed to the forces engine and brought back © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine (runtime/forces/run.js) knows nothing of a turn: it is
// given a world's forces, a number of days and what happens on which day, and
// it answers with the forces afterwards and the regions that changed hands.
// This is the turn's side of that conversation, and it is the same whoever
// asks: a rehearsal in the war room, the run made before a time skip's story is
// written (so that the story is told how the war went), and the run that
// applies the story. The same world, days and seed are the same run.
//
//   before   who holds what, each country's weight, quality and mustering, the
//            towns, the lines and the hard ground are read from the world
//            (forcesInput); what the story's own events and the war ledger do
//            is laid out day by day (forcesMoments): a war begun, joined or
//            ended, how the story leans on a country's staff, and what the
//            story says of the ground. "if the ai wants something to happen,
//            the engine should make that happen" (the owner, 2026-11-15): a
//            region the story puts in a country's hands on a date is the
//            run's script (runtime/forces/director.js), told to it whole
//            before its first day, and the armies are made to get there
//   the run  a day at a time (runTurnForces), with the staff of every country
//            nobody plays
//   after    a region handed over in the world's records is put on the event
//            that tells that place, or told by the engine itself where none
//            does, as an ordinary control operation marked by: "front"
//            (forcesOnEvents), so the reveal, the region's history and every
//            reader of who holds what need nothing new. A town is told taken
//            on the day the ground it stands on is, which may be long before
//            its region is finished: ground follows the troops (ground.js)
//
// Nothing here needs the map or the model, and it loads in plain Node.

import { addGameDays, diffGameDays } from "../../runtime/gameDates.js";
import { ceasefireDaysLeft, resumeCeasefires } from "../../runtime/ceasefire.js";
import { openFactories } from "../../runtime/forces/production.js";
import { forcesSpan } from "../../runtime/forces/span.js";
import { airWorth, fieldedLandWorth, mixOf, readMilitary } from "../../runtime/fronts/military.js";
import { fliesAsAircraft } from "../../runtime/strikes.js";
import { decodeEventStrikes } from "./nativeFrontLedger.js";
import { forceGroupDescription, normalizeGroupOp } from "../../runtime/groups.js";
import { armsOf } from "../../runtime/unitTypeSets.js";
import { airfieldsOf } from "../../runtime/warSettings.js";
import { FULL_FIDELITY, FULL_STRENGTH, MEN_PER_FORMATION, STARVING_LOSS } from "../../runtime/forces/constants.js";
import { armySizeOf, standingSizeOf } from "../../runtime/forces/muster.js";
import { createCommander } from "../../runtime/forces/planner.js";
import { forcesEdgeOf, forcesRethinkOf } from "../../runtime/forces/edge.js";
import { FAIR_EDGE } from "../../runtime/forces/tilt.js";
import { normalizeWarOutcomes } from "../../runtime/warOutcomes.js";
import { copier, sizeOf } from "../../runtime/forces/copy.js";
import { createForcesRun, endedRun } from "../../runtime/forces/run.js";
import { seaResult } from "../../runtime/forces/naval.js";
import { readyForcesCore } from "../../runtime/forces/core/forcesCoreReady.js";
import { createStaff, plainStaff } from "../../runtime/forces/staff.js";
import { createAdvice, normalizeAdvised } from "../../runtime/forces/advised.js";
import { forewarnStaff } from "../../runtime/forces/intel.js";
import { carryOutOperations } from "../../runtime/forces/operations.js";
import { FOLLOWED_OPS, followersOf } from "../../runtime/forces/coalition.js";
import { carryOutStoryOrder, placeOf } from "../../runtime/forces/storyOrders.js";
import { strikeNow } from "../../runtime/forces/strikeFire.js";
import { scenarioStances } from "../../runtime/forces/scenarioFronts.js";
import { holdersOf, nameKey } from "../../runtime/forces/parties.js";
import { createTheatreRecorder, memberTest, restrictInput, runTheatres, theatreName, theatrePartOf, theatreSnapshot } from "../../runtime/forces/theatres.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { forceOrderWords, readForceOrder } from "../../runtime/forceOrders.js";
import { eventPartyNames } from "./eventParties.js";
import { newsDate, newsList, newsWords } from "../../runtime/forcesNewsWords.js";

// Who leads a country nobody plays: the commander (runtime/forces/planner.js createCommander), by what it has learnt
// (plannerPolicy.js) and nothing else. It reads its war and gives the plan its network puts first; it tries nothing
// out. "this is ridiculous" (the owner, 2026-11-29, of a 90-day skip whose war was still being fought after six
// minutes): most of a long war's time was its commanders trying plans on copies of it, every country at war every
// few days; held to a budget of trying, the copies were still four fifths of a late war's work. So a game's
// commander tries none (the owner, 2026-12-07: the net alone, at every difficulty and for a war on autopilot); the
// search is the arena's and the training's (planner.js `search`, `teacher`), never a turn's.
//
// The same commander at every difficulty, for those that fight a person and those that do not, and for a played
// country whose advisor commands its army (runtime/forces/advised.js): what the difficulty gives is its edge (runtime/forces/edge.js:
// how hard their troops strike, how fast they march, how many they field and how fast they are made good) and, on the
// lower levels, the pace at which the commanders that fight a person look at their war again (edge.js forcesRethinkOf:
// the same network, slower to answer). One is led otherwise: a country a scenario's designer meant to lose its war (meantLosers), by the
// plain staff (runtime/forces/staff.js plainStaff), which reads no network at all, at every level.
//
// And the ground: a war's day works out the ground its troops take in full (every stroke, line and neck, the narrow
// ground closed, each day painted into the ground tree at its finest, regions settled: runtime/forces/taking.js, ground.js),
// for every skip, whatever its length: the forecast and the applied run alike (the owner, 2026-12-01: every skip in
// full detail). (A skip of more than a fortnight was once worked out more coarsely, to be quicker; no longer.)
export const groundFidelityOf = () => FULL_FIDELITY;

// Of the wars, the countries that fight a person, as runtime/forces/edge.js weighs them (one reading of who is given the
// difficulty's edge, and so who is told of in its rule): nobody a person plays,
// at war with a country a person plays, and on no side of any war beside one. Nobody is handicapped against another
// player. Name keys.
export const facingPlayers = (wars, players) => {
  const played = new Set(list(players).map((name) => nameKey(name)).filter(Boolean));
  const facing = new Set();
  if (played.size === 0) return facing;
  // (Any level with an edge says who it weighs: Hard's, whatever the game's.)
  const weighed = forcesEdgeOf({ difficulty: "hard", players, wars });
  for (const war of list(wars)) {
    for (const name of [...list(war?.sideA), ...list(war?.sideB)]) if (weighed(name) !== FAIR_EDGE) facing.add(nameKey(name));
  }
  return facing;
};
// Of the wars, the countries a scenario's designer meant to lose them (warOutcomes.js): the loser of an outcome, in a
// war not over with its winner on the other side. Name keys.
export const meantLosers = (wars, outcomes) => {
  const rules = normalizeWarOutcomes(outcomes);
  const losers = new Set();
  if (rules.length === 0) return losers;
  for (const war of list(wars)) {
    if (clean(war?.status) === "ended") continue;
    const sides = [list(war?.sideA), list(war?.sideB)].map((side) => new Set(side.map((name) => nameKey(name))));
    for (const rule of rules) {
      for (const at of [0, 1]) if (sides[at].has(nameKey(rule.loser)) && sides[1 - at].has(nameKey(rule.winner))) losers.add(nameKey(rule.loser));
    }
  }
  return losers;
};

// The commander of a run, as a staff's `command` (runtime/forces/staff.js): the network alone for every country
// nobody plays, the plain staff for those meant to lose (`losers`, name keys). It keeps nothing of its own: how each
// war stood at its last look is kept with the world's staffs (run.staffs), from look to look and turn to turn.
export const gameCommander = ({ losers = new Set() } = {}) => {
  const learnt = createCommander();
  const leaderOf = (owner) => (losers.has(nameKey(owner)) ? "plain" : "learnt");
  const command = (run, owner, posture) => (leaderOf(owner) === "plain" ? plainStaff : learnt)(run, owner, posture);
  command.leaderOf = leaderOf;
  return command;
};

// The mark on what the engine itself wrote into a turn's events: the same as
// the old engine's, so that a turn applied a second time takes it out again
// (frontTurn.js stripFrontOps) and the world applies it as it always did.
export const FORCES_MARK = "front";
// How a country's staff may be leaned on by the story.
export const POSTURES = Object.freeze(["defend", "attack", "all-out"]);
// The share of a country's people that can bear arms, where nobody says: neither the scenario (its warSettings
// `manpowerShare`) nor the country itself.
const MANPOWER_SHARE = 0.12;

// All the men a country's people can give under arms: the share of them that can bear arms. That is the scenario's
// share for every country (warSettings `manpowerShare`, a percent; MANPOWER_SHARE where it gives none), or a country's
// own where the scenario counts countries' military figures and its own is MORE. Never less: the scenario's share is
// the floor. A figure the game rated as the army a country keeps in peace (the United Kingdom 4, Ireland 1, in a
// reported save: the sheet's figures stand over the author's, runtime/militaryStats.js) is no measure of the men it can
// call up, and read as one it left a country "with no men" after a front or two ("it says I have no manpower, check
// and have plenty", a player, 2026-10-28; fronts/manpower.js shareOf keeps the same rule). A scenario that wants fewer
// men under arms everywhere lowers its own share, and a country with more raises its own above it.
// Infinity for one whose people nobody knows: it is held to nothing. What its peacetime army is raised within
// (forces/begin.js) and its call-ups and replacements are drawn from (menLeft below).
// NONE for a country that keeps no army: where the scenario counts countries' military figures and its land figure is
// 0 ("land 0 is no army"). It is given no peacetime army (begin.js), calls up nobody (run.js callUp, its staff's, the
// story's and the war room's alike: ops.js reserveLeft), stands nobody up on a scenario's front (scenarioFronts.js),
// and what its author placed is all it has, never brought back up to strength.
//   readers    peopleOf, militaryOf, recruitmentAccess (frontTurn.js frontWorldReaders)
//   military   whether the scenario counts countries' own military figures
//   share      the scenario's share, in percent (warSettings `manpowerShare`), or null for MANPOWER_SHARE
//   standing   opening strengths and old roster migrations use the full population.
//              Only fresh call-ups and replacements depend on current control.
export const menOfPeople = (readers = {}, { military = true, share = null, standing = false } = {}) => (owner) => {
  const figures = military ? readMilitary(typeof readers.militaryOf === "function" ? readers.militaryOf(owner) : null) : null;
  if (figures && !(figures.land > 0)) return 0;
  const people = typeof readers.peopleOf === "function" ? Number(readers.peopleOf(owner)) : 0;
  if (!(people > 0)) return Infinity;
  const base = Number(share) > 0 ? Number(share) / 100 : MANPOWER_SHARE;
  const own = figures ? figures.manpowerShare : 0;
  const available = standing ? 1 : readers.recruitmentAccess?.(owner) ?? 1;
  const pool = people * (own > 0 ? Math.max(base, own / 100) : base);
  // Past casualties are charged against the same national pool as the
  // roster. Reopening the campaign must not make them eligible again.
  const lost = readers.lostFromService?.(owner) ?? 0;
  return Math.max(0, Math.floor(pool * available) - lost);
};
// The engine's own reports gather the changes of hands of so many days into one event.
export const REPORT_DAYS = 30;
export const REPORT_NAMES_MOST = 3;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// One of the story's lines carried out by itself: what it does, or, where the engine fails at it, what `failed` says.
// The failure stays with that line (it is told in the console for whoever looks), never with the whole period's war.
const alone = (doing, failed) => {
  try {
    return doing();
  } catch (error) {
    console.warn("[forces] a story line could not be carried out:", error);
    return failed();
  }
};

// How many days a turn's run covers, the date of each of its days, and the day an event falls on: runtime/forces/span.js,
// where the map reads them back from too.
export { forcesSpan };

// What the story's events and the war ledger do during the period, by the day
// each falls on: [{ day, wars?, holder?: { regionId, group }, script?: { regionId | from, land },
// posture?: { owner, posture } }]. `script` is what the story says of whose land a region is (or, with
// `from`, all the land a country holds): the run is told all of it before its first day and makes it so by
// that day (runtime/forces/director.js). `holder` is a group's area, which is so from its day.
//   events      the turn's events (those the engine wrote itself are left out)
//   warsAfter   the wars as the ledger leaves them, where it changed them
//   postures    [{ owner, posture, date? }]: how the story leans on a country's staff
//   orderOwners (id) => who gave the player's order of that id (runtime/humanPolities.js orderOwner): an event that
//               resolves a player's own order (its impacts.actionIds) carries that player's word for its own troops,
//               and an order line of its for that player's country is the player's command (`commander`), carried out
//               as the war room would (storyOrders.js). "Whose voice" is the prompt's: [Directing the War] tells the
//               model to write a player's troops' lines only there, as the player gave them
export const forcesMoments = ({ events = [], warsBefore = [], warsAfter = null, postures = [], fromDate = "", days = 0, dayOf = () => 0, orderOwners = null } = {}) => {
  const moments = [];
  const dayOn = (date) => {
    const day = diffGameDays(fromDate, date);
    return day === null ? 0 : Math.max(0, Math.min(Math.max(0, days - 1), day));
  };
  // The wars: each record the ledger added or changed takes effect on its own day, in the order of those days.
  // A shift starts on day zero. Expiry at the closing boundary
  // belongs to the next run. Do not clamp it onto this run's last day.
  const due = list(warsBefore).filter(war => {
    const left = ceasefireDaysLeft(war, fromDate);
    return left !== null && left < days && days > 0;
  });
  if (Array.isArray(warsAfter) || due.length) {
    // A report of fighting on or after expiry is evidence of the
    // resumption, not its date. Let the scheduled morning below own
    // that transition, even if a different side also joined the war.
    const dated = new Map(list(warsBefore).filter(war => war?.status === "ceasefire" && war.ceasefireUntil)
      .map(war => [war.id, war.ceasefireUntil]));
    const after = (Array.isArray(warsAfter) ? warsAfter : list(warsBefore)).map(war =>
      war?.status === "active" && dated.has(war.id)
        ? { ...war, status: "ceasefire", ceasefireUntil: dated.get(war.id) } : war);
    const before = new Map(list(warsBefore).map((war) => [clean(war?.id), JSON.stringify([war?.status, war?.sideA, war?.sideB])]));
    const changed = after.filter((war) => before.get(clean(war?.id)) !== JSON.stringify([war?.status, war?.sideA, war?.sideB]))
      .map((war) => ({ war, day: dayOn(war?.status === "ended" ? war?.endedDate || war?.lastUpdatedDate : before.has(clean(war?.id)) ? war?.lastUpdatedDate || war?.startedDate : war?.startedDate || war?.lastUpdatedDate) }));
    for (const war of due) {
      const day = dayOn(war.ceasefireUntil);
      if (!changed.some(change => !change.war && change.day === day)) changed.push({ day });
    }
    const gone = list(warsBefore).filter((war) => !after.some((other) => clean(other?.id) === clean(war?.id)));
    let standing = list(warsBefore);
    if (gone.length) {
      standing = standing.filter(war => !gone.includes(war));
      moments.push({ day: 0, wars: standing });
    }
    for (const { war, day } of changed.sort((a, b) => a.day - b.day)) {
      if (war) standing = [...standing.filter((other) => clean(other?.id) !== clean(war?.id)), war];
      const step = due.length ? resumeCeasefires(standing, addGameDays(fromDate, day)) : standing;
      if (!war && step === standing) continue;
      standing = step;
      moments.push({ day, wars: standing });
    }
  }
  for (const event of list(events)) {
    if (clean(event?.source) === FORCES_MARK) continue;
    const day = Math.min(Math.max(0, days - 1), dayOf(event));
    const impacts = isRecord(event?.impacts) ? event.impacts : {};
    for (const op of list(impacts.regionControlOps)) {
      if (op?.by === FORCES_MARK || fold(op?.op) !== "control" || !clean(op?.toCode)) continue;
      if (op?.wholeCountry === true) {
        if (clean(op?.fromCode)) moments.push({ day, script: { from: clean(op.fromCode), land: clean(op.toCode) } });
      } else if (clean(op?.regionId)) moments.push({ day, script: { regionId: clean(op.regionId), land: clean(op.toCode), ...(clean(op?.heldBy) ? { heldBy: clean(op.heldBy) } : {}) } });
    }
    for (const transfer of list(impacts.regionTransfers)) {
      if (!clean(transfer?.toCode)) continue;
      if (transfer?.wholeCountry === true) {
        if (clean(transfer?.fromCode)) moments.push({ day, script: { from: clean(transfer.fromCode), land: clean(transfer.toCode) } });
      } else if (clean(transfer?.regionId)) moments.push({ day, script: { regionId: clean(transfer.regionId), land: clean(transfer.toCode), ...(clean(transfer?.heldBy) ? { heldBy: clean(transfer.heldBy) } : {}) } });
    }
    // What the story tells the armies (runtime/forceOrders.js), on the event's day: storyOrders.js carries it out. Those
    // for a country whose player's own order this event resolves are that player's command.
    const commanders = new Set(typeof orderOwners === "function" ? list(impacts.actionIds).map((id) => nameKey(orderOwners(clean(id)))).filter(Boolean) : []);
    for (const line of list(impacts.forces)) {
      const order = readForceOrder(line);
      if (order) moments.push({ day, order, ...(commanders.has(nameKey(order.country)) ? { commander: nameKey(order.country) } : {}) });
    }
    // The strikes it tells of by aircraft are flown, on its day, by its wings that reach the place (forces/air.js storyBomb, through the run's door for strikes: forces/strikeFire.js).
    for (const strike of decodeEventStrikes(impacts.strikes, event?.id)) {
      if (strike.problem || !fliesAsAircraft(strike.weapon)) continue;
      moments.push({ day, bomb: { owner: strike.side, target: strike.objective, count: strike.count, ref: `${clean(event?.id)}|${strike.id}` } });
    }
    for (const raw of list(impacts.groupOps)) {
      const op = raw?.by === FORCES_MARK ? null : normalizeGroupOp(raw);
      if (!op || (op.op !== "take" && op.op !== "create" && op.op !== "release")) continue;
      for (const regionId of op.regionIds) moments.push({ day, holder: { regionId, group: op.op === "release" ? "" : op.name } });
    }
  }
  for (const entry of list(postures)) {
    const owner = clean(entry?.owner);
    if (!owner || !POSTURES.includes(entry?.posture)) continue;
    moments.push({ day: entry.date ? dayOn(entry.date) : 0, posture: { owner, posture: entry.posture } });
  }
  return moments.sort((one, other) => one.day - other.day);
};

// Who holds a region as the period begins, by its id (forcesInput's readers): its controller, lawful owner and group.
const regionHoldersOf = (readers = {}) => {
  const areas = isRecord(readers?.groupAreas) ? readers.groupAreas : {};
  return (regionId) => {
    const id = clean(regionId);
    if (!id) return [];
    return [typeof readers?.controllerOf === "function" ? readers.controllerOf(id) : "", typeof readers?.sovereignOf === "function" ? readers.sovereignOf(id) : "", areas[id] ?? ""].map(clean).filter(Boolean);
  };
};

// (Exported for the turn's theatres, forcesTurnCore.js: who holds each region as the period begins.)
export { regionHoldersOf };

// Whether a moment of the period (forcesMoments) is a theatre's (forcesInput `within`; `mine`, runtime/forces/theatres.js
// memberTest): the wars as they stand (each theatre reads those of its own), and the script, a group's area, a lean on
// a staff, a bomb or an order given to one of its countries. Its theatre is the one that ties the two together
// (theatreLinksOf), so no other theatre is told it.
//   regionHolders   (regionId) => who holds that region as the period begins
export const momentWithin = (moment, mine, regionHolders = () => []) => {
  if (moment?.wars) return true;
  if (moment?.script) return mine(moment.script.land) || (Boolean(moment.script.from) && mine(moment.script.from));
  if (moment?.holder) return (Boolean(moment.holder.group) && mine(moment.holder.group)) || regionHolders(moment.holder.regionId).some(mine);
  if (moment?.posture) return mine(moment.posture.owner);
  if (moment?.bomb) return mine(moment.bomb.owner);
  if (moment?.order) return mine(moment.order.country);
  return true;
};

// What the period ties together for a war fought in theatres (runtime/forces/theatres.js planTheatres): { links, busy }.
// Links: the sides of each war the ledger opens or changes on a day of it; a group and the region whose area it is
// given; a story order's country and whoever holds the place it names; a bomb's and the place it falls on; an
// operation's and the place it is about; an agent's and the country it is in. Busy: those at war in it, and those the
// story gives orders to.
export const theatreLinksOf = ({ moments = [], atlas, readers = {}, cities = [], seas = [], operations = null, spies = [] } = {}) => {
  const links = [];
  const busy = [];
  if (!atlas) return { links, busy };
  const regionHolders = regionHoldersOf(readers);
  const areas = isRecord(readers?.groupAreas) ? readers.groupAreas : {};
  const holders = holdersOf(atlas, { controllerOf: readers?.controllerOf, sovereignOf: readers?.sovereignOf, groupOf: (id) => clean(areas[id]), isGroup: readers?.isGroup });
  const probe = { atlas, holders, input: { cities, seas } };
  const heldAt = (region) => (region >= 0 ? [holders.holder(region), holders.land(region), holders.sovereign(region)] : []);
  const placeHolders = (place, owner) => {
    try {
      const found = placeOf(probe, place, owner);
      return found && found.region >= 0 ? heldAt(found.region) : [];
    } catch {
      return [];
    }
  };
  for (const moment of list(moments)) {
    if (moment.wars) {
      for (const war of list(moment.wars)) {
        const sides = [...list(war?.sideA), ...list(war?.sideB)].map(clean).filter(Boolean);
        links.push(sides);
        if ((clean(war?.status) || "active") === "active") busy.push(...sides);
      }
    }
    if (moment.holder) links.push([moment.holder.group, ...regionHolders(moment.holder.regionId)]);
    if (moment.order) {
      links.push([moment.order.country, ...(moment.order.place ? placeHolders(moment.order.place, moment.order.country) : [])]);
      busy.push(moment.order.country);
    }
    if (moment.bomb) links.push([moment.bomb.owner, ...placeHolders(moment.bomb.target, moment.bomb.owner)]);
  }
  for (const operation of list(operations)) {
    const region = Array.isArray(operation?.focus) ? atlas.regionAt(Number(operation.focus[0]), Number(operation.focus[1])) : -1;
    links.push([operation?.owner, ...heldAt(region)]);
  }
  for (const spy of list(spies)) links.push([spy?.owner, spy?.target]);
  return { links: links.map((names) => names.map(clean).filter(Boolean)), busy: busy.map(clean).filter(Boolean) };
};

// What the engine is given of a world.
//   readers   who holds and owns each region, each country's weight, military figures, mustering and people
//             (frontTurn.js frontWorldReaders)
//   players   the countries and groups people play: their formations are theirs to command
//   access    (owner, host) => whether host lets owner's troops onto its ground
//   seaOpen   (owner) => false where a blockade the world records shuts its sea (forcesTurnCore.js seaOpenOf): read with
//             the fleets' command of each coast, runtime/forces/naval.js commandSea
//   seaWorthOf  (owner) => what its ships are worth against an ordinary country's (0: it has no navy)
//   seas      the seas the map names ([{ name, aliases, point }]: Game/AI/placement.js seasForMap)
//   military  whether the scenario counts countries' own military figures (warSettings mechanics.military)
//   manpowerShare  the scenario's share of a country's people that can be called up, in percent, or null (menOfPeople)
//   mechanics the scenario's war switches the run reads (warSettings mechanics; forcesTurnCore.js settingFrom), each on
//             unless it is false: muster (off, a call-up comes in at once), fatigue (off, nobody tires: run.js), walls (off, the world's fortified lines count for nothing:
//             run.js), attrition (off, the weather wears nobody down: run.js)
//   weather  { seed, zones, freezing } where the scenario has seasons and weather (warSettings mechanics.weather): the
//             campaign's own seed, its climate zones and the water that freezes (runtime/forces/warWeather.js
//             warWeatherOf; conditions.js); null for none
//   script    more of what is to be so on which day, beside what the events say: [{ day, regionId | from, land }]
//   command   who leads the countries nobody plays, as a staff's `command` (runtime/forces/staff.js): the
//             commander, by what it has learnt, where none is given (gameCommander)
//   drawFills whether what falls for being surrounded is to be drawn: the run hands out the leaves each fill took
//             (runtime/forces/ground.js fill) for the map
//   recordTracks  whether the way each formation goes is kept with its forces, for the map's arrows
//             (runtime/forces/tracks.js): for a turn's run, whose forces the world keeps
//   spies     the world's agents, where the game has espionage: a country nobody plays digs in against the attacks
//             its agents carry off (runtime/forces/intel.js forewarnStaff). [] where it has none
//   difficulty  the game's difficulty (runtime/difficulty.js): the edge the countries that fight a person are given
//             (runtime/forces/edge.js, the one table), and on the lower levels the days between their commanders' looks
//             (edge.js forcesRethinkOf). It gives them no other commander
//   outcomes  the scenario's wars meant to end one way (warSettings outcomes): their losers are led by the plain staff
//   edgeOf    (owner) => more of an edge, beside the difficulty's (a blockade's shortage: forcesApply.js), multiplied in
//   orderOwners  (id) => who gave the player's order of that id (forcesMoments)
//   operations  the Boards' operations under way that move troops (runtime/forces/operations.js readOperations): on
//             the first day those not yet sent are, and those no longer under way are called off. null leaves the
//             Boards out
//   navies   whether the game keeps navies: what crosses the sea goes in its country's transports (forces/air.js)
//   air      whether the game's war has aircraft (its wings are the forces' own: forces/wings.js)
//   airTransport  whether the game carries troops by air (the Wars feature's air transport switch): no formation is
//            flown anywhere where it does not (forces/air.js airlift)
//   advised  the played countries whose advisor commands their war, and what their players have decided of it
//            ({ land, sea, air, ask, answers }: runtime/forces/advised.js; Game/AI/advisorAutopilot.js advisedForces)
//   within   one theatre of a war fought in theatres (runtime/forces/theatres.js: { keys | rest, not }): what happens on
//            the period's days to its own countries alone (momentWithin), and what the story told their staffs. The
//            run's input is restricted to it besides (theatres.js restrictInput: runTurnTheatre)
export const forcesInput = ({ within = null, advised = null, industry = null, world = {}, atlas, cities = [], readers = {}, fromDate = "", requestedDays = 0, toDate = "", seed = "", era = 2, players = [], events = [], warsAfter = null, postures = [], access = null, seaOpen = null, seaWorthOf = null, seas = [], military = true, manpowerShare = null, mechanics = null, terrainAreas = [], weather = null, script = [], command = null, drawFills = false, recordTracks = false, spies = [], difficulty = "", outcomes = [], edgeOf = null, orderOwners = null, operations = null, navies = false, air = false, airTransport = true } = {}) => {
  const span = forcesSpan({ fromDate, toDate, requestedDays, events });
  // (The ships and aircraft the war is fought with are the scenario's unit types, an old save's carried-over set among
  // them, and its merchant shipping: runtime/unitTypeSets.js.)
  const arms = armsOf(world, { era, date: fromDate });
  const moments = forcesMoments({ events, warsBefore: world.wars, warsAfter, postures, fromDate, days: span.days, dayOf: span.dayOf, orderOwners });
  const mine = within ? memberTest(within) : null;
  const regionHolders = regionHoldersOf(readers);
  const byDay = new Map();
  for (const moment of moments) if (!mine || momentWithin(moment, mine, regionHolders)) (byDay.get(moment.day) ?? byDay.set(moment.day, []).get(moment.day)).push(moment);
  // (A theatre is told the wars any of its countries fights: runtime/forces/theatres.js restrictInput.)
  const warsOf = (wars) => (mine ? list(wars).filter((war) => [...list(war?.sideA), ...list(war?.sideB)].some(mine)) : wars);
  // How the story leans on each staff, and where it pulled troops back from: what it said in turns before stands
  // (world.forces postures and holdOff, state.js) until it says otherwise, and what it says in this one is kept for the
  // next (`standing`). "posture~X~defend" holds "from then", as [Directing the War] tells it, not for a period. A
  // scenario's front stands its countries under a posture the same way, from the game's first day
  // (runtime/forces/scenarioFronts.js). The run's end drops those of countries no longer at war (runTurnForces).
  const stored = normalizeForces(world.forces);
  const ofMine = (entries) => (mine ? entries.filter((entry) => mine(entry.owner)) : entries);
  const leaning = new Map(ofMine(stored.postures).map((entry) => [fold(entry.owner), entry.posture]));
  const leaned = new Map(ofMine(stored.postures).map((entry) => [fold(entry.owner), entry]));
  const holdOff = new Map(ofMine(stored.holdOff).map((entry) => [`${nameKey(entry.owner)}|${entry.regionId}`, entry]));
  const regionIdOf = (region) => (region >= 0 ? clean(atlas?.regions?.[region]?.id) : "");
  const lean = (run, owner, posture, day) => {
    leaning.set(fold(owner), posture);
    leaned.set(fold(owner), { owner: clean(owner), posture, since: run.dateOf(day) });
    // (Told to fight again, it may go back where it was pulled out of.)
    if (posture !== "defend") for (const key of [...holdOff.keys()]) if (key.startsWith(`${nameKey(owner)}|`)) holdOff.delete(key);
  };
  // A story order carried out for a country, and what stands of it: the posture it gives, and the region a withdraw
  // pulled its troops out of (held off) or a send sent them to (no longer held off). Each order stands or fails by
  // itself: one the engine cannot carry out is told as not done, and the period's war goes on (`alone`).
  const carry = (run, day, order, commander = "") => alone(() => carryOne(run, day, order, commander), () => ({ done: false, reason: "the order could not be carried out" }));
  const carryOne = (run, day, order, commander) => {
    const came = carryOutStoryOrder(run, order, { played, commander });
    if (came.posture) lean(run, order.country, came.posture, day);
    const placed = came.done && order.place && (order.op === "withdraw" || order.op === "send") ? placeOf(run, order.place, order.country) : null;
    const regionId = placed ? regionIdOf(placed.region) : "";
    if (regionId && order.op === "withdraw") holdOff.set(`${nameKey(order.country)}|${regionId}`, { owner: clean(order.country), regionId, since: run.dateOf(day) });
    if (regionId && order.op === "send") holdOff.delete(`${nameKey(order.country)}|${regionId}`);
    return came;
  };
  // (Those the story told anything of their own in the period: no lead member's word directs them.)
  const told = new Set(moments.filter((moment) => moment.order).map((moment) => nameKey(moment.order.country)));
  const militaryOf = (name) => readMilitary(typeof readers.militaryOf === "function" ? readers.militaryOf(name) : null);
  const readiness = readers.defenceReadinessOf ?? (() => 1);
  const groupAreas = isRecord(readers.groupAreas) ? readers.groupAreas : {};
  const underArms = new Map();
  const menOf = menOfPeople(readers, { military, share: manpowerShare });
  const played = new Set(list(players).map((name) => nameKey(name)));
  for (const formation of stored.formations) underArms.set(fold(formation.owner), (underArms.get(fold(formation.owner)) ?? 0) + (formation.strength / FULL_STRENGTH) * MEN_PER_FORMATION[era]);
  // Who was meant to lose, by the wars as they stand and as the ledger leaves them.
  const wars = [...list(world.wars), ...list(warsAfter)];
  const losers = meantLosers(wars, outcomes);
  // (The difficulty's edge: runtime/forces/edge.js. All four of its figures reach the run through edgeOf: power on how
  // hard its troops strike and are hurt, pace on their march, mend on their replacements, reserves on its army's size.)
  const byDifficulty = forcesEdgeOf({ difficulty, players, wars });
  const more = typeof edgeOf === "function" ? edgeOf : null;
  const edgeFor = (owner) => {
    const base = byDifficulty(owner);
    const also = more ? more(owner) : null;
    return also ? { power: base.power * also.power, pace: base.pace * also.pace, reserves: base.reserves * also.reserves, mend: base.mend * also.mend } : base;
  };
  return {
    // What the period ties together, for a war fought in theatres (runtime/forces/theatres.js planTheatres `links`,
    // `busy`): theatreLinksOf.
    theatreLinks: () => theatreLinksOf({ moments, atlas, readers, cities, seas, operations, spies }),
    atlas,
    forces: world.forces,
    ...(industry && { industry }),
    wars: warsOf(world.wars),
    peaceTreaties: world.peaceTreaties,
    drawFills: drawFills === true,
    // (A turn's war is worked out in full, always: the coarse way is a training copy's alone, planner.js.)
    fidelity: FULL_FIDELITY,
    recordTracks: recordTracks === true,
    days: span.days,
    date: fromDate,
    dateOf: span.dateOf,
    daysSince: span.daysSince,
    seed,
    era,
    cities,
    controllerOf: readers.controllerOf,
    sovereignOf: readers.sovereignOf,
    groupOf: (id) => clean(groupAreas[id]),
    isGroup: readers.isGroup,
    kinOf: readers.groupOwnerOf,
    // The town the game names as a country's capital, where it names one (its sheet of statistics).
    capitalOf: typeof readers.capitalOf === "function" ? readers.capitalOf : null,
    access,
    seaOpen,
    seaWorthOf: readers.defenceReadinessOf && seaWorthOf ? owner => seaWorthOf(owner) * readiness(owner, "navy") : seaWorthOf,
    seas,
    navies: navies === true,
    // The war in the air (forces/airWar.js): the wings are the forces' own (forces/wings.js); what each country's
    // aircraft are worth. A game without aircraft flies none of them.
    shipping: arms.shipping,
    airfields: airfieldsOf(world),
    airTransport: airTransport !== false,
    airOf: (owner) => (military ? airWorth(militaryOf(owner)) || 1 : 1) * readiness(owner, "air"),
    fortifications: world.fortifications,
    terrainAreas,
    // (Whether troops tire: the scenario's fatigue switch. run.js)
    fatigue: mechanics?.fatigue !== false,
    // (Whether the world's fortified lines count: the scenario's walls switch. run.js)
    walls: mechanics?.walls !== false,
    // (Whether the weather wears troops down: the scenario's attrition switch, the same that keeps its ledger,
    // warAndPeace.js. run.js)
    attrition: mechanics?.attrition !== false,
    // (Its edge's power is put on its troops as each is enlisted, through edgeOf: run.js. Not here too.)
    // (Each region's type, as the Workshop sets its going: counted whatever the terrain switch says. runtime/forces/conditions.js)
    regionTypes: world.regionTypes,
    // (The seasons and weather, where the scenario has them: { seed, zones, freezing }. runtime/forces/conditions.js skyOn)
    weather,
    // (A country that keeps no army, land 0, has only what its author placed: they fight at the land arm's least.)
    qualityOf: (owner) => (military ? fieldedLandWorth(militaryOf(owner)) || 1 : 1) * readiness(owner, "land"),
    // (The scenario's own unit types: a formation of a troop type fights, moves and takes ground as its type says,
    // and a call-up may be of one. runtime/forces/troopTypes.js)
    unitTypes: arms.unitTypes,
    mixOf: (owner) => (military ? mixOf(militaryOf(owner)) : null),
    // (As many more or fewer as its edge's reserves say: tilt.js.)
    armySizeOf: (owner) => Math.round(armySizeOf(typeof readers.strengthOf === "function" ? readers.strengthOf(owner) : 1) * edgeFor(owner).reserves),
    edgeOf: edgeFor,
    // (How long a call-up takes to come in, by its country's curve; with the scenario's muster switch off, at once:
    // runtime/forces/muster.js calledUp of no table.)
    musterOf: mechanics?.muster === false ? null : readers.musterOf,
    // The men it can still call on: all its people can give, less those under arms already.
    menLeft: (owner) => Math.max(0, menOf(owner) - Math.round(underArms.get(fold(owner)) ?? 0)),
    players,
    // (Of them, those whose advisor commands their war, and how their players' decisions are read as the run goes.)
    advised: normalizeAdvised(advised),
    advice: createAdvice(advised),
    script: [...list(script), ...moments.filter((moment) => moment.script).map((moment) => ({ day: moment.day, ...moment.script }))],
    // Every country nobody plays is led by the commander (runtime/forces/planner.js): it reads its war and
    // decides, by what it has learnt, which way of fighting it calls for (gameCommander: the same at every
    // difficulty, and it tries nothing out). And one that has an agent inside an enemy's country reads that enemy's
    // plans as they stand at each of its looks, and prepares for them (runtime/forces/intel.js).
    // The stance each fights in, from one source each, in turn: what the story told it, this turn or before, which stands
    // until it says otherwise (`leaning`: the world's postures, those a scenario's fronts stood up on its first day
    // among them); else the stance the scenario's author gave its side (scenarioFronts.js scenarioStances); else its
    // staff's own judgement, by its side's strength and whether its country began the war (staff.js judgedPosture).
    staff: createStaff({
      players,
      advised,
      // (On the lower levels the commanders that fight a person look at their war less often: edge.js forcesRethinkOf.
      // Not a meant loser's plain staff, nor anybody in a war no person fights.)
      every: forcesRethinkOf({ difficulty, players, wars, except: losers }),
      postureOf: (owner) => leaning.get(fold(owner)) ?? "",
      stanceOf: scenarioStances(world.scenarioFronts),
      command: typeof command === "function" ? command : gameCommander({ losers }),
      forewarn: list(spies).length > 0 ? forewarnStaff({ spies, feints: stored.feints, played: players }) : null,
    }),
    // Where the story pulled a country's troops back from: its staff sends none there on any look, the first of a
    // run's included, until the story sends them there itself or tells it to fight again (runtime/forces/staff.js).
    heldOff: (owner, region) => holdOff.size > 0 && holdOff.has(`${nameKey(owner)}|${regionIdOf(region)}`),
    standing: {
      postures: () => [...leaned.values()],
      holdOff: () => [...holdOff.values()],
      // (A posture stands no longer once its country is at war no more: runTurnForces, as the run ends.)
      endPeace: (atWar) => {
        for (const [key, entry] of [...leaned]) {
          if (atWar(entry.owner)) continue;
          leaned.delete(key);
          leaning.delete(key);
        }
      },
    },
    onDay: Object.assign((run, day) => {
      // (The Boards' operations, through the same door as every order, before any staff looks: operations.js. What
      // was sent is the run's own (run.sent), kept with a checkpoint of it.)
      if (day === 0 && Array.isArray(operations)) run.sent = carryOutOperations(run, mine ? operations.filter((operation) => mine(operation?.owner)) : operations, { sent: stored.sent, played });
      for (const moment of byDay.get(day) ?? []) {
        if (moment.wars) run.setWars(warsOf(moment.wars));
        if (moment.holder) run.setHolder(moment.holder.regionId, moment.holder);
        if (moment.posture) lean(run, moment.posture.owner, moment.posture.posture, day);
        // (A strike the story tells of by aircraft is flown now, in its moment's turn, by the country's wings that reach
        // the place, through the run's one door for strikes from outside (runtime/forces/strikeFire.js strikeNow); a
        // line that cannot be carried out fails alone, never the period's war.)
        if (moment.bomb) alone(() => strikeNow(run, { by: moment.bomb.owner, place: clean(moment.bomb.target), fly: Math.max(1, Math.round(Number(moment.bomb.count) || 1)), ref: clean(moment.bomb.ref) }), () => null);
        if (moment.order) {
          const came = carry(run, day, moment.order, moment.commander ?? "");
          run.storyOrders.push({ day, line: forceOrderWords(moment.order), ...came, ...(moment.commander ? { player: true } : {}) });
          // A coalition's lead member's word directs its members nobody plays that were told nothing of their own
          // (runtime/forces/coalition.js), as the old engine's lead member's orders did (fronts/orders.js takesOrder).
          if (came.done && FOLLOWED_OPS.includes(moment.order.op)) {
            for (const member of followersOf(run.wars, moment.order.country, { played, own: told })) carry(run, day, { ...moment.order, country: member });
          }
        }
      }
    }, {
      // (What a checkpoint of the run keeps of it, and the same put back: how the story has leant on each staff, since
      // when, and where it pulled troops back from: what stands of it, `standing`.)
      kept: () => ({ leaning, leaned, holdOff }),
      resume: (was) => {
        leaning.clear();
        for (const [key, posture] of was.leaning) leaning.set(key, posture);
        leaned.clear();
        for (const [key, entry] of was.leaned) leaned.set(key, entry);
        holdOff.clear();
        for (const [key, entry] of was.holdOff) holdOff.set(key, entry);
      },
    }),
  };
};

// What the war did to each country besides the ground, counted a day at a time as the run goes (the old battlefields'
// dawn.js effort and attrition.js, which the turn's weariness and war resources read: runtime/warWeariness.js,
// runtime/warResources.js):
//   effort      [{ name, advanced, troopDays, warDays }]: formation-days at war, of them advancing (attacking or
//               conquering, on the move or in a fight), and the days it had formations at war
//   attrition   [{ name, lost, men, troopDays, harshDays, days, weather }]: the strength (100 a formation) its
//               formations lost to being out of supply and to the weather, not to the fighting (`weather` the share of it
//               the cold and heat took: the run's own, run.js evening, conditions.js weatherLossOf), its formation-days
//               at war, and of them those out in harsh weather (the same skies: run.sky)
const createWarCount = (run, era) => {
  const effort = new Map();
  const worn = new Map();
  const entryOf = (map, troop, made) => map.get(troop.key) ?? map.set(troop.key, made(troop.owner)).get(troop.key);
  let before = new Map();
  return {
    // Before the day: each formation's strength, for what the day's hunger took.
    morning: () => {
      before = new Map();
      for (const troop of run.troops) if (!troop.gone) before.set(troop, troop.strength);
    },
    evening: () => {
      const atWar = new Set();
      for (const [troop, had] of before) {
        // (Hunger takes STARVING_LOSS a day from one that has run dry, and all that is left of one that gives up for it.)
        if (troop.dry > 0) {
          const lost = troop.gone ? had : Math.min(had, STARVING_LOSS);
          if (lost > 0) entryOf(worn, troop, (name) => ({ name, lost: 0, troopDays: 0, harshDays: 0 })).lost += lost;
        }
        if (troop.gone || !run.relations.atWar(troop.owner)) continue;
        atWar.add(troop.key);
        const done = entryOf(effort, troop, (name) => ({ name, advanced: 0, troopDays: 0, warDays: 0 }));
        done.troopDays += 1;
        if ((troop.mode === "attack" || troop.mode === "conquer") && (troop.moved > 2 || troop.fought)) done.advanced += 1;
        const wornBy = entryOf(worn, troop, (name) => ({ name, lost: 0, troopDays: 0, harshDays: 0 }));
        wornBy.troopDays += 1;
        // (Out in cold or heat today, in the weather the run fights in.)
        if (troop.region >= 0 && typeof run.sky === "function") {
          const sky = run.sky(troop.region);
          if (sky.cold + sky.heat > 0) wornBy.harshDays += 1;
        }
      }
      for (const key of atWar) effort.get(key).warDays += 1;
    },
    write: (days) => ({
      effort: [...effort.values()],
      // (With what the weather took of each, the run's own count of it: run.attrition.)
      attrition: [...new Set([...worn.keys(), ...(run.attrition?.keys() ?? [])])].map((key) => {
        const entry = worn.get(key) ?? { name: run.attrition.get(key).owner, lost: 0, troopDays: 0, harshDays: 0 };
        const weather = run.attrition?.get(key)?.strength ?? 0;
        const lost = entry.lost + weather;
        return { ...entry, lost: Math.round(lost * 10) / 10, men: Math.round((lost / FULL_STRENGTH) * MEN_PER_FORMATION[era]), days, weather: Math.round(weather * 10) / 10 };
      }),
    }),
    // (What a checkpoint of the run keeps of the count, as data, and the same put back: runTurnForces.)
    kept: () => ({ effort, worn }),
    resume: (was) => {
      effort.clear();
      for (const [key, entry] of was.effort) effort.set(key, entry);
      worn.clear();
      for (const [key, entry] of was.worn) worn.set(key, entry);
    },
  };
};

// A country nobody plays that was at war in the period and is at peace as it ends DEMOBILISES: its army is brought
// back to the size it keeps in peace (muster.js standingSizeOf of its weight), what it is still calling up called off
// first, then its formations standing at home under no order stood down, the newest first, as the war room's
// stand-down stands them down; those it has sent somewhere are never stood down here. Their men go home to their
// people. Returns { forces, home: Map(name key => { owner, strength }) }.
//   foughtIn   the name keys of those that were at war on some day of the period
//   weightOf   (name) => its weight in a land war
export const demobilise = (forces, { foughtIn = new Set(), fights = () => false, players = [], weightOf = () => 1 } = {}) => {
  const played = new Set(list(players).map((name) => nameKey(name)));
  const byOwner = new Map();
  for (const formation of forces.formations) (byOwner.get(nameKey(formation.owner)) ?? byOwner.set(nameKey(formation.owner), []).get(nameKey(formation.owner))).push(formation);
  const gone = new Set();
  const home = new Map();
  let callups = forces.callups;
  for (const [key, mine] of [...byOwner].sort((one, other) => (one[0] < other[0] ? -1 : one[0] > other[0] ? 1 : 0))) {
    const owner = mine[0].owner;
    if (!foughtIn.has(key) || played.has(key) || fights(owner)) continue;
    callups = callups.filter((callup) => nameKey(callup.owner) !== key);
    const over = mine.length - Math.max(1, standingSizeOf(weightOf(owner)));
    if (!(over > 0)) continue;
    const idNumber = (id) => Number(/(\d+)$/.exec(String(id))?.[1]) || 0;
    const standing = mine.filter((formation) => !formation.order && (formation.mode === "station" || formation.mode === "ease" || !formation.mode))
      .sort((one, other) => idNumber(other.id) - idNumber(one.id)).slice(0, over);
    for (const formation of standing) {
      gone.add(formation.id);
      const entry = home.get(key) ?? home.set(key, { owner, strength: 0 }).get(key);
      entry.strength += formation.strength;
    }
  }
  if (gone.size === 0 && callups === forces.callups) return { forces, home };
  return { forces: normalizeForces({ ...forces, formations: forces.formations.filter((formation) => !gone.has(formation.id)), callups }), home };
};

// A turn's land war: the run, stepped (yielding to the page every few days
// where `pause` is given), and its result.
//   onDay            (day, days, run) => void, as each day is done: for the player to see the war going on (`run` the
//                    engine's run as that evening leaves it, to be read and never changed: the designer's rehearsal
//                    counts its losses by; none where the war is fought in theatres)
//   checkpointEvery  so many days apart (1: every morning), and on the last morning, the run is checkpointed
//                    (runtime/forces/run.js checkpoint): `checkpoints`, [{ day, checkpoint }], beside the result. 0 for
//                    none. "auto": as far apart as costs the least, the checkpoints and the days fought again together
//                    (checkpointGap)
//   checkpointBytes  the most its checkpoints may hold, as runtime/forces/copy.js guesses it (the ground tree's pages
//                    shared with the checkpoint before). Past it every other one is let go, and they are taken twice as
//                    far apart from then on (and so on). `peak`, beside them: the most they held
//   from             a checkpoint of this very run (the same world, seed and script, and the same days until its
//                    morning: resumeDayOf), gone on with from its morning with this input
//   theatres         where a world's wars may be fought each in a theatre of its own, at once (runtime/forces/
//                    theatres.js), how: { execute(job, { onDay }) => { done, abort } } (forcesTurnCore.js: on the turn
//                    worker's cores), or {} (this thread, theatre after theatre: localTurnTheatres, each going on from
//                    `from(theatre's name)` where that gives a checkpoint of it); `begin`, the theatres an earlier run
//                    of the same turn ended with, begun with as they are (theatres.js runTheatres `begin`: the same
//                    theatres, the same ids, so each finds its checkpoint by name). The war is the same however its theatres
//                    are fought. Fought in theatres, it has `theatres` beside the result, [{ name, theatre, kept }] (each
//                    theatre's checkpoints, as runTurnTheatre keeps them), in place of `checkpoints`; where the war is
//                    one theatre it is fought as one run, as it is with none given
export const runTurnForces = async ({ theatres = null, ...given } = {}) => {
  // (The ground is fought in the engine's core, WebAssembly: loaded once, before the first war. forcesCoreReady.js)
  await readyForcesCore();
  if (theatres) {
    const fought = await runTurnTheatres(given, theatres);
    if (fought) return fought;
    // (Come to be one theatre: what its theatres' cores kept of them is let go before the one run keeps its own, never
    // two wars' worth held at once.)
    theatres.forget?.();
  }
  return runTurnWhole(given);
};

// The war fought as one run.
const runTurnWhole = async ({ pause = null, pauseEvery = 10, onDay = null, checkpointEvery = 0, checkpointBytes = Infinity, from = null, ...given } = {}) => {
  const input = forcesInput(given);
  return fightTurnRun(input, { pause, pauseEvery, onDay, checkpointEvery, checkpointBytes, from }, (fought) => finishTurn(given, input, fought.run.result(), {
    count: fought.count.write(fought.run.day),
    foughtIn: fought.foughtIn,
    fights: (owner) => fought.run.relations.fights(owner),
    ...(fought.every > 0 ? { kept: { checkpoints: fought.checkpoints, peak: fought.peak } } : {}),
  }));
};

// A clock run lives in the worker. Keep the terrain, staffs and orders in
// memory between mornings. Only the day's reports start over. In particular
// `drawn` is part of the engine's reserve calculation and must stay cumulative.
export const openForcesClock = (given, funding) => {
  const readers = { ...given.readers };
  const input = forcesInput({ ...given, readers });
  const run = createForcesRun(input);
  const drawn = new Map();
  return {
    release: () => run.release(),
    supply(next, industry, peopleOf) {
      // Refresh the census only. The opening service roll and cumulative
      // new recruits still count against that day's pool exactly once.
      if (peopleOf) readers.peopleOf = peopleOf;
      // Only accepted days carry stock, progress and paid shifts forward.
      // Refresh inputs even when the defence appropriation is unchanged.
      run.factories = openFactories(industry, run.day);
      // The readers in this run close over this exact map. Reset countries
      // leaving shortage as well as those whose cover has just run out.
      const changed = new Set();
      for (const key of funding.keys()) if (!next.has(key)) changed.add(key);
      for (const [key, value] of next) {
        const old = funding.get(key);
        if (!old || old.land !== value.land || old.navy !== value.navy || old.air !== value.air) changed.add(key);
      }
      if (!changed.size) return;
      for (const key of changed) {
        if (next.has(key)) funding.set(key, next.get(key));
        else funding.delete(key);
      }
      run.refreshReadiness(changed);
    },
    step() {
      const day = run.day;
      if (day > 0) {
        run.openBattles.clear();
        run.losses.clear();
        run.attrition.clear();
        run.blockadeLog.clear();
        for (const key of ["battles", "seaBattles", "seaLog", "airPaths", "flips", "captures", "log", "incidents", "fillsMade"]) run[key] = [];
      }
      const lostWings = run.wings.filter(wing => wing.gone).length;
      const count = createWarCount(run, run.era);
      count.morning();
      run.step();
      count.evening();
      input.standing?.endPeace?.(owner => run.relations.atWar(owner));
      const result = run.result();
      result.days = 1;
      // The blockade log covers this day alone. seaResult divides by the
      // length of the reporting period, not the age of the campaign.
      if (day > 0) {
        result.seas = seaResult({ ...run, day: 1 });
        result.forces.seas = normalizeForces({ v: result.forces.v, formations: [], seas: result.seas }).seas;
      }
      if (result.air) result.air.lost -= lostWings;
      result.incursions = result.incursions.filter(entry => entry.date === input.dateOf(day));
      for (const row of result.drawn) {
        const total = row.men;
        row.men -= drawn.get(row.owner) ?? 0;
        drawn.set(row.owner, total);
      }
      result.drawn = result.drawn.filter(row => row.men > 0);
      // Troops stood down before the run began are returned exactly once.
      const today = day ? { ...given, fromDate: input.dateOf(day), world: {} } : given;
      return finishTurn(today, { ...input, dateOf: n => input.dateOf(day + n) }, result, {
        count: count.write(1), foughtIn: new Set(), fights: owner => run.relations.atWar(owner),
      });
    },
  };
};

// A run of a turn's war stepped to its last day, checkpointed as runTurnForces says, and counted (createWarCount).
//   watch   the run of one theatre (runTurnTheatre): { job, onDay(record), made(run) }: each day's record of it
//           (runtime/forces/theatres.js createTheatreRecorder) to onDay, those of the days before the checkpoint it
//           goes on from first, as they were kept with it; made(run) as the run is made
// `read({ run, count, foughtIn, checkpoints, peak, every })`: what is made of it as it ends, and what this gives. The run
// is let go of the engine's core after it (run.js endedRun), as it is where the war is called off or fails.
const fightTurnRun = (input, how, read) => endedRun(createForcesRun(input, how.from?.turn ? how.from.engine : how.from), async (run) => read(await stepTurnRun(run, input, how)));

const stepTurnRun = async (run, input, { pause = null, pauseEvery = 10, onDay = null, checkpointEvery = 0, checkpointBytes = Infinity, from = null, watch = null } = {}) => {
  if (typeof watch?.made === "function") watch.made(run);
  const count = createWarCount(run, run.era);
  const foughtIn = new Set();
  const recorder = watch ? createTheatreRecorder(run, watch.job) : null;
  const records = recorder && Array.isArray(from?.records) ? [...from.records] : [];
  // (A checkpoint of a turn's run is the engine's run's (run.js checkpoint) with what is counted here beside it, each
  // copied for the run that goes on from it: a checkpoint may be gone on from again.)
  if (from?.turn) {
    const was = copier()(from.turn);
    count.resume(was.count);
    for (const key of was.foughtIn) foughtIn.add(key);
    if (recorder && was.watch) recorder.resume(was.watch);
  }
  // (A theatre's days before the checkpoint, as they were: they are those of this run.)
  if (recorder) for (const record of records) watch.onDay?.(record);
  const checkpoints = [];
  const auto = checkpointEvery === "auto";
  const every = auto ? 1 : Math.max(0, Math.round(Number(checkpointEvery) || 0));
  const most = Number(checkpointBytes) > 0 ? Number(checkpointBytes) : Infinity;
  // (The fewest days apart they are taken, doubled each time some are let go; and, with "auto", what they and the days
  // cost, in time: which mornings are checkpointed changes nothing of the run, only how much of it is fought again.)
  let stride = every;
  let last = 0;
  let held = 0;
  let peak = 0;
  let checking = 0;
  let checks = 0;
  let stepping = 0;
  let stepped = 0;
  const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  // (A theatre's checkpoint keeps what its watch had read, and its days' records: pointed at, not copied. `bytes`: what
  // it made new, the engine's run's and what is counted here (each formation's last day, each region's holders, for a
  // theatre's watch) alike: counted by the engine's alone, the checkpoints held more than they were let.)
  const checkpoint = () => {
    let bytes = 0;
    const engine = run.checkpoint();
    const turn = copier([], { counted: (made) => { bytes += made; } })({ count: count.kept(), foughtIn, ...(recorder ? { watch: recorder.kept() } : {}) });
    return { engine, turn, ...(recorder ? { records: records.slice() } : {}), bytes: engine.bytes + bytes + (recorder ? 16 + 8 * records.length : 0) };
  };
  // (What the checkpoints kept hold in all, each thing they share counted once, less what they point at uncopied.)
  const holding = () => sizeOf(checkpoints.map((entry) => entry.checkpoint), checkpoints.flatMap((entry) => [...entry.checkpoint.engine.shared, ...(entry.checkpoint.records ?? [])]));
  const due = (day) => {
    if (!auto) return day % stride === 0;
    return day - last >= Math.max(stride, checkpointGap(input.days, checks > 0 && stepped > 0 ? checking / checks / (stepping / stepped) : 0));
  };
  for (let day = run.day; day < input.days; day += 1) {
    // (Not on the first morning: going on from there is fighting the run whole.)
    if (every > 0 && day > 0 && due(day)) {
      const began = clock();
      const made = checkpoint();
      checking += clock() - began;
      checks += 1;
      last = day;
      checkpoints.push({ day, checkpoint: made });
      held += made.bytes;
      peak = Math.max(peak, held);
      while (held > most && checkpoints.length > 1) {
        stride *= 2;
        // (Every other one let go, the newest kept: by the day where they lie on multiples of the stride.)
        if (auto) for (let at = checkpoints.length - 2; at >= 0; at -= 2) checkpoints.splice(at, 1);
        else for (let at = checkpoints.length - 1; at >= 0; at -= 1) if (checkpoints[at].day % stride !== 0) checkpoints.splice(at, 1);
        held = holding();
      }
    }
    const began = clock();
    count.morning();
    run.step();
    count.evening();
    stepping += clock() - began;
    stepped += 1;
    for (const troop of run.troops) if (!troop.gone && run.relations.atWar(troop.owner)) foughtIn.add(troop.key);
    if (recorder) {
      const record = recorder.day();
      records.push(record);
      watch.onDay?.(record);
    }
    if (typeof onDay === "function") onDay(day + 1, input.days, run);
    if (typeof pause === "function" && (day + 1) % pauseEvery === 0) await pause();
  }
  if (every > 0) {
    const made = checkpoint();
    checkpoints.push({ day: run.day, checkpoint: made });
    peak = Math.max(peak, held + made.bytes);
  }
  // (A posture, a scenario's front's or the story's, stands no longer once its country is at war no more.)
  input.standing?.endPeace?.((owner) => run.relations.atWar(owner));
  return { run, count, foughtIn, checkpoints, peak, every };
};

// What a turn's war comes to, from its run's result (or its theatres' laid together): those nobody plays at peace as it
// ends go home (demobilise), and what the turn takes off the countries' people and gives back.
//   count     { effort, attrition }: createWarCount's, as written
//   foughtIn  the name keys of those at war on some day of it; fights(owner): whether one is at war as it ends
//   kept      { checkpoints, peak } of one run, or { theatres } of theatres: beside the result
const finishTurn = (given, input, result, { count, foughtIn, fights, kept = null }) => {
  // A war that ended in the period: those nobody plays go home to their peacetime armies (demobilise).
  const readers = given.readers ?? {};
  const after = demobilise(result.forces, { foughtIn, fights, players: given.players, weightOf: (owner) => (typeof readers.strengthOf === "function" ? readers.strengthOf(owner) : 1) });
  // The men who go home: those demobilised, and those of the formations stood down since the last turn (state.js
  // `returned`: the war room's stand-down), a formation's men for each full strength.
  const men = MEN_PER_FORMATION[Math.max(0, Math.min(3, Math.round(Number(input.era) || 0)))];
  const returned = new Map();
  for (const entry of [...normalizeForces(given.world?.forces).returned, ...after.home.values()]) {
    const key = nameKey(entry.owner);
    const known = returned.get(key) ?? returned.set(key, { name: entry.owner, men: 0 }).get(key);
    known.men += Math.round((entry.strength / FULL_STRENGTH) * men);
  }
  // What the turn takes off the countries' people and gives back (frontApply.js withFrontManpower reads it as the old
  // engine's), and what the war did to each besides the ground (createWarCount): the turn's weariness and war resources.
  const manpower = result.drawn.map((entry) => ({ name: entry.owner, drawn: entry.men, returned: returned.get(nameKey(entry.owner))?.men ?? 0 }));
  for (const [key, entry] of returned) if (!result.drawn.some((drawn) => nameKey(drawn.owner) === key)) manpower.push({ name: entry.name, drawn: 0, returned: entry.men });
  // (`dates`: the date of each of its days, 0 its first morning, as data: the result is sent between threads, where a
  // way of asking goes nowhere. What it tells by a day's number alone, a path flown or fired, is dated by it: warLog.js.)
  const dates = Array.from({ length: Math.max(0, Number(result.days) || 0) + 1 }, (_, day) => input.dateOf(day));
  return { ...result, forces: after.forces, manpower, ...count, fromDate: given.fromDate, dates, ...(kept ?? {}) };
};

// One theatre of a turn's war (runtime/forces/theatres.js), fought out: its input (forcesInput `within` the theatre,
// restricted to it: theatres.js restrictInput) run to its last day as runTurnForces runs one, each day's record of it to
// `onDay`, and its part (theatres.js theatrePartOf), with what was counted (`extra`: the war count, who fought, who
// fights as it ends) and, where it was checkpointed, what was kept (`extra.kept`: { before, checkpoints, peak }, for
// the applied run of the same turn to go on from: `from`, { before, checkpoint: { day, checkpoint } }).
export const runTurnTheatre = async (given, job, { onDay = null, pause = null, pauseEvery = 1, checkpointEvery = 0, checkpointBytes = Infinity, from = null } = {}) => {
  const input = restrictInput(forcesInput({ ...given, within: job }), job);
  let before = from?.before ?? null;
  return fightTurnRun(input, {
    pause,
    pauseEvery,
    checkpointEvery,
    checkpointBytes,
    from: from?.checkpoint?.checkpoint ?? null,
    watch: {
      job,
      onDay,
      made: (run) => {
        if (!before) before = theatreSnapshot(run);
      },
    },
  }, (fought) => {
    const { run } = fought;
    const fights = [...new Set(run.troops.filter((troop) => !troop.gone && run.relations.fights(troop.owner)).map((troop) => troop.key))].sort();
    return theatrePartOf(run, {
      job,
      before,
      extra: {
        count: fought.count.write(run.day),
        foughtIn: [...fought.foughtIn].sort(),
        fights,
        kept: fought.every > 0 ? { before, checkpoints: fought.checkpoints, peak: fought.peak } : null,
        resumed: from?.checkpoint ? from.checkpoint.day : null,
      },
    });
  });
};

// A turn's theatres fought in this thread, one after another (runTurnForces `theatres` with no `execute`).
//   from   (name) => what runTurnTheatre goes on from for the theatre of that name (theatres.js theatreName), or null
// Each can be called off as a core's can (abort): it stops at the end of its day. A theatre let go where it is joined
// to another, or as the war is called off, fought on to its last day beside those that are fought.
const localTurnTheatres = (given, { pause = null, checkpointEvery = 0, checkpointBytes = Infinity, from = null } = {}) => (job, { onDay = null } = {}) => {
  let called = false;
  const heard = () => {
    if (called) throw Object.assign(new Error("The theatre's run was called off."), { aborted: true });
  };
  const between = async () => {
    heard();
    if (typeof pause === "function") await pause();
    heard();
  };
  return {
    // (Each theatre's checkpoints held to its share of what they may hold: as many shares as there are theatres.)
    done: runTurnTheatre(given, job, { onDay, pause: between, pauseEvery: 1, checkpointEvery, checkpointBytes: checkpointBytes / Math.max(1, Number(job.step) || 1), from: typeof from === "function" ? from(theatreName(job)) : null }),
    abort: () => {
      called = true;
    },
  };
};

// A turn's war fought in theatres (runTurnForces `theatres`); null where it is one theatre, or came to be one.
const runTurnTheatres = async ({ pause = null, pauseEvery = 10, onDay = null, checkpointEvery = 0, checkpointBytes = Infinity, from = null, ...given }, how = {}) => {
  const input = forcesInput(given);
  const { links, busy } = input.theatreLinks();
  const local = localTurnTheatres(given, { pause, checkpointEvery, checkpointBytes, from: how.from ?? null });
  // (A theatre its core could not fight, or that no core could be had for, is fought here: the same days, told again
  // only past those its core told.)
  const execute = typeof how.execute !== "function" ? local : (job, { onDay: record }) => {
    let told = 0;
    let called = false;
    let current = how.execute(job, {
      onDay: (entry) => {
        told = Math.max(told, entry.day);
        record(entry);
      },
    });
    const done = Promise.resolve(current.done).catch((error) => {
      // (A theatre called off is not fought again here, whatever its core ended with.)
      if (error?.aborted || called) throw error;
      current = local(job, {
        onDay: (entry) => {
          if (entry.day > told) record(entry);
        },
      });
      return current.done;
    });
    return {
      done,
      abort: () => {
        called = true;
        current.abort();
      },
    };
  };
  // (How far the war has got, for the player: the theatres' days on the whole, never going back.)
  const reached = new Map();
  let told = 0;
  const tell = (job, day) => {
    if (typeof onDay !== "function") return;
    reached.set(theatreName(job), day);
    let sum = 0;
    for (const value of reached.values()) sum += value;
    const now = Math.floor(sum / reached.size);
    if (now > told) {
      told = now;
      onDay(now, input.days);
    }
  };
  const out = await runTheatres({
    input,
    links,
    begin: how.begin ?? null,
    busy,
    pause,
    execute: (job, { onDay: record }) => execute(job, {
      onDay: (entry) => {
        record(entry);
        tell(job, entry.day);
      },
    }),
  });
  if (!out || out.whole) return null;
  const { parts } = out;
  const fights = new Set(parts.flatMap((part) => list(part.extra?.fights)));
  return finishTurn(given, input, out.result, {
    count: { effort: parts.flatMap((part) => list(part.extra?.count?.effort)), attrition: parts.flatMap((part) => list(part.extra?.count?.attrition)) },
    foughtIn: new Set(parts.flatMap((part) => list(part.extra?.foughtIn))),
    fights: (owner) => fights.has(nameKey(owner)),
    kept: { theatres: out.theatres.map((theatre, at) => ({ name: theatreName(theatre), theatre, kept: parts[at].extra?.kept ?? null, resumed: parts[at].extra?.resumed ?? null, read: list(parts[at].extra?.read) })), joined: out.joined },
  });
};

// How many days apart a run of `days` is checkpointed (runTurnForces "auto"), where a checkpoint costs `cost` days of
// fighting: the story's first change falls on any day alike, and the applied run fights again half the days between
// two checkpoints on the whole; checkpoints k apart cost days / k of them. The least of both is k = sqrt(2 days cost).
// (Until the first is timed, every morning.)
export const checkpointGap = (days, cost) => (cost > 0 ? Math.max(1, Math.round(Math.sqrt(2 * Math.max(1, days) * cost))) : 1);

// What a turn's run is told happens on which of its days, as resumeDayOf compares two of them: how many days it has,
// the date of each, what the story's events and the war ledger put on each day (forcesMoments), and the script it is
// told whole before its first day; and what it reads from its first morning to its last beside the world it is fought
// on (`fixed`: the Boards' operations, sent on the first day; the agents a staff reads its enemies' plans by; the
// game's difficulty and the scenario's meant outcomes, which give the edges and the commanders): any of them other,
// and nothing of the run is the same from its first day.
//   orderOwners  as forcesMoments: a player's own command, on the day of the event that resolves its order
//   fixed        { operations, spies, difficulty, outcomes }, as the run is given them (forcesInput)
//   within       one theatre of a war fought in theatres (forcesInput `within`): what it is told of its days alone
//                (momentWithin, the wars it fights), each region's holders as `regionHolders` tells them
export const forcesPlanOf = ({ fromDate = "", toDate = "", requestedDays = 0, events = [], warsBefore = [], warsAfter = null, postures = [], orderOwners = null, fixed = {}, within = null, regionHolders = () => [] } = {}) => {
  const span = forcesSpan({ fromDate, toDate, requestedDays, events });
  const all = forcesMoments({ events, warsBefore, warsAfter, postures, fromDate, days: span.days, dayOf: span.dayOf, orderOwners });
  const mine = within ? memberTest(within) : null;
  const moments = mine
    ? all.filter((moment) => momentWithin(moment, mine, regionHolders)).map((moment) => (moment.wars ? { ...moment, wars: moment.wars.filter((war) => [...list(war?.sideA), ...list(war?.sideB)].some(mine)) } : moment))
    : all;
  const byDay = new Map();
  for (const moment of moments) {
    if (moment.script) continue;
    (byDay.get(moment.day) ?? byDay.set(moment.day, []).get(moment.day)).push(moment);
  }
  return {
    days: span.days,
    dates: Array.from({ length: span.days + 1 }, (_, day) => span.dateOf(day)),
    told: [...byDay].map(([day, list]) => [day, JSON.stringify(list)]).sort((one, other) => one[0] - other[0]),
    script: JSON.stringify(moments.filter((moment) => moment.script).map((moment) => [moment.day, moment.script])),
    fixed: JSON.stringify([
      Array.isArray(fixed?.operations) ? fixed.operations : null,
      list(fixed?.spies),
      clean(fixed?.difficulty),
      list(fixed?.outcomes),
    ]),
  };
};

// The first morning on which a turn's run as `applied` would be told anything other than as `before` was: what
// changes on that day (a war, an order, a region handed over, a lean on a staff), a day dated otherwise, or the end of
// either. A run of `before` checkpointed on a morning no later than this one may be gone on with as `applied`
// (runTurnForces `from`): every day before it was the same day. 0 where the script differs (the run is told it whole
// before its first day). Both runs are of the same world, seed and setting: that is the caller's to know.
export const resumeDayOf = (before, applied) => {
  if (!before || !applied || before.script !== applied.script || before.fixed !== applied.fixed) return 0;
  let day = Math.min(before.days, applied.days);
  for (let at = 0; at <= day; at += 1) {
    if (before.dates[at] !== applied.dates[at]) {
      day = at;
      break;
    }
  }
  const told = new Map(before.told);
  const telling = new Map(applied.told);
  for (const at of new Set([...told.keys(), ...telling.keys()])) if (told.get(at) !== telling.get(at)) day = Math.min(day, at);
  return Math.max(0, day);
};

// (The engine's news is written in the player's language, its dates as the game shows them: runtime/forcesNewsWords.js.)
const listed = (names) => newsList(names, REPORT_NAMES_MOST);
// "took X from Y on D" / "between D1 and D2", by what is known: one whole sentence of the table each.
const tookWords = ({ taker, what, loser, dates }) => {
  const [first, last] = [dates[0], dates.at(-1)].map(newsDate);
  return newsWords(`took${loser ? "From" : ""}${dates.length > 1 ? "Between" : dates.length ? "On" : ""}`, { taker, what, loser, date: first, first, last });
};
const slugOf = (value) => fold(value).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "x";

// A change of hands as an operation on an event.
const opsOf = (flip) => {
  const regionId = clean(flip.regionId);
  if (flip.kind === "groupTake" || flip.kind === "groupRelease") {
    const name = clean(flip.kind === "groupTake" ? flip.to : flip.from);
    const owner = flip.kind === "groupTake" ? clean(flip.owner) : "";
    return { groupOp: { op: flip.kind === "groupTake" ? "take" : "release", name, regionIds: [regionId], note: clean(flip.name), by: FORCES_MARK, ...(owner ? { owner, description: forceGroupDescription(owner, flip.land, flip.from) } : {}) } };
  }
  return { controlOp: { op: "control", regionId, fromCode: clean(flip.from), toCode: clean(flip.to), basis: "occupation", note: clean(flip.name), by: FORCES_MARK } };
};

// Whether an event tells the place a change of hands was at: one of its
// `places` is that region, by its id or its name, or one of its towns. Its
// title and text are never read for a name.
const tellsPlace = (event, flip) => {
  const names = [clean(flip.name), ...list(flip.towns).map(clean)].filter(Boolean).map(fold);
  const regionId = clean(flip.regionId);
  return list(event?.places).some((place) => isRecord(place) && ((regionId && clean(place.regionId) === regionId) || names.includes(fold(place.name))));
};

// The events with the run's changes of hands on them. A change is carried by
// the event of the story that tells that very place, on its day or the first
// after; what no event tells, the engine tells itself: an event for each
// taker and loser and stretch of days, dated the last of them, naming what was
// taken. Force groups the run founded are created by the first event that
// takes ground into them.
//   flips     the run's (ground.js), each with the towns of its region
//   dayOf     (event) => the day of the run it falls on
//   players   the countries and groups people play
//   warOf     (from, to) => the id of the war the two fight, where there is one
//   captures  the run's towns taken ([{ day, date, town, capital, regionId, name, from, to }]): one no event tells
//             is told by the engine, with its region's hand-over where that came in the same stretch of days
//   incursions  the run's troops sent against a country at peace with their own ([{ by, on, date, regions, taken }]):
//             one no event of the story tells (none involves both countries, by what it records: eventParties.js)
//             is told by the engine, as the news it is, on the day it began; every reader of the events (the next
//             skip, Rostra, the countries that write to the player) then has it
//   wars      the wars as the period ends, for the sides of the war an event names
export const forcesOnEvents = (events, flips, { dayOf = () => 0, players = [], warOf = null, capitalOf = null, captures = [], incursions = [], wars = [] } = {}) => {
  const told = list(events);
  const carriers = told.map((event, index) => ({ index, day: dayOf(event), open: clean(event?.source) !== FORCES_MARK && list(event?.audience).length === 0 && !clean(event?.audience) })).filter((entry) => entry.open)
    .sort((one, other) => one.day - other.day || one.index - other.index);
  const added = new Map();
  const untold = [];
  for (const flip of list(flips)) {
    if (!clean(flip?.regionId)) continue;
    const telling = carriers.filter((entry) => tellsPlace(told[entry.index], flip));
    const carrier = telling.find((entry) => entry.day >= flip.day) ?? telling[telling.length - 1];
    if (!carrier) {
      untold.push(flip);
      continue;
    }
    if (!added.has(carrier.index)) added.set(carrier.index, { regionControlOps: [], groupOps: [] });
    const { controlOp, groupOp } = opsOf(flip);
    if (controlOp) added.get(carrier.index).regionControlOps.push(controlOp);
    if (groupOp) added.get(carrier.index).groupOps.push(groupOp);
  }
  const next = told.map((event, index) => {
    const ops = added.get(index);
    if (!ops) return event;
    const impacts = isRecord(event?.impacts) ? event.impacts : {};
    return {
      ...event,
      impacts: {
        ...impacts,
        ...(ops.regionControlOps.length ? { regionControlOps: [...list(impacts.regionControlOps), ...ops.regionControlOps] } : {}),
        ...(ops.groupOps.length ? { groupOps: [...list(impacts.groupOps), ...ops.groupOps] } : {}),
      },
    };
  });
  // The engine's own reports of the rest.
  const human = new Set(list(players).map(fold).filter(Boolean));
  const gathered = new Map();
  for (const flip of untold) {
    const key = `${fold(flip.to)}|${fold(flip.from)}|${Math.floor(flip.day / REPORT_DAYS)}`;
    (gathered.get(key) ?? gathered.set(key, []).get(key)).push(flip);
  }
  // The towns taken that no event of the story tells (one of its places is that town, by name).
  const tellsTown = (event, capture) => list(event?.places).some((place) => isRecord(place) && fold(place.name) === fold(capture.town));
  const towns = list(captures).filter((capture) => clean(capture?.town) && clean(capture?.to) && !carriers.some((entry) => tellsTown(told[entry.index], capture)));
  const used = new Set();
  const reports = [];
  for (const group of gathered.values()) {
    const taker = clean(group[0].to);
    const loser = clean(group[0].from);
    const last = group.reduce((latest, flip) => (flip.day >= latest.day ? flip : latest), group[0]);
    const dates = [...new Set(group.map((flip) => clean(flip.date)).filter(Boolean))];
    const isCapital = (flip) => (typeof capitalOf === "function" ? capitalOf(flip) : flip.capital === true);
    // A capital first, then the towns, then the regions by name: never an id.
    const ordered = [...group].sort((one, other) => (isCapital(other) ? 1 : 0) - (isCapital(one) ? 1 : 0) || one.day - other.day);
    const regions = [...new Set(ordered.map((flip) => clean(flip.name)).filter(Boolean))];
    // Each region by the town taken in it in the same stretch of days, where one was ("takes Berlin"), else by its name.
    const window = Math.floor(group[0].day / REPORT_DAYS);
    const headline = [...new Set(ordered.map((flip) => {
      const taken = towns.filter((capture) => capture.regionId === flip.regionId && fold(capture.to) === fold(flip.to) && Math.floor(capture.day / REPORT_DAYS) === window)
        .sort((one, other) => (other.capital ? 1 : 0) - (one.capital ? 1 : 0) || one.day - other.day);
      for (const capture of taken) used.add(capture);
      return taken.length > 0 ? clean(taken[0].town) : clean(flip.name) ? newsWords("regionOf", { name: clean(flip.name) }) : "";
    }).filter(Boolean))];
    const capital = group.some(isCapital);
    const grouped = group.filter((flip) => flip.kind !== "control");
    const control = group.filter((flip) => flip.kind === "control");
    const warId = typeof warOf === "function" ? clean(warOf(loser, taker)) : "";
    reports.push({
      id: `front-${slugOf(taker)}-${slugOf(loser)}-${clean(last.date) || "end"}`,
      date: clean(last.date),
      title: newsWords("takesTitle", { taker, places: listed(headline) }),
      description: tookWords({ taker, what: newsWords(regions.length === 1 ? "regionOf" : "regionsOf", { name: listed(regions), names: listed(regions) }), loser, dates }),
      kind: "military",
      importance: capital ? "major" : "minor",
      notable: capital,
      playerRelated: human.has(fold(taker)) || human.has(fold(loser)),
      ...(warId ? { warId } : {}),
      ...(loser && grouped.length === 0 ? { combatants: [taker, loser] } : {}),
      places: ordered.filter((flip) => clean(flip.name)).slice(0, 4).map((flip) => ({ kind: "region", name: clean(flip.name), regionId: clean(flip.regionId) })),
      source: FORCES_MARK,
      impacts: {
        ...(control.length ? { regionControlOps: control.map((flip) => opsOf(flip).controlOp) } : {}),
        ...(grouped.length ? { groupOps: grouped.map((flip) => opsOf(flip).groupOp) } : {}),
      },
    });
  }
  // The towns taken whose region has not been handed over with them: each taker's, a stretch of days to an event.
  const fallen = new Map();
  for (const capture of towns) {
    if (used.has(capture)) continue;
    const key = `${fold(capture.to)}|${fold(capture.from)}|${Math.floor(capture.day / REPORT_DAYS)}`;
    (fallen.get(key) ?? fallen.set(key, []).get(key)).push(capture);
  }
  for (const group of fallen.values()) {
    const taker = clean(group[0].to);
    const loser = clean(group[0].from);
    const ordered = [...group].sort((one, other) => (other.capital ? 1 : 0) - (one.capital ? 1 : 0) || one.day - other.day);
    const last = group.reduce((latest, capture) => (capture.day >= latest.day ? capture : latest), group[0]);
    const dates = [...new Set(group.map((capture) => clean(capture.date)).filter(Boolean))];
    const names = [...new Set(ordered.map((capture) => clean(capture.town)))];
    const capital = group.some((capture) => capture.capital === true);
    const warId = typeof warOf === "function" ? clean(warOf(loser, taker)) : "";
    reports.push({
      id: `front-town-${slugOf(taker)}-${slugOf(names[0])}-${clean(last.date) || "end"}`,
      date: clean(last.date),
      title: newsWords("takesTitle", { taker, places: listed(names) }),
      description: tookWords({ taker, what: listed(names), loser, dates }),
      kind: "military",
      importance: capital ? "major" : "minor",
      notable: capital,
      playerRelated: human.has(fold(taker)) || human.has(fold(loser)),
      ...(warId ? { warId } : {}),
      ...(loser ? { combatants: [taker, loser] } : {}),
      places: ordered.slice(0, 4).map((capture) => ({ kind: "city", name: clean(capture.town) })),
      source: FORCES_MARK,
      impacts: {},
    });
  }
  // The incursions the story did not tell: troops gone into a country at peace with their own are news of the first
  // order, whether or not they took a town or a whole region.
  const involves = (event, by, on) => {
    const parties = new Set(eventPartyNames(event, { wars }).map(fold));
    return parties.has(fold(by)) && parties.has(fold(on));
  };
  const reported = new Set();
  for (const entry of list(incursions)) {
    const by = clean(entry?.by);
    const on = clean(entry?.on);
    const key = `${fold(by)}|${fold(on)}`;
    if (!by || !on || reported.has(key) || told.some((event) => clean(event?.source) !== FORCES_MARK && involves(event, by, on))) continue;
    reported.add(key);
    const regions = [...new Set(list(entry.regions).map(clean).filter(Boolean))];
    const taken = [...new Set(list(entry.taken).map(clean).filter(Boolean))];
    const date = clean(entry.date);
    reports.push({
      id: `front-incursion-${slugOf(by)}-${slugOf(on)}-${date || "start"}`,
      date,
      title: newsWords("incursionTitle", { by, on }),
      description: [
        date ? newsWords("incursionWentOn", { by, on, date: newsDate(date) }) : newsWords("incursionWent", { by, on }),
        ...(regions.length > 0 ? [newsWords("incursionPushed", { regions: listed(regions) })] : []),
        ...(taken.length > 0 ? [newsWords("incursionTookWhole", { regions: listed(taken) })] : []),
        newsWords("incursionNoWar"),
      ].join(" "),
      kind: "military",
      importance: "major",
      notable: true,
      playerRelated: human.has(fold(by)) || human.has(fold(on)),
      combatants: [by, on],
      places: regions.slice(0, 4).map((name) => ({ kind: "region", name })),
      source: FORCES_MARK,
      impacts: {},
    });
  }
  reports.sort((one, other) => (diffGameDays(one.date, other.date) ?? 0) > 0 ? -1 : (diffGameDays(one.date, other.date) ?? 0) < 0 ? 1 : one.id < other.id ? -1 : 1);
  return { events: [...next, ...reports], reports, untold };
};

// What the [Forces] block told the story would change hands, kept with the skip's answer so that the turn that applies
// it can see what came of it (foretoldNotDone): { captures: [{ town, to, from, regionId }], flips: [{ regionId, name,
// to, from }] }, the most of each FORETOLD_MOST. null where the period was not fought before its story.
export const FORETOLD_MOST = 200;
export const foretoldOf = (forecast) => {
  const result = forecast?.result;
  if (!result) return null;
  return {
    captures: list(result.captures).filter((capture) => clean(capture?.town) && clean(capture?.to)).slice(0, FORETOLD_MOST).map((capture) => ({ town: clean(capture.town), to: clean(capture.to), from: clean(capture.from), regionId: clean(capture.regionId) })),
    flips: list(result.flips).filter((flip) => flip?.kind === "control" && clean(flip?.regionId)).slice(0, FORETOLD_MOST).map((flip) => ({ regionId: clean(flip.regionId), name: clean(flip.name), to: clean(flip.to), from: clean(flip.from) })),
  };
};

// Told equals happened. The story was written from the period as the engine fought it before it was asked for
// (foretoldOf); the turn fights it again with what the story itself did (applyTurnForces), and where the story changed
// the war the two part ways: a town the story was told would fall, and told falling, may not have. Each such place an
// event of the story names (its `places`, never its words) and that did not change hands as foretold is set right in
// the record by an engine report of what did happen, as of the period's last day. No request is made for it.
//   foretold  foretoldOf the forecast
//   result    the applied run's ({ captures, flips })
//   events    the turn's events
//   date      the period's last day
//   players   the countries people play
export const foretoldNotDone = (foretold, result, events, { date = "", players = [], warOf = null } = {}) => {
  if (!foretold) return [];
  const human = new Set(list(players).map(fold).filter(Boolean));
  const told = list(events).filter((event) => clean(event?.source) !== FORCES_MARK);
  const names = (event) => list(event?.places).filter(isRecord);
  const tellsTown = (town) => told.some((event) => names(event).some((place) => fold(place.name) === fold(town)));
  const tellsRegion = (flip) => told.some((event) => names(event).some((place) => (flip.regionId && clean(place.regionId) === flip.regionId) || (flip.name && fold(place.name) === fold(flip.name))));
  const reports = [];
  const seen = new Set();
  const report = ({ id, title, description, place, taker, holder }) => {
    const warId = typeof warOf === "function" ? clean(warOf(holder, taker)) : "";
    reports.push({
      id,
      date: clean(date),
      title,
      description,
      kind: "military",
      importance: "minor",
      notable: false,
      playerRelated: human.has(fold(taker)) || human.has(fold(holder)),
      ...(warId ? { warId } : {}),
      places: [place],
      source: FORCES_MARK,
      impacts: {},
    });
  };
  for (const capture of list(foretold.captures)) {
    const key = `town|${fold(capture.town)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fell = list(result?.captures).filter((entry) => fold(entry?.town) === fold(capture.town));
    if (fell.some((entry) => fold(entry.to) === fold(capture.to)) || !tellsTown(capture.town)) continue;
    const holder = clean(fell.at(-1)?.to) || capture.from;
    report({
      id: `front-held-${slugOf(capture.town)}-${clean(date) || "end"}`,
      title: holder ? newsWords("townHeldTitle", { town: capture.town, holder }) : newsWords("townNotTakenTitle", { town: capture.town }),
      description: newsWords(holder ? "townHeld" : "townNotTaken", { taker: capture.to, town: capture.town, holder }),
      place: { kind: "city", name: capture.town },
      taker: capture.to,
      holder,
    });
  }
  for (const flip of list(foretold.flips)) {
    const key = `region|${flip.regionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const went = list(result?.flips).filter((entry) => clean(entry?.regionId) === flip.regionId && entry?.kind === "control");
    if (went.some((entry) => fold(entry.to) === fold(flip.to)) || !tellsRegion(flip)) continue;
    const holder = clean(went.at(-1)?.to) || flip.from;
    // (Its name, as the run told it: never its id. runtime/forces/run.js regionName)
    const name = clean(flip.name);
    if (!name) continue;
    report({
      id: `front-held-${slugOf(name)}-${clean(date) || "end"}`,
      title: holder ? newsWords("regionHeldTitle", { region: name, holder }) : newsWords("regionNotTakenTitle", { region: name }),
      description: newsWords(holder ? "regionHeld" : "regionNotTaken", { taker: flip.to, region: name, holder }),
      place: { kind: "region", name, ...(flip.regionId ? { regionId: flip.regionId } : {}) },
      taker: flip.to,
      holder,
    });
  }
  return reports;
};

// The events without what the engine added to them, and without the events it
// wrote itself: a turn applied a second time works the land war out afresh.
export const stripForcesOps = (events) => list(events).filter((event) => clean(event?.source) !== FORCES_MARK).map((event) => {
  const impacts = event?.impacts;
  if (!isRecord(impacts)) return event;
  const control = list(impacts.regionControlOps);
  const groups = list(impacts.groupOps);
  const own = (op) => op?.by !== FORCES_MARK;
  if (control.every(own) && groups.every(own)) return event;
  return { ...event, impacts: { ...impacts, regionControlOps: control.filter(own), groupOps: groups.filter(own) } };
});
