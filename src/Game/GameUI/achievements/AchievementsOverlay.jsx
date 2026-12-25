/*! Open Historia — the Achievements panel over a game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The game menu's Achievements: the same screen as the main menu's page
// (AchievementsScreen.jsx), over the map, closed by its button, Escape or a
// phone's Back (main.jsx). Loaded only when first opened.

import React, { useEffect } from "react";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../../runtime/mobileUi.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import AchievementsScreen from "./AchievementsScreen.jsx";

export const AchievementsOverlay = ({ open = false, onClose }) => {
  const isMobile = useIsMobile();
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      aria-label="Achievements"
      aria-modal="true"
      role="dialog"
      style={{
        background: "var(--oh-ui-bg, #0f0f11)",
        color: "#fff",
        display: "flex",
        flexDirection: "column",
        fontFamily: "inherit",
        height: APP_HEIGHT,
        inset: 0,
        position: "fixed",
        zIndex: 10045,
      }}
    >
      <div style={{ alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.08)", display: "flex", flexShrink: 0, gap: "0.8rem", justifyContent: "space-between", padding: `calc(${SAFE_TOP} + ${isMobile ? "0.7rem" : "0.9rem"}) calc(${SAFE_RIGHT} + 1rem) 0.8rem calc(${SAFE_LEFT} + 1rem)` }}>
        <h1 style={{ fontSize: isMobile ? "1.15rem" : "1.4rem", fontWeight: 800, letterSpacing: "-0.03em", margin: 0 }}>Achievements</h1>
        <button
          aria-label="Close"
          className="oh-tap"
          onClick={onClose}
          style={{ alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "flex", fontSize: "1.1rem", height: "2.4rem", justifyContent: "center", width: "2.4rem" }}
          type="button"
        >
          ✕
        </button>
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: `1rem calc(${SAFE_RIGHT} + 1rem) calc(${SAFE_BOTTOM} + 2rem) calc(${SAFE_LEFT} + 1rem)` }}>
        <div style={{ margin: "0 auto", maxWidth: "1400px" }}>
          <AchievementsScreen place="game" />
        </div>
      </div>
    </div>
  );
};

export default AchievementsOverlay;
