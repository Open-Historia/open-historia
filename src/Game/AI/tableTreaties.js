// Native admission of agreements between AI governments in an ordinary chat.
// Keep the existing agreement lifecycle and payment writer; a retry must not
// manufacture a fresh agreement identity or repeat its onSign effects.
import { readTreaty, treatyAgreement } from "./treatyTalk.js";
import { sameAgreementParties, settleAgreementStarts } from "./agreementEngine.js";
import { executeNativeAgreementBoundary } from "../../runtime/nativeAgreementTurn.js";
import { applyCountryStatPatchToWorld } from "../../runtime/gameState.js";
import { hasChatDiplomaticAuthority } from "../../runtime/groupParties.js";

const clean=value=>String(value??"").trim();
const fold=value=>clean(value).toLowerCase();
const list=value=>Array.isArray(value)?value:[];
const turnOf=value=>Math.max(0,Math.trunc(Number(value)||0));
const pollActions=new Set(["create_poll","add_poll_option","poll_vote"]);

export const uniqueAgreementId = (existing, prefix, start = 0) => {
  const taken = new Set(list(existing).map(entry => clean(entry?.id)));
  let index = turnOf(start);
  while (taken.has(prefix+":"+index)) index += 1;
  return prefix+":"+index;
};

const refusedBallotParties=(outcome,resolve)=>{
  const parties=new Set();
  for(const entry of list(outcome?.rejected)){
    const a=entry?.action;
    if(!pollActions.has(fold(a?.type)))continue;
    parties.add(fold(resolve(clean(a?.actorName))));
  }
  for(const poll of list(outcome?.unansweredPolls))
    for(const name of list(poll?.missing))parties.add(fold(resolve(name)));
  return parties;
};

export const tableTreatiesWorld=(world,raw,{
  governments=[],date="",round=0,regions=[],resolve=name=>name,
  resolveGroup=name=>name,outcome=null,rejected=[]
}={})=>{
  const refuse=(entry,reason)=>rejected.push({action:{type:"table_treaty",actorName:list(entry?.parties).map(clean).join(", "),title:clean(entry?.title)},reason});
  let parsed;
  try{parsed=JSON.parse(clean(raw)||"[]");}catch{refuse(null,"Treaty output was not valid JSON");return null;}
  if(!Array.isArray(parsed)){refuse(null,"Treaty output must be an array");return null;}
  if(!parsed.length)return null;
  if(!outcome||!Array.isArray(outcome.rejected)||!Array.isArray(outcome.unansweredPolls)){
    refuse(null,"Treaty admission requires the native conversation receipt");return null;
  }
  const blocked=refusedBallotParties(outcome,resolve);
  const roster=new Set(list(governments).filter(name=>hasChatDiplomaticAuthority(world,name)).map(name=>fold(resolve(name))).filter(Boolean));
  const prior=list(world?.agreements),made=[];
  for(const entry of parsed.slice(0,4)){
    if(!entry||typeof entry!=="object"||Array.isArray(entry)||
      [entry.answer,entry.verdict].some(value=>value!==undefined&&fold(value)!=="accept")){
      refuse(entry,"Treaty must be an explicitly accepted agreement");continue;
    }
    const treaty=readTreaty({...entry,answer:"accept"});
    if(!treaty){refuse(entry,"Treaty type or parties are invalid");continue;}
    const parties=treaty.parties.map(resolve);
    if(!treaty.parties.every(name=>hasChatDiplomaticAuthority(world,name))||new Set(parties.map(fold)).size!==parties.length||!parties.every(name=>roster.has(fold(name)))){
      refuse(entry,"Treaty parties must be distinct AI governments at this table");continue;
    }
    if(blocked.has("")||parties.some(name=>blocked.has(fold(name)))){
      refuse(entry,"Treaty withheld because a participating government has a refused or unanswered ballot");continue;
    }
    const agreement=treatyAgreement({...treaty,parties},{date,round,resolve,resolveGroup});
    if(!agreement){refuse(entry,"Treaty could not be represented natively");continue;}
    // Group chat has no explicit amendment action. Within the same date/round
    // a new title, wording or reversed unordered party list is not proof of
    // a second signing. Include ended rows to prevent replay of their effects.
    const duplicate=[...prior,...made].find(row=>
      clean(row?.id).startsWith("table-treaty:")&&row.type===agreement.type&&
      clean(row.startedDate)===clean(date)&&turnOf(row.createdRound)===turnOf(round)&&
      sameAgreementParties({...row,parties:list(row.parties).map(resolve)},agreement));
    if(duplicate){refuse(entry,"Agreement slot already signed this date and round ("+duplicate.id+"); do not repeat it");continue;}
    agreement.id=uniqueAgreementId([...prior,...made],
      "table-treaty:"+parties.map(fold).join("+")+":"+turnOf(round),prior.length+made.length);
    made.push(agreement);
  }
  if(!made.length)return null;
  return executeNativeAgreementBoundary(world,date,onPayment=>
    settleAgreementStarts({...world,agreements:[...made.reverse(),...prior]},{date,round,regions,onPayment}).world,
    applyCountryStatPatchToWorld);
};
