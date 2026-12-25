/*! Open Historia — the flag creator's look © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Flat grey chrome on the game's tokens (--oh-ui-* when an appearance preset is
// chosen, the --oh-grey-* defaults otherwise), the one accent, selected reads
// darker. Only the flag itself has colour.

export const C = {
    bg: "var(--oh-ui-bg, var(--oh-grey-bg, #131315))",
    surface: "var(--oh-ui-surface, var(--oh-grey-surface, #1b1b1e))",
    raised: "var(--oh-ui-raised, var(--oh-grey-raised, #232327))",
    header: "var(--oh-ui-header, #0f0f11)",
    line: "var(--oh-ui-line, var(--oh-grey-border, rgba(255,255,255,0.1)))",
    lineStrong: "var(--oh-grey-border-strong, rgba(255,255,255,0.22))",
    text: "var(--oh-ui-text, var(--oh-grey-text, #e7e7ea))",
    muted: "var(--oh-ui-muted, var(--oh-grey-muted, rgba(231,231,234,0.6)))",
    faint: "var(--oh-grey-faint, rgba(231,231,234,0.38))",
    selected: "var(--oh-grey-selected, #0e0e10)",
    accent: "var(--oh-ui-accent, #2bc1f3)",
    stage: "#0b0b0d",
    danger: "#ef4444",
};

export const button = {
    alignItems: "center",
    background: C.raised,
    border: `1px solid ${C.line}`,
    borderRadius: 8,
    color: C.text,
    cursor: "pointer",
    display: "inline-flex",
    fontFamily: "inherit",
    fontSize: "0.78rem",
    fontWeight: 650,
    gap: "0.35rem",
    justifyContent: "center",
    padding: "0.45rem 0.65rem",
    whiteSpace: "nowrap",
};

export const chosen = { background: C.selected, borderColor: C.lineStrong, color: "#f4f4f5" };

export const accentButton = { ...button, background: C.accent, borderColor: C.accent, color: "#06141b", fontWeight: 800 };

export const iconButton = { ...button, padding: "0.4rem", minWidth: "2rem", fontSize: "0.95rem" };

export const field = {
    background: C.bg,
    border: `1px solid ${C.line}`,
    borderRadius: 7,
    color: C.text,
    fontFamily: "inherit",
    fontSize: "0.78rem",
    minWidth: 0,
    padding: "0.4rem 0.5rem",
};

export const sectionTitle = {
    color: C.muted,
    fontSize: "0.66rem",
    fontWeight: 800,
    letterSpacing: "0.08em",
    margin: "0 0 0.4rem",
    textTransform: "uppercase",
};

export const section = { borderBottom: `1px solid ${C.line}`, padding: "0.7rem 0.8rem" };
