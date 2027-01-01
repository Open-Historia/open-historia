/*! Open Historia — foreign affairs on the day of publication. AGPL-3.0-or-later. */
import { publicPairs, storyStillFits, internationalEdition, longEdition, briefForDay } from "../../runtime/internationalCalendar.js";
import { applySettledRelationUpdates } from "./nativeDiplomaticDirector.js";
import { validArticle } from "./worldDispatches.js";

// On short news days and whenever an advance edition has gone stale,
// countries still exchange public signals. These small developments only
// affect relations. A news article can never sign an agreement or end a war.
const briefs = [
  ["Embassies reopen a cultural exchange", "Curators have located the missing loan records for a travelling exhibition. Both embassies have invited the museums to resume preparations.", 1],
  ["Observers dispute election access", "Visiting observers say they were denied access to local hearings. The host commission disputes their account and has asked for a list of the sites involved.", -1],
  ["Universities share research facilities", "Two university networks have opened a joint call for visiting researchers. Both education ministries will review the first placements before extending the programme.", 1],
  ["Visa delays draw a protest", "A delegation missed a public forum after its visas were held up. The foreign ministry has requested an explanation, while consular officials review the files.", -1],
  ["Rescue teams test a shared alert", "Civil protection teams have completed their first joint emergency drill. They exchanged contact lists after a delayed warning exposed a gap in coordination.", 1],
  ["A disputed broadcast strains ties", "A public broadcaster has rejected an embassy complaint about a documentary. Both sides have published their accounts and declined to withdraw them.", -1],
  ["Health officials compare case reports", "Public health teams have reconciled conflicting figures after a joint review. Both ministries will use the corrected figures in their next bulletin.", 1],
  ["Climate talks break for consultations", "Delegates have referred a dispute over who should pay for monitoring stations to their capitals. The draft remains open for amendments.", -1],
];
const relief = ["Families seek news of the missing", "Relief workers have passed lists of missing civilians to both sides. Officials are checking the names and will relay any matches to the families.", 0];
const protest = ["Envoys raise objections to restrictions", "Diplomats have exchanged formal objections over the restrictions. Neither side has offered to change its position.", -1];

function bulletin(pair, slot, t, nameOf) {
  if (pair.status === "restraint") return {
    title: nameOf(pair.a) + " → " + nameOf(pair.b) + " · " + t("Calls for restraint"),
    description: t("Trade stays open"), change: 0,
  };
  const serial = Math.floor(slot.issue / 7) * 3 + ([1, 4, 6].indexOf((slot.issue % 7 + 7) % 7));
  const [title, body, change] = ["war", "ceasefire"].includes(pair.status) ? relief : pair.status === "sanctions" ? protest :
    briefs[(serial % briefs.length + briefs.length) % briefs.length];
  return { title: [nameOf(pair.a), nameOf(pair.b)].join(" / ") + " · " + t(title), description: t(body), change };
}

export function internationalReport({ world, game, slot, saved, t = s => s, nameOf = s => s }) {
  if (!slot || slot.date !== game.gameDate || !internationalEdition(slot.issue)) return null;
  const pairs = publicPairs(world, game);
  const prepared = longEdition(slot.issue) && saved?.assignment?.date === slot.date && saved.article?.date === slot.date &&
    validArticle(saved.article, saved.language) && storyStillFits(saved.assignment, pairs);
  const pair = prepared ? pairs.find(p => (p.a === saved.assignment.a && p.b === saved.assignment.b) ||
    (p.b === saved.assignment.a && p.a === saved.assignment.b)) : briefForDay(pairs, slot);
  if (!pair) return null;
  const { a, b, score } = pair;
  const { title, description, change } = prepared ?
    { ...saved.article, change: { warmer: 2, cooler: -2, unchanged: 0 }[saved.article.relations] } : bulletin(pair, slot, t, nameOf);
  const event = {
    id: "calendar-" + slot.date, date: slot.date, round: game.round, kind: "world", source: "clock",
    concerns: [a, b], places: [a, b].map(name => ({ kind: "country", name })), playerRelated: false,
    title, description,
  };
  const next = Math.min(100, Math.max(-100, score + change));
  if (next === score) return { event };
  const result = applySettledRelationUpdates({
    world, events: [event], stopDate: slot.date, round: game.round,
    updates: [{ a, b, score: next, summary: title, eventIndexes: [0], eventIds: [event.id] }],
  });
  // An incidental story must never evict a saved relationship at the cap.
  const ids = new Set(result.relations.map(row => row.id));
  if (!result.appliedIds.some(id => ids.has(id)) || (world.relations ?? []).some(r => r.id && !ids.has(r.id))) return { event };
  event.description += "\n\n" + t("Relations") + " " + score + " → " + next;
  return { event, relations: result.relations };
}
