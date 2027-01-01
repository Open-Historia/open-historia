/*! Open Historia - Advanced Scenario Designer workspace. */
import ColorPicker from "../../runtime/ColorPicker.jsx";
import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import ScenarioMusicPanel from "./ScenarioMusicPanel.jsx";
import {DesignerAssets,DesignerMapAppearance} from "./DesignerScenarioPresentation.jsx";
import ScenarioLanguagesPanel from "./ScenarioLanguagesPanel.jsx";
import StartingConditionsWorkspace from "./StartingConditionsWorkspace.jsx";
import PrehistoryPanel from "./PrehistoryPanel.jsx";
import HistoricalContextWorkspace from "./HistoricalContextWorkspace.jsx";
import ScriptedEventsEditor from "./ScriptedEventsEditor.jsx";
import DesignerModeBar from "./DesignerModeBar.jsx";
import PoliticalWorldAuthoringPanel from "./PoliticalWorldAuthoringPanel.jsx";
import InstitutionAuthoringPanel from "./InstitutionAuthoringPanel.jsx";
import DiplomaticRelationsAuthoringPanel from "./DiplomaticRelationsAuthoringPanel.jsx";
import { patchScenarioFeatureDraft } from "./scriptedEventAuthoring.js";
import { normalizeFeatureSettings, normalizeScriptedEvents } from "../../runtime/gameFeatures.js";
import { POLITICAL_WORLD_CAPABILITY,politicalWorldCapability } from "../../runtime/politicalWorldCapability.js";
import { pendingStartingHistoryContext } from "./designerWorldContext.js";
import { SCENARIO_LICENSE_URL } from "../../runtime/scenarioLicense.js";
import { acceptFor } from "../../runtime/fileAccept.js";
import { DESIGNER_WORKSPACES as WORKSPACES, designerNavigationAllowed } from "./designerWorkspaces.js";
import AdvancedStatsWorkspace from "./AdvancedStatsWorkspace.jsx";
import DesignerMilitaryForces from "./DesignerMilitaryForces.jsx";
import DesignerWarfareRules from "./DesignerWarfareRules.jsx";
import DesignerUnitTypes from "./DesignerUnitTypes.jsx";
import DesignerStartingFronts from "./DesignerStartingFronts.jsx";
import DesignerDeployment from "./DesignerDeployment.jsx";
import DesignerMilitaryGeneration from "./DesignerMilitaryGeneration.jsx";
import DesignerTryIt from "./DesignerTryIt.jsx";
import DesignerSimulationWorkspace from "./DesignerSimulationWorkspace.jsx";
import {simulationGroups} from "./designerSimulation.js";
import DesignerRulesAIWorkspace from "./DesignerRulesAIWorkspace.jsx";
import {startingStatBaselineIssue} from "../../runtime/scenarioStatBaselines.js";
import { statsDraftSaveIssue, rememberCompositionModes, compositionModeDraft } from "./advancedStatsDraft.js";
import { uiString } from "../../runtime/translator.js";
import { confirmDialog } from "../../runtime/uiDialog.js";
import {useBackToClose} from "../../runtime/backToClose.js";
import { initialDesignerHistory,recordDesignerEdit,replayDesignerEdit,designerShortcut,isDesignerTextInput,readDesignerRedoPreference,writeDesignerRedoPreference } from "./designerEditHistory.js";
import "./advancedScenarioDesigner.css";

// A scenario's own achievements, each with a program built with blocks
// (ScenarioAchievementsPanel.jsx): a chunk of its own, since Blockly comes with it.
const ScenarioAchievementsPanel = lazy(() => import("./ScenarioAchievementsPanel.jsx"));
// A scenario's own mods (ScenarioModsPanel.jsx), made with the mod editor.
const ScenarioModsPanel = lazy(() => import("./ScenarioModsPanel.jsx"));
const PoliticalWorldGenerationPanel=lazy(()=>import("./PoliticalWorldGenerationPanel.jsx"));

// Navigation is local presentation state. All editable scenario data belongs
// to the enclosing Scenario Editor draft, including the existing Stats asset.


const Field = ({ label, value, onChange, multiline = false, wide = false }) => (
  <label className={["oh-ad-field", wide && "oh-ad-wide"].filter(Boolean).join(" ")}>
    <span>{label}</span>
    {multiline ? <textarea value={value ?? ""} onChange={e => onChange(e.target.value)} rows={5} />
      : <input value={value ?? ""} onChange={e => onChange(e.target.value)} />}
  </label>
);

const ScenarioWorkspace = ({ form, change, coverUrl, onNavigate, statsCount, Icon, coverControls }) => {
  const field = (key, label, options = {}) => <Field label={label} value={form[key]} onChange={value => change(key, value)} {...options} />;
  return <div className="oh-ad-overview">
    <section className="oh-ad-intro">
      <div className="oh-ad-kicker">Scenario workspace</div>
      <h1>{form.name || uiString("Untitled scenario")}</h1>
      <p>Shape the identity of your scenario and decide how players encounter its world.</p>
    </section>
    <div className="oh-ad-overview-grid">
      <div className="oh-ad-stack">
        <section className="oh-ad-card">
          <header><div><h2>Scenario identity</h2><p>Presentation in the scenario library.</p></div><Icon kind="overview" size={21}/></header>
          <div className="oh-ad-fields">
            {field("name", uiString("Name"), { wide: true })}
            {field("eyebrow", uiString("Eyebrow"))}
            <label className="oh-ad-field"><span>Accent</span><div className="oh-ad-color"><ColorPicker value={form.accentColor} onChange={nextColor => change("accentColor", nextColor)}/><code data-no-translate>{form.accentColor}</code></div></label>
            {field("subtitle", uiString("Subtitle"), { wide: true })}
            {field("description", uiString("Description"), { multiline: true, wide: true })}
          </div>
        </section>
        <section className="oh-ad-card">
          <header><div><h2>Opening presentation</h2><p>The headline and introduction displayed to players.</p></div></header>
          <div className="oh-ad-fields">
            {field("heroTitle", uiString("Hero Title"), { wide: true })}
            {field("heroSubtitle", uiString("Hero Subtitle"), { multiline: true, wide: true })}
          </div>
        </section>
      </div>
      <aside className="oh-ad-stack">
        <section className="oh-ad-card oh-ad-preview-card">
          <header><div><h2>Library preview</h2><p>Illustrative card preview</p></div></header>
          <div className="oh-ad-cover" style={{ "--oh-ad-scenario-accent": form.accentColor }}>
            {coverUrl && <img src={coverUrl} alt="" />}
            <div className="oh-ad-cover-copy">
              <small>{form.eyebrow}</small><h3>{form.name || uiString("Untitled scenario")}</h3><p>{form.subtitle}</p>
            </div>
          </div>
          {form.description && <p className="oh-ad-preview-description">{form.description}</p>}
          {coverControls}
        </section>
        <section className="oh-ad-card">
          <header><div><h2>Scenario at a glance</h2><p>Current draft settings</p></div></header>
          <dl className="oh-ad-facts">
            <div><dt>Start date</dt><dd>{form.gameDate || "\u2014"}</dd></div>
            <div><dt>Player Country</dt><dd>{form.country || "\u2014"}</dd></div>
            <div><dt>Language</dt><dd>{form.language || "\u2014"}</dd></div>
            <div><dt>Statistics</dt><dd>{statsCount ?? "\u2014"}</dd></div>
          </dl>
          <button type="button" className="oh-ad-link" onClick={() => onNavigate("stats")}>Open Statistics <span aria-hidden="true">&#8594;</span></button>
        </section>
      </aside>
    </div>
  </div>;
};

const WorkspaceTabs = ({ tabs, value, onChange, disabled }) => <DesignerModeBar>
  {tabs.map(([key, label]) => <button key={key} type="button" disabled={disabled} aria-pressed={value === key} onClick={() => onChange(key)}>{uiString(label)}</button>)}
</DesignerModeBar>;

const ScriptedWorldWorkspace=({form,details,onChange,styles,busy,onPickerChange})=>{
 const effective=normalizeFeatureSettings(form.features).worldDirection;
 const raw=form.features?.worldDirection?.scriptedEvents;
 const events=Array.isArray(raw)?raw:normalizeScriptedEvents(raw??effective.scriptedEvents);
 const patch=fields=>onChange(patchScenarioFeatureDraft(form.features,"worldDirection",fields));
 return <fieldset disabled={busy} className="oh-ad-world-fieldset oh-world-timeline-fieldset">
  <ScriptedEventsEditor inline value={events} world={details?.data?.world??{}} scenarioId={details?.scenario?.id??""} styles={{...styles,fieldLabelStyle:{display:"block",color:"var(--oh-grey-muted)",fontSize:".73rem",fontWeight:700,marginBottom:".35rem"}}} onChange={next=>patch({scriptedEvents:next})} onManagerOpenChange={onPickerChange} worldDirectionEnabled={effective.enabled} onWorldDirectionChange={enabled=>patch({enabled})}/>
 </fieldset>;
};

export default function AdvancedScenarioDesigner({ initialOverviewTab="general",form, change, coverUrl, statsValue, onStatsChange, statsFailed, busy, dirty, saveBlocked, error, onSave, onReturn, onOpenSettings, settingsOpen=false, onOpenDebugConsole, debugOpen=false, Icon,
  details, onDetailsChange, savedForm, countryOptions, formColumns, fieldStyles, coverAccept, onCoverSelect, onCoverReset, onAssetSelect, onAssetReset, onExportBundle, communityCard, onSuggestChanges, onDelete, onOpenMapEditor, operationRef, baselineInputRef }) {
  const settingsLauncher=useRef(null),restoreSettingsFocus=useRef(false);
  useEffect(()=>{
    if(settingsOpen){restoreSettingsFocus.current=true;return;}
    if(restoreSettingsFocus.current){restoreSettingsFocus.current=false;settingsLauncher.current?.focus({preventScroll:true});}
  },[settingsOpen]);
  const [pageKey, setPageKey] = useState("scenario");
  const [statsInitialMode,setStatsInitialMode]=useState("layout");
  const [contextFocus,setContextFocus]=useState(false);
  const [simulationTab,setSimulationTab]=useState("world");
  const [militaryTab,setMilitaryTab]=useState("forces");
  const [overviewTab,setOverviewTab]=useState(initialOverviewTab),[worldTab,setWorldTab]=useState("start");
  const [politicsTab,setPoliticsTab]=useState("politicalWorld"),[diplomacyTab,setDiplomacyTab]=useState("relations");
  const [politicsFocus,setPoliticsFocus]=useState(""),[generationVisited,setGenerationVisited]=useState(false);
  const [politicsDomain,setPoliticsDomain]=useState({busy:false,dirty:false});
  const politicalNavigation=useRef(null);
  const pendingNavigation=useRef(null);
  const [reviewNumber,setReviewNumber]=useState(0);
  const setApprovedPoliticalNavigation=action=>{
    pendingNavigation.current=action;
    setReviewNumber(number=>number+1);
  };
  const latestMapOpen=useRef(onOpenMapEditor);
  useLayoutEffect(()=>{latestMapOpen.current=onOpenMapEditor;},[onOpenMapEditor]);
  const [languagesVisited,setLanguagesVisited]=useState(() => initialOverviewTab === "languages"),[languageRunning,setLanguageRunning]=useState(false);
  const coverInput=useRef(null);
  const domainLocksRef=useRef({languages:false,history:false,scripted:false,politics:false});
  useLayoutEffect(()=>()=>{if(operationRef)operationRef.current=false;},[operationRef]);
  const updateDomainLock=useCallback((domain,locked)=>{
    domainLocksRef.current[domain]=Boolean(locked);
    if(operationRef)operationRef.current=Object.values(domainLocksRef.current).some(Boolean);
  },[operationRef]);
  const handleLanguageRun=useCallback(running=>{
    updateDomainLock("languages",running);
    setLanguageRunning(running);
  },[updateDomainLock]);
  const [historyDomain,setHistoryDomain]=useState({busy:false,dirty:false});
  const [scriptedManagerOpen,setScriptedManagerOpen]=useState(false);
  const [baselineScratch,setBaselineScratch]=useState({});
  const hasBaselineScratch=Object.keys(baselineScratch).length>0;
  useLayoutEffect(()=>{if(baselineInputRef)baselineInputRef.current=hasBaselineScratch;return()=>{if(baselineInputRef)baselineInputRef.current=false;};},[baselineInputRef,hasBaselineScratch]);
  const discardBaselineScratch=async ()=>{if(!hasBaselineScratch)return true;if(!(await confirmDialog(uiString("Discard changes"))))return false;setBaselineScratch({});return true;};
  const handleHistoryDomain=useCallback(next=>{
    updateDomainLock("history",next.busy||next.dirty);
    setHistoryDomain(old=>old.busy===next.busy&&old.dirty===next.dirty?old:next);
  },[updateDomainLock]);
  const handleScriptedManager=useCallback(open=>{
    updateDomainLock("scripted",open);
    setScriptedManagerOpen(open);
  },[updateDomainLock]);
  const handlePoliticsDomain=useCallback(next=>{
    updateDomainLock("politics",next.busy||next.dirty);
    setPoliticsDomain(old=>old.busy===next.busy&&old.dirty===next.dirty&&old.operation===next.operation?old:next);
  },[updateDomainLock]);
  const operationBusy=busy||languageRunning||historyDomain.busy||historyDomain.dirty||scriptedManagerOpen||politicsDomain.busy||politicsDomain.dirty;
  const pendingHistoryContext=pendingStartingHistoryContext(form,savedForm);
  const canReviewPoliticalDraft=(pageKey==="politics"&&["politicalWorld","institutions","generation"].includes(politicsTab)||pageKey==="military"&&["forces","fronts","deployment"].includes(militaryTab))&&politicsDomain.dirty&&!politicsDomain.busy&&!busy&&!languageRunning&&!historyDomain.busy&&!historyDomain.dirty&&!scriptedManagerOpen;
  const navigationDisabled=operationBusy&&!canReviewPoliticalDraft;
  const attemptNavigation=action=>{
    if(designerNavigationAllowed(busy,operationRef.current)){action();return;}
    if(canReviewPoliticalDraft)politicalNavigation.current?.request(()=>setApprovedPoliticalNavigation(action));
  };
  useEffect(()=>{
    const approvedPoliticalNavigation=pendingNavigation.current;
    if(!approvedPoliticalNavigation||operationBusy||operationRef.current)return;
    pendingNavigation.current=null;
    approvedPoliticalNavigation();
  },[reviewNumber,operationBusy,operationRef]);
  const navigate=key=>{if(key!==pageKey)attemptNavigation(()=>{setContextFocus(false);if(key==="stats")setStatsInitialMode("layout");setPageKey(key);});};
  const openStartingStatistics=()=>attemptNavigation(()=>{setStatsInitialMode("baselines");setPageKey("stats");});
  const returnToEditor=()=>attemptNavigation(async ()=>{if(await discardBaselineScratch())onReturn({discardedBaselineScratch:true});});
  const openMilitaryMap=intent=>attemptNavigation(async ()=>{if(await discardBaselineScratch())latestMapOpen.current(intent);});
  useBackToClose(hasBaselineScratch,()=>{returnToEditor();return false;});
  useBackToClose(Boolean((pageKey==="politics"&&["politicalWorld","institutions","generation"].includes(politicsTab)||pageKey==="military"&&["forces","fronts","deployment"].includes(militaryTab))&&politicsDomain.dirty),()=>{returnToEditor();return false;});
  const [history,setHistory]=useState(initialDesignerHistory),[preferences,setPreferences]=useState(false),[redoMode,setRedoMode]=useState(readDesignerRedoPreference);
  const [styleClipboard,setStyleClipboard]=useState(null);
  const clipboardRef=useRef(null),typing=useRef(null),saveButton=useRef(null),compositionModes=useRef(new Map());
  const compositionForMode=(row,mode)=>compositionModeDraft(row.composition,mode,compositionModes.current.get(row.key));
  const recordStats=next=>{
    if(busy||statsFailed)return false;
    typing.current=null;
    setHistory(h=>recordDesignerEdit(h,{kind:"stats",before:statsValue,after:next}));
    rememberCompositionModes(compositionModes.current,statsValue,next);
    onStatsChange(next);return true;
  };
  // Progress callbacks may arrive between renders. Record against the latest
  // accepted draft, not the form captured when a translation run began.
  const latestForm=useRef(form);
  useLayoutEffect(()=>{latestForm.current=form;},[form]);
  const recordField=(key,next,{discrete=false}={})=>{
    if(busy)return;
    const before=latestForm.current[key];
    latestForm.current={...latestForm.current,[key]:next};
    const coalesce=!discrete&&typeof next==="string"&&typing.current===key;
    typing.current=!discrete&&typeof next==="string"?key:null;
    setHistory(h=>recordDesignerEdit(h,{kind:"field",key,before,after:next},coalesce));
    change(key,next);
  };
  const replay=undo=>{
    if(operationBusy||operationRef.current)return;
    const result=replayDesignerEdit(history,undo,entry=>entry.kind==="stats"?statsValue:form[entry.key]);
    if(!result)return;
    typing.current=null;
    if(result.entry.kind==="stats"){if(statsFailed)return;rememberCompositionModes(compositionModes.current,statsValue,result.value);onStatsChange(result.value);}
    else change(result.entry.key,result.value);
    setHistory(result.history);
  };
  const editorHistory={canUndo:history.past.length>0,canRedo:history.future.length>0,replay};
  const focus = useRef(null);
  const scroll = useRef(null);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [pageKey]);
  useEffect(() => { focus.current?.focus(); }, []);
  const chooseWorld=key=>{if(designerNavigationAllowed(busy,operationRef.current)){setContextFocus(false);setWorldTab(key);}};
  const chooseOverview=key=>{
    if(!designerNavigationAllowed(busy,operationRef.current))return;
    if(key==="languages")setLanguagesVisited(true);
    setOverviewTab(key);
  };
  const chooseMilitary=key=>{if(key!==militaryTab)attemptNavigation(()=>setMilitaryTab(key));};
  const choosePolitics=key=>{
    if(key===politicsTab)return;
    attemptNavigation(()=>{
      if(key==="generation")setGenerationVisited(true);
      setPoliticsTab(key);
    });
  };
  const openPoliticsHistory=()=>{
    if(!designerNavigationAllowed(busy,operationRef.current))return;
    setWorldTab("history");navigate("world");
  };
  const chooseDiplomacy=key=>{
    if(!designerNavigationAllowed(busy,operationRef.current))return;
    setDiplomacyTab(key);
  };
  const openDiplomacy=key=>attemptNavigation(()=>{setPoliticsFocus(key);setDiplomacyTab("relations");setPoliticsTab("diplomacy");});
  const reviewPoliticalProfile=key=>attemptNavigation(()=>{setPoliticsFocus(key);setPoliticsTab("politicalWorld");});
  const page = WORKSPACES.find(item => item.key === pageKey) ?? WORKSPACES[0];
  const worldCapability=politicalWorldCapability(details?.data?.world??{},{polityCount:Array.isArray(details?.data?.world?.ownerCodes)?details.data.world.ownerCodes.length:0});
  const politicsStatus=worldCapability.status===POLITICAL_WORLD_CAPABILITY.ABSENT?"No world":worldCapability.status===POLITICAL_WORLD_CAPABILITY.SPARSE?"Partial":null;
  const statsSaveIssue = hasBaselineScratch ? "Review invalid baseline readings before saving." : statsFailed ? "" : statsDraftSaveIssue(statsValue)||startingStatBaselineIssue(form.startingStatBaselines,details?.data?.world??{},statsValue);
  const militarySaveDisabled=operationBusy||saveBlocked||Boolean(statsSaveIssue)||!dirty;
  const statsCount = statsFailed ? null : (statsValue?.sections ?? []).reduce((n, section) => n + (section.stats?.length ?? 0), 0);
  const contextFocused=(page.key==="world"&&worldTab==="context"||page.key==="prompts")&&contextFocus;
  return <div className="oh-ad-shell" data-context-focus={contextFocused||undefined} role="dialog" inert={settingsOpen||debugOpen||undefined} aria-modal={settingsOpen||debugOpen?undefined:true} aria-label={uiString("Scenario Designer")} onBlurCapture={()=>{typing.current=null;}} onKeyDown={e => {
    // Portal managers own their own keyboard events, including Escape.
    if(settingsOpen||debugOpen||e.defaultPrevented||!e.currentTarget.contains(e.target))return;
    if(e.key==="Escape"&&preferences){e.stopPropagation();setPreferences(false);return;}
    if(e.key==="Escape"&&contextFocused&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();setContextFocus(false);return;}
    const shortcut=designerShortcut(e,redoMode);
    if(shortcut==="undo"||shortcut==="redo"){e.preventDefault();e.stopPropagation();replay(shortcut==="undo");return;}
    if(shortcut==="save"){e.preventDefault();e.stopPropagation();if(canReviewPoliticalDraft){politicalNavigation.current?.save();return;}if(operationRef.current)return;if(isDesignerTextInput(e.target)){e.target.blur();requestAnimationFrame(()=>saveButton.current?.click());}else saveButton.current?.click();return;}
    if(shortcut==="help"){e.preventDefault();e.stopPropagation();setPreferences(true);return;}
    if (shortcut === "escape") { e.preventDefault();e.stopPropagation(); returnToEditor(); }
  }}>
    <header className="oh-ad-top">
      <button ref={focus} className="oh-ad-back" type="button" disabled={navigationDisabled} onClick={returnToEditor}><span aria-hidden="true">&#8592;</span> Scenarios</button>
      <div className="oh-ad-brand"><span>{uiString("Scenario Designer")}{(page.key==="stats"||page.key==="politics"||page.key==="military")&&<><span className="oh-ad-brand-separator" aria-hidden="true"> / </span><span className="oh-ad-brand-workspace">{uiString(page.key==="politics"?"Politics":page.key==="military"?"Military":"National statistics")}</span></>}</span><small>{form.name}</small></div>
      <div className="oh-ad-top-actions"><span className="oh-ad-status" data-politics-dirty={politicsDomain.dirty||undefined} data-validation={Boolean(statsSaveIssue)||undefined} role={statsSaveIssue?"alert":undefined} tabIndex={statsSaveIssue?0:undefined} title={statsSaveIssue?uiString(statsSaveIssue):undefined}>{statsSaveIssue?uiString(statsSaveIssue):languageRunning ? uiString("Generating translations") : historyDomain.busy ? uiString("Working on starting history") : historyDomain.dirty ? uiString("Unsaved starting history") : politicsDomain.busy ? uiString(politicsDomain.operation==="generating"?"Generating\u2026":"Saving...") : politicsDomain.dirty ? uiString("Unsaved changes") : (dirty||hasBaselineScratch) ? uiString("Unsaved changes") : uiString("No unsaved changes")}</span>{typeof onOpenDebugConsole==="function"&&<button type="button" className="oh-ad-back oh-ad-settings" aria-label={uiString("AI debug console")} title={uiString("AI debug console")} onClick={onOpenDebugConsole}><span aria-hidden="true">{"\u25c8"}</span> {uiString("AI debug console")}</button>}{typeof onOpenSettings==="function"&&<button ref={settingsLauncher} type="button" className="oh-ad-back oh-ad-settings" aria-label={uiString("Settings")} onClick={onOpenSettings}><span aria-hidden="true">&#9881;</span> {uiString("Settings")}</button>}<button ref={saveButton} type="button" className="oh-ad-primary" disabled={operationBusy || saveBlocked || Boolean(statsSaveIssue) || !dirty} onClick={onSave}>{busy ? uiString("Saving...") : uiString("Save")}</button></div>
    </header>
    <div className="oh-ad-body">
      <nav aria-label={uiString("Designer workspaces")} className="oh-ad-nav">
        {WORKSPACES.map((item,index) => <React.Fragment key={item.key}>
          {(index===0||WORKSPACES[index-1].group!==item.group)&&<div className="oh-ad-kicker">{uiString(item.group)}</div>}
          <button type="button" disabled={navigationDisabled} aria-current={page.key === item.key ? "page" : undefined} onClick={() => navigate(item.key)}>
            <Icon kind={item.icon === "scenario" ? "overview" : item.icon} size={18}/><span>{uiString(item.label)}</span>{item.key==="politics"&&politicsStatus&&<small className="oh-ad-nav-status">{uiString(politicsStatus)}</small>}
          </button>
        </React.Fragment>)}
        <button type="button" className="oh-ad-map-link" disabled={navigationDisabled} onClick={()=>attemptNavigation(async ()=>{if(await discardBaselineScratch())latestMapOpen.current();})}><Icon kind="world" size={18}/>{uiString("Open Map Editor")}</button>
        {onSuggestChanges&&<button type="button" className="oh-ad-map-link" disabled={operationBusy||saveBlocked||Boolean(statsSaveIssue)} onClick={()=>attemptNavigation(onSuggestChanges)}>{uiString("Suggest changes")}</button>}
        <button className="oh-ad-preferences-launch" type="button" aria-expanded={preferences} onClick={()=>setPreferences(v=>!v)}><span aria-hidden="true">&#9881;</span><span>Editor preferences</span></button>
      </nav>
      <div className="oh-ad-main-column">
      {page.key==="scenario"&&<WorkspaceTabs tabs={[["general","General"],["assets","Assets"],["music","Music"],["languages","Languages"],["achievements","Achievements"],["mods","Mods"],["sharing","Community & Sharing"]]} value={overviewTab} onChange={chooseOverview} disabled={operationBusy}/>}
      {page.key==="world"&&<WorkspaceTabs tabs={[["start","Starting conditions"],["context","Historical context"],["history","Pre-history"],["scripted","Scripted events"],["appearance","Map appearance"]]} value={worldTab} onChange={chooseWorld} disabled={operationBusy}/>}
      {page.key==="politics"&&<WorkspaceTabs tabs={[["politicalWorld","Political World"],["institutions","Institutions"],["diplomacy","Diplomacy"],["generation","Generation"]]} value={politicsTab} onChange={choosePolitics} disabled={navigationDisabled}/>}
      {page.key==="military"&&<WorkspaceTabs tabs={[["forces","Countries"],["rules","Rules"],["types","Unit types"],["fronts","Fronts"],["deployment","Order of battle"],["generation","Generation"],["try","Try it"]]} value={militaryTab} onChange={chooseMilitary} disabled={navigationDisabled}/>}
      {page.key==="simulation"&&<WorkspaceTabs tabs={simulationGroups().map(group=>[group.id,group.title])} value={simulationTab} onChange={key=>attemptNavigation(()=>setSimulationTab(key))} disabled={operationBusy}/>}
      <main ref={scroll} className="oh-ad-main" data-politics-workspace={page.key==="politics"||page.key==="military"||undefined} data-stats-workspace={page.key === "stats" || undefined} data-simulation-workspace={page.key==="simulation"||undefined} data-rules-workspace={page.key==="prompts"||undefined} data-world-start={page.key==="world"&&worldTab==="start"||undefined} data-world-context={page.key==="world"&&worldTab==="context"||undefined} data-world-timeline={page.key==="world"&&(worldTab==="scripted"||worldTab==="history"&&!pendingHistoryContext.length)||undefined}>
        {preferences&&<section className="oh-ad-preferences oh-ad-card"><header><h2>Editor preferences</h2><button type="button" onClick={()=>setPreferences(false)} aria-label={uiString("Close")}>&#215;</button></header>
          <div><strong>{uiString("Undo")}</strong> <kbd data-no-translate>Ctrl+Z</kbd></div>
          <label><strong>{uiString("Redo")}</strong><select value={redoMode} onChange={e=>{setRedoMode(e.target.value);writeDesignerRedoPreference(e.target.value);}}><option value="both" data-no-translate>Ctrl+Shift+Z / Ctrl+Y</option><option value="shiftZ" data-no-translate>Ctrl+Shift+Z</option><option value="y" data-no-translate>Ctrl+Y</option></select></label>
          <div><strong>{uiString("Copy")}</strong> <kbd data-no-translate>Ctrl+C</kbd></div><div><strong>{uiString("Paste")}</strong> <kbd data-no-translate>Ctrl+V</kbd></div>
          {[["Cut","Ctrl+X"],["Delete","Delete"],["Duplicate","Ctrl+D"],["Save","Ctrl+S"],["Move widget","Arrow keys"],["Resize widget","Shift+Arrow"],["Lock position","Ctrl+L / L"],["Fit artboard","F"],["Zoom","+/-"],["Cancel or deselect","Esc"],["Keyboard shortcuts","?"]].map(([label,key])=><div key={label}><strong>{uiString(label)}</strong> <kbd data-no-translate>{key}</kbd></div>)}
        </section>}
        {error && <div role="alert" className="oh-ad-error">{error}</div>}
        {saveBlocked && <div role="alert" className="oh-ad-error">Review the existing prompt limits before saving.</div>}
        {page.key === "scenario" && <div className="oh-ad-overview">
          {overviewTab==="general" && <ScenarioWorkspace form={form} change={recordField} coverUrl={coverUrl} onNavigate={navigate} statsCount={statsCount} Icon={Icon}
            coverControls={<div className="oh-ad-stack oh-ad-cover-actions">
              <p>{details?.assetStatus?.cover ? uiString("Stored in this scenario.") : uiString("Using default/base asset")}</p>
              <div className="oh-ad-action-row">
                <button className="oh-ad-back" type="button" disabled={operationBusy} onClick={()=>coverInput.current?.click()}>{uiString("Upload")}</button>
                <button className="oh-ad-back" type="button" disabled={operationBusy||!details?.assetStatus?.cover} onClick={onCoverReset}>{uiString("Reset")}</button>
                <input type="file" hidden ref={coverInput} accept={acceptFor(coverAccept)} onChange={onCoverSelect}/>
              </div>
            </div>}/>}
          {overviewTab==="assets"&&<DesignerAssets details={details} coverUrl={coverUrl} busy={operationBusy} onSelect={onAssetSelect} onReset={onAssetReset}/>}
          {overviewTab==="sharing"&&<div className="oh-presentation"><header className="oh-presentation-heading"><h1>Community &amp; Sharing</h1><p>Manage community links, contributions and scenario exports.</p></header><div className="oh-ad-overview-grid"><fieldset disabled={operationBusy||Boolean(statsSaveIssue)} className="oh-designer-community">{communityCard}</fieldset><aside className="oh-ad-stack"><section className="oh-ad-card"><header><div><h2>Export &amp; sharing</h2><p>Share your scenario or keep a local backup.</p></div></header>
              <p><a href={SCENARIO_LICENSE_URL} target="_blank" rel="noopener noreferrer">{uiString("A scenario you post or share in any way is released under CC BY 4.0.")}</a></p>
              <p>{dirty ? uiString("Exports use the saved scenario. Save your changes first to include them.") : uiString("Exports use the saved scenario. The current saved version is ready to export.")}</p>
              <div className="oh-ad-action-row">
                <button type="button" className="oh-ad-back" disabled={operationBusy||dirty} onClick={()=>onExportBundle("zip")}>{uiString("Download .zip")}</button>
                <button type="button" className="oh-ad-back" disabled={operationBusy||dirty} onClick={()=>onExportBundle("json")}>{uiString("Download JSON")}</button>
              </div>
              </section>{details?.scenario?.canDelete&&<section className="oh-ad-card"><header><div><h2>Manage scenario</h2><p>Remove this scenario from the library.</p></div></header><button className="oh-ad-back oh-ad-danger" type="button" disabled={operationBusy} onClick={onDelete}>{uiString("Delete")}</button></section>}</aside></div></div>}
          {overviewTab==="music"&&<ScenarioMusicPanel music={form.music} onChange={next=>recordField("music",next)}/>}
          {/* Part of the form, like the music: Save writes them (libraryBar.jsx). */}
          {overviewTab==="achievements"&&<Suspense fallback={<div className="oh-ad-card">{uiString("Opening achievements…")}</div>}>
            <ScenarioAchievementsPanel countryOptions={countryOptions} details={details} formState={form} statsValue={statsValue}
              value={form.achievements??[]} onChange={next=>recordField("achievements",next,{discrete:true})}/>
          </Suspense>}
          {overviewTab==="mods"&&<Suspense fallback={<div className="oh-ad-card">{uiString("Opening mods…")}</div>}>
            <ScenarioModsPanel details={details} value={form.scenarioMods??[]} onChange={next=>recordField("scenarioMods",next,{discrete:true})}/>
          </Suspense>}
        </div>}
        {languagesVisited&&<div className="oh-ad-overview" hidden={page.key!=="scenario"||overviewTab!=="languages"}>
          <ScenarioLanguagesPanel key={details?.scenario?.id} details={details} formState={form} active={page.key==="scenario"&&overviewTab==="languages"}
            onChange={next=>recordField("languages",next)} onRunChange={handleLanguageRun}/>
        </div>}
        {page.key==="world"&&<div className="oh-ad-overview oh-ad-world" data-start={worldTab==="start"||undefined} data-context={worldTab==="context"||undefined} data-timeline={worldTab==="scripted"||worldTab==="history"&&!pendingHistoryContext.length||undefined}>
          {worldTab==="history"&&pendingHistoryContext.length>0&&<section className="oh-ad-intro"><div className="oh-ad-kicker">World</div><h1>{uiString(({start:"Starting conditions",context:"Historical context",history:"Pre-history",scripted:"Scripted events"})[worldTab])}</h1><p>{uiString(({start:"Define the conditions when a campaign begins.",context:"Set the historical briefing that informs the simulation.",history:"Build the timeline and canonical facts before the campaign begins.",scripted:"Author dated future events, conditions, chances and outcomes."})[worldTab])}</p></section>}
          {worldTab==="start"&&<StartingConditionsWorkspace form={form} details={details} countryOptions={countryOptions} onChange={recordField} styles={fieldStyles} busy={operationBusy} pendingContext={pendingHistoryContext} onOpenContext={()=>chooseWorld("context")} onOpenHistory={()=>chooseWorld("history")}/>}
          {worldTab==="context"&&<HistoricalContextWorkspace form={form} details={details} pendingContext={pendingHistoryContext} busy={operationBusy} focused={contextFocused} onFocusChange={setContextFocus} editorHistory={editorHistory} onChange={next=>recordField("startingTimelineText",next)} onOpenHistory={()=>chooseWorld("history")} onOpenScripted={()=>chooseWorld("scripted")}/>}
          {worldTab==="history"&&<>
            {pendingHistoryContext.length>0?<div role="status" className="oh-ad-error">Save changes to starting conditions, historical context or simulation rules before editing starting history.</div>:null}
            {!pendingHistoryContext.length&&<PrehistoryPanel key={details?.scenario?.id} details={details} onDetailsChange={onDetailsChange} onDomainState={handleHistoryDomain} parentBusy={busy} designer/>}
          </>}
          {worldTab==="appearance"&&<DesignerMapAppearance form={form} onChange={recordField} busy={operationBusy}/>}
          {worldTab==="scripted"&&<ScriptedWorldWorkspace form={form} details={details} onChange={next=>recordField("features",next)} styles={fieldStyles} busy={busy} onPickerChange={handleScriptedManager}/>}
        </div>}
        {page.key === "stats" && <AdvancedStatsWorkspace initialMode={statsInitialMode} value={statsValue} onChange={recordStats} failed={statsFailed} baselines={form.startingStatBaselines??{}} baselineWorld={details?.data?.world??{}} baselineScenarioId={details?.scenario?.id} baselineCountry={form.country} baselineScratch={baselineScratch} onBaselineScratchChange={setBaselineScratch} onBaselinesChange={next=>recordField("startingStatBaselines",next)} busy={busy} editorHistory={editorHistory} clipboardRef={clipboardRef} compositionForMode={compositionForMode} styleClipboard={styleClipboard} onCopyStyle={setStyleClipboard}/>}
        {page.key==="politics"&&politicsTab!=="generation"&&<div className="oh-politics-host">
          {politicsTab==="politicalWorld"&&<PoliticalWorldAuthoringPanel key={details?.scenario?.id} details={details} onDetailsChange={onDetailsChange} designer parentBusy={busy} onDomainState={handlePoliticsDomain} navigationRef={politicalNavigation} initialPolity={politicsFocus} onSelectPolity={setPoliticsFocus} onOpenDiplomacy={openDiplomacy} onOpenInstitutions={()=>choosePolitics("institutions")}/>}
          {politicsTab==="institutions"&&<InstitutionAuthoringPanel key={details?.scenario?.id} details={details} onDetailsChange={onDetailsChange} designer parentBusy={busy} onDomainState={handlePoliticsDomain} navigationRef={politicalNavigation}/>}
          {politicsTab==="diplomacy"&&<>
            <div className="oh-politics-subbar"><WorkspaceTabs tabs={[["relations","Starting diplomatic relations"],["agreements","Agreements"]]} value={diplomacyTab} onChange={chooseDiplomacy} disabled={operationBusy}/></div>
            {diplomacyTab==="relations"&&<DiplomaticRelationsAuthoringPanel key={details?.scenario?.id} details={details} onDetailsChange={onDetailsChange} designer parentBusy={busy} onDomainState={handlePoliticsDomain} initialPolity={politicsFocus} onOpenHistory={openPoliticsHistory} onOpenAgreements={()=>chooseDiplomacy("agreements")}/>}
            {diplomacyTab==="agreements"&&pendingHistoryContext.length>0&&<div role="status" className="oh-ad-error">Save changes to starting conditions, historical context or simulation rules before editing starting history.</div>}
            {diplomacyTab==="agreements"&&!pendingHistoryContext.length&&<PrehistoryPanel key={details?.scenario?.id+"-agreements"} details={details} onDetailsChange={onDetailsChange} onDomainState={handlePoliticsDomain} parentBusy={busy} designer agreementsOnly/>}
          </>}
        </div>}
        {generationVisited&&<div className="oh-politics-host" hidden={page.key!=="politics"||politicsTab!=="generation"}>
          <Suspense fallback={<div className="oh-ad-card">Loading Political World tools...</div>}><PoliticalWorldGenerationPanel key={details?.scenario?.id} details={details} formState={form} onDetailsChange={onDetailsChange} designer active={page.key==="politics"&&politicsTab==="generation"} blockedByUnsavedContext={pendingHistoryContext.length>0} onReviewDiplomacy={openPoliticsHistory} onReviewPolity={reviewPoliticalProfile} onDomainState={handlePoliticsDomain} navigationRef={politicalNavigation}/></Suspense>
        </div>}
        {page.key==="military"&&militaryTab==="forces"&&<div className="oh-politics-host"><DesignerMilitaryForces key={details?.scenario?.id} details={details} form={form} definition={statsValue} onDetailsChange={onDetailsChange} parentBusy={busy} onDomainState={handlePoliticsDomain} navigationRef={politicalNavigation} onTab={chooseMilitary} onStatistics={openStartingStatistics} onMap={()=>attemptNavigation(async ()=>{if(await discardBaselineScratch())latestMapOpen.current();})}/></div>}
        {page.key==="military"&&militaryTab==="rules"&&<DesignerWarfareRules key={details?.scenario?.id} value={form.warSettings??null} gameDate={form.gameDate} unitTypes={form.unitTypes??[]} onChange={next=>recordField("warSettings",next)} countries={countryOptions} details={details} busy={operationBusy} dirty={dirty} saveDisabled={militarySaveDisabled} onSave={onSave}/>}
        {page.key==="military"&&militaryTab==="types"&&<DesignerUnitTypes key={details?.scenario?.id} value={form.unitTypes??[]} allowedUnitTypes={form.allowedUnitTypes} warSettings={form.warSettings??null} gameDate={form.gameDate} onAllowedUnitTypesChange={next=>recordField("allowedUnitTypes",next)} onChange={next=>recordField("unitTypes",next)} onSet={(arms,set)=>recordField("warSettings",{...(latestForm.current.warSettings??{}),arms,shipping:set.shipping})} world={details?.data?.world??{}} countries={countryOptions} details={details} busy={operationBusy} dirty={dirty} saveDisabled={militarySaveDisabled} onSave={onSave} onDeployment={()=>chooseMilitary("deployment")}/>}
        {page.key==="military"&&militaryTab==="fronts"&&<DesignerStartingFronts key={details?.scenario?.id} details={details} onDetailsChange={onDetailsChange} parentBusy={busy} onDomainState={handlePoliticsDomain} navigationRef={politicalNavigation} onTab={chooseMilitary} onMap={()=>openMilitaryMap(null)} onDiplomacy={()=>attemptNavigation(()=>{setPoliticsTab("diplomacy");setDiplomacyTab("relations");setPageKey("politics");})}/>}
        {page.key==="military"&&militaryTab==="deployment"&&<DesignerDeployment key={details?.scenario?.id} details={details} form={form} onDetailsChange={onDetailsChange} parentBusy={busy} onDomainState={handlePoliticsDomain} navigationRef={politicalNavigation} onTab={chooseMilitary} onMap={openMilitaryMap}/>}
        {page.key==="military"&&militaryTab==="generation"&&<DesignerMilitaryGeneration key={details?.scenario?.id} details={details} definition={statsValue} blockedByUnsavedContext={dirty||hasBaselineScratch||statsFailed||Boolean(statsSaveIssue)} parentBusy={busy} onDetailsChange={onDetailsChange} onDomainState={handlePoliticsDomain} onStatistics={openStartingStatistics}/>}
        {page.key==="military"&&militaryTab==="try"&&<DesignerTryIt key={details?.scenario?.id} details={details} form={form} onMap={openMilitaryMap}/>}
        {page.key==="simulation"&&<DesignerSimulationWorkspace form={form} onChange={recordField} busy={operationBusy} selected={simulationTab} onWorld={()=>attemptNavigation(()=>{setContextFocus(false);setWorldTab("scripted");setPageKey("world");})} onWarfare={()=>attemptNavigation(()=>{setMilitaryTab("rules");setPageKey("military");})} onStatistics={()=>navigate("stats")} onPrompts={()=>navigate("prompts")} onStartingConditions={()=>attemptNavigation(()=>{setContextFocus(false);setWorldTab("start");setPageKey("world");})} onHistory={openPoliticsHistory}/>}
        {page.key==="prompts"&&<DesignerRulesAIWorkspace key={details?.scenario?.id} form={form} details={details} onChange={recordField} busy={operationBusy} focused={contextFocused} onFocusChange={setContextFocus} editorHistory={editorHistory}/>}

      </main>
      </div>
    </div>
    <footer className="oh-ad-footer"><span>Shared scenario draft</span><span>{uiString(page.label)}</span></footer>
  </div>;
}
