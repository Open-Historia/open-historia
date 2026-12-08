import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeStatSheetDefinition,defaultStatsLayout,serializeStatSheet,statSheetKeys,validateStatsLayout,reconcileStatsLayout,updateStatsWidget,STATS_FINANCE_WIDGET,STATS_SYSTEM_WIDGET } from "../../runtime/statIndexDefinitions.js";
import { addLibraryWidget,widgetLibraryEntries,libraryEntryBlocked } from "./statsWidgetLibrary.js";

const sections=normalizeStatSheetDefinition({sections:[{key:"e",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"},{key:"industry",label:"Industry",kind:"number"}]},{key:"n",label:"National",stats:[{key:"stability",label:"Stability",kind:"index"}]}]}).sections;
test("library separates native definitions from existing readings and functional widgets",()=>{
 const base=defaultStatsLayout(sections),entries=widgetLibraryEntries(sections,base);
 assert.ok(entries.some(e=>e.type==="metric"&&e.id==="gdp"));
 assert.ok(!entries.some(e=>e.type==="native"&&e.id==="gdp"));
 assert.ok(entries.some(e=>e.type==="native"&&e.id==="treasuryCash"));
 const added=addLibraryWidget(base,sections,{type:"metric",id:"gdp"},"n");
 assert.equal(added.sections,sections);
 assert.equal(added.layout.widgets.filter(w=>w.metricKey==="gdp").length,2);
 const cash=addLibraryWidget(base,sections,{type:"native",id:"treasuryCash"},"e");
 const def=cash.sections[0].stats.at(-1);
 assert.equal(def.nativeMetric,"treasuryCash");assert.equal(def.kind,"currency");
 assert.equal(cash.layout.widgets.at(-1).metricKey,def.key);
 assert.deepEqual(cash.layout.widgets.slice(0,-1),base.widgets);
 assert.deepEqual(statSheetKeys({sections:cash.sections}),statSheetKeys({sections}));
 assert.ok(libraryEntryBlocked({type:"native",id:"treasuryCash"},cash.sections,cash.layout,"e"));
 assert.throws(()=>addLibraryWidget(cash.layout,cash.sections,{type:"native",id:"treasuryCash"},"e"));
});
test("finance and history can coexist as distinct singletons and round trip without new assessment keys",()=>{
 const base=defaultStatsLayout(sections);
 const history=addLibraryWidget(base,sections,{type:"system",id:STATS_SYSTEM_WIDGET},"n");
 const finance=addLibraryWidget(history.layout,sections,{type:"system",id:STATS_FINANCE_WIDGET},"e");
 const w=finance.layout.widgets.at(-1);
 assert.equal(finance.sections,sections);
 assert.equal(w.system,STATS_FINANCE_WIDGET);assert.equal(w.appearance,"finances");
 assert.deepEqual([w.w,w.h],[12,3]);
 assert.ok(!Object.hasOwn(w,"metricKey"));
 assert.deepEqual(serializeStatSheet({sections,layout:finance.layout}).layout,finance.layout);
 assert.deepEqual(reconcileStatsLayout(finance.layout,sections),finance.layout);
 assert.deepEqual(statSheetKeys({sections,layout:finance.layout}),statSheetKeys({sections}));
 assert.throws(()=>addLibraryWidget(finance.layout,sections,{type:"system",id:STATS_FINANCE_WIDGET},"n"));
 assert.throws(()=>addLibraryWidget(finance.layout,sections,{type:"system",id:STATS_SYSTEM_WIDGET},"e"));
 for(const patch of [{w:5},{h:2},{appearance:"history"},{system:"unknown"},{options:{}},{metricKey:"gdp"}])assert.throws(()=>updateStatsWidget(finance.layout,sections,w.id,patch),/Stats layout/);
 assert.throws(()=>validateStatsLayout({version:1,widgets:[{...w,system:"__proto__"}]},sections));
 assert.deepEqual(reconcileStatsLayout(finance.layout,sections.filter(s=>s.key!=="e")).widgets,finance.layout.widgets.filter(w=>w.sectionKey!=="e"));
});

test("finance UI reads only native Treasury and keeps private visibility and explicit review",()=>{
 const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
 const stats=read("./stats.jsx"),card=read("./NationalTreasuryCard.jsx"),summary=read("./StatsFinanceSummary.jsx");
 assert.match(stats,/widget.system===STATS_FINANCE_WIDGET&&own&&!shared&&monetary/);
 assert.match(stats,/<NationalTreasuryCard target=\{target\} own=\{own\} shared=\{shared\} financeWidget onDetails=\{\(\)=>openTreasury\(section.key\)\}/);
 assert.match(card,/if\(!own\|\|shared\|\|\(!view.owner&&!view.openingAvailable\)\)return null/);
 assert.match(card,/nationalTreasuryView\(world, game, \{ target, shared \}\)/);
 assert.match(card,/modeledFiscalResult\(view.receipts\?\.\[0\]\)/);
 assert.match(card,/onReview=\{onDetails\} onFinance=\{openFinance\} detailsOpen=\{detailsOpen\}/);
 assert.match(card,/const openFinance=own&&!shared&&view.status==="settled"&&!financeOverview\?/);
 assert.match(summary,/!illustrative&&onFinance&&<button[^>]+onClick=\{onFinance\}/);
 assert.match(stats,/activeTreasurySection===section.key&&<NationalTreasuryCard/);
 assert.doesNotMatch(card,/showModal|createPortal|<dialog/);
 assert.match(summary,/Partial coverage; not the annual national budget balance/);
 assert.doesNotMatch(summary,/useRuntimeState|writeWorldState|mutateWorldState|generateCountryStatSheet/);
});
