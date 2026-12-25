/*! Open Historia — the look the account, leaderboard and profile pages share © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Lobbies tab's cards, fields and buttons (multiplayer/ui/LobbiesTab.jsx),
// so the main menu's pages read as one interface: grey surfaces, one accent,
// selected = a darker grey. Flat: no gradients (noGradients.test.js).

export const ACCENT = "var(--oh-ui-accent, #2bc1f3)";
// Something that needs the player (a sync that stopped, a warning): amber,
// as the Achievements screen's notices are.
export const AMBER = "#f59e0b";

export const card = {
  background: "var(--oh-ui-surface, #12141a)",
  border: "1px solid rgba(255,255,255,0.09)",
  boxShadow: "0 14px 32px rgba(0,0,0,0.45)",
  borderRadius: "18px",
  boxSizing: "border-box",
  minWidth: 0,
  padding: "1.2rem 1.3rem",
};
export const heading = { color: "#fff", fontSize: "1.1rem", fontWeight: 800, letterSpacing: "-0.01em", margin: "0 0 0.35rem" };
export const subheading = { color: "#fff", fontSize: "0.92rem", fontWeight: 750, margin: "0 0 0.3rem" };
export const lead = { color: "rgba(255,255,255,0.62)", fontSize: "0.86rem", lineHeight: 1.55, margin: "0 0 1rem" };
export const label = { color: "rgba(255,255,255,0.72)", display: "block", fontSize: "0.72rem", fontWeight: 600, letterSpacing: "0.04em", marginBottom: "0.4rem", textTransform: "uppercase" };
export const input = {
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))",
  borderRadius: "9px",
  boxSizing: "border-box",
  color: "#f8fafc",
  fontSize: "0.9rem",
  minHeight: "2.75rem",
  outline: "none",
  padding: "0.7rem 0.85rem",
  width: "100%",
};
export const button = {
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
  gap: "0.4rem",
  justifyContent: "center",
  minHeight: "2.3rem",
  padding: "0 1.1rem",
};
export const primary = {
  ...button,
  background: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 18%, transparent)",
  borderColor: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 55%, transparent)",
  color: "#e6f8ff",
};
export const danger = { ...button, background: "rgba(239,68,68,0.12)", borderColor: "rgba(239,68,68,0.45)", color: "#fecaca" };
export const note = { color: "rgba(255,255,255,0.55)", fontSize: "0.78rem", lineHeight: 1.5, margin: "0.8rem 0 0" };
export const errorText = { color: "#fca5a5", fontSize: "0.82rem", lineHeight: 1.5, margin: "0.7rem 0 0" };
export const okText = { color: "#bbf7d0", fontSize: "0.82rem", lineHeight: 1.5, margin: "0.7rem 0 0" };
export const row = { alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.6rem" };
export const stack = { display: "flex", flexDirection: "column", gap: "0.9rem", minWidth: 0 };

// A tab or a choice: selected is a darker grey with a lighter edge.
export const pill = (active) => ({
  background: active ? "var(--oh-grey-selected, rgba(0,0,0,0.42))" : "rgba(255,255,255,0.045)",
  border: `1px solid ${active ? "var(--oh-grey-border-strong, rgba(255,255,255,0.28))" : "rgba(255,255,255,0.09)"}`,
  borderRadius: "999px",
  color: active ? "#f4f4f5" : "rgba(236,236,240,0.72)",
  cursor: "pointer",
  font: "inherit",
  fontSize: "0.8rem",
  fontWeight: active ? 750 : 600,
  minHeight: "2.1rem",
  padding: "0 0.85rem",
  whiteSpace: "nowrap",
});

// A notice in a card: amber for what needs the player.
export const notice = {
  background: "rgba(245,158,11,0.1)",
  border: "1px solid rgba(245,158,11,0.35)",
  borderRadius: "12px",
  color: "#fde68a",
  fontSize: "0.84rem",
  lineHeight: 1.5,
  padding: "0.75rem 0.9rem",
};

// A thin bar: how far along (a share 0..1), in the accent, or amber when full.
export const barTrack = { background: "rgba(255,255,255,0.08)", borderRadius: "999px", height: "0.45rem", overflow: "hidden", width: "100%" };
export const barFill = (share, color = ACCENT) => ({
  background: color,
  borderRadius: "999px",
  height: "100%",
  width: `${Math.round(Math.max(0, Math.min(1, Number(share) || 0)) * 100)}%`,
});
