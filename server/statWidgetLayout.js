/*! Open Historia - presentation-only national Statistics geometry. */
export const STATS_GRID_COLUMNS = 12;
export const MAX_STATS_WIDGETS = 120;
export const MAX_STATS_GRID_ROWS = 120;
const idPattern = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const fail = message => { throw new Error("Stats layout: " + message); };
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
export const widgetsOverlap = (a,b) => a.sectionKey === b.sectionKey && a.x < b.x+b.w && b.x < a.x+a.w && a.y < b.y+b.h && b.y < a.y+a.h;
export function validateStatsLayout(layout, sections) {
  if (!layout || typeof layout !== "object" || Array.isArray(layout) || layout.version !== 1 || !Array.isArray(layout.widgets) || layout.widgets.length > MAX_STATS_WIDGETS || Object.keys(layout).some(k=>!["version","widgets"].includes(k))) fail("invalid widget layout");
  const groups = new Set(sections.map(s=>s.key)), metrics = new Map(sections.flatMap(s=>s.stats).map(r=>[r.key,r]));
  const used = new Set(), widgets = [];
  for(const item of layout.widgets) {
    if(!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).some(k=>!["id","metricKey","sectionKey","x","y","w","h","appearance"].includes(k))) fail("invalid widget fields");
    const {id,metricKey,sectionKey,x,y,w,h,appearance}=item;
    if(typeof id!=="string" || !idPattern.test(id) || used.has(id.toLowerCase())) fail("widget IDs must be unique");
    if(!groups.has(sectionKey) || !metrics.has(metricKey)) fail("unknown metric or section");
    if(!integer(w,3,STATS_GRID_COLUMNS)||!integer(h,1,4)||!integer(x,0,STATS_GRID_COLUMNS-w)||!integer(y,0,MAX_STATS_GRID_ROWS-h)) fail("widget outside the grid");
    if(!["number","meter"].includes(appearance) || (appearance==="meter" && metrics.get(metricKey).kind!=="index")) fail("unsupported widget appearance");
    const widget={id,metricKey,sectionKey,x,y,w,h,appearance};
    if(widgets.some(other=>widgetsOverlap(widget,other))) fail("overlapping widgets");
    used.add(id.toLowerCase());widgets.push(widget);
  }
  return {version:1,widgets};
}
export function firstStatsWidgetSlot(widgets, sectionKey, w=4, h=1) {
  for(let y=0;y<=MAX_STATS_GRID_ROWS-h;y++) for(let x=0;x<=STATS_GRID_COLUMNS-w;x++) {
    if(!widgets.some(other=>widgetsOverlap({sectionKey,x,y,w,h},other)))return {x,y,w,h};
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
    const w=section.stats.length===1?12:output?8:section.stats.length===2||cash?6:4;
    widgets.push({id:"widget"+(++n),metricKey:metric.key,sectionKey:section.key,...firstStatsWidgetSlot(widgets,section.key,w,output||cash?2:1),appearance:metric.kind==="index"?"meter":"number"});
  }
  return validateStatsLayout({version:1,widgets},sections);
}
export function updateStatsWidget(layout,sections,id,patch) {
  if(!layout.widgets.some(w=>w.id===id))fail("unknown widget");
  return validateStatsLayout({version:1,widgets:layout.widgets.map(w=>w.id===id?{...w,...patch,id:w.id}:w)},sections);
}
export function addStatsWidget(layout,sections,metricKey,sectionKey) {
  const metric=sections.flatMap(s=>s.stats).find(r=>r.key===metricKey);
  if(!metric)fail("unknown metric");
  let n=1;const used=new Set(layout.widgets.map(w=>w.id.toLowerCase()));
  while(used.has("widget"+n))n++;
  const id="widget"+n;
  const widget={id,metricKey,sectionKey,...firstStatsWidgetSlot(layout.widgets,sectionKey),appearance:metric.kind==="index"?"meter":"number"};
  return {id,layout:validateStatsLayout({version:1,widgets:[...layout.widgets,widget]},sections)};
}
// Metric deletion is explicit. Remove only its display references; never
// infer or create a canonical reading from presentation data. Section deletion
// removes its widgets, even if the referenced metric lives elsewhere.
export function reconcileStatsLayout(layout,sections) {
  const groups=new Set(sections.map(s=>s.key)),metrics=new Map(sections.flatMap(s=>s.stats).map(r=>[r.key,r]));
  return validateStatsLayout({version:1,widgets:layout.widgets.filter(w=>groups.has(w.sectionKey)&&metrics.has(w.metricKey)).map(w=>w.appearance==="meter"&&metrics.get(w.metricKey).kind!=="index"?{...w,appearance:"number"}:w)},sections);
}
