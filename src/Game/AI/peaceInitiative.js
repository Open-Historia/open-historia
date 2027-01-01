/*! Open Historia — a government's own peace initiative. AGPL-3.0-or-later (see LICENSE). */
// Only the last segment asks. The figures choose who gets the question, never
// the answer. A government may fight on, set its own full terms in a letter
// or explicitly choose one of the two simple settlements. All offers travel
// through the same diplomaticOutreach pipeline, including in a shared game.
import { diffGameDays } from "../../runtime/gameDates.js";
import { sharesHeld } from "../../runtime/dividedRegions.js";
import { statsSeedOwner } from "../../runtime/nativeStatsTerritoryIdentity.js";
import { regionBaseOwner } from "../../runtime/ownerNames.js";
import { filterToRenderedRegions } from "../../runtime/renderedRegions.js";
import { normalizePeaceOffers, samePeaceTerms, PEACE_TERRITORIES, STANDING_EVEN, termsInWords, warBetween } from "../../runtime/peaceTerms.js";
import { resourceShortage, resourcesOf } from "../../runtime/warResources.js";
import { peaceOutlook } from "../../runtime/peaceOutlook.js";
import { wearinessOf } from "../../runtime/warWeariness.js";
import { peaceContext } from "./peaceGround.js";
import { hasClaim } from "./peaceClaims.js";
import { isOvermatched } from "../../runtime/warProspects.js";
import { peaceProjection } from "./warAndPeace.js";

const clean = value => String(value ?? "").trim();
const fold = value => clean(value).toLowerCase();
const list = value => Array.isArray(value) ? value : [];
const active = war => fold(war?.status || "active") === "active";
const quietRounds = 3;

// The current round can last a month on the live clock. Keep three quiet
// turns on a stable front. After a further loss of 15 points (or the last
// ten percent threatened), reassess after at least a week. No pressure
// score, private plan or diplomatic text is needed in the saved offer.
const contact = (world, from, to, round, { date, netLoss } = {}) => {
  const war = warBetween(world?.wars, from, to);
  if (!war) return null;
  let previous;
  for (const offer of normalizePeaceOffers(world?.peaceOffers)) {
    const incoming = fold(offer.from) === fold(from) && fold(offer.to) === fold(to);
    const outgoing = fold(offer.to) === fold(from) && fold(offer.from) === fold(to);
    if ((incoming || outgoing) && offer.status === "open") return null;
    if (!incoming || offer.warId !== war.id || !["declined", "lapsed"].includes(offer.status)) continue;
    if (!previous || (offer.answeredRound ?? offer.round) >= (previous.answeredRound ?? previous.round)) previous = offer;
  }
  if (!previous) return {};
  const wait = round - (previous.answeredRound ?? previous.round) <= quietRounds;
  if (!Number.isFinite(previous.netLossAtOffer) || !Number.isFinite(netLoss)) return wait ? null : {};
  const elapsed = diffGameDays(previous.answeredDate, date);
  if (elapsed !== null && elapsed < 7) return null;
  const change = Math.round((netLoss - previous.netLossAtOffer) * 10000);
  const setback = change >= 1500 || (netLoss >= .9 && change >= 500);
  if (wait && (elapsed === null || !setback)) return null;
  return { previous, setback };
};

export const peaceLetterAllowed = (world, from, to, round, situation) =>
  Boolean(contact(world, from, to, round, situation));

// Two offers from a country in the same round must still be two messages.
// Leave the usual id intact for the first letter, also on an older save.
export function freshLetterId(id, offers, date) {
  if (!id) return id;
  const used = new Set(list(offers).map(row => row?.messageId));
  if (!used.has(id)) return id;
  const stem = id.slice(0, 130) + "-" + date;
  let out = stem;
  for (let i = 2; used.has(out); i++) out = stem + "-" + i;
  return out;
}

// Read lawful ownership from the rendered map. A sparse override table alone
// cannot tell us how much of a country has fallen. Keep the denominator fixed
// across wars, and include this period's fighting without applying it.
const controlOf = (world, catalog, forecast) => {
  const owners = world?.regionOwnershipOverrides ?? {};
  const sovereigns = world?.regionSovereigntyOverrides ?? {};
  const taken = new Map();
  for (const flip of list(forecast?.flips)) {
    if (flip?.kind === "control") taken.set(clean(flip.regionId), clean(flip.to));
  }
  const forces = forecast?.forces ? { forces: forecast.forces } : world;
  const home = new Map();
  const occupied = new Map();
  for (const row of filterToRenderedRegions(catalog, world)) {
    const id = clean(row?.id);
    if (!id) continue;
    const before = owners[id] ?? statsSeedOwner(row, row.owner ?? regionBaseOwner(row));
    const owner = fold(sovereigns[id]) || fold(before);
    if (!owner) continue;
    home.set(owner, (home.get(owner) ?? 0) + 1);
    const holder = taken.get(id) ?? before;
    const shares = sharesHeld(forces, id, world?.groupAreas?.[id] || holder);
    const add = (name, amount) => {
      const by = fold(name);
      if (!by || owner === by || !(amount > 0)) return;
      if (!occupied.has(owner)) occupied.set(owner, new Map());
      const holders = occupied.get(owner);
      holders.set(by, (holders.get(by) ?? 0) + amount);
    };
    if (shares) for (const [name, share] of Object.entries(shares)) add(name, Number(share));
    else add(holder, 1);
  }
  return (owners, enemies) => {
    let count = 0;
    let lost = 0;
    for (const name of owners) {
      count += home.get(fold(name)) ?? 0;
      for (const enemy of enemies) lost += occupied.get(fold(name))?.get(fold(enemy)) ?? 0;
    }
    return count ? Math.min(1, lost / count) : 0;
  };
};

// Read again at delivery, after this day's control changes. Never trust a
// model-supplied value or attribute a swing on a different front to this one.
export function netLossForLetter(world, from, to, catalog) {
  const war = warBetween(world?.wars, from, to);
  if (!war || !list(catalog).length) return undefined;
  const sides = [list(war.sideA), list(war.sideB)];
  if (sides[1].some(c => fold(c) === fold(from))) sides.reverse();
  const control = controlOf(world, catalog);
  return control(sides[0], sides[1]) - control(sides[1], sides[0]);
}

// If this government previously refused a dependency, the same compromise
// may help it survive today. Never revive a withdrawal, a stale exchange,
// demands in a different war or a coalition member's claim over its allies.
function previousDemand(world, war, from, to, view, date) {
  if (view.peril < .75 || view.lost < .7 || war.sideA.length !== 1 || war.sideB.length !== 1) return "";
  const previous = normalizePeaceOffers(world.peaceOffers).filter(o => o.warId === war.id
    && fold(o.from) === fold(to) && fold(o.to) === fold(from) && o.source === "player").at(-1);
  const puppet = previous?.terms.puppet;
  if (previous?.status !== "declined" || !puppet || previous.terms.annexed ||
      fold(puppet.subject) !== fold(from) || fold(puppet.overlord) !== fold(to)) return "";
  const elapsed = diffGameDays(previous.answeredDate || previous.date, date);
  if (elapsed === null || elapsed < 7 || elapsed > 180) return "";
  if (list(world.puppets).some(row => fold(row?.status || "active") === "active"
      && [fold(from), fold(to)].includes(fold(row?.puppet)))) return "";
  // This is a new proposal for the old borders. It includes no other
  // demands from the rejected letter and binds neither side.
  const kind = view.peril >= .9 || puppet.kind === "client" ? puppet.kind : "client";
  return view.suits({ territory: "restored", puppet: { subject: from, overlord: to, kind } }) ? kind : "";
}

// During a skip the last province can change hands after the candidate's
// world was read. Preview only control changes, keeping the lawful owner
// underneath. The offer is still checked against the actual map on delivery.
function forecastGround(world, forecast) {
  const flips = list(forecast?.flips).filter(row => row?.kind === "control" && row.to && row.regionId);
  if (!flips.length && !forecast?.forces) return world;
  const owners = { ...world.regionOwnershipOverrides }, titles = { ...world.regionSovereigntyOverrides };
  for (const { regionId, to } of flips) {
    const title = titles[regionId] || owners[regionId];
    if (!title) continue;
    owners[regionId] = to;
    if (title === to) delete titles[regionId];
    else titles[regionId] = title;
  }
  return { ...world, forces: forecast?.forces ?? world.forces, regionOwnershipOverrides: owners, regionSovereigntyOverrides: titles };
}

export const peaceCandidates = ({ world, players, round, catalog, forecast, date, earlier = [] }) => {
  const humans = new Set(list(players).map(fold).filter(Boolean));
  if (!humans.size) return [];
  let control, projected, desk;
  const candidates = [];
  for (const war of list(world?.wars)) {
    if (!active(war)) continue;
    const sides = [list(war.sideA), list(war.sideB)];
    const people = sides.map(side => side.filter(name => humans.has(fold(name))));
    // No government may speak for a side led by a human. A coalition's
    // own lead country negotiates, not an isolated minor losing one island.
    if (!!people[0].length === !!people[1].length) continue;
    const index = people[0].length ? 0 : 1;
    const opposition = sides[1 - index];
    const from = clean(opposition[0]);
    const to = clean(people[index][0]);
    if (!from || !to || warBetween(world.wars, from, to) !== war) continue;
    if (list(earlier).some(segment => list(segment?.diplomaticOutreach).some(line =>
      line?.peaceOffer && fold(line.speaker) === fold(from)))) continue;
    control ??= controlOf(world, catalog, forecast);
    const lost = control(opposition, sides[index]);
    const gain = control(sides[index], opposition);
    const weariness = wearinessOf(world.warWeariness, from);
    const supplies = resourcesOf(world.warResources, from);
    // A quarter of home territory is a serious setback by itself. With
    // high exhaustion or a shortage even a smaller net defeat merits talks.
    const deficit = lost - gain;
    const prior = contact(world, from, to, round, { date, netLoss: deficit });
    if (!prior) continue;
    projected ??= forecastGround(world, forecast);
    const bargaining = humans.size === 1 && gain >= lost && (gain > 0 || weariness >= 60) && hasClaim(projected, from);
    if (bargaining) desk ??= peaceContext(projected, { catalog });
    const view = peaceOutlook(projected, war, from, { lost, taken: gain }, date,
      bargaining ? desk.appraise(war, from, to) : null);
    const desperate = isOvermatched(view.prospects);
    const pressured = deficit >= STANDING_EVEN && (deficit >= .25 || weariness >= 60 || resourceShortage(supplies));
    // A leader with bargaining power can seek recognition of a claim.
    // Never turn this opening into an unsolicited unconditional surrender.
    if (bargaining && !desperate && view.appraise) {
      const claims = desk.claims(war, from, to);
      const refused = normalizePeaceOffers(world.peaceOffers).filter(o => o.warId === war.id && fold(o.from) === fold(from)
        && fold(o.to) === fold(to) && o.status !== "open");
      const claim = claims.find(row => view.appraise(row.terms) && view.suits(row.terms)
        && !refused.some(o => samePeaceTerms(o.terms, row.terms)));
      if (claim) {
        candidates.push({ from, to, lost, gain, weariness, supplies, priority: .15 + weariness / 200, ...prior, claim });
        continue;
      }
    }
    const elapsed = diffGameDays(war.startedDate, date);
    if (!pressured && (!desperate || deficit < 0 || elapsed === null || elapsed < 1)) continue;
    if (!desperate && view.respite < -.12 && view.momentum > .2 && weariness < 60 && !view.shortage) continue;
    const urgency = Math.max(-.25, Math.min(.25, view.respite - .13 * deficit - .0024 * weariness));
    const priority = deficit * (1 + weariness / 100 + resourceShortage(supplies) + urgency);
    const dependency = previousDemand(world, war, from, to, view, date);
    const borders = peaceProjection(projected, war, { from, to, players, terms: { territory: "as held" } });
    candidates.push({ from, to, lost, gain, weariness, supplies, priority, urgency, peril: view.peril, ...prior, ...(desperate && { desperate: true }),
      ...(borders?.error === "no-territory" && { restoreBorders: true }), ...(dependency ? { dependency } : {}) });
  }
  return candidates.sort((a, b) => b.priority - a.priority);
};

export const peaceCandidate = input => peaceCandidates(input)[0] ?? null;

// The small extra choice is required only on a live opportunity. Normal
// skips keep their original tool. Include it before sizing the folded turn.
export const withPeaceBid = (tool, candidate) => !tool?.schema ? tool : ({
  ...tool,
  schema: {
    ...tool.schema,
    properties: { ...tool.schema.properties, peaceBid: { type: "string", enum: [...(candidate?.claim ? ["claim"] : candidate?.restoreBorders ? ["restored"] : PEACE_TERRITORIES), "letter", "fight on"] } },
    required: [...(tool.schema.required ?? []), "peaceBid"],
  },
});

export const peaceDirective = candidate => {
  if (!candidate) return "";
  const { from, to, lost, gain, weariness, supplies } = candidate;
  if (candidate.claim) return [
    "Peace initiative for " + from + ". You have a recorded territorial claim on " + to + " and leverage to negotiate.",
    "Choose peaceBid claim to offer exactly " + candidate.claim.record + ", letter to send your own full proposal in diplomaticOutreach, or fight on. Never decide for the other side.",
  ].join("\n");
  const borders = candidate.restoreBorders ? '"restored"' : '"as held" or "restored"';
  return [
    `Peace initiative — decide for ${from} now. Its side has lost control of ${Math.round(lost * 100)}% of its home regions and holds ${Math.round(gain * 100)}% of the opposing side's. ${from}: weariness ${Math.round(weariness)}/100, supplies ${Math.round(supplies)}/100.`,
    ...(candidate.desperate ? ["The chance of prevailing is less than a tenth. Seek a negotiated end before losses deepen."] : []),
    ...(candidate.dependency ? ["A previous demand for dependency was declined. You now stand to lose your government. Consider offering a " + candidate.dependency + " relationship for full restoration of the prewar borders. Only an offer, never an agreement."] : []),
    ...(candidate.setback ? ["Your position has deteriorated substantially since your last proposal. Explain what has changed and improve the terms. Repeating the rejected offer would not reopen talks."] : []),
    ...(candidate.peril >= .75 ? ["Your government could lose what remains. Offer a specific concession that preserves it. Consider political compromise if that secures the return of territory."] : []),
    ...(candidate.restoreBorders ? ["The present lines would leave a government with no territory. Propose restored borders in return for concrete concessions."] : []),
    `Approach ${to} first on realistic terms unless there is a concrete reason to keep fighting. Choose peaceBid: "letter" to send your own terms in one diplomaticOutreach letter (speaker ${from}, countries ["${from}"], to ${to}, title, openingMessage and peaceOffer with territory ${borders} and any other terms), ${borders} to send that direct proposal without further conditions, "fight on" to send none. No duplicate contact. Never assume acceptance, end the war or speak for ${to}.`,
  ].join("\n");
};

// Prefer a full letter in the government's own words. Only an explicit
// simple bid can create a letter in its absence. Silence is never consent.
export const initiativeOutreach = (payload, candidate, translate) => {
  const letters = list(payload?.diplomaticOutreach);
  if (!candidate || !(candidate.claim ? payload?.peaceBid === "claim" : PEACE_TERRITORIES.includes(payload?.peaceBid))) return letters;
  const { from, to } = candidate;
  if (letters.some(entry => fold(entry?.speaker) === fold(from) && entry.peaceOffer)) return letters;
  if (candidate.restoreBorders && payload.peaceBid === "as held") return letters;
  const peaceOffer = candidate.claim?.wire ?? { territory: payload.peaceBid };
  const terms = termsInWords(candidate.claim?.terms ?? peaceOffer, { word: text => translate(text) }).join("; ");
  return [...letters, {
    countries: [from], speaker: from, to,
    title: translate("Peace offered"),
    openingMessage: translate("We propose peace on these terms: {{terms}}.", { terms }),
    peaceOffer,
  }];
};
