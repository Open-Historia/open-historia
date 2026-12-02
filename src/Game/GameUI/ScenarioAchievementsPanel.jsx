/*! Open Historia — the Workshop's Achievements tab © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "scenario creators should be able to create achievements for basically
// anything using block code like scratch so they can make their own custom
// sequences" (the owner, 2026-12-01).
//
// A scenario's own achievements (world.achievements, runtime/achievements/
// definitions.js): each a name, what it asks, an icon from the game's set,
// whether it is hidden until unlocked, an optional progress bar, and its
// program, built with blocks (Editor/achievements/AchievementBlockEditor.jsx).
// Part of the editor's form, as the unit types are: the drawer's Save writes
// them (libraryBar.jsx handleSave), with the format and its version, so a game
// made from the scenario carries them and the hub carries them in its file.
//
// An achievement the game would refuse (a program past its budget, a name
// left empty) is shown here with why, in plain words; the game skips it and
// runs the rest. Test runs one achievement against this scenario's world as it
// stands here, with a trigger fired by hand (Editor/achievements/workshopTest.js);
// it changes nothing.
//
// The author's own words (names, descriptions) are the scenario's text, shown
// as written: data-no-translate.

import React, { Suspense, lazy, useEffect, useMemo, useState } from "react";

import { useTouchPrimary } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { downloadScenarioJsonAsset } from "../../runtime/library.js";
import { buildRegionCatalogForMap } from "../../runtime/assets.js";
import { statPathsOf } from "../../runtime/statPaths.js";
import { normalizeStatSheetDefinition } from "../../runtime/statIndexDefinitions.js";
import { PROGRAM_FORMAT, PROGRAM_VERSION, VARIABLE_SCOPES, VARIABLE_TYPES, isVariableName, programHash } from "../../runtime/achievements/programFormat.js";
import { TRIGGERS, TRIGGER_IDS } from "../../runtime/achievements/triggers.js";
import {
  ACHIEVEMENT_ICONS,
  MAX_DESCRIPTION,
  MAX_PROGRESS_TARGET,
  MAX_SCENARIO_ACHIEVEMENTS,
  MAX_TITLE,
  normalizeAchievement,
  normalizeScenarioAchievements,
  scenarioAchievementsRecord,
} from "../../runtime/achievements/definitions.js";
import { GLOBAL_ACHIEVEMENTS } from "../../runtime/achievements/globalAchievements.js";
import { AchievementIcon } from "./achievements/achievementIcons.jsx";
import { pickerRegionRows } from "./scriptedEventAuthoring.js";
import { FIELD_TEXT, TRIGGER_TEXT } from "../../Editor/achievements/blockDefinitions.js";
import { createWorkshopTest, readTypedField } from "../../Editor/achievements/workshopTest.js";

const AchievementBlockEditor = lazy(() => import("../../Editor/achievements/AchievementBlockEditor.jsx"));

const ACCENT = "#2bc1f3";

// What each of the format's problems means, for the author.
const PROBLEM_TEXT = Object.freeze({
  "not-a-program": "Its program could not be read.",
  "wrong-format": "This was written for another kind of file.",
  "bad-version": "Its version number could not be read.",
  "newer-version": "It was made with a newer version of Open Historia. Update the game to use it.",
  "not-a-list": "A list in its program could not be read.",
  "too-many-variables": "It has more variables than an achievement may have.",
  "bad-variable": "One of its variables could not be read.",
  "bad-variable-name": "A variable needs a name of letters, digits, spaces, dashes or underscores, at most 40 long.",
  "duplicate-variable": "Two of its variables have the same name.",
  "bad-scope": "A variable is kept neither for this game nor for every game.",
  "bad-variable-type": "A variable is of no kind the game knows.",
  "bad-initial": "A variable's starting value does not fit its kind.",
  "too-deep": "Its blocks are nested too deeply.",
  "unknown-value": "One of its blocks is of a kind this version of the game does not know.",
  "missing-value": "A slot that needs a value is empty.",
  "bad-number": "A number block holds no number.",
  "bad-text": "A text block holds too much text.",
  "bad-bool": "A yes-or-no block holds neither.",
  "unknown-field": "A trigger's detail is used under a trigger that does not give it.",
  "unknown-variable": "A block uses a variable this achievement does not have.",
  "not-a-set": "A list block is used on a variable that is not a list.",
  "not-a-number": "A number block is used on a variable that is not a number.",
  "set-not-settable": "A list variable is set with a single value; add to it instead.",
  "wrong-type": "A block is in a slot of another kind: a number where a yes-or-no is needed, or the like.",
  "missing-trigger": "A script has no trigger.",
  "unknown-trigger": "A script's trigger is of a kind this version of the game does not know.",
  "bad-date": "A date must be written as year-month-day, for example 1945-05-08.",
  "unknown-statement": "One of its blocks is of a kind this version of the game does not know.",
  "missing-statement": "A step of a script could not be read.",
  "bad-toast": "A message must have words, at most 160 letters.",
  "no-scripts": "It has no script: put a trigger block and something under it.",
  "too-many-scripts": "It has more scripts than an achievement may have (16).",
  "bad-script": "A script could not be read.",
  "too-many-nodes": "Its program is larger than an achievement may be (600 blocks).",
  "not-an-achievement": "This achievement could not be read.",
  "bad-id": "Its id could not be read.",
  "bad-title": "It needs a name of at most 80 letters.",
  "bad-description": "Its description is longer than 240 letters.",
  "bad-category": "Its category is of no kind the game knows.",
  "bad-target": "Its progress bar needs a goal between 1 and 100000.",
  "too-many-achievements": "A scenario may have at most 100 achievements; this one is past them.",
  "duplicate-id": "Two achievements share one id.",
});
const problemText = (code) => PROBLEM_TEXT[code] ?? PROBLEM_TEXT["not-an-achievement"];

const WAIT_TEXT = Object.freeze({
  until: "Waiting until a condition holds.",
  held: "Waiting until a condition has held long enough.",
  days: "Waiting for days to pass.",
  hold: "Keeping a condition true.",
});

const SCOPE_LABELS = Object.freeze({ game: "In this game", profile: "In every game on this device" });
const TYPE_LABELS = Object.freeze({ number: "Number", text: "Text", bool: "Yes or no", set: "List of names" });

const cardStyle = {
  background: "rgba(255,255,255,0.03)",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "14px",
  padding: "0.8rem 0.85rem",
};
const inputStyle = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "10px",
  boxSizing: "border-box",
  color: "#f8fafc",
  fontFamily: "inherit",
  fontSize: "0.8rem",
  minHeight: "2.3rem",
  outline: "none",
  padding: "0.5rem 0.65rem",
  width: "100%",
};
const labelStyle = { color: "rgba(255,255,255,0.58)", display: "block", fontSize: "0.63rem", fontWeight: 700, letterSpacing: "0.05em", marginBottom: "0.3rem", textTransform: "uppercase" };
const hintStyle = { color: "rgba(255,255,255,0.52)", fontSize: "0.72rem", lineHeight: 1.5 };
const buttonStyle = {
  alignItems: "center",
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "10px",
  color: "#f4f4f5",
  cursor: "pointer",
  display: "inline-flex",
  fontFamily: "inherit",
  fontSize: "0.78rem",
  fontWeight: 650,
  gap: "0.35rem",
  justifyContent: "center",
  minHeight: "2.2rem",
  padding: "0 0.8rem",
};
const accentButton = { ...buttonStyle, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.45)", color: "#e6f7fe" };
const dangerButton = { ...buttonStyle, background: "rgba(127,29,29,0.34)", borderColor: "rgba(248,113,113,0.28)", color: "#fecaca" };
const touchFit = (style, touch) => (touch ? { ...style, minHeight: undefined } : style);

// A first program, so a new achievement does something the author can read and change.
const starterProgram = () => ({
  format: PROGRAM_FORMAT,
  version: PROGRAM_VERSION,
  variables: [],
  scripts: [{
    when: { trigger: "war_ended", filter: { op: "=", a: { op: "field", name: "result" }, b: { op: "text", value: "won" } } },
    do: [{ op: "unlock" }],
  }],
});

const freeId = (list, stem = "achievement") => {
  const taken = new Set(list.map((entry) => entry?.id));
  for (let index = 1; index <= MAX_SCENARIO_ACHIEVEMENTS * 4; index += 1) {
    const id = `${stem}-${index}`;
    if (!taken.has(id)) return id;
  }
  return `${stem}-${Date.now().toString(36)}`;
};

// The scenario's regions, read the way the Workshop's region picker reads them.
let regionCache = null;
const loadScenarioRegions = (scenarioId, world) => {
  const key = `${scenarioId}|${world?.customRegions ? 1 : 0}`;
  if (regionCache?.key === key) return regionCache.promise;
  const promise = (async () => {
    const geojson = world?.customRegions && scenarioId
      ? await downloadScenarioJsonAsset(scenarioId, "regionsGeojson", { coarse: true }).catch(() => null)
      : null;
    const own = Array.isArray(geojson?.features) && geojson.features.length ? geojson : null;
    const catalog = own ? [] : await buildRegionCatalogForMap(null).catch(() => []);
    return pickerRegionRows({ geojson: own, catalog, ownerOverrides: null });
  })();
  regionCache = { key, promise };
  promise.catch(() => { if (regionCache?.promise === promise) regionCache = null; });
  return promise;
};

const Field = ({ label, children, hint }) => (
  <label style={{ display: "block" }}>
    <span style={labelStyle}>{label}</span>
    {children}
    {hint ? <span style={{ ...hintStyle, display: "block", marginTop: "0.25rem" }}>{hint}</span> : null}
  </label>
);

const Problems = ({ problems }) => (problems?.length ? (
  <ul role="alert" style={{ color: "#fca5a5", fontSize: "0.74rem", lineHeight: 1.5, margin: "0.4rem 0 0", paddingLeft: "1.1rem" }}>
    {[...new Set(problems.map((entry) => entry.code))].slice(0, 6).map((code) => <li key={code}>{problemText(code)}</li>)}
  </ul>
) : null);

// The variables an achievement keeps, as a small form.
const VariablesForm = ({ variables, onChange, touch }) => {
  const [name, setName] = useState("");
  const [type, setType] = useState("number");
  const [scope, setScope] = useState("game");
  const clash = variables.some((variable) => variable.name.toLowerCase() === name.trim().toLowerCase());
  const valid = isVariableName(name.trim()) && !clash;
  const add = () => {
    if (!valid) return;
    onChange([...variables, { name: name.trim(), scope, type, ...(type === "number" ? { initial: 0 } : type === "text" ? { initial: "" } : type === "bool" ? { initial: false } : {}) }]);
    setName("");
  };
  return (
    <div style={{ display: "grid", gap: "0.5rem" }}>
      {variables.length === 0 ? (
        <div style={hintStyle}>No variables yet. A variable counts or remembers something for this achievement, such as the wars won so far.</div>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          {variables.map((variable) => (
            <span key={variable.name} style={{ alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "999px", display: "inline-flex", fontSize: "0.74rem", gap: "0.4rem", padding: "0.2rem 0.3rem 0.2rem 0.65rem" }}>
              <span data-no-translate="">{variable.name}</span>
              <span style={{ color: "rgba(255,255,255,0.5)" }}>{`${TYPE_LABELS[variable.type] ?? variable.type} · ${SCOPE_LABELS[variable.scope] ?? variable.scope}`}</span>
              <button aria-label={`Remove the variable ${variable.name}`} className="oh-tap" onClick={() => onChange(variables.filter((entry) => entry !== variable))} style={touchFit({ ...buttonStyle, minHeight: "1.6rem", padding: "0 0.45rem" }, touch)} type="button">×</button>
            </span>
          ))}
        </div>
      )}
      <div style={{ alignItems: "end", display: "grid", gap: "0.45rem", gridTemplateColumns: "repeat(auto-fit, minmax(8rem, 1fr))" }}>
        <Field label="New variable">
          <input aria-label="New variable" maxLength={40} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") add(); }} placeholder="wars won" style={inputStyle} value={name} />
        </Field>
        <Field label="Kind">
          <select onChange={(event) => setType(event.target.value)} style={inputStyle} value={type}>
            {VARIABLE_TYPES.map((entry) => <option key={entry} value={entry}>{TYPE_LABELS[entry] ?? entry}</option>)}
          </select>
        </Field>
        <Field label="Kept">
          <select onChange={(event) => setScope(event.target.value)} style={inputStyle} value={scope}>
            {VARIABLE_SCOPES.map((entry) => <option key={entry} value={entry}>{SCOPE_LABELS[entry] ?? entry}</option>)}
          </select>
        </Field>
        <button className="oh-tap-row" disabled={!valid} onClick={add} style={touchFit({ ...buttonStyle, opacity: valid ? 1 : 0.5 }, touch)} type="button">Add variable</button>
      </div>
      {name.trim() && clash ? <div style={{ ...hintStyle, color: "#fde68a" }}>This achievement already has a variable by that name.</div> : null}
    </div>
  );
};

// Test: fire a trigger by hand at the achievement and see what it did.
const TestPanel = ({ achievement, world, country, gameDate, catalog, scenarioName, touch }) => {
  const checked = useMemo(() => normalizeAchievement(achievement, { source: "scenario" }), [achievement]);
  const [trigger, setTrigger] = useState(achievement?.program?.scripts?.[0]?.when?.trigger || "war_ended");
  const [fields, setFields] = useState({});
  const [hatDate, setHatDate] = useState(achievement?.program?.scripts?.[0]?.when?.date || "");
  const [days, setDays] = useState(30);
  const [run, setRun] = useState(null);
  const [snapshot, setSnapshot] = useState(null);

  if (!checked.ok) return <div style={hintStyle}>Fix the problems above to test this achievement.</div>;
  const ensure = () => {
    if (run) return run;
    const next = createWorkshopTest({ def: checked.def, world, country, gameDate, catalog, scenarioName });
    setRun(next);
    return next;
  };
  const fire = () => {
    const test = ensure();
    const payload = Object.fromEntries(Object.entries(TRIGGERS[trigger]?.fields ?? {}).map(([name, spec]) => [name, readTypedField(spec.type, fields[name] ?? (spec.type === "bool" ? false : ""))]));
    test.fire(trigger, payload, { date: TRIGGERS[trigger]?.date ? hatDate : "" });
    setSnapshot(test.snapshot());
  };
  const advance = () => {
    const test = ensure();
    test.advance(days);
    setSnapshot(test.snapshot());
  };
  const reset = () => {
    setRun(null);
    setSnapshot(null);
  };
  const spec = TRIGGERS[trigger] ?? { fields: {} };
  return (
    <div style={{ display: "grid", gap: "0.6rem" }}>
      <div style={hintStyle}>
        Fire a trigger by hand, as the game would, against this scenario as it is here. Nothing is saved and nothing in the scenario changes.
      </div>
      <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}>
        <Field label="Trigger">
          <select onChange={(event) => { setTrigger(event.target.value); setFields({}); }} style={inputStyle} value={trigger}>
            {TRIGGER_IDS.map((id) => <option key={id} value={id}>{TRIGGER_TEXT[id]?.hatLabel?.replace(/\s*\{\{date\}\}/, "") ?? id}</option>)}
          </select>
        </Field>
        {spec.date ? (
          <Field label="Date">
            <input onChange={(event) => setHatDate(event.target.value)} placeholder="1945-05-08" style={inputStyle} value={hatDate} />
          </Field>
        ) : null}
        {Object.entries(spec.fields).map(([name, fieldSpec]) => (
          <Field key={name} label={FIELD_TEXT[name]?.optionLabel ?? name} hint={fieldSpec.type === "list" ? "Names, separated by commas." : undefined}>
            {fieldSpec.type === "bool" ? (
              <select onChange={(event) => setFields({ ...fields, [name]: event.target.value })} style={inputStyle} value={String(fields[name] ?? "false")}>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            ) : (
              <input inputMode={fieldSpec.type === "number" ? "decimal" : undefined} onChange={(event) => setFields({ ...fields, [name]: event.target.value })} style={inputStyle} value={String(fields[name] ?? "")} />
            )}
          </Field>
        ))}
      </div>
      <div style={{ alignItems: "end", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
        <button className="oh-tap-row" onClick={fire} style={touchFit(accentButton, touch)} type="button">Fire the trigger</button>
        <label style={{ alignItems: "center", display: "inline-flex", gap: "0.4rem" }}>
          <input aria-label="Days to move time on" inputMode="numeric" min={1} onChange={(event) => setDays(Math.max(1, Math.round(Number(event.target.value) || 1)))} style={{ ...inputStyle, width: "5.5rem" }} type="number" value={days} />
          <button className="oh-tap-row" onClick={advance} style={touchFit(buttonStyle, touch)} type="button">Move time on</button>
        </label>
        <button className="oh-tap-row" onClick={reset} style={touchFit(buttonStyle, touch)} type="button">Start again</button>
      </div>
      {snapshot ? (
        <div aria-live="polite" style={{ ...cardStyle, display: "grid", fontSize: "0.78rem", gap: "0.35rem", lineHeight: 1.5 }}>
          <div style={{ color: snapshot.unlocked ? ACCENT : "#f4f4f5", fontWeight: 800 }}>
            {snapshot.unlocked ? "Unlocked." : "Not unlocked yet."}
          </div>
          <div>{`Date: ${snapshot.date} · turn ${snapshot.round}`}</div>
          {snapshot.target ? <div>{`Progress: ${snapshot.progress} of ${snapshot.target}`}</div> : null}
          {Object.keys(snapshot.vars).length ? (
            <div>
              {Object.entries(snapshot.vars).map(([name, value]) => (
                <div key={name} data-no-translate="">{`${name}: ${Array.isArray(value) ? value.join(", ") || "—" : String(value)}`}</div>
              ))}
            </div>
          ) : null}
          {snapshot.waiting.length ? snapshot.waiting.map((wait) => (
            <div key={`${wait.script}-${wait.kind}`} style={{ color: "#fde68a" }}>
              {wait.kind === "event"
                ? (wait.trigger === "date_reached" ? `Waiting for the date ${wait.date}.` : `Waiting for ${TRIGGER_TEXT[wait.trigger]?.optionLabel ?? wait.trigger}.`)
                : WAIT_TEXT[wait.kind] ?? WAIT_TEXT.until}
            </div>
          )) : <div style={{ color: "rgba(255,255,255,0.55)" }}>Nothing is waiting.</div>}
          {snapshot.log.at(-1)?.toasts?.map((message) => (
            <div key={message} data-no-translate="" style={{ color: ACCENT }}>{message}</div>
          ))}
          {snapshot.log.at(-1)?.overBudget ? <div style={{ color: "#fca5a5" }}>The program ran past its step budget and was stopped.</div> : null}
        </div>
      ) : null}
    </div>
  );
};

// One achievement being edited.
const AchievementEditor = ({ achievement, problems, onChange, pickerData, world, country, gameDate, catalog, scenarioName, touch, isMobile }) => {
  const [blockReport, setBlockReport] = useState(null);
  const [testing, setTesting] = useState(false);
  const variables = Array.isArray(achievement.program?.variables) ? achievement.program.variables : [];
  const set = (patch) => onChange({ ...achievement, ...patch });
  const setVariables = (next) => set({ program: { ...(achievement.program ?? starterProgram()), variables: next } });
  const hasProgress = Boolean(achievement.progress);
  return (
    <div style={{ display: "grid", gap: "0.8rem" }}>
      <div style={{ display: "grid", gap: "0.6rem", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)" }}>
        <Field label="Name">
          <input aria-label="Name" data-no-translate="" maxLength={MAX_TITLE} onChange={(event) => set({ title: event.target.value })} style={inputStyle} value={achievement.title ?? ""} />
        </Field>
        <Field label="Description" hint="What the player must do, as the achievement list shows it.">
          <textarea aria-label="Description" data-no-translate="" maxLength={MAX_DESCRIPTION} onChange={(event) => set({ description: event.target.value })} rows={2} style={{ ...inputStyle, resize: "vertical" }} value={achievement.description ?? ""} />
        </Field>
      </div>
      <div>
        <span style={labelStyle}>Icon</span>
        <div role="radiogroup" aria-label="Icon" style={{ display: "grid", gap: "0.3rem", gridTemplateColumns: "repeat(auto-fill, minmax(2.6rem, 1fr))" }}>
          {ACHIEVEMENT_ICONS.map((icon) => {
            const chosen = (achievement.icon || "trophy") === icon;
            return (
              <button
                aria-checked={chosen}
                aria-label={`Icon: ${icon}`}
                className="oh-tap"
                key={icon}
                onClick={() => set({ icon })}
                role="radio"
                style={{
                  alignItems: "center",
                  background: chosen ? "rgba(0,0,0,0.42)" : "rgba(255,255,255,0.04)",
                  border: `1px solid ${chosen ? "rgba(43,193,243,0.6)" : "rgba(255,255,255,0.1)"}`,
                  borderRadius: "10px",
                  color: chosen ? ACCENT : "rgba(255,255,255,0.78)",
                  cursor: "pointer",
                  display: "flex",
                  height: "2.6rem",
                  justifyContent: "center",
                }}
                title={icon}
                type="button"
              >
                <AchievementIcon name={icon} size={20} />
              </button>
            );
          })}
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem" }}>
        <label style={{ alignItems: "center", display: "inline-flex", fontSize: "0.8rem", gap: "0.45rem" }}>
          <input checked={achievement.hidden === true} onChange={(event) => set({ hidden: event.target.checked })} type="checkbox" />
          Hidden until unlocked
        </label>
        <label style={{ alignItems: "center", display: "inline-flex", fontSize: "0.8rem", gap: "0.45rem" }}>
          <input checked={hasProgress} onChange={(event) => set({ progress: event.target.checked ? { target: 10, scope: "game" } : null })} type="checkbox" />
          Show a progress bar
        </label>
      </div>
      {hasProgress ? (
        <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}>
          <Field label="Goal" hint="The achievement unlocks when its progress reaches this.">
            <input inputMode="numeric" max={MAX_PROGRESS_TARGET} min={1} onChange={(event) => set({ progress: { ...achievement.progress, target: Math.max(1, Math.min(MAX_PROGRESS_TARGET, Math.round(Number(event.target.value) || 1))) } })} style={inputStyle} type="number" value={achievement.progress.target ?? 1} />
          </Field>
          <Field label="Progress kept">
            <select onChange={(event) => set({ progress: { ...achievement.progress, scope: event.target.value } })} style={inputStyle} value={achievement.progress.scope === "profile" ? "profile" : "game"}>
              <option value="game">{SCOPE_LABELS.game}</option>
              <option value="profile">{SCOPE_LABELS.profile}</option>
            </select>
          </Field>
        </div>
      ) : null}
      <div style={cardStyle}>
        <div style={{ ...labelStyle, marginBottom: "0.5rem" }}>Variables</div>
        <VariablesForm onChange={setVariables} touch={touch} variables={variables} />
      </div>
      <div>
        <div style={{ ...labelStyle, marginBottom: "0.4rem" }}>Program</div>
        <Suspense fallback={<div style={{ ...cardStyle, ...hintStyle, minHeight: "20rem" }}>Opening the block editor…</div>}>
          <AchievementBlockEditor
            height={isMobile ? "60vh" : "30rem"}
            key={achievement.id}
            onChange={(report) => {
              setBlockReport(report);
              set({ program: report.program });
            }}
            pickerData={pickerData}
            program={achievement.program ?? starterProgram()}
            variables={variables}
          />
        </Suspense>
        {blockReport && blockReport.loose > 0 ? (
          <div style={{ ...hintStyle, color: "#fde68a", marginTop: "0.35rem" }}>
            {blockReport.loose === 1 ? "1 block is not under a trigger and will not run." : `${blockReport.loose} blocks are not under a trigger and will not run.`}
          </div>
        ) : null}
        <Problems problems={problems} />
      </div>
      <div style={cardStyle}>
        <button aria-expanded={testing} className="oh-tap-row" onClick={() => setTesting(!testing)} style={touchFit({ ...buttonStyle, width: "100%" }, touch)} type="button">
          {testing ? "Hide the test" : "Test this achievement"}
        </button>
        {testing ? (
          <div style={{ marginTop: "0.6rem" }}>
            {/* A test is of the achievement as it is now: a change to it starts the test again. */}
            <TestPanel key={programHash(achievement)} achievement={achievement} catalog={catalog} country={country} gameDate={gameDate} scenarioName={scenarioName} touch={touch} world={world} />
          </div>
        ) : null}
      </div>
    </div>
  );
};

// Props: `value` the scenario's achievements as the form holds them (a list);
// `onChange(list)`; `details` the scenario's (its world); `formState` the
// editor's form (player country, date, unit types); `countryOptions` the
// countries the Workshop offers; `statsValue` the scenario's stat sheet.
const ScenarioAchievementsPanel = ({ value, onChange, details, formState = {}, countryOptions = [], statsValue = null }) => {
  const isMobile = useIsMobile();
  const touch = useTouchPrimary();
  const list = useMemo(() => (Array.isArray(value) ? value : []), [value]);
  const [openId, setOpenId] = useState(null);
  const [regions, setRegions] = useState([]);
  const world = useMemo(() => details?.data?.world ?? {}, [details]);
  const scenarioId = details?.scenario?.id ?? "";

  useEffect(() => {
    let live = true;
    loadScenarioRegions(scenarioId, world).then((rows) => { if (live) setRegions(Array.isArray(rows) ? rows : []); }).catch(() => {});
    return () => { live = false; };
  }, [scenarioId, world]);

  // What the game would make of the list as saved: each refused one with its reasons.
  const checked = useMemo(() => normalizeScenarioAchievements(scenarioAchievementsRecord(list)), [list]);
  const problemsAt = useMemo(() => new Map(checked.rejected.map((entry) => [entry.index, entry.problems])), [checked]);

  const pickerData = useMemo(() => {
    let stats = [];
    try {
      const definition = statsValue?.custom ? normalizeStatSheetDefinition(statsValue, { fallbackStandard: false }) : null;
      stats = statPathsOf({ definition }).map((row) => ({ value: row.path, label: row.label || row.path }));
    } catch {
      stats = [];
    }
    return {
      countries: countryOptions.map((option) => option?.code).filter(Boolean),
      regions: regions.map((row) => row.name),
      groups: Object.keys(world?.groups && typeof world.groups === "object" ? world.groups : {}),
      stats,
      unitTypes: (Array.isArray(formState.unitTypes) ? formState.unitTypes : []).map((type) => ({ value: type?.id || type?.name, label: type?.name || type?.id })),
      achievements: [
        ...list.filter((entry) => entry?.id).map((entry) => ({ value: entry.id, label: entry.title || entry.id })),
        ...GLOBAL_ACHIEVEMENTS.map((entry) => ({ value: entry.id, label: entry.title })),
      ],
    };
  }, [countryOptions, regions, world, statsValue, formState.unitTypes, list]);

  const catalog = useMemo(() => regions.map((row) => ({ id: row.id, name: row.name, country: row.baseOwner })), [regions]);

  const replace = (index, next) => onChange(list.map((entry, at) => (at === index ? next : entry)));
  const add = () => {
    if (list.length >= MAX_SCENARIO_ACHIEVEMENTS) return;
    const id = freeId(list);
    onChange([...list, { id, title: "New achievement", description: "", icon: "trophy", hidden: false, program: starterProgram() }]);
    setOpenId(id);
  };
  const duplicate = (index) => {
    if (list.length >= MAX_SCENARIO_ACHIEVEMENTS) return;
    const source = list[index];
    const id = freeId(list);
    const copy = { ...JSON.parse(JSON.stringify(source)), id, title: `${source.title || ""} (2)`.trim() };
    onChange([...list.slice(0, index + 1), copy, ...list.slice(index + 1)]);
    setOpenId(id);
  };
  const remove = (index) => {
    const entry = list[index];
    if (!window.confirm(`Delete the achievement "${entry?.title || entry?.id}"?`)) return;
    onChange(list.filter((_, at) => at !== index));
    if (openId === entry?.id) setOpenId(null);
  };

  return (
    <div style={{ display: "grid", gap: "0.8rem" }}>
      <div style={{ ...cardStyle, display: "grid", gap: "0.5rem" }}>
        <div style={{ color: "#fff", fontSize: "0.92rem", fontWeight: 800 }}>This scenario's achievements</div>
        <div style={hintStyle}>
          Achievements players can earn in this scenario, beside the game's own. Build what each one asks with blocks: a trigger, such as a war ending, and what happens then. Saved with the scenario, and shared with it.
        </div>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "space-between" }}>
          <span style={hintStyle}>{list.length === 1 ? "1 achievement" : `${list.length} achievements`}</span>
          <button className="oh-tap-row" disabled={list.length >= MAX_SCENARIO_ACHIEVEMENTS} onClick={add} style={touchFit(accentButton, touch)} type="button">Add an achievement</button>
        </div>
      </div>

      {list.length === 0 ? (
        <div style={{ ...cardStyle, ...hintStyle, textAlign: "center" }}>No achievements yet.</div>
      ) : list.map((achievement, index) => {
        const open = openId === achievement?.id;
        const problems = problemsAt.get(index) ?? [];
        return (
          <div key={achievement?.id ?? index} style={{ ...cardStyle, borderColor: open ? "rgba(43,193,243,0.4)" : "rgba(255,255,255,0.08)" }}>
            <div style={{ alignItems: "center", display: "flex", gap: "0.7rem" }}>
              <span style={{ alignItems: "center", background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", color: problems.length ? "#fca5a5" : ACCENT, display: "flex", flexShrink: 0, height: "2.8rem", justifyContent: "center", width: "2.8rem" }}>
                <AchievementIcon name={achievement?.icon || "trophy"} size={24} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div data-no-translate="" style={{ fontSize: "0.88rem", fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{achievement?.title || achievement?.id}</div>
                {achievement?.description ? (
                  <div data-no-translate="" style={{ ...hintStyle, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: isMobile ? "normal" : "nowrap" }}>{achievement.description}</div>
                ) : null}
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.25rem" }}>
                  {achievement?.hidden ? <span style={badge}>Hidden</span> : null}
                  {achievement?.progress ? <span style={badge}>{`Progress to ${achievement.progress.target}`}</span> : null}
                  {problems.length ? <span style={{ ...badge, borderColor: "rgba(248,113,113,0.4)", color: "#fecaca" }}>Will not run</span> : null}
                </div>
              </div>
            </div>
            {!open && problems.length ? <Problems problems={problems} /> : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.6rem" }}>
              <button aria-expanded={open} className="oh-tap-row" onClick={() => setOpenId(open ? null : achievement?.id)} style={touchFit(open ? accentButton : buttonStyle, touch)} type="button">{open ? "Close" : "Edit"}</button>
              <button className="oh-tap-row" disabled={list.length >= MAX_SCENARIO_ACHIEVEMENTS} onClick={() => duplicate(index)} style={touchFit(buttonStyle, touch)} type="button">Duplicate</button>
              <button className="oh-tap-row" onClick={() => remove(index)} style={touchFit(dangerButton, touch)} type="button">Delete</button>
            </div>
            {open ? (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", marginTop: "0.75rem", paddingTop: "0.75rem" }}>
                <AchievementEditor
                  achievement={achievement}
                  catalog={catalog}
                  country={formState.country ?? ""}
                  gameDate={formState.gameDate ?? ""}
                  isMobile={isMobile}
                  onChange={(next) => replace(index, next)}
                  pickerData={pickerData}
                  problems={problems}
                  scenarioName={formState.name ?? ""}
                  touch={touch}
                  world={world}
                />
              </div>
            ) : null}
          </div>
        );
      })}

      {checked.rejected.some((entry) => entry.index < 0) ? (
        <div role="alert" style={{ ...cardStyle, color: "#fca5a5", fontSize: "0.78rem" }}>
          {problemText(checked.rejected.find((entry) => entry.index < 0)?.problems?.[0]?.code)}
        </div>
      ) : null}
    </div>
  );
};

const badge = {
  background: "rgba(255,255,255,0.05)",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "999px",
  color: "rgba(255,255,255,0.75)",
  fontSize: "0.64rem",
  fontWeight: 700,
  padding: "0.08rem 0.45rem",
};

export default ScenarioAchievementsPanel;
