import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = name => fs.readFileSync(new URL(name, import.meta.url), "utf8");
const drawer = read("./libraryBar.jsx");
const designer = read("./AdvancedScenarioDesigner.jsx");
const css = read("./advancedScenarioDesigner.css");
const stats = read("./AdvancedStatsWorkspace.jsx");
const statsCss = read("./advancedStatsWorkspace.css");
const canvas = read("./AdvancedStatsCanvas.jsx");
const grid = read("./StatsWidgetGrid.jsx");

test("Advanced Designer opens only for scenario editing, using the existing draft and save door", () => {
  assert.match(drawer, /kind === "scenario"\) return <AdvancedScenarioDesigner/);
  assert.match(drawer, /form=\{formState\} change=\{onChange\} coverUrl=\{coverUrl\} statsValue=\{statsValue\}/);
  assert.match(drawer, /onStatsChange=\{onStatsChange\} statsFailed=\{editorStatsFailed\}/);
  assert.match(drawer, /onSave=\{onSave\} onReturn=\{onClose\}/);
  assert.doesNotMatch(drawer,/advancedDesignerOpen|onReturnFromAdvanced/);
  assert.match(drawer,/const closeEditor = /);
  assert.match(drawer, /formDiffers\(editorStats, editorStatsSavedRef.current\)/);
  assert.doesNotMatch(designer, /saveScenario\(|uploadScenarioAsset\(|writeJson\(|localStorage/);
  assert.match(designer, /onChange=\{value => change\(key, value\)\}/);
  assert.match(designer, /disabled=\{operationBusy \|\| saveBlocked \|\| Boolean\(statsSaveIssue\) \|\| !dirty\} onClick=\{onSave\}/);
});
test("Scenario identity is functional; Stats uses existing draft; all primary workspaces are integrated", () => {
  for (const key of ["name", "eyebrow", "subtitle", "description", "heroTitle", "heroSubtitle"]) {
    assert.ok(designer.includes('field("' + key + '"'), key);
  }
  assert.match(designer, /useState\("scenario"\)/);
  assert.match(designer, /<AdvancedStatsWorkspace initialMode=\{statsInitialMode\} value=\{statsValue\} onChange=\{recordStats\} failed=\{statsFailed\}/);
  assert.match(designer, /openStartingStatistics=\(\)=>attemptNavigation\(\(\)=>\{setStatsInitialMode\("baselines"\);setPageKey\("stats"\);\}\)/);
  assert.match(stats, /\[mode,setMode\]=useState\(initialMode\)/);
  assert.doesNotMatch(designer, /<StatsSheetEditor/);
  assert.match(stats, /if\(failed\)return <div className="oh-ad-card" role="alert"/);
  assert.doesNotMatch(designer, /<PendingWorkspace/);
  assert.match(designer, /<DesignerRulesAIWorkspace[^>]*onChange=\{recordField\}/);
  assert.doesNotMatch(designer, /Lorem ipsum/);
  assert.match(stats, /Illustrative values only/);
  assert.match(stats, /<AdvancedStatsCanvas sections=\{sections\} layout=\{value\?\.layout\}/);
  assert.match(canvas, /<StatsWidgetGrid/);
});
test("full-screen workspace uses theme chrome and responsive layout", () => {
  assert.match(css, /\.oh-ad-shell \{ position:fixed; inset:0;/);
  assert.match(css, /background:var\(--oh-grey-bg\); color:var\(--oh-grey-text\)/);
  assert.match(css, /@media\(max-width:650px\)/);
  assert.match(designer, /aria-modal=\{settingsOpen\|\|debugOpen\?undefined:true\}/);
  assert.match(designer, /shortcut === "escape".*returnToEditor\(\)/);
  assert.match(drawer,/designerBaselineInputRef.current/);
  assert.match(drawer,/return closeEditor\(\)/);
});

test("Advanced Stats uses live drag previews, a single commit door and editable themed properties", () => {
  assert.match(stats,/visible=dragPreview\?\.sections\?\?sections/);
  assert.match(stats,/root.current.setPointerCapture\(event.pointerId\)/);
  assert.match(stats,/current.next=moveStatsItem\(current.base,current.item,destination\)/);
  assert.match(stats,/current.valid&&current.next!==current.base&&current.value===value/);
  assert.match(stats,/onChange\(advancedStatsValue\(operation\(\),value\?\.layout\)\)/);
  assert.match(stats,/onPointerCancel=/);
  assert.match(stats,/stepStatsItem\(sections,item,direction\)/);
  assert.match(stats,/patchStatsMetric\(sections,key,patch\)/);
  assert.match(stats,/patch\("nativeMetric",e.target.value\)/);
  assert.match(stats,/patch\("nativeMetric",undefined\)/);
  assert.match(stats,/spec.kind===row.kind/);
  assert.match(stats,/data-dragging=\{dragging\("metric",row.key\)\}/);
  assert.match(statsCss,/\.oh-ads-drag-ghost \{ position:fixed;.*pointer-events:none/);
  assert.doesNotMatch(stats,/saveScenario\(|uploadScenarioAsset\(|writeJson\(|localStorage/);
});

test("authored widget canvas and National view use the same geometry and reading components",()=>{
 const player=read("./stats.jsx"),card=read("./NationalTreasuryCard.jsx"),basic=read("./StatsSheetEditor.jsx");
 assert.match(canvas,/editStatsWidget\(s.base,sections,base.id,patch\)/);
 assert.match(canvas,/s.layout===layout&&s.sections===sections\)\{if\(s.next\)change\(\(\)=>s.next\)/);
 assert.match(canvas,/onLayoutChange\(next===undefined\?undefined:validateStatsLayout\(next,sections\)\)/);
 assert.match(canvas,/data-valid=\{landing.valid\}/);
 assert.match(read("./StatsCanvasTile.jsx"),/aria-label=\{uiString\("Resize widget"\)\}/);
 assert.match(canvas,/StatsWidgetReading stat=\{row\}/);
 assert.match(player,/if \(definition.layout\) return/);
 assert.match(player,/<StatsWidgetGrid section=\{section\} widgets=\{widgets\}/);
 assert.match(player,/visibleKeys.has\(widget.metricKey\)/);
 assert.match(player,/activeTreasurySection===section.key&&<NationalTreasuryCard/);
 assert.match(player,/<StatsWidgetGrid section=\{section\}[\s\S]*?\{treasuryDetails\(section\)\}/);
 assert.doesNotMatch(card,/showModal|createPortal|<dialog/);
 assert.match(card,/layoutWidget && widget\) return <StatsWidgetReading/);
 assert.match(grid,/gridStyle|statsWidgetGridStyle/);
 assert.match(basic,/layout: structuredClone\(definition.layout\)/);
 assert.doesNotMatch(drawer,/<StatsSheetEditor/);
 assert.match(drawer,/adoptSavedStats\(definition\)/);
 assert.match(statsCss,/\.oh-ad-main\[data-stats-workspace\]/);
});

test("creative workspace separates connections, disables misleading built-in mock editing and wires layer gestures",()=>{
 assert.match(stats,/custom&&mode==="connections"/);
 assert.match(stats,/custom&&mode==="layout"/);
 assert.match(stats,/Restore built-in statistics/);
 assert.match(stats,/onChange\(lastCustom\|\|customizeStats\(\)\)/);
 assert.match(stats,/onSectionOrder=\{\(next,layout\)=>/);
 assert.match(canvas,/moveCanvasLayer\(s.base,s.sections,s.id,group,id\|\|null,after\)/);
 assert.match(canvas,/artboardLayout=landing\?\.layout\?\?layerDrag\?\.layout\?\?effective/);
 assert.match(canvas,/s.layout!==layout\|\|s.sections!==sections/);
 assert.match(canvas,/editorHistory/);
 assert.match(designer,/replayDesignerEdit\(history,undo/);
 assert.match(canvas,/zoom:scale/);
 assert.match(canvas,/r.width\/grid.offsetWidth/);
 assert.match(canvas,/motionReduced\("interface"\)/);
});

test("composition mode choices belong to the designer session and survive workspace navigation",()=>{
  assert.match(designer,/compositionModes=useRef\(new Map\(\)\)/);
  assert.match(designer,/rememberCompositionModes\(compositionModes.current,statsValue,next\)/);
  assert.match(designer,/rememberCompositionModes\(compositionModes.current,statsValue,result.value\)/);
  assert.match(designer,/compositionForMode=\{compositionForMode\}/);
  assert.match(stats,/setConfig\(compositionForMode\(row,e.target.value\)\)/);
  assert.match(stats,/<CompositionFields[^>]*compositionForMode=\{compositionForMode\}/);
});

test("Overview reuses existing asset, bundle, community, music and language authoring paths",()=>{
  assert.match(drawer,/onCoverSelect=\{event => onFileSelect\("cover", event\)\}/);
  assert.match(drawer,/onCoverReset=\{\(\) => onClearAsset\("cover"\)\}/);
  assert.match(designer,/onExportBundle\("zip"\)/);
  assert.match(designer,/onExportBundle\("json"\)/);
  assert.match(designer,/disabled=\{operationBusy\|\|dirty\} onClick=\{\(\)=>onExportBundle/);
  assert.match(designer,/<ScenarioMusicPanel music=\{form.music\}/);
  assert.match(designer,/<ScenarioLanguagesPanel key=\{details\?\.scenario\?\.id\}/);
  assert.match(designer,/\{communityCard\}/);
  assert.match(drawer,/<ScenarioCommunityCard/);
  assert.match(designer,/onClick=\{\(\)=>attemptNavigation\((?:async )?\(\)=>\{if\((?:await )?discardBaselineScratch\(\)\)latestMapOpen\.current\(\);\}\)\}/);
  assert.match(drawer,/designerBaselineInputRef.current/);
});
test("both editors use the same starting-condition controls and keep funding distinct",()=>{
  const shared=read("./ScenarioStartingConditions.jsx");
  assert.match(drawer,/<ScenarioStartingConditions formState=\{formState\}/);
  const start=read("./StartingConditionsWorkspace.jsx");
  assert.match(designer,/<StartingConditionsWorkspace form=\{form\}[^\n]*onChange=\{recordField\}/);
  assert.match(start,/<ScenarioStartingConditions formState=\{form\}[^\n]*includeProjectFunding=\{false\}/);
  assert.match(start,/onChange\("country",option.code\)/);
  assert.match(start,/resolvePolityFlag\(\{polity:/);
  assert.match(shared,/countryPresentation\?<>{countryPresentation}/);
  assert.match(shared,/isOfferedCountry\(formState.country, countryOptions\)/);
  assert.match(shared,/includeProjectFunding = kind === "scenario"/);
  assert.match(shared,/ECONOMIC_DISPLAY_CURRENCIES.map/);
  assert.match(shared,/value="nonmonetary"/);
  assert.match(designer,/recordField\("startingTimelineText",next\)/);
});
test("translation generation owns a bounded operation and cannot mutate an unmounted authoring session",()=>{
  const lang=read("./ScenarioLanguagesPanel.jsx");
  assert.match(lang,/stopRef.current = null;\s*if \(controller\) \{\s*controller.abort\(\)/);
  assert.match(lang,/if \(stopRef.current !== controller \|\| controller.signal.aborted\) return;/);
  assert.match(lang,/finally \{\s*if \(stopRef.current === controller\)/);
  assert.match(lang,/<fieldset disabled=\{Boolean\(run\)\}/);
  assert.match(designer,/updateDomainLock\("languages",running\)/);
  assert.match(designer,/if\(operationBusy\|\|operationRef.current\)return/);
  assert.match(designer,/latestForm.current=\{\.\.\.latestForm.current,\[key\]:next\}/);
  assert.match(drawer,/isBusy \|\| designerOperationRef.current/);
});

test("Overview, World and Statistics use a single Designer mode bar",()=>{
  const modebar=read("./DesignerModeBar.jsx");
  const stats=read("./AdvancedStatsWorkspace.jsx");
  assert.match(designer,/<DesignerModeBar>/);
  assert.match(stats,/<DesignerModeBar className=/);
  assert.match(modebar,/oh-ad-modebar/);
  assert.match(modebar,/oh-ad-workspace-tabs/);
  assert.match(designer,/oh-ad-main-column/);
  const context=read("./HistoricalContextWorkspace.jsx");
  assert.match(designer,/<HistoricalContextWorkspace[^>]*onChange=\{next=>recordField\("startingTimelineText",next\)\}/);
  assert.match(context,/className="oh-context-workbench"/);
  const editor=read("./DesignerDocumentEditor.jsx");
  assert.match(context,/<DesignerDocumentEditor[^>]*text=\{text\}/);
  assert.match(editor,/<textarea ref=\{editor\} hidden=\{reading\}[^>]*value=\{text\}/);
  assert.match(editor,/editorHistory\?\.replay\(true\)/);
  assert.match(editor,/editorHistory\?\.replay\(false\)/);
  assert.match(read("./DesignerRulesAIWorkspace.jsx"),/<DesignerDocumentEditor[^>]*text=\{current\}/);
  assert.match(designer,/page.key==="simulation"&&<WorkspaceTabs tabs=\{simulationGroups\(\)/);
  assert.match(designer,/e.key==="Escape"&&contextFocused/);
});

test("parity controls share the native scenario persistence paths",()=>{
 const presentation=read("./DesignerScenarioPresentation.jsx");
 for(const key of ["cover","cities","countries","regions","colors"])assert.ok(presentation.includes('"'+key+'"'),key);
 for(const key of ["labelFont","labelTextColor","labelHaloColor"])assert.ok(presentation.includes(key),key);
 assert.match(designer,/onAllowedUnitTypesChange=\{next=>recordField\("allowedUnitTypes",next\)\}/);
 assert.match(drawer,/onAssetSelect=\{onFileSelect\}/);
 assert.match(drawer,/onAssetReset=\{onClearAsset\}/);
 assert.match(drawer,/return await handleSave\(\) === true/);
 assert.match(drawer,/formDiffers\(editorStats, editorStatsSavedRef.current\)/);
 assert.match(drawer,/openScenarioEditor\(id,\{initialTab:"sharing"\}\)/);
 assert.doesNotMatch(drawer,/<ScenarioUnitTypes|<ScenarioWarSettings|<ScenarioFrontsPanel/);
});

test("application settings shares the library launcher without exiting or resetting the designer",()=>{
 const main=read("./main.jsx"),settings=read("./settings.jsx");
 assert.match(main,/<LibraryTopBar settingsOpen=\{isSettingsOpen\} onOpenSettings=/);
 assert.match(drawer,/onOpenSettings=\{onOpenSettings\} settingsOpen=\{settingsOpen\}/);
 assert.match(designer,/className="oh-ad-back oh-ad-settings"[^>]*onClick=\{onOpenSettings\}/);
 assert.match(designer,/inert=\{settingsOpen\|\|debugOpen\|\|undefined\}/);
 assert.match(designer,/if\(settingsOpen\|\|debugOpen\|\|e.defaultPrevented/);
 assert.match(settings,/useBackToClose\(Boolean\(activeSettingsSection\)&&scope!=="app", backToMenu\)/);
});

test("AI debug console is reachable from menu and designer without creating a second console or resetting the editor",()=>{
 const main=read("./main.jsx"),console=read("./debugConsole.jsx");
 assert.equal((main.match(/<LazyDebugConsole /g)||[]).length,1);
 assert.match(main,/onOpenDebugConsole=\{openDebugConsole\}/);
 assert.match(main,/allowWorldExport=\{gameEntered&&!mainMenuOpen&&!hasNoGames\}/);
 // Not on the menu rail since 2026-12-07; a phone's menu actions and the designer still open it.
 assert.match(drawer,/<button className="oh-tap-row" onClick=\{onOpenDebugConsole\}/);
 assert.match(drawer,/<AdvancedScenarioDesigner[^>]*onOpenDebugConsole=\{onOpenDebugConsole\} debugOpen=\{debugOpen\}/);
 assert.match(designer,/onClick=\{onOpenDebugConsole\}/);
 assert.match(designer,/inert=\{settingsOpen\|\|debugOpen\|\|undefined\}/);
 assert.match(console,/zIndex: 10070/);
 assert.match(console,/allowWorldExport&&<button[^>]*onClick=\{handleExportWorld\}/);
 assert.match(console,/event.key==="Escape"/);
});
