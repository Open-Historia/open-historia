/*! Open Historia - detached, fixed-order F2 comparison. No persistence or Apply. */
import { runFoundationComparisonSample } from "./foundationComparisonSample.js";
import { normalizePoliticalWorldCallMetric } from "../politicalWorldV2/callMetrics.js";

export async function runFoundationComparison({prepared,polityKey,callModel,signal,onProgress}){
  if(!prepared?.modelPin?.id||!prepared.modelPin.provider||!prepared.modelPin.model||typeof callModel!=="function")throw Error("F2 requires a pinned model");
  if(prepared.keys?.length!==1||prepared.keys[0]!==polityKey||prepared.fresh!==true||prepared.evidencePolicy!=="historical-authoring")throw Error("F2 requires one fresh detached historical actor");
  const report={kind:"political-foundation-comparison-v1",sourceId:prepared.sourceId,sourceFingerprint:prepared.sourceFingerprint,scenarioDate:prepared.inputs.scenarioDate,polityKey,modelPin:structuredClone(prepared.modelPin),evidencePolicy:prepared.evidencePolicy,plannedCalls:6,attemptedCalls:0,samples:[],status:"running",startedAt:new Date().toISOString()};
  const publish=()=>onProgress?.(structuredClone(report));
  publish();
  for(const arm of ["a3","f1","a3","f1","a3","f1"]){
    if(signal?.aborted){report.status="cancelled";break;}
    let metrics=null, response=null;
    try{
      const sample=await runFoundationComparisonSample({prepared,polityKey,arm,signal,getCallMetrics:()=>metrics,callModel:async(system,history,opts)=>{
        if(signal?.aborted)throw signal.reason||new DOMException("Cancelled","AbortError");
        const sink={}, started=Date.now();
        report.attemptedCalls++;publish();
        let outcome="error",replyChars;
        try{
          const answer=await callModel(system,history,{...opts,__pinnedModel:prepared.modelPin,__metricsSink:sink});
          response={toolInput:answer?.toolInput??null,rawText:answer?.rawText??null};
          replyChars=String(answer?.rawText||JSON.stringify(answer?.toolInput??null)).length;
          outcome="answered";
          return answer;
        }finally{
          metrics=normalizePoliticalWorldCallMetric({...sink,call:report.attemptedCalls,type:"political-actor",targets:[polityKey],outcome,elapsedMs:Date.now()-started,systemChars:system.length,userChars:JSON.stringify(history).length,replyChars});
        }
      }});
      report.samples.push({...sample,response});
      publish();
    }catch(error){
      report.status=signal?.aborted?"cancelled":"failed";
      report.failure={arm,message:String(error?.message||error),metrics,response};
      break;
    }
  }
  if(report.status==="running")report.status=signal?.aborted?"cancelled":"complete";
  report.finishedAt=new Date().toISOString();
  publish();
  return report;
}

