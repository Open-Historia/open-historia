/*! Open Historia - presentation-only national Statistics geometry. */
export const STATS_GRID_COLUMNS = 12;
export const MAX_STATS_WIDGETS = 120;
export const MAX_STATS_GRID_ROWS = 120;
const idPattern = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const fail = message => { throw new Error("Stats layout: " + message); };
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
export const widgetsOverlap = (a,b) => a.sectionKey === b.sectionKey && a.x < b.x+b.w && b.x < a.x+a.w && a.y < b.y+b.h && b.y < a.y+a.h;

export const STATS_HISTORY_APPEARANCES=Object.freeze(["delta","sparkline","bars","line"]);
export const STATS_SYSTEM_WIDGET="assessmentHistory";
export const STATS_FINANCE_WIDGET="finances";
export const STATS_SYSTEM_WIDGETS=Object.freeze({
  [STATS_SYSTEM_WIDGET]:Object.freeze({appearance:"history",minW:6,minH:1,w:12,h:2}),
  [STATS_FINANCE_WIDGET]:Object.freeze({appearance:"finances",minW:6,minH:3,w:12,h:3}),
});
export const statsSystemWidgetSpec=system=>typeof system==="string"&&Object.hasOwn(STATS_SYSTEM_WIDGETS,system)?STATS_SYSTEM_WIDGETS[system]:null;
export function statsWidgetAppearances(metric) {
  if(metric?.kind==="composition")return ["donut","pie","stacked","table"];
  if(!metric||metric.nativeMetric==="treasuryCash")return ["number"];
  const bounded=metric.kind==="index"||(Number.isFinite(metric.minimum)&&Number.isFinite(metric.maximum)&&metric.minimum<metric.maximum);
  return ["number",...(["intelligenceService","militaryPower","militaryReadiness"].includes(metric.nativeMetric)?[]:STATS_HISTORY_APPEARANCES),...(bounded?["meter","gauge"]:[])];
}
const optionRules={
  color:v=>typeof v==="string"&&/^#[0-9a-f]{6}$/i.test(v),
  opacity:v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1,
  range:v=>["all","1y","5y","10y"].includes(v),
  align:v=>["left","center","right"].includes(v),
  textSize:v=>["small","normal","large"].includes(v),
  showValue:v=>typeof v==="boolean",
  showChange:v=>typeof v==="boolean",
  changeMode:v=>["absolute","relative"].includes(v),
  showAxes:v=>typeof v==="boolean",
  compact:v=>typeof v==="boolean",
};
export function validateStatsWidgetOptions(options) {
  if(options===undefined)return undefined;
  if(!options||typeof options!=="object"||Array.isArray(options))fail("invalid widget options");
  for(const [key,value] of Object.entries(options))if(!Object.hasOwn(optionRules,key)||!optionRules[key](value))fail("invalid widget option");
  return {...options};
}

const readingOrder=(a,b)=>a.y-b.y||a.x-b.x||a.id.localeCompare(b.id);
const position=w=>({sectionKey:w.sectionKey,x:w.x,y:w.y});
export const statsSectionLimit=(layout,key)=>layout.sectionRules?.find(r=>r.sectionKey===key)?.maxPerRow??4;
function validateConstraints(value){
  if(value===undefined)return undefined;
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.entries(value).some(([k,v])=>!["lockPosition","lockSize","newRow"].includes(k)||typeof v!=="boolean"))fail("invalid widget constraints");
  const result=Object.fromEntries(Object.entries(value).filter(([,v])=>v));
  return Object.keys(result).length?result:undefined;
}
function sectionRules(value,groups){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>groups.size)fail("invalid section layout rules");
  const seen=new Set();
  return value.map(rule=>{
    if(!rule||typeof rule!=="object"||Array.isArray(rule)||Object.keys(rule).some(k=>!["sectionKey","maxPerRow"].includes(k))||!groups.has(rule.sectionKey)||seen.has(rule.sectionKey)||!integer(rule.maxPerRow,1,4))fail("invalid section layout rule");
    seen.add(rule.sectionKey);return {sectionKey:rule.sectionKey,maxPerRow:rule.maxPerRow};
  });
}
const spansRow=(w,y)=>w.y<=y&&y<w.y+w.h;
function rowBreakConflict(a,b){
  return a.sectionKey===b.sectionKey&&((a.constraints?.newRow&&b.y<a.y&&spansRow(b,a.y))||(b.constraints?.newRow&&a.y<b.y&&spansRow(a,b.y)));
}
export function statsWidgetFits(candidate,others,maxPerRow=4,columns=STATS_GRID_COLUMNS,rows=MAX_STATS_GRID_ROWS){
  if(!integer(candidate.w,1,columns)||!integer(candidate.h,1,4)||!integer(candidate.x,0,columns-candidate.w)||!integer(candidate.y,0,rows-candidate.h))return false;
  if(candidate.constraints?.newRow&&candidate.x!==0)return false;
  const group=others.filter(w=>w.sectionKey===candidate.sectionKey);
  if(group.some(w=>widgetsOverlap(candidate,w)||rowBreakConflict(candidate,w)))return false;
  for(let y=candidate.y;y<candidate.y+candidate.h;y++)if(group.filter(w=>spansRow(w,y)).length>=maxPerRow)return false;
  return true;
}
export function validateStatsLayout(layout, sections) {
  if (!layout || typeof layout !== "object" || Array.isArray(layout) || layout.version !== 1 || !Array.isArray(layout.widgets) || layout.widgets.length > MAX_STATS_WIDGETS || Object.keys(layout).some(k=>!["version","widgets","sectionRules"].includes(k))) fail("invalid widget layout");
  const groups = new Set(sections.map(s=>s.key)), metrics = new Map(sections.flatMap(s=>s.stats).map(r=>[r.key,r]));
  const rules=sectionRules(layout.sectionRules,groups);
  const used = new Set(), widgets = [], systemSeen=new Set();
  for(const item of layout.widgets) {
    if(!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).some(k=>!["id","metricKey","system","sectionKey","x","y","w","h","appearance","options","constraints"].includes(k))) fail("invalid widget fields");
    const {id,metricKey,system,sectionKey,x,y,w,h,appearance,options}=item;
    if(typeof id!=="string" || !idPattern.test(id) || used.has(id.toLowerCase())) fail("widget IDs must be unique");
    if(!groups.has(sectionKey))fail("unknown metric or section");
    if(!integer(w,3,STATS_GRID_COLUMNS)||!integer(h,1,4)||!integer(x,0,STATS_GRID_COLUMNS-w)||!integer(y,0,MAX_STATS_GRID_ROWS-h)) fail("widget outside the grid");
    let widget;
    if(Object.hasOwn(item,"system")){
      const spec=statsSystemWidgetSpec(system);
      if(!spec||systemSeen.has(system)||Object.hasOwn(item,"metricKey")||Object.hasOwn(item,"options")||appearance!==spec.appearance||w<spec.minW||h<spec.minH)fail("invalid or duplicate system widget");
      systemSeen.add(system);widget={id,system,sectionKey,x,y,w,h,appearance};
    }else{
      if(!metrics.has(metricKey))fail("unknown metric or section");
      if(!statsWidgetAppearances(metrics.get(metricKey)).includes(appearance))fail("unsupported widget appearance");
      widget={id,metricKey,sectionKey,x,y,w,h,appearance,...(options===undefined?{}:{options:validateStatsWidgetOptions(options)})};
    }
    const constraints=validateConstraints(item.constraints);
    if(constraints)widget.constraints=constraints;
    if(widgets.some(other=>widgetsOverlap(widget,other))) fail("overlapping widgets");
    if(!statsWidgetFits(widget,widgets,statsSectionLimit({sectionRules:rules},sectionKey)))fail("section row limit or new row constraint");
    used.add(id.toLowerCase());widgets.push(widget);
  }
  return {version:1,widgets,...(rules.length?{sectionRules:rules}:{})};
}
export function firstStatsWidgetSlot(widgets, sectionKey, w=4, h=1, maxPerRow=4, constraints) {
  for(let y=0;y<=MAX_STATS_GRID_ROWS-h;y++) for(let x=0;x<=STATS_GRID_COLUMNS-w;x++) {
    if(statsWidgetFits({sectionKey,x,y,w,h,constraints},widgets,maxPerRow))return {x,y,w,h};
  }
  fail("no space in section");
}
export function defaultStatsLayout(sections) {
  const widgets=[];
  let n=0;
  for(const section of sections) for(const metric of section.stats) {
    // Visual preset only: prominent output and cash readings never infer ownership.
    const output=section.stats.length>2 && (metric.nativeMetric==="gdp" || metric.key==="gdp") && metric.kind==="currency";
    const cash=metric.nativeMetric==="treasuryCash";
    const composition=metric.kind==="composition";
      const w=section.stats.length===1?12:output?8:section.stats.length===2||cash||composition?6:4;
    widgets.push({id:"widget"+(++n),metricKey:metric.key,sectionKey:section.key,...firstStatsWidgetSlot(widgets,section.key,w,composition?3:output||cash?2:1),appearance:metric.kind==="composition"?"donut":metric.kind==="index"?"meter":"number"});
  }
  return validateStatsLayout({version:1,widgets},sections);
}
export function updateStatsWidget(layout,sections,id,patch) {
  const old=layout.widgets.find(w=>w.id===id);
  if(!old)fail("unknown widget");
  const next={...old,...patch,id:old.id};
  assertWidgetLocks(old,next);
  return validateStatsLayout({...layout,widgets:layout.widgets.map(w=>w.id===id?next:w)},sections);
}
export function addStatsWidget(layout,sections,metricKey,sectionKey) {
  const metric=sections.flatMap(s=>s.stats).find(r=>r.key===metricKey);
  if(!metric)fail("unknown metric");
  let n=1;const used=new Set(layout.widgets.map(w=>w.id.toLowerCase()));
  while(used.has("widget"+n))n++;
  const id="widget"+n;
  const widget={id,metricKey,sectionKey,...firstStatsWidgetSlot(layout.widgets,sectionKey,Math.max(metric.kind==="composition"?6:4,STATS_GRID_COLUMNS/statsSectionLimit(layout,sectionKey)),metric.kind==="composition"?3:1,statsSectionLimit(layout,sectionKey)),appearance:metric.kind==="composition"?"donut":metric.kind==="index"?"meter":"number"};
  return {id,layout:validateStatsLayout({...layout,widgets:[...layout.widgets,widget]},sections)};
}
// Metric deletion is explicit. Remove only its display references; never
// infer or create a canonical reading from presentation data. Section deletion
// removes its widgets, even if the referenced metric lives elsewhere.

export function addStatsSystemWidget(layout,sections,sectionKey,system=STATS_SYSTEM_WIDGET) {
  const spec=statsSystemWidgetSpec(system);
  if(!spec||layout.widgets.some(w=>w.system===system))fail("invalid or duplicate system widget");
  const used=new Set(layout.widgets.map(w=>w.id.toLowerCase()));let n=1;
  while(used.has("widget"+n))n++;
  const id="widget"+n;
  const widget={id,system,sectionKey,...firstStatsWidgetSlot(layout.widgets,sectionKey,spec.w,spec.h,statsSectionLimit(layout,sectionKey)),appearance:spec.appearance};
  return {id,layout:validateStatsLayout({...layout,widgets:[...layout.widgets,widget]},sections)};
}

export function reconcileStatsLayout(layout,sections) {
  const groups=new Set(sections.map(s=>s.key)),metrics=new Map(sections.flatMap(s=>s.stats).map(r=>[r.key,r]));
  return validateStatsLayout({...layout,...(layout.sectionRules?{sectionRules:layout.sectionRules.filter(r=>groups.has(r.sectionKey))}:{}),widgets:layout.widgets.filter(w=>groups.has(w.sectionKey)&&(statsSystemWidgetSpec(w.system)||metrics.has(w.metricKey))).map(w=>!w.system&&!statsWidgetAppearances(metrics.get(w.metricKey)).includes(w.appearance)?{...w,appearance:metrics.get(w.metricKey)?.kind==="composition"?"donut":"number"}:w)},sections);
}

// Explicit swaps are atomic. Strict placement remains available for validation.
export function swapStatsWidgets(layout,sections,firstId,secondId) {
  const a=layout.widgets.find(w=>w.id===firstId),b=layout.widgets.find(w=>w.id===secondId);
  if(!a||!b)fail("unknown widget");
  if(a===b)return layout;
  assertWidgetLocks(a,{...a,...position(b)});assertWidgetLocks(b,{...b,...position(a)});
  return validateStatsLayout({...layout,widgets:layout.widgets.map(w=>w===a?{...a,...position(b)}:w===b?{...b,...position(a)}:w)},sections);
}

// Locks apply to editing the authored geometry, not responsive presentation.
export function assertWidgetLocks(old,next){
  if(old.constraints?.lockPosition&&(old.x!==next.x||old.y!==next.y||old.sectionKey!==next.sectionKey))fail("widget position is locked");
  if(old.constraints?.lockSize&&(old.w!==next.w||old.h!==next.h))fail("widget size is locked");
}

// Stable, sparse packing. Fixed widgets are obstacles, not candidates for
// displacement. No backfilling ahead of an earlier item in reading order.
export function packStatsWidgets(items,group,maxPerRow=4,{fixedIds=[],preservePositions=false,columns=STATS_GRID_COLUMNS,rows=MAX_STATS_GRID_ROWS,responsive=false}={}){
  const fixed=new Set(fixedIds);
  if(!responsive)for(const item of items)if(item.constraints?.lockPosition){
    if(item.sectionKey!==group)fail("widget position is locked");
    fixed.add(item.id);
  }
  const obstacles=items.filter(w=>fixed.has(w.id));
  const placed=[];let cursor=0;
  for(const item of items){
    const other=[...placed,...obstacles.filter(w=>w.id!==item.id&&!placed.some(p=>p.id===w.id))];
    const pos=item.y*columns+item.x;
    let fit=null;
    if(fixed.has(item.id)){
      if(pos<cursor||!statsWidgetFits(item,other,maxPerRow,columns,rows))fail("locked widgets prevent this arrangement");
      fit=item;
    }else{
      const start=Math.max(cursor,preservePositions?pos:0);
      for(let n=start;n<columns*rows;n++){
        const x=n%columns,y=Math.floor(n/columns);
        const next={...item,sectionKey:group,x,y};
        if(statsWidgetFits(next,other,maxPerRow,columns,rows)){fit=next;break;}
      }
    }
    if(!fit)fail("not enough room in section");
    cursor=fit.y*columns+fit.x+fit.w;
    placed.push(fit);
  }
  return placed;
}
export function setStatsSectionLimit(layout,sections,group,maxPerRow){
  if(!sections.some(s=>s.key===group)||!integer(maxPerRow,1,4))fail("invalid section layout rule");
  const rules=(layout.sectionRules??[]).filter(r=>r.sectionKey!==group);
  if(maxPerRow!==4)rules.push({sectionKey:group,maxPerRow});
  const next={...layout,sectionRules:rules};
  // Do not disturb a section that already satisfies the new cap.
  try{return validateStatsLayout(next,sections);}catch(e){
    if(!String(e.message).includes("section row limit"))throw e;
  }
  const items=layout.widgets.filter(w=>w.sectionKey===group).sort(readingOrder);
  const packed=packStatsWidgets(items,group,maxPerRow);
  return validateStatsLayout({...next,widgets:layout.widgets.map(w=>packed.find(p=>p.id===w.id)??w)},sections);
}

// Resize the anchor in place, preserving earlier widgets; only later unlocked
// items may move. A failed transaction leaves the previous draft untouched.
export function editStatsWidget(layout,sections,id,patch){
  const old=layout.widgets.find(w=>w.id===id);
  if(!old)fail("unknown widget");
  const next={...old,...patch,id};
  assertWidgetLocks(old,next);
  const resize=old.w!==next.w||old.h!==next.h;
  const rowBreak=next.constraints?.newRow&&!old.constraints?.newRow;
  if((!resize&&!rowBreak)||old.sectionKey!==next.sectionKey||old.x!==next.x||old.y!==next.y)return updateStatsWidget(layout,sections,id,patch);
  // Validate shape before any search; a new row can move an unlocked anchor.
  const checked=validateStatsLayout({version:1,widgets:[rowBreak&&!old.constraints?.lockPosition?{...next,x:0}:next]},sections).widgets[0];
  const group=old.sectionKey,items=layout.widgets.filter(w=>w.sectionKey===group).sort(readingOrder);
  const earlier=items.slice(0,items.findIndex(w=>w.id===id)).map(w=>w.id);
  const candidate=items.map(w=>w.id===id?(rowBreak&&!old.constraints?.lockPosition?{...checked,x:old.x}:checked):w);
  const packed=packStatsWidgets(candidate,group,statsSectionLimit(layout,group),{fixedIds:[...earlier,...(rowBreak?[]:[id])],preservePositions:true});
  return validateStatsLayout({...layout,widgets:layout.widgets.map(w=>packed.find(p=>p.id===w.id)??w)},sections);
}

// Narrow layouts are a derived display projection, never saved or fed back
// into the editor's canonical geometry. Retain authored order and row breaks.
export function projectStatsWidgets(items,columns,maxPerRow=4){
  if(columns!==1&&columns!==2)fail("invalid responsive columns");
  if(!items.length)return [];
  const group=items[0].sectionKey;
  const adapted=[...items].sort(readingOrder).map(w=>({...w,w:maxPerRow===1?columns:Math.max(1,Math.ceil(w.w*columns/STATS_GRID_COLUMNS))}));
  return packStatsWidgets(adapted,group,Math.min(columns,maxPerRow),{columns,rows:MAX_STATS_WIDGETS*4,responsive:true});
}
