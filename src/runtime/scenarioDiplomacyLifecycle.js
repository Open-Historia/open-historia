/*! Reviewed migration of independently replayable legacy diplomatic lifecycle records.
 * All transitions and effect canonicalization belong to the native director.
 */
import { canonicalJson } from "../../server/mapLogicFingerprint.js";
import { normalizeEvents, normalizeWorldState } from "./gameState.js";
import { prehistoryPayload } from "./scenarioPrehistory.js";
import { parseGameDate } from "./gameDates.js";
import {
  AGREEMENT_TYPE_VALUES, RELATION_STATUS_VALUES, canonicalDiplomaticPolity,
  decodeRelationUpdates, decodeAgreementUpdates, bindRelationUpdatesToEvents,
  bindAgreementUpdatesToEvents, applyRelationUpdates, applyAgreementUpdates,
  applyDiplomaticUpdates,
} from "../Game/AI/nativeDiplomaticDirector.js";
import { applyWarUpdates } from "../Game/AI/nativeWarLedger.js";
import { applyWorldStorylineUpdates } from "../Game/AI/nativeWorldDirector.js";
import { normalizeAgreementEffects, canonicalizeAgreementEffects, AGREEMENT_EFFECT_LISTS, MONTHS_A_YEAR } from "./agreementEffects.js";

const rows=value=>Array.isArray(value)?value:[];
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
const clean=value=>String(value??"").trim().replace(/\s+/gu," ");
const ordered=value=>[...rows(value)].sort((a,b)=>a.id.localeCompare(b.id));
const refused=reason=>({ok:false,reason,patch:null});
const familyFields={
  relation:new Set(["id","a","b","score","status","declaredStatus","eventIndexes","eventIds","summary"]),
  agreement:new Set(["id","op","type","parties","eventIndexes","eventIds","title","terms","effects"]),
};
const ops=new Set(["start","update","suspend","resume","end","expire","break"]);
const lifecycleStatuses={
  update:["active","suspended"],suspend:["active"],resume:["suspended"],
  end:["active","suspended"],expire:["active","suspended"],break:["active","suspended"],
};
const hasOwn=(row,key)=>Object.hasOwn(row,key);
const eventBindingValid=(raw,decoded,events)=>{
  if(hasOwn(raw,"eventIds")&&!Array.isArray(raw.eventIds))return false;
  if(hasOwn(raw,"eventIndexes")&&!Array.isArray(raw.eventIndexes))return false;
  if(rows(raw.eventIds).length!==decoded.eventIds.length||rows(raw.eventIndexes).length!==decoded.eventIndexes.length)return false;
  if(rows(raw.eventIds).some(id=>!events.some(event=>event.id===id)))return false;
  if(rows(raw.eventIndexes).some(index=>!Number.isInteger(index)||index<0||index>=events.length))return false;
  if(rows(raw.eventIds).length&&rows(raw.eventIndexes).length&&
    !same([...raw.eventIds].sort(),raw.eventIndexes.map(index=>events[index].id).sort()))return false;
  return true;
};
const withoutHistory=world=>{const {prehistory,...rest}=world;return rest;};

export function planLegacyScenarioDiplomacy({world,startDate,planSemantic,compileSemantic}){
  const history=world.prehistory,updates=history?.updates??{};
  if(!parseGameDate(startDate))return refused("A valid saved scenario start date is required.");
  // These operations run before/after the diplomatic pass and can change its
  // inputs and consequences. Do not flatten them into a diplomatic snapshot.
  if(["warUpdates","puppetUpdates","storylineUpdates"].some(key=>rows(updates[key]).length)){
    return refused("Legacy lifecycle updates across war, subordination or storylines require explicit compatibility review.");
  }
  const payload=prehistoryPayload(history,{startDate});
  if(!payload)return refused("Legacy diplomatic history could not be read.");
  if(rows(history.events).some(event=>!event?.id)||new Set(rows(history.events).map(event=>event.id)).size!==rows(history.events).length){
    return refused("Legacy starting history requires unique stable event IDs.");
  }
  const events=payload.events.map(({ref: _ref,...event})=>normalizeEvents([{...event,impacts:undefined,source:"pregame"}])[0]);
  if(events.some(event=>!event)||events.length!==payload.events.length||
    events.some((event,index)=>event.id!==payload.events[index].id))return refused("Legacy starting history contains invalid event identities.");
  const eventIdsByRef=new Map();
  for(const [index,entry] of payload.events.entries()){
    if(!entry.ref)continue;
    if(eventIdsByRef.has(entry.ref))return refused("Starting history contains duplicate event references.");
    eventIdsByRef.set(entry.ref,events[index].id);
  }
  const all=rows(updates.canonicalUpdates);
  if(!same(all,payload.canonicalUpdates)||all.some(fact=>rows(fact.sourceEventRefs).some(ref=>!eventIdsByRef.has(ref)))){
    return refused("Semantic facts or their historical references require review.");
  }

  const base=normalizeWorldState(world);
  for(const family of ["relations","agreements"]){
    if(base[family].length!==rows(world[family]).length||new Set(base[family].map(row=>row.id)).size!==base[family].length){
      return refused("Existing diplomatic ledgers need identity or capacity review.");
    }
  }
  const opts={events,stopDate:startDate,round:1,allowUnboundBaseline:true};
  const warBase=applyWarUpdates({world:base,updates:[],...opts}).world;
  let current=warBase;
  const receipt=[];
  const touched={relations:new Set(),agreements:new Set()};
  const bound={};
  for(const family of ["relation","agreement"]){
    const key=family+"Updates",ledger=family==="relation"?"relations":"agreements";
    const raw=rows(updates[key]);
    const decoded=family==="relation"?decodeRelationUpdates(payload[key]):decodeAgreementUpdates(payload[key]);
    const bind=family==="relation"?bindRelationUpdatesToEvents:bindAgreementUpdatesToEvents;
    const apply=family==="relation"?applyRelationUpdates:applyAgreementUpdates;
    if(!same(raw,payload[key])||raw.length!==decoded.length)return refused("Legacy "+family+" updates exceed the native decoder limit or contain invalid records.");
    bound[key]=bind(decoded,events);
    for(const [index,update] of decoded.entries()){
      const entry=raw[index],pinned=bound[key][index];
      const fail=reason=>refused("Legacy "+family+" update "+(index+1)+": "+reason);
      if(!entry||Object.keys(entry).some(field=>!familyFields[family].has(field)))return fail("Unsupported legacy fields require review.");
      if(!eventBindingValid(entry,update,events))return fail("Historical event binding would be lost or is ambiguous.");
      if(family==="relation"){
        if(entry.score===null||entry.score===undefined||String(entry.score).trim()===""||
          !Number.isInteger(Number(entry.score))||Number(entry.score)!==update.score)return fail("Invalid absolute score.");
        if(entry.status&&!RELATION_STATUS_VALUES.includes(clean(entry.status).toLowerCase()))return fail("Unknown relationship status.");
      }else{
        if(!ops.has(update.op))return fail("Unsupported lifecycle operation.");
        if(entry.type&&!AGREEMENT_TYPE_VALUES.includes(clean(entry.type).toLowerCase()))return fail("Unknown treaty type.");
        if(rows(entry.parties).length!==update.parties.length||
          update.parties.some(party=>!canonicalDiplomaticPolity(party,current)))return fail("Unresolved or truncated treaty parties.");
        const prior=current.agreements.find(row=>row.id===update.id);
        if(update.op==="start"&&prior&&!["ended","expired"].includes(prior.status))return fail("Starting an existing treaty requires explicit review.");
        if(update.op!=="start"&&(!prior||!lifecycleStatuses[update.op]?.includes(prior.status)))return fail("Invalid treaty lifecycle transition.");
        if(update.op==="break"&&(update.parties.length!==1||!prior.parties.includes(canonicalDiplomaticPolity(update.parties[0],current))))return fail("Treaty breaker must be a party.");
        if(entry.effects){
          const normalized=normalizeAgreementEffects(entry.effects);
          if(!normalized)return fail("Treaty effects would be normalized or lost.");
          const expected={...entry.effects};
          if(Array.isArray(expected.monthly)&&!Object.hasOwn(expected,"perYear")){
            expected.perYear=expected.monthly.map(effect=>({...effect,
              ...(typeof effect?.change==="number"?{change:effect.change*MONTHS_A_YEAR}:{}),
              ...(typeof effect?.amount==="number"?{amount:effect.amount*MONTHS_A_YEAR}:{})}));
            delete expected.monthly;
          }
          if(!same(normalized,expected))return fail("Treaty effects would be normalized or lost.");
          const parties=update.op==="break"||!update.parties.length?prior?.parties:update.parties.map(party=>canonicalDiplomaticPolity(party,current));
          const canonical=canonicalizeAgreementEffects(normalized,name=>canonicalDiplomaticPolity(name,current)||name,{parties});
          if(!canonical||AGREEMENT_EFFECT_LISTS.some(list=>rows(canonical[list]).length!==rows(normalized[list]).length))return fail("Treaty effects target unresolved or nonparticipant parties.");
          if(update.op!=="start"&&prior?.effectsApplied===true)return fail("Already-applied treaty effects cannot be overwritten.");
        }
      }
      const priorIds=new Set(current[ledger].map(row=>row.id));
      const step=apply({world:current,updates:[pinned],...opts});
      if(step.appliedIds.length!==1)return fail("Native director refused the operation.");
      const id=step.appliedIds[0],next=step.world[ledger],record=next.find(row=>row.id===id);
      if(!record||[...priorIds].some(prior=>!next.some(row=>row.id===prior)))return fail("Native capacity would evict a diplomatic record.");
      const prior=current[ledger].find(row=>row.id===id);
      if([...rows(prior?.sourceEventIds),...pinned.eventIds].some(eventId=>!rows(record.sourceEventIds).includes(eventId)))return fail("Historical provenance would be truncated.");
      touched[ledger].add(id);
      receipt.push({ref:"legacy-"+family+"-"+index,kind:family,canonicalId:id,outcome:prior?"merged":"applied",operation:family==="relation"?"score":update.op,operationStatus:record.status,...(family==="relation"?{operationScore:record.score}:{})});
      current=step.world;
    }
  }
  // Replay the actual batch, including the native no-op puppet pass. If
  // sequential auditing or normalization changed its result, do not migrate.
  const native=applyDiplomaticUpdates({world:warBase,...bound,puppetUpdates:[],...opts}).world;
  const original=applyWorldStorylineUpdates({world:native,updates:[],...opts}).world;
  for(const ledger of ["relations","agreements"]){
    if(!same(ordered(current[ledger]),ordered(native[ledger])))return refused("Ordered review does not match the native diplomatic batch.");
  }
  const patch={prehistory:{...history,materializedDiplomacy:history.materializedDiplomacy==="semantic"?"semantic":"legacy",updates:{...updates,relationUpdates:[],agreementUpdates:[]}}};
  for(const ledger of ["relations","agreements"]){
    const target=rows(world[ledger]).slice();
    const final=normalizeWorldState(native)[ledger];
    // Preserve untouched authored rows exactly, and opaque extensions on
    // updated records. Original positions preserve inferred legacy IDs.
    for(const id of touched[ledger]){
      const record=final.find(row=>row.id===id);
      const at=base[ledger].findIndex(row=>row.id===id);
      if(!record)return refused("Native diplomatic record was lost during normalization.");
      if(at<0)target.push(record);
      else target[at]={...target[at],...record};
    }
    patch[ledger]=target;
    if(!same(ordered(normalizeWorldState({...world,...patch})[ledger]),ordered(final)))return refused("Legacy diplomatic migration would change the native ledger.");
  }
  let migrated={...world,...patch};
  // Remaining semantic facts still run in their original phase. Reconcile any
  // semantic diplomacy using its existing strict compiler before persisting.
  const semantic=planSemantic({world:migrated,startDate});
  if(!semantic.ok)return semantic;
  if(semantic.patch){Object.assign(patch,semantic.patch);receipt.push(...semantic.receipt);migrated={...world,...patch};}
  const rerunWar=applyWarUpdates({world:normalizeWorldState(migrated),updates:[],...opts}).world;
  const rerunDiplomacy=applyDiplomaticUpdates({world:rerunWar,relationUpdates:[],agreementUpdates:[],puppetUpdates:[],...opts}).world;
  const rerun=applyWorldStorylineUpdates({world:rerunDiplomacy,updates:[],...opts}).world;
  const finish=(candidate,facts)=>facts.length?compileSemantic(candidate,facts,eventIdsByRef,startDate):{ok:true,projectedWorld:candidate};
  const before=finish(original,all),after=finish(rerun,rows(patch.prehistory.updates.canonicalUpdates));
  if(!before.ok||!after.ok)return refused(before.error||after.error||"Complete legacy bootstrap could not be verified.");
  if(!same(withoutHistory(before.projectedWorld),withoutHistory(after.projectedWorld)))return refused("Legacy reconciliation would change the complete native starting world.");
  return {ok:true,patch,receipt};
}
