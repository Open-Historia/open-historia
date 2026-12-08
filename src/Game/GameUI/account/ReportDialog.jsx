/*! Open Historia — reporting a player to the moderators © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A player of the public lobbies can report another (cloud/src/moderation.js):
// beside every other player with an account in a public game's seat list and
// Players list (multiplayer/ui/SharedGameOverlay.jsx), and beside each game's
// host in the public listing (multiplayer/ui/PublicLobbies.jsx). The report
// is a reason from the closed list (account/public.js REPORT_CATEGORIES), a
// note, and, only if the reporter fills it in, the message they are reporting:
// nothing of the game is attached by itself. A person reads it and decides;
// nothing is decided by the words in it.
//
// `player`: { id, name }, the account reported (its id is never shown).
// `room`: { id, name }, the public game it happened in, or null.
// Drawn over everything, outside the tree that opened it (a portal): a
// dropdown's glass would otherwise hold it inside its own box.

import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { REPORT_CATEGORIES, reportPlayer } from "../../../account/public.js";
import { useBackToClose } from "../../../runtime/backToClose.js";

// What the cloud keeps of each (cloud/src/moderation.js fileReport).
export const REPORT_NOTE_MAX = 1000;
export const REPORT_MESSAGE_MAX = 2000;

const surface = {
  background: "var(--oh-ui-surface, #12141a)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "16px",
  boxShadow: "0 24px 80px rgba(0,0,0,0.65)",
  boxSizing: "border-box",
  color: "rgba(246,246,248,0.94)",
  display: "flex",
  flexDirection: "column",
  maxHeight: "calc(100dvh - 2rem)",
  maxWidth: "100%",
  overflow: "hidden",
  width: "32rem",
};
const heading = { color: "#fff", fontSize: "1.05rem", fontWeight: 800, letterSpacing: "-0.01em", margin: 0, overflowWrap: "anywhere" };
const lead = { color: "rgba(255,255,255,0.62)", fontSize: "0.84rem", lineHeight: 1.55, margin: "0.35rem 0 0" };
const label = { color: "rgba(255,255,255,0.72)", display: "block", fontSize: "0.72rem", fontWeight: 600, letterSpacing: "0.04em", marginBottom: "0.4rem", textTransform: "uppercase" };
const note = { color: "rgba(255,255,255,0.55)", fontSize: "0.76rem", lineHeight: 1.5, margin: "0.35rem 0 0" };
const field = {
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))",
  borderRadius: "9px",
  boxSizing: "border-box",
  color: "#f8fafc",
  font: "inherit",
  fontSize: "0.86rem",
  lineHeight: 1.45,
  outline: "none",
  padding: "0.6rem 0.75rem",
  resize: "vertical",
  width: "100%",
};
const button = {
  alignItems: "center",
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.06))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))",
  borderRadius: "9px",
  color: "rgba(246,246,248,0.94)",
  cursor: "pointer",
  display: "inline-flex",
  font: "inherit",
  fontSize: "0.84rem",
  fontWeight: 650,
  justifyContent: "center",
  minHeight: "2.3rem",
  padding: "0 1.1rem",
};
const primary = {
  ...button,
  background: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 18%, transparent)",
  borderColor: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 55%, transparent)",
  color: "#e6f8ff",
};
// A reason: selected is the darker grey with the lighter edge.
const choice = (on) => ({
  alignItems: "center",
  background: on ? "var(--oh-grey-selected, rgba(0,0,0,0.42))" : "rgba(255,255,255,0.03)",
  border: `1px solid ${on ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.08)"}`,
  borderRadius: "9px",
  boxSizing: "border-box",
  cursor: "pointer",
  display: "flex",
  fontSize: "0.85rem",
  gap: "0.6rem",
  minHeight: "2.3rem",
  padding: "0.35rem 0.7rem",
});
export default function ReportDialog({ player, room = null, onClose }) {
  const [category, setCategory] = useState("");
  const [details, setDetails] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef(null);
  const ids = useId();

  // Back closes it on a phone, as every panel; Escape anywhere.
  useBackToClose(true, onClose);
  useEffect(() => {
    const escape = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [onClose]);
  // Opened, it takes the focus; closed, the focus goes back where it was,
  // when that is still on the page.
  useEffect(() => {
    const before = document.activeElement;
    dialogRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  const send = async (event) => {
    event.preventDefault();
    if (!category || sending || !player?.id) return;
    setSending(true);
    setError("");
    try {
      await reportPlayer({
        reported: player.id,
        category,
        note: details.trim().slice(0, REPORT_NOTE_MAX),
        // Only what the reporter chose to attach (public.js leaves it out when empty).
        message: message.trim().slice(0, REPORT_MESSAGE_MAX),
        room: room?.id ? { id: String(room.id), name: String(room.name || "") } : null,
      });
      setSent(true);
    } catch (failure) {
      // The cloud's own words (a daily limit, the same player reported within
      // the hour, a deleted account): written for players.
      setError(String(failure?.message || failure || "The report could not be sent."));
    } finally {
      setSending(false);
    }
  };

  if (!player?.id || typeof document === "undefined") return null;
  const name = String(player.name || "");

  return createPortal(
    <div
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !sending) onClose?.();
      }}
      style={{ alignItems: "center", background: "rgba(0,0,0,0.72)", boxSizing: "border-box", display: "flex", inset: 0, justifyContent: "center", padding: "1rem", position: "fixed", zIndex: 12000 }}
    >
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${ids}-title`}
        tabIndex={-1}
        onSubmit={send}
        style={{ ...surface, outline: "none" }}
      >
        <div style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", padding: "1rem 1.1rem 0.8rem" }}>
          {/* One sentence with the name in it, so a language puts the name where its grammar wants it. */}
          <h2 id={`${ids}-title`} style={heading}>Report {name}</h2>
          <p style={lead}>A moderator reads every report and decides what to do. The player is not told who reported them.</p>
        </div>

        {sent ? (
          <div style={{ padding: "1.1rem" }}>
            <p role="status" style={{ color: "#bbf7d0", fontSize: "0.9rem", lineHeight: 1.5, margin: 0 }}>Thanks. A moderator will look at it.</p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem", minHeight: 0, overflowY: "auto", padding: "1rem 1.1rem" }}>
            <fieldset style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}>
              <legend style={label}>Reason</legend>
              <div style={{ display: "grid", gap: "0.35rem" }}>
                {REPORT_CATEGORIES.map((entry) => (
                  <label key={entry.id} className="oh-tap-row" style={choice(category === entry.id)}>
                    <input type="radio" name={`${ids}-reason`} value={entry.id} checked={category === entry.id} onChange={() => setCategory(entry.id)} disabled={sending} />
                    <span>{entry.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <label style={{ display: "block" }}>
              <span style={label}>What happened (optional)</span>
              <textarea style={field} rows={3} maxLength={REPORT_NOTE_MAX} value={details} onChange={(event) => setDetails(event.target.value)} disabled={sending} />
              <span style={note}>{details.length} / {REPORT_NOTE_MAX}</span>
            </label>

            <label style={{ display: "block" }}>
              <span style={label}>The message you are reporting (optional)</span>
              <textarea style={field} rows={3} maxLength={REPORT_MESSAGE_MAX} value={message} onChange={(event) => setMessage(event.target.value)} disabled={sending} />
              <span style={{ ...note, display: "block" }}>Paste it here if you want a moderator to read it. It is sent only if you fill this in.</span>
            </label>

            {error ? <p role="alert" style={{ color: "#fca5a5", fontSize: "0.82rem", lineHeight: 1.5, margin: 0 }}>{error}</p> : null}
          </div>
        )}

        <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "flex-end", padding: "0.75rem 1.1rem 0.9rem" }}>
          {sent ? (
            <button type="button" className="oh-tap-row" style={primary} onClick={onClose}>Close</button>
          ) : (
            <>
              <button type="button" className="oh-tap-row" style={button} onClick={onClose} disabled={sending}>Cancel</button>
              <button type="submit" className="oh-tap-row" style={{ ...primary, ...(category ? null : { cursor: "not-allowed", opacity: 0.55 }) }} disabled={!category || sending}>
                {sending ? "Sending…" : "Send report"}
              </button>
            </>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}
