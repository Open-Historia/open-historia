import React from "react";

// Shared Rostra composer counter. Callers supply the count used by their own
// input contract and may retain their own theme colours.
export default function CharacterLimitCounter({ length, limit, warningColor, mutedColor, style, warnAtLimit = false }) {
  return <span data-no-translate style={{ color: (warnAtLimit ? length >= limit : length > limit) ? warningColor : mutedColor, fontSize: "0.7rem", ...style }}>{length}/{limit}</span>;
}
