/*! Detached source adapter. The ordinary Political World workbench owns
 * presentation, draft controls and navigation for both sources. */
import React,{useMemo,useRef} from "react";
import PoliticalWorldAuthoringPanel from "./PoliticalWorldAuthoringPanel.jsx";
import {openAuthorReviewSource,evaluateAuthorReview} from "../AI/politicalWorldV3/authorReviewDraft.js";
import {detachedPoliticalEditorState,detachedPoliticalEditorChanges} from "./detachedPoliticalEditor.js";
import {saveDetachedAuthorReview} from "../AI/politicalWorldV2/actorReview.js";
import {uiString} from "../../runtime/translator.js";

export default function DesignerPoliticalDraftReview({review,details,disabled,active,navigationRef,onSaved,onState,onExport,onClose}){
 const started=useRef(new Map());
 const data=useMemo(()=>{
   const sources={},errors=[];
   for(const row of review.report.actors){
     try{
       const source=openAuthorReviewSource(review,row.polityKey);
       if(!source)continue;
       const saved=review.checkpoint.authorReviewsByPolity?.[row.polityKey];
       const stale=Boolean(saved&&saved.sourceFingerprint!==source.sourceFingerprint);
       const prior=stale?[]:saved?.changes??[];
       const current=evaluateAuthorReview(source,prior,{preview:true});
       sources[row.polityKey]={source,saved,stale,prior,current,ready:row.ready};
     }catch(e){errors.push(row.polityKey+": "+e.message);}
   }
   return {sources,errors};
 },[review]);
 const adapter=useMemo(()=>{
   const {sources}=data;
   const editor=key=>{
     const row=sources[key];
     if(!row)return null;
     const draft=detachedPoliticalEditorState(row.source,row.current.raw);
     draft._reviewPending=row.current.pendingReferences??row.source.draft.pendingRefs;
     return draft;
   };
   const assess=(key,draft)=>{
     const row=sources[key];
     if(!row)return {valid:false,errors:["No detached generated proposal."]};
     try{
       const changes=detachedPoliticalEditorChanges(row.source,row.prior,draft);
       const result=evaluateAuthorReview(row.source,changes,{preview:true});
       return {...result,changes,stale:row.stale};
     }catch(e){return {valid:false,errors:[e.message],nativeComplete:false,stale:row.stale};}
   };
   const elapsed=key=>Math.max(0,Date.now()-(started.current.get(key)??Date.now()))+(sources[key].saved?.elapsedReviewMs||0);
   return {
     keys:Object.keys(sources),actors:Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,v.current.raw])),
     editor,assess,status:key=>sources[key],
     start:key=>{if(key&&!started.current.has(key))started.current.set(key,Date.now());},
     save:async(key,draft,accepted=false,discard=false)=>{
       const row=sources[key],result=discard?null:assess(key,draft);
       if(!discard&&(!result.valid||result.stale||accepted&&!result.nativeComplete))throw Error(result.errors?.join("; ")||"Resolve native completeness and governing alignment before accepting the review.");
       const next=await saveDetachedAuthorReview({review,polityKey:key,sourceFingerprint:row.source.sourceFingerprint,changes:result?.changes??[],elapsedReviewMs:elapsed(key),accepted,discard});
       onSaved(next);started.current.set(key,Date.now());return true;
     },
     export:(key,draft)=>{
       const row=sources[key],result=assess(key,draft);
       onExport("political-author-review.json",{kind:"political-author-review-export-v1",reviewId:row.source.reviewId,sourceFingerprint:row.source.sourceFingerprint,scenarioDate:row.source.input.date,polityKey:key,elapsedReviewMs:elapsed(key),savedReview:row.saved??null,review:result,canonicalApplyReady:false});
     },
     onClose
   };
 },[data,review,onSaved,onExport,onClose]);
 if(!Object.keys(data.sources).length)return <section className="oh-ad-card"><p>{data.errors.join("; ")||uiString("No detached generated proposal.")}</p><button type="button" onClick={onClose}>{uiString("Back to generation")}</button></section>;
 return <PoliticalWorldAuthoringPanel key={review.prepared.reviewId} details={details} designer parentBusy={disabled} onDomainState={onState} navigationRef={active?navigationRef:undefined} initialPolity={Object.keys(data.sources).find(k=>!data.sources[k].ready)||Object.keys(data.sources)[0]} detachedReview={adapter}/>;
}
