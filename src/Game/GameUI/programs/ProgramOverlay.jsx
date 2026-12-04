/*! Open Historia — what scripted events' and mods' programs show in the game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The open game's programs speak to the player here (runtime/language/
// programRuntime.js runs them):
//   - their messages, as short cards that go by themselves, and their notices,
//     a card with a title the player closes;
//   - their questions (ask in a program): one at a time, its answers as
//     buttons; the program waits for the answer, kept in the world, so a
//     question asked before the game was closed is asked again when it opens;
//   - the panels of the game's mods, behind a "Mods" button: their labels, the
//     player's figures of the mod and its counts, and buttons that run the mod;
//   - a warning when the game opens and a mod its save was made with is
//     missing on this device, or is not the copy the game was made with.
// The programs' words are their authors' and are shown as written
// (data-no-translate); the game's own words are translated as everywhere.

import React, { useEffect, useMemo, useState } from "react";
import { PROGRAM_MESSAGE_EVENT, answerProgramQuestion, pressModPanelButton } from "../../../runtime/language/programRuntime.js";
import { readModStat } from "../../../runtime/language/ledgers.js";
import { checkSaveMods } from "../../../runtime/language/programSession.js";
import { useActiveGameMods } from "../../../runtime/mods/activeGameMods.js";
import { useInstalledMods } from "../../../runtime/mods/modStore.js";
import ModInterface from "./ModInterface.jsx";
import { useRuntimeState } from "../../../runtime/useRuntimeState.js";
import { reduceMotionEnabled } from "../../../runtime/mapSettings.js";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";

const ACCENT = "#2bc1f3";
const SHOWN_MS = 6000;
const QUEUE_MOST = 8;

const surface = {
  background: "var(--oh-ui-surface, #16171b)",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "16px",
  boxShadow: "0 14px 34px rgba(0,0,0,0.45)",
  color: "#f4f4f5",
};
const button = {
  alignItems: "center",
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "10px",
  color: "#f4f4f5",
  cursor: "pointer",
  display: "inline-flex",
  fontFamily: "inherit",
  fontSize: "0.82rem",
  fontWeight: 650,
  gap: "0.35rem",
  justifyContent: "center",
  minHeight: "2.5rem",
  padding: "0 0.9rem",
};
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)", color: "#e6f7fe" };
const backdrop = { alignItems: "center", background: "rgba(0,0,0,0.55)", display: "flex", inset: 0, justifyContent: "center", padding: "1rem", position: "fixed", zIndex: 80 };
const small = { color: "rgba(255,255,255,0.6)", fontSize: "0.72rem", lineHeight: 1.45 };

const STYLE_ID = "oh-program-overlay-style";
const ensureStyle = () => {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohProgramIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
  .oh-program-in { animation: ohProgramIn 260ms cubic-bezier(0.2, 0.8, 0.2, 1) both; }
  @media (prefers-reduced-motion: reduce) { .oh-program-in { animation: none !important; } }
  `;
  document.head.appendChild(style);
};

const sourceLine = (source) => (source?.name ? source.name : "");

// Short messages and notices.
const Messages = ({ hidden }) => {
  const [toasts, setToasts] = useState([]);
  const [notices, setNotices] = useState([]);
  const still = reduceMotionEnabled();
  useEffect(() => {
    ensureStyle();
    const onMessage = (event) => {
      const detail = event?.detail;
      if (!detail?.text) return;
      const entry = { ...detail, at: `${Date.now()}-${Math.random()}` };
      if (detail.kind === "notice") setNotices((list) => [...list, entry].slice(-QUEUE_MOST));
      else setToasts((list) => [...list, entry].slice(-QUEUE_MOST));
    };
    window.addEventListener(PROGRAM_MESSAGE_EVENT, onMessage);
    return () => window.removeEventListener(PROGRAM_MESSAGE_EVENT, onMessage);
  }, []);
  const toast = toasts[0] ?? null;
  useEffect(() => {
    if (!toast || hidden) return undefined;
    const timer = setTimeout(() => setToasts((list) => list.slice(1)), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [toast, hidden]);
  if (hidden) return null;
  const notice = notices[0] ?? null;
  return (
    <>
      {toast ? (
        <button
          aria-live="polite"
          className={still ? "" : "oh-program-in"}
          key={toast.at}
          onClick={() => setToasts((list) => list.slice(1))}
          style={{ ...surface, bottom: "calc(5.5rem + env(safe-area-inset-bottom, 0px))", cursor: "pointer", fontFamily: "inherit", left: "50%", maxWidth: "min(26rem, calc(100vw - 2rem))", padding: "0.7rem 0.95rem", position: "fixed", textAlign: "left", transform: "translateX(-50%)", width: "max-content", zIndex: 78 }}
          type="button"
        >
          <div data-no-translate="" style={{ fontSize: "0.86rem", lineHeight: 1.45 }}>{toast.text}</div>
          {sourceLine(toast.source) ? <div data-no-translate="" style={{ ...small, marginTop: "0.2rem" }}>{sourceLine(toast.source)}</div> : null}
        </button>
      ) : null}
      {notice ? (
        <div role="dialog" aria-modal="true" aria-label={notice.title || "Notice"} style={backdrop}>
          <div className={still ? "" : "oh-program-in"} style={{ ...surface, borderColor: "rgba(43,193,243,0.45)", maxWidth: "28rem", padding: "1.1rem 1.15rem", width: "100%" }}>
            {notice.title ? <div data-no-translate="" style={{ fontSize: "1.02rem", fontWeight: 800, marginBottom: "0.45rem" }}>{notice.title}</div> : null}
            <div data-no-translate="" style={{ fontSize: "0.88rem", lineHeight: 1.55, whiteSpace: "pre-wrap" }}>{notice.text}</div>
            {sourceLine(notice.source) ? <div data-no-translate="" style={{ ...small, marginTop: "0.6rem" }}>{sourceLine(notice.source)}</div> : null}
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.9rem" }}>
              <button onClick={() => setNotices((list) => list.slice(1))} style={accentButton} type="button">Close</button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
};

// The programs' questions, kept in the world.
const Questions = ({ hidden }) => {
  const asks = useRuntimeState("world", (world) => world?.programState?.asks ?? null);
  const [answered, setAnswered] = useState(() => new Set());
  const still = reduceMotionEnabled();
  const pending = Object.entries(asks && typeof asks === "object" ? asks : {}).filter(([id]) => !answered.has(id));
  if (hidden || !pending.length) return null;
  const [id, ask] = pending[0];
  const answer = (choice) => {
    setAnswered((current) => new Set([...current, id]));
    answerProgramQuestion(id, choice);
  };
  return (
    <div role="dialog" aria-modal="true" aria-label="A question" style={backdrop}>
      <div className={still ? "" : "oh-program-in"} style={{ ...surface, borderColor: "rgba(43,193,243,0.45)", maxWidth: "30rem", padding: "1.1rem 1.15rem", width: "100%" }}>
        {ask?.source?.name ? <div data-no-translate="" style={{ ...small, color: ACCENT, fontWeight: 750, letterSpacing: "0.04em", marginBottom: "0.35rem", textTransform: "uppercase" }}>{ask.source.name}</div> : null}
        <div data-no-translate="" style={{ fontSize: "1rem", fontWeight: 700, lineHeight: 1.5, marginBottom: "0.85rem", whiteSpace: "pre-wrap" }}>{ask?.question}</div>
        <div style={{ display: "grid", gap: "0.45rem" }}>
          {(ask?.options ?? []).map((option, index) => (
            <button data-no-translate="" key={`${option}-${index}`} onClick={() => answer(option)} style={{ ...(index === 0 ? accentButton : button), justifyContent: "flex-start", textAlign: "left", width: "100%" }} type="button">
              {option}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

// A value a panel row shows.
const rowValue = (row, mod, world, player) => {
  if (row.kind === "stat") {
    const definition = mod.stats.find((stat) => stat.id === row.stat);
    const value = readModStat(world, mod.id, player, row.stat, mod.stats);
    if (value === null || value === undefined) return "—";
    return definition?.format === "percent" ? `${Math.round(value)}%` : String(Math.round(value * 100) / 100);
  }
  if (row.kind === "var") {
    const value = world?.programState?.programs?.[`mod:${mod.id}:${row.program}`]?.vars?.[row.name];
    if (Array.isArray(value)) return value.join(", ") || "—";
    if (value === undefined || value === null || value === "") return "—";
    return String(value);
  }
  return "";
};

// The mods' panels.
const Panels = ({ hidden, playerCountry }) => {
  const mods = useActiveGameMods();
  const world = useRuntimeState("world", (value) => ({ modStats: value?.modStats, programState: value?.programState }));
  const [open, setOpen] = useState(false);
  const withPanels = mods.filter((mod) => mod.panels?.length);
  if (hidden || !withPanels.length) return null;
  return (
    <>
      <button
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{ ...button, bottom: "calc(5.4rem + env(safe-area-inset-bottom, 0px))", left: "0.75rem", position: "fixed", zIndex: 60, ...(open ? { borderColor: "rgba(43,193,243,0.55)", color: "#e6f7fe" } : {}) }}
        type="button"
      >
        <AchievementIcon name="gear" size={16} />
        Mods
      </button>
      {open ? (
        <div role="dialog" aria-label="The mods' panels" style={{ ...surface, bottom: "calc(8.6rem + env(safe-area-inset-bottom, 0px))", display: "grid", gap: "0.8rem", left: "0.75rem", maxHeight: "min(32rem, calc(100vh - 12rem))", overflowY: "auto", padding: "0.9rem", position: "fixed", width: "min(22rem, calc(100vw - 1.5rem))", zIndex: 61 }}>
          {withPanels.map((mod) => mod.panels.map((panel) => (
            <section key={`${mod.id}:${panel.id}`} style={{ display: "grid", gap: "0.4rem" }}>
              <div style={{ alignItems: "center", display: "flex", gap: "0.45rem" }}>
                <span style={{ color: ACCENT }}><AchievementIcon name={mod.icon || "gear"} size={16} /></span>
                <span data-no-translate="" style={{ fontSize: "0.9rem", fontWeight: 800 }}>{panel.title}</span>
                <span data-no-translate="" style={{ ...small, marginLeft: "auto" }}>{mod.name}</span>
              </div>
              {panel.rows.map((row, index) => {
                if (row.kind === "label") return <div data-no-translate="" key={index} style={{ ...small, color: "rgba(255,255,255,0.75)" }}>{row.text}</div>;
                if (row.kind === "button") {
                  return (
                    <button data-no-translate="" key={index} onClick={() => pressModPanelButton(mod.id, panel.title, row.label)} style={{ ...accentButton, width: "100%" }} type="button">
                      {row.label}
                    </button>
                  );
                }
                const label = row.label || (row.kind === "stat" ? mod.stats.find((stat) => stat.id === row.stat)?.name : row.name);
                return (
                  <div key={index} style={{ alignItems: "baseline", display: "flex", fontSize: "0.82rem", gap: "0.6rem", justifyContent: "space-between" }}>
                    <span data-no-translate="" style={{ color: "rgba(255,255,255,0.75)" }}>{label}</span>
                    <span data-no-translate="" style={{ fontVariantNumeric: "tabular-nums", fontWeight: 750 }}>{rowValue(row, mod, world, playerCountry)}</span>
                  </div>
                );
              })}
            </section>
          )))}
        </div>
      ) : null}
    </>
  );
};

// The save's mods against this device's: what is missing, what changed.
const SaveCheck = ({ hidden, gameId }) => {
  const records = useRuntimeState("game", (game) => game?.mods ?? null);
  const installed = useInstalledMods();
  const [dismissed, setDismissed] = useState("");
  const result = useMemo(() => checkSaveMods(records, installed.filter((entry) => entry.ok).map((entry) => entry.mod)), [records, installed]);
  if (hidden || dismissed === gameId || (!result.missing.length && !result.changed.length)) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="This game's mods" style={backdrop}>
      <div style={{ ...surface, maxWidth: "30rem", padding: "1.1rem 1.15rem", width: "100%" }}>
        <div style={{ fontSize: "1rem", fontWeight: 800, marginBottom: "0.5rem" }}>This game's mods</div>
        {result.missing.length ? (
          <div style={{ marginBottom: "0.6rem" }}>
            <div style={{ fontSize: "0.84rem", lineHeight: 1.5 }}>This game was made with mods that are not installed on this device. It goes on without them.</div>
            <ul style={{ ...small, margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
              {result.missing.map((record) => <li data-no-translate="" key={record.id}>{`${record.name} ${record.version}`}</li>)}
            </ul>
          </div>
        ) : null}
        {result.changed.length ? (
          <div style={{ marginBottom: "0.6rem" }}>
            <div style={{ fontSize: "0.84rem", lineHeight: 1.5 }}>These mods have changed since this game was made. The game goes on with the copy installed now.</div>
            <ul style={{ ...small, margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
              {result.changed.map((record) => {
                const now = result.entries.find((entry) => entry.record.id === record.id)?.mod;
                return <li data-no-translate="" key={record.id}>{`${record.name}: ${record.version} → ${now?.version ?? "?"}`}</li>;
              })}
            </ul>
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button onClick={() => setDismissed(gameId)} style={accentButton} type="button">Continue</button>
        </div>
      </div>
    </div>
  );
};

// The mods' own buttons and menus sit beside the Mods button (when there is one).
const ModButtons = ({ hidden }) => {
  const mods = useActiveGameMods();
  return <ModInterface hidden={hidden} leftOffset={mods.some((mod) => mod.panels?.length) ? "6.6rem" : "0.75rem"} />;
};

const ProgramOverlay = ({ hidden = false, gameId = "", playerCountry = "" }) => (
  <>
    <SaveCheck gameId={gameId} hidden={hidden} />
    <Messages hidden={hidden} />
    <Questions hidden={hidden} />
    <Panels hidden={hidden} playerCountry={playerCountry} />
    <ModButtons hidden={hidden} />
  </>
);

export default ProgramOverlay;
