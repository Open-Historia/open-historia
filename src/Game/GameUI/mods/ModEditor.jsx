/*! Open Historia — the mod editor © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One mod, being made (language/mods.js): what it is called and who made it,
// its programs (each as blocks or as text, with Describe it: Editor/language/
// ProgramEditor.jsx), its own figures (shown in the country panel), its AI
// rules (words added to the AI's prompts, held to a size), its panels (labels,
// figures, counts and buttons that run it), a Test against one of the player's
// scenarios (Editor/language/programTest.js: nothing changes), and sharing.
// Save installs it on this device (mods/modStore.js); nothing is kept before.
//
// Whether the mod changes the world is read off its programs as they are
// written (language/writes.js) and said at the top, with what it means: a game
// using a mod that changes the world earns only its scenario's achievements.

import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { ACHIEVEMENT_ICONS } from "../../../runtime/achievements/definitions.js";
import { MOD_LIMITS, modIdFromName, modWorldChanges, normalizeMod } from "../../../runtime/language/mods.js";
import { problemText } from "../../../runtime/language/problems.js";
import { ALL_TRIGGERS } from "../../../runtime/language/vocabulary.js";
import { programEntriesFor } from "../../../runtime/language/programSession.js";
import { createProgramTest } from "../../../Editor/language/programTest.js";
import { readTypedField } from "../../../Editor/achievements/workshopTest.js";
import { FIELD_TEXT, TRIGGER_TEXT } from "../../../Editor/achievements/blockDefinitions.js";
import { buildRegionCatalogForMap } from "../../../runtime/assets.js";
import { downloadScenarioJsonAsset, loadScenarioDetails } from "../../../runtime/library.js";
import { statPathsOf } from "../../../runtime/statPaths.js";
import { normalizeStatSheetDefinition } from "../../../runtime/statIndexDefinitions.js";
import { pickerRegionRows } from "../scriptedEventAuthoring.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { exportModFile, publishMod } from "../../../runtime/mods/communityMods.js";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";
import { createEditorMemory } from "./stageEdits.js";

const ProgramEditor = lazy(() => import("../../../Editor/language/ProgramEditor.jsx"));
const StageSection = lazy(() => import("./StageEditor.jsx").then((module) => ({ default: module.StageSection })));

const ACCENT = "#2bc1f3";
const SECTIONS = Object.freeze([
  { id: "about", label: "About" },
  { id: "programs", label: "Programs" },
  { id: "figures", label: "Figures" },
  { id: "rules", label: "AI rules" },
  { id: "panels", label: "Panels" },
  { id: "stage", label: "Sprites" },
  { id: "test", label: "Test" },
  { id: "share", label: "Share" },
]);

const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "0.85rem" };
const input = { background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "10px", boxSizing: "border-box", color: "#f8fafc", fontFamily: "inherit", fontSize: "0.82rem", minHeight: "2.3rem", outline: "none", padding: "0.5rem 0.65rem", width: "100%" };
const label = { color: "rgba(255,255,255,0.58)", display: "block", fontSize: "0.63rem", fontWeight: 700, letterSpacing: "0.05em", marginBottom: "0.3rem", textTransform: "uppercase" };
const hint = { color: "rgba(255,255,255,0.55)", fontSize: "0.72rem", lineHeight: 1.5 };
const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 650, gap: "0.35rem", justifyContent: "center", minHeight: "2.3rem", padding: "0 0.85rem" };
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)", color: "#e6f7fe" };
const dangerButton = { ...button, background: "rgba(127,29,29,0.34)", borderColor: "rgba(248,113,113,0.28)", color: "#fecaca" };
const warn = { color: "#fde68a" };

const Field = ({ title, children, note }) => (
  <label style={{ display: "block" }}>
    <span style={label}>{title}</span>
    {children}
    {note ? <span style={{ ...hint, display: "block", marginTop: "0.25rem" }}>{note}</span> : null}
  </label>
);

const freeId = (taken, stem) => {
  for (let index = 1; index < 200; index += 1) {
    const id = `${stem}-${index}`;
    if (!taken.includes(id)) return id;
  }
  return `${stem}-${Date.now().toString(36)}`;
};

// The figures of the world a mod's programs read, from the scenario the editor shows.
const NO_SCENARIO = Object.freeze({ forId: "", names: {}, world: null, game: null, catalog: [] });
const useScenarioNames = (scenarioId) => {
  const [state, setState] = useState(NO_SCENARIO);
  useEffect(() => {
    let live = true;
    if (!scenarioId) return undefined;
    (async () => {
      try {
        const details = await loadScenarioDetails(scenarioId);
        const world = details?.data?.world ?? {};
        const game = details?.data?.game ?? {};
        // The scenario's own regions where it draws its own map, else the built-in map's.
        const geojson = world.customRegions ? await downloadScenarioJsonAsset(scenarioId, "regionsGeojson", { coarse: true }).catch(() => null) : null;
        const own = Array.isArray(geojson?.features) && geojson.features.length ? geojson : null;
        const stock = own ? [] : await buildRegionCatalogForMap(null).catch(() => []);
        const catalog = own ? pickerRegionRows({ geojson: own, catalog: [], ownerOverrides: null }).map((row) => ({ id: row.id, name: row.name, country: row.baseOwner })) : stock;
        // The scenario's own statistics, by the names its sheet gives them (the figure menu's "stat").
        const sheet = await downloadScenarioJsonAsset(scenarioId, "stats").catch(() => null);
        let stats = [];
        try {
          const definition = sheet?.custom ? normalizeStatSheetDefinition(sheet, { fallbackStandard: false }) : null;
          stats = definition ? statPathsOf({ definition }).map((row) => ({ value: row.path, label: row.label || row.path })) : [];
        } catch {
          stats = [];
        }
        if (!live) return;
        const countries = [...new Set([
          ...Object.keys(world.countryStats ?? {}),
          ...Object.values(world.regionOwnershipOverrides ?? {}),
          ...catalog.map((row) => row.country),
        ].filter(Boolean))];
        setState({
          forId: scenarioId,
          names: {
            countries,
            regions: catalog.map((row) => row.name).filter(Boolean),
            groups: Object.keys(world.groups ?? {}),
            stats,
            unitTypes: (world.unitTypes ?? []).map((type) => ({ value: type.id || type.name, label: type.name || type.id })),
          },
          world,
          game,
          catalog,
        });
      } catch {
        if (live) setState({ ...NO_SCENARIO, forId: scenarioId });
      }
    })();
    return () => {
      live = false;
    };
  }, [scenarioId]);
  return state.forId === scenarioId ? state : NO_SCENARIO;
};

// The Test: triggers fired by hand, the mod's buttons, its questions.
const TestSection = ({ mod, scenarios, scenarioId, setScenarioId, scenario }) => {
  const [trigger, setTrigger] = useState("game_start");
  const [fields, setFields] = useState({});
  const [days, setDays] = useState(30);
  const [run, setRun] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const checked = useMemo(() => normalizeMod(mod), [mod]);
  const country = scenario.game?.country || Object.keys(scenario.world?.countryStats ?? {})[0] || "";
  const ensure = () => {
    if (run) return run;
    const { entries } = programEntriesFor({ mods: [checked.mod] });
    const next = createProgramTest({ entries, world: scenario.world ?? {}, country, gameDate: scenario.game?.gameDate || scenario.game?.startDate || "", catalog: scenario.catalog });
    setRun(next);
    return next;
  };
  const after = (test) => setSnapshot(test.snapshot());
  const triggers = Object.keys(ALL_TRIGGERS).filter((id) => id !== "achievement_unlocked" && id !== "called" && id !== "panel_button");
  const spec = ALL_TRIGGERS[trigger] ?? { fields: {} };
  if (!checked.ok) return <div style={hint}>Fix the problems above to test this mod.</div>;
  return (
    <div style={{ display: "grid", gap: "0.7rem" }}>
      <div style={hint}>Fire a trigger by hand against one of your scenarios, press the mod's buttons, answer its questions. Nothing is saved and nothing in the scenario changes.</div>
      <Field title="Scenario">
        <select onChange={(event) => { setScenarioId(event.target.value); setRun(null); setSnapshot(null); }} style={input} value={scenarioId}>
          {scenarios.map((entry) => <option data-no-translate="" key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
      </Field>
      <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}>
        <Field title="Trigger">
          <select onChange={(event) => { setTrigger(event.target.value); setFields({}); }} style={input} value={trigger}>
            {triggers.map((id) => <option key={id} value={id}>{TRIGGER_TEXT[id]?.hatLabel?.replace(/\s*\{\{date\}\}/, "") ?? id}</option>)}
          </select>
        </Field>
        {Object.entries(spec.fields).map(([name, fieldSpec]) => (
          <Field key={name} title={FIELD_TEXT[name]?.optionLabel ?? name}>
            {fieldSpec.type === "bool" ? (
              <select onChange={(event) => setFields({ ...fields, [name]: event.target.value })} style={input} value={String(fields[name] ?? "false")}>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            ) : (
              <input onChange={(event) => setFields({ ...fields, [name]: event.target.value })} style={input} value={String(fields[name] ?? "")} />
            )}
          </Field>
        ))}
      </div>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
        <button onClick={() => { const test = ensure(); test.fire(trigger, Object.fromEntries(Object.entries(spec.fields).map(([name, fieldSpec]) => [name, readTypedField(fieldSpec.type, fields[name] ?? (fieldSpec.type === "bool" ? false : ""))]))); after(test); }} style={accentButton} type="button">Fire the trigger</button>
        <input aria-label="Days to move time on" inputMode="numeric" min={1} onChange={(event) => setDays(Math.max(1, Math.round(Number(event.target.value) || 1)))} style={{ ...input, width: "5.5rem" }} type="number" value={days} />
        <button onClick={() => { const test = ensure(); test.advance(days); after(test); }} style={button} type="button">Move time on</button>
        <button onClick={() => { setRun(null); setSnapshot(null); }} style={button} type="button">Start again</button>
      </div>
      {mod.panels.some((panel) => panel.rows.some((row) => row.kind === "button")) ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          {mod.panels.flatMap((panel) => panel.rows.filter((row) => row.kind === "button").map((row) => (
            <button data-no-translate="" key={`${panel.id}-${row.id}`} onClick={() => { const test = ensure(); test.press(mod.id, panel.title, row.label); after(test); }} style={button} type="button">{`${panel.title}: ${row.label}`}</button>
          )))}
        </div>
      ) : null}
      {snapshot ? (
        <div aria-live="polite" style={{ ...card, display: "grid", fontSize: "0.78rem", gap: "0.35rem", lineHeight: 1.5 }}>
          <div>{`Date: ${snapshot.date} · turn ${snapshot.round}`}</div>
          {(snapshot.log.at(-1)?.applied ?? []).map((entry, index) => <div data-no-translate="" key={`a${index}`} style={{ color: ACCENT }}>{`${entry.op}(${Object.values(entry.args ?? {}).map((value) => JSON.stringify(value)).join(", ")})`}</div>)}
          {(snapshot.log.at(-1)?.refused ?? []).map((entry, index) => <div data-no-translate="" key={`r${index}`} style={{ color: "#fca5a5" }}>{`${entry.op}: ${entry.reason}`}</div>)}
          {(snapshot.log.at(-1)?.messages ?? []).map((entry, index) => <div data-no-translate="" key={`m${index}`}>{entry.title ? `${entry.title}: ${entry.text}` : entry.text}</div>)}
          {snapshot.log.at(-1)?.overBudget ? <div style={{ color: "#fca5a5" }}>A program ran past its step budget and was stopped.</div> : null}
          {snapshot.asks.map((ask) => (
            <div key={ask.id} style={{ display: "grid", gap: "0.3rem" }}>
              <div data-no-translate="" style={warn}>{ask.question}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                {ask.options.map((option) => <button data-no-translate="" key={option} onClick={() => { run.answer(ask.id, option); after(run); }} style={button} type="button">{option}</button>)}
              </div>
            </div>
          ))}
          {Object.entries(snapshot.modStats?.[mod.id]?.[country] ?? {}).map(([stat, value]) => (
            <div data-no-translate="" key={stat}>{`${mod.stats.find((entry) => entry.id === stat)?.name ?? stat}: ${value}`}</div>
          ))}
          {Object.entries(snapshot.vars).flatMap(([key, vars]) => Object.entries(vars).map(([name, value]) => (
            <div data-no-translate="" key={`${key}-${name}`} style={hint}>{`${name}: ${Array.isArray(value) ? value.join(", ") || "—" : String(value)}`}</div>
          )))}
        </div>
      ) : null}
    </div>
  );
};

// What Save is called and says it did: a general mod is saved on the device; a
// scenario's is kept in the scenario's form (ScenarioModsPanel.jsx).
const SAVE_WORDS = Object.freeze({ button: "Save", done: "Saved." });

// Props: mod (as being made), scenarios (the player's, for names and the Test), onSave(mod) → result, onClose, saveWords.
const ModEditor = ({ mod: initial, scenarios = [], onSave, onClose, saveWords = SAVE_WORDS }) => {
  const isMobile = useIsMobile();
  const [mod, setMod] = useState(initial);
  const [section, setSection] = useState("about");
  // What the editors keep while this mod is open, whichever section is shown: the text of a program
  // or a sprite's scripts that does not read yet, kept across a switch of section (stageEdits.js).
  const memory = useRef(null);
  if (!memory.current) memory.current = createEditorMemory();
  const [programId, setProgramId] = useState(initial.programs[0]?.id ?? "");
  const [scenarioId, setScenarioId] = useState(scenarios[0]?.id ?? "");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const scenario = useScenarioNames(scenarioId);
  const checked = useMemo(() => normalizeMod(mod), [mod]);
  const changes = useMemo(() => modWorldChanges(checked.mod ?? mod), [checked, mod]);
  const set = (patch) => setMod((current) => ({ ...current, ...patch }));
  const program = mod.programs.find((entry) => entry.id === programId) ?? mod.programs[0] ?? null;
  const names = useMemo(() => ({
    ...scenario.names,
    modStats: mod.stats.map((stat) => ({ value: stat.name, label: stat.name })),
    panels: mod.panels.map((panel) => panel.title),
    panelButtons: mod.panels.flatMap((panel) => panel.rows.filter((row) => row.kind === "button").map((row) => row.label)),
  }), [scenario.names, mod.stats, mod.panels]);
  const ruleChars = mod.aiRules.reduce((sum, rule) => sum + String(rule.text ?? "").length, 0);

  const save = async () => {
    setSaving(true);
    setStatus("");
    const result = await onSave(mod);
    setSaving(false);
    setStatus(result?.ok ? saveWords.done : "It could not be saved: fix the problems above.");
  };

  return (
    <div style={{ display: "grid", gap: "0.8rem" }}>
      <div style={{ ...card, alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.7rem", justifyContent: "space-between" }}>
        <div style={{ alignItems: "center", display: "flex", gap: "0.7rem", minWidth: 0 }}>
          <span style={{ alignItems: "center", background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", color: ACCENT, display: "flex", height: "2.8rem", justifyContent: "center", width: "2.8rem" }}><AchievementIcon name={mod.icon || "gear"} size={24} /></span>
          <div style={{ minWidth: 0 }}>
            <div data-no-translate="" style={{ fontSize: "1rem", fontWeight: 800 }}>{mod.name || "Untitled mod"}</div>
            <div style={{ ...hint, ...(changes.blocksGlobal ? warn : {}) }}>
              {changes.blocksGlobal
                ? "Changes the world: games using it earn only their scenario's achievements."
                : "Shows and counts only: games using it keep every achievement."}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <button onClick={onClose} style={button} type="button">Close</button>
          <button disabled={saving} onClick={save} style={accentButton} type="button">{saving ? "Saving…" : saveWords.button}</button>
        </div>
      </div>
      {status ? <div aria-live="polite" style={{ ...hint, color: status === saveWords.done || status.startsWith("Saved as") ? ACCENT : "#fca5a5" }}>{status}</div> : null}
      {!checked.ok ? (
        <ul role="alert" style={{ color: "#fca5a5", fontSize: "0.74rem", lineHeight: 1.5, margin: 0, paddingLeft: "1.1rem" }}>
          {[...new Set(checked.problems.map((entry) => entry.code))].slice(0, 6).map((code) => <li key={code}>{problemText(code, { kind: "mod" })}</li>)}
        </ul>
      ) : null}
      <div role="tablist" aria-label="Parts of the mod" style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
        {SECTIONS.map((entry) => (
          <button aria-selected={section === entry.id} key={entry.id} onClick={() => setSection(entry.id)} role="tab" style={section === entry.id ? accentButton : button} type="button">{entry.label}</button>
        ))}
      </div>

      {section === "about" ? (
        <div style={{ ...card, display: "grid", gap: "0.65rem" }}>
          <div style={{ display: "grid", gap: "0.6rem", gridTemplateColumns: isMobile ? "1fr" : "2fr 1fr 2fr" }}>
            <Field title="Name"><input data-no-translate="" maxLength={MOD_LIMITS.name} onChange={(event) => set({ name: event.target.value, ...(initial.__new ? { id: modIdFromName(event.target.value) } : {}) })} style={input} value={mod.name} /></Field>
            <Field title="Version"><input data-no-translate="" maxLength={MOD_LIMITS.version} onChange={(event) => set({ version: event.target.value })} style={input} value={mod.version} /></Field>
            <Field title="Author"><input data-no-translate="" maxLength={MOD_LIMITS.author} onChange={(event) => set({ author: event.target.value })} style={input} value={mod.author} /></Field>
          </div>
          <Field title="Description" note="What a player reads before turning it on.">
            <textarea data-no-translate="" maxLength={MOD_LIMITS.description} onChange={(event) => set({ description: event.target.value })} rows={3} style={{ ...input, resize: "vertical" }} value={mod.description} />
          </Field>
          <div>
            <span style={label}>Icon</span>
            <div role="radiogroup" aria-label="Icon" style={{ display: "grid", gap: "0.3rem", gridTemplateColumns: "repeat(auto-fill, minmax(2.6rem, 1fr))" }}>
              {ACHIEVEMENT_ICONS.map((icon) => (
                <button aria-checked={mod.icon === icon} aria-label={`Icon: ${icon}`} key={icon} onClick={() => set({ icon })} role="radio" style={{ alignItems: "center", background: mod.icon === icon ? "rgba(0,0,0,0.42)" : "rgba(255,255,255,0.04)", border: `1px solid ${mod.icon === icon ? "rgba(43,193,243,0.6)" : "rgba(255,255,255,0.1)"}`, borderRadius: "10px", color: mod.icon === icon ? ACCENT : "rgba(255,255,255,0.78)", cursor: "pointer", display: "flex", height: "2.6rem", justifyContent: "center" }} title={icon} type="button">
                  <AchievementIcon name={icon} size={20} />
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {section === "programs" ? (
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            {mod.programs.map((entry) => (
              <button data-no-translate="" key={entry.id} onClick={() => setProgramId(entry.id)} style={entry.id === program?.id ? accentButton : button} type="button">{entry.name}</button>
            ))}
            <button
              disabled={mod.programs.length >= MOD_LIMITS.programs}
              onClick={() => {
                const id = freeId(mod.programs.map((entry) => entry.id), "program");
                set({ programs: [...mod.programs, { id, name: `Program ${mod.programs.length + 1}`, program: { format: "oh-mod-program", version: 1, variables: [], scripts: [] } }] });
                setProgramId(id);
              }}
              style={button}
              type="button"
            >
              Add a program
            </button>
          </div>
          {program ? (
            <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
              <div style={{ alignItems: "end", display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                <div style={{ flex: "1 1 14rem" }}>
                  <Field title="Program name"><input data-no-translate="" maxLength={MOD_LIMITS.programName} onChange={(event) => set({ programs: mod.programs.map((entry) => (entry.id === program.id ? { ...entry, name: event.target.value } : entry)) })} style={input} value={program.name} /></Field>
                </div>
                <button disabled={mod.programs.length <= 1} onClick={() => { memory.current.drafts.delete(`program:${program.id}`); set({ programs: mod.programs.filter((entry) => entry.id !== program.id) }); setProgramId(""); }} style={dangerButton} type="button">Delete this program</button>
              </div>
              <Suspense fallback={<div style={hint}>Opening the editor…</div>}>
                <ProgramEditor
                  draft={memory.current.draftOf(`program:${program.id}`)}
                  height={isMobile ? "60vh" : "32rem"}
                  key={program.id}
                  kind="mod"
                  names={names}
                  onChange={(report) => set({ programs: mod.programs.map((entry) => (entry.id === program.id ? { ...entry, program: report.program } : entry)) })}
                  program={program.program}
                />
              </Suspense>
            </div>
          ) : null}
        </div>
      ) : null}

      {section === "figures" ? (
        <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
          <div style={hint}>The mod's own figures, for every country: shown in the country panel, set and changed by its programs. They change nothing else.</div>
          {mod.stats.map((stat, index) => (
            <div key={index} style={{ alignItems: "end", display: "grid", gap: "0.45rem", gridTemplateColumns: isMobile ? "1fr 1fr" : "2fr 1.4fr 1fr 1fr 1fr auto" }}>
              <Field title="Name"><input data-no-translate="" maxLength={MOD_LIMITS.statName} onChange={(event) => set({ stats: mod.stats.map((entry, at) => (at === index ? { ...entry, name: event.target.value, ...(entry.__new ? { id: event.target.value.replace(/[^A-Za-z0-9_]/g, "").replace(/^[^A-Za-z]+/, "").slice(0, 40) || entry.id } : {}) } : entry)) })} style={input} value={stat.name} /></Field>
              <Field title="Key"><input data-no-translate="" onChange={(event) => set({ stats: mod.stats.map((entry, at) => (at === index ? { ...entry, id: event.target.value } : entry)) })} style={input} value={stat.id} /></Field>
              {[["initial", "Starts at"], ["min", "Lowest"], ["max", "Highest"]].map(([key, title]) => (
                <Field key={key} title={title}><input inputMode="decimal" onChange={(event) => set({ stats: mod.stats.map((entry, at) => (at === index ? { ...entry, [key]: event.target.value === "" ? undefined : Number(event.target.value) } : entry)) })} style={input} type="number" value={stat[key] ?? ""} /></Field>
              ))}
              <button aria-label={`Remove the figure ${stat.name}`} onClick={() => set({ stats: mod.stats.filter((_, at) => at !== index) })} style={dangerButton} type="button">×</button>
            </div>
          ))}
          <div><button disabled={mod.stats.length >= MOD_LIMITS.stats} onClick={() => set({ stats: [...mod.stats, { id: `figure${mod.stats.length + 1}`, name: `Figure ${mod.stats.length + 1}`, initial: 50, min: 0, max: 100, __new: true }] })} style={button} type="button">Add a figure</button></div>
        </div>
      ) : null}

      {section === "rules" ? (
        <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
          <div style={hint}>Words added to the AI's instructions in every game using this mod, as rules of that game. A mod with AI rules changes how the world is written: games using it earn only their scenario's achievements.</div>
          {mod.aiRules.map((rule, index) => (
            <div key={index} style={{ display: "grid", gap: "0.3rem" }}>
              <textarea aria-label={`AI rule ${index + 1}`} data-no-translate="" maxLength={MOD_LIMITS.aiRule} onChange={(event) => set({ aiRules: mod.aiRules.map((entry, at) => (at === index ? { ...entry, text: event.target.value } : entry)) })} rows={2} style={{ ...input, resize: "vertical" }} value={rule.text} />
              <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between" }}>
                <span style={hint}>{`${String(rule.text ?? "").length} of ${MOD_LIMITS.aiRule}`}</span>
                <button onClick={() => set({ aiRules: mod.aiRules.filter((_, at) => at !== index) })} style={{ ...dangerButton, minHeight: "1.9rem" }} type="button">Remove</button>
              </div>
            </div>
          ))}
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.6rem", justifyContent: "space-between" }}>
            <button disabled={mod.aiRules.length >= MOD_LIMITS.aiRules} onClick={() => set({ aiRules: [...mod.aiRules, { id: freeId(mod.aiRules.map((entry) => entry.id), "rule"), text: "" }] })} style={button} type="button">Add a rule</button>
            <span style={{ ...hint, ...(ruleChars > MOD_LIMITS.aiRulesTotal ? { color: "#fca5a5" } : {}) }}>{`${ruleChars} of ${MOD_LIMITS.aiRulesTotal} letters in all`}</span>
          </div>
        </div>
      ) : null}

      {section === "panels" ? (
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <div style={hint}>Simple panels in the game, behind its Mods button: words, the player's figures of this mod, a count kept by a program, and buttons that run the mod ("when a button of this mod is pressed").</div>
          {mod.panels.map((panel, panelIndex) => {
            const setPanel = (patch) => set({ panels: mod.panels.map((entry, at) => (at === panelIndex ? { ...entry, ...patch } : entry)) });
            const setRow = (rowIndex, patch) => setPanel({ rows: panel.rows.map((row, at) => (at === rowIndex ? { ...row, ...patch } : row)) });
            return (
              <div key={panelIndex} style={{ ...card, display: "grid", gap: "0.5rem" }}>
                <div style={{ alignItems: "end", display: "flex", gap: "0.5rem" }}>
                  <div style={{ flex: 1 }}><Field title="Panel title"><input data-no-translate="" maxLength={MOD_LIMITS.panelTitle} onChange={(event) => setPanel({ title: event.target.value })} style={input} value={panel.title} /></Field></div>
                  <button onClick={() => set({ panels: mod.panels.filter((_, at) => at !== panelIndex) })} style={dangerButton} type="button">Remove the panel</button>
                </div>
                {panel.rows.map((row, rowIndex) => (
                  <div key={rowIndex} style={{ alignItems: "center", display: "grid", gap: "0.4rem", gridTemplateColumns: isMobile ? "1fr" : "8rem 1fr 1fr auto" }}>
                    <select aria-label="Kind of row" onChange={(event) => setRow(rowIndex, { kind: event.target.value })} style={input} value={row.kind}>
                      <option value="label">Words</option>
                      <option value="stat">A figure</option>
                      <option value="var">A count</option>
                      <option value="button">A button</option>
                    </select>
                    {row.kind === "stat" ? (
                      <select aria-label="Figure" onChange={(event) => setRow(rowIndex, { stat: event.target.value })} style={input} value={row.stat ?? ""}>
                        <option value="">(choose)</option>
                        {mod.stats.map((stat) => <option data-no-translate="" key={stat.id} value={stat.id}>{stat.name}</option>)}
                      </select>
                    ) : row.kind === "var" ? (
                      <select aria-label="Count" onChange={(event) => { const [programKey, name] = event.target.value.split("\u0000"); setRow(rowIndex, { program: programKey, name }); }} style={input} value={`${row.program ?? ""}\u0000${row.name ?? ""}`}>
                        <option value={"\u0000"}>(choose)</option>
                        {mod.programs.flatMap((entry) => (entry.program?.variables ?? []).map((variable) => <option data-no-translate="" key={`${entry.id}-${variable.name}`} value={`${entry.id}\u0000${variable.name}`}>{`${entry.name}: ${variable.name}`}</option>))}
                      </select>
                    ) : <span />}
                    <input aria-label={row.kind === "label" ? "Words" : "Label"} data-no-translate="" maxLength={MOD_LIMITS.rowText} onChange={(event) => setRow(rowIndex, row.kind === "label" ? { text: event.target.value } : { label: event.target.value })} placeholder={row.kind === "button" ? "Pray" : ""} style={input} value={(row.kind === "label" ? row.text : row.label) ?? ""} />
                    <button aria-label="Remove the row" onClick={() => setPanel({ rows: panel.rows.filter((_, at) => at !== rowIndex) })} style={dangerButton} type="button">×</button>
                  </div>
                ))}
                <div><button disabled={panel.rows.length >= MOD_LIMITS.panelRows} onClick={() => setPanel({ rows: [...panel.rows, { kind: "label", text: "" }] })} style={button} type="button">Add a row</button></div>
              </div>
            );
          })}
          <div><button disabled={mod.panels.length >= MOD_LIMITS.panels} onClick={() => set({ panels: [...mod.panels, { id: freeId(mod.panels.map((entry) => entry.id), "panel"), title: mod.name, rows: [] }] })} style={button} type="button">Add a panel</button></div>
        </div>
      ) : null}

      {section === "stage" ? (
        <Suspense fallback={<div style={hint}>Opening the stage…</div>}>
          <StageSection memory={memory.current} mod={mod} scenarioNames={scenario.names} set={set} />
        </Suspense>
      ) : null}

      {section === "test" ? (
        <div style={card}>
          {scenarios.length ? (
            <TestSection mod={mod} scenario={scenario} scenarioId={scenarioId} scenarios={scenarios} setScenarioId={setScenarioId} />
          ) : (
            <div style={hint}>Add a scenario to your library to test the mod against it.</div>
          )}
        </div>
      ) : null}

      {section === "share" ? (
        <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
          <div style={hint}>Save the mod as a file to send anyone, or publish it on the community hub, where the hub checks it before others can install it.</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
            <button disabled={!checked.ok} onClick={() => void exportModFile(checked.mod).then(({ fileName }) => setStatus(`Saved as ${fileName}.`))} style={button} type="button">Save as a file</button>
            <button disabled={!checked.ok} onClick={() => void publishMod(checked.mod).then(({ fileName }) => setStatus(`Saved as ${fileName}: drag it into the form that opened.`))} style={accentButton} type="button">Publish to the community</button>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default ModEditor;
