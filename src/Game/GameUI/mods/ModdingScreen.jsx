/*! Open Historia — the Modding tab © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The main menu's Modding tab: mods apply across games, so they live beside
// the games and the scenarios, not in one scenario's Workshop.
//
//   Installed   every mod on this device (runtime/mods/modStore.js): turned on
//               or off, in the order they run, with its name, version, author,
//               icon and description, and whether it changes the world (a game
//               using one earns only its scenario's achievements) or only shows
//               and counts. Edit, save as a file, delete; a new mod; a mod
//               file imported.
//
// The hub's mods are browsed, installed and updated in the Community tab's
// Mods (community/CommunityMods.jsx, the owner, 2026-12-03); this tab manages
// and makes them.
//
// A new game takes the mods turned on now and keeps them in its save; a game
// already made keeps its own.

import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { blankMod, modIdFromName } from "../../../runtime/language/mods.js";
import { problemText } from "../../../runtime/language/problems.js";
import { installMod, loadModLibrary, modLibraryLoaded, moveMod, removeMod, setModEnabled, useInstalledMods } from "../../../runtime/mods/modStore.js";
import { exportModFile, readModFileText } from "../../../runtime/mods/communityMods.js";
import { acceptFor } from "../../../runtime/fileAccept.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";

const ModEditor = lazy(() => import("./ModEditor.jsx"));

const ACCENT = "#2bc1f3";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "0.85rem" };
const hint = { color: "rgba(255,255,255,0.55)", fontSize: "0.74rem", lineHeight: 1.5 };
const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 650, gap: "0.35rem", justifyContent: "center", minHeight: "2.3rem", padding: "0 0.8rem" };
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)", color: "#e6f7fe" };
const dangerButton = { ...button, background: "rgba(127,29,29,0.34)", borderColor: "rgba(248,113,113,0.28)", color: "#fecaca" };
const badge = (tone) => ({
  background: tone === "warn" ? "rgba(253,230,138,0.08)" : tone === "bad" ? "rgba(248,113,113,0.1)" : "rgba(43,193,243,0.08)",
  border: `1px solid ${tone === "warn" ? "rgba(253,230,138,0.4)" : tone === "bad" ? "rgba(248,113,113,0.4)" : "rgba(43,193,243,0.35)"}`,
  borderRadius: "999px",
  color: tone === "warn" ? "#fde68a" : tone === "bad" ? "#fecaca" : "#bdeafb",
  fontSize: "0.66rem",
  fontWeight: 700,
  padding: "0.1rem 0.5rem",
});

// The switch that turns a mod on or off.
const Toggle = ({ on, onChange, label }) => (
  <button
    aria-checked={on}
    aria-label={label}
    onClick={() => onChange(!on)}
    role="switch"
    style={{ background: on ? "rgba(43,193,243,0.35)" : "rgba(255,255,255,0.12)", border: `1px solid ${on ? "rgba(43,193,243,0.7)" : "rgba(255,255,255,0.2)"}`, borderRadius: "999px", cursor: "pointer", flexShrink: 0, height: "1.5rem", padding: 0, position: "relative", width: "2.7rem" }}
    type="button"
  >
    <span style={{ background: on ? ACCENT : "#d4d4d8", borderRadius: "999px", height: "1.1rem", left: on ? "1.38rem" : "0.15rem", position: "absolute", top: "0.15rem", transition: "left 140ms ease", width: "1.1rem" }} />
  </button>
);

const WorldBadge = ({ entry }) => {
  if (!entry.ok) return <span style={badge("bad")}>Will not run</span>;
  if (entry.changes.blocksGlobal) return <span style={badge("warn")}>Changes the world</span>;
  return <span style={badge("ok")}>Keeps achievements</span>;
};

const ModRow = ({ entry, index, count, isMobile, onEdit, onStatus }) => {
  const mod = entry.mod ?? entry.raw ?? {};
  return (
    <div style={{ ...card, borderColor: entry.enabled ? "rgba(43,193,243,0.35)" : "rgba(255,255,255,0.08)", display: "grid", gap: "0.55rem" }}>
      <div style={{ alignItems: "flex-start", display: "flex", gap: "0.75rem" }}>
        <span style={{ alignItems: "center", background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", color: entry.ok ? ACCENT : "#fca5a5", display: "flex", flexShrink: 0, height: "2.8rem", justifyContent: "center", width: "2.8rem" }}>
          <AchievementIcon name={mod.icon || "gear"} size={24} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ alignItems: "baseline", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
            <span data-no-translate="" style={{ fontSize: "0.92rem", fontWeight: 800 }}>{mod.name || entry.id}</span>
            <span data-no-translate="" style={hint}>{`${mod.version || ""}${mod.author ? ` · ${mod.author}` : ""}`}</span>
          </div>
          {mod.description ? <div data-no-translate="" style={{ ...hint, color: "rgba(255,255,255,0.72)", display: "-webkit-box", overflow: "hidden", WebkitBoxOrient: "vertical", WebkitLineClamp: 2 }}>{mod.description}</div> : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.35rem" }}>
            <WorldBadge entry={entry} />
            {entry.ok && entry.changes.blocksGlobal ? <span style={{ ...hint, color: "rgba(253,230,138,0.85)" }}>Games using it earn only their scenario's achievements.</span> : null}
          </div>
          {!entry.ok ? (
            <ul style={{ ...hint, color: "#fca5a5", margin: "0.3rem 0 0", paddingLeft: "1.1rem" }}>
              {[...new Set(entry.problems.map((problem) => problem.code))].slice(0, 3).map((code) => <li key={code}>{problemText(code, { kind: "mod" })}</li>)}
            </ul>
          ) : null}
        </div>
        <Toggle label={`Turn ${mod.name || entry.id} ${entry.enabled ? "off" : "on"}`} on={entry.enabled} onChange={(on) => void setModEnabled(entry.id, on)} />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
        <button aria-label="Move up: runs earlier" disabled={index === 0} onClick={() => void moveMod(entry.id, -1)} style={{ ...button, opacity: index === 0 ? 0.45 : 1 }} type="button">↑</button>
        <button aria-label="Move down: runs later" disabled={index === count - 1} onClick={() => void moveMod(entry.id, 1)} style={{ ...button, opacity: index === count - 1 ? 0.45 : 1 }} type="button">↓</button>
        <button onClick={() => onEdit(entry)} style={button} type="button">Edit</button>
        <button disabled={!entry.ok} onClick={() => void exportModFile(entry.mod).then(({ fileName }) => onStatus(`Saved as ${fileName}.`))} style={button} type="button">{isMobile ? "Save" : "Save as a file"}</button>
        <button
          onClick={() => {
            if (!window.confirm(`Delete the mod "${mod.name || entry.id}" from this device? Games made with it go on without it.`)) return;
            void removeMod(entry.id);
          }}
          style={dangerButton}
          type="button"
        >
          Delete
        </button>
      </div>
    </div>
  );
};

// Props: scenarios (the player's library, for the editor's names and Test);
// onOpenCommunity (the Community tab's Mods, where the hub's mods are found).
const ModdingScreen = ({ scenarios = [], onOpenCommunity }) => {
  const isMobile = useIsMobile();
  const installed = useInstalledMods();
  const [editing, setEditing] = useState(null);
  const [status, setStatus] = useState("");
  const fileRef = useRef(null);
  useEffect(() => {
    void loadModLibrary();
  }, []);

  const startNew = () => {
    const taken = new Set(installed.map((entry) => entry.id));
    let name = "New mod";
    for (let index = 2; taken.has(modIdFromName(name)); index += 1) name = `New mod ${index}`;
    setEditing({ ...blankMod({ name }), __new: true });
  };
  const importFile = async (file) => {
    if (!file) return;
    try {
      const read = readModFileText(await file.text());
      if (!read.ok) {
        setStatus(`This file is not a mod the game can use: ${problemText(read.problems[0]?.code, { kind: "mod" })}`);
        return;
      }
      const result = await installMod(read.mod);
      setStatus(result.ok ? (result.replaced ? `Updated ${read.mod.name}.` : `Installed ${read.mod.name}. Turn it on to use it in new games.`) : "It could not be saved on this device.");
    } catch (failure) {
      setStatus(String(failure?.message || failure));
    }
  };

  if (editing) {
    return (
      <Suspense fallback={<div style={hint}>Opening the mod editor…</div>}>
        <ModEditor
          mod={editing}
          onClose={() => setEditing(null)}
          onSave={async (mod) => {
            const { __new: _new, ...clean } = mod;
            const result = await installMod(clean);
            if (result.ok) setEditing({ ...result.mod });
            return result;
          }}
          scenarios={scenarios}
        />
      </Suspense>
    );
  }

  return (
    <div style={{ display: "grid", gap: "0.8rem", maxWidth: "58rem" }}>
      <div style={{ ...card, display: "grid", gap: "0.55rem" }}>
        <div style={{ fontSize: "1.1rem", fontWeight: 800 }}>Modding</div>
        <div style={hint}>Mods add rules, figures, panels and events to every game you start with them on. They are written in blocks or as text, never as code.</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", justifyContent: "space-between" }}>
          {onOpenCommunity ? (
            <button onClick={onOpenCommunity} style={button} type="button">{isMobile ? "Find mods" : "Find mods in the Community tab"}</button>
          ) : <span />}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            <button onClick={() => fileRef.current?.click()} style={button} type="button">{isMobile ? "Import" : "Import a mod file"}</button>
            <button onClick={startNew} style={accentButton} type="button">New mod</button>
          </div>
        </div>
        <input accept={acceptFor(".json,application/json")} hidden onChange={(event) => { void importFile(event.target.files?.[0]); event.target.value = ""; }} ref={fileRef} type="file" />
      </div>
      {status ? <div aria-live="polite" style={{ ...hint, color: "#e6f7fe" }}>{status}</div> : null}
      <div style={{ display: "grid", gap: "0.6rem" }}>
          {installed.length ? (
            <div style={hint}>Mods turned on are taken by every new game, in this order. A game keeps the mods it was made with.</div>
          ) : modLibraryLoaded() ? (
            <div style={{ ...card, ...hint, textAlign: "center" }}>No mods installed yet. Make one, import a file, or find one in the Community tab.</div>
          ) : null}
          {installed.map((entry, index) => (
            <ModRow count={installed.length} entry={entry} index={index} isMobile={isMobile} key={entry.id} onEdit={(row) => setEditing(row.mod ?? row.raw)} onStatus={setStatus} />
          ))}
      </div>
    </div>
  );
};

export default ModdingScreen;
