/*! Open Historia — the words of the news the land war writes itself © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the forces engine tells of the war that no event of the story told (Game/AI/forcesTurn.js forcesOnEvents,
// foretoldNotDone): towns and regions taken, troops crossing into a country at peace, a place the story told falling
// that held. Those events go into the permanent timeline beside the model's own, which are written in the player's
// language, so these are too: each a whole sentence or title of FORCES_NEWS_TEXTS (the string extractor reads the
// table, so the shipped language packs carry it), looked up in the player's pack as it is written (uiString), its
// {{slots}} filled with names. A date is written as the game writes an in-game date (gameDates.js
// formatGameDateReadable), in the player's language (the translator's date localizer), never as the stored ISO day.
import { formatGameDateReadable } from "./gameDates.js";
import { translateNow, uiString } from "./translator.js";

export const FORCES_NEWS_TEXTS = Object.freeze({
  // Ground taken: the title names the towns (or regions) first; the description says from whom and when.
  takesTitle: "{{taker}} takes {{places}}",
  regionOf: "the region of {{name}}",
  regionsOf: "the regions of {{names}}",
  tookFromOn: "{{taker}}'s troops took {{what}} from {{loser}} on {{date}}.",
  tookFromBetween: "{{taker}}'s troops took {{what}} from {{loser}} between {{first}} and {{last}}.",
  tookFrom: "{{taker}}'s troops took {{what}} from {{loser}}.",
  tookOn: "{{taker}}'s troops took {{what}} on {{date}}.",
  tookBetween: "{{taker}}'s troops took {{what}} between {{first}} and {{last}}.",
  took: "{{taker}}'s troops took {{what}}.",
  // A list of names: two, or the first few and how many more.
  listTwo: "{{first}} and {{last}}",
  listMore: "{{names}} and {{count}} more",
  // Troops sent into a country at peace.
  incursionTitle: "{{by}}'s troops cross into {{on}}",
  incursionWentOn: "{{by}}'s troops went into {{on}}, a country at peace with {{by}}, on {{date}}.",
  incursionWent: "{{by}}'s troops went into {{on}}, a country at peace with {{by}}.",
  incursionPushed: "They pushed into {{regions}}.",
  incursionTookWhole: "They took {{regions}} whole.",
  incursionNoWar: "No war has been declared.",
  // A place the story told falling that held.
  townHeldTitle: "{{town}} stays in {{holder}}'s hands",
  townNotTakenTitle: "{{town}} is not taken",
  townHeld: "{{taker}}'s troops did not take {{town}} in this period: {{holder}} holds it as the period ends.",
  townNotTaken: "{{taker}}'s troops did not take {{town}} in this period.",
  regionHeldTitle: "{{region}} stays {{holder}}'s",
  regionNotTakenTitle: "{{region}} is not taken",
  regionHeld: "{{taker}}'s troops did not take all of the region of {{region}} in this period: it is {{holder}}'s as the period ends.",
  regionNotTaken: "{{taker}}'s troops did not take all of the region of {{region}} in this period.",
});

// One of the table's sentences, in the player's language, its slots filled.
export const newsWords = (key, slots = {}) => uiString(FORCES_NEWS_TEXTS[key], slots);

// A game date ("2016-01-13") as the game shows one, in the player's language ("13 January 2016"); "" for none.
export const newsDate = (value) => {
  const readable = formatGameDateReadable(value);
  if (!readable) return String(value ?? "").trim();
  return translateNow(readable) || readable;
};

// Names as a list: "A", "A and B", "A, B and C", or the first `most` and how many more.
export const newsList = (names, most = Infinity) => {
  const all = (Array.isArray(names) ? names : []).filter(Boolean);
  if (all.length <= 1) return all[0] ?? "";
  if (all.length > most) return newsWords("listMore", { names: all.slice(0, most).join(", "), count: all.length - most });
  return newsWords("listTwo", { first: all.slice(0, -1).join(", "), last: all.at(-1) });
};
