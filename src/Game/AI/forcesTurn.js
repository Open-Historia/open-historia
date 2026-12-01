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

import { diffGameDays } from "../../runtime/gameDates.js";
import { forcesSpan } from "../../runtime/forces/span.js";
import { landWorth, mixOf, readMilitary } from "../../runtime/fronts/military.js";
import { forceGroupDescription, normalizeGroupOp } from "../../runtime/groups.js";
import { unitFigures } from "../../runtime/unitTypes.js";
import { FULL_FIDELITY, FULL_STRENGTH, LAND_KINDS, MEN_PER_FORMATION, TRIAL_FIDELITY } from "../../runtime/forces/constants.js";
import { armySizeOf } from "../../runtime/forces/muster.js";
import { createCommander } from "../../runtime/forces/planner.js";
import { createForcesRun } from "../../runtime/forces/run.js";
import { createStaff } from "../../runtime/forces/staff.js";
import { carryOutStoryOrder } from "../../runtime/forces/storyOrders.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { forceOrderWords, readForceOrder } from "../../runtime/forceOrders.js";
import { eventPartyNames } from "./eventParties.js";

// The small search a country nobody plays makes before it gives a plan (planner.js createCommander): the first
// three plans its network puts first, each tried four days ahead on a copy of the war. Only where what it has learnt
// is a network (plannerPolicy.js); "Both": a detailed reading and a small search in a game (the owner, 2026-11-18).
// "this is ridiculous" (the owner, 2026-11-29, of a 90-day skip whose war was still being fought after six minutes):
// most of a long war's time was its commanders trying plans on copies of it, every country at war every few days. A
// turn's whole run may spend so much on trying (copy-days: planner.js searchCost), spread over its days; past it, a
// commander gives what its judgement puts first. A week's skip of a big war still tries most of its looks; a
// season's tries the first few of each stretch of days. Counted in the war's own terms, so the same turn is the same
// war on any machine.
export const SEARCH_BUDGET = 16000;
export const COMMANDER_SEARCH = Object.freeze({ shortlist: 3, days: 4, budget: SEARCH_BUDGET });
// And the ground: a war's day works out the ground its troops take in full (every stroke, line and neck, the narrow
// ground closed, each evening's taking laid down and traced, regions settled into parts: runtime/forces/taking.js),
// and that grows with the ground taken; a season of a big war took four seconds a day by its end, and the owner's
// month of his US-Mexico war with four other wars, in a browser, seven seconds a day (most of it the ground: the
// strokes swept between neighbours, the narrow ground closed, each evening traced). A skip of more than
// FULL_GROUND_DAYS_MOST days works its ground out as a commander's copy of the war does (constants.js TRIAL_FIDELITY:
// a band a formation, regions handed over as they are fought for, nothing traced), the same on every machine: its
// whole run some three times quicker, and the map shows its ground as the bands its troops laid. A fortnight or less
// is worked out in full.
export const FULL_GROUND_DAYS_MOST = 14;
export const groundFidelityOf = (days) => (Number(days) > FULL_GROUND_DAYS_MOST ? TRIAL_FIDELITY : FULL_FIDELITY);

// The mark on what the engine itself wrote into a turn's events: the same as
// the old engine's, so that a turn applied a second time takes it out again
// (frontTurn.js stripFrontOps) and the world applies it as it always did.
export const FORCES_MARK = "front";
// How a country's staff may be leaned on by the story.
export const POSTURES = Object.freeze(["defend", "attack", "all-out"]);
// The share of a country's people that can bear arms, where nobody says.
const MANPOWER_SHARE = 0.12;

// All the men a country's people can give under arms: the share of them that can bear arms (its own, where the
// scenario counts countries' military figures and it is more). Infinity for one whose people nobody knows: it is
// held to nothing. What its peacetime army is raised within (forces/begin.js) and its call-ups and replacements
// are drawn from (menLeft below).
//   readers    peopleOf, militaryOf (frontTurn.js frontWorldReaders)
//   military   whether the scenario counts countries' own military figures
export const menOfPeople = (readers = {}, { military = true } = {}) => (owner) => {
  const people = typeof readers.peopleOf === "function" ? Number(readers.peopleOf(owner)) : 0;
  if (!(people > 0)) return Infinity;
  const own = military ? readMilitary(typeof readers.militaryOf === "function" ? readers.militaryOf(owner) : null).manpowerShare : 0;
  return people * (own > 0 ? Math.max(MANPOWER_SHARE, own / 100) : MANPOWER_SHARE);
};
// The engine's own reports gather the changes of hands of so many days into one event.
export const REPORT_DAYS = 30;
export const REPORT_NAMES_MOST = 3;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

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
export const forcesMoments = ({ events = [], warsBefore = [], warsAfter = null, postures = [], fromDate = "", days = 0, dayOf = () => 0 } = {}) => {
  const moments = [];
  const dayOn = (date) => {
    const day = diffGameDays(fromDate, date);
    return day === null ? 0 : Math.max(0, Math.min(Math.max(0, days - 1), day));
  };
  // The wars: each record the ledger added or changed takes effect on its own day, in the order of those days.
  if (Array.isArray(warsAfter)) {
    const before = new Map(list(warsBefore).map((war) => [clean(war?.id), JSON.stringify([war?.status, war?.sideA, war?.sideB])]));
    const changed = warsAfter.filter((war) => before.get(clean(war?.id)) !== JSON.stringify([war?.status, war?.sideA, war?.sideB]))
      .map((war) => ({ war, day: dayOn(war?.status === "ended" ? war?.endedDate || war?.lastUpdatedDate : before.has(clean(war?.id)) ? war?.lastUpdatedDate || war?.startedDate : war?.startedDate || war?.lastUpdatedDate) }))
      .sort((one, other) => one.day - other.day);
    let standing = list(warsBefore);
    for (const { war, day } of changed) {
      standing = [...standing.filter((other) => clean(other?.id) !== clean(war?.id)), war];
      moments.push({ day, wars: standing });
    }
    const gone = list(warsBefore).filter((war) => !warsAfter.some((other) => clean(other?.id) === clean(war?.id)));
    if (gone.length > 0) moments.push({ day: 0, wars: warsAfter });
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
    // What the story tells the armies (runtime/forceOrders.js), on the event's day: storyOrders.js carries it out.
    for (const line of list(impacts.forces)) {
      const order = readForceOrder(line);
      if (order) moments.push({ day, order });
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

// What the engine is given of a world.
//   readers   who holds and owns each region, each country's weight, military figures, mustering and people
//             (frontTurn.js frontWorldReaders)
//   players   the countries and groups people play: their formations are theirs to command
//   access    (owner, host) => whether host lets owner's troops onto its ground
//   seaOpen   (owner) => false where it is blockaded
//   military  whether the scenario counts countries' own military figures (warSettings mechanics.military)
//   script    more of what is to be so on which day, beside what the events say: [{ day, regionId | from, land }]
//   command   who leads the countries nobody plays, as a staff's `command` (runtime/forces/staff.js): the
//             commander, by what it has learnt, where none is given
//   drawFills whether what falls for being surrounded is to be drawn: the run traces each fill's outline
//             (runtime/forces/ground.js traceFill) for the map
//   recordTracks  whether the way each formation goes is kept with its forces, for the map's arrows
//             (runtime/forces/tracks.js): for a turn's run, whose forces the world keeps
//   fidelity  how finely its ground is worked out (constants.js; groundFidelityOf a turn's days, for the game)
//   pool      the cores the commanders' copies of the war are tried on, together (runtime/forces/trialPool.js): the
//             run is then stepped by stepAsync (runTurnForces), and comes to the same days as without
export const forcesInput = ({ world = {}, atlas, cities = [], readers = {}, fromDate = "", requestedDays = 0, toDate = "", seed = "", era = 2, players = [], events = [], warsAfter = null, postures = [], access = null, seaOpen = null, military = true, terrainAreas = [], script = [], command = null, drawFills = false, recordTracks = false, pool = null, fidelity = FULL_FIDELITY } = {}) => {
  const span = forcesSpan({ fromDate, toDate, requestedDays, events });
  const moments = forcesMoments({ events, warsBefore: world.wars, warsAfter, postures, fromDate, days: span.days, dayOf: span.dayOf });
  const byDay = new Map();
  for (const moment of moments) (byDay.get(moment.day) ?? byDay.set(moment.day, []).get(moment.day)).push(moment);
  const leaning = new Map();
  const militaryOf = (name) => readMilitary(typeof readers.militaryOf === "function" ? readers.militaryOf(name) : null);
  const groupAreas = isRecord(readers.groupAreas) ? readers.groupAreas : {};
  const underArms = new Map();
  const menOf = menOfPeople(readers, { military });
  const played = new Set(list(players).map((name) => nameKey(name)));
  for (const formation of normalizeForces(world.forces).formations) underArms.set(fold(formation.owner), (underArms.get(fold(formation.owner)) ?? 0) + (formation.strength / FULL_STRENGTH) * MEN_PER_FORMATION[era]);
  return {
    atlas,
    forces: world.forces,
    wars: world.wars,
    drawFills: drawFills === true,
    fidelity: fidelity === TRIAL_FIDELITY ? TRIAL_FIDELITY : FULL_FIDELITY,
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
    fortifications: world.fortifications,
    terrainAreas,
    qualityOf: (owner) => (military ? landWorth(militaryOf(owner)) || 1 : 1),
    figuresOf: (formation) => unitFigures(world.unitTypes, formation),
    mixOf: (owner) => (military ? mixOf(militaryOf(owner)) : null),
    armySizeOf: (owner) => armySizeOf(typeof readers.strengthOf === "function" ? readers.strengthOf(owner) : 1),
    musterOf: readers.musterOf,
    // The men it can still call on: all its people can give, less those under arms already.
    menLeft: (owner) => Math.max(0, menOf(owner) - (underArms.get(fold(owner)) ?? 0)),
    players,
    script: [...list(script), ...moments.filter((moment) => moment.script).map((moment) => ({ day: moment.day, ...moment.script }))],
    // Every country nobody plays is led by the commander (runtime/forces/planner.js): it reads its war and
    // decides, by what it has learnt, which way of fighting it calls for.
    staff: createStaff({ players, postureOf: (owner) => leaning.get(fold(owner)) ?? "attack", command: typeof command === "function" ? command : createCommander({ search: { ...COMMANDER_SEARCH, span: span.days }, pool }) }),
    onDay: Object.assign((run, day) => {
      for (const moment of byDay.get(day) ?? []) {
        if (moment.wars) run.setWars(moment.wars);
        if (moment.holder) run.setHolder(moment.holder.regionId, moment.holder);
        if (moment.posture) leaning.set(fold(moment.posture.owner), moment.posture.posture);
        if (moment.order) {
          const came = carryOutStoryOrder(run, moment.order, { played });
          if (came.posture) leaning.set(fold(moment.order.country), came.posture);
          run.storyOrders.push({ day, line: forceOrderWords(moment.order), ...came });
        }
      }
    }, {
      // (What a checkpoint of the run keeps of it, and the same put back: how the story has leant on each staff.)
      kept: () => ({ leaning }),
      resume: (was) => {
        leaning.clear();
        for (const [key, posture] of was.leaning) leaning.set(key, posture);
      },
    }),
  };
};

// A turn's land war: the run, stepped (yielding to the page every few days
// where `pause` is given), and its result.
//   onDay            (day, days) => void, as each day is done: for the player to see the war going on
//   checkpointEvery  so many days apart, and on the last morning, the run is checkpointed (runtime/forces/run.js
//                    checkpoint): `checkpoints`, [{ day, checkpoint }], beside the result. 0 for none
//   from             a checkpoint of this very run (the same world, seed and script, and the same days until its
//                    morning: resumeDayOf), gone on with from its morning with this input
export const runTurnForces = async ({ pause = null, pauseEvery = 10, onDay = null, checkpointEvery = 0, from = null, ...given } = {}) => {
  const input = forcesInput(given);
  const run = createForcesRun(input, from);
  const checkpoints = [];
  const every = Math.max(0, Math.round(Number(checkpointEvery) || 0));
  for (let day = run.day; day < input.days; day += 1) {
    // (Not on the first morning: going on from there is fighting the run whole.)
    if (every > 0 && day > 0 && day % every === 0) checkpoints.push({ day, checkpoint: run.checkpoint() });
    // (With a pool of cores, the commanders' copies of the war are tried on them while this one waits: runtime/forces/trialPool.js.)
    if (given.pool) await run.stepAsync();
    else run.step();
    if (typeof onDay === "function") onDay(day + 1, input.days);
    if (typeof pause === "function" && (day + 1) % pauseEvery === 0) await pause();
  }
  if (every > 0) checkpoints.push({ day: run.day, checkpoint: run.checkpoint() });
  const result = run.result();
  // What the turn takes off the countries' people (frontApply.js withFrontManpower reads it as the old engine's).
  return { ...result, manpower: result.drawn.map((entry) => ({ name: entry.owner, drawn: entry.men, returned: 0 })), fromDate: given.fromDate, dateOf: input.dateOf, ...(every > 0 ? { checkpoints } : {}) };
};

// What a turn's run is told happens on which of its days, as resumeDayOf compares two of them: how many days it has,
// the date of each, what the story's events and the war ledger put on each day (forcesMoments), and the script it is
// told whole before its first day.
export const forcesPlanOf = ({ fromDate = "", toDate = "", requestedDays = 0, events = [], warsBefore = [], warsAfter = null, postures = [] } = {}) => {
  const span = forcesSpan({ fromDate, toDate, requestedDays, events });
  const moments = forcesMoments({ events, warsBefore, warsAfter, postures, fromDate, days: span.days, dayOf: span.dayOf });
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
  };
};

// The first morning on which a turn's run as `applied` would be told anything other than as `before` was: what
// changes on that day (a war, an order, a region handed over, a lean on a staff), a day dated otherwise, or the end of
// either. A run of `before` checkpointed on a morning no later than this one may be gone on with as `applied`
// (runTurnForces `from`): every day before it was the same day. 0 where the script differs (the run is told it whole
// before its first day). Both runs are of the same world, seed and setting: that is the caller's to know.
export const resumeDayOf = (before, applied) => {
  if (!before || !applied || before.script !== applied.script) return 0;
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

const listed = (names) => (names.length <= REPORT_NAMES_MOST
  ? names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? ""
  : `${names.slice(0, REPORT_NAMES_MOST).join(", ")} and ${names.length - REPORT_NAMES_MOST} more`);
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
      return taken.length > 0 ? clean(taken[0].town) : clean(flip.name) ? `the region of ${clean(flip.name)}` : "";
    }).filter(Boolean))];
    const capital = group.some(isCapital);
    const when = dates.length > 1 ? `between ${dates[0]} and ${dates.at(-1)}` : dates.length ? `on ${dates[0]}` : "";
    const grouped = group.filter((flip) => flip.kind !== "control");
    const control = group.filter((flip) => flip.kind === "control");
    const warId = typeof warOf === "function" ? clean(warOf(loser, taker)) : "";
    reports.push({
      id: `front-${slugOf(taker)}-${slugOf(loser)}-${clean(last.date) || "end"}`,
      date: clean(last.date),
      title: `${taker} takes ${listed(headline)}`,
      description: `${taker}'s troops took ${regions.length === 1 ? "the region of" : "the regions of"} ${listed(regions)}${loser ? ` from ${loser}` : ""}${when ? ` ${when}` : ""}.`,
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
    const when = dates.length > 1 ? `between ${dates[0]} and ${dates.at(-1)}` : dates.length ? `on ${dates[0]}` : "";
    const warId = typeof warOf === "function" ? clean(warOf(loser, taker)) : "";
    reports.push({
      id: `front-town-${slugOf(taker)}-${slugOf(names[0])}-${clean(last.date) || "end"}`,
      date: clean(last.date),
      title: `${taker} takes ${listed(names)}`,
      description: `${taker}'s troops took ${listed(names)}${loser ? ` from ${loser}` : ""}${when ? ` ${when}` : ""}.`,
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
      title: `${by}'s troops cross into ${on}`,
      description: `${by}'s troops went into ${on}, a country at peace with ${by},${date ? ` on ${date}` : ""}${regions.length > 0 ? ` and pushed into ${listed(regions)}` : ""}${taken.length > 0 ? `, taking ${listed(taken)} whole` : ""}. No war has been declared.`,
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

// The events with every land formation they raise the old way (a unitOps spawn of a land kind: forces/constants.js
// LAND_KINDS) raised the engine's way: a call-up of one, forming up where the old one was placed
// (runtime/forceOrders.js `raise`). On the forces engine a land unit of the world's own list is no formation, and was
// let go the next turn (forcesApply.js withTurnForces): the army the story raised was never there. Everything else
// the events carry is as it was.
export const landSpawnsAsOrders = (events) => list(events).map((event) => {
  const impacts = isRecord(event?.impacts) ? event.impacts : null;
  if (!impacts || !list(impacts.unitOps).length) return event;
  const kept = [];
  const raised = [];
  for (const op of list(impacts.unitOps)) {
    const unit = isRecord(op?.unit) ? op.unit : op;
    const owner = clean(unit?.ownerCode ?? unit?.owner);
    const land = fold(op?.op) === "spawn" && LAND_KINDS.includes(unit?.type) && owner;
    if (!land) {
      kept.push(op);
      continue;
    }
    const lng = Number(unit.lng);
    const lat = Number(unit.lat);
    raised.push(`raise~${owner}~1${Number.isFinite(lng) && Number.isFinite(lat) ? `~[${lng}, ${lat}]` : ""}`);
  }
  if (raised.length === 0) return event;
  return { ...event, impacts: { ...impacts, unitOps: kept, forces: [...list(impacts.forces), ...raised] } };
});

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
