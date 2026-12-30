/*! Open Historia — what a country at war knows of its own war, for diplomacy © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "when a country is at war, they should know their war stats and act
// accordingly in diplomacy (maybe they ask for help if they have low supplys,
// maybe they offer you a peace treaty if they are weary and dont want to
// continue fighting, its up to the ai but the ai has the stats to inform them)"
// (the owner, 2026-10-30).
//
// Every prompt in which a country at war speaks or decides its diplomacy is
// given this block for that country: the time skip (peacePrompt.js), the
// pulse between rounds (gameplay.js maybeSendIdleDiplomacy), a leader's reply
// in a one-on-one chat (main.jsx buildDiplomaticSystemPrompt) and a group
// chat's turn (gameplay.js runChatActionBatch). For each of its wars:
//
//   who is with it and against it, and who is bound to defend it
//   the ground: how many of the enemy's regions it holds, and of its own the enemy holds
//   how weary it is, and the enemy's first country
//   each battlefield: the formations of each side there, how strong, their
//                     reserves, those still mustering, and which way the line went
//   its supplies (war resources), a blockade laid on it, reparations it pays or is paid
//   calls to arms it made or is asked to answer, offers of peace on the table
//   what the game reckons peace on the old borders, or as the ground lies, is
//                     worth to it against fighting on (peaceTerms.js wouldAccept)
//
// The figures inform; they decide nothing. What the country does with them is
// the model's, as the block itself says. Every name is a name, never an id.
//
// Pure, and loads in plain Node.

import { describeBonds, normalizeCallsToArms } from "../../runtime/alliances.js";
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { regionBaseOwner } from "../../runtime/ownerNames.js";
import { filterToRenderedRegions, isStockRegionId } from "../../runtime/renderedRegions.js";
import { statsSeedOwner } from "../../runtime/nativeStatsTerritoryIdentity.js";
import { isOpenBattlefield, normalizeBattlefields } from "../../runtime/fronts/record.js";
import { normalizeBlockades } from "../../runtime/naval/blockade.js";
import { TERMS_FORM, TERRITORY_AS_HELD, TERRITORY_RESTORED, describeReparation, describeTerms, normalizePeaceOffers, normalizeReparations, openOfferBetween, previousSettlement, samePeaceTerms, standingOf, warBetween, wouldAccept } from "../../runtime/peaceTerms.js";
import { RESOURCES_SHORT_FROM, resourceShortage, resourcesOf } from "../../runtime/warResources.js";
import { wearinessOf, wearinessWord } from "../../runtime/warWeariness.js";
import { groundReader, regionHoldingsFromWorld } from "./warAndPeace.js";

export const WAR_STATS_HEADING = "[War Situation]";
// The same, for a leader told of its own country's wars only.
export const OWN_WARS_HEADING = "[Your Country's Wars]";
export const WAR_STATS_MAX = 3200;
// The most wars told of one country, and battlefields of one war.
export const WARS_TOLD_MOST = 3;
export const FIELDS_TOLD_MOST = 3;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const shown = (amount) => Math.round(amount * 10) / 10;
const settleable = (war) => ["active", "ceasefire"].includes(fold(war?.status || "active"));
const sidesOf = (war) => [list(war?.sideA).map(clean).filter(Boolean), list(war?.sideB).map(clean).filter(Boolean)];
const joined = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// What the block tells a model to do with it.
export const WAR_STATS_RULE = "Each government knows its own war situation. Reflect the risk of further losses in its tone and demands. Short supplies, thin reserves or a blockade are reasons to ask for help. Heavy losses or exhaustion are reasons to seek a ceasefire or propose realistic terms even if it rejects a demand. A winning side can ask for more. Nothing here obliges it to anything: what it does is its own decision.";

// The wars a country is in and still fighting.
export const warsOf = (world, country) => list(world?.wars).filter((war) => settleable(war) && sidesOf(war).some((members) => members.some((member) => fold(member) === fold(country))));

// Whether a country is in a war still being fought.
export const isAtWar = (world, country) => warsOf(world, country).length > 0;

// One battlefield as a country at war on it sees it: its side and the enemy's.
const fieldLine = (field, country) => {
  const side = field.sides.findIndex((members) => list(members).some((member) => fold(member) === fold(country)));
  if (side < 0) return "";
  const strength = list(field.brief?.strength);
  const say = (entry) => (entry
    ? `${Number(entry.n) || 0} formations at ${Number(entry.pct) || 0}%, reserves ${clean(entry.reserves) || "unknown"}${Number(entry.mustering) > 0 ? `, ${entry.mustering} more mustering` : ""}${Number(entry.tired) > 0 ? `, ${entry.tired} exhausted` : ""}`
    : "");
  const ours = strength[side];
  const theirs = strength[1 - side];
  const parts = [];
  if (ours || theirs) parts.push(`its side ${say(ours) || "unknown"}; the enemy ${say(theirs) || "unknown"}`);
  const power = (entry) => (Number(entry?.n) || 0) * (Number(entry?.pct) || 0);
  if (ours && theirs && power(theirs) > 0 && power(ours) > 0) {
    const ratio = power(ours) / power(theirs);
    if (ratio >= 1.5) parts.push("it is much the stronger there");
    else if (ratio <= 1 / 1.5) parts.push("the enemy is much the stronger there");
  }
  // Which way the line went in the last fighting: sector depths are side A's gain.
  const moved = list(field.brief?.sectors).reduce((sum, sector) => sum + (Number(sector?.moved) || 0), 0) * (side === 0 ? 1 : -1);
  if (moved >= 1) parts.push("the line has been moving its way");
  else if (moved <= -1) parts.push("the line has been moving against it");
  const took = list(field.brief?.cities?.[side]).slice(0, 3);
  const gave = list(field.brief?.cities?.[1 - side]).slice(0, 3);
  if (took.length) parts.push(`it took ${took.map((name) => `city: ${clean(name)}`).join(", ")}`);
  if (gave.length) parts.push(`it lost ${gave.map((name) => `city: ${clean(name)}`).join(", ")}`);
  return parts.length ? `${field.name}: ${parts.join("; ")}` : "";
};

// A stock map may record only the regions that changed hands. One captured
// region in a sparse override table is not evidence that the whole country fell.
// Use the active map's base owners when available, without changing the save.
export const peaceContext = (world, { held = null, catalog = getPrimedScenarioRegionCatalog() } = {}) => {
  const regions = filterToRenderedRegions(catalog, world);
  const owners = world?.regionOwnershipOverrides ?? {};
  let ownership = owners;
  for (const region of regions) {
    const id = clean(region?.id);
    if (!id || Object.hasOwn(ownership, id)) continue;
    if (ownership === owners) ownership = { ...owners };
    ownership[id] = statsSeedOwner(region, clean(region.owner) || regionBaseOwner(region));
  }
  const map = ownership === owners ? world : { ...world, regionOwnershipOverrides: ownership };
  const holdings = held ?? regionHoldingsFromWorld(map);
  // A stock map with only overrides can also be marked custom on import.
  const complete = regions.length > 0 || (holdings.complete === true
    && (held != null || !!world?.builtInMap || Object.keys(owners).some((id) => !isStockRegionId(id))));
  return { complete, read: groundReader(map, holdings) };
};

// The totals are for a whole coalition, and only for this war.
const fieldBalance = (world, war, mine) => {
  const record = world?.forcesWarLog?.[war.id];
  if (!Array.isArray(record?.lost)) return "";
  const parts = [`Land casualties this war, including prisoners and missing: its side ${record.lost[mine]}, opposing side ${record.lost[1 - mine]}`];
  const last = list(record.strength).at(-1);
  if (last) {
    // All formations at home and in the field. This is neither local odds
    // on a front nor a statement about uncommitted reserves.
    const strength = i => last[1 + i] * last[3 + i] / 100;
    const a = strength(mine), b = strength(1 - mine);
    if (b > 0 && a < b / 2) parts.push("its side is heavily outnumbered on land overall");
    else if (a > 0 && b < a / 2) parts.push("its side has much greater land strength overall");
  }
  return parts.join(". ") + ".";
};

const peacePosition = (world, war, country, context) => {
  if (!context.complete) return null;
  const ground = context.read(war.id, country);
  const standing = standingOf(ground);
  const weariness = wearinessOf(world?.warWeariness, country);
  const shortage = resourceShortage(resourcesOf(world?.warResources, country));
  const suits = (terms) => wouldAccept({ terms, country, standing, weariness, shortage });
  return { lost: ground.lost, ground, suits, restored: suits({ territory: TERRITORY_RESTORED }), asHeld: suits({ territory: TERRITORY_AS_HELD }) };
};

const pressureLine = (position, separator) => {
  if (!position || position.lost <= 0) return "";
  const share = Math.min(100, Math.round(position.lost * 1000) / 10);
  return `Enemy control of home regions: ${share || "<0.1"}% by count, including partial control${separator} `;
};

// What the game reckons two terms worth to a country against fighting on: told, never applied.
const reckoning = ({ restored, asHeld }) => {
  if (restored && asHeld) return "by the game's reckoning, peace on the old borders or as the ground now lies would both serve it better than fighting on";
  if (restored) return "by the game's reckoning, peace on the old borders would serve it better than fighting on; peace as the ground now lies would not";
  if (asHeld) return "by the game's reckoning, peace as the ground now lies would serve it better than fighting on; the old borders would not";
  return "by the game's reckoning, it has more to gain by fighting on than from a peace on the old borders or as the ground lies, unless it is paid";
};

// One country's wars, in lines; [] for a country at peace.
//   held      how many regions each country holds (warAndPeace.js regionHoldingsFromWorld, or the map's count), or null
export const describeWarStats = (world, country, { held = null, context = null, concise = false } = {}) => {
  const name = clean(country);
  const wars = warsOf(world, name);
  if (!name || wars.length === 0) return [];
  const lines = [`${name}:`];
  const ground = context ?? peaceContext(world, { held });
  const weary = Math.round(wearinessOf(world?.warWeariness, name));
  const fields = concise ? [] : normalizeBattlefields(world?.battlefields).filter(isOpenBattlefield);
  const limit = concise ? 1 : WARS_TOLD_MOST;
  for (const war of wars.slice(0, limit)) {
    const sides = sidesOf(war);
    const mine = sides[0].some((member) => fold(member) === fold(name)) ? 0 : 1;
    const friends = sides[mine].filter((member) => fold(member) !== fold(name));
    const enemies = sides[1 - mine];
    const enemy = enemies[0] ?? "";
    const enemyWeary = enemy ? Math.round(wearinessOf(world?.warWeariness, enemy)) : 0;
    const count = ground.read(war.id, name, { counts: true });
    const title = concise ? "War" : clean(war.title) || `the war with ${enemy}`;
    const parts = [
      `against ${joined(enemies) || "an enemy"}${friends.length ? `, beside ${joined(friends)}` : ", alone"}${fold(war.status) === "ceasefire" ? ", under a ceasefire" : ""}`,
      `it holds ${shown(count.taken)} of the enemy's regions and the enemy holds ${shown(count.lost)} of its own`,
      `weariness ${weary}${wearinessWord(weary) ? ` (${wearinessWord(weary)})` : ""}${enemy ? `, ${enemy}'s ${enemyWeary}${wearinessWord(enemyWeary) ? ` (${wearinessWord(enemyWeary)})` : ""}` : ""}`,
    ];
    lines.push(`- ${title}: ${parts.join("; ")}.`);
    const cost = fieldBalance(world, war, mine);
    if (cost) lines.push("  - " + cost);
    const own = fields.filter((field) => (field.warId && field.warId === clean(war.id)) || field.sides.some((members) => list(members).some((member) => fold(member) === fold(name))) && field.sides.some((members) => list(members).some((member) => fold(member) === fold(enemy))));
    for (const field of own.slice(0, FIELDS_TOLD_MOST)) {
      const line = fieldLine(field, name);
      if (line) lines.push(`  - ${line}.`);
    }
    if (enemy) {
      const position = peacePosition(world, war, name, ground);
      if (position) lines.push(`  - ${pressureLine(position, ";")}${reckoning(position)}.`);
    }
  }
  if (wars.length > limit) lines.push(`- and ${wars.length - limit} more wars.`);
  const supplies = Math.round(resourcesOf(world?.warResources, name));
  if (supplies < 100) lines.push(`- Supplies (fuel, munitions, pay): ${supplies} of 100${supplies < RESOURCES_SHORT_FROM ? ", short: its armies are fighting worse for it" : ""}.`);
  if (concise) return lines;
  const blockade = normalizeBlockades(world?.blockades).find((entry) => fold(entry.country) === fold(name));
  if (blockade) lines.push(`- Blockaded${blockade.by.length ? ` by ${joined(blockade.by)}` : ""} for ${blockade.days} days, at ${Math.round(blockade.pressure * 100)}% pressure: trade and supplies by sea are cut.`);
  const blockading = normalizeBlockades(world?.blockades).filter((entry) => entry.by.some((by) => fold(by) === fold(name))).map((entry) => entry.country);
  if (blockading.length) lines.push(`- Its fleets blockade ${joined(blockading)}.`);
  for (const entry of normalizeReparations(world?.reparations).filter((row) => fold(row.payer) === fold(name) || fold(row.receiver) === fold(name)).slice(0, 3)) lines.push(`- ${describeReparation(entry)}.`);
  const bonds = describeBonds(world, [name], { most: 1 });
  if (bonds.length) lines.push(`- ${bonds[0]}.`);
  for (const call of normalizeCallsToArms(world?.callsToArms).filter((entry) => entry.status === "open")) {
    if (fold(call.defender) === fold(name)) lines.push(`- It has called on ${call.ally} to defend it; no answer yet.`);
    else if (fold(call.ally) === fold(name)) lines.push(`- ${call.defender} has called on it to come to its defence.`);
  }
  for (const offer of normalizePeaceOffers(world?.peaceOffers).filter((entry) => entry.status === "open")) {
    if (fold(offer.from) === fold(name)) lines.push(`- It has offered ${offer.to} peace (${describeTerms(offer.terms)}); no answer yet.`);
    else if (fold(offer.to) === fold(name)) lines.push(`- ${offer.from} has offered it peace: ${describeTerms(offer.terms)}.`);
  }
  return lines;
};

// The block for several countries, those first that matter most; "" when none is at war.
//   countries   whose wars to tell, in order
//   held        as describeWarStats
//   max         the most characters
export const buildWarStatsBlock = ({ world = {}, countries = [], held = null, max = WAR_STATS_MAX, heading = WAR_STATS_HEADING } = {}) => {
  const seen = new Set();
  const told = [];
  let length = heading.length + WAR_STATS_RULE.length + 2;
  let left = 0;
  let compact = "";
  let context = null;
  for (const country of list(countries)) {
    const key = fold(country);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (!isAtWar(world, country)) continue;
    context ??= peaceContext(world, { held });
    const lines = describeWarStats(world, country, { context });
    if (lines.length === 0) continue;
    const text = lines.join("\n");
    if (length + text.length + 1 > max) {
      // Long battlefield reports used to drop even the speaker's own war.
      if (!compact) {
        const brief = describeWarStats(world, country, { context, concise: true }).join("\n");
        if (length + brief.length + 1 <= max) compact = brief;
      }
      left += 1;
      continue;
    }
    told.push(text);
    length += text.length + 1;
  }
  if (!told.length) return compact ? [heading, WAR_STATS_RULE, compact].join("\n") : "";
  const block = [heading, WAR_STATS_RULE, ...told].join("\n");
  const omitted = `\n(${left} more ${left === 1 ? "country" : "countries"} at war not told for room.)`;
  return left && block.length + omitted.length <= max ? block + omitted : block;
};

// ---- peace in a chat ------------------------------------------------------------------------

export const PEACE_TALK_HEADING = "[Peace]";
// The hidden line a one-on-one leader's reply ends with (runtime/diplomaticEnvelope.js),
// and the field a group chat's answer carries (gameplaySchemas.js CHAT_ACTIONS_SCHEMA).
export const PEACE_LINE = "PEACE";
export const PEACE_ANSWERS_FIELD = "peaceAnswers";

// Keep only the recent bargaining between these two parties in this war.
// A rejected political condition need not end talks over the border or money.
// Examples guide a response but never become a treaty or an offer on their own.
const previousBids = (world, war, speaker, player) => normalizePeaceOffers(world?.peaceOffers).filter(entry =>
    entry.warId === war.id && entry.status !== "open" && entry.status !== "accepted"
    && ((fold(entry.from) === fold(player) && fold(entry.to) === fold(speaker))
      || (fold(entry.to) === fold(player) && fold(entry.from) === fold(speaker)))).slice(-3);

const bargaining = (world, war, speaker, player, open, prior, position) => {
  const weary = wearinessOf(world?.warWeariness, speaker);
  const supplies = resourcesOf(world?.warResources, speaker);
  const ground = position?.ground;
  const standing = ground ? standingOf(ground) : 0;
  const strained = standing < -0.15 || (standing < 0 && (weary >= 60 || supplies < RESOURCES_SHORT_FROM));
  if (!open && !prior.length && !strained) return [];
  const lines = [];
  if (prior.length) {
    lines.push("Earlier terms in this war, oldest first (no longer open):");
    for (const entry of prior) {
      const status = entry.counteredBy ? "countered" : entry.status;
      const by = status === "countered" || status === "declined" ? " by " + entry.to : "";
      lines.push(`- ${entry.from}, round ${entry.round} (${status})${by}: ${describeTerms(entry.terms).slice(0, 260)}.`);
    }
  }
  lines.push(`Reassess the latest terms against today's front, weariness ${Math.round(weary)}/100 and supplies ${Math.round(supplies)}/100. Address what changed. Keep common ground and identify the sticking point. Do not repeat a rejected package or a demand for full withdrawal without a current reason.`);
  if (strained) {
    lines.push(`The enemy controls ${Math.round(ground.lost * 100)}% of home regions by count. You hold ${Math.round(ground.taken * 100)}% of the opposing side's. If a return to the old borders was refused, offer a different territorial or financial compromise grounded in control today.`);
    lines.push("If a demand for annexation or subordination is unacceptable, try to protect independence by trading a different concession. Prefer a concrete, revised offer over a bare refusal when a deal is viable.");
    const simple = { territory: TERRITORY_AS_HELD };
    const seen = [...prior, ...(open ? [open] : [])];
    const options = [simple, ...[0.005, 0.01, 0.015, 0.02].map(share => ({
      ...simple, reparations: { payer: speaker, receiver: player, share, years: 5 },
    }))];
    const possible = options.filter(terms =>
      !seen.some(entry => samePeaceTerms(entry.terms, terms))
      && position.suits(terms));
    const alternatives = possible.slice(0, possible[0]?.reparations ? 1 : 2);
    for (const alternative of alternatives) {
      const payment = alternative.reparations;
      const record = payment ? `as held; pay~${speaker}~${payment.share * 100}~${payment.years}` : "as held";
      lines.push(`One feasible alternative, if it fits: ${describeTerms(alternative)}. Its terms record is "${record}".`);
    }
  }
  if (open && fold(open.from) === fold(player)) {
    lines.push("If you propose a compromise, return counter with the entire revised package, including every retained term. Decline alone offers nothing. Accept only the exact pending terms.");
  } else if (open) {
    lines.push("You can revise your own terms with offer. You cannot accept your own proposal or decide for the player.");
  }
  return lines;
};

// What a leader nobody plays, at war with a person, is told of peace between
// them in a chat: the terms the person put to it, or the offer it made, or
// that it may offer peace itself; and how to say what it decides, which the
// game then carries out (warAndPeace.js answerPeaceProposal). "" when the two
// are not at war.
//   speaker   the leader's country
//   player    the person's
//   form      "line": a one-on-one reply's hidden PEACE line; "field": a group
//             chat's peaceAnswers field
export const describePeaceTalk = ({ world = {}, speaker = "", player = "", form = "line", held = null } = {}) => {
  const war = warBetween(world?.wars, speaker, player);
  if (!war || !clean(speaker) || !clean(player)) return "";
  const open = openOfferBetween(world?.peaceOffers, speaker, player);
  const prior = previousBids(world, war, speaker, player);
  const position = peacePosition(world, war, speaker, peaceContext(world, { held }));
  const lines = [];
  const previous = previousSettlement(world, war, speaker, player);
  if (previous) {
    lines.push(`A previous war between these countries ended ${previous.date || "earlier"}. Restoring borders here concerns this war only. It does not undo earlier transfers. A region ceded earlier must be explicitly returned in the new terms.`);
  }
  if (open && fold(open.from) === fold(player)) {
    lines.push(`${player} has put these terms of peace to ${speaker}: ${describeTerms(open.terms)}. ${speaker} answers them now: it accepts them, declines them, or counters with terms of its own.`);
    if (position) {
      const suits = position.suits(open.terms);
      lines.push(`${pressureLine(position, ".")}By the game's reckoning these terms would serve ${speaker} ${suits ? "better" : "worse"} than fighting on; the decision is still its own.`);
      if (!suits && position.lost > 0 && (position.asHeld || position.restored) && !prior.length) {
        const keep = position.asHeld && open.terms.territory === TERRITORY_AS_HELD;
        const alternative = keep ? "each side keeping the ground it holds" : "the old borders";
        lines.push(`Consider a concrete counteroffer with ${alternative} and no further concessions. Wanting peace does not imply accepting subordination or annexation.`);
      }
    } else {
      lines.push("The full extent of occupation is uncertain. Weigh the known losses and terms; the decision is still its own.");
    }
  } else if (open) {
    lines.push(`${speaker} has offered ${player} peace (${describeTerms(open.terms)}), and waits for ${player}'s answer, which ${player} gives with the offer's own buttons. ${speaker} may also withdraw it by offering other terms.`);
  } else {
    lines.push(`${speaker} is at war with ${player}. It may offer ${player} peace in this answer if it wants to, on terms of its own; nothing obliges it to.`);
  }
  lines.push(...bargaining(world, war, speaker, player, open, prior, position));
  if (open || prior.length || previous) {
    lines.push("Distinguish a written proposal from conversation. Compare the territory and payments actually offered with the cost of continuing. Assess political clauses and guarantees separately. Credit genuine concessions. If aid is vague, ask for a figure and duration. If one condition blocks a deal, say which and offer a concrete exchange if acceptable. Never describe a separate alliance, payment or territorial transfer as completed merely because it was discussed.");
  }
  if (form === "field") {
    lines.push(`Say what a government decides of peace with ${player} in ${PEACE_ANSWERS_FIELD}, a line each: country | accept, decline, counter <terms> or offer <terms>, the decision one of those four words written so whatever language you write in, and the terms ${TERMS_FORM}. Write no line for a government that decides nothing of peace now. What it says and its line must agree: the game makes the peace, or puts its offer before ${player}, from the line alone.`);
  } else {
    lines.push(`When ${speaker} decides something of peace in this reply, end the reply with one more hidden line: ${PEACE_LINE}:accept, ${PEACE_LINE}:decline, ${PEACE_LINE}:counter <terms> or ${PEACE_LINE}:offer <terms>, the word after the colon one of those four written so whatever language the reply is in, and the terms ${TERMS_FORM}. Leave the line out when it decides nothing of peace. What the reply says and the line must agree: the game makes the peace, or puts the offer before ${player}, from the line alone.`);
  }
  return [PEACE_TALK_HEADING, ...lines].join("\n");
};
