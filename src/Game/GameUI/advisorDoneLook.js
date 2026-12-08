/*! Open Historia — how what the advisor did for the player is shown. AGPL-3.0-or-later. */
// The advisor's own colour: what it did for the player rather than proposed to
// them (AI/advisorCarryOut.js, AI/advisorAutopilot.js), wherever that shows:
// its cards in the advisor's window, its orders on the Actions board, its
// letters in a diplomacy thread. The accent, as a tint and an edge, with text
// light enough for every interface theme (each is dark: runtime/uiTheme.js
// holds every palette to light text). Kept apart from advisor.jsx, which loads
// only when the advisor is first opened.

export const ADVISOR_DONE_TINT = "rgba(43,193,243,0.12)";
export const ADVISOR_DONE_EDGE = "rgba(43,193,243,0.55)";
export const ADVISOR_DONE_TEXT = "#7dd8f7";
