/*! Open Historia — the Account entry in the main menu: who is signed in, and how sync stands © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What goes inside the menu's Account button (libraryBar.jsx draws the button
// itself, as it draws its other pages'): the player's initial in a round mark
// and their display name, or "Sign in"; and on the mark a small dot for sync:
// the accent when synced, the accent pulsing while a sync runs (still under
// Reduce motion), amber when it needs the player (this device has something
// that is not synced, a sync stopped, the account's space is full), grey when
// sync is not open on this device. Sync itself is the button beside it
// (SyncControl.jsx): it runs when the player presses that.

import React, { useInsertionEffect } from "react";
import { useAccount } from "../../../account/session.js";
import { useSyncStatus } from "../../../account/sync/status.js";
import { reduceMotionEnabled } from "../../../runtime/mapSettings.js";
import { ACCENT, AMBER } from "./accountStyles.js";
import { initialOf, syncDot } from "./accountWords.js";

const STYLE_ID = "oh-account-entry-style";
const ensureStyle = () => {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohSyncPulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.35; transform: scale(0.8); } }
  .oh-sync-pulse { animation: ohSyncPulse 1.2s ease-in-out infinite; }
  @media (prefers-reduced-motion: reduce) { .oh-sync-pulse { animation: none !important; } }
  `;
  document.head.appendChild(style);
};

const DOT_COLOR = { ok: ACCENT, busy: ACCENT, due: AMBER, trouble: AMBER, off: "rgba(255,255,255,0.38)" };

const PersonIcon = ({ size }) => (
  <svg aria-hidden="true" fill="none" height={size} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} viewBox="0 0 24 24" width={size}>
    <circle cx="12" cy="8.5" r="3.6" />
    <path d="M4.8 20c.8-3.7 3.6-5.6 7.2-5.6s6.4 1.9 7.2 5.6" />
  </svg>
);

// The round mark: the initial, or a figure when signed out, and the sync dot.
const AccountMark = ({ size, signedIn, initial, dot }) => {
  const still = reduceMotionEnabled();
  const pulsing = dot === "busy" && !still;
  // The pulse's keyframes go into the page once, before the mark is drawn,
  // never while it renders.
  useInsertionEffect(() => {
    if (pulsing) ensureStyle();
  }, [pulsing]);
  return (
    <span style={{ display: "inline-flex", flexShrink: 0, height: size, position: "relative", width: size }}>
      <span
        aria-hidden="true"
        style={{
          alignItems: "center",
          background: signedIn ? "var(--oh-grey-selected, rgba(0,0,0,0.42))" : "transparent",
          border: signedIn ? "1px solid rgba(255,255,255,0.28)" : "none",
          borderRadius: "999px",
          boxSizing: "border-box",
          color: "#fff",
          display: "flex",
          fontSize: `${Math.round(size * 0.5)}px`,
          fontWeight: 800,
          height: size,
          justifyContent: "center",
          lineHeight: 1,
          width: size,
        }}
        data-no-translate=""
      >
        {signedIn ? initial || <PersonIcon size={Math.round(size * 0.7)} /> : <PersonIcon size={size} />}
      </span>
      {signedIn && (
        <span
          aria-hidden="true"
          className={dot === "busy" && !still ? "oh-sync-pulse" : undefined}
          style={{
            background: DOT_COLOR[dot],
            border: "2px solid var(--oh-ui-header, #0b0b0d)",
            borderRadius: "999px",
            bottom: -2,
            height: Math.max(8, Math.round(size * 0.36)),
            position: "absolute",
            right: -3,
            width: Math.max(8, Math.round(size * 0.36)),
          }}
        />
      )}
    </span>
  );
};

// How sync stands, for a screen reader and a pointer's tooltip.
const SyncWords = ({ dot }) => (
  <span className="oh-visually-hidden">
    {dot === "ok" ? "Synced" : dot === "busy" ? "Syncing…" : dot === "due" ? "This device has changes that are not synced" : dot === "trouble" ? "Sync needs your attention" : "Sync is not open on this device"}
  </span>
);

// `layout`: "rail" (the mark over the name, in a rail button) or "compact"
// (the phone's header: the mark alone once signed in, its name read but not
// seen; "Sign in" beside it while signed out, so it can be found).
export const AccountEntry = ({ layout = "rail", size = 22 }) => {
  const { signedIn, account } = useAccount();
  const sync = useSyncStatus();
  const dot = syncDot(sync.state, sync);
  const name = account?.displayName || "";
  const compact = layout === "compact";
  const mark = <AccountMark dot={dot} initial={initialOf(name)} signedIn={signedIn} size={size} />;
  const text = !signedIn
    ? <span>Sign in</span>
    : name
      ? <span className={compact ? "oh-visually-hidden" : undefined} data-no-translate="" style={compact ? undefined : { maxWidth: "3.3rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
      : <span className={compact ? "oh-visually-hidden" : undefined}>Account</span>;
  return (
    <>
      {mark}
      {text}
      {signedIn && <SyncWords dot={dot} />}
    </>
  );
};

export default AccountEntry;
