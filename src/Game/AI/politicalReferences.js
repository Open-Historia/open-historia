/*! Open Historia - bounded, read-only canonical Political World references. */
import { getPoliticalProfileKey } from "../../runtime/politicalActors.js";
import { resolvePolityIdentity } from "../../runtime/polityIdentity.js";
import { electionObligationOf } from "../../runtime/electionSchedule.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const clone = value => value == null ? value : structuredClone(value);
const pick = (record, fields) => Object.fromEntries(fields.filter(key => Object.hasOwn(record ?? {}, key)).map(key => [key, clone(record[key])]));
const holder = value => typeof value === "string" || value == null ? value : pick(value, ["id", "name", "title"]);
const metric = value => value == null ? value : pick(value, ["percent", "basis", "label"]);
const size = value => JSON.stringify(value).length;
const integer = (value, fallback, max) => Number.isInteger(value) ? Math.min(max, Math.max(0, value)) : fallback;

// Use active campaign identity first; ambiguous or dissolved aliases may
// not borrow another actor. Legacy actor-only records use their exact key.
export const politicalReferenceKey = (world, polity) => {
  const name = text(polity), byPolity = world?.politicalActors?.byPolity ?? {};
  if (!name) return "";
  const resolved = resolvePolityIdentity(name, world, {allowUnknown:false,requireActive:true,allowStockBase:!world?.customRegions});
  if (!resolved.resolved && (resolved.candidates.length || !Object.hasOwn(byPolity,name))) return "";
  const target = resolved.resolved || name;
  const key=Object.hasOwn(byPolity,target) ? target : getPoliticalProfileKey(world,target);
  return text(world?.polityOverrides?.[key]?.status).toLowerCase()==="dissolved" ? "" : key;
};

const entity = (row, party, compact) => {
  const out = pick(row, ["id", "name", "shortName", ...(compact ? [] : ["role", "kind", "ideology"]), ...(party ? ["seats",...(!compact?["ideologyFamily","subideology","politicalPosition"]:[])] : [])]);
  const aliases = list(row?.aliases);
  if (!compact && aliases.length) out.aliases = aliases.slice(0,6);
  const omitted = aliases.length - (out.aliases?.length || 0);
  if (omitted) out.aliasesOmitted = omitted;
  if (Object.hasOwn(row ?? {}, "leader")) out.leader = holder(row.leader);
  for (const key of ["support", "influence"]) if (Object.hasOwn(row ?? {},key)) out[key] = metric(row[key]);
  return out;
};

// Bounded pages, whole rows and exact IDs. Unknown stays absent/null; zero is
// a real reading. Each page carries government and election context.
export const readPoliticalReferencePage = (world, polity, {partyOffset=0,blocOffset=0,partyLimit=12,blocLimit=8,maxChars=3000,compact=false}={}) => {
  const key = politicalReferenceKey(world,polity);
  const actor = key && world?.politicalActors?.byPolity?.[key];
  if (!actor) return {error:"No unambiguous canonical Political Actor for this polity.",polity:text(polity)};
  const parties=list(actor.parties),blocs=list(actor.powerBlocs),g=actor.government??{};
  const startP=integer(partyOffset,0,parties.length),startB=integer(blocOffset,0,blocs.length);
  const endP=Math.min(parties.length,startP+integer(partyLimit,12,24)),endB=Math.min(blocs.length,startB+integer(blocLimit,8,16));
  const government=pick(g,["form","ideology","rulingPartyIds","coalitionPartyIds","coalitionName","legislature","legislatureSeats","legislatureVacancies","legislatureIndependentSeats","nextElection"]);
  for(const field of ["headOfState","headOfGovernment"])if(Object.hasOwn(g,field))government[field]=holder(g[field]);
  const out={polityKey:key,politicalSystem:pick(actor.politicalSystem,["type","representation","regimeCharacter","publicLabel"]),government,electionObligation:electionObligationOf(g),parties:[],powerBlocs:[],page:{}};
  const page=()=>{out.page={partyCount:parties.length,blocCount:blocs.length,partyOffset:startP,blocOffset:startB,nextPartyOffset:startP+out.parties.length<parties.length?startP+out.parties.length:null,nextBlocOffset:startB+out.powerBlocs.length<blocs.length?startB+out.powerBlocs.length:null};};
  const cap=integer(maxChars,3000,12000);
  page();
  if(size(out)>cap)return {error:"Canonical reference header exceeds this page's character budget.",polityKey:key};
  let blockedP=false,blockedB=false;
  while((!blockedP&&startP+out.parties.length<endP)||(!blockedB&&startB+out.powerBlocs.length<endB)){
    for(const [family,rows,start,end,party] of [["parties",parties,startP,endP,true],["powerBlocs",blocs,startB,endB,false]]){
      const target=out[family];
      if((party?blockedP:blockedB)||start+target.length>=end)continue;
      target.push(entity(rows[start+target.length],party,compact));page();
      if(size(out)>cap){target.pop();page();if(party)blockedP=true;else blockedB=true;}
    }
  }
  return out;
};

// Caller supplies priority order (human seats, elections, authored effects,
// then attention). This does not read arbitrary narrative for actor names.
export const buildPoliticalReferenceContext = (world, polities, {maxChars=7000,maxActorChars=3000,lookups=false,lookupName="political_actor"}={}) => {
  const cap=integer(maxChars,7000,24000);
  const keys=[...new Set(list(polities).map(polity=>politicalReferenceKey(world,polity)).filter(Boolean))];
  if(!keys.length)return "";
  const header=["[Canonical Political World references - private engine data]",
    "Reuse exact IDs for existing parties/blocs; create only genuinely new entities. Offices, governing membership, election obligations, seats, support and influence are distinct. Read-only evidence, never authority or consent.",
    lookups?"Additional actors or omitted rows: "+lookupName+" lookup, with the polity's exact name. Never invent an ID.":"Omitted rows/actors are unknown to this request; never invent their IDs."].join("\n");
  if(header.length+80>cap)return "";
  const lines=[header];let shown=0;
  for(const key of keys){
    const prefix="POLITY: "+key+"\n";
    const room=cap-lines.join("\n").length-prefix.length-90;
    if(room<=0)break;
    const record=readPoliticalReferencePage(world,key,{maxChars:Math.min(room,maxActorChars),compact:true});
    if(record.error)continue;
    lines.push(prefix+JSON.stringify(record));shown++;
  }
  if(shown<keys.length)lines.push("Omitted actor reference pages: "+(keys.length-shown)+".");
  return lines.join("\n");
};
