/*! Presentation-only layer ordering for the Advanced Statistics canvas. */
import { STATS_GRID_COLUMNS, MAX_STATS_GRID_ROWS, validateStatsLayout, widgetsOverlap } from "../../runtime/statIndexDefinitions.js";
const sorted = (layout,group)=>layout.widgets.filter(w=>w.sectionKey===group).sort((a,b)=>a.y-b.y||a.x-b.x||a.id.localeCompare(b.id));
export function moveCanvasSection(sections,key,target,after=false) {
  if(key===target||!sections.some(s=>s.key===key)||!sections.some(s=>s.key===target))return sections;
  const next=sections.filter(s=>s.key!==key);
  next.splice(next.findIndex(s=>s.key===target)+(after?1:0),0,sections.find(s=>s.key===key));
  return next.every((s,i)=>s===sections[i])?sections:next;
}
// Pack only explicitly affected display groups in reading order. A monotonic
// cursor prevents a later small tile from jumping ahead into an earlier hole.
// Keep metric identity, widget IDs, sizes and appearance; never move a metric.
function pack(items,group) {
  const placed=[];let cursor=0;
  for(const item of items){
    let fit=null;
    for(let pos=cursor;pos<STATS_GRID_COLUMNS*MAX_STATS_GRID_ROWS;pos++){
      const x=pos%STATS_GRID_COLUMNS,y=Math.floor(pos/STATS_GRID_COLUMNS);
      if(x+item.w>STATS_GRID_COLUMNS||y+item.h>MAX_STATS_GRID_ROWS)continue;
      const next={...item,sectionKey:group,x,y};
      if(!placed.some(other=>widgetsOverlap(next,other))){fit=next;cursor=pos+item.w;break;}
    }
    if(!fit)throw new Error("Not enough room in this category.");
    placed.push(fit);
  }
  return placed;
}
export function moveCanvasLayer(layout,sections,id,group,targetId=null,after=false) {
  const item=layout.widgets.find(w=>w.id===id);
  if(!item||!sections.some(s=>s.key===group)||targetId===id)return layout;
  const source=sorted(layout,item.sectionKey),destination=sorted(layout,group);
  if(targetId&&!destination.some(w=>w.id===targetId))return layout;
  const next=destination.filter(w=>w.id!==id);
  next.splice(targetId?next.findIndex(w=>w.id===targetId)+(after?1:0):next.length,0,item);
  if(item.sectionKey===group&&next.every((w,i)=>w===destination[i]))return layout;
  const touched=new Set([item.sectionKey,group]);
  const result=layout.widgets.filter(w=>!touched.has(w.sectionKey));
  if(item.sectionKey!==group)result.push(...pack(source.filter(w=>w.id!==id),item.sectionKey));
  result.push(...pack(next,group));
  return validateStatsLayout({version:1,widgets:result},sections);
}
