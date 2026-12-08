/*! Presentation-only layer ordering for the Advanced Statistics canvas. */
import { validateStatsLayout, packStatsWidgets, statsSectionLimit, assertWidgetLocks } from "../../runtime/statIndexDefinitions.js";
const sorted = (layout,group)=>layout.widgets.filter(w=>w.sectionKey===group).sort((a,b)=>a.y-b.y||a.x-b.x||a.id.localeCompare(b.id));
export function moveCanvasSection(sections,key,target,after=false) {
  if(key===target||!sections.some(s=>s.key===key)||!sections.some(s=>s.key===target))return sections;
  const next=sections.filter(s=>s.key!==key);
  next.splice(next.findIndex(s=>s.key===target)+(after?1:0),0,sections.find(s=>s.key===key));
  return next.every((s,i)=>s===sections[i])?sections:next;
}
export function moveCanvasLayer(layout,sections,id,group,targetId=null,after=false) {
  const item=layout.widgets.find(w=>w.id===id);
  if(!item||!sections.some(s=>s.key===group)||targetId===id)return layout;
  const source=sorted(layout,item.sectionKey),destination=sorted(layout,group);
  if(targetId&&!destination.some(w=>w.id===targetId))return layout;
  const next=destination.filter(w=>w.id!==id);
  next.splice(targetId?next.findIndex(w=>w.id===targetId)+(after?1:0):next.length,0,item);
  if(item.sectionKey===group&&next.every((w,i)=>w===destination[i]))return layout;
  assertWidgetLocks(item,{...item,sectionKey:group});
  if(item.constraints?.lockPosition)throw new Error("Stats layout: widget position is locked");
  const touched=new Set([item.sectionKey,group]);
  const result=layout.widgets.filter(w=>!touched.has(w.sectionKey));
  if(item.sectionKey!==group)result.push(...packStatsWidgets(source.filter(w=>w.id!==id),item.sectionKey,statsSectionLimit(layout,item.sectionKey)));
  result.push(...packStatsWidgets(next,group,statsSectionLimit(layout,group)));
  return validateStatsLayout({...layout,widgets:result},sections);
}
