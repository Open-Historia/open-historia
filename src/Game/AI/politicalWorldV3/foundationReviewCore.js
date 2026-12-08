/*! Open Historia - detached pre-enrichment historical foundation review. */
import { assessPoliticalGenerationNeeds, validatePoliticalGenerationProposal } from "../../../runtime/politicalWorldGeneration.js";
import { isCanonicalGameDate } from "../../../runtime/gameDates.js";
import { generatePoliticalGoverningAlignmentRepairCore } from "../politicalGoverningAlignmentRepairCore.js";
import { reverifyPoliticalWorldProposalsCore } from "../politicalWorldGeneratorCore.js";
import { foundationOwnershipIssue, foundationCompletenessIssues, foundationRawActor } from "./foundationReviewPolicy.js";

const clone=structuredClone;
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const same=(a,b)=>Object.is(a,b)||(a!==null&&b!==null&&typeof a==="object"&&typeof b==="object"
  &&Array.isArray(a)===Array.isArray(b)&&Object.keys(a).length===Object.keys(b).length
  &&Object.keys(a).every(k=>Object.hasOwn(b,k)&&same(a[k],b[k])));
const strictNeeds={behaviorallyCompleteStandard:true,requireRepresentationCoverage:true,reviewLegislativeCoverage:true};

// The source is the original scenario actor, not the acquired actor.
// No caller may interpret this model review as independent historical evidence.
export async function reviewPoliticalFoundationCore({
  proposal,sourceActor=null,polityKey,scenarioDate,historyAuthority,scenarioContext="",contextByPolity={},
  callModel,maxCalls,generatedAt,signal,onCall,onBatch,
}={}){
  check(typeof callModel==="function","Explicit foundation review provider required");
  check(Number.isSafeInteger(maxCalls)&&maxCalls>=1&&maxCalls<=5,"Explicit foundation review budget 1..5 required");
  check(isCanonicalGameDate(scenarioDate)&&historyAuthority?.scenarioStartDate===scenarioDate
    &&typeof historyAuthority.referenceAllowed==="boolean"
    &&(!historyAuthority.referenceAllowed||(isCanonicalGameDate(historyAuthority.cutoffDate)&&typeof historyAuthority.cutoffInclusive==="boolean")),
    "Foundation review requires matching explicit historical authority");
  check(proposal&&Array.isArray(proposal.referenceDates)&&proposal.referenceDates.length<=32&&proposal.referenceDates.every(isCanonicalGameDate),"Canonical reference dates required");
  const abort=()=>{if(signal?.aborted)throw signal.reason||new DOMException("Foundation review cancelled","AbortError");};
  abort();
  const original=clone(proposal),source=clone(sourceActor),authority=clone(historyAuthority);
  const allowEntityExpansion=source===null;
  const validate=p=>validatePoliticalGenerationProposal(p,{polityKey,scenarioDate,depth:"minimal",existingActor:source,allowEntityExpansion,historyAuthority:authority});
  const validateComplete=p=>{
    const v=validate(p);
    check(v.ok,"Invalid foundation proposal: "+v.errors.join("; "));
    const issue=foundationOwnershipIssue(p.actorPatch,v.appliedPaths,{source});
    check(!issue,issue);
    const needs=foundationCompletenessIssues(v.actor,foundationRawActor(source,p.actorPatch,allowEntityExpansion));
    check(!needs.length,"Incomplete foundation: "+needs.join(", "));
    return v;
  };
  const requireAligned=async actor=>{
    abort();
    const a=await generatePoliticalGoverningAlignmentRepairCore({
      scenarioDate,historyAuthority:authority,polities:[polityKey],politicalActors:{byPolity:{[polityKey]:actor}},
      relevanceByPolity:{[polityKey]:{depth:"minimal"}},generatedAt,signal,maxAttempts:1,
      callModel:async()=>{throw Error("Foundation requires governing alignment");},
    });
    check(a.governingAlignmentRepair.requested===0,"Foundation requires governing alignment");
    abort();
    return {proposals:a.proposals,failures:a.failures,warnings:a.warnings,review:a.governingAlignmentRepair};
  };
  const initial=validateComplete(original);
  const initialAlignment=await requireAligned(initial.actor);
  let calls=0,review;
  const outcome=(status,errors,reviewedProposal=null,validation=null,alignment=null)=>({
    status,foundationComplete:true,enrichmentEligible:reviewedProposal!==null,canonicalApplyReady:false,
    independentHistoricalEvidence:false,calls,errors,review,reviewedProposal,validation,alignment,
  });
  // Fictional/no-authority scenarios use native completeness and alignment,
  // not a real-world verifier. Authored complete actors require no review.
  if(!authority.referenceAllowed)return outcome("external-reference-not-authorized",[],original,initial,initialAlignment);
  if(!Object.keys(original.actorPatch).length)return outcome("no-generated-foundations",[],original,initial,initialAlignment);
  const item={polityKey,depth:"minimal",needs:assessPoliticalGenerationNeeds(source||{},"minimal",strictNeeds),foundationReview:true};
  const entry={item,proposal:original,validation:initial};
  try{
    review=await reverifyPoliticalWorldProposalsCore({
      result:{schemaVersion:1,scenarioDate,proposals:[entry],failures:[],warnings:[]},scenarioDate,historyAuthority:authority,
      politicalActors:{byPolity:source?{[polityKey]:source}:{}},scenarioContext,contextByPolity,
      allowEntityExpansionByPolity:{[polityKey]:allowEntityExpansion},protectedGeneratedReview:true,generatedAt,signal,onBatch,
      callModel:async(system,history,options)=>{
        abort();
        if(calls>=maxCalls)throw Error("Foundation review call budget exhausted");
        calls++;
        await onCall?.({index:calls,status:"reserved",system,history,options});
        abort();
        return callModel(system,history,options);
      },
    });
  }catch(error){
    if(signal?.aborted||error?.name==="AbortError")throw error;
    return outcome("review-failed",[error.message]);
  }
  abort();
  const h=review.historicalVerification,c=h?.consensus;
  if(h?.diagnostics?.some(batch=>batch.polities?.some(row=>row.protectedOwnershipConflict)))return outcome("review-contract-conflict",["A correction crossed the foundation ownership or wire contract."]);
  const reviewed=review.proposals?.[0];
  const rows=h?.diagnostics?.filter(batch=>batch.pass==="temporal-sentinel").flatMap(batch=>batch.polities??[])??[];
  // A later adjudication has not necessarily been attested by Pass B.
  // Never promote it on the basis of an older candidate's sentinel clearance.
  if(h?.enabled!==true||h.requested!==1||h.failed!==0||review.failures?.length||review.proposals?.length!==1
    ||(c?.agreedConfirmed??0)+(c?.agreedCorrected??0)!==1||c?.disputedPolities?.length||c?.adjudicatedPolities?.length
    ||rows.length!==1||rows[0].errors?.length||rows[0].missingFactIds?.length||rows[0].challengedFactIds?.length||!rows[0].checkedFactIds?.length
    ||!["confirmed","corrected"].includes(reviewed?.historicalVerification?.verdict))return outcome("review-incomplete",["Foundation review requires agreement and explicit sentinel attestation of the final candidate."]);
  try{
    const final=validateComplete(reviewed.proposal);
    check(same(final.actor,reviewed.validation.actor),"Reviewed foundation differs from native validation");
    const alignment=await requireAligned(final.actor);
    return outcome("model-reviewed",[],reviewed.proposal,final,alignment);
  }catch(error){
    if(signal?.aborted||error?.name==="AbortError")throw error;
    return outcome("review-conflict",[error.message]);
  }
}
