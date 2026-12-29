/*! Open Historia — reviewing the chief of staff's joint orders. AGPL-3.0-or-later (see LICENSE). */
import { actorStamp, assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { getLibraryState } from "../../runtime/library.js";
import { mutateWorldState, readGameData } from "../../runtime/gameState.js";
import { commandDesk, issueJointOrders, jointOrders } from "../../runtime/forces/chief.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { airOn, forcesOn, naviesOn } from "../AI/frontsGate.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";

const pending = new WeakMap();
const stale = () => { throw new Error("stale"); };
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const fingerprint = rows => JSON.stringify(rows.map(({ branch, kind, ids, at, order, plan }) =>
  [branch, kind, ids, at, order, plan?.previous, plan?.slots, plan?.arrows]));
const groundKeys = ["regionOwnershipOverrides", "regionSovereigntyOverrides", "groupAreas",
  "groups", "customRegions", "wars", "agreements", "peaceTreaties", "warSettings", "unitTypes"];

// Give the UI a disposable list of choices, never an op that can be edited
// and sent back. One row can cover several missions of the same kind.
export const reviewCommand = (input, request) => {
  const { world, game } = input;
  const rows = jointOrders(commandDesk(input), request);
  const groups = new Map();
  for (const row of rows) {
    const key = row.branch + "-" + row.kind;
    if (!groups.has(key)) groups.set(key, { key, branch: row.branch, kind: row.kind, count: 0, places: [] });
    const group = groups.get(key);
    if (row.kind === "advance") {
      const advancing = Object.keys(row.plan.arrows).length;
      group.count = advancing;
      group.held = row.ids.length - advancing;
      group.place = input.ground.nameOf(input.ground.atlas.regionAt(...row.at));
    } else group.count += row.ids.length;
    group.places.push(...(row.plan ? Object.values(row.plan.slots) : [row.at]));
  }
  const review = [...groups.values()];
  pending.set(review, {
    input: { ...input }, actor: actorStamp(game), campaign: getLibraryState()?.activeGameId,
    request: { ...request, picked: request.picked?.slice() }, approved: fingerprint(rows), clock: world.forces.clock ?? 0,
  });
  return review;
};

export const confirmCommand = (review, approved, world, game) => {
  const saved = pending.get(review);
  pending.delete(review);
  if (!saved || game.humanCountries?.length || isSceneInProgress(world.activeInteractive)) stale();
  try { assertActorStamp(saved.actor, game); } catch { stale(); }
  const before = saved.input.world;
  if ((world.forces?.clock ?? 0) !== saved.clock || groundKeys.some(key => !same(before[key], world[key])) ||
      ["tree", "bases", "shares", "claims"].some(key => !same(before.forces[key], world.forces?.[key]))) stale();
  const desk = commandDesk({ ...saved.input, world, game });
  const rows = jointOrders(desk, saved.request);
  if (fingerprint(rows) !== saved.approved) stale();
  const wanted = new Set(approved);
  const chosen = rows.filter(row => wanted.has(row.branch + "-" + row.kind));
  if (!chosen.length || new Set(chosen.map(row => row.branch + "-" + row.kind)).size !== wanted.size) stale();
  return issueJointOrders(desk, chosen);
};

export const sendCommand = async (review, approved) => {
  const saved = pending.get(review);
  const check = () => {
    if (isSimulationBusy()) throw new Error("busy");
    if (!saved?.campaign || saved.campaign !== getLibraryState()?.activeGameId || isSharedMultiplayerSession()
      || saved.input.navies !== naviesOn() || saved.input.aircraft !== airOn()) stale();
  };
  check();
  await mutateWorldState(async world => {
    const game = await readGameData({ force: true });
    check();
    if (!forcesOn(world)) stale();
    return { ...world, forces: confirmCommand(review, approved, world, game) };
  }, { expectedActor: saved.actor, expectedGameId: saved.campaign });
};
