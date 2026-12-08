/*! Open Historia — the screen of an emergency update found while the game is open © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An emergency update (runtime/emergencyUpdate.js) covers the game the moment
// it is detected: the turn being written is let finish, the game is saved, and
// the update is taken without asking. Nothing on this screen leads back to the
// game: no close button, no "later", no "play anyway". What it offers depends
// only on what is left for the player to do:
//
//   - nothing, while it waits, saves, downloads and restarts;
//   - "Install the update" where the system makes the player confirm it
//     (Android's installer) or run it (a desktop build that cannot install by
//     itself);
//   - "Try again" when the update could not be had, and on the desktop "Quit".
//
// It goes away by itself only when a later check finds the release is no
// longer marked (AppUpdateBanner.jsx), which is the owner's doing.
//
// The interface's grey and its accent; one column, so a phone shows it as it is.

import { describeUpdateFailure } from "./appUpdate.js";

const cover = {
  position: "fixed",
  inset: 0,
  zIndex: 10080,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflowY: "auto",
  paddingTop: "max(1rem, env(safe-area-inset-top))",
  paddingRight: "max(1rem, env(safe-area-inset-right))",
  paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
  paddingLeft: "max(1rem, env(safe-area-inset-left))",
  background: "var(--oh-ui-bg, #131315)",
  color: "var(--oh-ui-text, #e8eaed)",
  font: "400 0.9rem/1.5 system-ui, sans-serif",
};
const card = {
  width: "100%",
  maxWidth: "26rem",
  padding: "1.25rem",
  borderRadius: "12px",
  background: "var(--oh-ui-surface, #1b1c1f)",
  border: "1px solid var(--oh-ui-line, rgba(232,234,237,0.14))",
  borderTop: "3px solid var(--oh-ui-accent, #2bc1f3)",
  boxSizing: "border-box",
};
const eyebrow = { margin: 0, fontSize: "0.72rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--oh-ui-accent, #2bc1f3)" };
const title = { margin: "0.2rem 0 0.45rem", fontSize: "1.15rem", fontWeight: 700 };
const text = { margin: 0, color: "var(--oh-ui-muted, rgba(232,234,237,0.66))", fontSize: "0.86rem" };
const track = { height: "10px", margin: "1.2rem 0 0.6rem", borderRadius: "99px", overflow: "hidden", background: "rgba(232,234,237,0.1)", border: "1px solid var(--oh-ui-line, rgba(232,234,237,0.14))" };
const fill = { display: "block", height: "100%", borderRadius: "99px", background: "var(--oh-ui-accent, #2bc1f3)", transition: "width 250ms" };
const status = { display: "block", marginTop: "1rem", fontWeight: 700, fontSize: "0.86rem" };
const actions = { display: "flex", flexWrap: "wrap", gap: "0.6rem", marginTop: "1.1rem" };
const button = {
  flex: "1 1 9rem",
  minHeight: "2.75rem",
  background: "var(--oh-ui-accent, #2bc1f3)",
  border: "1px solid var(--oh-ui-accent, #2bc1f3)",
  borderRadius: "9px",
  color: "#0d1114",
  cursor: "pointer",
  font: "700 0.86rem system-ui, sans-serif",
  padding: "0.55rem 0.9rem",
};
const quietButton = { ...button, background: "transparent", color: "var(--oh-ui-text, #e8eaed)", border: "1px solid var(--oh-ui-line, rgba(232,234,237,0.3))" };

// kind: "desktop" | "web" | "app" (Android).
// state: what createEmergencyUpdate last said ({ stage, percent, error }).
// onRetry: try the update again. onDownload: open the installer or the APK in
// the browser, where there is one to open. onQuit: close the app (desktop).
export default function EmergencyUpdateCover({ kind, state, onRetry, onDownload = null, onQuit = null }) {
  const stage = state?.stage || "waiting";
  const percent = Math.max(0, Math.min(100, Math.round(Number(state?.percent) || 0)));
  const showBar = stage === "updating" || stage === "restarting";
  return (
    <div style={cover} role="alertdialog" aria-modal="true" aria-live="assertive" aria-labelledby="oh-emergency-update-title">
      <div style={card}>
        <p style={eyebrow}>Emergency update</p>
        <h2 id="oh-emergency-update-title" style={title}>Open Historia has to update now</h2>
        <p style={text}>This update fixes a serious problem, so it cannot wait or be skipped. Your games are kept.</p>

        {showBar ? (
          <div style={track}>
            <i style={{ ...fill, width: `${stage === "restarting" ? 100 : percent}%` }} />
          </div>
        ) : null}

        {stage === "waiting" ? (
          <span style={status}>Finishing the turn in progress first, so nothing is lost…</span>
        ) : stage === "saving" ? (
          <span style={status}>Saving your game…</span>
        ) : stage === "updating" ? (
          <span style={status}>
            {kind === "web" ? "Loading the new version…" : `Downloading the update… ${percent}%`}
          </span>
        ) : stage === "restarting" ? (
          <span style={status}>
            {kind === "web" ? "Loading the new version…" : "Restarting on the new version…"}
          </span>
        ) : stage === "manual" ? (
          <>
            <span style={status}>
              {kind === "app"
                ? "Android is asking to install the update. Install it, then open the game again."
                : "This copy of the game cannot install the update by itself. Download the new version and run it."}
            </span>
            <div style={actions}>
              {kind === "app" ? (
                <button type="button" className="oh-tap-row" style={button} onClick={onRetry}>
                  Install the update
                </button>
              ) : onDownload ? (
                <button type="button" className="oh-tap-row" style={button} onClick={onDownload}>
                  Download the update
                </button>
              ) : null}
              {kind !== "app" ? (
                <button type="button" className="oh-tap-row" style={quietButton} onClick={onRetry}>
                  Try again
                </button>
              ) : null}
              {onQuit ? (
                <button type="button" className="oh-tap-row" style={quietButton} onClick={onQuit}>
                  Quit
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <span style={status}>The update could not be installed.</span>
            <p style={{ ...text, marginTop: "0.35rem" }}>{describeUpdateFailure(state?.error)}</p>
            <p style={{ ...text, marginTop: "0.35rem" }}>Check your connection. It is tried again by itself every minute, and the game opens as soon as it is installed.</p>
            <div style={actions}>
              <button type="button" className="oh-tap-row" style={button} onClick={onRetry}>
                Try again
              </button>
              {onDownload ? (
                <button type="button" className="oh-tap-row" style={quietButton} onClick={onDownload}>
                  Download the update
                </button>
              ) : null}
              {onQuit ? (
                <button type="button" className="oh-tap-row" style={quietButton} onClick={onQuit}>
                  Quit
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
