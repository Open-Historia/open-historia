/*! Open Historia — the Community tab: scenarios, flags and mods © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "The Community tab gets three options to browse: Scenarios, Flags and Mods"
// (the owner, 2026-12-03). A switcher at the top, a plain segmented control
// whose pill slides to the open view (grey, the accent on its icon), on a
// desktop and on a phone; under it the open view, each loaded when first
// opened, sliding in from the side its tab is on:
//
//   Scenarios   the Community tab as it was (../communityHub.jsx)
//   Flags       flags others published, to use on your country or edit a copy
//               of, and the flags you design to publish (CommunityFlags.jsx)
//   Mods        the hub's mods, to install and update (CommunityMods.jsx); the
//               Modding tab manages and makes them
//
// Which view is open is remembered on this device (runtime/communityView.js).

import React, { Suspense, lazy, useLayoutEffect, useRef, useState } from "react";
import { COMMUNITY_VIEWS, setCommunityView, useCommunityView } from "../../../runtime/communityView.js";
import { reduceMotionEnabled } from "../../../runtime/mapSettings.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { CommunitySkeleton } from "../menuSkeleton.jsx";

const CommunityPanel = lazy(() => import("../communityHub.jsx"));
const CommunityFlags = lazy(() => import("./CommunityFlags.jsx"));
const CommunityMods = lazy(() => import("./CommunityMods.jsx"));

const ACCENT = "#2bc1f3";
const GRID = "repeat(auto-fill, minmax(min(100%, 16.5rem), 1fr))";

const icon = { fill: "none", height: 17, stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", strokeWidth: 1.7, viewBox: "0 0 24 24", width: 17 };
const ViewIcon = ({ view }) => {
  if (view === "flags") {
    return (
      <svg aria-hidden="true" {...icon}>
        <path d="M5 21V4" />
        <path d="M5 4.5c2.5-1.4 5-1.4 7.5 0s5 1.4 7.5 0v9c-2.5 1.4-5 1.4-7.5 0s-5-1.4-7.5 0" />
      </svg>
    );
  }
  if (view === "mods") {
    return (
      <svg aria-hidden="true" {...icon}>
        <path d="M9.5 3.5h5v3.2a1.8 1.8 0 1 0 0 3.6v3.2h-3.2a1.8 1.8 0 1 1-3.6 0H4.5V9.5h3.2a1.8 1.8 0 1 0 0-3.6H4.5" />
        <path d="M14.5 13.5h5v6h-6v-3.2a1.8 1.8 0 1 0-3.6 0v3.2" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" {...icon}>
      <path d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20z" />
      <path d="M9 4v13.5M15 6.5V20" />
    </svg>
  );
};

const LABELS = Object.freeze({ scenarios: "Scenarios", flags: "Flags", mods: "Mods" });
// The classes of a view coming in (styles.css), by the side it comes from.
const VIEW_IN = Object.freeze({ left: "oh-community-view-from-left", right: "oh-community-view-from-right" });

// The switcher: one tab list, the arrow keys moving between its tabs. A plain
// segmented control (the owner, 2026-12-07: no underline, no boxed tab): the
// open view is marked by one pill that slides from tab to tab.
const CommunitySwitcher = ({ value, onChange, isMobile, still }) => {
  const refs = useRef({});
  const [pill, setPill] = useState(null);
  // Where the open tab sits in the list, measured: the tabs are as wide as their words.
  useLayoutEffect(() => {
    const measure = () => {
      const node = refs.current[value];
      if (node) setPill({ left: node.offsetLeft, width: node.offsetWidth });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [value, isMobile]);
  const move = (event) => {
    const at = COMMUNITY_VIEWS.indexOf(value);
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const to = event.key === "Home" ? 0 : event.key === "End" ? COMMUNITY_VIEWS.length - 1 : step ? (at + step + COMMUNITY_VIEWS.length) % COMMUNITY_VIEWS.length : -1;
    if (to < 0) return;
    event.preventDefault();
    onChange(COMMUNITY_VIEWS[to]);
    refs.current[COMMUNITY_VIEWS[to]]?.focus();
  };
  return (
    <div
      aria-label="What to browse"
      role="tablist"
      style={{
        background: "rgba(255,255,255,0.05)",
        borderRadius: "999px",
        display: "flex",
        gap: "0.15rem",
        marginBottom: "1rem",
        padding: "0.2rem",
        position: "relative",
        width: isMobile ? "100%" : "fit-content",
      }}
    >
      {pill && (
        <span
          aria-hidden="true"
          data-oh-no-motion=""
          style={{
            background: "var(--oh-grey-selected-soft, rgba(255,255,255,0.13))",
            borderRadius: "999px",
            bottom: "0.2rem",
            left: 0,
            pointerEvents: "none",
            position: "absolute",
            top: "0.2rem",
            transform: `translateX(${pill.left}px)`,
            transition: still ? "none" : "transform 240ms cubic-bezier(0.2, 0.7, 0.2, 1), width 240ms cubic-bezier(0.2, 0.7, 0.2, 1)",
            width: `${pill.width}px`,
          }}
        />
      )}
      {COMMUNITY_VIEWS.map((view) => {
        const active = view === value;
        return (
          <button
            aria-controls={`community-view-${view}`}
            aria-selected={active}
            className="oh-community-tab"
            id={`community-tab-${view}`}
            key={view}
            onClick={() => onChange(view)}
            onKeyDown={move}
            ref={(node) => { refs.current[view] = node; }}
            role="tab"
            style={{
              alignItems: "center",
              background: "none",
              border: "none",
              borderRadius: "999px",
              color: active ? "#ffffff" : "rgba(246,246,248,0.62)",
              cursor: "pointer",
              display: "inline-flex",
              flex: isMobile ? "1 1 0" : "0 0 auto",
              fontFamily: "inherit",
              fontSize: "0.86rem",
              fontWeight: 700,
              gap: "0.45rem",
              justifyContent: "center",
              minHeight: "2.3rem",
              minWidth: isMobile ? 0 : "7.5rem",
              padding: "0 1rem",
              position: "relative",
              transition: "color 200ms ease",
            }}
            tabIndex={active ? 0 : -1}
            type="button"
          >
            <span style={{ color: active ? ACCENT : "inherit", display: "inline-flex", transition: "color 200ms ease" }}><ViewIcon view={view} /></span>
            {LABELS[view]}
          </button>
        );
      })}
    </div>
  );
};

// Props: onPlay (a scenario from the hub, played at once), onOpenModding.
const CommunityScreen = ({ onPlay, onOpenModding }) => {
  const isMobile = useIsMobile();
  const view = useCommunityView();
  const still = reduceMotionEnabled();
  // Which side the open view came from: a view to the right of the last slides in from the right.
  const [shown, setShown] = useState({ view, from: "right" });
  let from = shown.from;
  if (shown.view !== view) {
    from = COMMUNITY_VIEWS.indexOf(view) >= COMMUNITY_VIEWS.indexOf(shown.view) ? "right" : "left";
    setShown({ view, from });
  }
  return (
    <div style={{ color: "#fff", width: "100%" }}>
      <CommunitySwitcher isMobile={isMobile} onChange={setCommunityView} still={still} value={view} />
      <div
        aria-labelledby={`community-tab-${view}`}
        className={still ? undefined : VIEW_IN[from]}
        id={`community-view-${view}`}
        key={view}
        role="tabpanel"
      >
        <Suspense fallback={<CommunitySkeleton count={isMobile ? 3 : 8} gridTemplate={GRID} label="Loading Community…" withHeader />}>
          {view === "flags" ? (
            <CommunityFlags />
          ) : view === "mods" ? (
            <CommunityMods onOpenModding={onOpenModding} />
          ) : (
            <CommunityPanel fullPage onPlay={onPlay} />
          )}
        </Suspense>
      </div>
    </div>
  );
};

export default CommunityScreen;
