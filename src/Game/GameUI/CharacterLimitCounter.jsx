import React from "react";

// Shared Rostra composer counter. Callers supply the count used by their own
// input contract and may retain their own theme colours; `part`, the game part
// a mod may treat as a sprite (runtime/ui/uiParts.js), if it is one.
export default function CharacterLimitCounter({ length, limit, warningColor, mutedColor, style, warnAtLimit = false, part = undefined }) {
  return <span data-oh-part={part} data-no-translate style={{ color: (warnAtLimit ? length >= limit : length > limit) ? warningColor : mutedColor, fontSize: "0.7rem", ...style }}>{length}/{limit}</span>;
}
