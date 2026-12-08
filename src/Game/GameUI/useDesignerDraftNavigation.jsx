/*! Shared draft-leave confirmation. Domain owners retain validation, persistence and discard. */
import React,{useEffect,useLayoutEffect,useRef,useState} from "react";
import {useBackToClose} from "../../runtime/backToClose.js";

export function useDesignerDraftNavigation({designer,dirty,blocked,navigationRef,save,discard}){
  const [pendingNavigation,setPendingNavigation]=useState(null);
  const cancelNavigation=()=>{if(!blocked)setPendingNavigation(null);};
  useBackToClose(Boolean(designer&&pendingNavigation),()=>{if(blocked)return false;cancelNavigation();});
  useEffect(()=>{
    if(!designer||!dirty)return;
    const preventLoss=e=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",preventLoss);
    return()=>window.removeEventListener("beforeunload",preventLoss);
  },[designer,dirty]);
  const requestNavigation=action=>{
    if(blocked||pendingNavigation)return;
    if(dirty)setPendingNavigation(()=>action);
    else action();
  };
  useLayoutEffect(()=>{
    if(!designer||!navigationRef)return;
    navigationRef.current={request:requestNavigation,save:()=>save()};
    return()=>{navigationRef.current=null;};
  });
  const finishNavigation=async shouldSave=>{
    if(blocked||!pendingNavigation)return;
    if(shouldSave){if(!await save())return;}
    else discard();
    const action=pendingNavigation;
    setPendingNavigation(null);
    // Outer navigation waits for the domain's published clean state.
    action();
  };
  return {pendingNavigation,requestNavigation,finishNavigation,cancelNavigation};
}

export function DesignerDraftNavigationDialog({navigation,blocked,name,message,messageOk,description}){
  const dialogRef=useRef(null);
  const pending=Boolean(navigation.pendingNavigation);
  useEffect(()=>{
    const dialog=dialogRef.current;
    if(!pending||!dialog)return;
    dialog.showModal();
    return()=>{if(dialog.open)dialog.close();};
  },[pending]);
  if(!pending)return null;
  return <dialog ref={dialogRef} className="oh-pwp-navigation-dialog" aria-label="Unsaved changes" onCancel={e=>{e.preventDefault();navigation.cancelNavigation();}} onKeyDown={e=>e.stopPropagation()}>
    <h2>Unsaved changes</h2><strong data-no-translate>{name}</strong>
    {description&&<p>{description}</p>}
    {message&&!messageOk&&<p role="alert">{message}</p>}
    <div className="oh-pwp-save-actions"><button type="button" className="oh-pwp-save-primary" disabled={blocked} onClick={()=>navigation.finishNavigation(true)}>Save and continue</button><button type="button" className="oh-pwp-delete-profile" disabled={blocked} onClick={()=>navigation.finishNavigation(false)}>Discard and continue</button><button type="button" disabled={blocked} autoFocus onClick={navigation.cancelNavigation}>Keep editing</button></div>
  </dialog>;
}
