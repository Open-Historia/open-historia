/*! Open Historia — the Sync button in the main menu, and the words that say how sync stands © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Sync runs when the player presses this, and never by itself
// (account/sync/status.js). The button sits with the Account entry: under it
// on the menu's rail, beside it in a phone's header. It is there when someone
// is signed in, in a build that has a cloud, and nowhere else
// (accountWords.js syncButtonShown).
//
// What it says, without asking the cloud anything: an amber dot when this
// device has something that is not synced; pressed, a small card with what is
// happening (receiving, sending), then what the sync did (received, sent,
// kept as a copy) and when it last ran, in the player's own date format. The
// same words are the Account page's (SyncWords below).
//
// A press goes to the Account page instead when something has to be settled
// there first: the vault to open on this device, or the question a device is
// asked before its own things first go up.

import React, { useEffect, useInsertionEffect, useRef, useState } from "react";
import { accountsOffered, useAccount } from "../../../account/session.js";
import { checkLocal, syncNow, useSyncStatus } from "../../../account/sync/status.js";
import { reduceMotionEnabled } from "../../../runtime/mapSettings.js";
import { ACCENT, AMBER } from "./accountStyles.js";
import { localMoment, megabytes, syncButtonShown, syncDot, syncPress, toSendRows } from "./accountWords.js";

const STYLE_ID = "oh-sync-control-style";
const ensureStyle = () => {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohSyncTurn { to { transform: rotate(360deg); } }
  .oh-sync-turn { animation: ohSyncTurn 1.1s linear infinite; transform-origin: 50% 50%; }
  @media (prefers-reduced-motion: reduce) { .oh-sync-turn { animation: none !important; } }
  `;
  document.head.appendChild(style);
};

const SyncGlyph = ({ size, turning }) => (
  <svg aria-hidden="true" className={turning ? "oh-sync-turn" : undefined} fill="none" height={size} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} viewBox="0 0 24 24" width={size}>
    <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
    <path d="M4 4v4h4" />
    <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
    <path d="M20 20v-4h-4" />
  </svg>
);

// --- The words ---------------------------------------------------------------------

// One kind of thing that is waiting to be sent.
const ToSendRow = ({ kind, count }) => {
  if (kind === "game") return <span>Games: {count}</span>;
  if (kind === "scenario") return <span>Scenarios: {count}</span>;
  if (kind === "workshop") return <span>Workshop maps: {count}</span>;
  if (kind === "settings") return <span>Settings</span>;
  if (kind === "keys") return <span>AI connections and keys</span>;
  if (kind === "achievements") return <span>Achievements</span>;
  if (kind === "mods") return <span>Mods</span>;
  return null;
};

// What a running sync is doing.
const Progress = ({ sync }) => {
  const done = Number(sync.progress?.done) || 0;
  const total = Number(sync.progress?.total) || 0;
  if (sync.phase === "downloading") return total > 1 ? <span>Receiving… {done} of {total}</span> : <span>Receiving…</span>;
  if (sync.phase === "applying") return total > 1 ? <span>Updating this device… {done} of {total}</span> : <span>Updating this device…</span>;
  if (sync.phase === "checking-local") return <span>Looking at what changed on this device…</span>;
  if (sync.phase === "uploading") return <span>Sending…</span>;
  return <span>Checking what changed…</span>;
};

// The one line that says how sync stands. `page`: on the Account page, where
// the first upload's question is asked just below it.
export const SyncHeadline = ({ sync, vault, page = false }) => {
  if (vault === "locked") return <span>Sync waits until your synced things are open on this device.</span>;
  if (vault === "none") return <span>Sync is not set up on this account yet.</span>;
  if (sync.state === "syncing") return <Progress sync={sync} />;
  if (sync.state === "quota") return <span>Sync stopped: your synced things fill your account&apos;s space.</span>;
  if (sync.state === "limit") return <span>Sync has to wait: today&apos;s limit is reached.</span>;
  if (sync.state === "full") return <span>Nothing new can be sent for now.</span>;
  if (sync.state === "error") return <span>Sync stopped. Press Sync to try again.</span>;
  if (sync.uploadQuestion === "ask") return page ? <span>This device only receives until you choose below.</span> : <span>This device has things of its own. Choose on the Account page whether they sync.</span>;
  if (sync.never && !sync.lastSyncAt) return <span>This device has not synced yet. Press Sync to start.</span>;
  if (sync.waiting > 0) return <span>Something waits for the game you have open.</span>;
  if (sync.uploadQuestion === "later") return <span>This device only receives.</span>;
  if (sync.dirty) return <span>This device has changes that are not synced. Press Sync to send them.</span>;
  if (!sync.lastSyncAt) return <span>Not synced yet. Press Sync to start.</span>;
  return <span>Everything on this device is synced.</span>;
};

// Everything under the headline: what the last press did, what is waiting,
// when it last ran, and when to try again. `compact`: the menu's small card
// (the Account page lists its notes itself).
export const SyncDetails = ({ sync, vault, compact = false }) => {
  if (vault !== "open") return null;
  const rows = sync.uploadQuestion === "later" ? [] : toSendRows(sync.toSend);
  const last = localMoment(sync.lastSyncAt);
  const retry = localMoment(sync.retryAt);
  const result = sync.state === "idle" ? sync.result : null;
  const line = { margin: 0 };
  return (
    <div style={{ color: "rgba(255,255,255,0.72)", display: "flex", flexDirection: "column", fontSize: compact ? "0.78rem" : "0.84rem", gap: "0.3rem", lineHeight: 1.5 }}>
      {(sync.state === "error" || sync.state === "limit" || sync.state === "full") && sync.message ? <p style={line}>{sync.message}</p> : null}
      {sync.state === "limit" && retry ? <p style={line}>You can sync again after {retry}.</p> : null}
      {sync.state === "quota" && <p style={line}>Delete some old games or scenarios to make room, then press Sync again.</p>}
      {result && (
        <p role="status" style={{ ...line, color: "rgba(255,255,255,0.9)" }}>
          {result.received === 0 && result.sent === 0
            ? <span>Sync finished. Nothing had changed.</span>
            : <span>Sync finished: {result.received} received, {result.sent} sent.</span>}
        </p>
      )}
      {result && result.linked > 0 && <p style={line}>From the community, sent as a link and not uploaded: {result.linked}</p>}
      {result && result.changed > 0 && <p style={line}>From the community but changed since, so uploaded: {result.changed}</p>}
      {result && result.missed > 0 && <p style={{ ...line, color: "#fde68a" }}>Not received from the community hub: {result.missed}. The Account page says which, and why.</p>}
      {result && result.copies.map(({ name, copy }, index) => (
        <p key={`${name}-${index}`} style={line}>“{name}” was changed on two devices, so both were kept. The other device&apos;s copy is “{copy}”.</p>
      ))}
      {sync.state !== "syncing" && sync.waiting > 0 && <p style={{ ...line, color: "#fde68a" }}>Another device changed the game you have open. Nothing was written over it or sent over it: open another game or restart Open Historia, then press Sync again.</p>}
      {sync.state !== "syncing" && rows.length > 0 && (
        <p style={line}>
          <span>Not synced yet from this device:</span>{" "}
          {rows.map((entry, index) => (
            <React.Fragment key={entry.kind}>
              {index > 0 ? ", " : null}
              <ToSendRow count={entry.count} kind={entry.kind} />
            </React.Fragment>
          ))}
        </p>
      )}
      {last ? <p style={{ ...line, color: "rgba(255,255,255,0.55)" }}>Last synced {last}.</p> : null}
      {compact && sync.quota > 0 ? <p style={{ ...line, color: "rgba(255,255,255,0.55)", fontVariantNumeric: "tabular-nums" }}>{megabytes(sync.used)} MB of {megabytes(sync.quota)} MB used</p> : null}
    </div>
  );
};

// --- The button --------------------------------------------------------------------

const DOT = { due: AMBER, trouble: AMBER };

// `layout`: "rail" (under the Account entry on the menu's rail) or "compact"
// (beside it in a phone's header). `onOpenAccount`: opens the Account page.
export const SyncControl = ({ layout = "rail", onOpenAccount, style: outer }) => {
  const { signedIn, vault } = useAccount();
  const sync = useSyncStatus();
  const shown = syncButtonShown({ offered: accountsOffered(), signedIn });
  const [card, setCard] = useState(null);
  const buttonRef = useRef(null);
  const still = reduceMotionEnabled();
  const turning = sync.state === "syncing" && !still;
  useInsertionEffect(() => {
    if (turning) ensureStyle();
  }, [turning]);
  // On screen: the device looks at what it has that is not synced. Nothing
  // is asked of the cloud (status.js checkLocal).
  useEffect(() => {
    if (shown && vault === "open") void checkLocal();
  }, [shown, vault]);
  // The card closes by itself a while after the sync it showed is over.
  const busy = sync.state === "syncing";
  useEffect(() => {
    if (!card || busy) return undefined;
    const timer = setTimeout(() => setCard(null), 12_000);
    return () => clearTimeout(timer);
  }, [card, busy, sync.result]);
  if (!shown) return null;

  const dot = syncDot(sync.state, sync);
  const compact = layout === "compact";
  const place = () => {
    const rect = buttonRef.current?.getBoundingClientRect?.();
    if (!rect || typeof window === "undefined") return {};
    return compact
      ? { right: "0.6rem", top: `${Math.round(rect.bottom + 8)}px` }
      : { bottom: `${Math.max(8, Math.round(window.innerHeight - rect.bottom))}px`, left: `${Math.round(rect.right + 10)}px` };
  };
  const press = () => {
    const action = syncPress({ vault, state: sync.state, uploadQuestion: sync.uploadQuestion });
    if (action === "account") {
      setCard(null);
      onOpenAccount?.();
      return;
    }
    setCard(place());
    if (action === "sync") void syncNow();
  };
  const label = busy ? "Syncing…" : dot === "due" ? "Sync: this device has changes that are not synced" : dot === "trouble" ? "Sync needs your attention" : "Sync";

  return (
    <>
      <button
        aria-label={label}
        className={compact ? "oh-tap" : "oh-tap-row"}
        data-oh-sync-control={layout}
        onClick={press}
        ref={buttonRef}
        style={{
          alignItems: "center",
          background: "rgba(255,255,255,0.035)",
          border: `1px solid ${dot === "due" || dot === "trouble" ? "rgba(245,158,11,0.5)" : "rgba(255,255,255,0.09)"}`,
          borderRadius: compact ? "10px" : "12px",
          color: "rgba(236,236,240,0.86)",
          cursor: "pointer",
          display: "inline-flex",
          flexShrink: 0,
          font: "inherit",
          fontSize: "0.74rem",
          fontWeight: 700,
          gap: "0.4rem",
          justifyContent: "center",
          minHeight: compact ? "2.35rem" : "2.3rem",
          minWidth: compact ? "2.35rem" : undefined,
          padding: compact ? "0 0.5rem" : "0 0.4rem",
          position: "relative",
          width: compact ? undefined : "5.4rem",
          ...outer,
        }}
        title={label}
        type="button"
      >
        <span style={{ display: "inline-flex", position: "relative" }}>
          <SyncGlyph size={compact ? 20 : 17} turning={turning} />
          {(dot === "due" || dot === "trouble") && (
            <span aria-hidden="true" style={{ background: DOT[dot], border: "2px solid var(--oh-ui-header, #0b0b0d)", borderRadius: "999px", height: 9, position: "absolute", right: -5, top: -4, width: 9 }} />
          )}
        </span>
        {!compact && <span aria-hidden="true">{busy ? "Syncing…" : "Sync"}</span>}
      </button>
      {card && (
        <div
          data-oh-sync-card=""
          role="status"
          style={{
            background: "var(--oh-ui-surface, #12141a)",
            border: "1px solid rgba(255,255,255,0.14)",
            borderRadius: "14px",
            boxShadow: "0 14px 32px rgba(0,0,0,0.5)",
            boxSizing: "border-box",
            color: "#fff",
            display: "flex",
            flexDirection: "column",
            gap: "0.45rem",
            maxWidth: "calc(100vw - 1.2rem)",
            padding: "0.75rem 0.85rem",
            position: "fixed",
            textAlign: "left",
            width: "19rem",
            zIndex: 60,
            ...card,
          }}
        >
          <div style={{ alignItems: "flex-start", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
            <div style={{ alignItems: "center", display: "flex", fontSize: "0.86rem", fontWeight: 700, gap: "0.45rem", lineHeight: 1.4, minWidth: 0 }}>
              <span aria-hidden="true" style={{ background: dot === "due" || dot === "trouble" ? AMBER : dot === "off" ? "rgba(255,255,255,0.38)" : ACCENT, borderRadius: "999px", flexShrink: 0, height: "0.55rem", width: "0.55rem" }} />
              <SyncHeadline sync={sync} vault={vault} />
            </div>
            <button aria-label="Close" className="oh-tap" onClick={() => setCard(null)} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.6)", cursor: "pointer", flexShrink: 0, font: "inherit", fontSize: "1rem", lineHeight: 1, padding: "0 0.15rem" }} type="button">×</button>
          </div>
          <SyncDetails compact sync={sync} vault={vault} />
        </div>
      )}
    </>
  );
};

export default SyncControl;
