/*! Open Historia - Advanced Scenario Designer workspace. */
import React, { useEffect, useRef, useState } from "react";
import StatsSheetEditor from "./StatsSheetEditor.jsx";
import { normalizeStatSheetDefinition, NATIONAL_NATIVE_METRICS } from "../../runtime/statIndexDefinitions.js";
import { formatCustomStatValue, formatTreasuryWidgetValue } from "./customStatFormatting.js";
import { uiString } from "../../runtime/translator.js";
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
            <label className="oh-ad-field"><span>Accent</span><div className="oh-ad-color"><input type="color" value={form.accentColor} onChange={e => change("accentColor", e.target.value)}/><code data-no-translate>{form.accentColor}</code></div></label>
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

const previewReading = stat => {
  if (stat.nativeMetric === "treasuryCash") return formatTreasuryWidgetValue(stat, "120000000000");
  // Synthetic presentation examples, not source bindings or campaign values.
  const example = stat.kind === "index" ? 67 : stat.kind === "currency" ? (stat.nativeMetric === "gdpPerCapita" || stat.key === "gdpPerCapita" ? 24500 : stat.nativeMetric === "gdp" || stat.key === "gdp" ? 45000000000 : 4200) : stat.kind === "percentage" ? 3.2 : 1845000;
  const value = Math.max(stat.minimum ?? -Infinity, Math.min(stat.maximum ?? Infinity, example));
  if (stat.kind === "index") return `${value}/${stat.maximum ?? 100}`;
  return formatCustomStatValue(stat, value);
};

const StatsWorkspace = ({ value, onChange, failed }) => {
  const [tab, setTab] = useState("layout");
  const [selected, setSelected] = useState(null);
  let definition;
  try { definition = normalizeStatSheetDefinition(value); }
  catch { definition = null; }
  const rows = definition?.sections?.flatMap(section => section.stats) ?? [];
  const active = rows.find(stat => stat.key === selected);
  return <div className="oh-ad-overview">
    <section className="oh-ad-intro">
      <div className="oh-ad-kicker">Statistics workspace</div>
      <h1>National statistics</h1>
      <p>Design how national readings are presented. The visual grid is a first-pass preview of the existing definition.</p>
    </section>
    <div className="oh-ad-tabs">
      <button type="button" aria-pressed={tab === "layout"} onClick={() => setTab("layout")}>Layout preview</button>
      <button type="button" aria-pressed={tab === "metrics"} onClick={() => setTab("metrics")}>Metric definitions</button>
    </div>
    {failed ? <div className="oh-ad-card" role="alert">The Stats asset could not be loaded. Reopen the Scenario Editor before editing it.</div>
      : tab === "metrics" ? <StatsSheetEditor value={value} onChange={onChange}/>
      : <div className="oh-ad-stats-grid">
        <section className="oh-ad-card">
          <header><div><h2>National dashboard</h2><p>Illustrative values only. No campaign data is written by this preview.</p></div></header>
          {!definition && <p role="alert">The current draft is incomplete. Review metric definitions.</p>}
          {definition?.sections.map(section => <section key={section.key} className="oh-ad-stat-section">
            <h3>{section.icon} {section.label}</h3>
            <div className="oh-ad-stat-grid">
              {section.stats.map(stat => <button key={stat.key} type="button" className="oh-ad-stat" aria-pressed={selected === stat.key} onClick={() => setSelected(stat.key)}>
                <span>{stat.icon} {stat.label}</span>
                <strong style={{ color: stat.color || undefined }}>{previewReading(stat)}</strong>
                {stat.kind === "index" && <span className="oh-ad-meter"><i style={{ width: "67%", background: stat.color || "var(--oh-ui-accent)" }}/></span>}
              </button>)}
            </div>
          </section>)}
        </section>
        <aside className="oh-ad-card oh-ad-inspector">
          <header><div><h2>Properties</h2><p>Select a metric to inspect its current definition.</p></div></header>
          {active ? <>
            <h3>{active.label}</h3>
            <dl className="oh-ad-facts">
              <div><dt>Data source</dt><dd>{active.nativeMetric ? NATIONAL_NATIVE_METRICS[active.nativeMetric]?.label : uiString("Independent statistic")}</dd></div>
              <div><dt>Display type</dt><dd>{active.kind}</dd></div>
              <div><dt>Metric key</dt><dd data-no-translate>{active.key}</dd></div>
            </dl>
            <button type="button" className="oh-ad-link" onClick={() => setTab("metrics")}>Edit metric definitions <span aria-hidden="true">&#8594;</span></button>
          </> : <p>No metric selected.</p>}
          <div className="oh-ad-note">Drag, resize and independent widget placement are not implemented in this design pass.</div>
        </aside>
      </div>}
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
  const focus = useRef(null);
  const scroll = useRef(null);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [pageKey]);
  useEffect(() => { focus.current?.focus(); }, []);
  const page = WORKSPACES.find(item => item.key === pageKey) ?? WORKSPACES[0];
  const statsCount = statsFailed ? null : (statsValue?.sections ?? []).reduce((n, section) => n + (section.stats?.length ?? 0), 0);
  return <div className="oh-ad-shell" role="dialog" aria-modal="true" aria-label={uiString("Advanced Scenario Designer")} onKeyDown={e => {
    if (e.key === "Escape" && !busy) { e.stopPropagation(); onReturn(); }
  }}>
    <header className="oh-ad-top">
      <button ref={focus} className="oh-ad-back" type="button" disabled={busy} onClick={onReturn}><span aria-hidden="true">&#8592;</span> Scenario Editor</button>
      <div className="oh-ad-brand"><span>Advanced Scenario Designer</span><small>{form.name}</small></div>
      <div className="oh-ad-top-actions"><span className="oh-ad-status">{dirty ? uiString("Unsaved changes") : uiString("No unsaved changes")}</span><button type="button" className="oh-ad-primary" disabled={busy || saveBlocked || !dirty} onClick={onSave}>{busy ? uiString("Saving...") : uiString("Save")}</button></div>
    </header>
    <div className="oh-ad-body">
      <nav aria-label={uiString("Designer workspaces")} className="oh-ad-nav">
        <div className="oh-ad-kicker">Workspaces</div>
        {WORKSPACES.map(item => <button key={item.key} type="button" aria-current={page.key === item.key ? "page" : undefined} onClick={() => setPageKey(item.key)}>
          <Icon kind={item.icon === "scenario" ? "overview" : item.icon} size={18}/><span>{uiString(item.label)}</span>
          {item.key !== "scenario" && item.key !== "stats" && <span className="oh-ad-nav-dot" aria-label={uiString("Placeholder workspace")}/>}
        </button>)}
      </nav>
      <main ref={scroll} className="oh-ad-main">
        {error && <div role="alert" className="oh-ad-error">{error}</div>}
        {saveBlocked && <div role="alert" className="oh-ad-error">Review the existing prompt limits before saving.</div>}
        {page.key === "scenario" ? <ScenarioWorkspace form={form} change={change} coverUrl={coverUrl} onNavigate={setPageKey} statsCount={statsCount} Icon={Icon}/>
          : page.key === "stats" ? <StatsWorkspace value={statsValue} onChange={onStatsChange} failed={statsFailed}/>
          : <Placeholder page={page} Icon={Icon}/>}
      </main>
    </div>
    <footer className="oh-ad-footer"><span>Shared scenario draft</span><span>Design preview - Statistics layout editing in development</span></footer>
  </div>;
}
