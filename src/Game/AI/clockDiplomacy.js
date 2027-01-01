/*! Open Historia — diplomacy and the campaign calendar. AGPL-3.0-or-later (see LICENSE). */
import { chargeRefusals, normalizeEventEntry } from "../../runtime/gameState.js";
import { advanceInstitutionLifecycleCore, institutionBusinessDue } from "../../runtime/institutionLifecycleCore.js";
import { planCovertOperations } from "../../runtime/spycraft.js";
import { publicRecord } from "../../runtime/internationalCalendar.js";
import { samePeaceTerms, standingOf, termsOffered, termsOfLetter, withMoreTerms } from "../../runtime/peaceTerms.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { applyPuppetUpdates, applySettledRelationUpdates, revealPuppetsToSpies } from "./nativeDiplomaticDirector.js";
import { applyWorldStorylineUpdates } from "./nativeWorldDirector.js";
import { borderLetters, declarationLetters, protestLetters } from "./countryLetters.js";
import { peaceCandidates } from "./peaceInitiative.js";
import { foldGeneratedChatsIntoStorage } from "./chatFold.js";

const rows = list => Array.isArray(list) ? list : [];
const key = value => String(value ?? "").trim().toLowerCase();
const same = (left, right) => key(left) === key(right);

// A government may open talks, never accept on the player's behalf. Draw
// the letter and the actual offer from the same assessment of the map.
export function clockOutreach({ world, game, catalog, t }) {
  const candidates = peaceCandidates({ world, catalog, date: game.gameDate, round: game.round, players: humanCountriesOf(game) });
  for (const candidate of candidates) {
    const { from, to, lost, gain, weariness, previous, dependency } = candidate;
    if (candidate.claim) {
      const { wire, terms } = candidate.claim;
      if (!samePeaceTerms(withMoreTerms(termsOfLetter(wire), { from, to }), terms)) continue;
      return [{ countries: [from], speaker: from, to, title: t("Peace offered"),
        openingMessage: t("Would you consider these terms to end the war?"), peaceOffer: wire }];
    }
    const bid = termsOffered({ offerer: from, receiver: to, standing: standingOf({ lost, taken: gain }), weariness,
      urgency: candidate.urgency });
    const payment = bid.reparations;
    const peaceOffer = dependency ? {
      territory: "restored", moreTerms: "puppet~" + from + "~" + dependency,
    } : {
      territory: candidate.restoreBorders ? "restored" : bid.territory,
      ...(payment ? {
        reparationsPayer: payment.payer, reparationsPercent: payment.share * 100, reparationsYears: payment.years,
      } : {}),
    };
    if (dependency) {
      // Validate the wire form too. Punctuation in a custom name must
      // not turn a concession into an offer to restore borders for free.
      const read = withMoreTerms(termsOfLetter(peaceOffer), { from, to });
      if (!samePeaceTerms(read, { territory: "restored", puppet: { subject: from, overlord: to, kind: dependency } })
          || (previous && samePeaceTerms(read, previous.terms))) continue;
    } else if (previous && !candidate.setback && previous.terms.territory === peaceOffer.territory) {
      // Tiny daily fluctuations in fatigue do not warrant the same letter
      // every few months. Another war may still need the player's attention.
      const old = previous.terms.reparations;
      const before = same(old?.payer, from) ? old.share * old.years : 0;
      const now = payment ? payment.share * payment.years : 0;
      if (now - before < .01) continue;
    }
    const openingMessage = dependency
      ? t("We can accept your authority in exchange for the return of our territory. Would you agree to these terms?")
      : candidate.setback ? t("Our position has worsened since our last offer. Would you consider revised terms?")
        : lost >= .8 ? t("We have lost control of most of our territory. We want to end the fighting on these terms.")
          : weariness >= 75 ? t("Our people are exhausted by the war. Can we agree on these terms?")
            : t("Would you consider these terms to end the war?");
    return [{ countries: [from], speaker: from, to, title: t("Peace offered"), openingMessage, peaceOffer }];
  }
  return [];
}

export async function prepareClockLetters({ before, world, baseGame, game, catalog, t, deliver, events = [], presence }) {
  const letters = [];
  const outreach = clockOutreach({ world, game, catalog, t });
  const pending = rows(world.callsToArms).some(call => call.status === "open" && !key(call.messageId)
    && humanCountriesOf(game).some(person => same(person, call.ally)));
  if (outreach.length || pending) {
    world = await deliver({ world, baseGame, nextGame: game, result: { outreach }, generatedChats: letters });
  }
  letters.push(...declarationLetters({ before, world, game, events, letters, t }));
  letters.push(...protestLetters({ before, world, game, events, letters, t }));
  world = borderLetters({ world, game, presence, letters, t });
  return { world, letters };
}

// Institution case histories can contain private invitations, reasons and
// votes. Announce a public departure without exposing its correspondence.
// A private deadline belongs only to the governments handling that case.
export function clockInstitutions({ world, game, events, t, nameOf }) {
  const date = game.gameDate;
  const withdrawals = new Map();
  if (!institutionBusinessDue(world, date)) return { world, withdrawals };
  const people = humanCountriesOf(game);
  const lifecycle = advanceInstitutionLifecycleCore({ world, date, playerCountry: game.country, people });
  for (const [index, result] of lifecycle.applied.entries()) {
    const { institutionId, caseId, polity, action } = result;
    const body = world.institutions.byId[institutionId];
    const record = body.lifecycleCases?.[caseId];
    const event = lifecycle.events[index];
    if (!record || !event) continue;
    const leaving = action === "withdrawn";
    if (leaving) {
      if (!withdrawals.has(institutionId)) withdrawals.set(institutionId, new Set());
      withdrawals.get(institutionId).add(polity);
    }
    const member = rows(body.members).find(row => same(row.polity, polity));
    const visible = leaving && publicRecord(body) && publicRecord(body.charter ?? {}) && publicRecord(member)
      && publicRecord(record) && member.status === "member";
    const readers = people.filter(person => [polity, record.initiatedBy].some(party => same(person, party)));
    if (!visible && !readers.length) continue;
    const args = { name: nameOf(body.name || body.shortName || institutionId), subject: nameOf(polity), polity: nameOf(polity) };
    const [title, description] = leaving
      ? ["{{subject}} Leaves {{name}}", "{{polity}} leaves {{name}}."]
      : ["invitation", "founding-invitation"].includes(record.kind)
        ? ["Invitation for {{subject}} to Join {{name}} Lapses", "The invitation for {{polity}} to join {{name}} lapsed without an answer."]
        : record.kind === "application"
          ? ["Application by {{subject}} to Join {{name}} Lapses", "The application by {{polity}} to join {{name}} lapsed without a decision."]
          : ["Pending Motion in {{name}} Lapses", "A pending motion in {{name}} lapsed without a decision."];
    const entry = normalizeEventEntry({
      ...event, id: "clock-" + event.id + "-" + caseId, round: game.round,
      title: t(title, args), description: t(description, args), notable: true,
      ...(visible ? {} : { audience: readers }),
      concerns: [polity], places: polity ? [{ kind: "country", name: polity }] : [],
    }, events.length);
    if (entry) events.push(entry);
  }
  return { world: lifecycle.world, withdrawals };
}

// Resolve routine missions at the end of one full clock period. A public
// expulsion affects the same relation and cites the same event as a jump.
export function clockIntelligence({ world, baseGame, game, events, resolve }) {
  const covertOperations = planCovertOperations(world, { round: game.round, playerPolity: game.country });
  const result = resolve({ world, baseGame, nextGame: game, freshEvents: events, clock: true, result: { covertOperations } });
  const updates = result.espionageRelationUpdates;
  return updates.length ? applySettledRelationUpdates({
    world: result.world, updates, events, stopDate: game.gameDate, round: game.round, limit: Infinity,
  }).world : result.world;
}

// The chat may have changed since the clock began preparing a day. Fold
// both kinds of letter into the newest threads, then charge a refusal once,
// in the same write as the loyalty change and any resulting storyline.
export function commitClockDiplomacy(latest, patch, letters = [], espionage = true) {
  const { game } = patch;
  let chats = patch.chats ?? latest.chats ?? [];
  if (letters.length) {
    chats = foldGeneratedChatsIntoStorage(chats, letters, { stampTime: game.gameDate });
    patch.chats = chats;
  }
  const { refusedDemands, charged } = chargeRefusals(chats, patch.world.chargedRefusals);
  if (refusedDemands.length) {
    const options = { stopDate: game.gameDate, round: game.round, events: patch.events, limit: Infinity };
    const result = applyPuppetUpdates({ ...options, world: patch.world, updates: [], refusedDemands });
    patch.world = { ...patch.world, puppets: result.puppets, chargedRefusals: charged };
    if (result.storylineSeeds.length) {
      const stories = applyWorldStorylineUpdates({ ...options, world: patch.world, updates: result.storylineSeeds });
      patch.world.storylines = stories.world.storylines;
    }
  }
  if (espionage) patch.world = revealPuppetsToSpies(patch.world, game.gameDate);
}
