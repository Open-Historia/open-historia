/*! Editor-only transactions and keyboard policy. No campaign or persistence writer. */
import { editorShortcutKey,editorShortcutBlocked,isEditorTextInput } from "../../runtime/editorShortcutKey.js";
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const initialDesignerHistory=()=>({past:[],future:[]});
export function recordDesignerEdit(history,entry,coalesce=false){
 if(equal(entry.before,entry.after))return history;
 const last=history.past.at(-1);
 const past=coalesce&&last?.kind===entry.kind&&last?.key===entry.key&&equal(last.after,entry.before)
  ?[...history.past.slice(0,-1),{...last,after:entry.after}]:[...history.past,entry].slice(-100);
 return {past,future:[]};
}
export function replayDesignerEdit(history,undo,current){
 const stack=undo?history.past:history.future,entry=stack.at(-1);
 if(!entry||!equal(current(entry),undo?entry.after:entry.before))return null;
 return {entry,value:undo?entry.before:entry.after,history:undo?{past:history.past.slice(0,-1),future:[...history.future,entry]}:{past:[...history.past,entry],future:history.future.slice(0,-1)}};
}
export const isDesignerTextInput=isEditorTextInput;
export function designerShortcut(event,redoMode="both"){
 if(editorShortcutBlocked(event)||event.altKey)return null;
 const k=editorShortcutKey(event), modified=event.ctrlKey||event.metaKey;
 if(modified&&k==="s"&&!event.shiftKey)return "save";
 if(isDesignerTextInput(event.target))return null;
 if(!modified){
   if(k==="?" )return "help";
   if(k==="escape")return "escape";
   if(!event.shiftKey&&k==="delete")return "delete";
   if(!event.shiftKey&&k==="f")return "fit";
   if(!event.shiftKey&&k==="l")return "lock";
   if(k==="+"||k==="=")return "zoomIn";
   if(k==="-"||k==="_")return "zoomOut";
   return null;
 }
 if(k==="z"&&!event.shiftKey)return "undo";
 if(k==="z"&&event.shiftKey&&redoMode!=="y"||k==="y"&&!event.shiftKey&&redoMode!=="shiftZ")return "redo";
 if(!event.shiftKey&&k==="c")return "copy";
 if(!event.shiftKey&&k==="v")return "paste";
 if(!event.shiftKey&&k==="x")return "cut";
 if(!event.shiftKey&&k==="d")return "duplicate";
 if(!event.shiftKey&&k==="l")return "lock";
 return null;
}
export function readDesignerRedoPreference(){
 try {const value=localStorage.getItem("oh-advanced-designer-redo");return ["both","y","shiftZ"].includes(value)?value:"both";}catch{return "both";}
}
export function writeDesignerRedoPreference(value){
 if(!["both","y","shiftZ"].includes(value))return;
 try{localStorage.setItem("oh-advanced-designer-redo",value);}catch{/* optional personal preference */}
}
