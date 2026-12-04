/*! Open Historia — the page the main menu's mark opens © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "have the achievements and leaderboard pages be tabs in the page that appears
// when clicking the oh logo in the top left corner. make it so the default page
// is achievements now instead of the previous updates page, the previous
// updates page should be a seperate tab" (the owner, 2026-12-03).
//
// Over the main menu (libraryBar.jsx), opened from its mark on the rail and on
// a phone's row of pages: Achievements first, and where it always opens; the
// Leaderboard, in a build with a cloud (account/session.js accountsOffered);
// and Update history, the timeline of every update (updates/UpdateHistory.jsx), whose
// View shows an update's banners over it. × or Escape closes it.

import React, { Suspense, lazy, useEffect, useState } from "react";

import { accountsOffered } from "../../account/session.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { NOTICE_Z, motion, useStill } from "./updates/updateKit.jsx";
import { UpdateNotice } from "./updates/UpdateNotice.jsx";

// Each tab loads only when it is first shown.
const AchievementsScreen = lazy(() => import("./achievements/AchievementsScreen.jsx"));
const LeaderboardScreen = lazy(() => import("./account/LeaderboardScreen.jsx"));
const UpdateTimeline = lazy(() => import("./updates/UpdateHistory.jsx"));

const INK = "#f4f4f5";
const FAINT = "rgba(244,244,245,0.42)";
const LINE = "rgba(255,255,255,0.12)";

const TABS = Object.freeze([
  Object.freeze({ id: "achievements", label: "Achievements" }),
  Object.freeze({ id: "leaderboard", label: "Leaderboard" }),
  Object.freeze({ id: "updates", label: "Update history" }),
]);
// A build with no cloud has no leaderboard to show.
export const markPageTabs = () => (accountsOffered() ? TABS : TABS.filter((tab) => tab.id !== "leaderboard"));

const tabStyle = (active) => ({
  background: active ? "var(--oh-ui-active, rgba(255,255,255,0.11))" : "rgba(255,255,255,0.035)",
  border: `1px solid ${active ? "var(--oh-ui-accent, rgba(255,255,255,0.24))" : "rgba(255,255,255,0.07)"}`,
  borderRadius: "10px",
  color: active ? "#ffffff" : "rgba(236,236,240,0.7)",
  cursor: "pointer",
  flexShrink: 0,
  fontSize: "0.86rem",
  fontWeight: 750,
  minHeight: "2.3rem",
  padding: "0.3rem 0.95rem",
});

// `onClose` takes the page away. `scenario`: { key, name } of the last game's
// scenario, for the Achievements tab. `onOpenAccount`: the Leaderboard's way to
// the player's Account page.
export const MarkPage = ({ onClose, scenario = null, onOpenAccount }) => {
  const still = useStill();
  const isMobile = useIsMobile();
  const tabs = markPageTabs();
  const [tab, setTab] = useState("achievements");
  const [viewing, setViewing] = useState(null);
  // Escape closes the page, but not while an update's banners are open over it.
  useEffect(() => {
    if (viewing) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewing, onClose]);
  const shown = tabs.some((entry) => entry.id === tab) ? tab : "achievements";
  return (
    <>
      <div
        aria-label="Open Historia"
        aria-modal="true"
        className="oh-upd-anim"
        data-oh-no-motion={still ? "" : undefined}
        role="dialog"
        style={{ background: "var(--oh-ui-bg, #0b0c0f)", color: INK, display: "flex", flexDirection: "column", fontFamily: "sans-serif", inset: 0, position: "fixed", zIndex: NOTICE_Z - 10, ...motion(still, "ohUpdFade", 250) }}
      >
        <div style={{ borderBottom: `1px solid ${LINE}`, flexShrink: 0, padding: `calc(0.8rem + ${SAFE_TOP}) calc(1rem + ${SAFE_RIGHT}) 0.75rem calc(1rem + ${SAFE_LEFT})` }}>
          <div style={{ alignItems: "center", display: "flex", gap: "0.8rem" }}>
            <img alt="" src="/logo.png" style={{ height: "2.2rem", width: "2.2rem" }} />
            <div style={{ flex: 1, fontSize: "1.05rem", fontWeight: 850, minWidth: 0 }}>Open Historia</div>
            <button
              aria-label="Close"
              className="oh-tap"
              onClick={onClose}
              style={{ background: "rgba(255,255,255,0.06)", border: `1px solid ${LINE}`, borderRadius: "999px", color: INK, cursor: "pointer", flexShrink: 0, fontSize: "1.1rem", height: "2.3rem", width: "2.3rem" }}
              type="button"
            >
              ×
            </button>
          </div>
          <div role="tablist" aria-label="Open Historia" style={{ display: "flex", gap: "0.45rem", marginTop: "0.75rem", overflowX: "auto", scrollbarWidth: "none" }}>
            {tabs.map((entry) => (
              <button
                aria-selected={shown === entry.id}
                className="oh-tap-row"
                data-oh-theme-nav=""
                id={`oh-mark-tab-${entry.id}`}
                key={entry.id}
                onClick={() => setTab(entry.id)}
                role="tab"
                style={tabStyle(shown === entry.id)}
                type="button"
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>
        <div
          aria-labelledby={`oh-mark-tab-${shown}`}
          className="oh-upd-scroll"
          key={shown}
          role="tabpanel"
          style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: `${isMobile ? "1rem" : "1.2rem"} calc(1rem + ${SAFE_RIGHT}) calc(2rem + ${SAFE_BOTTOM}) calc(1rem + ${SAFE_LEFT})` }}
        >
          <Suspense fallback={<div style={{ color: FAINT, fontSize: "0.85rem", padding: "1rem 0" }} />}>
            {shown === "achievements" && (
              <div style={{ margin: "0 auto", maxWidth: "1400px" }}>
                <AchievementsScreen place="menu" scenario={scenario} />
              </div>
            )}
            {shown === "leaderboard" && (
              <div style={{ display: "flex", justifyContent: "center" }}>
                <LeaderboardScreen onOpenAccount={onOpenAccount} />
              </div>
            )}
            {shown === "updates" && <UpdateTimeline onView={setViewing} />}
          </Suspense>
        </div>
      </div>
      {viewing && <UpdateNotice onClose={() => setViewing(null)} updates={[viewing]} />}
    </>
  );
};

export default MarkPage;
