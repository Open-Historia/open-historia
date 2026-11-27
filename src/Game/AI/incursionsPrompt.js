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
// "despite invading mexico nobody reacts on rostra, via diplomacy, via events
// or anything" (the owner, 2026-11-27). The same record is news between the
// skips too, in the requests that run there anyway: the countries it touches
// (the one the ground was taken from and those bound to defend it) have a reason
// to write to the player (incursionsOutreachBlock, read by idle diplomacy), and
// Rostra's posts and comments are written knowing of it (incursionsNewsBlock).
//
// Pure, and loads in plain Node.

import { defendersOf } from "../../runtime/alliances.js";
import { incursionsToTell } from "../../runtime/incursions.js";

export const INCURSIONS_BLOCK_HEADING = "[Ground Taken in Peace]";
// The most incursions one skip is told of.
export const INCURSIONS_TOLD_MOST = 12;
// The most allies of one country named as having a reason to write.
const ALLIES_NAMED_MOST = 6;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

const RULE = "Last period, ground was taken from countries at peace with whoever took it. That began no war: a war exists only in the war ledger. For each country below that nobody plays, decide as its government whether it goes to war over it, by its interests, its strength, its allies and its character; most countries answer with protests, demands, sanctions or a mobilisation, and some with war. Tell its answer as an event. Only where it goes to war, write that war's start record in warUpdates as for any war, the country that took the ground on the side that began it and the country it was taken from on the other, tied to the event that tells it: the game then calls in those bound to defend it. Where it does not, the ground stays with whoever holds it.";
// Who else answers, and how a player's part is kept the player's.
const STAKES_RULE = "Those with a stake answer too, each in an event of its own: the allies and neighbours of the country the ground was taken from, the taker's own allies and rivals, and the international bodies. A government that would say so to the taker directly writes to it (impacts.createdChats, the writer speaking first). Where last period's events already told a country's first answer, carry it on from there rather than telling it again. A country a player leads that took the ground answers for itself: write nothing in its name.";
const PLAYED_RULE = "Ground taken from a country a player leads: that player answers for it. Tell what was taken, and write no war, no protest and no demand in its name.";

// One incursion, in a line: who took what of whose, how and from when. A player's troops move only by that player's
// orders, so what they did is said to be that player's own doing.
const lineOf = (entry, played = new Set()) => {
  const where = entry.regions.length > 0 ? listed(entry.regions) : "";
  const taken = entry.taken.length > 0 ? listed(entry.taken) : "";
  if (entry.how === "annexed") return `- ${entry.by} annexed ${entry.on}'s ${taken || where || "ground"}${entry.date ? ` (${entry.date})` : ""}.`;
  const went = `- ${entry.date ? `From ${entry.date}, ` : ""}${entry.by}'s troops${played.has(fold(entry.by)) ? ", by its own orders," : ""} went against ${entry.on}${where ? ` in ${where}` : ""}`;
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
  if (asked.length > 0) lines.push(RULE, STAKES_RULE, ...asked.map((entry) => lineOf(entry, played)));
  if (theirs.length > 0) lines.push(PLAYED_RULE, ...theirs.map((entry) => lineOf(entry, played)));
  return lines.join("\n");
};

// The countries an incursion gives a reason to speak, besides its taker: the country it was against, then those bound
// to defend that country (runtime/alliances.js defendersOf), each once, by name.
export const incursionStakeholders = (world, entry) => {
  const on = clean(entry?.on);
  if (!on) return [];
  const names = new Map([[fold(on), on]]);
  for (const row of defendersOf(world, on).slice(0, ALLIES_NAMED_MOST)) {
    if (fold(row.ally) !== fold(entry?.by) && !names.has(fold(row.ally))) names.set(fold(row.ally), clean(row.ally));
  }
  return [...names.values()];
};

// The last turn's incursions that touch a player: taken by it, or from it.
export const playerIncursions = ({ world = {}, game = {}, players = [] } = {}) => {
  const played = new Set(list(players).map(fold).filter(Boolean));
  return incursionsToTell(world, { round: game?.round })
    .filter((entry) => played.has(fold(entry.by)) || played.has(fold(entry.on)))
    .slice(-INCURSIONS_TOLD_MOST);
};

// For a note a country writes to a player between the skips (idle diplomacy): the ground the last turn saw taken in
// peace by or from that player, and who has a live reason to write about it. "" when there is none.
//   player    the player the notes are written to
export const incursionsOutreachBlock = ({ world = {}, game = {}, player = "" } = {}) => {
  const name = clean(player);
  if (!name) return "";
  const entries = playerIncursions({ world, game, players: [name] });
  if (entries.length === 0) return "";
  const played = new Set([fold(name)]);
  const reasons = [];
  for (const entry of entries) {
    if (fold(entry.by) === fold(name)) {
      const [victim, ...allies] = incursionStakeholders(world, entry);
      reasons.push(`- ${victim}, whose ground it was${allies.length > 0 ? `, and ${listed(allies)}, bound to defend ${victim}` : ""}.`);
    } else {
      reasons.push(`- ${entry.by}, whose troops they were.`);
    }
  }
  return [
    INCURSIONS_BLOCK_HEADING,
    "Last period, with no war between them:",
    ...entries.map((entry) => lineOf(entry, played)),
    `No war has come of it yet. These have a live reason to write to ${name} about it now, each as its own government would (a protest, a demand, a warning, an ultimatum, an appeal, an explanation); a note about anything else from them would ring false while it stands unanswered:`,
    ...[...new Set(reasons)],
  ].join("\n");
};

// What Rostra's people know of between the skips (the feed's first posts, a post's comments): the ground the last
// turn saw taken in peace, which is news everywhere. "" when there is none.
export const incursionsNewsBlock = ({ world = {}, game = {}, players = [] } = {}) => {
  const told = incursionsToTell(world, { round: game?.round }).slice(-INCURSIONS_TOLD_MOST);
  if (told.length === 0) return "";
  const played = new Set(list(players).map(fold).filter(Boolean));
  return [
    INCURSIONS_BLOCK_HEADING,
    "News of the last period, which began no war and is talked about everywhere:",
    ...told.map((entry) => lineOf(entry, played)),
  ].join("\n");
};
