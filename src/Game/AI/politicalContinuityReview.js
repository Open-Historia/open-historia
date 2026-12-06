/*! Open Historia - bounded semantic review of explicitly scoped political events. */
import { getPoliticalProfile, getPoliticalProfileKey, resolvePoliticalParty, resolvePoliticalPowerBloc } from "../../runtime/politicalActors.js";
import { normalizeElectionSchedule } from "../../runtime/electionSchedule.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const key = value => text(value).toLocaleLowerCase();
const own = (value, field) => Boolean(value && Object.hasOwn(value, field));
const record = value => value && typeof value === "object" && !Array.isArray(value);
const argsOf = packed => {
  try { const args = JSON.parse(packed.argsJson); return record(args) ? args : {}; }
  catch { return {}; }
};
export const sourceNamesEntity = (event,entities,id) => {
  const sources=[event?.title,event?.description].map(v=>text(v).normalize("NFC").toLowerCase());
  const named=list(entities).filter(entity=>
    [entity.name,entity.shortName,...list(entity.aliases)].some(value=>{
      const name=text(value).normalize("NFC").toLowerCase();
      if(!name||!/\p{L}/u.test(name))return false;
      const escaped=name.replace(/[.*+?^\x24{}()|[\]\\]/g,"\\\x24&");
      const pattern=new RegExp("(^|[^\\p{L}\\p{N}\\p{M}_])"+escaped+"(?=\x24|[^\\p{L}\\p{N}\\p{M}_])","u");
      return sources.some(source=>pattern.test(source));
    }));
  return named.length===1&&named[0].id===id;
};
export const PUBLIC_POLICY_FIELDS = Object.freeze(["goals", "publicPriorities", "publicForeignPolicy"]);
// Validate narrowly scoped, explicitly declared schedule and policy claims.
export const allowsPoliticalContinuityOperation = (target, operation, existing, world) => {
  const row = list(target?.reviewRows).find(row=>key(row.polityKey)===key(operation.polityKey));
  const patch = operation.patch;
  if (!row || !record(patch) || !Object.keys(patch).length) return false;
  const actorKey = getPoliticalProfileKey(world,operation.polityKey);
  if (!actorKey) return false;
  const prior = list(existing).filter(op=>getPoliticalProfileKey(world,op.polityKey)===actorKey);
  if (operation.op === "set-government") {
    const schedule = normalizeElectionSchedule(patch.nextElection);
    return row.allowSchedule && Object.keys(patch).length === 1 && own(patch,"nextElection") &&
      record(schedule) && operation.electionResolution?.outcome !== "held" &&
      !prior.some(op=>op.op==="set-government" && own(argsOf(op).patch,"nextElection"));
  }
  if (!row.allowPolicy || !["update-party","update-power-bloc"].includes(operation.op)) return false;
  if (!Object.entries(patch).every(([field,value])=>PUBLIC_POLICY_FIELDS.includes(field) && Array.isArray(value) && value.every(item=>text(item)))) return false;
  const actor = getPoliticalProfile(world,operation.polityKey), party = operation.op==="update-party";
  const resolve = party ? resolvePoliticalParty : resolvePoliticalPowerBloc;
  const id = party ? operation.partyId : operation.blocId;
  if (!id || resolve(actor,id)?.id !== id) return false;
  return !prior.some(op=>{
    if (op.op!==operation.op) return false;
    const args=argsOf(op), token=party ? args.partyId||args.party : args.blocId||args.powerBlocId||args.bloc||args.powerBloc;
    return resolve(actor,token)?.id===id && Object.keys(patch).some(field=>own(args.patch,field));
  });
};
