/*! Open Historia — what a time skip is asked of ground taken in peace © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "annexing a region or taking territory shouldnt by default start war, that
// should be something the ai is asked if they declare war because of it" (the
// owner, 2026-11-26).
//
// The ground the last turn saw taken from a country at peace with its taker
// (runtime/incursions.js: troops conquering or attacking on it, or a region handed
// over by the turn's own events) began no war. The skip after it is asked, in
// the request it makes anyway, whether each country the ground was taken from
// goes to war over it. A war it goes to is written as every war is, a start
// record of the answer's war ledger (nativeWarLedger.js), and the game calls in
// the allies bound to defend it as for any war begun (warAndPeace.js). A
// country a person plays answers for itself: the skip is told what was taken
// of it and writes no war for it.
//
// It stands after [War Weariness, Peace and Alliances] in the skip's live
// records, and is nothing when the last turn took nothing in peace. Every name
// is a name, never an id.
//
// Pure, and loads in plain Node.

import { incursionsToTell } from "../../runtime/incursions.js";

export const INCURSIONS_BLOCK_HEADING = "[Ground Taken in Peace]";
// The most incursions one skip is told of.
export const INCURSIONS_TOLD_MOST = 12;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

const RULE = "Last period, ground was taken from countries at peace with whoever took it. That began no war: a war exists only in the war ledger. For each country below that nobody plays, decide as its government whether it goes to war over it, by its interests, its strength, its allies and its character; most countries answer with protests, demands, sanctions or a mobilisation, and some with war. Tell its answer as an event. Only where it goes to war, write that war's start record in warUpdates as for any war, the country that took the ground on the side that began it and the country it was taken from on the other, tied to the event that tells it: the game then calls in those bound to defend it. Where it does not, the ground stays with whoever holds it.";
const PLAYED_RULE = "Ground taken from a country a player leads: that player answers for it. Tell what was taken, and write no war, no protest and no demand in its name.";

// One incursion, in a line: who took what of whose, how and from when.
const lineOf = (entry) => {
  const where = entry.regions.length > 0 ? listed(entry.regions) : "";
  const taken = entry.taken.length > 0 ? listed(entry.taken) : "";
  if (entry.how === "annexed") return `- ${entry.by} annexed ${entry.on}'s ${taken || where || "ground"}${entry.date ? ` (${entry.date})` : ""}.`;
  const went = `- ${entry.date ? `From ${entry.date}, ` : ""}${entry.by}'s troops went against ${entry.on}${where ? ` in ${where}` : ""}`;
  return `${went}${taken ? ` and took ${taken} whole` : " and took ground there"}.`;
};

// The block; "" when the last turn took nothing in peace.
//   world     the world as the skip begins
//   game      the game (its round is the turn last applied)
//   players   the countries people play
export const buildIncursionsBlock = ({ world = {}, game = {}, players = [] } = {}) => {
  const told = incursionsToTell(world, { round: game?.round }).slice(-INCURSIONS_TOLD_MOST);
  if (told.length === 0) return "";
  const played = new Set(list(players).map(fold).filter(Boolean));
  const asked = told.filter((entry) => !played.has(fold(entry.on)));
  const theirs = told.filter((entry) => played.has(fold(entry.on)));
  const lines = [INCURSIONS_BLOCK_HEADING];
  if (asked.length > 0) lines.push(RULE, ...asked.map(lineOf));
  if (theirs.length > 0) lines.push(PLAYED_RULE, ...theirs.map(lineOf));
  return lines.join("\n");
};
