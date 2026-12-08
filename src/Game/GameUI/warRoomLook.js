/*! Open Historia — the war room in the game's own style © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make the war room follow the style of the rest of the game, but make the
// tool bar keep its layout" (the owner, 2026-11-14).
//
// The war room was fitted out like the inside of something armoured: plates of
// rough steel, rivets, stencilled lettering, brass and red (warRoomTheme.js,
// which the update notice of that time and the after-action reports still
// wear). It is the game's own now: dark grey glass where the map is behind it,
// flat dark grey where nothing is, hairlines of light between its parts, what
// is chosen a darker grey with a lighter edge, and the accent for what can be
// pressed in a line of text. Nothing fades from one colour to another.
//
// The names below are the parts the war room's pieces are built from, as they
// were written against the old look: a plate, a tray let into it, a key on it.
// Only what each looks like has changed, so a piece changes its look by where
// it reads these from, and keeps its layout.

const ACCENT = "#2bc1f3";

export const STEEL = Object.freeze({
  // The colour of a plate.
  plate: "var(--oh-hud-bg-strong)",
  // The line between two parts, and the faint light along a part's edge.
  seam: "var(--oh-hud-border)",
  lip: "rgba(255,255,255,0.06)",
  // A part let into the plate: a tray, a slot.
  sunk: "rgba(0,0,0,0.22)",
  sunkLine: "var(--oh-grey-border)",
  // A raised part: a key, a tab.
  raised: "rgba(255,255,255,0.055)",
  raisedTop: "var(--oh-grey-border)",
  raisedSide: "var(--oh-grey-border)",
});
// What is written: in full, softer, and faint.
export const BONE = "var(--oh-hud-text)";
export const BONE_SOFT = "var(--oh-hud-muted)";
export const BONE_FAINT = "var(--oh-hud-faint)";
// A heading, and a figure that matters.
export const BRASS = "var(--oh-hud-muted)";
// What can be pressed in a line of text, and what is worth a second look.
export const AMBER = ACCENT;
// What is chosen: a darker grey, with a lighter edge.
export const RED = "rgba(0,0,0,0.42)";
export const RED_BRIGHT = "rgba(255,255,255,0.28)";
export const RED_DARK = "rgba(0,0,0,0.5)";
// A quiet band, and its edge.
export const OLIVE = "rgba(255,255,255,0.04)";
export const OLIVE_LINE = "var(--oh-grey-border)";
// A warning: what was refused, and why.
export const ALARM = "#ffb4a8";

// The game's own lettering.
export const STENCIL = "inherit";

// A surface with the map behind it: the game's glass.
export const plateStyle = () => ({
  backgroundColor: "var(--oh-hud-bg-strong)",
  backdropFilter: "var(--oh-hud-blur)",
  WebkitBackdropFilter: "var(--oh-hud-blur)",
});

// (There are no rivets on glass: where a piece puts one, nothing is drawn.)
export const rivetStyle = () => ({ display: "none" });

// A heading: small capitals, set wide, as every panel of the game heads its parts.
export const stencilStyle = {
  color: "var(--oh-hud-muted)",
  fontFamily: "inherit",
  fontSize: "0.68rem",
  fontWeight: 800,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
};

// A key: a quiet grey button, a darker grey with a lighter edge while it is the one chosen.
export const keyStyle = (on, disabled) => ({
  alignItems: "center",
  background: on ? RED : STEEL.raised,
  border: `1px solid ${on ? RED_BRIGHT : "var(--oh-grey-border)"}`,
  borderRadius: "8px",
  color: disabled ? BONE_FAINT : on ? "#f4f4f5" : BONE,
  cursor: disabled ? "default" : "pointer",
  display: "inline-flex",
  fontFamily: "inherit",
  fontSize: "0.78rem",
  fontWeight: 650,
  gap: "0.3rem",
  lineHeight: 1.1,
  opacity: disabled ? 0.55 : 1,
  padding: "0.42rem 0.62rem",
});

// A tray: where a card, a plan or a list lies.
export const trayStyle = (lit = false) => ({
  background: lit ? "rgba(0,0,0,0.34)" : STEEL.sunk,
  border: `1px solid ${lit ? RED_BRIGHT : "var(--oh-grey-border)"}`,
  borderRadius: "10px",
});

// What can be pressed in a line of text.
export const linkStyle = {
  background: "none",
  border: "none",
  color: ACCENT,
  cursor: "pointer",
  fontFamily: "inherit",
  fontSize: "0.74rem",
  fontWeight: 650,
  padding: "0.1rem 0",
};
