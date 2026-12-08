/*! Reviewed scenario-only diplomatic reconciliation transaction. */
import { canonicalJson } from "../../server/mapLogicFingerprint.js";
import { sha256HexPure } from "./sha256.js";
import { planScenarioDiplomacyReconciliation } from "./scenarioDiplomacyReconciliation.js";
import { normalizeScenarioPrehistory, prehistoryProblems, sortPrehistoryEvents } from "./scenarioPrehistory.js";
import { dayOneEditorProblems } from "./scenarioPrehistoryDayOne.js";
import { validateScenarioCanonicalAgreementEdits } from "./scenarioCanonicalAgreements.js";
import { compareGameDates, parseGameDate } from "./gameDates.js";
import { relationPairKey, pregameAgreementRoleKey } from "../Game/AI/nativeDiplomaticDirector.js";

export const scenarioDiplomacyStartDate = game => String(game?.startDate || game?.gameDate || "").trim();

// Bind review to the complete saved world, not just its ledger counts. The
// compiler also depends on polity identity, wars, puppets and storylines.
export const scenarioDiplomacyReviewToken = (scenarioId, world, game) =>
  sha256HexPure(canonicalJson(["scenario-diplomacy-review-v1", scenarioId, scenarioDiplomacyStartDate(game), world]));

export function reviewScenarioDiplomacy(scenarioId, world, game) {
  const result = planScenarioDiplomacyReconciliation({world,startDate:scenarioDiplomacyStartDate(game)});
  return {...result, token:result.ok && result.patch ? scenarioDiplomacyReviewToken(scenarioId,world,game) : null};
}

export const hasSemanticScenarioDiplomacy = history =>
  Array.isArray(history?.updates?.canonicalUpdates) &&
  history.updates.canonicalUpdates.some(fact=>["relation","agreement"].includes(fact?.kind));

export const hasPendingScenarioDiplomacy = history => Boolean(hasSemanticScenarioDiplomacy(history) ||
  history?.updates?.relationUpdates?.length || history?.updates?.agreementUpdates?.length);

const record = value => value && typeof value==="object" && !Array.isArray(value);
const refused = reason => ({ok:false,reason,patch:null,token:null});
const same = (a,b) => canonicalJson(a)===canonicalJson(b);
const rows = value => Array.isArray(value)?value:[];
const activeHistoryIds = (world,game) => {
  const date=scenarioDiplomacyStartDate(game);
  return new Set(rows(world?.prehistory?.events).filter(event=>event?.id&&parseGameDate(event.date)&&parseGameDate(date)&&compareGameDates(event.date,date)<0).map(event=>event.id));
};
const linkedHistoryIds = world => new Set([...rows(world?.relations),...rows(world?.agreements)].flatMap(entry=>rows(entry?.sourceEventIds)));

// Only protect links to actual previously eligible prehistory events. Other
// event IDs may refer to a different canonical timeline; do not reinterpret
// those. Removing a linked native record itself remains an explicit edit.
export function assertPreservedDiplomaticHistory(world,game,nextWorld,nextGame) {
  const before=activeHistoryIds(world,game);
  const linked=linkedHistoryIds(world);
  const nextLinked=linkedHistoryIds(nextWorld);
  const after=activeHistoryIds(nextWorld,nextGame);
  for(const id of before)if(linked.has(id)&&nextLinked.has(id)&&!after.has(id)){
    throw new Error("Historical event "+id+" is linked to starting diplomacy. Remove its diplomatic reference before deleting it or moving it outside the starting history.");
  }
}
const bootstrapRank=history=>history?.materializedDiplomacy==="semantic"?2:history?.materializedDiplomacy==="legacy"?1:0;
const preserveMaterializedBootstrap=(world,nextWorld)=>{
  if(bootstrapRank(nextWorld.prehistory)<bootstrapRank(world.prehistory))throw new Error("A saved diplomatic bootstrap marker cannot be removed by an ordinary history edit.");
};
const diplomaticFacts = world => rows(world?.prehistory?.updates?.canonicalUpdates)
  .filter(fact=>["relation","agreement"].includes(fact?.kind));
const pendingLegacy = (world,family) => rows(world?.prehistory?.updates?.[family+"Updates"]);
const eligibleLegacyEvents = (world,game) => {
  const eligible=activeHistoryIds(world,game);
  return sortPrehistoryEvents(rows(world?.prehistory?.events)).filter(event=>eligible.has(event.id));
};
const legacyBinding = (row,events) => rows(row?.eventIds).length
  ? rows(row.eventIds).map(id=>events.find(event=>event.id===id)?.id??null)
  : rows(row?.eventIndexes).map(index=>events[index]?.id??null);
function assertLegacyBindingsPreserved(world,game,nextWorld,nextGame){
  const before=eligibleLegacyEvents(world,game),after=eligibleLegacyEvents(nextWorld,nextGame);
  for(const family of ["relation","agreement"]){
    const previous=pendingLegacy(world,family);
    for(const row of pendingLegacy(nextWorld,family)){
      if(previous.some(old=>same(old,row))&&!same(legacyBinding(row,before),legacyBinding(row,after))){
        throw new Error("Historical event reference is linked to a pending diplomatic lifecycle operation. Review starting history before changing it.");
      }
    }
  }
}
const sortedRows = value => rows(value).map(canonicalJson).sort();
const relationKey = (fact,world) => relationPairKey(fact?.a,fact?.b,world);
const agreementKey = (fact,world) => pregameAgreementRoleKey(fact?.reciprocal===true?{...fact,reciprocalAccess:true}:fact,world);
const dateCompatible = (a,b) => !a?.startedDate || !b?.startedDate || a.startedDate===b.startedDate;
const overlapRows = (world,fact) => {
  const relation=fact.kind==="relation";
  const key=relation?relationKey:agreementKey;
  const identity=key(fact,world);
  if(!identity)return rows(world[relation?"relations":"agreements"]);
  return rows(world[relation?"relations":"agreements"]).filter(row=>
    key(row,world)===identity&&(relation||dateCompatible(row,fact)));
};
const reconcileFirst = () => {throw new Error("Starting diplomacy has overlapping or new Day-one facts. Review reconciliation in Pre-history before saving this change.");};

// Ordinary edits may retain imported seeds, or explicitly remove them from a
// history patch, but cannot introduce new semantic diplomacy or replace the
// native record that an outstanding seed would recreate. Compare the affected
// rows, not the entire ledger: unrelated authoring is still available.
export function assertScenarioDiplomaticHistoryPatch(world,game,body) {
  const nextWorld=body.world??{...world,...body.worldPatch};
  const nextGame=body.game??{...game,...body.gamePatch};
  assertPreservedDiplomaticHistory(world,game,nextWorld,nextGame);
  assertLegacyBindingsPreserved(world,game,nextWorld,nextGame);
  if(body.world===undefined&&body.worldPatch===undefined&&body.game===undefined&&body.gamePatch===undefined)return;
  const oldFacts=diplomaticFacts(world),nextFacts=diplomaticFacts(nextWorld);
  // Whole-world saves from other editors must not remove outstanding seeds.
  // A deliberate history patch may remove a fact; moving it to native state
  // requires the dedicated reviewed transaction, never a combined generic save.
  if(body.world!==undefined&&!same(oldFacts,nextFacts))reconcileFirst();
  const oldRemaining=oldFacts.map(canonicalJson);
  for(const fact of nextFacts){
    const at=oldRemaining.indexOf(canonicalJson(fact));
    if(at<0)reconcileFirst();
    oldRemaining.splice(at,1);
  }
  for(const family of ["relation","agreement"]){
    const ledger=family==="relation"?"relations":"agreements";
    const oldLegacy=pendingLegacy(world,family),nextLegacy=pendingLegacy(nextWorld,family);
    if(body.world!==undefined&&!same(oldLegacy,nextLegacy))reconcileFirst();
    // Pending operations are ordered. Only deliberate removals via a history
    // patch are allowed; introducing/reordering operations requires review.
    let cursor=0;
    for(const row of nextLegacy){
      const at=oldLegacy.findIndex((old,index)=>index>=cursor&&same(old,row));
      if(at<0)reconcileFirst();
      cursor=at+1;
    }
    // Legacy lifecycle operations resolve by existing IDs and effects. Freeze
    // the affected native family until its reviewed migration is complete.
    if((oldLegacy.length||nextLegacy.length)&&!same(sortedRows(world[ledger]),sortedRows(nextWorld[ledger])))reconcileFirst();
  }
  const refBindings = (candidate,candidateGame) => {
    const eligible=activeHistoryIds(candidate,candidateGame);
    const bindings=new Map();
    for(const event of rows(candidate?.prehistory?.events)){
      if(!event?.ref||!eligible.has(event.id))continue;
      bindings.set(event.ref,bindings.has(event.ref)?null:event.id);
    }
    return bindings;
  };
  const oldRefs=refBindings(world,game),nextRefs=refBindings(nextWorld,nextGame);
  for(const fact of oldFacts){
    const key=fact.kind==="relation"?relationKey:agreementKey;
    if(key(fact,world)!==key(fact,nextWorld)||
      !same(sortedRows(overlapRows(world,fact)),sortedRows(overlapRows(nextWorld,fact))))reconcileFirst();
    if(nextFacts.some(row=>same(row,fact))&&rows(fact.sourceEventRefs).some(ref=>oldRefs.has(ref)&&oldRefs.get(ref)!==nextRefs.get(ref))){
      throw new Error("Historical event reference is linked to a pending diplomatic fact. Review starting history before changing it.");
    }
  }
  // An unrelated new pair can still exhaust native capacity and cause an
  // outstanding fact to disappear on bootstrap. Preserve an already valid
  // projection; do not make an unrelated edit repair imported conflicts.
  const nativeChanged=["relations","agreements"].some(key=>!same(sortedRows(world[key]),sortedRows(nextWorld[key])));
  preserveMaterializedBootstrap(world,nextWorld);
  if(nativeChanged&&nextFacts.length){
    const oldPlan=planScenarioDiplomacyReconciliation({world,startDate:scenarioDiplomacyStartDate(game)});
    if(oldPlan.ok&&!planScenarioDiplomacyReconciliation({world:nextWorld,startDate:scenarioDiplomacyStartDate(nextGame)}).ok)reconcileFirst();
  }
}

// Only the existing starting-history draft fields may accompany a reviewed
// migration. The native ledger is never accepted as a client-computed patch.
export function reviewScenarioDiplomacyDraft(scenarioId, world, game, edits) {
  if (!record(edits) || !Object.keys(edits).length ||
      Object.keys(edits).some(key=>!["prehistory","agreements"].includes(key))) {
    return refused("Unsupported starting history draft fields.");
  }
  const startDate=scenarioDiplomacyStartDate(game);
  if (Object.hasOwn(edits,"prehistory")) {
    const normalized=normalizeScenarioPrehistory(edits.prehistory);
    if (!normalized || !same(normalized,edits.prehistory) || prehistoryProblems(normalized,{startDate}).length) {
      return refused("Starting history draft is invalid or would lose data when normalized.");
    }
  }
  const staged={...world,...edits};
  try{
    preserveMaterializedBootstrap(world,staged);
    assertPreservedDiplomaticHistory(world,game,staged,game);
    assertLegacyBindingsPreserved(world,game,staged,game);
  }catch(error){return refused(error.message);}
  if (Object.hasOwn(edits,"agreements")) {
    if(!Array.isArray(edits.agreements))return refused("Starting agreements must be an array.");
    const verified=validateScenarioCanonicalAgreementEdits({
      original:world.agreements,draft:edits.agreements,world,prehistory:staged.prehistory,startDate,
    });
    if (verified.errors.length || !same(verified.agreements,edits.agreements)) {
      return refused(verified.errors.map(entry=>entry.problem).join(" ")||"Starting agreements require canonical validation.");
    }
  }
  const problems=dayOneEditorProblems(staged.prehistory,{startDate,world:staged,verifyWorld:true});
  if(problems.length)return refused(problems.map(entry=>entry.problem).join(" "));
  const result=planScenarioDiplomacyReconciliation({world:staged,startDate});
  const token=result.ok&&result.patch
    ? sha256HexPure(canonicalJson(["scenario-diplomacy-draft-v1",scenarioDiplomacyReviewToken(scenarioId,world,game),edits]))
    : null;
  return {...result,token};
}

// A suggestion's inverse restores only the three previously saved fields,
// including their exact absence. It cannot restore pending seeds or undo other
// authoring. The caller compares the post-accept scope, then the store checks
// the complete current-world token again inside its own write boundary.
const DIPLOMACY_SCOPE=["relations","agreements","prehistory"];
export const scenarioDiplomacyScope=world=>Object.fromEntries(DIPLOMACY_SCOPE.filter(key=>Object.hasOwn(world??{},key)).map(key=>[key,structuredClone(world[key])]));
export const sameScenarioDiplomacyScope=(world,scope)=>same(scenarioDiplomacyScope(world),scope);
export function reviewScenarioDiplomacyUndo(scenarioId,world,game,undo){
  if(!sameScenarioDiplomacyScope(world,undo?.after))return refused("Starting diplomacy or history changed after this suggestion was accepted. Undo would overwrite later edits.");
  if(!record(undo?.before)||Object.keys(undo.before).some(key=>!DIPLOMACY_SCOPE.includes(key))||
    hasPendingScenarioDiplomacy(undo.before.prehistory)||hasPendingScenarioDiplomacy(world.prehistory))return refused("Undo cannot restore pending diplomatic seeds.");
  return {ok:true,token:scenarioDiplomacyReviewToken(scenarioId,world,game),restore:{before:undo.before,edits:undo.edits}};
}
const restoreDiplomacyScope=(scenarioId,world,game,restore)=>{
  if(!record(restore)||Object.keys(restore).length!==2||!Object.hasOwn(restore,"before")||!Object.hasOwn(restore,"edits"))throw new Error("Undo requires the original reviewed diplomatic draft.");
  const scope=restore.before;
  if(!record(scope)||Object.keys(scope).some(key=>!DIPLOMACY_SCOPE.includes(key))||
    hasPendingScenarioDiplomacy(scope.prehistory)||hasPendingScenarioDiplomacy(world.prehistory)){
    throw new Error("Undo cannot restore pending diplomatic seeds.");
  }
  for(const key of ["relations","agreements"])if(Object.hasOwn(scope,key)&&!Array.isArray(scope[key])&&scope[key]!==null)throw new Error("Undo requires native diplomatic ledgers.");
  const next={...world};
  for(const key of DIPLOMACY_SCOPE){
    if(Object.hasOwn(scope,key))next[key]=scope[key];
    else delete next[key];
  }
  assertPreservedDiplomaticHistory(world,game,next,game);
  const replay=reviewScenarioDiplomacyDraft(scenarioId,next,game,restore.edits);
  if(!replay.ok||!replay.patch||!sameScenarioDiplomacyScope(world,scenarioDiplomacyScope({...next,...restore.edits,...replay.patch}))){
    throw new Error("Undo does not match the current reviewed diplomatic result.");
  }
  return next;
};

// Never accept the client's computed native patch or mix a reviewed migration
// with another scenario edit. Recompute from current persisted state.
export function applyReviewedScenarioDiplomacy(scenarioId, world, game, body) {
  if (Object.keys(body).length!==1) {
    throw new Error("Diplomatic reconciliation requires a standalone reviewed transaction.");
  }
  const request=body.reconcileStartingDiplomacy;
  const staged=record(request);
  if(staged&&Object.keys(request).length===2&&Object.hasOwn(request,"token")&&Object.hasOwn(request,"restore")){
    if(request.token!==scenarioDiplomacyReviewToken(scenarioId,world,game))throw new Error("Scenario changed since diplomatic reconciliation was reviewed. Review again.");
    return restoreDiplomacyScope(scenarioId,world,game,request.restore);
  }
  if (staged && (Object.keys(request).length!==2 || !Object.hasOwn(request,"token") || !Object.hasOwn(request,"edits"))) {
    throw new Error("Diplomatic reconciliation requires a standalone reviewed transaction.");
  }
  const token=staged?request.token:request;
  if(typeof token!=="string" || !/^[0-9a-f]{64}$/.test(token)){
    throw new Error("Diplomatic reconciliation requires a standalone reviewed transaction.");
  }
  if (!staged && token!==scenarioDiplomacyReviewToken(scenarioId,world,game)) {
    throw new Error("Scenario changed since diplomatic reconciliation was reviewed. Reopen the scenario and review again.");
  }
  const result=staged?reviewScenarioDiplomacyDraft(scenarioId,world,game,request.edits):reviewScenarioDiplomacy(scenarioId,world,game);
  if(!result.ok)throw new Error(result.reason);
  if(!result.patch)throw new Error("No pending diplomatic facts to reconcile.");
  if(token!==result.token)throw new Error("Scenario or draft changed since diplomatic reconciliation was reviewed. Review again.");
  return {...world,...(staged?request.edits:{}),...result.patch};
}
