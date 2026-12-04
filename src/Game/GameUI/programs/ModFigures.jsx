/*! Open Historia — a country's figures of the game's mods © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// In the country panel: the figures the open game's mods keep for this country
// (runtime/language/ledgers.js world.modStats), each mod's under its name. A
// figure the mod has not set yet shows its starting value. Nothing when the
// game has no mod with figures.

import React from "react";
import { readModStat } from "../../../runtime/language/ledgers.js";
import { useActiveGameMods } from "../../../runtime/mods/activeGameMods.js";
import { useSharedGame } from "../../../multiplayer/client/sharedGame.js";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";

const ACCENT = "#2bc1f3";

const ModFigures = ({ world, country }) => {
  // The open game's mods; in a shared game, which runs them on its host, the
  // lobby's word of them (their figures' names and bounds, never a program).
  const active = useActiveGameMods();
  const shared = useSharedGame();
  const inShared = shared?.mode && shared.mode !== "off" && shared.mode !== "ended";
  const mods = (active.length ? active : inShared ? (shared.lobby?.mods ?? []).filter((mod) => mod?.id) : []).filter((mod) => mod.stats?.length);
  if (!mods.length || !country) return null;
  return (
    <div style={{ display: "grid", gap: "0.55rem", marginTop: "1rem" }}>
      {mods.map((mod) => (
        <div key={mod.id} style={{ display: "grid", gap: "0.45rem" }}>
          <div className="oh-country-stat-category" style={{ alignItems: "center", display: "flex", gap: "0.35rem" }}>
            <span style={{ color: ACCENT, display: "inline-flex" }}><AchievementIcon name={mod.icon || "gear"} size={14} /></span>
            <span data-no-translate="">{mod.name}</span>
          </div>
          <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(12rem, 100%), 1fr))" }}>
            {mod.stats.map((stat) => {
              const value = readModStat(world, mod.id, country, stat.id, mod.stats);
              const bounded = Number.isFinite(stat.min) && Number.isFinite(stat.max) && stat.max > stat.min;
              const share = bounded ? Math.max(0, Math.min(1, (value - stat.min) / (stat.max - stat.min))) : null;
              return (
                <div key={stat.id} style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "0.55rem 0.7rem" }}>
                  <div style={{ alignItems: "baseline", display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                    <span data-no-translate="" style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.74rem", fontWeight: 700 }}>{stat.name}</span>
                    <span data-no-translate="" style={{ fontSize: "0.85rem", fontVariantNumeric: "tabular-nums", fontWeight: 800 }}>{stat.format === "percent" ? `${Math.round(value)}%` : String(Math.round(value * 100) / 100)}</span>
                  </div>
                  {share !== null ? (
                    <div style={{ background: "rgba(255,255,255,0.08)", borderRadius: 999, height: 5, marginTop: "0.4rem", overflow: "hidden" }}>
                      <div style={{ background: ACCENT, height: "100%", width: `${share * 100}%` }} />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};

export default ModFigures;
