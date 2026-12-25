/*! Open Historia - actor transition contract shared by desktop and web. AGPL-3.0-or-later. */
import { sha256 } from "@noble/hashes/sha2.js";
import { nameKey } from "./nameKey.js";

const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = value => typeof value === "string" ? value.trim() : "";
const same = (left,right) => Boolean(nameKey(left)) && nameKey(left)===nameKey(right);
const fail = message => { throw new Error("Player control: "+message); };

// A persisted epoch distinguishes A->B->A from staying in A. This is a
// freshness token, not authentication. Legacy saves have epoch zero.
export const actorStamp = game => {
  const country=clean(game?.country);
  const control=game?.playerControl;
  const revision=control===undefined ? 0 : control?.revision;
  if (!country || !Number.isSafeInteger(revision) || revision<0
      || (control!==undefined && (!record(control) || control.version!==1 || revision<1))) {
    fail("invalid controlling actor or revision");
  }
  if (control !== undefined) {
    const former=control.formerCountries;
    if (!Array.isArray(former) || former.some(name=>!clean(name) || !nameKey(name) || same(name,country))
        || new Set(former.map(nameKey)).size!==former.length) fail("invalid former controlling actors");
  }
  // A campaign that has not been played yet may carry no round: the built-in
  // scenario's own game says none, and every reader takes that for the first
  // (gameState.js GAME_DEFAULTS). Refused here, nothing said to an advisor
  // before the first turn could be saved (issue #1108).
  const round=game?.round===undefined ? 1 : Number(game.round);
  const gameDate=clean(game?.gameDate);
  if (!Number.isSafeInteger(round) || round<1 || !gameDate) fail("invalid campaign clock");
  return {country,revision,round,gameDate};
};

export const assertActorStamp = (expected, game) => {
  const actual=actorStamp(game);
  if (!record(expected) || !clean(expected.country) || !same(expected.country,actual.country)
      || expected.revision!==actual.revision || expected.round!==actual.round
      || expected.gameDate!==actual.gameDate) fail("controlling actor or campaign clock changed");
  return actual;
};

// Single-document UI writers can legitimately run during a time skip.
// Unlike a turn result, they require the same actor epoch, not the same date.
// Validate the captured clock shape as well, so malformed stamps fail closed.
export const assertActorIdentity = (expected, game) => {
  const actual=actorStamp(game);
  if (!record(expected) || !clean(expected.country) || !same(expected.country,actual.country)
      || expected.revision!==actual.revision || !Number.isSafeInteger(expected.round)
      || expected.round<1 || !clean(expected.gameDate)) fail("controlling actor changed");
  return actual;
};

// A single-document actor write uses the same persisted epoch as a turn.
// The optional query contract is separate from the legacy World fence.
// Reject duplicate/malformed query parameters.
export const assertRuntimeActorWrite = (assetKey, expectedGameId, expectedActor, activeGameId, liveGame) => {
  if (expectedActor === undefined) return;
  if (!["actions","chat","advisor","intercepts","world"].includes(assetKey)
      || typeof expectedGameId !== "string" || !expectedGameId || expectedGameId.trim()!==expectedGameId
      || expectedGameId!==activeGameId || typeof expectedActor!=="string") fail("invalid actor write target");
  let stamp;
  try { stamp=JSON.parse(expectedActor); } catch { fail("invalid actor write stamp"); }
  assertActorIdentity(stamp,liveGame);
};

// A supplied old page epoch is never overridden by a later actor read.
export const controlRevisionOf=game=>game?.playerControl===undefined?0:actorStamp(game).revision;
export const assertControlSession=(offered,activeId,game,{explicit=false}={})=>{
  const revision=controlRevisionOf(game);
  if (offered===undefined) {
    if (revision>0&&!explicit) fail("campaign control changed; reload before writing");
    return;
  }
  let session;
  try {if(typeof offered!=="string")throw new Error();session=JSON.parse(offered);} catch {fail("invalid page control session");}
  if (!record(session)||session.gameId!==activeId||session.revision!==revision) fail("campaign control changed; reload before writing");
};
export const assertUnchangedControl=(before,after)=>{
  if (controlRevisionOf(before)!==controlRevisionOf(after)) fail("ordinary write cannot change actor revision");
  if (before?.playerControl!==undefined) {
    if (!same(before.country,after?.country)) fail("ordinary write cannot change the controlling government");
    const prevFormer = Array.isArray(before.playerControl.formerCountries) ? before.playerControl.formerCountries.map(nameKey) : [];
    const nextFormer = Array.isArray(after?.playerControl?.formerCountries) ? after.playerControl.formerCountries.map(nameKey) : [];
    if (prevFormer.length !== nextFormer.length || prevFormer.some((name, index) => name !== nextFormer[index])) {
      fail("ordinary write cannot change former controlling actors");
    }
  }
};
export const TRANSITION_BASE_KEYS=Object.freeze(["actions","chat","events","game","colors","world","advisor","intercepts"]);
export const transitionBaseHashes=async docs=>Object.fromEntries(TRANSITION_BASE_KEYS.map(key=>{
  if (!Object.hasOwn(docs,key))fail("incomplete transition base");
  const bytes=new TextEncoder().encode(JSON.stringify(docs[key]));
  const hash=sha256(bytes);
  return [key,Array.from(hash,n=>n.toString(16).padStart(2,"0")).join("")];
}));
export const assertTransitionBase=(expected,actual)=>{
  if (!record(expected)||Object.keys(expected).length!==TRANSITION_BASE_KEYS.length
      || TRANSITION_BASE_KEYS.some(key=>expected[key]!==actual[key])) fail("campaign documents changed; reopen the country switch");
};

// Optional sidecars form a pair. Ordinary six-document turns remain exactly
// as before; journals may contain either complete shape, never half a pair.
export const ACTOR_TRANSITION_SIDECARS = Object.freeze(["advisor","intercepts"]);
export const actorTransitionSidecars = payload => {
  if (!record(payload)) fail("turn commit must be an object");
  const present=ACTOR_TRANSITION_SIDECARS.filter(key=>Object.hasOwn(payload,key));
  if (!present.length) return {};
  if (present.length!==2 || !Array.isArray(payload.advisor) || !record(payload.intercepts)) {
    fail("advisor and intercept sidecars must be supplied together with valid shapes");
  }
  return {advisor:payload.advisor,intercepts:payload.intercepts};
};

export const assertActorTransitionRequest = (payload, liveGame) => {
  const sidecars=actorTransitionSidecars(payload);
  const present=Object.hasOwn(sidecars,"advisor");
  if (Object.hasOwn(payload,"expectedRestoreActor")) {
    if (present || Object.hasOwn(payload,"expectedActor") || Object.hasOwn(payload,"expectedTurnActor") || !clean(payload.expectedGameId)) fail("restore actor fence requires an expected campaign");
    const before=assertActorStamp(payload.expectedRestoreActor,liveGame);
    const after=actorStamp(payload.game);
    if (before.revision!==after.revision || !same(before.country,after.country) || after.round>=before.round) fail("restore cannot cross a controlling actor change");
    return;
  }
  if (Object.hasOwn(payload,"expectedTurnActor")) {
    if (present || Object.hasOwn(payload,"expectedActor") || !clean(payload.expectedGameId)) fail("turn actor fence requires an expected campaign and no transition");
    const before=assertActorStamp(payload.expectedTurnActor,liveGame);
    const after=actorStamp(payload.game);
    if (after.revision!==before.revision || after.round!==before.round+1) fail("turn cannot change actor epoch or skip the round");
    return;
  }
  if (!present && !Object.hasOwn(payload,"expectedActor")) {assertUnchangedControl(liveGame,payload.game);return;}
  if (!present || !clean(payload.expectedGameId)) fail("actor transition requires both sidecars and an expected campaign");
  const before=assertActorStamp(payload.expectedActor,liveGame);
  const after=actorStamp(payload.game);
  if (Array.isArray(liveGame.humanCountries) && liveGame.humanCountries.length) fail("shared game must use its seat transition");
  if (same(before.country,after.country) || after.revision!==before.revision+1
      || before.round!==after.round || before.gameDate!==after.gameDate) {
    fail("transition must change actor once without advancing the clock");
  }
};
