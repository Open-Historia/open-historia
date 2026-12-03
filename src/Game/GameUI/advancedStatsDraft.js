/*! Open Historia - Advanced Stats draft operations. No persistence or runtime writes. */
import {
  MAX_CUSTOM_STATS, MAX_STAT_SECTIONS, MAX_STATS_PER_SECTION, STAT_KINDS, MAX_STATS_GRID_ROWS, STATS_GRID_COLUMNS, statsWidgetFits, statsSectionLimit, firstStatsWidgetSlot,
  STAT_INDEX_KEY_PATTERN, NATIONAL_NATIVE_METRICS, normalizeStatSheetDefinition,
  defaultCustomStatSheetDefinition, toStatIndexKey, reconcileStatsLayout, validateStatsLayout, MAX_COMPOSITION_CATEGORIES, eligibleCompositionTotal,
} from "../../runtime/statIndexDefinitions.js";

import { BUDGET_BALANCE_DEFINITION, PUBLIC_DEBT_DEFINITION } from "../../runtime/statsDoctrine.js";

const fail = message => { throw new Error(message); };
const rowsOf = sections => sections.flatMap(section => section.stats);
const compositionColors=["#60a5fa","#f97316","#34d399","#e879f9","#facc15","#22d3ee","#fb7185","#a78bfa","#84cc16","#f472b6","#38bdf8","#d97706","#14b8a6","#c084fc","#a3e635","#f43f5e"];
export function addCompositionCategories(config,labels){
  if(!Array.isArray(labels)||!labels.length||config.categories.length+labels.length>MAX_COMPOSITION_CATEGORIES)fail("Composition category limit exceeded.");
  const categories=[...config.categories];
  for(const raw of labels){
    const label=String(raw).trim();
    if(!label||label.length>60)fail("Enter a category name between 1 and 60 characters.");
    const key="cat"+globalThis.crypto.randomUUID().replaceAll("-","").slice(0,21);
    categories.push({key,label,color:compositionColors[categories.length%compositionColors.length]});
  }
  return {...config,categories};
}
const initialComposition=()=>addCompositionCategories({categories:[]},["Category 1","Category 2"]);

// Only the active composition mode is canonical. Inactive authoring choices
// belong to this designer session, never the Stats asset or simulation state.
const compositionMode=config=>config.mode==="dynamic"?"dynamic":"fixed";
export function rememberCompositionModes(memory,before,after){
  const previous=new Map(rowsOf(before?.custom?editableStatsSections(before):[]).filter(row=>row.kind==="composition").map(row=>[row.key,row.composition]));
  const current=new Map(rowsOf(after?.custom?editableStatsSections(after):[]).filter(row=>row.kind==="composition").map(row=>[row.key,row.composition]));
  for(const key of memory.keys())if(!previous.has(key)||!current.has(key))memory.delete(key);
  for(const [key,config] of previous){
    const next=current.get(key);
    if(!next||compositionMode(config)===compositionMode(next))continue;
    const saved=memory.get(key)??{};
    memory.set(key,config.mode==="dynamic"?{...saved,maxCategories:config.maxCategories}:{...saved,categories:config.categories.map(category=>({...category}))});
  }
}
export function compositionModeDraft(config,mode,remembered){
  if(mode!=="fixed"&&mode!=="dynamic")fail("Invalid composition category mode.");
  if(compositionMode(config)===mode)return config;
  const total={...(config.totalMetric?{totalMetric:config.totalMetric}:{}),...(config.totalStatKey?{totalStatKey:config.totalStatKey}:{})};
  if(mode==="dynamic")return {mode:"dynamic",maxCategories:remembered?.maxCategories??5,...total};
  return {categories:remembered?.categories?.map(category=>({...category}))??initialComposition().categories,...total};
}
const unique = (label, keys, fallback) => {
  const used = new Set(keys.map(key => key.toLowerCase()));
  const base = toStatIndexKey(label) || fallback;
  let key = base, n = 2;
  while (used.has(key.toLowerCase())) {
    const tail = String(n++);
    key = base.slice(0, 40 - tail.length) + tail;
  }
  return key;
};
export const editableStatsSections = value => Array.isArray(value?.sections)
  ? value.sections : normalizeStatSheetDefinition(value).sections;
export const statsDraftSaveIssue = value => {
  if (!value?.custom) return "";
  if (editableStatsSections(value).some(section => !section.stats.length)) return "Each custom Stats section needs at least one statistic before saving.";
  if (value.layout !== undefined) {
    try { validateStatsLayout(value.layout, editableStatsSections(value)); }
    catch (error) { return String(error.message); }
  }
  return "";
};

// Keep empty groups as deliberate draft-only drop destinations; do not silently
// delete them when moving the last metric. The existing Save door rejects them.
export function validateAdvancedStatsSections(sections) {
  if (!sections.length || sections.length > MAX_STAT_SECTIONS) fail("Invalid number of Stats sections.");
  const rows = rowsOf(sections);
  if (!rows.length || rows.length > MAX_CUSTOM_STATS) fail("Invalid number of statistics.");
  const check = entries => {
    const keys = entries.map(entry => entry.key);
    if (keys.some(key => !STAT_INDEX_KEY_PATTERN.test(key)) || new Set(keys.map(key => key.toLowerCase())).size !== keys.length)
      fail("Statistics need unique stable keys.");
    if (entries.some(entry => typeof entry.label !== "string" || !entry.label.trim() || entry.label.length > 60))
      fail("Enter a name between 1 and 60 characters.");
  };
  check(sections); check(rows);
  if (sections.some(section => section.stats.length > MAX_STATS_PER_SECTION)) fail("This section has reached its statistic limit.");
  // Canonical schema is the only authority for native bounds and growth rules.
  const nonempty = sections.filter(section => section.stats.length);
  const normalized = normalizeStatSheetDefinition({ custom: true, version: 2, sections: nonempty }, { fallbackStandard: false });
  if (JSON.stringify(normalized.sections.map(section => [section.key, section.stats.map(row => row.key)]))
      !== JSON.stringify(nonempty.map(section => [section.key, section.stats.map(row => row.key)])))
    fail("Invalid Stats definition; no changes were applied.");
  return sections;
}
export const advancedStatsValue = (sections, layout) => ({ custom: true, version: 2, sections: validateAdvancedStatsSections(sections), ...(layout === undefined ? {} : { layout: reconcileStatsLayout(layout, sections) }) });
// Customizing the built-in layout is a presentation edit. These five
// template-owned cards already have canonical backend sources. Connect
// them only on creation of a fresh draft, never by inspecting a saved key
// or label. Other authored/custom cards retain their original semantics.
const DEFAULT_CONNECTED_ECONOMIC_DESCRIPTIONS = Object.freeze({
  totalPopulation: "Canonical national population count.",
  gdp: "Annual nominal economic output in constant 2026 USD.",
  gdpPerCapita: "Native GDP divided by the same national population.",
  budgetBalance: BUDGET_BALANCE_DEFINITION,
  publicDebt: PUBLIC_DEBT_DEFINITION,
});
export const customizeStats = () => {
  const definition = defaultCustomStatSheetDefinition();
  for (const [id, description] of Object.entries(DEFAULT_CONNECTED_ECONOMIC_DESCRIPTIONS)) {
    definition.sections = patchStatsMetric(definition.sections, id, { nativeMetric: id, description });
  }
  return definition;
};
export const standardStats = () => ({ ...defaultCustomStatSheetDefinition(), custom: false });

export function moveStatsItem(sections, source, destination) {
  if (!source || !destination || source.type !== destination.type) return sections;
  if (source.type === "section") {
    const item = sections.find(section => section.key === source.key);
    if (!item || destination.key === source.key || !sections.some(section => section.key === destination.key)) return sections;
    const result = sections.filter(section => section.key !== source.key);
    const index = result.findIndex(section => section.key === destination.key);
    result.splice(index + (destination.after ? 1 : 0), 0, item);
    return result.every((entry, i) => entry === sections[i]) ? sections : result;
  }
  const from = sections.find(section => section.stats.some(row => row.key === source.key));
  const to = sections.find(section => section.key === destination.section);
  if (!from || !to || destination.key === source.key) return sections;
  if (from !== to && to.stats.length >= MAX_STATS_PER_SECTION) return sections;
  if (destination.key && !to.stats.some(row => row.key === destination.key)) return sections;
  const row = from.stats.find(entry => entry.key === source.key);
  const next = sections.map(section => section === from || section === to
    ? { ...section, stats: section.stats.filter(entry => entry.key !== source.key) } : section);
  const target = next.find(section => section.key === to.key);
  const index = destination.key ? target.stats.findIndex(entry => entry.key === destination.key) + (destination.after ? 1 : 0) : target.stats.length;
  target.stats.splice(index, 0, row);
  if (from === to && target.stats.every((entry, i) => entry === from.stats[i])) return sections;
  return next;
}
export function stepStatsItem(sections, source, step) {
  if (step !== -1 && step !== 1) return sections;
  if (source.type === "section") {
    const index = sections.findIndex(section => section.key === source.key), target = sections[index + step];
    return index >= 0 && target ? moveStatsItem(sections, source, { type: "section", key: target.key, after: step > 0 }) : sections;
  }
  const group = sections.findIndex(section => section.stats.some(row => row.key === source.key));
  if (group < 0) return sections;
  const section = sections[group], index = section.stats.findIndex(row => row.key === source.key);
  const neighbor = section.stats[index + step];
  if (neighbor) return moveStatsItem(sections, source, { type: "metric", section: section.key, key: neighbor.key, after: step > 0 });
  const adjacent = sections[group + step];
  return adjacent ? moveStatsItem(sections, source, { type: "metric", section: adjacent.key,
    key: step > 0 ? adjacent.stats[0]?.key : undefined, after: false }) : sections;
}

export function addStatsSection(sections, name) {
  const label = name.trim(), key = unique(label, sections.map(section => section.key), "section");
  return { sections: validateAdvancedStatsSections([...sections, { key, label, icon: "", stats: [] }]), key };
}
export function addStatsMetric(sections, sectionKey, name, kind) {
  if (!sections.some(section => section.key === sectionKey)) fail("Choose a section.");
  if (!STAT_KINDS.includes(kind)) fail("Invalid statistic type.");
  const label = name.trim(), key = unique(label, rowsOf(sections).map(row => row.key), "stat");
  const row = { key, label, kind, icon: "", color: "#94a3b8", description: "", prefix: "", suffix: kind === "percentage" ? "%" : "", decimals: kind === "composition" ? 2 : kind === "percentage" ? 1 : 0, compact: false,
    ...(kind==="composition"?{composition:initialComposition()}:{}),
    ...(kind === "index" || kind === "percentage" ? { minimum: 0, maximum: 100 } : {}) };
  return { sections: validateAdvancedStatsSections(sections.map(section => section.key === sectionKey ? { ...section, stats: [...section.stats, row] } : section)), key };
}
export function patchStatsSection(sections, key, patch) {
  const allowed = Object.fromEntries(Object.entries(patch).filter(([name]) => ["label", "icon"].includes(name)));
  return validateAdvancedStatsSections(sections.map(section => section.key === key ? { ...section, ...allowed } : section));
}
export function patchStatsMetric(sections, key, patch) {
  const allowed = Object.fromEntries(Object.entries(patch).filter(([name]) => ["label","kind","nativeMetric","compoundGrowth","composition","icon","color","colorBands","description","simulationInfluence","prefix","suffix","decimals","compact","minimum","maximum"].includes(name)));
  const next = sections.map(section => ({ ...section, stats: section.stats.map(row => {
    if (row.key !== key) return row;
    const candidate = { ...row, ...allowed };
    if (Object.hasOwn(allowed, "nativeMetric") && allowed.nativeMetric) {
      const native = NATIONAL_NATIVE_METRICS[allowed.nativeMetric];
      if (!native || native.kind !== row.kind) fail("The data source requires a matching statistic type.");
      candidate.minimum = native.minimum;
      candidate.maximum = native.maximum;
    }
    if (candidate.kind !== row.kind) {
      if(row.colorBands)fail("Choose fixed colour before changing the statistic type.");
      if (row.nativeMetric || candidate.nativeMetric) fail("Disconnect the native source before changing its type.");
      if (!STAT_KINDS.includes(candidate.kind)) fail("Invalid statistic type.");
      candidate.minimum = undefined; candidate.maximum = undefined;
      if (candidate.kind === "composition") {
        if (candidate.compoundGrowth) fail("Disconnect automatic growth before changing to a composition.");
        Object.assign(candidate,{composition:initialComposition(),prefix:"",suffix:"",decimals:2,compact:false});
      } else if (row.kind === "composition") {
        delete candidate.composition;
        Object.assign(candidate,{prefix:"",suffix:candidate.kind==="percentage"?"%":"",decimals:candidate.kind==="percentage"?1:0,compact:false});
        if(candidate.kind==="index"||candidate.kind==="percentage")Object.assign(candidate,{minimum:0,maximum:100});
      } else if (candidate.kind === "index") {
        Object.assign(candidate, { minimum: 0, maximum: 100, decimals: 0, prefix: "", suffix: "" });
      } else if (candidate.kind === "percentage") {
        Object.assign(candidate, { minimum: 0, maximum: 100, suffix: "%" });
      } else if (row.kind === "percentage") candidate.suffix = "";
    }
    if (candidate.minimum !== undefined && candidate.maximum !== undefined && candidate.minimum > candidate.maximum) fail("Minimum cannot exceed maximum.");
    if (candidate.decimals !== undefined && (!Number.isInteger(candidate.decimals) || candidate.decimals < 0 || candidate.decimals > 4)) fail("Decimals must be a whole number from 0 to 4.");
    return candidate;
  }) }));
  return validateAdvancedStatsSections(next);
}
export function statsRemovalDependencies(sections, source) {
  const doomed = source.type === "section" ? sections.find(s=>s.key===source.key)?.stats??[]
    : rowsOf(sections).filter(row=>row.key===source.key);
  const removed=new Set(doomed.map(row=>row.key)), remaining=rowsOf(sections).filter(row=>!removed.has(row.key));
  const byKey=new Map(doomed.map(row=>[row.key,row]));
  return remaining.flatMap(row=>{
    const rate=row.compoundGrowth?.rateKey, total=row.composition?.totalStatKey;
    if(removed.has(rate))return [{key:row.key,label:row.label,kind:"growth",sourceLabel:byKey.get(rate).label,
      choices:remaining.filter(r=>r.key!==row.key&&!r.nativeMetric&&r.kind==="percentage"&&!r.compoundGrowth
        &&Number.isFinite(r.minimum)&&r.minimum>-100&&Number.isFinite(r.maximum)&&r.maximum<=100).map(r=>({key:r.key,label:r.label}))}];
    if(removed.has(total))return [{key:row.key,label:row.label,kind:"denominator",sourceLabel:byKey.get(total).label,
      choices:remaining.filter(eligibleCompositionTotal).map(r=>({key:r.key,label:r.label}))}];
    return [];
  });
}

export function removeStatsItem(sections, source, resolutions) {
  const deps=statsRemovalDependencies(sections,source);
  if(deps.length&&!resolutions)fail(deps.map(d=>d.label+" requires "+d.sourceLabel+" ("+(d.kind==="growth"?"growth source":"composition denominator")+").").join(" "));
  if(resolutions!==undefined&&(!resolutions||typeof resolutions!=="object"||Array.isArray(resolutions)
    ||Object.keys(resolutions).length!==deps.length||deps.some(d=>!Object.hasOwn(resolutions,d.key)
    ||(resolutions[d.key]!==null&&!d.choices.some(c=>c.key===resolutions[d.key])))))fail("Review every affected statistic before deleting.");
  const next = source.type === "section" ? sections.filter(section => section.key !== source.key)
    : sections.map(section => ({ ...section, stats: section.stats.filter(row => row.key !== source.key) }));
  const byKey=new Map(deps.map(d=>[d.key,d]));
  const resolved=next.map(section=>({...section,stats:section.stats.map(row=>{
    const dep=byKey.get(row.key);
    if(!dep)return row;
    const replacement=resolutions[row.key], candidate={...row};
    if(dep.kind==="growth"){
      if(replacement===null)delete candidate.compoundGrowth;
      else candidate.compoundGrowth={...row.compoundGrowth,rateKey:replacement};
    }else{
      candidate.composition={...row.composition};
      delete candidate.composition.totalStatKey;
      if(replacement!==null)candidate.composition.totalStatKey=replacement;
    }
    return candidate;
  })}));
  return validateAdvancedStatsSections(resolved);
}

// Suggestions are only proposals, not evidence of ownership. No fuzzy name
// matching; temporal aliases need explicit unit evidence from their definition.
export function suggestStatsBindings(sections) {
  return rowsOf(sections).flatMap(row => {
    if (row.nativeMetric || row.compoundGrowth || rowsOf(sections).some(other => other.compoundGrowth?.rateKey === row.key)) return [];
    const annual = /annual|per year|each year|yearly/i.test(row.label + " " + (row.description || ""));
    const id = Object.hasOwn(NATIONAL_NATIVE_METRICS,row.key) ? row.key
      : row.key === "gdpGrowthPerMonth" ? "gdpGrowthMonthly"
      : row.key === "populationGrowthRate" && annual ? "annualPopulationGrowth" : null;
    if (!id || NATIONAL_NATIVE_METRICS[id].kind !== row.kind) return [];
    return [{key:row.key,label:row.label,nativeMetric:id}];
  });
}
export function applyStatsBindingSuggestions(sections, keys) {
  const candidates = new Map(suggestStatsBindings(sections).map(row => [row.key,row]));
  if (!Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length || keys.some(key => !candidates.has(key))) fail("Review the current binding suggestions before applying.");
  return keys.reduce((next,key) => patchStatsMetric(next,key,{nativeMetric:candidates.get(key).nativeMetric}),sections);
}

// The clipboard contains definitions and placement, never campaign readings.
export function copyStatsDefinition(sections,widget) {
  const row=rowsOf(sections).find(r=>r.key===widget?.metricKey);
  if(!row)fail("Choose a statistic to copy.");
  return structuredClone({row,widget});
}
export function pasteStatsDefinition(sections,layout,clipboard,anchorId) {
  const {row,widget}=clipboard;
  const anchor=layout.widgets.find(w=>w.id===widget.id)??layout.widgets.find(w=>w.id===anchorId);
  const group=anchor?.sectionKey??widget.sectionKey;
  const section=sections.find(s=>s.key===group);
  if(!section)fail("Choose a section.");
  const key=unique(row.key,rowsOf(sections).map(r=>r.key),"stat");
  const copy={...row,key,label:row.label.slice(0,53).concat(" (copy)")};
  const next=validateAdvancedStatsSections(sections.map(s=>s===section?{...s,stats:[...s.stats,copy]}:s));
  const id=unique("widget",layout.widgets.map(w=>w.id),"widget");
  const w=widget.w,h=widget.h,origin=anchor??widget;
  const candidates=[];
  const {constraints:ignoredConstraints,...visual}=widget;
  void ignoredConstraints;
  for(let y=0;y<=MAX_STATS_GRID_ROWS-h;y++)for(let x=0;x<=STATS_GRID_COLUMNS-w;x++){
    const candidate={...visual,id,metricKey:key,sectionKey:group,x,y,w,h};
    if(statsWidgetFits(candidate,layout.widgets,statsSectionLimit(layout,group)))candidates.push(candidate);
  }
  // Prefer immediately to the right, then below, then the nearest valid slot.
  const distance=p=>Math.abs(p.x-origin.x)+Math.abs(p.y-origin.y);
  const placed=candidates.find(p=>p.x===origin.x+origin.w&&p.y===origin.y)
    ??candidates.find(p=>p.x===origin.x&&p.y===origin.y+origin.h)
    ??candidates.sort((a,b)=>distance(a)-distance(b)||a.y-b.y||a.x-b.x)[0];
  if(!placed)fail("No space for the copied widget.");
  return {id,key,sections:next,layout:validateStatsLayout({...layout,widgets:[...layout.widgets,placed]},next)};
}
export function addBuiltInStatsMetric(sections,sectionKey,id,label) {
  const spec=NATIONAL_NATIVE_METRICS[id];
  if(!spec)fail("Unknown game statistic.");
  const added=addStatsMetric(sections,sectionKey,label,spec.kind);
  return {key:added.key,sections:patchStatsMetric(added.sections,added.key,{nativeMetric:id,compact:spec.kind==="currency",decimals:spec.kind==="percentage"||id==="militaryPower"?1:0})};
}
export function repeatedStatsConnections(sections) {
  const groups=new Map();
  for(const row of rowsOf(sections))if(row.nativeMetric){
    const group=groups.get(row.nativeMetric)??[];
    group.push(row);groups.set(row.nativeMetric,group);
  }
  return [...groups.entries()].filter(([,rows])=>rows.length>1);
}

// Cut is a move of an authored display instance, not a copy of its metric.
export function pasteCutStatsWidget(sections,layout,widget,sectionKey=widget.sectionKey) {
  if(layout.widgets.some(w=>w.id===widget.id))fail("The cut widget is already present.");
  if(!sections.some(s=>s.key===sectionKey))fail("Choose a section.");
  if(!widget.system&&!rowsOf(sections).some(r=>r.key===widget.metricKey))fail("The original statistic no longer exists.");
  let placed={...widget,sectionKey};
  if(!statsWidgetFits(placed,layout.widgets,statsSectionLimit(layout,sectionKey))){
    if(widget.constraints?.lockPosition)fail("The locked position is occupied.");
    const slot=firstStatsWidgetSlot(layout.widgets,sectionKey,widget.w,widget.h,statsSectionLimit(layout,sectionKey),widget.constraints);
    placed={...placed,...slot};
  }
  if(widget.constraints?.lockPosition&&(placed.sectionKey!==widget.sectionKey||placed.x!==widget.x||placed.y!==widget.y))fail("Widget position is locked.");
  return validateStatsLayout({...layout,widgets:[...layout.widgets,placed]},sections);
}
export function copyMetricDraft(sections,layout,key){
  const section=sections.find(s=>s.stats.some(r=>r.key===key));
  if(!section)fail("Choose a statistic.");
  return structuredClone({row:section.stats.find(r=>r.key===key),sectionKey:section.key,widgets:layout?.widgets.filter(w=>w.metricKey===key)??[]});
}
export function pasteMetricDraft(sections,layout,snapshot,sectionKey,cut=false){
  const section=sections.find(s=>s.key===sectionKey);
  if(!section)fail("Choose a section.");
  const key=cut?snapshot.row.key:unique(snapshot.row.key,rowsOf(sections).map(r=>r.key),"stat");
  if(rowsOf(sections).some(r=>r.key.toLowerCase()===key.toLowerCase()))fail("The cut statistic is already present.");
  const row={...snapshot.row,key,...(!cut?{label:snapshot.row.label.slice(0,53)+" (copy)"}:{})};
  const next=validateAdvancedStatsSections(sections.map(s=>s===section?{...s,stats:[...s.stats,row]}:s));
  let nextLayout=layout;
  if(cut&&layout)for(const widget of snapshot.widgets){
    const group=next.some(s=>s.key===widget.sectionKey)?widget.sectionKey:sectionKey;
    nextLayout=pasteCutStatsWidget(next,nextLayout,widget,group);
  }
  return {key,sections:next,layout:nextLayout};
}