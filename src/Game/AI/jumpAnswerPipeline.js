/*! Open Historia - pure Timeline answer preparation, shared by live decoding and QA. */
// No provider, game store, or native mutation. Schema and native validation
// remain the callers' authority; only transport representation is reconciled.
import { normalizeGameplayPayload, rehomeCustomTurnReadings, validateGameplayPayload } from "./gameplaySchemas.js";
import { unwrapMimickedToolCall } from "./jsonSalvage.js";
import { settleMarkerOps } from "./answerImpactOps.js";
import { reshelveJumpAnswer } from "./jumpAnswerShelves.js";
import { completeFixedJumpMetadata } from "./timelineDates.js";
import { placesAsWritten } from "./eventPlaces.js";
import { decodeTaskFixedCompositions } from "./customStatsAssessment.js";

export const prepareJumpAnswer = (taskKey, value, {fixedJumpWindow=null,customTurnRows=null,statSheetDefinition=null}={}) => {
  const shaped=normalizeGameplayPayload(taskKey,structuredClone(value));
  // A missing headline or body may use the provider's own digest. Recover
  // presentation before completing the fixed jump's engine-owned metadata.
  const narrative=[];
  for(const [index,event] of (Array.isArray(shaped?.events)?shaped.events:[]).entries()){
    if(!event||typeof event!=="object"||typeof event.digest!=="string"||!event.digest.trim())continue;
    for(const field of ["title","description"]){
      if(!Object.hasOwn(event,field)||(typeof event[field]==="string"&&!event[field].trim())){
        event[field]=event.digest;
        narrative.push({event:index,field:"digest",to:field});
      }
    }
  }
  const completed=taskKey==="jumpForward"&&fixedJumpWindow ? completeFixedJumpMetadata(shaped,fixedJumpWindow):shaped;
  const shelved=reshelveJumpAnswer(completed);
  // Shelving may expose operations that were not yet under impacts when the
  // first normalization pass ran. Apply the same existing shape rules to them.
  const nested=shelved.moved.length?normalizeGameplayPayload(taskKey,shelved.payload):shelved.payload;
  const readings=rehomeCustomTurnReadings(nested,customTurnRows);
  const placed=placesAsWritten(readings.payload);
  if(statSheetDefinition)decodeTaskFixedCompositions(taskKey,placed.payload,statSheetDefinition);
  return {payload:placed.payload,moved:[...shelved.moved,...readings.moved,...narrative],completedMetadata:completed!==shaped,rewrittenPlaces:placed.rewritten};
};

// Use the same decoded representation when selecting a complete answer
// from provider prose and when validating its actual transaction.
export const jumpAnswerContractFit = (value,{taskKey,tool,validate,...options}) => {
  const required=Array.isArray(tool?.schema?.required)?tool.schema.required:[];
  const {payload}=prepareJumpAnswer(taskKey,unwrapMimickedToolCall(value,tool?.name),options);
  if(!payload||typeof payload!=="object"||Array.isArray(payload))return 0;
  settleMarkerOps(payload);
  const held=required.filter(key=>payload[key]!==undefined).length;
  if(!held)return 0;
  try {
    const verdict=validate?validate(payload):validateGameplayPayload(taskKey,payload,{customTurnRows:options.customTurnRows});
    if(verdict.valid===true)return required.length+1;
  }catch{/* Same candidate scoring as the task runner. */}
  return held;
};

export const timelineTransactionHoldError = detail => Object.assign(
  new Error("Timeline transaction could not be reconciled; nothing was written: "+String(detail||"Malformed canonical answer.")),
  {preventDeterministicFallback:true,canonicalIntegrity:"timeline-transaction"}
);
