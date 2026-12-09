/*! Open Historia — the Achievements screen © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every achievement, as this player stands with it: the game's own (Global)
// and the open scenario's (This scenario), locked or unlocked, with progress
// bars, the date each was unlocked, and how much of the whole is done. A hidden
// achievement shows as "???" until it is unlocked.
//
// One screen in two places: the main menu's Achievements page (`place`
// "menu", where the scenario is the last game's, from the copy the profile
// keeps) and the game menu's Achievements (`place` "game", the open game's own
// list and its progress). A game the cheats changed says so at the top: it no
// longer earns achievements.
//
// Grey and flat like the rest of the interface; unlocked things in the game's
// accent. Author text (a scenario's own achievements) is shown as written.

import React, { useEffect, useMemo, useState } from "react";
import { GLOBAL_ACHIEVEMENTS } from "../../../runtime/achievements/globalAchievements.js";
import { ACHIEVEMENT_CATEGORIES, globalKey, scenarioKey as scenarioAchievementKey } from "../../../runtime/achievements/definitions.js";
import { loadAchievementProfile, useAchievementProfile } from "../../../runtime/achievements/profileStore.js";
import { profileProgress } from "../../../../server/achievementProfile.js";
import { useAchievementStatus } from "../../../runtime/achievements/runtime.js";
import { formatGameDateReadable } from "../../../runtime/gameDates.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { AchievementIcon } from "./achievementIcons.jsx";

export const ACHIEVEMENT_ACCENT = "#2bc1f3";

const pill = (active) => ({
  background: active ? "var(--oh-grey-selected, rgba(0,0,0,0.42))" : "rgba(255,255,255,0.045)",
  border: `1px solid ${active ? "var(--oh-grey-border-strong, rgba(255,255,255,0.28))" : "rgba(255,255,255,0.09)"}`,
  borderRadius: "999px",
  color: active ? "#f4f4f5" : "rgba(236,236,240,0.72)",
  cursor: "pointer",
  font: "inherit",
  fontSize: "0.8rem",
  fontWeight: active ? 750 : 600,
  minHeight: "2.1rem",
  padding: "0 0.85rem",
  whiteSpace: "nowrap",
});

const ProgressBar = ({ value, target, label }) => {
  const share = target > 0 ? Math.max(0, Math.min(1, value / target)) : 0;
  return (
    <div aria-label={label} role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(value, target)} style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
      <div style={{ background: "rgba(255,255,255,0.08)", borderRadius: "999px", flex: 1, height: "0.4rem", overflow: "hidden" }}>
        <div style={{ background: ACHIEVEMENT_ACCENT, borderRadius: "999px", height: "100%", width: `${Math.round(share * 100)}%` }} />
      </div>
      <span data-no-translate="" style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.72rem", fontVariantNumeric: "tabular-nums" }}>{Math.min(Math.floor(value), target)}/{target}</span>
    </div>
  );
};

// The day an achievement was unlocked, on this device's calendar ("1 December
// 2026"): the time kept is UTC, and an evening unlock west of Greenwich is
// already tomorrow there.
const unlockDay = (at) => {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return "";
  const day = `${String(when.getFullYear()).padStart(4, "0")}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
  return formatGameDateReadable(day) || day;
};

// One achievement's card. `own`: a scenario author's text, shown as written.
const AchievementCard = ({ def, unlock, progress, own = false, gameProgressHere = true, tier = 0 }) => {
  const unlocked = Boolean(unlock);
  const secret = def.hidden && !unlocked;
  const target = Number(def.progress?.target ?? def.target) || 0;
  const scope = def.progress?.scope ?? "game";
  const showProgress = !unlocked && target > 0 && (scope === "profile" || gameProgressHere);
  const authored = own ? { "data-no-translate": "" } : {};
  return (
    <article
      style={{
        background: unlocked ? "rgba(43,193,243,0.07)" : "var(--oh-ui-raised, #17181c)",
        border: `1px solid ${unlocked ? "rgba(43,193,243,0.42)" : "rgba(255,255,255,0.08)"}`,
        borderRadius: "16px",
        display: "flex",
        gap: "0.85rem",
        minWidth: 0,
        padding: "0.9rem 0.95rem",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          alignItems: "center",
          background: unlocked ? "rgba(43,193,243,0.16)" : "rgba(255,255,255,0.045)",
          border: `1px solid ${unlocked ? ACHIEVEMENT_ACCENT : "rgba(255,255,255,0.1)"}`,
          borderRadius: "14px",
          color: unlocked ? ACHIEVEMENT_ACCENT : "rgba(255,255,255,0.38)",
          display: "flex",
          flexShrink: 0,
          fontSize: "1.4rem",
          fontWeight: 800,
          height: "3.2rem",
          justifyContent: "center",
          width: "3.2rem",
        }}
      >
        {secret ? "?" : <AchievementIcon name={def.icon} size={26} />}
      </div>
      <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: "0.3rem", minWidth: 0 }}>
        <div style={{ color: unlocked ? "#fff" : "rgba(244,244,245,0.86)", fontSize: "0.92rem", fontWeight: 800, letterSpacing: "-0.01em", overflowWrap: "anywhere" }} {...(secret ? {} : authored)}>
          {secret ? "???" : def.title}
          {tier ? <span style={{ background: "rgba(43,193,243,0.1)", border: "1px solid rgba(43,193,243,0.35)", borderRadius: "999px", color: "#bdeafb", fontSize: "0.62rem", fontWeight: 700, marginLeft: "0.4rem", padding: "0.05rem 0.4rem", verticalAlign: "middle" }}>{`Tier ${tier}`}</span> : null}
        </div>
        <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.8rem", lineHeight: 1.45, overflowWrap: "anywhere" }} {...(secret ? {} : authored)}>
          {secret ? "A hidden achievement. Keep playing to find it." : def.description}
        </div>
        {showProgress && <ProgressBar value={Number(progress) || 0} target={target} label="Progress" />}
        {!unlocked && target > 0 && !showProgress && (
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.72rem" }}>Counted in each game.</div>
        )}
        {unlocked && (
          <div style={{ color: ACHIEVEMENT_ACCENT, display: "flex", flexWrap: "wrap", fontSize: "0.72rem", fontWeight: 700, gap: "0.3rem" }}>
            <span>Unlocked</span>
            <span>{unlockDay(unlock.at)}</span>
          </div>
        )}
      </div>
    </article>
  );
};

const Summary = ({ unlocked, total }) => {
  const percent = total > 0 ? Math.round((unlocked / total) * 100) : 0;
  return (
    <div style={{ alignItems: "center", background: "var(--oh-ui-raised, #17181c)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "16px", display: "flex", flexWrap: "wrap", gap: "1rem", padding: "0.9rem 1rem" }}>
      <div data-no-translate="" style={{ color: "#fff", fontSize: "2rem", fontVariantNumeric: "tabular-nums", fontWeight: 850, letterSpacing: "-0.03em", lineHeight: 1 }}>{percent}%</div>
      <div style={{ display: "flex", flex: "1 1 12rem", flexDirection: "column", gap: "0.45rem", minWidth: 0 }}>
        <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.82rem", fontWeight: 650 }}>{`${unlocked} of ${total} unlocked`}</div>
        <div style={{ background: "rgba(255,255,255,0.08)", borderRadius: "999px", height: "0.45rem", overflow: "hidden" }}>
          <div style={{ background: ACHIEVEMENT_ACCENT, height: "100%", width: `${percent}%` }} />
        </div>
      </div>
    </div>
  );
};

const Notice = ({ children }) => (
  <div role="status" style={{ background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.35)", borderRadius: "12px", color: "#fde68a", fontSize: "0.82rem", lineHeight: 1.5, padding: "0.65rem 0.8rem" }}>
    {children}
  </div>
);

const Empty = ({ children }) => (
  <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.86rem", lineHeight: 1.6, padding: "2rem 0.5rem", textAlign: "center" }}>{children}</div>
);

// `place`: "menu" or "game". `scenario`: in the menu, { key, name } of the last game's scenario.
export const AchievementsScreen = ({ place = "game", scenario = null }) => {
  const isMobile = useIsMobile();
  const profile = useAchievementProfile();
  const status = useAchievementStatus();
  const [tab, setTab] = useState("global");
  const [category, setCategory] = useState("all");
  const [show, setShow] = useState("all");

  useEffect(() => {
    void loadAchievementProfile();
  }, []);

  const inGame = place === "game" && status.mode !== "off";
  const scenarioKey = inGame ? status.scenario?.key ?? "" : scenario?.key ?? "";
  const scenarioName = inGame ? status.scenario?.name ?? "" : scenario?.name ?? "";
  const scenarioList = useMemo(() => {
    if (inGame) return status.scenario?.list ?? [];
    return profile.scenarios?.[scenarioKey]?.list ?? [];
  }, [inGame, status.scenario, profile.scenarios, scenarioKey]);

  const globalRows = useMemo(() => GLOBAL_ACHIEVEMENTS.map((def) => {
    const key = globalKey(def.id);
    return { key, def, unlock: profile.unlocked[key] ?? null, progress: def.progress?.scope === "profile" ? profileProgress(profile, key) : status.programs?.[key]?.progress ?? 0 };
  }), [profile, status.programs]);
  const scenarioRows = useMemo(() => scenarioList.map((def) => {
    const key = scenarioAchievementKey(scenarioKey, def.id);
    const scope = def.progress?.scope ?? "game";
    return { key, def, unlock: profile.unlocked[key] ?? null, progress: scope === "profile" ? profileProgress(profile, key) : status.programs?.[key]?.progress ?? 0 };
  }), [scenarioList, scenarioKey, profile, status.programs]);

  // Tiers: one that follows another opens once that one is unlocked, and says which tier it is.
  const allRows = tab === "global" ? globalRows : scenarioRows;
  const rowOf = new Map(allRows.map((row) => [row.def.id, row]));
  const tierOf = (def) => {
    let tier = 1;
    for (let at = def; at?.after && rowOf.has(at.after) && tier < 50; at = rowOf.get(at.after).def) tier += 1;
    return tier;
  };
  const rows = allRows
    .filter((row) => !row.def.after || !rowOf.has(row.def.after) || Boolean(rowOf.get(row.def.after).unlock))
    .map((row) => ({ ...row, tier: row.def.after || allRows.some((other) => other.def.after === row.def.id) ? tierOf(row.def) : 0 }));
  const shown = rows
    .filter((row) => tab !== "global" || category === "all" || row.def.category === category)
    .filter((row) => show === "all" || (show === "unlocked" ? Boolean(row.unlock) : !row.unlock));
  const unlockedCount = rows.filter((row) => row.unlock).length;

  return (
    <div style={{ color: "#fff", display: "flex", flexDirection: "column", gap: "0.9rem", minWidth: 0 }}>
      {inGame && status.mode === "void" && (
        <Notice>This game no longer earns achievements: its world was changed with the cheats. What you unlocked before stays unlocked.</Notice>
      )}
      {inGame && status.mode === "shared" && (
        <Notice>Shared games do not earn achievements.</Notice>
      )}
      <div role="tablist" aria-label="Achievements" style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
        <button aria-selected={tab === "global"} className="oh-tap-row" onClick={() => setTab("global")} role="tab" style={pill(tab === "global")} type="button">Global</button>
        <button aria-selected={tab === "scenario"} className="oh-tap-row" onClick={() => setTab("scenario")} role="tab" style={pill(tab === "scenario")} type="button">This scenario</button>
        <div style={{ flex: 1 }} />
        <select aria-label="Show" onChange={(event) => setShow(event.target.value)} value={show} style={{ ...pill(false), appearance: "auto", background: "var(--oh-ui-raised, #17181c)", borderRadius: "10px" }}>
          <option value="all">All</option>
          <option value="unlocked">Unlocked</option>
          <option value="locked">Locked</option>
        </select>
      </div>
      <Summary unlocked={unlockedCount} total={rows.length} />
      {tab === "global" && (
        <div style={{ display: "flex", flexWrap: isMobile ? "nowrap" : "wrap", gap: "0.4rem", overflowX: isMobile ? "auto" : "visible", paddingBottom: isMobile ? "0.2rem" : 0, scrollbarWidth: "none" }}>
          <button className="oh-tap-row" onClick={() => setCategory("all")} style={pill(category === "all")} type="button">All</button>
          {ACHIEVEMENT_CATEGORIES.map((entry) => (
            <button key={entry.id} className="oh-tap-row" onClick={() => setCategory(entry.id)} style={pill(category === entry.id)} type="button">{entry.label}</button>
          ))}
        </div>
      )}
      {tab === "scenario" && scenarioName && (
        <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.82rem" }} data-no-translate="">{scenarioName}</div>
      )}
      {tab === "scenario" && rows.length === 0 && (
        <Empty>
          {scenarioKey
            ? (place === "menu" && !profile.scenarios?.[scenarioKey]
              ? "Open a game of this scenario to see its achievements."
              : "This scenario has no achievements of its own. Its author can add them in the Workshop's Achievements tab.")
            : "Open a game to see its scenario's achievements."}
        </Empty>
      )}
      {rows.length > 0 && shown.length === 0 && <Empty>Nothing to show here.</Empty>}
      <div style={{ display: "grid", gap: "0.7rem", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "repeat(auto-fill, minmax(19rem, 1fr))" }}>
        {shown.map((row) => (
          <AchievementCard
            key={row.key}
            def={row.def}
            unlock={row.unlock}
            progress={row.progress}
            own={tab === "scenario"}
            gameProgressHere={inGame}
            tier={row.tier}
          />
        ))}
      </div>
    </div>
  );
};

export default AchievementsScreen;
