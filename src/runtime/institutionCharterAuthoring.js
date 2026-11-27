/*! Scenario authoring validation at the canonical institution boundary.
 *  Native institutions.js owns normalization; this module prevents accidental
 *  clamping, coercion and unsupported choices in the authoring transaction.
 */
import {
  INSTITUTION_VOTING_RULE_TYPES,
  INSTITUTION_ABSTENTION_POLICIES,
  INSTITUTION_MEMBER_STATUSES,
  INSTITUTION_MEMBER_ROLES,
} from "./institutions.js";
import {stableAsciiId} from "./stableId.js";

export const INSTITUTION_AUTHORABLE_LIFECYCLE_MODES = Object.freeze({
  accession: Object.freeze(["approval","direct","not-permitted"]),
  withdrawal: Object.freeze(["approval","unilateral","notice","not-permitted"]),
  expulsion: Object.freeze(["approval","not-permitted"]),
  dissolution: Object.freeze(["approval","not-permitted"]),
});
export const institutionProposalRuleKey = value => stableAsciiId(value,{maxLength:72});
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = (value,min,max) => typeof value === "number" && Number.isFinite(value) && value>=min && value<=max;
const integer = (value,min,max) => finite(value,min,max)&&Number.isInteger(value);
const text = (value,max) => typeof value==="string"&&value.trim().length<=max;
const textList = (value,max) => Array.isArray(value)&&value.length<=max&&value.every(v=>typeof v==="string"&&v.trim());
const authoredTextList = (value,max) => Array.isArray(value)&&value.every(v=>typeof v==="string")&&value.filter(v=>v.trim()).length<=max;
const enumList = (value,values,allowEmpty=false) => Array.isArray(value)&&(allowEmpty||value.length>0)&&value.every(v=>values.includes(v));
const statuses = INSTITUTION_MEMBER_STATUSES.filter(s=>s!=="suspended");
const own=(o,k)=>Object.hasOwn(o||{},k);
const safeKey = k=>!["__proto__","constructor","prototype"].includes(k);
const invalidRule = rule => !object(rule)
  || !INSTITUTION_VOTING_RULE_TYPES.includes(rule.type)
  || !finite(rule.threshold,0,1) || !finite(rule.quorum,0,1)
  || !INSTITUTION_ABSTENTION_POLICIES.includes(rule.abstentionPolicy)
  || !enumList(rule.eligibleStatuses,statuses)
  || !enumList(rule.vetoRoles,INSTITUTION_MEMBER_ROLES,true)
  || !textList(rule.vetoPolities,64)
  || typeof rule.negativeVoteIsVeto!=="boolean"
  || !object(rule.weightsByPolity)
  || Object.entries(rule.weightsByPolity).some(([key,weight])=>!key.trim()||!safeKey(key)||!finite(weight,Number.MIN_VALUE,1_000_000));

export function validateInstitutionCharterDraft(charter,existing){
  // Callers of the old identity/member authoring API need not supply a charter.
  if(charter===undefined)return "";
  if(!object(charter)||invalidRule(charter.votingRule)||!object(charter.proposalRules)||!text(charter.note,1200))return "Invalid institution charter or voting rule.";
  for(const [key,rule] of Object.entries(charter.proposalRules)){
    if(!safeKey(key)||!key||institutionProposalRuleKey(key)!==key||invalidRule(rule))return "Invalid proposal-specific voting rule.";
  }
  const life=charter.lifecycle;
  if(!object(life)||!integer(life.minimumFoundingMembers,1,64)||!authoredTextList(life.purpose,16)||!object(life.identity)
    ||!authoredTextList(life.identity.geographicScope,24)||!authoredTextList(life.identity.primaryThreatModel,24)
    ||!text(life.identity.politicalCharacter,500)||!text(life.note,1200)||invalidRule(life.approvalRule))return "Invalid institution purpose or membership policy.";
  for(const [key,modes] of Object.entries(INSTITUTION_AUTHORABLE_LIFECYCLE_MODES)){
    const rule=life[key];
    // Preserve a previously authored legacy mode, but do not offer unsupported
    // mode creation. Current expulsion/dissolution always require a ballot.
    if(!object(rule)||(!modes.includes(rule.mode)&&!(own(existing?.lifecycle,key)&&existing.lifecycle[key].mode===rule.mode))
      ||!enumList(rule.allowedStatuses,statuses)||!integer(rule.noticeDays,0,3650)||!text(rule.note,800))return "Invalid institution lifecycle rule.";
  }
  return "";
}
