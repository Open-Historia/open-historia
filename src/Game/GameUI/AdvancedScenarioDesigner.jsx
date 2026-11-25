/*! Open Historia - Advanced Scenario Designer workspace. */
import ColorPicker from "../../runtime/ColorPicker.jsx";
import React, { useEffect, useRef, useState } from "react";
import AdvancedStatsWorkspace from "./AdvancedStatsWorkspace.jsx";
import { statsDraftSaveIssue, rememberCompositionModes, compositionModeDraft } from "./advancedStatsDraft.js";
import { uiString } from "../../runtime/translator.js";
import { initialDesignerHistory,recordDesignerEdit,replayDesignerEdit,designerShortcut,isDesignerTextInput,readDesignerRedoPreference,writeDesignerRedoPreference } from "./designerEditHistory.js";
import "./advancedScenarioDesigner.css";

// Navigation is local presentation state. All editable scenario data belongs
// to the enclosing Scenario Editor draft, including the existing Stats asset.
const WORKSPACES = [
  { key: "scenario", label: "Scenario", icon: "scenario" },
  { key: "assets", label: "Assets", icon: "assets" },
  { key: "world", label: "World", icon: "world" },
  { key: "history", label: "Pre-history", icon: "history" },
  { key: "politics", label: "Politics", icon: "politics" },
  { key: "stats", label: "Statistics", icon: "stats" },
  { key: "features", label: "Features", icon: "features" },
  { key: "prompts", label: "AI configuration", icon: "prompts" },
  { key: "music", label: "Music", icon: "music" },
  { key: "languages", label: "Languages", icon: "languages" },
  { key: "bundles", label: "Bundles", icon: "bundles" },
];

const Field = ({ label, value, onChange, multiline = false, wide = false }) => (
  <label className={["oh-ad-field", wide && "oh-ad-wide"].filter(Boolean).join(" ")}>
    <span>{label}</span>
    {multiline ? <textarea value={value ?? ""} onChange={e => onChange(e.target.value)} rows={5} />
      : <input value={value ?? ""} onChange={e => onChange(e.target.value)} />}
  </label>
);

const ScenarioWorkspace = ({ form, change, coverUrl, onNavigate, statsCount, Icon }) => {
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

const Placeholder = ({ page, Icon }) => <div className="oh-ad-overview">
  <section className="oh-ad-intro"><div className="oh-ad-kicker">Workspace preview</div><h1>{uiString(page.label)}</h1><p>This workspace is reserved for a future implementation.</p></section>
  <section className="oh-ad-placeholder">
    <Icon kind={page.icon} size={42}/>
    <h2>Under construction</h2>
    <p data-no-translate>Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p>
  </section>
</div>;

export default function AdvancedScenarioDesigner({ form, change, coverUrl, statsValue, onStatsChange, statsFailed, busy, dirty, saveBlocked, error, onSave, onReturn, Icon }) {
  const [pageKey, setPageKey] = useState("scenario");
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
  const recordField=(key,next)=>{
    if(busy)return;
    const coalesce=typing.current===key;typing.current=key;
    setHistory(h=>recordDesignerEdit(h,{kind:"field",key,before:form[key],after:next},coalesce));
    change(key,next);
  };
  const replay=undo=>{
    if(busy)return;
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
  const page = WORKSPACES.find(item => item.key === pageKey) ?? WORKSPACES[0];
  const statsSaveIssue = statsFailed ? "" : statsDraftSaveIssue(statsValue);
  const statsCount = statsFailed ? null : (statsValue?.sections ?? []).reduce((n, section) => n + (section.stats?.length ?? 0), 0);
  return <div className="oh-ad-shell" role="dialog" aria-modal="true" aria-label={uiString("Advanced Scenario Designer")} onBlurCapture={()=>{typing.current=null;}} onKeyDown={e => {
    if(e.defaultPrevented)return;
    if(e.key==="Escape"&&preferences){e.stopPropagation();setPreferences(false);return;}
    const shortcut=designerShortcut(e,redoMode);
    if(shortcut==="undo"||shortcut==="redo"){e.preventDefault();e.stopPropagation();replay(shortcut==="undo");return;}
    if(shortcut==="save"){e.preventDefault();e.stopPropagation();if(isDesignerTextInput(e.target)){e.target.blur();requestAnimationFrame(()=>saveButton.current?.click());}else saveButton.current?.click();return;}
    if(shortcut==="help"){e.preventDefault();e.stopPropagation();setPreferences(true);return;}
    if (shortcut === "escape" && !busy) { e.preventDefault();e.stopPropagation(); onReturn(); }
  }}>
    <header className="oh-ad-top">
      <button ref={focus} className="oh-ad-back" type="button" disabled={busy} onClick={onReturn}><span aria-hidden="true">&#8592;</span> Scenario Editor</button>
      <div className="oh-ad-brand"><span>{uiString("Advanced Scenario Designer")}{page.key==="stats"&&<><span className="oh-ad-brand-separator" aria-hidden="true"> / </span><span className="oh-ad-brand-workspace">{uiString("National statistics")}</span></>}</span><small>{form.name}</small></div>
      <div className="oh-ad-top-actions"><span className="oh-ad-status">{dirty ? uiString("Unsaved changes") : uiString("No unsaved changes")}</span><button ref={saveButton} type="button" className="oh-ad-primary" disabled={busy || saveBlocked || Boolean(statsSaveIssue) || !dirty} onClick={onSave}>{busy ? uiString("Saving...") : uiString("Save")}</button></div>
    </header>
    <div className="oh-ad-body">
      <nav aria-label={uiString("Designer workspaces")} className="oh-ad-nav">
        <div className="oh-ad-kicker">Workspaces</div>
        {WORKSPACES.map(item => <button key={item.key} type="button" aria-current={page.key === item.key ? "page" : undefined} onClick={() => setPageKey(item.key)}>
          <Icon kind={item.icon === "scenario" ? "overview" : item.icon} size={18}/><span>{uiString(item.label)}</span>
          {item.key !== "scenario" && item.key !== "stats" && <span className="oh-ad-nav-dot" aria-label={uiString("Placeholder workspace")}/>}
        </button>)}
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
        {page.key === "scenario" ? <ScenarioWorkspace form={form} change={recordField} coverUrl={coverUrl} onNavigate={setPageKey} statsCount={statsCount} Icon={Icon}/>
          : page.key === "stats" ? <AdvancedStatsWorkspace value={statsValue} onChange={recordStats} failed={statsFailed} busy={busy} editorHistory={editorHistory} clipboardRef={clipboardRef} compositionForMode={compositionForMode} styleClipboard={styleClipboard} onCopyStyle={setStyleClipboard}/>
          : <Placeholder page={page} Icon={Icon}/>}
      </main>
    </div>
    <footer className="oh-ad-footer"><span>Shared scenario draft</span><span>Statistics authoring</span></footer>
  </div>;
}
