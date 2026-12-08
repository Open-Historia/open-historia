/*! Open Historia — the page the main menu's mark opens © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "have the achievements and leaderboard pages be tabs in the page that appears
// when clicking the oh logo in the top left corner. make it so the default page
// is achievements now instead of the previous updates page, the previous
// updates page should be a seperate tab" (the owner, 2026-12-03).
//
// Over the main menu (libraryBar.jsx), opened from its mark on the rail and on
// a phone's row of pages: Achievements first, and where it always opens; the
// Leaderboard, in a build with a cloud (account/session.js accountsOffered);
// and Update history, the timeline of every update (updates/UpdateTimeline.jsx), whose
// View shows an update's banners over it. ×, Escape or a phone's Back closes
// it; over an update's banners, or a player's profile on the Leaderboard,
// Escape and Back go back to the page first.
//
// It is a modal dialog: it takes the focus as it opens, keeps Tab inside it,
// and gives the focus back to where it was (the mark) as it closes. Its tabs
// are a tablist: one of them in the Tab order, the arrow keys, Home and End
// between them.

import React, { Suspense, lazy, useEffect, useRef, useState } from "react";

import { accountsOffered } from "../../account/session.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { NOTICE_Z, motion, useStill } from "./updates/updateKit.jsx";
import { UpdateNotice } from "./updates/UpdateNotice.jsx";

// Each tab loads only when it is first shown.
const AchievementsScreen = lazy(() => import("./achievements/AchievementsScreen.jsx"));
const LeaderboardScreen = lazy(() => import("./account/LeaderboardScreen.jsx"));
const UpdateTimeline = lazy(() => import("./updates/UpdateTimeline.jsx"));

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

const PANEL_ID = "oh-mark-panel";

// The tab a key moves to from `current`, or null for a key that is not one of
// the tablist's: Left and Right step (and wrap), Home and End go to the ends.
export const tabAfterKey = (ids, current, key) => {
  const count = ids.length;
  if (!count) return null;
  const at = Math.max(0, ids.indexOf(current));
  if (key === "ArrowRight") return ids[(at + 1) % count];
  if (key === "ArrowLeft") return ids[(at - 1 + count) % count];
  if (key === "Home") return ids[0];
  if (key === "End") return ids[count - 1];
  return null;
};

// i18n-ignore: a CSS selector.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
// Tab and Shift+Tab wrap round inside `box` instead of leaving it for the menu
// behind. The first and last of what can be focused, in the order Tab takes.
const keepTabInside = (event, box) => {
  if (event.key !== "Tab" || !box) return;
  const inside = [...box.querySelectorAll(FOCUSABLE)].filter((node) => !node.closest("[hidden]"));
  if (!inside.length) {
    event.preventDefault();
    box.focus();
    return;
  }
  const first = inside[0];
  const last = inside[inside.length - 1];
  const now = box.ownerDocument.activeElement;
  if (event.shiftKey && (now === first || now === box)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && now === last) {
    event.preventDefault();
    first.focus();
  }
};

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
  const dialogRef = useRef(null);
  const tabRefs = useRef({});
  // A phone's Back closes the page; over an update's banners, the banners
  // first (each its own step, src/runtime/backToClose.js).
  useBackToClose(true, onClose);
  useBackToClose(Boolean(viewing), () => setViewing(null));
  // Escape closes the page, but not while an update's banners are open over
  // it, nor when something inside the page (a player's profile on the
  // Leaderboard) took this Escape for itself with preventDefault.
  useEffect(() => {
    if (viewing) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewing, onClose]);
  // Opened, the page takes the focus; closed, the focus goes back where it
  // was (the mark), when that is still on the page.
  useEffect(() => {
    const before = typeof document !== "undefined" ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      if (before && typeof before.focus === "function" && before.isConnected) before.focus();
    };
  }, []);
  const shown = tabs.some((entry) => entry.id === tab) ? tab : "achievements";
  const onTabKey = (event) => {
    const next = tabAfterKey(tabs.map((entry) => entry.id), shown, event.key);
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };
  return (
    <>
      <div
        aria-label="Open Historia"
        aria-modal="true"
        className="oh-upd-anim"
        data-oh-motion="notices"
        data-oh-no-motion={still ? "" : undefined}
        onKeyDown={(event) => keepTabInside(event, dialogRef.current)}
        ref={dialogRef}
        role="dialog"
        style={{ background: "var(--oh-ui-bg, #0b0c0f)", color: INK, display: "flex", flexDirection: "column", fontFamily: "sans-serif", inset: 0, outline: "none", position: "fixed", zIndex: NOTICE_Z - 10, ...motion(still, "ohUpdFade", 250) }}
        tabIndex={-1}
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
          <div role="tablist" aria-label="Open Historia" onKeyDown={onTabKey} style={{ display: "flex", gap: "0.45rem", marginTop: "0.75rem", overflowX: "auto", scrollbarWidth: "none" }}>
            {tabs.map((entry) => (
              <button
                aria-controls={PANEL_ID}
                aria-selected={shown === entry.id}
                className="oh-tap-row"
                data-oh-theme-nav=""
                id={`oh-mark-tab-${entry.id}`}
                key={entry.id}
                onClick={() => setTab(entry.id)}
                ref={(node) => {
                  tabRefs.current[entry.id] = node;
                }}
                role="tab"
                style={tabStyle(shown === entry.id)}
                tabIndex={shown === entry.id ? 0 : -1}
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
          id={PANEL_ID}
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
