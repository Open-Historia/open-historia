/*! Open Historia — reviewing the chief of staff's joint orders. AGPL-3.0-or-later. */
import { actorStamp, assertActorIdentity, assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { compareGameDates } from "../../runtime/gameDates.js";
import { getLibraryState } from "../../runtime/library.js";
import { mutateCanonicalTurnState } from "../../runtime/gameState.js";
import { takingCommand } from "../../runtime/commandTransfer.js";
import { chiefTalk, readTalk, withTalkLines } from "../../runtime/generalTalks.js";
import { commandDesk, issueJointOrders, jointOrders } from "../../runtime/forces/chief.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { airOn, forcesOn, naviesOn } from "../AI/frontsGate.js";
import { endSimulation, enterSimulation, isSimulationBusy } from "../AI/simulationStatus.js";

const pending = new WeakMap();
const stale = () => { throw new Error("stale"); };
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const fingerprint = rows => JSON.stringify(rows.map(({ key, branch, kind, ids, at, order, plan, previous }) =>
  [key, branch, kind, ids, at, order, previous, plan?.previous, plan?.slots, plan?.arrows, plan?.countrywide, plan?.regions]));
const groundKeys = ["regionOwnershipOverrides", "regionSovereigntyOverrides", "groupAreas",
  "groups", "customRegions", "wars", "agreements", "peaceTreaties", "warSettings", "unitTypes"];
const scopes = { land: "picked", sea: "ships", air: "wings" };

// A single instruction can assign different forces to different fronts.
// Do not merge two orders just because they have the same kind or let
// an overlapping order silently undo another in the same submission.
function compile(desk, requests) {
  const rows = [], missing = [], seen = new Set();
  for (const [i, request] of requests.entries()) {
    const list = jointOrders(desk, request);
    for (const [branch, scope] of Object.entries(scopes)) {
      if (!request[branch] || request[branch] === "off") continue;
      const assigned = new Set(list.filter(row => row.branch === branch).flatMap(row => row.ids));
      if (!assigned.size || request[scope]?.some(id => !assigned.has(id))) {
        missing.push({ branch, kind: request[branch], area: request.area });
      }
    }
    for (const row of list) {
      for (const id of row.ids) {
        const unit = row.branch + ":" + id;
        if (seen.has(unit)) throw new Error("overlap");
        seen.add(unit);
      }
      const key = row.branch + "-" + row.kind + (i ? "-" + i : "");
      rows.push({ ...row, key, area: request.area });
    }
  }
  return { rows, missing };
}

// Save a private copy for confirmation. The UI gets the proposed effects,
// never an editable operation or a handle to the player's forces.
export const reviewChief = (input, directives) => {
  const { world, game } = input;
  if (!Array.isArray(directives) || !directives.length || directives.length > 32) stale();
  const requests = structuredClone(directives);
  const desk = commandDesk(input);
  const { rows, missing } = compile(desk, requests);
  const groups = new Map();
  for (const row of rows) {
    const { branch, kind, key, area } = row;
    if (!groups.has(key)) groups.set(key, { key, branch, kind, area, count: 0, places: [], names: [] });
    const group = groups.get(key);
    if (kind === "advance") {
      const advancing = Object.keys(row.plan.arrows).length;
      group.count = advancing;
      group.held = row.ids.length - advancing;
      if (!row.plan.countrywide) group.place = input.ground.nameOf(input.ground.atlas.regionAt(...row.at));
    } else group.count += row.ids.length;
    group.places.push(...(row.plan ? Object.values(row.plan.slots) : row.at ? [row.at] : []));
    if (row.ids.length <= 3 && group.count <= 3) {
      for (const id of row.ids) {
        const name = desk[branch].find(unit => unit.id === id)?.name;
        if (name) group.names.push(name);
      }
    }
    if (group.count > 3) group.names = [];
  }
  const review = [...groups.values()];
  pending.set(review, {
    input: { ...input }, actor: actorStamp(game), campaign: getLibraryState()?.activeGameId,
    requests, approved: fingerprint(rows), clock: world.forces.clock ?? 0,
  });
  return { review, missing };
};

export const reviewCommand = (input, request) => reviewChief(input, [request]).review;

export const confirmCommand = (review, approved, world, game) => {
  const saved = pending.get(review);
  pending.delete(review);
  if (!saved || game.humanCountries?.length || isSceneInProgress(world.activeInteractive)) stale();
  try { assertActorStamp(saved.actor, game); } catch { stale(); }
  const before = saved.input.world;
  if ((world.forces?.clock ?? 0) !== saved.clock || groundKeys.some(key => !same(before[key], world[key])) ||
      ["tree", "bases", "shares", "claims"].some(key => !same(before.forces[key], world.forces?.[key]))) stale();
  const desk = commandDesk({ ...saved.input, world, game });
  const { rows } = compile(desk, saved.requests);
  if (fingerprint(rows) !== saved.approved) stale();
  const wanted = new Set(approved);
  const chosen = rows.filter(row => wanted.has(row.key));
  if (!chosen.length || new Set(chosen.map(row => row.key)).size !== wanted.size) stale();
  return issueJointOrders(desk, chosen);
};

const write = async (saved, lines, update, arms = []) => {
  const check = () => {
    if (!saved?.report && isSimulationBusy()) throw new Error("busy");
    if (!saved?.campaign || saved.campaign !== getLibraryState()?.activeGameId || isSharedMultiplayerSession()
      || saved.input.navies !== naviesOn() || saved.input.aircraft !== airOn()) stale();
  };
  check();
  const result = await mutateCanonicalTurnState(({ game, world }) => {
    check();
    if (saved.report) {
      // The reply describes when it was requested. A new day is fine, an
      // earlier save or a different person in charge is not.
      let actor;
      try { actor = assertActorIdentity(saved.actor, game); } catch { stale(); }
      if (actor.round < saved.actor.round || compareGameDates(actor.gameDate, saved.actor.gameDate) < 0) stale();
    } else assertActorStamp(saved.actor, game);
    if (!forcesOn(world) || game.humanCountries?.length || isSceneInProgress(world.activeInteractive)) stale();
    const next = update ? { ...world, forces: update(world, game) } : world;
    return { world: !lines?.length ? next : { ...next,
      generalTalks: withTalkLines(next.generalTalks, chiefTalk(game.country), lines) },
      ...takingCommand(game, arms) };
  }, { expectedGameId: saved.campaign, strictDocuments: true, preserveApprovedEvents: true });
  if (!result || result.skipped || result.published === false) stale();
  return result.world;
};

export const sendCommand = (review, approved, lines) =>
  write(pending.get(review), lines, (world, game) => confirmCommand(review, approved, world, game),
    review.filter(row => approved.includes(row.key)).map(row => row.branch));

export const rememberBrief = (input, campaign, lines) => write({ input, actor: actorStamp(input.game), campaign }, lines);

const reading = new Map();
export const staffChannel = (campaign, game) => JSON.stringify([campaign, game.country, game.playerControl?.revision ?? 0]);
export const pendingBrief = key => reading.get(key);

// The Send button can only ask for advice or a preview. Leave the channel
// alive across panel changes. A proposal is never issued from this path.
export function askForBrief(input, campaign, text, ask) {
  const { game, navies, aircraft } = input;
  const key = staffChannel(campaign, game);
  if (reading.has(key)) throw new Error("busy");
  const actor = actorStamp(game);
  const saved = { input: { navies, aircraft }, actor, campaign, report: true };
  const deliver = async () => {
    const result = await ask();
    if (result.requests.length) return { result };
    if (!result.reply?.trim()) stale();
    const date = actor.gameDate;
    const answer = [{ who: "commander", text, date }, { who: "general", text: result.reply, date }];
    // Only the short write waits for a turn. Never hold the simulation
    // while waiting on a reply.
    await enterSimulation();
    try {
      const world = await write(saved, answer);
      return { result, answer, log: readTalk({ world, armyId: chiefTalk(actor.country) }) };
    } finally { endSimulation(); }
  };
  const task = deliver().finally(() => reading.delete(key));
  reading.set(key, { task, text });
  return task;
}
