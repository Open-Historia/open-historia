/*! Open Historia — the Workshop's Mods tab © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A scenario's own mods (runtime/language/scenarioMods.js): part of the
// scenario, kept in its world beside its achievements, shipped with it in its
// bundles, exports and on the hub, and loaded into every game started from it
// (before any general mod the player has turned on). Each is edited in the mod
// editor (mods/ModEditor.jsx: programs as blocks or text, Describe it, its own
// figures, AI rules, panels, a Test against this scenario). Part of the
// editor's form, as the achievements are: the drawer's Save writes them
// (libraryBar.jsx handleSave), with the format and its version.
//
// The achievements ruling holds for them: a scenario mod that changes the
// world means a game of this scenario earns only the scenario's own
// achievements. Said here, on each mod and for the whole scenario.

import React, { Suspense, lazy, useMemo, useRef, useState } from "react";
import { blankMod, modIdFromName, modWorldChanges, normalizeMod } from "../../runtime/language/mods.js";
import { MAX_SCENARIO_MODS, normalizeScenarioMods, scenarioModsRecord } from "../../runtime/language/scenarioMods.js";
import { problemText } from "../../runtime/language/problems.js";
import { readModFileText } from "../../runtime/mods/communityMods.js";
import { acceptFor } from "../../runtime/fileAccept.js";
import { useTouchPrimary } from "../../runtime/mobileUi.js";
import { AchievementIcon } from "./achievements/achievementIcons.jsx";

const ModEditor = lazy(() => import("./mods/ModEditor.jsx"));

const ACCENT = "#2bc1f3";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "0.8rem 0.85rem" };
const hint = { color: "rgba(255,255,255,0.52)", fontSize: "0.72rem", lineHeight: 1.5 };
const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 650, gap: "0.35rem", justifyContent: "center", minHeight: "2.2rem", padding: "0 0.8rem" };
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.45)", color: "#e6f7fe" };
const dangerButton = { ...button, background: "rgba(127,29,29,0.34)", borderColor: "rgba(248,113,113,0.28)", color: "#fecaca" };
const touchFit = (style, touch) => (touch ? { ...style, minHeight: undefined } : style);
const badge = (tone) => ({
  background: tone === "warn" ? "rgba(253,230,138,0.08)" : tone === "bad" ? "rgba(248,113,113,0.1)" : "rgba(43,193,243,0.08)",
  border: `1px solid ${tone === "warn" ? "rgba(253,230,138,0.4)" : tone === "bad" ? "rgba(248,113,113,0.4)" : "rgba(43,193,243,0.35)"}`,
  borderRadius: "999px",
  color: tone === "warn" ? "#fde68a" : tone === "bad" ? "#fecaca" : "#bdeafb",
  fontSize: "0.64rem",
  fontWeight: 700,
  padding: "0.08rem 0.45rem",
});

// What the mod editor's Save says here: the scenario's own Save keeps it for good.
const SCENARIO_SAVE_WORDS = Object.freeze({ button: "Keep", done: "Kept in the scenario: save the scenario to keep it for good." });

// Props: value (the scenario's mods, as the form holds them), onChange(list), details (the scenario's).
const ScenarioModsPanel = ({ value, onChange, details }) => {
  const touch = useTouchPrimary();
  const list = useMemo(() => (Array.isArray(value) ? value : []), [value]);
  const [editing, setEditing] = useState(-1);
  const [status, setStatus] = useState("");
  const fileRef = useRef(null);
  const scenarioId = details?.scenario?.id ?? "";
  const scenarioName = details?.scenario?.name ?? "";
  // What the game would make of the list as saved: each refused one with its reasons.
  const checked = useMemo(() => normalizeScenarioMods(scenarioModsRecord(list)), [list]);
  const problemsAt = useMemo(() => new Map(checked.rejected.map((entry) => [entry.index, entry.problems])), [checked]);
  const changers = checked.list.filter((mod) => modWorldChanges(mod).blocksGlobal);

  const freeId = (name) => {
    const taken = new Set(list.map((mod) => mod?.id));
    const stem = modIdFromName(name);
    if (!taken.has(stem)) return stem;
    for (let index = 2; index < 100; index += 1) if (!taken.has(`${stem}-${index}`.slice(0, 48))) return `${stem}-${index}`.slice(0, 48);
    return `${stem}-${Date.now().toString(36)}`.slice(0, 48);
  };
  const add = () => {
    if (list.length >= MAX_SCENARIO_MODS) return;
    const mod = { ...blankMod({ name: `${scenarioName || "Scenario"} mod` }), id: freeId(`${scenarioName || "scenario"} mod`) };
    onChange([...list, mod]);
    setEditing(list.length);
  };
  const importFile = async (file) => {
    if (!file || list.length >= MAX_SCENARIO_MODS) return;
    const read = readModFileText(await file.text().catch(() => ""));
    if (!read.ok) {
      setStatus(`This file is not a mod the game can use: ${problemText(read.problems[0]?.code, { kind: "mod" })}`);
      return;
    }
    onChange([...list, { ...read.mod, id: freeId(read.mod.name) }]);
    setStatus(`Added ${read.mod.name}. Save the scenario to keep it.`);
  };

  if (editing >= 0 && list[editing]) {
    return (
      <Suspense fallback={<div style={hint}>Opening the mod editor…</div>}>
        <ModEditor
          mod={list[editing]}
          onClose={() => setEditing(-1)}
          onSave={async (mod) => {
            const result = normalizeMod(mod);
            if (result.ok) onChange(list.map((entry, at) => (at === editing ? result.mod : entry)));
            return result;
          }}
          saveWords={SCENARIO_SAVE_WORDS}
          scenarios={scenarioId ? [{ id: scenarioId, name: scenarioName }] : []}
        />
      </Suspense>
    );
  }

  return (
    <div style={{ display: "grid", gap: "0.8rem" }}>
      <div style={{ ...card, display: "grid", gap: "0.5rem" }}>
        <div style={{ color: "#fff", fontSize: "0.92rem", fontWeight: 800 }}>This scenario's mods</div>
        <div style={hint}>Mods that come with this scenario: rules, figures, panels and events, as blocks or text. They load into every game started from it, before any mod a player turns on, and travel with it when it is shared.</div>
        {changers.length ? (
          <div style={{ ...hint, color: "#fde68a" }}>
            {changers.length === 1
              ? "A mod here changes the world: games of this scenario earn only its own achievements, not the game's own."
              : "Mods here change the world: games of this scenario earn only its own achievements, not the game's own."}
          </div>
        ) : null}
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "space-between" }}>
          <span style={hint}>{list.length === 1 ? "1 mod" : `${list.length} mods`}</span>
          <span style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            <button disabled={list.length >= MAX_SCENARIO_MODS} onClick={() => fileRef.current?.click()} style={touchFit(button, touch)} type="button">Import a mod file</button>
            <button disabled={list.length >= MAX_SCENARIO_MODS} onClick={add} style={touchFit(accentButton, touch)} type="button">Add a mod</button>
          </span>
        </div>
        <input accept={acceptFor(".json,application/json")} hidden onChange={(event) => { void importFile(event.target.files?.[0]); event.target.value = ""; }} ref={fileRef} type="file" />
      </div>
      {status ? <div aria-live="polite" style={{ ...hint, color: "#e6f7fe" }}>{status}</div> : null}
      {list.length === 0 ? (
        <div style={{ ...card, ...hint, textAlign: "center" }}>No mods yet.</div>
      ) : list.map((mod, index) => {
        const problems = problemsAt.get(index) ?? [];
        const changes = problems.length ? null : modWorldChanges(checked.list.find((entry) => entry.id === mod?.id) ?? mod);
        return (
          <div key={`${mod?.id ?? "mod"}-${index}`} style={card}>
            <div style={{ alignItems: "center", display: "flex", gap: "0.7rem" }}>
              <span style={{ alignItems: "center", background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", color: problems.length ? "#fca5a5" : ACCENT, display: "flex", flexShrink: 0, height: "2.8rem", justifyContent: "center", width: "2.8rem" }}>
                <AchievementIcon name={mod?.icon || "gear"} size={24} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ alignItems: "baseline", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                  <span data-no-translate="" style={{ fontSize: "0.88rem", fontWeight: 750 }}>{mod?.name || mod?.id}</span>
                  <span data-no-translate="" style={hint}>{mod?.version || ""}</span>
                </div>
                {mod?.description ? <div data-no-translate="" style={{ ...hint, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{mod.description}</div> : null}
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.25rem" }}>
                  {problems.length ? <span style={badge("bad")}>Will not run</span> : changes?.blocksGlobal ? <span style={badge("warn")}>Changes the world</span> : <span style={badge("ok")}>Keeps achievements</span>}
                </div>
              </div>
            </div>
            {problems.length ? (
              <ul role="alert" style={{ color: "#fca5a5", fontSize: "0.74rem", lineHeight: 1.5, margin: "0.4rem 0 0", paddingLeft: "1.1rem" }}>
                {[...new Set(problems.map((entry) => entry.code))].slice(0, 4).map((code) => <li key={code}>{problemText(code, { kind: "mod" })}</li>)}
              </ul>
            ) : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.6rem" }}>
              <button onClick={() => setEditing(index)} style={touchFit(button, touch)} type="button">Edit</button>
              <button
                onClick={() => {
                  if (!window.confirm(`Remove the mod "${mod?.name || mod?.id}" from this scenario?`)) return;
                  onChange(list.filter((_, at) => at !== index));
                }}
                style={touchFit(dangerButton, touch)}
                type="button"
              >
                Remove
              </button>
            </div>
          </div>
        );
      })}
      {checked.rejected.some((entry) => entry.index < 0) ? (
        <div role="alert" style={{ ...card, color: "#fca5a5", fontSize: "0.78rem" }}>
          {problemText(checked.rejected.find((entry) => entry.index < 0)?.problems?.[0]?.code, { kind: "mod" })}
        </div>
      ) : null}
    </div>
  );
};

export default ScenarioModsPanel;
