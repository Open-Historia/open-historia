/*! Open Historia — the date and counts above a message. AGPL-3.0-or-later. */
import { createDateLocalizer } from "../../runtime/localDates.js";

const dates = new Map();

// Translate the small stamp at read time. Both the Advisor and a diplomatic
// thread keep this exact shape across reloads. Never rewrite a saved message,
// the original briefing or a player's own words.
export function conversationStamp(label, language, t) {
  if (!label || language === "en") return label;
  return String(label).split(" · ").map(item => {
    if (item.startsWith("Since ")) {
      const printed = item.slice(6);
      if (!dates.has(language)) dates.set(language, createDateLocalizer(language));
      const readableDate = dates.get(language)(printed);
      return readableDate ? t("Since {{readableDate}}", { readableDate }) : item;
    }
    const match = /^(\d+) (.+)$/.exec(item);
    if (!match) return item;
    const [, count, noun] = match;
    switch (noun) {
      case "event":
      case "events": return t("Events: {{value}}", { value: count });
      case "vote":
      case "votes": return t("{{total}} votes cast", { total: count });
      case "border change":
      case "border changes": return t("border changes") + " " + count;
      case "change by the Game Master":
      case "changes by the Game Master": return t("Game Master changes") + " " + count;
      default: return item;
    }
  }).join(" · ");
}
