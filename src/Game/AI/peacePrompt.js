/*! Open Historia — what a time skip is told of war weariness, peace and alliances © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The game itself keeps how weary of war each country is, brings a defender's
// allies into its war, carries out peace on terms and collects reparations
// (warAndPeace.js). The skip is told what the game has done and will do, so
// that the story tells it and does not do it a second time or the other way.
//
// Whether a country wants peace is the skip's to decide, not the game's ("it
// should not be fully deterministic anymore", the owner, 2026-10-30): it is
// told how to offer a player peace (a letter of diplomaticOutreach carrying
// peaceOffer) and how to say two countries nobody plays made peace (a line of
// peaceTreaties), and every country at war's own figures to judge by
// (warStatsPrompt.js).
//
// It stands after the [Fronts] and [Seas] blocks in the skip's live records.
// In a world at peace with no alliance in it, it is nothing. Every name
// carries no id.
//
// Pure, and loads in plain Node.

import { describeBonds } from "../../runtime/alliances.js";
import { REPARATIONS_SHARE_CAP, REPARATIONS_YEARS_CAP, TERMS_FORM, describeReparation, describeTerms, normalizePeaceOffers, normalizePeaceTreaties, normalizeReparations } from "../../runtime/peaceTerms.js";
import { normalizeWarWeariness, wearinessWord } from "../../runtime/warWeariness.js";
import { normalizeCallsToArms } from "../../runtime/alliances.js";
import { WAR_STATS_MAX, buildWarStatsBlock } from "./warStatsPrompt.js";

export const PEACE_BLOCK_HEADING = "[War Weariness, Peace and Alliances]";
// (The rules took 250 more once terms were taught in the game's own form: the room for the rest is as it was.)
// (And 600 for the propaganda rule, 2026-12-15.)
export const PEACE_BLOCK_MAX = 3450 + WAR_STATS_MAX;
export const WEARY_TOLD_FROM = 20;
// How many turns back an offer turned down is still told.
export const DECLINED_TOLD_ROUNDS = 3;
// The skip's answer field for the peaces two countries nobody plays made (gameplaySchemas.js).
export const PEACE_TREATIES_FIELD = "peaceTreaties";
// The skip's answer field for the propaganda a government ran at home (gameplaySchemas.js), read by warWeariness.js readPropagandaLines.
export const PROPAGANDA_FIELD = "propaganda";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

const ALLIANCE_RULE = "Alliances bind, and the game acts on them. On an attack the game adds the defender's active allies, mutual defence partners, guarantors and full security alliance or defence pact members at period end. Write no join for them. An ally that will not come breaks the treaty: tell that in an event and end or suspend the agreement in the same answer, and the game takes it off the breaker's reputation. A country a person plays is asked by the game and answers for itself.";
const WEARY_RULE = "The game keeps how weary of its war each country is, from 0 (fresh) to 100 (spent): time, mobilisation, land lost and blockades raise it and delay recovery. Show the human cost with shortages, strikes, desertion and pressure for peace. Afterwards it fades gradually, a country at peace that is still weary is recovering from the war it fought.";
// "make sure propoganda can lower war wearyness, and let the ai know that" (the owner, 2026-12-15).
const PROPAGANDA_RULE = `Propaganda lowers weariness. A government that works on its people at home in this period (a press campaign, rallies, films, posters, censoring the losses; a player's order to do so, or a government nobody plays that would) gets a line in ${PROPAGANDA_FIELD}: country | points | what was done, and an event that tells it. Points are how much weariness it takes off, on the same 0 to 100 scale, yours alone to judge by how much was done, for how long, and how well it lands with a people in that state; the game takes them off after the rest of the period's weariness. A player's country gets a line only for its player's order.`;
const PEACE_RULE = [
  `Terms can change borders or sovereignty and set reparations up to ${Math.round(REPARATIONS_SHARE_CAP * 100)}% per year for ${REPARATIONS_YEARS_CAP} years. The game carries out a peace on terms, but never decides one: whether a country wants peace, when, and on what terms is yours to judge, from its figures under [War Situation] and its own interests and character. A weary or losing country may still fight on, and a strong one may still want peace.`,
  "A country nobody plays that offers a player peace does it in a letter: an entry of diplomaticOutreach from that country to the player, its leader's own words in openingMessage, with peaceOffer holding the terms (territory; reparationsPayer empty when nobody pays, else the payer with reparationsPercent and reparationsYears; moreTerms for any other term, written as in a peaceTreaties line). The player accepts or declines it in that chat. Write no event that the peace was made: it is made when the player accepts.",
  `Two countries nobody plays that make peace in this period: a line in ${PEACE_TREATIES_FIELD} for each, offering country | accepting country | terms, the terms ${TERMS_FORM}, and an event that tells it. The game ends the war on those terms, so write no warUpdates end for it.`,
  `A war a player fights ends only by a peace that player makes or accepts. Never impose peace, surrender, withdrawal or a ceasefire. A player's order to end their war is their offer of peace only for a personal, explicit settlement order. Link warUpdates end to the numbered event of the offer with impacts.actionIds. Never infer it from a truce, military order, advisor action, chat or withdrawal. The war continues until the recipient accepts. To accept an outstanding player offer, write ${PEACE_TREATIES_FIELD} with player country | recipient | terms offered and an event. Otherwise send your offer by letter. For non-player wars ending by other means give terms in the event.`,
].join(" ");

// The block; "" when the world gives it nothing to say.
//   world     the world as the skip begins
//   game      the game (its round says which peaces are new)
//   players   the countries people play
export const buildPeaceBlock = ({ world = {}, game = {}, players = [], max = PEACE_BLOCK_MAX } = {}) => {
  const round = Math.max(0, Math.round(Number(game?.round) || 0));
  const wars = list(world?.wars).filter((war) => fold(war?.status || "active") === "active");
  const fighting = [...new Set(wars.flatMap((war) => [...list(war.sideA), ...list(war.sideB)]).map(clean).filter(Boolean))];
  const human = list(players).map(clean).filter(Boolean);
  const bonds = describeBonds(world, [...fighting, ...human], { most: 8 });
  // (A peace made since the last period was told: at the end of the last turn, or by a player's answer since.)
  const treaties = normalizePeaceTreaties(world?.peaceTreaties).filter((treaty) => treaty.round >= round);
  const outstanding = normalizePeaceOffers(world?.peaceOffers).filter((offer) => offer.status === "open");
  const offers = outstanding.filter(offer => !offer.terms.ceasefireDays);
  const pauses = outstanding.filter(offer => offer.terms.ceasefireDays);
  const ceasefires = list(world.wars).filter(war => war.status === "ceasefire" && war.ceasefireUntil);
  const calls = normalizeCallsToArms(world?.callsToArms).filter((call) => call.status === "open");
  // (Turned down lately: a country that offered may want to know before it offers again.)
  const declined = normalizePeaceOffers(world?.peaceOffers).filter((offer) => offer.status === "declined" && round - (offer.answeredRound ?? offer.round) <= DECLINED_TOLD_ROUNDS);
  const owed = normalizeReparations(world?.reparations);
  const weary = normalizeWarWeariness(world?.warWeariness).filter((entry) => entry.value >= WEARY_TOLD_FROM).sort((a, b) => b.value - a.value || a.country.localeCompare(b.country));
  if (!wars.length && !bonds.length && !treaties.length && !owed.length && !weary.length && !ceasefires.length && !outstanding.length) return "";
  // Every country at war, the players' enemies and the players first: their
  // figures, for the skip to judge their diplomacy by.
  const enemiesOfPlayers = wars.flatMap((war) => {
    const sides = [list(war.sideA), list(war.sideB)].map((members) => members.map(clean).filter(Boolean));
    return sides.flatMap((members, index) => (members.some((member) => human.some((name) => fold(name) === fold(member))) ? sides[1 - index] : []));
  });
  const situationCountries = [...human, ...enemiesOfPlayers, ...fighting];

  const lines = [PEACE_BLOCK_HEADING];
  if (bonds.length > 0 || wars.length > 0) lines.push(ALLIANCE_RULE);
  if (wars.length > 0 || weary.length > 0) lines.push(WEARY_RULE, PROPAGANDA_RULE);
  if (wars.length > 0 || treaties.length > 0 || offers.length > 0) lines.push(PEACE_RULE);
  // Peace terms, calls to arms and alliance obligations are authoritative
  // turn instructions. Keep their existing priority; size the optional war
  // figures to the room they actually leave, instead of constructing a full
  // WAR_STATS_MAX block and silently dropping it when it won't fit.
  let warReserve = 0;
  const room = () => max - lines.join("\n").length - warReserve;
  const section = (title, rows) => {
    if (rows.length === 0 || room() < title.length + 40) return;
    lines.push(title);
    for (const row of rows) {
      const line = `- ${row}`;
      if (line.length + 1 > room()) break;
      lines.push(line);
    }
  };
  section("Temporary ceasefires. No combat or territorial changes before the date given. Combat can resume automatically on that date. Do not write an end or resume record.",
    ceasefires.map(war => list(war.sideA).join(", ") + " / " + list(war.sideB).join(", ") + " until " + war.ceasefireUntil));
  section("Unsigned ceasefires stay in the chat. Never accept these as final peace.",
    pauses.map(offer => offer.from + " to " + offer.to + " for " + offer.terms.ceasefireDays + " days."));
  section("Peace made by the game or a player since the last period (the war is already ended in the ledger: tell each early in this answer as an event, write no warUpdates for it, and tell no fighting in that war after it; the land its terms hand over has passed already, and the conditions after its and: are yours to carry out in this answer):", treaties.filter((treaty) => !treaty.left).map((treaty) => `${treaty.title || treaty.warId}: ${treaty.from} and ${treaty.to} made peace on ${treaty.date}; ${describeTerms(treaty.terms)}.`));
  // (A separate peace: those who made it left a war that goes on for the rest, warAndPeace.js leavingByPeace.)
  section("Separate peace made since the last period (whoever left the war is already out of it in the ledger, and the war goes on for the rest: tell each early in this answer as an event, write no warUpdates for it, and tell no fighting between a country that left and the side it fought; the land its terms hand over has passed already, and the conditions after its and: are yours to carry out in this answer):", treaties.filter((treaty) => treaty.left).map((treaty) => `${treaty.title || treaty.warId}: ${treaty.from} and ${treaty.to} made peace on ${treaty.date}, and ${treaty.left.join(" and ")} left the war; ${describeTerms(treaty.terms)}.`));
  // (A player's own offer is answered by the government it was put to, in this answer; one to a player, by the player,
  // whoever made it.)
  const played = (name) => human.some((other) => fold(other) === fold(name));
  const byPlayer = (offer) => played(offer.from) && !played(offer.to);
  section(`Offers of peace a player has made (the answer is the government's they were put to, in this period: to accept, a line in ${PEACE_TREATIES_FIELD}, the player's country | the accepting country | the terms offered, and an event that tells it; to refuse, an event that tells it and no line):`, offers.filter(byPlayer).map((offer) => `${offer.from} has offered ${offer.to} peace: ${describeTerms(offer.terms)}.`));
  section("Offers of peace that wait for an answer (the answer is theirs: write none, and the war goes on meanwhile):", offers.filter((offer) => !byPlayer(offer)).map((offer) => `${offer.from} has offered ${offer.to} peace: ${describeTerms(offer.terms)}.`));
  section("Offers of peace turned down lately:", declined.map((offer) => `${offer.to} turned down ${offer.from}'s offer of peace (${describeTerms(offer.terms)}).`));
  section("Calls to arms that wait for a player's answer (theirs to give):", calls.map((call) => `${call.ally} is called on to defend ${call.defender} against ${call.attackers.join(" and ") || "its attacker"}${call.via.title ? `, under ${call.via.title}` : ""}.`));
  section("Reparation obligations (the game settles them; describe consequences without booking the same payments again as cash, debt or fiscal Actions):", owed.map((entry) => `${describeReparation(entry)}.`));
  section("Bound to defend:", bonds.map((line) => `${line}.`));
  const situationRoom = Math.min(WAR_STATS_MAX, Math.max(0, room() - 1));
  const situation = situationRoom > 0 ? buildWarStatsBlock({ world, countries: situationCountries, max: situationRoom, date: game.gameDate }) : "";
  // Reserve for the war block before lower-priority weariness summaries.
  warReserve = situation && situation.length <= situationRoom ? situation.length + 1 : 0;
  // (Countries at war have theirs in the situation below; the rest are told here.)
  const toldBelow = new Set(fighting.filter((country) => warReserve > 0 && situation.includes(`\n${country}:\n`)).map(fold));
  // (At war or at peace by the ledger: a country whose wars are over is told as recovering, so a figure left from a
  // war ended long ago is never read as one still being fought; issue #1000, weary 47 twenty months after its surrender.)
  const atWar = new Set(fighting.map(fold));
  const wearyLine = (entry) => `${entry.country} ${Math.round(entry.value)}, ${wearinessWord(entry.value)}`;
  section("War weariness, at war:", weary.filter((entry) => atWar.has(fold(entry.country)) && !toldBelow.has(fold(entry.country))).slice(0, 12).map(wearyLine));
  section("War weariness, at peace and recovering from the war they fought:", weary.filter((entry) => !atWar.has(fold(entry.country))).slice(0, 12).map(wearyLine));
  if (warReserve > 0) lines.push(situation);
  return lines.join("\n");
};
