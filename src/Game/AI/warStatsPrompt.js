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

import { responseSummary } from "./tradeBrief.js";
import { peaceContext } from "./peaceGround.js";
export { peaceContext };
import { discussionOfPause } from "../../runtime/ceasefireText.js";
import { canPauseWar, validCeasefire } from "../../runtime/ceasefire.js";
import { describeBonds, normalizeCallsToArms } from "../../runtime/alliances.js";
import { isOpenBattlefield, normalizeBattlefields } from "../../runtime/fronts/record.js";
import { normalizeBlockades } from "../../runtime/naval/blockade.js";
import { TERMS_FORM, TERRITORY_AS_HELD, describeReparation, describeTerms, normalizePeaceOffers, normalizeReparations, openOfferBetween, previousSettlement, standingOf, warBetween } from "../../runtime/peaceTerms.js";
import { RESOURCES_SHORT_FROM, resourcesOf } from "../../runtime/warResources.js";
import { wearinessOf, wearinessWord } from "../../runtime/warWeariness.js";
import { borderBalance, peaceAlternatives, peaceReply } from "./peaceReply.js";
import { claimGuidance } from "./peaceClaims.js";
import { bargainingLimits, resolveLimits } from "./peaceLimits.js";
import { isOvermatched, preventionBrief } from "../../runtime/warProspects.js";
import { peaceField, peaceOutlook } from "../../runtime/peaceOutlook.js";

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

// The totals are for a whole coalition, and only for this war.
const fieldBalance = ({ losses, power }) => {
  const parts = [];
  if (losses) parts.push(`Land casualties this war, including prisoners and missing: its side ${losses[0]}, opposing side ${losses[1]}`);
  if (power) {
    const [a, b] = power;
    if (b > 0 && a < b / 2) parts.push("its side is heavily outnumbered on land overall");
    else if (a > 0 && b < a / 2) parts.push("its side has much greater land strength overall");
  }
  return parts.length ? parts.join(". ") + "." : "";
};

const peacePosition = (world, war, country, context, date, partner) => context.complete
  ? peaceOutlook(world, war, country, context.read(war.id, country), date,
    partner ? context.appraise?.(war, country, partner) : null) : null;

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
export const describeWarStats = (world, country, { held = null, context = null, concise = false, date } = {}) => {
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
      `against ${joined(enemies) || "an enemy"}${friends.length ? `, beside ${joined(friends)}` : ", alone"}${fold(war.status) === "ceasefire" ? ", under a ceasefire" + (war.ceasefireUntil ? " until " + war.ceasefireUntil : "") : ""}`,
      `it holds ${shown(count.taken)} of the enemy's regions and the enemy holds ${shown(count.lost)} of its own`,
      `weariness ${weary}${wearinessWord(weary) ? ` (${wearinessWord(weary)})` : ""}${enemy ? `, ${enemy}'s ${enemyWeary}${wearinessWord(enemyWeary) ? ` (${wearinessWord(enemyWeary)})` : ""}` : ""}`,
    ];
    lines.push(`- ${title}: ${parts.join("; ")}.`);
    const position = peacePosition(world, war, name, ground, date);
    const cost = fieldBalance(position ?? peaceField(world, war, name, date));
    if (cost) lines.push("  - " + cost);
    const reactions = !concise && responseSummary(world, war);
    if (reactions) lines.push("  - " + reactions);
    const own = fields.filter((field) => (field.warId && field.warId === clean(war.id)) || field.sides.some((members) => list(members).some((member) => fold(member) === fold(name))) && field.sides.some((members) => list(members).some((member) => fold(member) === fold(enemy))));
    for (const field of own.slice(0, FIELDS_TOLD_MOST)) {
      const line = fieldLine(field, name);
      if (line) lines.push(`  - ${line}.`);
    }
    if (enemy) {
      if (position) {
        lines.push(`  - ${pressureLine(position, ";")}${reckoning(position)}.`);
        const pending = normalizePeaceOffers(world?.peaceOffers).find(offer => offer.warId === war.id &&
          offer.status === "open" && offer.source === "player" && fold(offer.to) === fold(name));
        if (pending) {
          const value = position.suits(pending.terms) ? "favours acceptance" : "favours seeking better terms";
          lines.push(`  - For the exact offer from ${pending.from}, the cost of continuing ${value}. Weigh any written conditions too.`);
        }
      }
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
export const buildWarStatsBlock = ({ world = {}, countries = [], held = null, max = WAR_STATS_MAX, heading = WAR_STATS_HEADING, date } = {}) => {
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
    const lines = describeWarStats(world, country, { context, date });
    if (lines.length === 0) continue;
    const text = lines.join("\n");
    if (length + text.length + 1 > max) {
      // Long battlefield reports used to drop even the speaker's own war.
      if (!compact) {
        const brief = describeWarStats(world, country, { context, concise: true, date }).join("\n");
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
// The hidden line a one-on-one leader's reply starts with (runtime/diplomaticEnvelope.js),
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

// Put the government's immediate decision in the uncapped bilateral
// brief as well. In a long coalition war the general report can be full
// before it reaches this particular opponent.
export function negotiatingInterests(position, speaker, player, incoming) {
  const { power, momentum, peril, respite, ground } = position;
  const lines = [];
  if (power) {
    const tide = momentum >= .2 ? "your side has recently gained ground or strength"
      : momentum <= -.2 ? "your side has recently lost ground or strength" : "no clear recent swing";
    lines.push(`Latest war report${position.asOf ? " (" + position.asOf + ")" : ""}. Effective land formations across the coalitions, yours ${shown(power[0])}, theirs ${shown(power[1])}. These are overall strengths, not local reserves. Over the past month, ${tide}.`);
  }
  if (position.readiness?.some(r => r < .95)) {
    const [ours, theirs] = position.readiness.map(r => Math.round(100 * r));
    lines.push(`Fatigue, supply and encirclement leave your side at ${ours}% of its current land strength and the other at ${theirs}%. The balance already accounts for this. Compare how much each could recover during a pause.`);
  }
  if (position.industryLost >= .1) {
    lines.push(`Occupation has cut off ${Math.round(position.industryLost * 100)}% of domestic industrial capacity by annual output. Weigh what a workable settlement would restore.`);
  }
  if (position.crisis) lines.push(position.crisis === 1 ? "Your government is in default." : "Your budget is already under severe debt stress.");
  if (peril >= .75) {
    lines.push("Your government's survival is in danger. Do not rely on an unrecorded rescue. Preserving a government, people and territory under another power may now be preferable to losing all three. Distinguish that from outright annexation.");
  } else if (position.balance > .25 && momentum > .15) {
    lines.push("Your side is gaining and has the stronger field army. Price the opportunity you surrender by stopping.");
  }
  if (validCeasefire(incoming)) {
    lines.push(position.suits(incoming) ? "A pause for this exact duration benefits you. Consider accepting it."
      : "Assess whether a shorter interruption buys enough recovery to justify losing the initiative.");
  } else if (incoming && position.suits(incoming)) {
    const dependence = fold(incoming.puppet?.subject) === fold(speaker);
    if (dependence && peril >= .75 && !incoming.annexed) {
      lines.push("The balance now favours accepting this subordinate status. Accept the submitted package unless you can identify a specific better attainable outcome or a blocking clause. Pride or a pre-war refusal alone is no reason to reject it.");
    } else if (position.margin(incoming) >= .15) {
      lines.push("This settlement has a clear advantage. Favour accepting it now unless a separate condition materially changes the calculation.");
    } else lines.push("This settlement is viable. Weigh any outstanding guarantees against the cost of delay.");
  } else if (incoming && (position.asHeld || position.restored)) {
    lines.push("Identify the costly clause and exchange it for a feasible concession. Keep everything else already agreed. Give a complete counterproposal if willing.");
  }
  // A ceasefire is a different decision from the package above, including
  // where the player is still sounding out the other government in prose.
  const pause = respite <= -.08
    ? "A bare time-out helps your opponent more. Refuse a temporary ceasefire unless it buys a concrete advantage such as relief, enforceable guarantees or an immediate concession."
    : respite >= .12 ? "A temporary ceasefire could give you valuable relief. Consider a defined, verifiable pause even if final terms are unresolved."
      : "Evaluate a temporary ceasefire separately. Weigh relief and reciprocal gains against giving the opponent time to recover.";
  lines.push(`If discussing a pause: ${pause} A pause is never a final peace or a transfer of territory.`);
  if (ground.lost || ground.taken || power) {
    lines.push(`Negotiate for ${speaker}'s current interests. Prefer this report to earlier positions or unsupported claims by ${player}. Give a concrete reason in character, without quoting the calculations or volunteering military intelligence. Do not turn unrelated correspondence into a peace proposal.`);
  }
  return lines;
}

const bargaining = (world, speaker, player, open, prior, position, choices) => {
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
  if (!validCeasefire(open?.terms) && strained && !(open && fold(open.from) === fold(player) && position.suits(open.terms))) {
    lines.push(`The enemy controls ${Math.round(ground.lost * 100)}% of home regions by count. That is land lost by ${speaker}. You hold ${Math.round(ground.taken * 100)}% of the opposing side's. If a return to the old borders was refused, offer a different territorial or financial compromise grounded in control today.`);
    lines.push("If a demand for annexation or subordination is unacceptable, try to protect independence by trading a different concession. Prefer a concrete, revised offer over a bare refusal when a deal is viable.");
    for (const { terms: alternative, record } of choices) {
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
//   form      "decision": a standing bid answered with its message in one request.
//             "line": a one-on-one reply's hidden PEACE line; "field": a group
//             chat's peaceAnswers field
export const preparePeaceTalk = ({ world = {}, speaker = "", player = "", form = "line", held = null, catalog, date, message = "" } = {}) => {
  const pending = openOfferBetween(world?.peaceOffers, speaker, player);
  const war = (pending && warBetween(list(world.wars).filter(w => w?.id === pending.warId), speaker, player))
    || warBetween(world?.wars, speaker, player);
  if (!war || !clean(speaker) || !clean(player)) return { brief: !war && clean(speaker) && clean(player)
    ? preventionBrief(world, speaker, player) : "", turn: "", formal: false };
  const open = pending?.warId === war.id ? pending : null;
  const prior = previousBids(world, war, speaker, player);
  const ground = peaceContext(world, { held, catalog });
  const claims = validCeasefire(open?.terms) ? [] : ground.claims(war, speaker, player);
  const position = peacePosition(world, war, speaker, ground, date,
    open?.terms?.cessions?.length || claims.length ? player : null);
  const lines = [];
  const mayPause = canPauseWar(war, speaker, player);
  const discussion = !open && mayPause && form !== "field" ? discussionOfPause(message) : null;
  if (discussion) {
    lines.push("Only a letter. No proposal has been signed. Do not infer consent from words. Do not bring up old demands in answer to a request for a truce.");
    return { brief: [PEACE_TALK_HEADING, ...lines].join("\n"),
      turn: peaceReply({ player, speaker, position, discussion }), formal: false, discussingPause: true };
  }
  if (war.ceasefireUntil) lines.push("A ceasefire holds until " + war.ceasefireUntil + ". It does not settle borders. A final agreement can still end the war.");
  if (mayPause) lines.push("Only for a temporary ceasefire, the entire terms record is ceasefire~N (replace N with 1 to 365 days). No other clause. A pause changes no borders or sovereignty and imposes no payment.");
  const previous = previousSettlement(world, war, speaker, player);
  if (previous) {
    lines.push(`A previous war between these countries ended ${previous.date || "earlier"}. Restoring borders here concerns this war only. It does not undo earlier transfers. A region ceded earlier must be explicitly returned in the new terms.`);
  }
  if (open && fold(open.from) === fold(player)) {
    if (validCeasefire(open.terms)) lines.push(`${player} offers a temporary ceasefire of ${open.terms.ceasefireDays} days. ${speaker} accepts, declines or counters with a different duration. Only an unqualified acceptance starts the pause.`);
    else lines.push(`${player} has put these terms of peace to ${speaker}: ${describeTerms(open.terms)}. ${speaker} answers them now: it accepts them, declines them, or counters with terms of its own.`);
    if (position) {
      const suits = position.suits(open.terms);
      const map = position.appraise?.(open.terms);
      if (map) {
        lines.push(borderBalance(position, open.terms));
        const industry = map.outputLost == null ? "" : " and " + Math.round(100 * map.outputLost) + "% of your home industrial output";
        lines.push("With all named transfers applied, you would give up " + Math.round(100 * map.lost) + "% of your own regions" + industry + ". This includes any change of the general border. Do not count it twice.");
      }
      lines.push(`${pressureLine(position, ".")}By the game's reckoning these terms would serve ${speaker} ${suits ? "better" : "worse"} than fighting on; the decision is still its own.`);
      if (!map && !validCeasefire(open.terms) && !suits && position.lost > 0 && (position.asHeld || position.restored) && !prior.length) {
        const keep = position.asHeld && open.terms.territory === TERRITORY_AS_HELD;
        const alternative = keep ? "each side keeping the ground it holds" : "the old borders";
        lines.push(`Consider a concrete counteroffer with ${alternative} and no further concessions. Wanting peace does not imply accepting subordination or annexation.`);
      }
    } else {
      lines.push("The full extent of occupation is uncertain. Weigh the known losses and terms; the decision is still its own.");
    }
  } else if (open) {
    if (validCeasefire(open.terms)) lines.push(`${speaker} offered a ceasefire of ${open.terms.ceasefireDays} days. Only ${player} can accept it.`);
    else lines.push(`${speaker} has offered ${player} peace (${describeTerms(open.terms)}), and waits for ${player}'s answer, which ${player} gives with the offer's own buttons. ${speaker} may also withdraw it by offering other terms.`);
  } else {
    lines.push(`${speaker} is at war with ${player}. It may offer ${player} peace in this answer if it wants to, on terms of its own; nothing obliges it to.`);
  }
  const incoming = open && fold(open.from) === fold(player) ? open.terms : null;
  if (position && !validCeasefire(open?.terms)) {
    lines.push(...negotiatingInterests(position, speaker, player, incoming));
  }
  if (!validCeasefire(open?.terms)) {
    if (claims.length) lines.push(claimGuidance(claims, speaker));
    const counterclaims = ground.claims(war, player, speaker);
    if (counterclaims.length) lines.push(claimGuidance(counterclaims, player));
  }
  const limits = bargainingLimits(prior, open, [speaker, player]);
  const choices = peaceAlternatives(position, open, prior, speaker, player, claims)
    .filter(option => limits.respects(option.terms));
  const stance = [...limits.advice];
  if (isOvermatched(position?.prospects)) {
    stance.push("Your estimated chance of prevailing is less than a tenth. A costly delay is unlikely to improve the terms. Seek a negotiated end to protect your population.");
    if (incoming && !validCeasefire(incoming) && !incoming.annexed && !incoming.conditions?.length &&
        position.suits(incoming) && limits.respects(incoming))
      stance.push("This exact written package meets your interests. Accept it now unless it violates a concrete commitment. Do not demand a better offer simply to prolong talks.");
  }
  if (stance.length || open || prior.length) lines.push(...stance, resolveLimits);
  if (!validCeasefire(open?.terms)) lines.push(...bargaining(world, speaker, player, open, prior, position, choices));
  if (!validCeasefire(open?.terms) && (open || prior.length || previous)) {
    lines.push("Distinguish a written proposal from conversation. Compare the territory and payments actually offered with the cost of continuing. Assess political clauses and guarantees separately. Credit genuine concessions. If aid is vague, ask for a figure and duration. If one condition blocks a deal, say which and offer a concrete exchange if acceptable. Never describe a separate alliance, payment or territorial transfer as completed merely because it was discussed.");
  }
  const structured = form === "decision" && Boolean(incoming);
  if (structured) {
    if (!validCeasefire(incoming)) lines.push("Only for a counteroffer, write the entire revised package in counterTerms " + TERMS_FORM + ".");
  } else if (validCeasefire(open?.terms)) {
    lines.push(form === "field" ? "Decide in " + PEACE_ANSWERS_FIELD + ": " + speaker + " | accept, decline, or counter ceasefire~N. Never accept your own proposal."
      : "For a pause, only the first line PEACE:accept, PEACE:decline or PEACE:counter ceasefire~N is binding. Never accept your own proposal.");
  } else if (form === "field") {
    lines.push(`Say what a government decides of peace with ${player} in ${PEACE_ANSWERS_FIELD}, a line each: country | accept, decline, counter <terms> or offer <terms>, the decision one of those four words written so whatever language you write in, and the terms ${TERMS_FORM}. Write no line for a government that decides nothing of peace now. What it says and its line must agree: the game makes the peace, or puts its offer before ${player}, from the line alone.`);
  } else {
    lines.push(`When ${speaker} decides something of peace in this reply, begin the reply with one hidden line: ${PEACE_LINE}:accept, ${PEACE_LINE}:decline, ${PEACE_LINE}:counter <terms> or ${PEACE_LINE}:offer <terms>, the word after the colon one of those four written so whatever language the reply is in, and the terms ${TERMS_FORM}. Leave the line out when it decides nothing of peace. What the reply says and the line must agree: the game makes the peace, or puts the offer before ${player}, from the line alone.`);
  }
  return {
    brief: [PEACE_TALK_HEADING, ...lines].join("\n"),
    turn: form === "field" ? "" : peaceReply({ player, speaker, position, incoming, choices, pending: open, mayPause, structured, stance }),
    formal: Boolean(incoming), incoming, declinedTerms: limits.rejected,
  };
};

export const describePeaceTalk = options => preparePeaceTalk(options).brief;
