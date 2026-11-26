/*! Open Historia - Advanced Scenario Designer workspace. */
import ColorPicker from "../../runtime/ColorPicker.jsx";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import ScenarioMusicPanel from "./ScenarioMusicPanel.jsx";
import ScenarioLanguagesPanel from "./ScenarioLanguagesPanel.jsx";
import ScenarioStartingConditions from "./ScenarioStartingConditions.jsx";
import { SCENARIO_LICENSE_URL } from "../../runtime/scenarioLicense.js";
import { acceptFor } from "../../runtime/fileAccept.js";
import { DESIGNER_WORKSPACES as WORKSPACES, designerNavigationAllowed } from "./designerWorkspaces.js";
import AdvancedStatsWorkspace from "./AdvancedStatsWorkspace.jsx";
import { statsDraftSaveIssue, rememberCompositionModes, compositionModeDraft } from "./advancedStatsDraft.js";
import { uiString } from "../../runtime/translator.js";
import { initialDesignerHistory,recordDesignerEdit,replayDesignerEdit,designerShortcut,isDesignerTextInput,readDesignerRedoPreference,writeDesignerRedoPreference } from "./designerEditHistory.js";
import "./advancedScenarioDesigner.css";

// Navigation is local presentation state. All editable scenario data belongs
// to the enclosing Scenario Editor draft, including the existing Stats asset.


const Field = ({ label, value, onChange, multiline = false, wide = false }) => (
  <label className={["oh-ad-field", wide && "oh-ad-wide"].filter(Boolean).join(" ")}>
    <span>{label}</span>
    {multiline ? <textarea value={value ?? ""} onChange={e => onChange(e.target.value)} rows={5} />
      : <input value={value ?? ""} onChange={e => onChange(e.target.value)} />}
  </label>
);

const ScenarioWorkspace = ({ form, change, coverUrl, onNavigate, statsCount, Icon, coverControls, sharing, communityCard }) => {
  const field = (key, label, options = {}) => <Field label={label} value={form[key]} onChange={value => change(key, value)} {...options} />;
  return <div className="oh-ad-overview">
    <section className="oh-ad-intro">
      <div className="oh-ad-kicker">Scenario workspace</div>
      <h1>{form.name || uiString("Untitled scenario")}</h1>
      <p>Shape the identity of your scenario and decide how players encounter its world.</p>
    </section>
    <div className="oh-ad-overview-grid">
      <div className="oh-ad-stack">
        {communityCard}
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
        {sharing}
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

const WorkspaceTabs = ({ tabs, value, onChange, disabled }) => <div className="oh-ad-tabs oh-ad-workspace-tabs" aria-label="Workspace sections">
  {tabs.map(([key, label]) => <button key={key} type="button" disabled={disabled} aria-pressed={value === key} onClick={() => onChange(key)}>{uiString(label)}</button>)}
</div>;

const PendingWorkspace = ({ page, Icon, onOpen, busy }) => <div className="oh-ad-overview">
  <section className="oh-ad-intro"><div className="oh-ad-kicker">Workspace integration</div><h1>{uiString(page.label)}</h1></section>
  <section className="oh-ad-placeholder">
    <Icon kind={page.icon} size={42}/>
    <h2>Not yet integrated</h2>
    <p>The existing authoring tools remain available while this workspace is being completed.</p>
    <button type="button" className="oh-ad-back" disabled={busy} onClick={() => onOpen(page.legacy)}>Open existing editor</button>
  </section>
</div>;

export default function AdvancedScenarioDesigner({ form, change, coverUrl, statsValue, onStatsChange, statsFailed, busy, dirty, saveBlocked, error, onSave, onReturn, Icon,
  details, countryOptions, formColumns, fieldStyles, coverAccept, onCoverSelect, onCoverReset, onExportBundle, communityCard, onSuggestChanges, onDelete, onOpenMapEditor, onOpenLegacySection, operationRef }) {
  const [pageKey, setPageKey] = useState("scenario");
  const [overviewTab,setOverviewTab]=useState("general"),[worldTab,setWorldTab]=useState("start");
  const [languagesVisited,setLanguagesVisited]=useState(false),[languageRunning,setLanguageRunning]=useState(false);
  const coverInput=useRef(null);
  const handleLanguageRun=useCallback(running=>{
    operationRef.current=running;
    setLanguageRunning(running);
  },[operationRef]);
  const operationBusy=busy||languageRunning;
  const navigate=key=>{if(designerNavigationAllowed(busy,operationRef.current))setPageKey(key);};
  const returnToEditor=()=>{if(designerNavigationAllowed(busy,operationRef.current))onReturn();};
  const openLegacy=key=>{if(designerNavigationAllowed(busy,operationRef.current))onOpenLegacySection(key);};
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
  const recordField=(key,next)=>{
    if(busy)return;
    const before=latestForm.current[key];
    latestForm.current={...latestForm.current,[key]:next};
    const coalesce=typeof next==="string"&&typing.current===key;
    typing.current=typeof next==="string"?key:null;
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
  const chooseOverview=key=>{
    if(!designerNavigationAllowed(busy,operationRef.current))return;
    if(key==="languages")setLanguagesVisited(true);
    setOverviewTab(key);
  };
  const page = WORKSPACES.find(item => item.key === pageKey) ?? WORKSPACES[0];
  const statsSaveIssue = statsFailed ? "" : statsDraftSaveIssue(statsValue);
  const statsCount = statsFailed ? null : (statsValue?.sections ?? []).reduce((n, section) => n + (section.stats?.length ?? 0), 0);
  return <div className="oh-ad-shell" role="dialog" aria-modal="true" aria-label={uiString("Advanced Scenario Designer")} onBlurCapture={()=>{typing.current=null;}} onKeyDown={e => {
    if(e.defaultPrevented)return;
    if(e.key==="Escape"&&preferences){e.stopPropagation();setPreferences(false);return;}
    const shortcut=designerShortcut(e,redoMode);
    if(shortcut==="undo"||shortcut==="redo"){e.preventDefault();e.stopPropagation();replay(shortcut==="undo");return;}
    if(shortcut==="save"){e.preventDefault();e.stopPropagation();if(operationRef.current)return;if(isDesignerTextInput(e.target)){e.target.blur();requestAnimationFrame(()=>saveButton.current?.click());}else saveButton.current?.click();return;}
    if(shortcut==="help"){e.preventDefault();e.stopPropagation();setPreferences(true);return;}
    if (shortcut === "escape") { e.preventDefault();e.stopPropagation(); returnToEditor(); }
  }}>
    <header className="oh-ad-top">
      <button ref={focus} className="oh-ad-back" type="button" disabled={operationBusy} onClick={returnToEditor}><span aria-hidden="true">&#8592;</span> Scenario Editor</button>
      <div className="oh-ad-brand"><span>{uiString("Advanced Scenario Designer")}{page.key==="stats"&&<><span className="oh-ad-brand-separator" aria-hidden="true"> / </span><span className="oh-ad-brand-workspace">{uiString("National statistics")}</span></>}</span><small>{form.name}</small></div>
      <div className="oh-ad-top-actions"><span className="oh-ad-status">{languageRunning ? uiString("Generating translations") : dirty ? uiString("Unsaved changes") : uiString("No unsaved changes")}</span><button ref={saveButton} type="button" className="oh-ad-primary" disabled={operationBusy || saveBlocked || Boolean(statsSaveIssue) || !dirty} onClick={onSave}>{busy ? uiString("Saving...") : uiString("Save")}</button></div>
    </header>
    <div className="oh-ad-body">
      <nav aria-label={uiString("Designer workspaces")} className="oh-ad-nav">
        {WORKSPACES.map((item,index) => <React.Fragment key={item.key}>
          {(index===0||WORKSPACES[index-1].group!==item.group)&&<div className="oh-ad-kicker">{uiString(item.group)}</div>}
          <button type="button" disabled={operationBusy} aria-current={page.key === item.key ? "page" : undefined} onClick={() => navigate(item.key)}>
            <Icon kind={item.icon === "scenario" ? "overview" : item.icon} size={18}/><span>{uiString(item.label)}</span>
            {item.legacy && <span className="oh-ad-nav-dot" aria-label={uiString("Not yet integrated")}/>}
          </button>
        </React.Fragment>)}
        <button type="button" className="oh-ad-map-link" disabled={operationBusy} onClick={onOpenMapEditor}><Icon kind="world" size={18}/>{uiString("Open Map Editor")}</button>
        <button className="oh-ad-preferences-launch" type="button" aria-expanded={preferences} onClick={()=>setPreferences(v=>!v)}><span aria-hidden="true">&#9881;</span><span>Editor preferences</span></button>
      </nav>
      <main ref={scroll} className="oh-ad-main" data-stats-workspace={page.key === "stats" || undefined}>
        {preferences&&<section className="oh-ad-preferences oh-ad-card"><header><h2>Editor preferences</h2><button type="button" onClick={()=>setPreferences(false)} aria-label={uiString("Close")}>&#215;</button></header>
          <div><strong>{uiString("Undo")}</strong> <kbd data-no-translate>Ctrl+Z</kbd></div>
          <label><strong>{uiString("Redo")}</strong><select value={redoMode} onChange={e=>{setRedoMode(e.target.value);writeDesignerRedoPreference(e.target.value);}}><option value="both" data-no-translate>Ctrl+Shift+Z / Ctrl+Y</option><option value="shiftZ" data-no-translate>Ctrl+Shift+Z</option><option value="y" data-no-translate>Ctrl+Y</option></select></label>
          <div><strong>{uiString("Copy")}</strong> <kbd data-no-translate>Ctrl+C</kbd></div><div><strong>{uiString("Paste")}</strong> <kbd data-no-translate>Ctrl+V</kbd></div>
          {[["Cut","Ctrl+X"],["Delete","Delete"],["Duplicate","Ctrl+D"],["Save","Ctrl+S"],["Move widget","Arrow keys"],["Resize widget","Shift+Arrow"],["Lock position","Ctrl+L / L"],["Fit artboard","F"],["Zoom","+/?"],["Cancel or deselect","Esc"],["Keyboard shortcuts","?"]].map(([label,key])=><div key={label}><strong>{uiString(label)}</strong> <kbd data-no-translate>{key}</kbd></div>)}
        </section>}
        {error && <div role="alert" className="oh-ad-error">{error}</div>}
        {saveBlocked && <div role="alert" className="oh-ad-error">Review the existing prompt limits before saving.</div>}
        {statsSaveIssue && <div role="alert" className="oh-ad-error">{uiString(statsSaveIssue)}</div>}
        {page.key === "scenario" && <div className="oh-ad-overview">
          <WorkspaceTabs tabs={[["general","General"],["music","Music"],["languages","Languages"]]} value={overviewTab} onChange={chooseOverview} disabled={operationBusy}/>
          {overviewTab==="general" && <ScenarioWorkspace form={form} change={recordField} coverUrl={coverUrl} onNavigate={navigate} statsCount={statsCount} Icon={Icon}
            communityCard={communityCard}
            coverControls={<div className="oh-ad-stack oh-ad-cover-actions">
              <p>{details?.assetStatus?.cover ? uiString("Stored in this scenario.") : uiString("Using default/base asset")}</p>
              <div className="oh-ad-action-row">
                <button className="oh-ad-back" type="button" disabled={operationBusy} onClick={()=>coverInput.current?.click()}>{uiString("Upload")}</button>
                <button className="oh-ad-back" type="button" disabled={operationBusy||!details?.assetStatus?.cover} onClick={onCoverReset}>{uiString("Reset")}</button>
                <input type="file" hidden ref={coverInput} accept={acceptFor(coverAccept)} onChange={onCoverSelect}/>
              </div>
            </div>}
            sharing={<section className="oh-ad-card"><header><div><h2>Export &amp; sharing</h2><p>Share your scenario or keep a local backup.</p></div></header>
              <p><a href={SCENARIO_LICENSE_URL} target="_blank" rel="noopener noreferrer">{uiString("A scenario you post or share in any way is released under CC BY 4.0.")}</a></p>
              <p>{dirty ? uiString("Exports use the saved scenario. Save your changes first to include them.") : uiString("Exports use the saved scenario. The current saved version is ready to export.")}</p>
              <div className="oh-ad-action-row">
                <button type="button" className="oh-ad-back" disabled={operationBusy||dirty} onClick={()=>onExportBundle("zip")}>{uiString("Download .zip")}</button>
                <button type="button" className="oh-ad-back" disabled={operationBusy||dirty} onClick={()=>onExportBundle("json")}>{uiString("Download JSON")}</button>
                {onSuggestChanges&&details?.scenario?.hubOrigin&&<button type="button" className="oh-ad-back" disabled={operationBusy||dirty} onClick={onSuggestChanges}>{uiString("Suggest changes")}</button>}
              </div>
              {details?.scenario?.canDelete&&<div className="oh-ad-danger-row"><button className="oh-ad-back oh-ad-danger" type="button" disabled={operationBusy} onClick={onDelete}>{uiString("Delete")}</button></div>}
            </section>}/>}
          {overviewTab==="music"&&<ScenarioMusicPanel music={form.music} onChange={next=>recordField("music",next)}/>}
        </div>}
        {languagesVisited&&<div className="oh-ad-overview" hidden={page.key!=="scenario"||overviewTab!=="languages"}>
          <ScenarioLanguagesPanel key={details?.scenario?.id} details={details} formState={form} active={page.key==="scenario"&&overviewTab==="languages"}
            onChange={next=>recordField("languages",next)} onRunChange={handleLanguageRun}/>
        </div>}
        {page.key==="world"&&<div className="oh-ad-overview">
          <section className="oh-ad-intro"><h1>World</h1><p>Define the conditions when a campaign begins.</p></section>
          <WorkspaceTabs tabs={[["start","Starting conditions"],["context","Historical context"],["timeline","Timeline"]]} value={worldTab} onChange={setWorldTab} disabled={operationBusy}/>
          {worldTab==="start"&&<ScenarioStartingConditions formState={form} onChange={recordField} countryOptions={countryOptions} kind="scenario" formColumns={formColumns} styles={fieldStyles} includeProjectFunding={false}/>}
          {worldTab==="context"&&<section className="oh-ad-card"><header><h2>World Before Round One</h2></header><Field label={uiString("World Before Round One")} value={form.startingTimelineText} onChange={next=>recordField("startingTimelineText",next)} multiline wide/></section>}
          {worldTab==="timeline"&&<section className="oh-ad-card"><h2>Timeline integration pending</h2><p>Pre-history and scripted future events remain available in the existing editor.</p><div className="oh-ad-action-row"><button type="button" className="oh-ad-back" disabled={operationBusy} onClick={()=>openLegacy("history")}>Open pre-history</button><button type="button" className="oh-ad-back" disabled={operationBusy} onClick={()=>openLegacy("features")}>Open scripted events settings</button></div></section>}
        </div>}
        {page.key === "stats" && <AdvancedStatsWorkspace value={statsValue} onChange={recordStats} failed={statsFailed} busy={busy} editorHistory={editorHistory} clipboardRef={clipboardRef} compositionForMode={compositionForMode} styleClipboard={styleClipboard} onCopyStyle={setStyleClipboard}/>}
        {page.legacy&&<PendingWorkspace page={page} Icon={Icon} onOpen={openLegacy} busy={operationBusy}/>}

      </main>
    </div>
    <footer className="oh-ad-footer"><span>Shared scenario draft</span><span>{uiString(page.label)}</span></footer>
  </div>;
}
