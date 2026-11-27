/*! Open Historia - actor-scoped player command processing. AGPL-3.0-or-later. */
import { recordsOwnedByActor } from "./playerControlOwnership.js";
import { actorStamp } from "../../server/runtimeActorTransition.js";
import { settleOrders } from "../Game/AI/playerFocus.js";

export const playerWriteOptions = (game,campaignId) => {
  if (typeof campaignId!=="string" || !campaignId.trim()) throw new Error("Player control: active campaign required");
  return {expectedGameId:campaignId,expectedActor:actorStamp(game)};
};
export const hasActorControl = game => game?.playerControl !== undefined && !(game.humanCountries?.length);
export const playerActionsFor = (rows,game,world) => hasActorControl(game)
  ? recordsOwnedByActor(rows ?? [],game.country,"ownerCode",world)
  : rows ?? [];
export const playerChatsFor = (rows,game,world) => hasActorControl(game)
  ? recordsOwnedByActor(rows ?? [],game.country,"player",world)
  : rows ?? [];
// A closed chat is retained as history, so a UI snapshot must not erase a
// thread opened in storage since the UI last read its inbox.
export const mergeActorChatSnapshot = (current, snapshot) => {
  const ids=new Set(snapshot.map(row=>row.id));
  return [...snapshot,...current.filter(row=>!ids.has(row.id))];
};
export const scopedActionBundle = bundle => hasActorControl(bundle?.game)
  ? {...bundle,actions:playerActionsFor(bundle.actions,bundle.game,bundle.world)}
  : bundle;
export const assertActorActionReferences = (rows,events,game,world) => {
  if (!hasActorControl(game)) return;
  const mine=new Set(playerActionsFor(rows,game,world).map(row=>row.id));
  const foreign=new Set(rows.filter(row=>!mine.has(row.id)).map(row=>row.id));
  for (const event of events ?? []) {
    if ((event?.impacts?.actionIds ?? []).some(id=>foreign.has(id))) {
      throw new Error("Player control: event references another government's queued action");
    }
  }
};
export const settleActorActions = (rows,events,game,world,options) => {
  if (!hasActorControl(game)) return settleOrders(rows,events,options);
  assertActorActionReferences(rows,events,game,world);
  const own=settleOrders(playerActionsFor(rows,game,world),events,options);
  const byId=new Map(own.map(row=>[row.id,row]));
  return rows.map(row=>byId.get(row.id)??row);
};
