/*! Open Historia — the player's diplomatic actions toward one country. AGPL-3.0-or-later (see LICENSE). */
import { openOfferBetween, peaceContact, warBetween } from "../../runtime/peaceTerms.js";
import { resolveScriptedPolityIdentity } from "../../runtime/polityIdentity.js";
import { warPolityKey } from "../../runtime/warRecord.js";

// Keep the stable name on an order and in the private thread. The translated
// country name on the map is only a label, never a diplomatic identity.
export const countryActions = ({ world, actor, country, shared = false, people = [], unseen = false }) => {
    if (!world || !country || !actor) return null;
    const player = resolveScriptedPolityIdentity(world, actor);
    const target = resolveScriptedPolityIdentity(world, country);
    if (!player || !target || warPolityKey(player) === warPolityKey(target)) return null;
    // Nothing about the next diplomatic situation before its event is seen.
    if (unseen) return { target, form: "", declare: false };
    const war = warBetween(world.wars, player, target);
    if (war) {
        const open = openOfferBetween(world.peaceOffers, player, target);
        const address = open ? target : peaceContact(war, player, target, people);
        return { target, form: "peace", declare: false, ...(address && warPolityKey(address) !== warPolityKey(target) ? { address } : {}) };
    }
    const person = people.some(name => warPolityKey(name) === warPolityKey(target));
    return { target, form: person ? "treaty" : shared ? "" : "deal", declare: !person && !shared };
};

// A card can open a composer, never send terms. The thread rechecks its own
// live permissions, including previously received terms and outstanding offers.
export const countryComposer = (request, { player, counterpart, canProposePeace, canProposeTreaty, treatyCounterpart, peaceWar }) => {
    if (!request || !player || !counterpart || warPolityKey(request.actor) !== warPolityKey(player)
        || warPolityKey(request.target) !== warPolityKey(counterpart)) return "";
    if (request.form === "peace" && canProposePeace && peaceWar) return "peace";
    if (request.form === "treaty" && canProposeTreaty && !peaceWar) return "treaty";
    if (request.form === "deal" && !peaceWar && warPolityKey(treatyCounterpart) === warPolityKey(counterpart)) return "deal";
    return "";
};
