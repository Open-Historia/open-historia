/*! Open Historia — the toast an unlocked achievement shows © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// When the game unlocks an achievement (runtime/achievements/runtime.js raises
// ACHIEVEMENT_UNLOCKED_EVENT) a card drops in at the top of the screen: the
// achievement's icon in the accent, "Achievement unlocked", its title and what
// it was for. Several in one turn come one after another. A tap opens the
// Achievements panel; it goes by itself after a few seconds. A scenario's own
// program may also show a line of its author's here, as written.
//
// Held back while `hidden`: in a shared game (which earns no achievements), and
// while the game is still loading, so an unlock made as a game opens is shown
// once the map is.

import React, { useEffect, useRef, useState } from "react";
import { ACHIEVEMENT_UNLOCKED_EVENT, OPEN_ACHIEVEMENTS_EVENT } from "../../../runtime/achievements/events.js";
import { SAFE_TOP } from "../../../runtime/mobileUi.js";
import { motionReduced } from "../../../runtime/motion.js";
import { AchievementIcon } from "./achievementIcons.jsx";

const ACCENT = "#2bc1f3";
const SHOWN_MS = 6000;
const QUEUE_MOST = 12;

const STYLE_ID = "oh-achievement-toast-style";
const ensureStyle = () => {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohAchIn { from { opacity: 0; transform: translate(-50%, -14px) scale(0.98); } to { opacity: 1; transform: translate(-50%, 0) scale(1); } }
  @keyframes ohAchShine { 0% { opacity: 0; transform: scale(0.6); } 40% { opacity: 0.9; } 100% { opacity: 0; transform: scale(1.7); } }
  .oh-ach-toast { animation: ohAchIn 320ms cubic-bezier(0.2, 0.8, 0.2, 1) both; }
  .oh-ach-ring { animation: ohAchShine 900ms cubic-bezier(0.2, 0.7, 0.2, 1) 120ms both; }
  html[data-oh-still-interface] .oh-ach-toast, html[data-oh-still-interface] .oh-ach-ring { animation: none !important; }
  `;
  document.head.appendChild(style);
};

export const AchievementToast = ({ hidden = false, top = "0.5rem" }) => {
  const [queue, setQueue] = useState([]);
  const timer = useRef(null);
  const still = motionReduced("interface");

  useEffect(() => {
    ensureStyle();
    const onUnlock = (event) => {
      const detail = event?.detail;
      if (!detail) return;
      setQueue((current) => [...current, { ...detail, at: `${Date.now()}-${Math.random()}` }].slice(-QUEUE_MOST));
    };
    window.addEventListener(ACHIEVEMENT_UNLOCKED_EVENT, onUnlock);
    return () => window.removeEventListener(ACHIEVEMENT_UNLOCKED_EVENT, onUnlock);
  }, []);

  const current = queue[0] ?? null;
  // A card waits while the toast is hidden (the game still loading, say): its
  // seconds run only once it can be seen.
  useEffect(() => {
    if (!current || hidden) return undefined;
    timer.current = setTimeout(() => setQueue((list) => list.slice(1)), SHOWN_MS);
    return () => clearTimeout(timer.current);
  }, [current, hidden]);

  if (hidden || !current) return null;
  const isMessage = Boolean(current.message);
  const authored = current.scenario ? { "data-no-translate": "" } : {};
  return (
    <button
      aria-live="polite"
      className={still ? "" : "oh-ach-toast"}
      key={current.at}
      onClick={() => {
        setQueue((list) => list.slice(1));
        if (!isMessage) window.dispatchEvent(new Event(OPEN_ACHIEVEMENTS_EVENT));
      }}
      style={{
        alignItems: "center",
        background: "var(--oh-ui-surface, #16171b)",
        border: `1px solid ${isMessage ? "rgba(255,255,255,0.16)" : ACCENT}`,
        borderRadius: "16px",
        boxShadow: "0 14px 34px rgba(0,0,0,0.45)",
        color: "#fff",
        cursor: "pointer",
        display: "flex",
        font: "inherit",
        gap: "0.8rem",
        left: "50%",
        maxWidth: "min(27rem, calc(100vw - 1.5rem))",
        padding: "0.75rem 0.95rem",
        position: "fixed",
        textAlign: "left",
        top: `calc(${SAFE_TOP} + ${top})`,
        transform: "translate(-50%, 0)",
        width: "100%",
        zIndex: 10075,
      }}
      type="button"
    >
      <span aria-hidden="true" style={{ alignItems: "center", background: isMessage ? "rgba(255,255,255,0.06)" : "rgba(43,193,243,0.14)", border: `1px solid ${isMessage ? "rgba(255,255,255,0.14)" : ACCENT}`, borderRadius: "13px", color: isMessage ? "#e4e4e7" : ACCENT, display: "flex", flexShrink: 0, height: "3rem", justifyContent: "center", position: "relative", width: "3rem" }}>
        {!isMessage && !still && <span className="oh-ach-ring" style={{ border: `2px solid ${ACCENT}`, borderRadius: "16px", inset: "-4px", position: "absolute" }} />}
        <AchievementIcon name={current.icon || "trophy"} size={26} />
      </span>
      <span style={{ display: "flex", flexDirection: "column", gap: "0.15rem", minWidth: 0 }}>
        <span style={{ color: isMessage ? "rgba(255,255,255,0.6)" : ACCENT, fontSize: "0.68rem", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase" }}>
          {isMessage ? "Achievement" : "Achievement unlocked"}
        </span>
        {isMessage ? (
          <span style={{ fontSize: "0.88rem", fontWeight: 650, lineHeight: 1.4 }} {...authored}>{current.message}</span>
        ) : (
          <>
            <span style={{ fontSize: "0.98rem", fontWeight: 800, letterSpacing: "-0.01em", overflowWrap: "anywhere" }} {...authored}>{current.title}</span>
            {current.description && <span style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.78rem", lineHeight: 1.4, overflowWrap: "anywhere" }} {...authored}>{current.description}</span>}
          </>
        )}
      </span>
    </button>
  );
};

export default AchievementToast;
