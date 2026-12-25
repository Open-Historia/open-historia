/*! Scoped saves for the native scenario fronts and starting units lists. */
import {useEffect,useMemo,useState} from "react";
import {formDiffers} from "../../runtime/editorForm.js";
import {loadScenarioDetails,saveScenario} from "../../runtime/library.js";
import {usePoliticsDomain} from "./DesignerPoliticsPrimitives.jsx";
import {useDesignerDraftNavigation} from "./useDesignerDraftNavigation.jsx";
import {militaryList} from "./designerStartingMilitary.js";

// `sourceOf` (world => what is edited) where it is not the world's list under `field`: the order of battle, read of the
// scenario's starting forces with any old list of starting units moved into them (designerStartingMilitary.js).
export function useDesignerStartingMilitary({details,field,sourceOf=null,read,plan,onDetailsChange,parentBusy,onDomainState,navigationRef}){
 const world=details?.data?.world;
 const sourceFrom=w=>sourceOf?sourceOf(w):militaryList(w,field);
 const source=useMemo(()=>sourceFrom(world),[world]);// eslint-disable-line react-hooks/exhaustive-deps
 const [baseline,setBaseline]=useState(source);
 const [draft,setDraft]=useState(()=>read(source));
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const dirty=formDiffers(draft,read(baseline)),blocked=Boolean(busy||parentBusy);
 usePoliticsDomain(onDomainState,busy,dirty);
 const reset=rows=>{setBaseline(rows);setDraft(read(rows));setMessage("");};
 useEffect(()=>{
  if(!dirty&&!busy&&formDiffers(source,baseline)){setBaseline(source);setDraft(read(source));setMessage("");}
 },[source,baseline,dirty,busy,read]);
 const discard=()=>reset(source);
 const change=next=>{if(!blocked){setDraft(next);setMessage("");}};
 const preview=plan(world??{},baseline,draft);
 const save=async()=>{
  if(blocked||!dirty)return false;
  if(preview.error){setMessage(preview.error);return false;}
  const id=details?.scenario?.id;
  if(!id)return false;
  setBusy(true);setMessage("");
  try{
   const fresh=await loadScenarioDetails(id);
   const patch=plan(fresh.data.world,baseline,draft);
   if(patch.error)throw Error(patch.error);
   const next=await saveScenario(id,{worldPatch:patch.worldPatch});
   onDetailsChange(next);reset(sourceFrom(next.data.world));return true;
  }catch(error){setMessage(String(error?.message??error));return false;}
  finally{setBusy(false);}
 };
 const navigation=useDesignerDraftNavigation({designer:true,dirty,blocked,navigationRef,save,discard});
 return {draft,change,dirty,blocked,busy,message,error:preview.error??"",setMessage,save,discard,navigation};
}
