/*! Open Historia — a player's war ends only by the player's peace © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A war a player fights ends only by a peace that player makes or accepts:
// an offer taken in the chat (warAndPeace.js acceptPeaceOffer) or the player's
// own terms agreed (answerPeaceProposal), which end it in the ledger
// themselves. The time skip never does. A skip's warUpdates line that ends the
// war, declares a ceasefire in it or takes a player's country out of it is
// refused, with the events it was told by, and what they changed on the map:
// "Russo-Ukrainian peace treaty concluded in Geneva", with four regions given
// back, for a player who had asked for no peace (a player's report, 2026-10-31).
//
// Nor by the player's own order: "an action shouldnt inherently be able to end
// a war, but it offers peace to the opponent" (the owner, 2026-11-03). An ending
// told by an event that carries out an order of a player who fights in that war
// (the event's impacts.actionIds) is refused like any other and handed back in
// `proposals`: the turn puts it to the other side as that player's offer of
// peace (warAndPeace.js turnWarAndPeace). "i conquered czechia fully
// as germany and i want to end the war but somehow my game still thinks im in
// war" (a player's report, 2026-11-03): "retreat troops back to germany, the
// war is over" and "END THE WAR RIGHT NOW" were both thrown away.

import { treatyFromSkip } from "../../runtime/peaceTerms.js";
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { heldCeasefires } from "./heldCeasefires.js";
import { peaceProjection } from "./warAndPeace.js";
import { warAgreement } from "../../runtime/agreementEffects.js";
import { orderOwner } from "../../runtime/humanPolities.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

const ENDING = new Set(["end", "ceasefire"]);

// An event with the land it moves between the given countries (folded names) taken out: transfers, captures,
// fronts and claims that name one of them. A clear_contest only ends a front, and stays; so does the story.
const TERRITORY_PARTIES = ["fromCode", "toCode", "actorCode", "claimantCode"];
const withoutTerritory = (event, sides) => {
  const impacts = event?.impacts && typeof event.impacts === "object" ? event.impacts : null;
  if (!impacts) return event;
  const names = (entry) => TERRITORY_PARTIES.some((field) => sides.has(fold(entry?.[field])));
  const moves = (entry) => names(entry) && fold(entry?.op) !== "clear_contest";
  const next = { ...impacts };
  for (const field of ["regionTransfers", "regionControlOps", "regionClaims"]) {
    if (Array.isArray(impacts[field])) next[field] = impacts[field].filter((entry) => !moves(entry));
  }
  return { ...event, impacts: next };
};

// The events a ledger record names, by id.
const eventIdsOf = (update) => [
  ...list(update?.eventIds),
  ...list(update?.sourceEventIds),
  update?.eventId,
].map(clean).filter(Boolean);

// A skip can describe the very same ending through agreementUpdates.
// Refuse the settlement and its effects together. Merely stripping the
// war clause would still charge its payments and move its territory.
export const holdPlayersAgreements = ({ updates, events, players, resolve = name => name }) => {
  const people = new Set(list(players).map(fold).filter(Boolean));
  const refused = list(updates).filter(update => fold(update?.op) === "start" && warAgreement(update)
    && list(update.parties).some(name => people.has(fold(name)) || people.has(fold(resolve(name)))));
  const ids = new Set(refused.flatMap(eventIdsOf));
  return {
    updates: list(updates).filter(update => !refused.includes(update)),
    events: ids.size ? list(events).filter(event => !ids.has(clean(event.id))) : list(events),
    refused,
  };
};

// A player's offer of peace that waits for its answer IS the peace the war
// may end by. The skip is told to accept one with a peaceTreaties line, and a
// skip that ends the war instead is the other side saying yes: a player's 1973
// game offered North Vietnam peace on the old borders, and twice the skip
// wrote the war's end, "Formal peace treaty ratified, restoring pre-war
// borders", and twice it was refused, with the event that told it, and the
// player was told to offer the peace he had already offered. Such an end is
// handed back in `accepted` (the offer: its own terms, whatever the record
// says), and its events stay: the game makes that peace (warAndPeace.js
// turnWarAndPeace) and ends the war in the ledger itself. Only the other
// side's own end says yes: one the player's order brought about is still that
// player's proposal, and a battle the player loses that carries the end is no
// acceptance of the player's terms (acceptedBy, below).

// updates: the skip's war records, bound to their events. events: the turn's
// events. wars: world.wars before the turn. players: the countries people play.
// orders: the players' orders the turn carried out (the actions, { id,
// ownerCode? }), and game: the game, which says whose each is as the whole game
// reads it (runtime/humanPolities.js orderOwner: its ownerCode, a shared game's
// seat; or the player's in a game with one). An order is never put in the name
// of anyone else: one shared game's order read a field none has, and every end
// any player's order brought about was offered as peace by whichever person
// the war listed first. offers: world.peaceOffers before the turn.
// Hands back what is kept, what was refused, the offers of peace the players' orders make
// ([{ warId, from, update }]) and the players' offers the skip's end accepts ([{ warId, from, to, update }]).
export const holdPlayersWars = ({ updates = [], events = [], wars = [], players = [], orders = [], offers = [], game = null, world, resolve, catalog } = {}) => {
  const played = new Set(list(players).map(fold).filter(Boolean));
  const pause = heldCeasefires(wars, list(events), { world, resolve, catalog });
  if (!played.size && !pause) return { updates: list(updates), events: list(events), refused: [], proposals: [], accepted: [] };
  const warOf = new Map(list(wars).map((war) => [fold(war?.id), war]));
  const sidesOf = (war) => [...list(war?.sideA), ...list(war?.sideB)];
  const fights = (war) => sidesOf(war).some((name) => played.has(fold(name)));
  const eventOf = new Map(list(events).map((event) => [clean(event?.id), event]));
  const orderOf = new Map(list(orders).map((order) => [clean(order?.id), order]).filter(([id]) => id));
  // Only an order the player actually wrote can initiate peace through
  // a skip. The story may cite a supply order, an automated response, or
  // two players' orders in the same event. None can sign for someone
  // else. Distinguish such a citation from an independent enemy reply
  // so a blocked order cannot instead accept an outstanding offer.
  const orderedBy = (update, war) => {
    const fighting = sidesOf(war).filter((name) => played.has(fold(name)));
    const owners = new Set();
    for (const id of eventIdsOf(update)) {
      for (const cited of list(eventOf.get(id)?.impacts?.actionIds)) {
        const order = orderOf.get(clean(cited));
        if (!order || order.byAdvisor || (order.source && fold(order.source) !== "manual")
          || order.unitRevert || fold(order.kind) === "chat") return null;
        const owner = fold(orderOwner(order, game));
        const by = owner && fighting.find((name) => fold(name) === owner);
        if (!by) return null;
        owners.add(clean(by));
      }
    }
    return owners.size > 1 ? null : [...owners][0] || "";
  };

  // A player's open offer in a war, to a country nobody plays on the other side of it.
  const sideOf = (war, name) => (list(war?.sideA).some((member) => fold(member) === fold(name)) ? 0 : list(war?.sideB).some((member) => fold(member) === fold(name)) ? 1 : -1);
  const offerIn = (war, update) => list(offers).find((offer) => fold(offer?.status) === "open" && fold(offer?.warId) === fold(war?.id)
    && list(update?.actors).some(name => fold(name) === fold(offer?.to))
    && played.has(fold(offer?.from)) && !played.has(fold(offer?.to))
    && sideOf(war, offer?.from) >= 0 && sideOf(war, offer?.to) === 1 - sideOf(war, offer?.from)) ?? null;
  // An end is the other side taking the offer only when it is that side's doing: its actors name the country the offer
  // was put to, and none of the events telling it is a fight (event.combatants, from both sides of the war). The battle
  // the player loses carries the war's end too (the war ledger's rules), and a defeat is no yes to the player's terms.
  const fought = (event, war) => {
    const sides = new Set(list(event?.combatants).map((name) => sideOf(war, name)));
    return sides.has(0) && sides.has(1);
  };
  const acceptedBy = (war, offer) => (!world || !peaceProjection(world, war, {
    from: offer.from, to: offer.to, terms: offer.terms, regions: list(catalog ?? getPrimedScenarioRegionCatalog()), players,
  })?.error)
    // (And only a peace the turn can make, as it will try it, warAndPeace.js turnWarAndPeace: an end that
    // accepts what cannot be made is refused with its events, for they would tell a peace there is none of.)
    && treatyFromSkip({ from: offer?.to, to: offer?.from, wars, players, offers }).treaty?.accepts === offer?.id;

  const proposals = [];
  const accepted = [];
  const refused = list(updates).filter((update) => {
    const war = warOf.get(fold(update?.id));
    if (pause?.blocks(update, eventIdsOf(update).map(id => eventOf.get(id)).filter(Boolean))) return true;
    if (!war || !fights(war)) return false;
    const op = fold(update?.op);
    const ending = ENDING.has(op) || (op === "leave" && list(update?.actors).some((name) => played.has(fold(name))));
    if (!ending) return false;
    // A ceasefire leaves borders unsettled. Leaving a coalition applies
    // only to its departing participant. Neither offers a final settlement.
    if (op !== "end" || eventIdsOf(update).some(id => fought(eventOf.get(id), war))) return true;
    const by = orderedBy(update, war);
    if (by === null) return true;
    if (by) {
      if (!proposals.some((entry) => entry.warId === clean(war.id) && fold(entry.from) === fold(by))) proposals.push({ warId: clean(war.id), from: by, update });
      return true;
    }
    const offer = offerIn(war, update);
    if (offer && acceptedBy(war, offer)) {
      if (!accepted.some((entry) => entry.warId === clean(war.id))) accepted.push({
        warId: clean(war.id), offerId: clean(offer.id), from: clean(offer.from), to: clean(offer.to), update,
      });
    }
    return true;
  });
  const protectedEvents = pause?.events ?? list(events);
  if (!refused.length) return { updates: list(updates), events: protectedEvents, refused, proposals, accepted };

  // (The events that tell an accepted peace stay: it is made. It is made on the offer's own terms, so they tell
  // it and no more: what they would move between the two sides on the map, makePeace moves by the terms.)
  const peaceIn = new Set(accepted.map((entry) => entry.update));
  const telling = new Set(refused.filter((update) => !peaceIn.has(update)).flatMap(eventIdsOf));
  const warsOfPeace = new Map();
  for (const entry of accepted) for (const id of eventIdsOf(entry.update)) warsOfPeace.set(id, [...(warsOfPeace.get(id) ?? []), warOf.get(fold(entry.warId))]);
  const kept = protectedEvents.filter((event) => !telling.has(clean(event?.id))).map((event) => {
    const peaceWars = warsOfPeace.get(clean(event?.id));
    return peaceWars ? withoutTerritory(event, new Set(peaceWars.flatMap(sidesOf).map(fold))) : event;
  });
  return { updates: list(updates).filter((update) => !refused.includes(update)), events: kept, refused, proposals, accepted };
};

// A peace event is drafted before the map advances. Only a signature on
// this exact offer can confirm its story. Keep its references and privacy
// if a conquest, a separate settlement or a change of borders intervened.
export function reviewPeaceEvents(world, entries, idMap, t, nameOf) {
  const signed = new Set(), changed = new Map();
  for (const entry of entries) {
    if (list(world?.peaceOffers).some(offer => offer.id === entry.offerId && offer.status === "accepted")) {
      signed.add(entry);
      continue;
    }
    for (const id of eventIdsOf(entry.update)) changed.set(idMap.get(id) ?? id, entry);
  }
  const correct = event => {
    const entry = changed.get(event.id);
    if (!entry) return event;
    const parties = [entry.from, entry.to].map(name => nameOf(name)).join(" · ");
    return {
      ...event, title: t("Peace talks"), description: parties + " · " + t("No peace treaty was signed."),
      quote: null, npcReaction: null, digest: null,
    };
  };
  return { signed, correct };
}
