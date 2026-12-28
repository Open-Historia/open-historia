/*! Open Historia — unit orders & deployment controller © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Shared troop interaction state + mutations.
//
// Holds the current unit list in memory (read once, then refreshed from each
// oh:world-updated / oh:game-updated event a write dispatches, so AI-spawned
// and moved units appear; there is no poll) and applies player mutations
// immediately for snappy feedback, persisting them to world.json. A tiny
// pub/sub lets the map layer, the selection popup and the Forces panel
// re-render on change.
//
// Player deploy is purely local (you place your own pieces) and queues a
// machine-readable order (as an action) so the AI confirms or rejects it on the
// next time-jump; anything else a player wants from a formation is stated as
// intent (requestUnitOrders) and carried out by the engine and the AI.

import {
  readWorldState,
  readWorldStateView,
  mutateWorldState,
  readGameData,
  readActionsState,
  mutatePlayerActionsState,
  mutateUnitOrderState,
  clearStaleUnitMotion,
  normalizeUnitEntry,
  recenterPatrolOrders,
} from "../../runtime/gameState.js";
import { activeWars } from "../../runtime/gameFeatures.js";
import { wrapLng } from "../../runtime/unitMotion.js";
import { normalizeUnitTypes, unitTypeOf } from "../../runtime/unitTypes.js";
import { TURN_RUNNING_NOTE, isSimulationBusy, beginSimulation, endSimulation } from "../AI/simulationStatus.js";
import { getLibraryState } from "../../runtime/library.js";
import { playerWriteOptions } from "../../runtime/playerControlActions.js";
import { actorOwnerResolver } from "../../runtime/playerControlOwnership.js";
import { ownerIdentityKey } from "../../runtime/ownerNames.js";
import { removeOrderFrom } from "../../runtime/actionEdit.js";
import { inSharedGame, requestFromHost } from "../../multiplayer/client/sharedGameBridge.js";
import { ORDER_MAX_CHARS } from "../../multiplayer/game/messages.js";
import { markAchievementsVoid, suspendAchievements } from "../../runtime/achievements/cheatMark.js";

// A turn reads world.json when it starts and writes it back whole when it
// lands, so a unit placed, disbanded or moved in between would be undone
// without a word. While one runs (or waits to be retried) the map's unit
// changes are refused, and the Forces panel and the unit card say why.
// Requested orders are not: they go to the queue, which the turn reads again
// before it writes it (runtime/turnCommit.js).
export const unitsLocked = () => {
  if (!isSimulationBusy()) return false;
  console.warn("[units] a turn is running; the change was not made.");
  return true;
};

let units = [];
// Standing orders the ENGINE is advancing (world.pendingUnitOrders).
let pendingOrders = [];
let playerCode = "";
let actorGame = null;
let round = 1;
let gameDate = "";
let allowedUnitTypes = null; // null = all types allowed; else the scenario's whitelist
// The scenario's own unit types (world.unitTypes, runtime/unitTypes.js): what the Forces panel and the unit card call a
// unit of one, and the mark they show it with.
let unitTypes = [];
let interactionMode = { kind: "idle" }; // idle | deploy | admin-place
let syncRefCount = 0;
let syncInstalled = false;
let bootstrapPromise = null;
let busy = false; // suppress external adoption mid-commit

const listeners = new Set();
const emit = () => {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch (error) {
      console.error("units listener failed:", error);
    }
  }
};

export const subscribeUnits = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// Visual override for the staged event reveal (see time.jsx): while a turn's
// events are being revealed one by one, the map shows the units as of the last
// revealed event rather than the final post-jump list. null = live state.
//
// The standing orders of that same moment ride with them. The map draws a
// patrol's ring and a march's heading line from the orders, and the saved ones
// belong to another moment — the pre-jump world while a skip streams its events,
// the finished turn while a past one is replayed — so a patrolling unit moved
// off to its new station while its ring stayed at the old one.
let unitsOverride = null;
let ordersOverride = null;
export const setUnitsOverride = (list, orders = null) => {
  unitsOverride = Array.isArray(list) ? list : null;
  ordersOverride = unitsOverride && Array.isArray(orders) ? orders : null;
  emit();
};

export const getUnits = () => unitsOverride ?? units;
export const getUnitById = (id) => (unitsOverride ?? units).find((unit) => unit.id === id) ?? null;
// Standing orders the ENGINE is advancing — a move still under way, or a patrol
// working its station. Read by the map (heading lines and station rings) and by
// the unit popup, which turns them into "en route to ..., about N km to go".
export const getPendingUnitOrders = () => ordersOverride ?? pendingOrders;
export const getUnitOrder = (unitId) =>
  (ordersOverride ?? pendingOrders).find((order) => order.unitId === unitId) ?? null;
export const getPlayerCode = () => playerCode;
// The scenario's allowed deployable troop types, or null when unrestricted.
// The world's units are air wings (armies and fleets are the forces engine's: raised, organised and ordered in the war
// room), so the one type deployed here is air, where the scenario allows it and its wars have air units (the Wars
// feature).
const effectiveAllowedUnitTypes = () => (activeWars().air && (!allowedUnitTypes || allowedUnitTypes.includes("air")) ? ["air"] : []);
export const getAllowedUnitTypes = () => effectiveAllowedUnitTypes();
// The scenario's own unit types, and the one a unit is of (null for an ordinary unit).
export const getUnitTypes = () => unitTypes;
export const getUnitTypeOf = (unit) => unitTypeOf(unitTypes, unit);
// Whether `type` may be deployed under `allowed` (null or empty: any type).
export const isDeployableType = (type, allowed) =>
  !Array.isArray(allowed) || allowed.length === 0 || allowed.includes(String(type ?? "").trim().toLowerCase());
export const getInteractionMode = () => interactionMode;
export const setInteractionMode = (next) => {
  interactionMode = next && next.kind ? next : { kind: "idle" };
  emit();
};
export const clearInteractionMode = () => setInteractionMode({ kind: "idle" });

// A placement armed in one save belongs to that save: left armed, the first
// click on the next map deployed the other save's unit there — an air wing in
// 1200 AD — past that scenario's allowed types.
const onActiveGameChanged = () => {
  actorGame=null;
  playerCode="";
  if (interactionMode.kind !== "idle") clearInteractionMode();
};
if (typeof window !== "undefined") {
  window.addEventListener("oh:active-game-changed", onActiveGameChanged);
}

const sameUnits = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index] || {};
    const right = b[index] || {};
    if (
      left.id !== right.id ||
      left.type !== right.type ||
      left.unitType !== right.unitType ||
      left.ownerCode !== right.ownerCode ||
      left.name !== right.name ||
      left.strength !== right.strength ||
      left.status !== right.status ||
      left.lng !== right.lng ||
      left.lat !== right.lat ||
      left.orderId !== right.orderId ||
      left.updatedAt !== right.updatedAt
    ) {
      return false;
    }
  }
  return true;
};

const sameAllowedUnitTypes = (a, b) => {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
};

const sameOrders = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index] || {};
    const right = b[index] || {};
    if (
      left.id !== right.id ||
      left.unitId !== right.unitId ||
      left.kind !== right.kind ||
      left.toLng !== right.toLng ||
      left.toLat !== right.toLat ||
      left.radiusKm !== right.radiusKm ||
      left.untilRound !== right.untilRound
    ) {
      return false;
    }
  }
  return true;
};

const adoptWorld = (world, { notify = true } = {}) => {
  if (!world || typeof world !== "object" || busy) return false;

  const nextUnits = Array.isArray(world.units) ? world.units : [];
  const nextAllowed =
    Array.isArray(world.allowedUnitTypes) && world.allowedUnitTypes.length
      ? world.allowedUnitTypes
      : null;

  const nextOrders = Array.isArray(world.pendingUnitOrders) ? world.pendingUnitOrders : [];
  const nextUnitTypes = normalizeUnitTypes(world.unitTypes);

  const unitsChanged = !sameUnits(units, nextUnits);
  const typesChanged = !sameAllowedUnitTypes(allowedUnitTypes, nextAllowed);
  const ordersChanged = !sameOrders(pendingOrders, nextOrders);
  const ownTypesChanged = JSON.stringify(unitTypes) !== JSON.stringify(nextUnitTypes);

  if (unitsChanged) units = nextUnits;
  if (typesChanged) allowedUnitTypes = nextAllowed;
  if (ordersChanged) pendingOrders = nextOrders;
  if (ownTypesChanged) unitTypes = nextUnitTypes;

  const changed = unitsChanged || typesChanged || ordersChanged || ownTypesChanged;
  if (notify && changed) emit();
  return changed;
};

const adoptGame = (game, { notify = true } = {}) => {
  if (!game || typeof game !== "object" || busy) return false;

  const nextPlayerCode = game.country ?? "";
  const nextRound = game.round ?? 1;
  const nextGameDate = game.gameDate || game.startDate || "";

  const actorChanged = nextPlayerCode !== playerCode ||
    (actorGame?.playerControl?.revision??0)!==(game.playerControl?.revision??0);
  const changed = actorChanged || nextRound !== round || nextGameDate !== gameDate;

  if (actorGame && actorChanged) interactionMode={kind:"idle"};
  actorGame=game;
  playerCode = nextPlayerCode;
  round = nextRound;
  gameDate = nextGameDate;

  if (notify && changed) emit();
  return changed;
};

// Once per session, on the first sync: clear the stale "moving" status that older
// saves carry on units nothing is actually moving. See clearStaleUnitMotion for
// what produced them and why a unit under a queued order is left alone. Written
// back rather than merely displayed, so the save stops lying about it too.
//
// Not on a page playing a shared game: the world is the host's, and it is
// repaired when its host plays it alone (a guest's view holds only its own
// queue, so every other player's unit under orders would read as stale). The
// write went nowhere and was answered "saved" (the review of 2026-11-18, door
// 3). Not marked done, so the page's own game is repaired once it is back.
let motionRepaired = false;
const repairStaleUnitMotion = async () => {
  if (motionRepaired || inSharedGame()) return;
  motionRepaired = true;
  busy = true;
  try {
    const options=currentActorOptions();
    const saved=await mutateWorldState(async world=>{
      const actions=await readActionsState({force:true});
      const queuedUnitIds=actions.map(action=>action?.unitRevert?.unitId).filter(Boolean);
      const repaired=clearStaleUnitMotion(world,{queuedUnitIds});
      return repaired===world?null:repaired;
    },options);
    if (!saved) return;
    units = saved.units ?? [];
    emit();
  } catch (error) {
    console.error("Failed to clear stale unit motion:", error);
  } finally {
    busy = false;
  }
};

const bootstrap = async () => {
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = Promise.all([
    // Read-only normalized view is cached/stable and does NOT force a network
    // round-trip or build a fresh mutable world every five seconds.
    readWorldStateView({ force: false }),
    readGameData({ force: false }),
  ])
    .then(([world, game]) => {
      const unitsChanged = adoptWorld(world, { notify: false });
      const gameChanged = adoptGame(game, { notify: false });
      if (unitsChanged || gameChanged) emit();
      void repairStaleUnitMotion();
    })
    .catch((error) => {
      console.error("Failed to bootstrap units:", error);
    })
    .finally(() => {
      bootstrapPromise = null;
    });

  return bootstrapPromise;
};

const onWorldUpdated = (event) => {
  adoptWorld(event?.detail?.world);
};

const onGameUpdated = (event) => {
  adoptGame(event?.detail?.game);
};

const installUnitSync = () => {
  if (syncInstalled || typeof window === "undefined") return;
  syncInstalled = true;
  window.addEventListener("oh:world-updated", onWorldUpdated);
  window.addEventListener("oh:game-updated", onGameUpdated);
};

const uninstallUnitSync = () => {
  if (!syncInstalled || typeof window === "undefined") return;
  syncInstalled = false;
  window.removeEventListener("oh:world-updated", onWorldUpdated);
  window.removeEventListener("oh:game-updated", onGameUpdated);
};

export const startUnitsSync = () => {
  syncRefCount += 1;
  installUnitSync();
  void bootstrap();

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    syncRefCount = Math.max(0, syncRefCount - 1);
    if (syncRefCount === 0) {
      uninstallUnitSync();
      // No map left to take the placement's click.
      if (interactionMode.kind !== "idle") clearInteractionMode();
    }
  };
};

const currentActorOptions = () => playerWriteOptions(actorGame,getLibraryState()?.activeGameId);
const ownsUnit = (unit,game,world) => {
  const resolve=actorOwnerResolver(world);
  const owner=ownerIdentityKey(resolve(unit?.ownerCode));
  return Boolean(owner) && owner===ownerIdentityKey(resolve(game?.country));
};

// Read-modify-write world.units while preserving the rest of world state.
// `orders`, when given, rewrites world.pendingUnitOrders in the same write from
// the new unit list, so a unit and its standing order never disagree on disk.
// Resolves to the saved units, or null when the write failed: the caller must
// know, because an order queued beside a unit that was never saved sends the
// next jump to rule on a formation that is not on the map.
const commit = async (mutator, { orders = null } = {}) => {
  busy = true;
  try {
    const options=currentActorOptions();
    const saved = await mutateWorldState(world=>{
      const nextUnits=mutator(world.units??[]);
      const nextOrders=orders?orders(world.pendingUnitOrders??[],nextUnits):null;
      return {...world,units:nextUnits,...(nextOrders?{pendingUnitOrders:nextOrders}:{})};
    },options);
    units = saved.units ?? [];
    pendingOrders = saved.pendingUnitOrders ?? [];
    emit();
    return units;
  } catch (error) {
    console.error("Failed to commit units:", error);
    return null;
  } finally {
    busy = false;
  }
};

// Authoritative editor seam used by Cheats 2.0 / Force Manager. Unlike normal
// player move/deploy/attack functions below, this does NOT queue an Action and
// does not apply movement leashes or AI adjudication. The explicit admin surface
// is allowed to repair the canonical unit record directly while still sharing
// the same normalized world.units persistence path.
export const updateUnitAdmin = async (unitId, patch = {}) => {
  const id = String(unitId ?? "").trim();
  if (!id || !patch || typeof patch !== "object") return null;
  if (unitsLocked()) return null;
  // A hand edit: the achievements stop before it is written (cheatMark.js).
  suspendAchievements();
  const moved = Object.prototype.hasOwnProperty.call(patch, "lng") || Object.prototype.hasOwnProperty.call(patch, "lat");
  // A patrolling unit placed somewhere else takes its station with it
  // (recenterPatrolOrders): the ring follows it, and the next turn's patrol step
  // works the new station instead of pulling the unit back to the old one. Same
  // write as the unit, so the two never disagree on disk.
  const orders = moved
    ? (list, nextUnits) => {
      const unit = nextUnits.find((entry) => entry.id === id);
      return unit ? recenterPatrolOrders(list, id, unit.lng, unit.lat) : list;
    }
    : null;

  const saved = await commit((list) =>
    list.map((unit, index) => {
      if (unit.id !== id) return unit;

      const next = normalizeUnitEntry({
        ...unit,
        ...(Object.prototype.hasOwnProperty.call(patch, "name") ? { name: patch.name } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "type") ? { type: patch.type } : {}),
        // (One of the scenario's own unit types by its id, or "" for none: runtime/unitTypes.js.)
        ...(Object.prototype.hasOwnProperty.call(patch, "unitType") ? { unitType: patch.unitType } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "strength") ? { strength: patch.strength } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "status") ? { status: patch.status } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "lng") ? { lng: patch.lng } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "lat") ? { lat: patch.lat } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "note") ? { note: patch.note } : {}),
        id: unit.id,
        ownerCode: unit.ownerCode,
        source: unit.source,
        orderId: unit.orderId,
        createdAt: unit.createdAt,
        updatedAt: new Date().toISOString(),
      }, index);

      return next || unit;
    }),
    { orders },
  );

  // A unit edited by hand is a cheat: the game no longer earns achievements
  // (runtime/achievements/cheatMark.js). Both admin seams come through here.
  if (saved) await markAchievementsVoid("cheats");
  return saved ? saved.find((unit) => unit.id === id) ?? null : null;
};

// Authoritative map-placement seam for Cheats 2.0. This is deliberately NOT a
// normal move order: no movement leash, no status mutation, no queued player
// Action, and no AI permission step. It only changes the selected canonical
// unit's coordinates while preserving its identity, owner, strength and status.
export const placeUnitAdmin = async (unitId, lng, lat) => {
  const id = String(unitId ?? "").trim();
  const nextLng = wrapLng(Number(lng));
  const nextLat = Number(lat);
  if (!id || !Number.isFinite(nextLng) || !Number.isFinite(nextLat)) return null;
  if (nextLat < -90 || nextLat > 90) return null;
  if (!units.some((unit) => unit.id === id)) return null;
  return updateUnitAdmin(id, { lng: nextLng, lat: nextLat });
};

// What the player is told when an order could not be written: the map and the
// AI's picture of the war would drift apart without a word.
export const ORDER_NOT_SAVED = "The order could not be saved; the next time skip would not see it. Try again.";
export const UNIT_TYPE_NOT_ALLOWED = "This scenario does not allow that kind of unit.";
// The Force Manager's edits are not orders, so the next skip is not involved.
export const UNIT_NOT_SAVED = "The unit could not be saved. Try again.";

// unitRevert records how to undo the order if the player deletes the queued
// action before the next jump (#368): without it, a manual move stayed on the
// map while the AI was never told about it.
const orderAction = (text, unitRevert = null) => ({
  kind: "action",
  source: "order",
  status: "planned",
  text,
  title: text.length > 60 ? `${text.slice(0, 57)}...` : text,
  ...(unitRevert ? { unitRevert } : {}),
});

// A stated intent changes only the queue and can still be submitted while
// a turn runs; it carries the issuing actor's epoch into storage.
const queueOrder = async (text, options) => {
  try {
    return Boolean(await mutatePlayerActionsState(actions=>[...actions,orderAction(text)],options));
  } catch(error) {
    console.error("Failed to queue order:",error);
    return false;
  }
};

// Immediate map effects and the associated Action must be one transaction.
// Never compensate by overwriting a previous queue snapshot.
const commitWithActions = async (change,options=null) => {
  if (unitsLocked()) return null;
  try { options??=currentActorOptions(); } catch(error) { console.error("Failed to identify order actor:",error); return null; }
  beginSimulation();
  busy=true;
  try {
    const saved=await mutateUnitOrderState(change,options);
    if (!saved) return null;
    units=saved.world.units??[];
    pendingOrders=saved.world.pendingUnitOrders??[];
    emit();
    return saved;
  } catch(error) {
    console.error("Failed to commit unit order:",error);
    return null;
  } finally {busy=false;endSimulation();}
};

const revertedUnitWorld = (world,revert) => {
  const unitId=String(revert?.unitId??"").trim();
  if (!unitId) throw new Error("Missing unit identity.");
  const list=world.units??[];
  let next;
  if (revert.remove) next=list.filter(u=>u.id!==unitId);
  else if (revert.restore) {
    const restore=revert.restore;
    const unit={...restore,id:unitId,...(restore.orderId?{orderId:"",posture:"",...(restore.status==="moving"?{status:"idle"}:{})}:{})};
    next=list.some(u=>u.id===unitId)?list:[...list,unit];
  } else next=list.map(u=>u.id!==unitId?u:{
    ...u,
    ...(Number.isFinite(revert.lng)&&Number.isFinite(revert.lat)?{lng:revert.lng,lat:revert.lat}:{}),
    ...(revert.status?{status:revert.status}:{}),
    ...(revert.pendingOrderId?{orderId:""}:{}),
    updatedAt:new Date().toISOString(),
  });
  return {...world,units:next,pendingUnitOrders:(world.pendingUnitOrders??[]).filter(order=>order.id!==revert.pendingOrderId)};
};

// The panel withdraws by stored ID, not a stale revert object. The stored
// order and its physical effect disappear together, or neither does.
export const withdrawUnitOrder = async (id,options,expectedPendingUnitId = "") => commitWithActions(({actions,world,game})=>{
  const taken=removeOrderFrom(actions,id);
  if (!taken.next || !taken.removed?.unitRevert || (taken.removed.status??"planned")!=="planned") return null;
  const revert=taken.removed.unitRevert;
  const live=world.units.find(unit=>unit.id===revert.unitId);
  if (expectedPendingUnitId && (revert.unitId !== expectedPendingUnitId || revert.remove !== true || live?.status !== "pending")) return null;
  if ((live&&!ownsUnit(live,game,world)) || (revert.restore&&!ownsUnit(revert.restore,game,world))) throw new Error("Unit order belongs to another government.");
  if (!live&&!revert.restore) throw new Error("Queued unit no longer exists.");
  if (live&&revert.restore) throw new Error("Unit identity already exists.");
  if (revert.pendingOrderId && (world.pendingUnitOrders??[]).some(order=>order.id===revert.pendingOrderId&&order.unitId!==revert.unitId)) throw new Error("Standing order belongs to another unit.");
  return {actions:taken.next,world:revertedUnitWorld(world,revert)};
},options);

// Retained internal helper: the Actions panel now uses withdrawUnitOrder.
export const revertUnitOrder = async revert => {
  if (!revert?.unitId) return false;
  if (inSharedGame()) return true;
  if (unitsLocked()) return false;
  try {
    const saved=await mutateWorldState(world=>revertedUnitWorld(world,revert),currentActorOptions());
    if (!saved) return false;
    adoptWorld(saved);
    return true;
  } catch(error) {console.error("Failed to revert unit order:",error);return false;}
};

// Resolves to { ok: true, unitId, orderId } locally once both records are
// saved, else to { ok: false, error } with neither left behind.
// Null when a turn is running and nothing was placed.
// A type the scenario does not allow (world.allowedUnitTypes) is refused,
// placing nothing: the Forces panel only offers those, and this holds the rule
// for every other caller too (the advisor's one-click deployments).
export const deployUnit = async ({ type, strength, name, composition, lng, lat }, options = null) => {
  // In a shared game the host raises the formation and queues its Deploy
  // request, for this player and by the same rules (multiplayer/host/forces.js);
  // both come back in the next view.
  if (inSharedGame()) {
    const answer = await requestFromHost("deploy", {
      type: String(type ?? "").trim().toLowerCase(),
      strength: Math.max(1, Math.min(100, Number(strength) || 100)),
      name: String(name ?? "").trim().slice(0, 80),
      composition: String(composition ?? "").trim().slice(0, 200),
      lng: wrapLng(Number(lng)),
      lat: Number(lat),
    });
    return answer.ok ? { ok: true } : { ok: false, error: answer.error || ORDER_NOT_SAVED };
  }
  if (unitsLocked()) return null;
  if (!playerCode) await bootstrap();
  if (!isDeployableType(type, effectiveAllowedUnitTypes())) return { ok: false, error: UNIT_TYPE_NOT_ALLOWED };
  // Deploy as PENDING (rendered translucent): the player states an intent, and the
  // AI confirms, relocates or rejects it on the next time-jump.
  // Built outside the commit so the queued order can reference its id.
  const unit = normalizeUnitEntry({
    type,
    strength,
    name,
    composition,
    lng,
    lat,
    ownerCode: playerCode || "PLAYER",
    source: "player",
    status: "pending",
  });
  if (!unit) return { ok: false, error: ORDER_NOT_SAVED };
  // The scenario's allowed types (no air wing in 1200), whoever asks: the
  // Forces panel offers only those, but the advisor names its own.
  const allowedNow = effectiveAllowedUnitTypes();
  if (allowedNow && !allowedNow.includes(unit.type)) return { ok: false, error: UNIT_TYPE_NOT_ALLOWED };
  // i18n-ignore: the order as the model reads it.
  const text =
    `Deploy request: ${name || type} (${type}, strength ${strength}% of establishment` +
    `${composition ? `, ${composition}` : ""}, owner ${playerCode || "PLAYER"}) at ` +
    `lat ${unit.lat.toFixed(2)}, lng ${unit.lng.toFixed(2)}. Currently pending — confirm it into the order of battle, ` +
    `reposition it, or reject it as the front and logistics allow.`;
  const saved = await commitWithActions(({actions,world,game})=>{
    if (!ownsUnit(unit,game,world)) throw new Error("Deployment actor changed.");
    if (!activeWars().air || unit.type !== "air" || !isDeployableType(unit.type,world.allowedUnitTypes)) throw new Error(UNIT_TYPE_NOT_ALLOWED);
    return {actions:[...actions,orderAction(text,{unitId:unit.id,remove:true})],world:{...world,units:[...world.units,unit]}};
  }, options);
  if (!saved) return { ok: false, error: ORDER_NOT_SAVED };
  const order = saved.actions.find(entry => entry.unitRevert?.unitId === unit.id && entry.unitRevert.remove === true);
  return { ok: true, unitId: unit.id, orderId: order?.id || "" };
};

// ---- beta system: stated intent ------------------------------------------

// The player asks for something to be done with a formation, in their own words.
// This is intent, not control: it queues an ordinary action for the AI to weigh
// against the front, the era and everyone else's plans on the next jump — the
// same treatment every other action they plan gets. Nothing on the map moves now.
// Resolves to { ok: true } once the order is written, else { ok: false, error }:
// in a shared game the host's own reason ("At most 12 orders a round."), which
// the card shows where the player asked. It kept only whether, and the card
// said the order could not be saved whatever the host had answered (the gap
// audit of 2026-11-18), as deployUnit and disbandUnit already said why.
// i18n-ignore: the order as the model reads it.
const unitOrderWording = (unit, request) => `Orders requested for ${unit.name} (${unit.type}, owner ${unit.ownerCode}), ` +
  `currently at lat ${unit.lat.toFixed(2)}, lng ${unit.lng.toFixed(2)}: ${request} — ` +
  `carry this out over the coming period as far as the era, terrain, logistics and the wider ` +
  `situation allow, or explain in an event why it could not be done.`;
// How many characters of their own a player may ask of a formation in a shared
// game: what the host's order request takes (game/messages.js), less the words
// the order is wrapped in. The card's box holds it; null in single player,
// whose orders are free text.
export const unitOrderRoom = (unitId) => {
  const unit = getUnitById(unitId);
  return unit && inSharedGame() ? Math.max(0, ORDER_MAX_CHARS - unitOrderWording(unit, "").length) : null;
};
export const requestUnitOrders = async (unitId, text) => {
  const request = String(text ?? "").trim();
  const unit = getUnitById(unitId);
  if (!unit || !request) return { ok: false, error: ORDER_NOT_SAVED };
  const wording = unitOrderWording(unit, request);
  // In a shared game an order is asked of the host, like any other
  // (multiplayer/): the same words, under this player's country. Whole: it was
  // cut to what the request takes without a word, and the card cleared its box
  // once the host took the rest (the review of 2026-11-18, door 4). One too
  // long is refused in words, and stays in the box.
  if (inSharedGame()) {
    const answer = await requestFromHost("order", { text: wording });
    return answer.ok ? { ok: true } : { ok: false, error: answer.error || ORDER_NOT_SAVED };
  }
  const issuingGame=actorGame;
  let options;
  try {options=currentActorOptions();} catch {return {ok:false,error:ORDER_NOT_SAVED};}
  if (!issuingGame || !ownsUnit(unit,issuingGame,await readWorldState({force:false}))) return {ok:false,error:ORDER_NOT_SAVED};
  return (await queueOrder(wording,options)) ? { ok: true } : { ok: false, error: ORDER_NOT_SAVED };
};

// The player stands one of their formations down. The unit leaves the map now
// and a Disband order rides with the next jump, so the AI narrates the
// stand-down instead of never learning of it. The order carries the unit as it
// was (unitRevert.restore): deleting the order before the jump brings it back.
//
// A unit still pending — deployed, not yet confirmed by a jump — was never in
// the order of battle: its Deploy request is withdrawn with it, and no Disband
// order is queued, or the next skip would raise the brigade the player just
// dismissed.
//
// Resolves to { ok: true } once both halves are saved, else to
// { ok: false, error } with the unit and the queue as they were (while a turn
// runs, nothing is changed and the error says so).
// i18n-ignore: the order as the model reads it.
export const disbandUnit = async (unitId) => {
  const unit = getUnitById(unitId);
  if (!unit) return { ok: false, error: ORDER_NOT_SAVED };
  // In a shared game the host stands it down (multiplayer/host/forces.js).
  if (inSharedGame()) {
    const answer = await requestFromHost("disband", { unit: String(unit.id) });
    return answer.ok ? { ok: true } : { ok: false, error: answer.error || ORDER_NOT_SAVED };
  }
  if (unitsLocked()) return { ok: false, error: TURN_RUNNING_NOTE };
  const saved = await commitWithActions(({actions,world,game})=>{
    const live=world.units.find(u=>u.id===unit.id);
    if (!live || !ownsUnit(live,game,world)) return null;
    const nextActions=live.status==="pending"
      ? actions.filter(action=>!(action?.unitRevert?.remove&&action.unitRevert.unitId===live.id&&(action.status??"planned")==="planned"))
      : [...actions,orderAction("Disband order: "+live.name+" ("+live.type+", owner "+live.ownerCode+") is decommissioned and stood down.",{unitId:live.id,restore:live})];
    if (live.status==="pending" && nextActions.length===actions.length) throw new Error("Pending unit has no queued deploy request.");
    return {actions:nextActions,world:{...world,units:world.units.filter(u=>u.id!==live.id)}};
  });
  return saved ? { ok: true } : { ok: false, error: ORDER_NOT_SAVED };
};
