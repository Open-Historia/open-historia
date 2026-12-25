/*! Open Historia — the mods a new game will run © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// On a new game's last step (the difficulty, libraryBar.jsx): the mods the
// scenario comes with (runtime/language/scenarioMods.js), which run first, and
// the mods turned on in the Modding tab, which the game is made with and keeps
// in its save. One that changes the world means the game earns only its
// scenario's achievements, never the game's own: said here, before the game
// begins.

import React, { useEffect } from "react";
import { loadModLibrary, useInstalledMods } from "../../../runtime/mods/modStore.js";
import { normalizeScenarioMods } from "../../../runtime/language/scenarioMods.js";
import { modWorldChanges } from "../../../runtime/language/mods.js";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";

const ACCENT = "#2bc1f3";

const NewGameMods = ({ onOpenModding, scenarioMods = null }) => {
  const installed = useInstalledMods();
  useEffect(() => {
    void loadModLibrary();
  }, []);
  const fromScenario = normalizeScenarioMods(scenarioMods).list.map((mod) => ({ id: `scenario:${mod.id}`, mod, changes: modWorldChanges(mod), scenario: true }));
  const on = [...fromScenario, ...installed.filter((entry) => entry.enabled && entry.ok)];
  if (!on.length) return null;
  const changers = on.filter((entry) => entry.changes.blocksGlobal);
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, display: "grid", gap: "0.45rem", marginBottom: "0.85rem", padding: "0.6rem 0.8rem" }}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
        <span style={{ color: "rgba(255,255,255,0.72)", fontSize: "0.76rem", fontWeight: 700 }}>Mods in this game</span>
        {onOpenModding ? (
          <button onClick={onOpenModding} style={{ background: "transparent", border: "none", color: ACCENT, cursor: "pointer", fontFamily: "inherit", fontSize: "0.74rem", fontWeight: 700, padding: 0 }} type="button">Change</button>
        ) : null}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
        {on.map((entry) => (
          <span key={entry.id} style={{ alignItems: "center", background: "rgba(255,255,255,0.05)", border: `1px solid ${entry.changes.blocksGlobal ? "rgba(253,230,138,0.4)" : "rgba(255,255,255,0.14)"}`, borderRadius: 999, display: "inline-flex", fontSize: "0.74rem", gap: "0.35rem", padding: "0.18rem 0.6rem" }}>
            <span style={{ color: entry.changes.blocksGlobal ? "#fde68a" : ACCENT, display: "inline-flex" }}><AchievementIcon name={entry.mod.icon || "gear"} size={14} /></span>
            <span data-no-translate="">{`${entry.mod.name} ${entry.mod.version}`}</span>
            {entry.scenario ? <span style={{ color: "rgba(255,255,255,0.5)" }}>· the scenario's</span> : null}
          </span>
        ))}
      </div>
      {changers.length ? (
        <div style={{ color: "#fde68a", fontSize: "0.7rem", lineHeight: 1.45 }}>
          {changers.length === 1
            ? "This mod changes the world: the game will earn only its scenario's achievements, not the game's own."
            : "These mods change the world: the game will earn only its scenario's achievements, not the game's own."}
        </div>
      ) : null}
    </div>
  );
};

export default NewGameMods;
