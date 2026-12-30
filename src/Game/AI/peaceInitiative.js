/*! Open Historia — a losing government's own peace initiative. AGPL-3.0-or-later (see LICENSE). */
// Only the last segment asks. The figures choose who gets the question, never
// the answer. A government may fight on, set its own full terms in a letter
// or explicitly choose one of the two simple settlements. All offers travel
// through the same diplomaticOutreach pipeline, including in a shared game.
import { sharesHeld } from "../../runtime/dividedRegions.js";
import { statsSeedOwner } from "../../runtime/nativeStatsTerritoryIdentity.js";
import { regionBaseOwner } from "../../runtime/ownerNames.js";
import { filterToRenderedRegions } from "../../runtime/renderedRegions.js";
import { normalizePeaceOffers, PEACE_TERRITORIES, STANDING_EVEN, termsInWords, warBetween } from "../../runtime/peaceTerms.js";
import { resourceShortage, resourcesOf } from "../../runtime/warResources.js";
import { peaceOutlook } from "../../runtime/peaceOutlook.js";
import { wearinessOf } from "../../runtime/warWeariness.js";

const clean = value => String(value ?? "").trim();
const fold = value => clean(value).toLowerCase();
const list = value => Array.isArray(value) ? value : [];
const active = war => fold(war?.status || "active") === "active";
const quietRounds = 3;

// The recipient's own earlier proposal is not a rejection of the sender.
// Hold both directions while an answer is pending. A fresh chat in which
// the player asks about terms is outside this unsolicited-letter rule.
export const peaceLetterAllowed = (world, from, to, round) => {
  const war = warBetween(world?.wars, from, to);
  if (!war) return false;
  return !normalizePeaceOffers(world?.peaceOffers).some(offer => {
    const incoming = fold(offer.from) === fold(from) && fold(offer.to) === fold(to);
    const outgoing = fold(offer.to) === fold(from) && fold(offer.from) === fold(to);
    if (offer.status === "open") return incoming || outgoing;
    if (!incoming || offer.warId !== war.id || !["declined", "lapsed"].includes(offer.status)) return false;
    return round - (offer.answeredRound ?? offer.round) <= quietRounds;
  });
};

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

export const peaceCandidate = ({ world, players, round, catalog, forecast, date, earlier = [] }) => {
  const humans = new Set(list(players).map(fold).filter(Boolean));
  if (!humans.size) return null;
  let control;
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
    if (!peaceLetterAllowed(world, from, to, round)) continue;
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
    if (deficit < STANDING_EVEN || (deficit < 0.25 && weariness < 60 && !resourceShortage(supplies))) continue;
    const view = peaceOutlook(world, war, from, { lost, taken: gain }, date);
    if (view.respite < -.12 && view.momentum > .2 && weariness < 60 && !view.shortage) continue;
    const urgency = Math.max(-.25, Math.min(.25, view.respite - .13 * deficit - .0024 * weariness));
    const priority = deficit * (1 + weariness / 100 + resourceShortage(supplies) + urgency);
    candidates.push({ from, to, lost, gain, weariness, supplies, priority, urgency, peril: view.peril });
  }
  return candidates.sort((a, b) => b.priority - a.priority)[0] ?? null;
};

// The small extra choice is required only on a live opportunity. Normal
// skips keep their original tool. Include it before sizing the folded turn.
export const withPeaceBid = tool => !tool?.schema ? tool : ({
  ...tool,
  schema: {
    ...tool.schema,
    properties: { ...tool.schema.properties, peaceBid: { type: "string", enum: [...PEACE_TERRITORIES, "letter", "fight on"] } },
    required: [...(tool.schema.required ?? []), "peaceBid"],
  },
});

export const peaceDirective = candidate => {
  if (!candidate) return "";
  const { from, to, lost, gain, weariness, supplies } = candidate;
  return [
    `Peace initiative — decide for ${from} now. Its side has lost control of ${Math.round(lost * 100)}% of its home regions and holds ${Math.round(gain * 100)}% of the opposing side's. ${from}: weariness ${Math.round(weariness)}/100, supplies ${Math.round(supplies)}/100.`,
    ...(candidate.peril >= .75 ? ["Your government could lose what remains. Offer a specific concession that preserves it. Consider political compromise if that secures the return of territory."] : []),
    `Approach ${to} first on realistic terms unless there is a concrete reason to keep fighting. Choose peaceBid: "letter" to send your own terms in one diplomaticOutreach letter (speaker ${from}, countries ["${from}"], to ${to}, title, openingMessage and peaceOffer with territory "as held" or "restored" and any other terms); "as held" or "restored" to send that direct proposal without further conditions; "fight on" to send none. No duplicate contact. Never assume acceptance, end the war or speak for ${to}.`,
  ].join("\n");
};

// Prefer a full letter in the government's own words. Only an explicit
// simple bid can create a letter in its absence. Silence is never consent.
export const initiativeOutreach = (payload, candidate, translate) => {
  const letters = list(payload?.diplomaticOutreach);
  if (!candidate || !PEACE_TERRITORIES.includes(payload?.peaceBid)) return letters;
  const { from, to } = candidate;
  if (letters.some(entry => fold(entry?.speaker) === fold(from) && entry.peaceOffer)) return letters;
  const peaceOffer = { territory: payload.peaceBid };
  const terms = termsInWords(peaceOffer, { word: text => translate(text) }).join("; ");
  return [...letters, {
    countries: [from], speaker: from, to,
    title: translate("Peace offered"),
    openingMessage: translate("We propose peace on these terms: {{terms}}.", { terms }),
    peaceOffer,
  }];
};
