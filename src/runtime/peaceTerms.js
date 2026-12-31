/*! Open Historia — peace: offers, terms and reparations © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "A peace offer the player accepts or declines, with war weariness." "Also
// have war weariness, wars that end with terms and reparations."
//
// A war used to end when the story said so, and that was all an ending was.
// Now a war can end ON TERMS, and the game carries them out.
//
// TERMS are the ground and the money, and whatever else the two agree:
//
//   the ground      "as held": each side keeps what it holds as the peace is
//                   made (what was taken is ceded); or "restored": every
//                   region goes back to whose it lawfully was (a white peace)
//   reparations     one side pays the other a share of its economy a year,
//                   for so many years (world.reparations); or nobody pays
//
// and, "make peace treaties be able to take all territory as well, transfer
// certain regions in exchange for peace, turn into a puppet state, and do
// anything else" (the owner, 2026-11-03):
//
//   annexed         one of the two gives up all its land to the other:
//                   { country, by }
//   cessions        named regions pass to one of the two from the other:
//                   [{ region, to }], the region by its name on the map
//   puppet          one of the two becomes the other's puppet:
//                   { subject, overlord, kind } (runtime/puppets.js kinds)
//   conditions      anything else, in words ("the Rhineland is demilitarised"):
//                   the game cannot carry these out itself, so the next time
//                   skip is told them with the peace and carries them out
//
// Each of the four is left out of the terms when they have none.
//
// WHO OFFERS PEACE, AND WHEN, is the AI's to decide, never a formula's: "make
// it so it only happens when the simulation says the country sends a peace
// treaty, it should not be fully deterministic anymore" (the owner,
// 2026-10-30). The game only checks what it is told and keeps it:
//
//   an offer        (world.peaceOffers) a country nobody plays offers a
//                   person peace in a letter of the time skip's
//                   (offerFromSkip), or a leader does in a chat reply; a
//                   person puts terms to an enemy in that enemy's chat, and
//                   its leader's reply accepts, declines or counters. Each
//                   offer is shown in the chat it was made in, with its terms
//   a treaty        two countries nobody plays make peace when the skip says
//                   they did (treatyFromSkip)
//
// The figures below (standingOf, termsWorth, wouldAccept, termsOffered) no
// longer decide anything: they are what the game reckons the terms are worth
// to a country, told to the model beside its war's other figures
// (AI/warStatsPrompt.js), whose decision it stays.
//
// REPARATIONS are paid turn by turn out of the payer's economy: on the
// backend of its sheet (runtime/statsBackend.js) the payer's public debt
// rises by what it paid and the receiver's falls, so what each has to spend
// on its forces follows (runtime/militaryFunding.js).
//
// Pure, and loads in plain Node.

import { asksForCeasefire, canPauseWar, readCeasefire, validCeasefire } from "./ceasefire.js";
import { isCanonicalGameDate } from "./gameDates.js";
import { PUPPET_KINDS, puppetKindLabel } from "./puppets.js";
import { MAX_WAR_SIDE_MEMBERS, keepOpenRows, cleanWarId } from "./warRecord.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { fillSlots } from "./phraseBook.js";

export const TERRITORY_AS_HELD = "as held";
export const TERRITORY_RESTORED = "restored";
export const PEACE_TERRITORIES = Object.freeze([TERRITORY_AS_HELD, TERRITORY_RESTORED]);
export const OFFER_STATUSES = Object.freeze(["open", "accepted", "declined", "lapsed", "withdrawn"]);

// What a fresh country expects to better its standing by if it fights on, and
// a spent one to worsen it by: at half-weary it expects the war to end as it stands.
export const PEACE_HOPE = 0.2;
// How long an open offer stands, in turns.
export const PEACE_OFFER_STANDS_ROUNDS = 4;
// How far apart two sides' standings must be for one to be "losing".
export const STANDING_EVEN = 0.08;
// Reparations: the share of its GDP a year a beaten country pays at the worst, the least worth writing down, and for how long.
export const REPARATIONS_SHARE_MOST = 0.04;
export const REPARATIONS_SHARE_LEAST = 0.005;
export const REPARATIONS_YEARS_LEAST = 3;
export const REPARATIONS_YEARS_MOST = 12;
// The most reparations terms an AI may write: a share of the payer's GDP a year, and years.
export const REPARATIONS_SHARE_CAP = 0.1;
export const REPARATIONS_YEARS_CAP = 20;
export const OFFERS_KEPT_MOST = 24;
// Who made an offer: a time skip's letter, a leader's chat reply, a person's own terms, a leader's counter to them.
export const OFFER_SOURCES = Object.freeze(["skip", "chat", "player", "counter"]);
export const REPARATIONS_KEPT_MOST = 24;
// The most regions one peace cedes by name, the most other conditions it carries, and how long one may be.
// A coalition can divide even a large country by province. Keep a
// finite bound while leaving enough room for every 2016 government.
export const PEACE_CESSIONS_MOST = 256;
export const PEACE_CONDITIONS_MOST = 6;
export const PEACE_CONDITION_CHARS = 220;
// The puppet a peace makes when its terms do not say which kind.
export const PEACE_PUPPET_KIND = "satellite";
// What each kind of term is worth to the country it favours (termsWorth), the ground being 1 at the most.
export const ANNEXED_WORTH = 1;
export const PUPPET_WORTH = 0.6;
export const CESSION_WORTH = 0.05;
export const CESSIONS_WORTH_MOST = 0.5;

const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const within = (value, least, most) => Math.min(most, Math.max(least, value));
const figure = (value) => {
  const read = Number(value);
  return Number.isFinite(read) ? read : 0;
};
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;

// ---- terms ----------------------------------------------------------------------------------

// Reparations as they are kept in terms: { payer, receiver, share, years } or null.
const normalizePayment = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const payer = clean(raw.payer);
  const receiver = clean(raw.receiver);
  const share = figure(raw.share);
  const years = Math.round(figure(raw.years));
  if (!payer || !receiver || fold(payer) === fold(receiver) || !(share >= REPARATIONS_SHARE_LEAST / 2) || !(years >= 1)) return null;
  return { payer, receiver, share: round(within(share, 0, 0.2), 4), years: Math.min(30, years) };
};

// The terms beyond the ground and the money (annexed, cessions, puppet,
// conditions), each only where there is one: a country annexed is nobody's
// puppet, and a region is ceded once.
const normalizeExtras = (raw) => {
  const annexedCountry = clean(raw?.annexed?.country);
  const annexed = annexedCountry ? { country: annexedCountry, by: clean(raw.annexed.by) } : null;
  const seen = new Set();
  const cessions = [];
  for (const entry of list(raw?.cessions)) {
    const region = clean(entry?.region);
    const to = clean(entry?.to);
    if (!region || !to || seen.has(fold(region)) || cessions.length >= PEACE_CESSIONS_MOST) continue;
    seen.add(fold(region));
    cessions.push({ region, to });
  }
  const subject = clean(raw?.puppet?.subject);
  const kind = fold(raw?.puppet?.kind);
  const puppet = subject && fold(subject) !== fold(annexedCountry) && fold(subject) !== fold(raw?.puppet?.overlord)
    ? { subject, overlord: clean(raw.puppet.overlord), kind: PUPPET_KINDS.includes(kind) ? kind : PEACE_PUPPET_KIND }
    : null;
  const conditions = [...new Set(list(raw?.conditions).map((text) => clean(text, PEACE_CONDITION_CHARS)).filter(Boolean))].slice(0, PEACE_CONDITIONS_MOST);
  return {
    ...(annexed ? { annexed } : {}),
    ...(cessions.length > 0 ? { cessions } : {}),
    ...(puppet ? { puppet } : {}),
    ...(conditions.length > 0 ? { conditions } : {}),
  };
};

export const normalizeTerms = (raw) => asksForCeasefire(raw)
  ? { ceasefireDays: validCeasefire(raw) ? raw.ceasefireDays : 0 }
  : ({
  territory: PEACE_TERRITORIES.includes(raw?.territory) ? raw.territory : TERRITORY_RESTORED,
  reparations: normalizePayment(raw?.reparations),
  ...normalizeExtras(raw),
});

// How a war stands for one country against the other side, from -1 (it has
// lost everything and taken nothing) to 1 (the reverse).
//   lost     the share of its own ground the other side holds
//   taken    the share of the other side's ground it holds
export const standingOf = ({ lost = 0, taken = 0 } = {}) => within(figure(taken), 0, 1) - within(figure(lost), 0, 1);

// The terms a country would offer, by how the war stands for it.
//   offerer, receiver   who offers, and to whom
//   standing            standingOf for the offerer
//   weariness           the offerer's, 0 to 100
export const termsOffered = ({ offerer = "", receiver = "", standing = 0, weariness = 0, urgency = 0 } = {}) => {
  const stands = within(figure(standing), -1, 1);
  if (stands > -STANDING_EVEN && stands < STANDING_EVEN) return normalizeTerms({ territory: TERRITORY_RESTORED });
  // Winning, and weary all the same: it keeps what it holds and asks nothing more.
  if (stands >= STANDING_EVEN) return normalizeTerms({ territory: TERRITORY_AS_HELD });
  // Losing: it cedes what it has lost, and pays; the worse it stands and the wearier it is, the more and the longer.
  const plight = within(-stands * 0.7 + (within(figure(weariness), 0, 100) / 100) * 0.3 + within(figure(urgency), -.25, .25), 0, 1);
  const share = REPARATIONS_SHARE_MOST * plight;
  const years = Math.round(REPARATIONS_YEARS_LEAST + (REPARATIONS_YEARS_MOST - REPARATIONS_YEARS_LEAST) * plight);
  return normalizeTerms({
    territory: TERRITORY_AS_HELD,
    reparations: share >= REPARATIONS_SHARE_LEAST ? { payer: offerer, receiver, share, years } : null,
  });
};

// How good terms are for one country, before clipping: what it keeps or gives up
// of the ground as the war stands for it, and what it is paid or pays.
//   standing   standingOf for that country
const autonomyCost = kind => PUPPET_WORTH * (kind === "client" ? .4 : kind === "protectorate" ? .7 : 1);
const termsValue = (terms, country, standing = 0, autonomy = false, land = null) => {
  const read = normalizeTerms(terms);
  const ground = read.territory === TERRITORY_AS_HELD ? within(figure(standing), -1, 1) : 0;
  const payment = read.reparations;
  const paid = !payment ? 0 : (payment.share * payment.years) / (REPARATIONS_SHARE_MOST * REPARATIONS_YEARS_MOST);
  const money = !payment ? 0 : fold(payment.receiver) === fold(country) ? paid : fold(payment.payer) === fold(country) ? -paid : 0;
  // (Annexed, a puppet, regions ceded: worth as much to the one that gains as it costs the one that loses.)
  const mine = (name) => fold(name) === fold(country);
  const annexed = !read.annexed ? 0 : mine(read.annexed.country) ? -ANNEXED_WORTH : ANNEXED_WORTH;
  // The rough value shown for a subordination is stable across kinds.
  // The actual negotiator values powers it can retain under the deal.
  const puppet = !read.puppet ? 0 : (autonomy ? autonomyCost(read.puppet.kind) : PUPPET_WORTH) *
    (mine(read.puppet.subject) ? -1 : 1);
  const ceded = list(read.cessions).reduce((sum, entry) => sum + (mine(entry.to) ? CESSION_WORTH : -CESSION_WORTH), 0);
  // A named exchange is priced from the map in a negotiation. With no
  // map (a rough comparison or an old save) keep the former estimate.
  const borders = Number.isFinite(land) ? land : ground + within(ceded, -CESSIONS_WORTH_MOST, CESSIONS_WORTH_MOST);
  return borders + 0.5 * money + annexed + puppet;
};

export const termsWorth = (terms, country, standing = 0) => within(termsValue(terms, country, standing), -1, 1);

// Advice for the negotiating government. In a peace as held, today's ground
// appears on BOTH sides of the comparison. A serious setback must also reduce
// the hope of recovering ground, especially when supplies are running low.
// Pressure can erase optimism, never add a second penalty to exhaustion.
// Compare the full terms before clipping: losing the last region must
// not make paying reparations or giving up independence cost nothing.
export const peaceMargin = ({ terms, country = "", standing = 0, weariness = 0, shortage = 0, outlook } = {}) => {
  if (asksForCeasefire(terms)) {
    if (!validCeasefire(terms)) return -1;
    // A longer pause costs the side with momentum more. A government
    // short of supplies might still accept a week to regroup.
    const respite = Number.isFinite(outlook?.respite) ? outlook.respite
      : .24 * within(figure(weariness), 0, 100) / 100 + .15 * within(figure(shortage), 0, 1) - .13 * within(figure(standing), -1, 1);
    return respite - .025 - .08 * Math.log2(1 + terms.ceasefireDays / 30);
  }
  const position = within(figure(standing), -1, 1);
  const weary = within(figure(weariness), 0, 100) / 100;
  const optimism = 1 - 2 * weary;
  const pressure = Math.max(0, -position) * (1 + within(figure(shortage), 0, 1));
  const hopes = position + PEACE_HOPE * (optimism - Math.min(Math.max(0, optimism), pressure));
  const bid = normalizeTerms(terms);
  const dependent = bid.puppet && fold(bid.puppet.subject) === fold(country);
  const extinction = bid.annexed && fold(bid.annexed.country) === fold(country);
  // Preserving a government under another power can be preferable to
  // its disappearance. Nothing in that argument favours annexation.
  const continuity = dependent && !extinction
    ? autonomyCost(bid.puppet.kind) * .74 * within(figure(outlook?.peril), 0, 1) ** 2 : 0;
  const map = outlook?.appraise?.(bid);
  // Compare the same ground on both sides. A government holding the
  // proposed line already gains nothing merely by drawing it again.
  const alternative = hopes + within(figure(outlook?.swing), -1, 1) + (map ? map.current - position : 0);
  const value = termsValue(bid, country, position, true, map?.value) + continuity - alternative;
  return extinction ? Math.min(-.01, value) : value;
};

export const wouldAccept = options => peaceMargin(options) >= -1e-9;

// Names in a list: "A", "A and B", "A, B and C".
const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// The regions ceded, by who receives them: [{ to, regions }].
export const cessionsByReceiver = (cessions) => {
  const by = new Map();
  for (const entry of list(cessions)) {
    const key = fold(entry?.to);
    if (!key || !clean(entry?.region)) continue;
    if (!by.has(key)) by.set(key, { to: clean(entry.to), regions: [] });
    by.get(key).regions.push(clean(entry.region));
  }
  return [...by.values()];
};

// Terms as their parts, each written by `words` (the English below unless
// given): `say(pattern, values)` fills a whole pattern, `word(text)` a fixed
// piece, `list(names)` names in a list. A host writes a peace two players make
// in the language of their world with them (multiplayer/host/worldWords.js),
// from the same patterns the language packs translate.
const ENGLISH_TERMS_WORDS = Object.freeze({ say: fillSlots, word: (text) => text, list: listed });
export const termsInWords = (terms, words = ENGLISH_TERMS_WORDS) => {
  const { say, word, list: names } = { ...ENGLISH_TERMS_WORDS, ...words };
  const read = normalizeTerms(terms);
  if (validCeasefire(read)) return [
    say("Ceasefire · {{days}} d", { days: read.ceasefireDays }),
    word("Both sides hold their positions. Borders stay unsettled."),
  ];
  const held = read.territory === TERRITORY_AS_HELD;
  const ground = read.cessions?.length
    ? word(held ? "each side keeps all other regions it controls" : "all other regions return to their prewar owners")
    : word(held ? "each side keeps the ground it holds" : "every region goes back to whose it was before the war");
  const payment = read.reparations;
  const parts = [read.annexed ? say("{{country}} is annexed: all its land passes to {{value}}", { country: read.annexed.country, value: read.annexed.by || word("the other side") }) : ground];
  for (const { to, regions } of cessionsByReceiver(read.cessions)) parts.push(say(regions.length === 1 ? "{{listed}} passes to {{to}}" : "{{listed}} pass to {{to}}", { listed: names(regions), to }));
  if (read.puppet) {
    const kind = word(puppetKindLabel(read.puppet.kind));
    parts.push(read.puppet.overlord
      ? say("{{subject}} becomes {{overlord}}'s {{puppetKindLabel}}", { subject: read.puppet.subject, overlord: read.puppet.overlord, puppetKindLabel: kind })
      : say("{{subject}} becomes the other side's {{puppetKindLabel}}", { subject: read.puppet.subject, puppetKindLabel: kind }));
  }
  parts.push(payment
    ? say(payment.years === 1
      ? "{{payer}} pays {{receiver}} reparations of {{round}}% of its economy a year for {{years}} year"
      : "{{payer}} pays {{receiver}} reparations of {{round}}% of its economy a year for {{years}} years", {
      payer: payment.payer, receiver: payment.receiver, round: round(payment.share * 100, 2), years: payment.years,
    })
    : word("nobody pays reparations"));
  if (read.conditions) parts.push(say("and: {{conditions}}", { conditions: read.conditions.join("; ") }));
  return parts;
};

// Terms in a line, for the story and for whoever reads the game.
export const describeTerms = (terms) => termsInWords(terms).join("; ");

/// ---- offers ---------------------------------------------------------------------------------

// world.peaceOffers: { id, warId, from, to, terms, date, round, status, answeredRound?, source?, chatId?, messageId? }
//   source      who made it (OFFER_SOURCES)
//   chatId      the thread it was made in, where it is known
//   messageId   the message that carries it there, where it is known
export const normalizePeaceOffer = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = clean(raw.id, 80);
  const warId = clean(raw.warId);
  const from = clean(raw.from);
  const to = clean(raw.to);
  if (!id || !warId || !from || !to || fold(from) === fold(to)) return null;
  if (asksForCeasefire(raw.terms) && !validCeasefire(raw.terms)) return null;
  const status = OFFER_STATUSES.includes(raw.status) ? raw.status : "open";
  const answered = Math.round(figure(raw.answeredRound));
  const chatId = clean(raw.chatId, 120);
  const messageId = clean(raw.messageId, 120);
  return {
    id,
    warId,
    from,
    to,
    terms: normalizeTerms(raw.terms),
    date: clean(raw.date, 40),
    round: Math.max(0, Math.round(figure(raw.round))),
    status,
    ...(status !== "open" && answered > 0 ? { answeredRound: answered } : {}),
    ...(status !== "open" && isCanonicalGameDate(raw.answeredDate) ? { answeredDate: clean(raw.answeredDate, 40) } : {}),
    ...(Number.isFinite(raw.netLossAtOffer) && Math.abs(raw.netLossAtOffer) <= 1
      ? { netLossAtOffer: round(raw.netLossAtOffer, 4) } : {}),
    ...(status !== "open" && clean(raw.counteredBy, 80) ? { counteredBy: clean(raw.counteredBy, 80) } : {}),
    ...(OFFER_SOURCES.includes(raw.source) ? { source: raw.source } : {}),
    ...(chatId ? { chatId } : {}),
    ...(messageId ? { messageId } : {}),
  };
};

export const normalizePeaceOffers = (value) => {
  const kept = new Map();
  for (const raw of list(value)) {
    const offer = normalizePeaceOffer(raw);
    if (offer) kept.set(offer.id, offer);
  }
  // (An open offer is never cut: runtime/warRecord.js keepOpenRows.)
  return keepOpenRows([...kept.values()], OFFERS_KEPT_MOST, (offer) => offer.status === "open");
};

// The offers that wait for an answer from one country ("" for anybody's).
export const openOffersFor = (offers, country = "") => normalizePeaceOffers(offers).filter((offer) => offer.status === "open" && (!fold(country) || fold(offer.to) === fold(country)));

// The open offer between two countries, made by either: null for none.
export const openOfferBetween = (offers, a, b) => normalizePeaceOffers(offers).find((offer) => offer.status === "open" && ((fold(offer.from) === fold(a) && fold(offer.to) === fold(b)) || (fold(offer.from) === fold(b) && fold(offer.to) === fold(a)))) ?? null;

const sidesOf = (war) => [list(war?.sideA).map((name) => clean(name)).filter(Boolean), list(war?.sideB).map((name) => clean(name)).filter(Boolean)];
const settleable = (war) => ["active", "ceasefire"].includes(fold(war?.status || "active"));

// The war two countries fight on opposite sides of, still to be settled: null for none.
export const warBetween = (wars, a, b) => list(wars).find((war) => {
  if (!clean(war?.id) || !settleable(war)) return false;
  const [first, second] = sidesOf(war).map((members) => new Set(members.map(fold)));
  return (first.has(fold(a)) && second.has(fold(b))) || (first.has(fold(b)) && second.has(fold(a)));
}) ?? null;

// The side's lead government answers a new proposal. Another person
// at the table can also answer for their own country. A counter goes
// directly back to the original signatory (handled by the caller).
export function peaceContact(war, viewer, target, players = []) {
  if (!war || !settleable(war)) return "";
  const sides = sidesOf(war);
  const own = sides.findIndex(side => side.some(name => fold(name) === fold(viewer)));
  if (own < 0) return "";
  const other = sides[1 - own];
  const people = new Set(list(players).map(fold));
  const person = other.find(name => fold(name) === fold(target) && people.has(fold(name)));
  return person || other.find(name => people.has(fold(name))) || other[0] || "";
}

// Bind a reply to the offer and the belligerents shown in the request.
// Time can pass while a country writes. A later bid (even for the same
// terms), or a new war between the same two parties, needs its own reply.
export const peaceSession = (world, from, to) => {
  const wars = list(world?.wars).filter(war => warBetween([war], from, to));
  if (!wars.length) return "";
  const offer = openOfferBetween(world?.peaceOffers, from, to);
  if (offer && !wars.some(war => war.id === offer.warId)) return "";
  return JSON.stringify([fold(from), fold(to),
    wars.map(war => [war.id, war.startedDate, sidesOf(war), fold(war.status || "active"), war.ceasefireUntil || ""]),
    offer && [offer.id, offer.warId, offer.from, offer.to, offer.terms]]);
};

export const previousSettlement = (world, war, one, other) => {
  if (!war?.id) return null;
  const matches = (a, b) => fold(a) === fold(one) && fold(b) === fold(other);
  return normalizePeaceTreaties(world?.peaceTreaties).findLast(treaty => {
    if (treaty.warId === war.id || war.startedDate && treaty.date > war.startedDate) return false;
    if (matches(treaty.from, treaty.to) || matches(treaty.to, treaty.from)) return true;
    if (treaty.left?.length && !treaty.left.some(name => [fold(one), fold(other)].includes(fold(name)))) return false;
    return treaty.sides[0].some(a => treaty.sides[1].some(b => matches(a, b) || matches(b, a)));
  }) ?? null;
};

// Terms an AI wrote, held to what the game allows: whoever pays is one of the
// two making peace and the other receives, at most REPARATIONS_SHARE_CAP of its
// economy a year for REPARATIONS_YEARS_CAP years. Reparations naming anyone
// else are dropped, never guessed onto somebody. So with the rest: the country
// annexed or made a puppet is one of the two, and the other gains it; a region
// is ceded to one of the two. A term naming a third country is dropped.
export const clampTerms = (raw, { from = "", to = "" } = {}) => {
  if (asksForCeasefire(raw)) return normalizeTerms(raw);
  const parties = [clean(from), clean(to)];
  const party = (name) => parties.find((entry) => entry && fold(entry) === fold(name)) ?? "";
  const otherOf = (name) => parties.find((entry) => entry && fold(entry) !== fold(name)) ?? "";
  // A payer named with nobody to receive: the other of the two.
  const named = raw?.reparations && typeof raw.reparations === "object" ? raw.reparations : null;
  const filled = named && !clean(named.receiver)
    ? { ...raw, reparations: { ...named, receiver: otherOf(named.payer) } }
    : raw;
  const { annexed, cessions, puppet, ...read } = normalizeTerms(filled);
  const annexedCountry = annexed ? party(annexed.country) : "";
  const subject = puppet ? party(puppet.subject) : "";
  const kept = normalizeTerms({
    ...read,
    annexed: annexedCountry ? { country: annexedCountry, by: otherOf(annexedCountry) } : null,
    cessions: list(cessions).map((entry) => ({ region: entry.region, to: party(entry.to) })).filter((entry) => entry.to && fold(entry.to) !== fold(annexedCountry)),
    puppet: subject ? { subject, overlord: otherOf(subject), kind: puppet.kind } : null,
  });
  const payment = kept.reparations;
  if (!payment) return kept;
  const payer = party(payment.payer);
  const receiver = otherOf(payer);
  if (!payer || !receiver) return { ...kept, reparations: null };
  return { ...kept, reparations: { payer, receiver, share: round(within(payment.share, 0, REPARATIONS_SHARE_CAP), 4), years: Math.min(REPARATIONS_YEARS_CAP, payment.years) } };
};

// A counter changes the settlement. Moving two conditions around or retyping
// the same cessions in a different order does not change it.
export const samePeaceTerms = (a, b) => {
  const key = terms => {
    const read = normalizeTerms(terms);
    return JSON.stringify({
      ...read,
      cessions: list(read.cessions).map(entry => JSON.stringify([fold(entry.region), fold(entry.to)])).sort(),
      conditions: list(read.conditions).slice().sort(),
    });
  };
  return key(a) === key(b);
};

// ---- terms as an AI writes them ---------------------------------------------------------------
//
// Terms are written in the game's own record form, the same in every language
// the game is played in. They were read as English sentences ("Borduria cedes
// Klow to Syldavia", "Borduria becomes Syldavia's puppet", "keeps" for the
// ground as held): in French a cession was a mere condition and the ground went
// back, and in English "Syldavia keeps its army" handed over every region taken.
// Parts parted by ";", each one of:
//   as held | restored                 the ground (PEACE_TERRITORIES), or ground~as held, ground~restored
//   cede~region~country                one region, by its name on the map, to the one of the two that gains it
//   annex~country                      the one of the two that gives up all its land to the other
//   puppet~country~kind                the one of the two made the other's puppet (PUPPET_KINDS)
//   pay~country~percent~years          the one of the two that pays the other reparations, a share of its economy a year
//   condition~words                    any other term, in the story's own words
// The words before each ~, the ground and the kind are the game's, written as
// here whatever language the rest is in; a name is the game's own name of it.
// Any other part is a condition: shown to the player and told to the next time
// skip, it never moves the ground. A record missing a field is no term. With no
// ground written, the ground is the old borders.
// i18n-ignore: the keys of the form a model writes, never shown.
export const TERM_KEYS = Object.freeze(["ground", "cede", "annex", "puppet", "pay", "condition"]);
// i18n-ignore: an example for the model, never shown.
export const TERMS_LINE_EXAMPLE = "as held; cede~Klow~Syldavia; pay~Borduria~2~5; condition~the border forts are razed";
// How the form is told to a model, after "the terms" (AI/peacePrompt.js, AI/warStatsPrompt.js).
// i18n-ignore: the model's briefing, never shown.
export const TERMS_FORM = `in the game's form, its keys as here in any language: parts parted by ";", the ground first ("as held": each keeps what it holds; "restored": the old borders), then as agreed cede~region~country (one region, by its map name, to the one of the two that gains it), annex~country (gives all its land to the other), puppet~country~kind (becomes the other's protectorate, satellite or client), pay~country~percent~years (pays the other that % of its economy a year) and condition~words (free text in the player's language even in hidden records), as in "${TERMS_LINE_EXAMPLE}"`;
// A figure as a model writes one: "2", "2%", "2,5", "5 years".
const termFigure = (value) => Number.parseFloat(clean(value).replace(",", "."));
// A language-independent record key sometimes survived in the text of
// an older save. Only strip an unambiguous prefix, never alter its terms.
export const peaceClause = value => String(value ?? "").replace(/^condition(?:\s*[~:]\s*|\s+(?=\p{L})(?!\p{Script=Latin}))/iu, "");

// A region as the game names one, with the game's own "region:" before it or not.
const termRegion = (value) => clean(value).replace(/^region\s*:\s*/i, "");
// `from` and `to` are the two making peace: a country a term names is one of
// them, by its name (clampTerms).
export const readTermsLine = (text, { from = "", to = "" } = {}) => {
  let territory = TERRITORY_RESTORED;
  let reparations = null;
  let annexed = null;
  let puppet = null;
  const cessions = [];
  const conditions = [];
  for (const raw of clean(text, 2400).split(/\s*[;|]\s*/)) {
    const part = clean(raw, 2400);
    if (!part) continue;
    const ground = PEACE_TERRITORIES.find((value) => value === fold(part));
    if (ground) {
      territory = ground;
      continue;
    }
    const [head, ...fields] = part.split("~").map((field) => clean(field, PEACE_CONDITION_CHARS));
    const key = fields.length ? TERM_KEYS.find((word) => word === fold(head)) : undefined;
    if (!key) {
      // Some old records omit the separator on a free-text condition.
      // Keep user-authored prose such as "condition of ..." intact.
      conditions.push(peaceClause(part));
      continue;
    }
    if (key === "ground") territory = PEACE_TERRITORIES.find((value) => value === fold(fields[0])) ?? territory;
    else if (key === "cede" && termRegion(fields[0]) && fields[1]) cessions.push({ region: termRegion(fields[0]), to: fields[1] });
    else if (key === "annex" && fields[0]) annexed = { country: fields[0] };
    else if (key === "puppet" && fields[0]) puppet = { subject: fields[0], kind: fold(fields[1]) };
    else if (key === "pay" && fields[0]) reparations = { payer: fields[0], receiver: "", share: termFigure(fields[1]) / 100, years: Math.round(termFigure(fields[2])) };
    else if (key === "condition" && fields.some(Boolean)) conditions.push(clean(fields.join("~"), PEACE_CONDITION_CHARS));
  }
  return clampTerms({ territory, reparations, annexed, cessions, puppet, conditions }, { from, to });
};

// What an AI answers about peace in a chat, read from one line: its verdict, one
// of the game's own words, written as it is whatever language the reply is in,
// and for an offer or a counter its terms (readTermsLine):
//   "accept"   "decline"   "offer as held; pay~Borduria~2~5"   "counter restored"
// Returns { verdict, terms } (terms only for an offer or a counter), or null
// when the line holds none of the four. ("accepted", "refuse" and "reject" were
// read as answers too: English, where the reply is in the player's language.)
//   from, to   the AI's country and the person's: who pays is read against them
export const PEACE_VERDICTS = Object.freeze(["accept", "decline", "offer", "counter"]);
export const readPeaceVerdict = (text, { from = "", to = "" } = {}) => {
  const line = clean(text, 2401);
  if (line.length > 2400) return null;
  const head = line.match(/^[^\s:;,.|~!?]+/u)?.[0] ?? "";
  const verdict = PEACE_VERDICTS.find((word) => word === fold(head));
  if (!verdict) return null;
  if (verdict === "accept" || verdict === "decline") {
    return /^[.!。！]*$/u.test(line.slice(head.length)) ? { verdict } : null;
  }
  const written = line.slice(head.length).replace(/^[\s:;,.|~!?-]+/u, "");
  if (/(?:^|[;|])\s*ceasefire\s*~/iu.test(written)) {
    const terms = readCeasefire(written);
    return terms ? { verdict, terms } : null;
  }
  // Legacy saves may omit fields. A fresh proposal must survive parsing
  // intact. Never guess a default status or border, drop a third party's
  // payment or silently trim the last cession from a package.
  const terms = readTermsLine(written, { from, to });
  if (!completeProposal(written, terms, from, to) || (terms.annexed && terms.reparations)) return null;
  return { verdict, terms };
};

function completeProposal(written, terms, from, to) {
  const parties = new Set([fold(from), fold(to)].filter(Boolean));
  const party = s => parties.size === 2 && s?.length <= 120 && parties.has(fold(s));
  let borders = 0, status = 0, payments = 0, cessions = 0, conditions = 0;
  for (const part of written.split(/[;|]/u).map(s => s.trim()).filter(Boolean)) {
    const [label, ...fields] = part.split("~").map(s => s.trim());
    const tag = fold(label);
    const [who, what, duration] = fields;
    if (!fields.length && PEACE_TERRITORIES.includes(tag)) {
      borders++;
    } else if (!fields.length || tag === "condition") {
      const phrase = fields.length ? fields.join("~") : peaceClause(part);
      if (!phrase || phrase.length > PEACE_CONDITION_CHARS) return false;
      conditions++;
    } else if (tag === "ground") {
      if (fields.length !== 1 || !PEACE_TERRITORIES.includes(fold(who))) return false;
      borders++;
    } else if (tag === "puppet" || tag === "annex") {
      if (++status > 1 || !party(who)) return false;
      if (tag === "annex" ? fields.length !== 1 : fields.length !== 2 || !PUPPET_KINDS.includes(fold(what))) return false;
    } else if (tag === "cede") {
      if (fields.length !== 2 || !party(what) || !termRegion(who) || who.length > 120) return false;
      cessions++;
    } else if (tag === "pay") {
      if (++payments > 1 || fields.length !== 3 || !party(who) || !terms.reparations) return false;
      if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)\s*%?$/u.test(what) || !/^\d+(?:\s*\p{L}+)?$/u.test(duration)) return false;
      if (Math.abs(termFigure(what) / 100 - terms.reparations.share) > 1e-9 ||
          termFigure(duration) !== terms.reparations.years) return false;
    } else return false;
  }
  return borders === 1 && cessions === list(terms.cessions).length && conditions === list(terms.conditions).length;
}

// The open offers as a turn ends: those whose war is over, whose two parties
// no longer face each other in it, or that have stood too long, lapse. A turn
// makes no offer of its own: the AI does (offerFromAi).
//   offers   world.peaceOffers as the turn ends
//   wars     the war ledger as the turn ends
//   round    the turn it now is
export const withTurnPeaceOffers = (offers, { wars = [], round = 0, date = "" } = {}) => {
  const now = Math.max(0, Math.round(figure(round)));
  const warsById = new Map(list(wars).map((war) => [clean(war?.id), war]));
  return normalizePeaceOffers(offers).map((offer) => {
    if (offer.status !== "open") return offer;
    const war = warsById.get(offer.warId);
    // (A peace is between the two it was offered between: an offer of one war's
    // parties is no peace for a war fought by others, whatever its id.)
    const [first, second] = sidesOf(war).map((members) => new Set(members.map(fold)));
    const facing = (first.has(fold(offer.from)) && second.has(fold(offer.to))) || (first.has(fold(offer.to)) && second.has(fold(offer.from)));
    const stale = !war || !settleable(war) || !facing || now - offer.round >= PEACE_OFFER_STANDS_ROUNDS
      || (validCeasefire(offer.terms) && !canPauseWar(war, offer.from, offer.to));
    return stale ? { ...offer, status: "lapsed", answeredRound: now, ...(isCanonicalGameDate(date) ? { answeredDate: date } : {}) } : offer;
  });
};

// An offer's id: its war, who makes it and the round, unique among the
// world's offers (`offers`). One maker's offers to two people in one war and
// round had the same id, and the second took the first's place without a word:
// Russia's terms to Latvia were gone once it put terms to Estonia, and Latvia's
// answer was "This is not yours to answer." (the review of 2026-11-18, wars 7).
// The first keeps the id it always had; another is numbered after it. Made by
// the host when it applies the request (rule 8), so every screen reads the same.
const OFFER_ID_MOST = 80;
export const peaceOfferId = (offers, { warId = "", from = "", round = 0 } = {}) => {
  const taken = new Set(list(offers).map((entry) => clean(entry?.id, OFFER_ID_MOST)));
  const base = clean(`peace:${clean(warId)}:${fold(from)}:${Math.max(0, Math.round(figure(round)))}`, OFFER_ID_MOST - 4);
  if (!taken.has(base)) return base;
  for (let serial = 2; ; serial += 1) if (!taken.has(`${base}:${serial}`)) return `${base}:${serial}`;
};

// An offer of peace an AI makes a person, checked: a war between the AI's
// country and the person's, the AI's side played by nobody, the person's
// country played. Returns { offer } or { reason } in words.
//   from, to     the AI's country, the person's
//   terms        { territory, reparations } as the AI wrote them (clampTerms)
//   wars         the war ledger
//   players      the countries people play
//   source       who made it (OFFER_SOURCES)
//   chatId, messageId   where it was made, where that is known
//   offers       the world's offers, which its id is unique among (peaceOfferId)
export const offerFromAi = ({ from = "", to = "", terms = null, wars = [], players = [], round = 0, date = "", source = "skip", chatId = "", messageId = "", offers = [] } = {}) => {
  const played = new Set(list(players).map(fold).filter(Boolean));
  if (!clean(from) || !clean(to)) return { reason: "nobody named" };
  if (!played.has(fold(to))) return { reason: `${clean(to)} is played by nobody` };
  const war = warBetween(wars, from, to);
  if (!war) return { reason: `${clean(from)} and ${clean(to)} are not at war` };
  if (asksForCeasefire(terms) && (!validCeasefire(terms) || !canPauseWar(war, from, to, players))) return { reason: "ceasefire" };
  const theirs = sidesOf(war).find((members) => members.some((member) => fold(member) === fold(from)));
  if (theirs.some((member) => played.has(fold(member)))) return { reason: `${clean(from)}'s side is led by a person` };
  const now = Math.max(0, Math.round(figure(round)));
  const offer = normalizePeaceOffer({
    id: peaceOfferId(offers, { warId: war.id, from, round: now }),
    warId: war.id,
    from: clean(from),
    to: clean(to),
    terms: clampTerms(withMoreTerms(terms, { from, to }), { from, to }),
    date,
    round: now,
    status: "open",
    source,
    chatId,
    messageId,
  });
  if (offer?.terms.annexed && offer.terms.reparations) return { reason: "invalid-terms" };
  return offer ? { offer } : { reason: "unreadable" };
};

// A world's offers with one added. An open offer between the same two in the
// same war gives way to it: a new offer replaces the one on the table.
export const withOffer = (offers, offer) => {
  const read = normalizePeaceOffer(offer);
  if (!read) return normalizePeaceOffers(offers);
  const pair = (entry) => [fold(entry.from), fold(entry.to)].sort().join("|");
  const sameTable = (entry) => entry.status === "open" && entry.warId === read.warId && pair(entry) === pair(read);
  const kept = normalizePeaceOffers(offers)
    .filter((entry) => entry.id !== read.id)
    .map((entry) => (sameTable(entry) ? { ...entry, status: "lapsed", answeredRound: Math.max(1, read.round), answeredDate: read.date } : entry));
  return normalizePeaceOffers([...kept, read]);
};

// A peace two countries nobody plays made, as a time skip tells it, checked:
// they fight on opposite sides of a war, and no person is on either side.
// Returns { treaty: { warId, from, to, terms } } or { reason } in words.
// A person's own offer waiting in that war (`offers`, world.peaceOffers) is the
// one peace there the skip may make: its receiver accepting it, on the terms
// offered, whatever the line says of them (`accepts`, the offer's id).
export const treatyFromSkip = ({ from = "", to = "", terms = null, wars = [], players = [], offers = [] } = {}) => {
  const played = new Set(list(players).map(fold).filter(Boolean));
  if (asksForCeasefire(terms)) return { reason: "ceasefire" };
  if (terms?.annexed && terms?.reparations) return { reason: "invalid-terms" };
  const war = warBetween(wars, from, to);
  if (!war) return { reason: `${clean(from) || "nobody"} and ${clean(to) || "nobody"} are not at war` };
  if (sidesOf(war).some((members) => members.some((member) => played.has(fold(member))))) {
    // (In any war still unsettled between the two: a ledger that started the war twice has twins, and the offer
    // may wait in the one warBetween did not find first. The peace ends both, warAndPeace.js makePeace.)
    const between = new Set(list(wars).filter((entry) => warBetween([entry], from, to)).map((entry) => clean(entry.id)));
    const offer = normalizePeaceOffers(offers).find((entry) => entry.status === "open" && between.has(clean(entry.warId))
      && ((fold(entry.from) === fold(from) && fold(entry.to) === fold(to)) || (fold(entry.from) === fold(to) && fold(entry.to) === fold(from)))
      && played.has(fold(entry.from)) && !played.has(fold(entry.to)));
    if (offer && !asksForCeasefire(offer.terms)) {
      return { treaty: { warId: clean(offer.warId), from: offer.from, to: offer.to, terms: offer.terms, accepts: offer.id } };
    }
    return { reason: "a person is in that war: their peace is theirs to make" };
  }
  return { treaty: { warId: clean(war.id), from: clean(from), to: clean(to), terms: clampTerms(terms, { from, to }) } };
};

// The terms a time skip's letter offering peace carries (AI/gameplaySchemas.js
// peaceOfferSchema: territory, reparationsPayer, reparationsPercent,
// reparationsYears, moreTerms), as terms are kept here. Who receives any
// reparations is the other of the two making peace (clampTerms). moreTerms is
// any other term, in the form a peaceTreaties line writes it ("annex~Borduria;
// cede~Klow~Syldavia"): kept as written (`more`), for it can only be read
// knowing the two making peace (withMoreTerms).
export const termsOfLetter = (offer) => {
  const payer = clean(offer?.reparationsPayer);
  const percent = figure(offer?.reparationsPercent);
  const years = Math.round(figure(offer?.reparationsYears));
  const more = clean(offer?.moreTerms, 1200);
  return {
    territory: fold(offer?.territory) === TERRITORY_AS_HELD ? TERRITORY_AS_HELD : TERRITORY_RESTORED,
    reparations: payer && percent > 0 && years > 0 ? { payer, receiver: "", share: percent / 100, years } : null,
    ...(more ? { more } : {}),
  };
};

// Terms with their `more` (termsOfLetter) read between the two making peace:
// the ground and the money stay as the letter's own fields gave them.
export const withMoreTerms = (raw, { from = "", to = "" } = {}) => {
  const more = clean(raw?.more, 1200);
  if (!more) return raw;
  const { territory, reparations, ...extras } = readTermsLine(more, { from, to });
  return { ...raw, ...extras };
};

// The peace lines of a time skip's answer (its peaceTreaties field), one a line:
//   offering country | accepting country | terms (readTermsLine)
// Returns [{ from, to, terms }]; a line it cannot read is left out.
export const readTreatyLines = (value) => {
  const lines = Array.isArray(value) ? value : String(value ?? "").split(/\r?\n/);
  const read = [];
  for (const raw of lines) {
    const parts = String(raw ?? "").replace(/^\s*[-*]\s*/, "").split("|").map((part) => clean(part, 400));
    if (parts.length < 2 || !parts[0] || !parts[1]) continue;
    const [from, to] = parts;
    if (/(?:^|[;|])\s*ceasefire\s*~/iu.test(parts.slice(2).join(";"))) continue;
    read.push({ from, to, terms: readTermsLine(parts.slice(2).join("; "), { from, to }) });
  }
  return read;
};

// ---- reparations ----------------------------------------------------------------------------

// world.reparations: { id, warId, payer, receiver, share, since, days, paidDays }
//   share      of the payer's GDP, a year
//   days       how many days they run in all
//   paidDays   how many of those have been paid
export const normalizeReparation = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = clean(raw.id, 80);
  const payer = clean(raw.payer);
  const receiver = clean(raw.receiver);
  const share = figure(raw.share);
  const days = Math.round(figure(raw.days));
  if (!id || !payer || !receiver || fold(payer) === fold(receiver) || !(share > 0) || !(days > 0)) return null;
  const paidDays = within(Math.round(figure(raw.paidDays)), 0, days);
  const { part, total } = raw.assessment ?? {};
  const indexed = Number.isSafeInteger(part) && Number.isSafeInteger(total) && part > 0 && part < total;
  return { id, warId: cleanWarId(raw.warId), payer, receiver, share: round(within(share, 0, 0.2), 4), since: clean(raw.since, 40), days, paidDays,
    ...(indexed ? { assessment: { part, total } } : {}),
    ...(paidDays===days&&raw.cashOutstanding===true?{cashOutstanding:true}:{}) };
};

export const normalizeReparations = (value) => {
  const kept = new Map();
  for (const raw of list(value)) {
    const entry = normalizeReparation(raw);
    if (entry && (entry.paidDays < entry.days || entry.cashOutstanding===true)) kept.set(entry.id, entry);
  }
  // Every one kept is still owed, and none is forgiven by a cut (more than 24
  // owed at once used to forgive the oldest).
  return keepOpenRows([...kept.values()], REPARATIONS_KEPT_MOST, () => true);
};

// The reparations a peace begins: [] for terms with none.
export const reparationsOf = (terms, { warId = "", date = "" } = {}) => {
  const payment = normalizeTerms(terms).reparations;
  if (!payment) return [];
  // New source identities must fit the existing 80-character record bound,
  // without truncating a war ID or merging distinct same-day separate peaces.
  // The canonical war reference is stored in full, separate from the ID.
  // Existing saved obligation IDs are never regenerated.
  const sourceWarId = cleanWarId(warId), since = clean(date, 40);
  const identity = JSON.stringify(["reparation-v1", sourceWarId, fold(payment.payer), fold(payment.receiver), since]);
  const digest = Array.from(sha256(new TextEncoder().encode(identity)), byte => byte.toString(16).padStart(2, "0")).join("");
  return [{ id: "reparation-v1:" + digest, warId: sourceWarId, payer: payment.payer, receiver: payment.receiver, share: payment.share, since, days: payment.years * 365, paidDays: 0 }];
};

// When two economies merge, neither country's existing obligations are
// suddenly priced against the whole new economy. Keep the signed rate
// and index only its original share of output to later growth.
export function reparationBase(payment, gdp) {
  const basis = payment?.assessment;
  if (!basis || !Number.isSafeInteger(gdp) || gdp <= 0 ||
      !Number.isSafeInteger(basis.part) || !Number.isSafeInteger(basis.total) ||
      basis.part <= 0 || basis.part >= basis.total) return gdp;
  const total = BigInt(basis.total);
  return Math.max(1, Number((BigInt(gdp) * BigInt(basis.part) + total / 2n) / total));
}

export function reparationShare(payment) {
  const basis = payment.assessment;
  return basis ? payment.share * (basis.part / basis.total) : payment.share;
}

// What a period's reparations come to.
//   reparations   world.reparations as the period begins
//   days          how long the period was
//   gdpOf         (name) => its GDP, 0 where its economy is not known
// Returns { reparations, payments }: the list to keep, and what was paid:
// [{ payer, receiver, amount, share, days }], `share` being the part of the payer's
// GDP that left it (so many points of it are owed more, or owed less).
export const reparationsDue = (reparations, { days = 0, gdpOf = null } = {}) => {
  const span = Math.max(0, Math.round(figure(days)));
  const kept = [];
  const payments = [];
  for (const entry of normalizeReparations(reparations)) {
    if(entry.cashOutstanding===true){kept.push(entry);continue;}
    const paying = Math.min(span, entry.days - entry.paidDays);
    if (paying > 0) {
      const gdp = typeof gdpOf === "function" ? figure(gdpOf(entry.payer)) : 0;
      const share = (reparationShare(entry) * paying) / 365;
      // (A payer with no economy on its sheet pays in the story only: the days still count.)
      if (gdp > 0) payments.push({ payer: entry.payer, receiver: entry.receiver, amount: gdp * share, share, days: paying });
    }
    const next = { ...entry, paidDays: entry.paidDays + paying };
    if (next.paidDays < next.days) kept.push(next);
  }
  return { reparations: kept, payments };
};

// Reparations in a line: who pays whom how much, and for how much longer.
export const describeReparation = (entry) => {
  const read = normalizeReparation(entry);
  if (!read) return "";
  if(read.cashOutstanding===true)return `${read.payer} owes ${read.receiver} outstanding reparations after the agreed term`;
  const left = Math.max(0, read.days - read.paidDays);
  const years = left / 365;
  const span = years >= 1 ? `${round(years, 1)} more ${round(years, 1) === 1 ? "year" : "years"}` : `${Math.max(1, Math.round(left / 30))} more ${Math.round(left / 30) <= 1 ? "month" : "months"}`;
  if (read.assessment) return `${read.payer} pays ${read.receiver} ${round(read.share * 100, 2)}% of its original share of the combined economy a year in reparations, for ${span}`;
  return `${read.payer} pays ${read.receiver} ${round(read.share * 100, 2)}% of its economy a year in reparations, for ${span}`;
};

// ---- treaties -------------------------------------------------------------------------------

// world.peaceTreaties: the last peaces made on terms, for the story to tell and the game to show.
//   { id, warId, title, date, round, from, to, sides: [[names], [names]], terms, by }
//   by   how it came about: "offer" (a person took one), "proposal" (a person's
//        own terms were taken), "settled" (two countries nobody plays)
// A single conference can produce one article per losing government.
// Keep enough space for two complete conferences, even on large maps.
export const TREATIES_KEPT_MOST = 2 * MAX_WAR_SIDE_MEMBERS;
export const TREATY_WAYS = Object.freeze(["offer", "proposal", "settled"]);
// A peace source is identified independently of the bounded presentation
// history. New IDs fit both treaty and landing-event identity limits.
// Old saved IDs are retained verbatim by the existing normalizer.
export const peaceTreatyId = ({ warId, from, to, date, left }) => {
  const identity = JSON.stringify(["peace-treaty-v1", cleanWarId(warId),
    [fold(from), fold(to)].sort(), clean(date, 40), list(left).map(fold).sort()]);
  const digest = Array.from(sha256(new TextEncoder().encode(identity)), byte => byte.toString(16).padStart(2, "0")).join("");
  return "treaty-v1:" + digest;
};
export const normalizePeaceTreaties = (value) => {
  const kept = new Map();
  for (const raw of list(value)) {
    const id = clean(raw?.id, 120);
    const warId = cleanWarId(raw?.warId);
    if (!id || !warId) continue;
    kept.set(id, {
      id,
      warId,
      title: clean(raw.title),
      date: clean(raw.date, 40),
      round: Math.max(0, Math.round(figure(raw.round))),
      from: clean(raw.from),
      to: clean(raw.to),
      sides: [0, 1].map((side) => list(raw.sides?.[side]).map((name) => clean(name)).filter(Boolean).slice(0, MAX_WAR_SIDE_MEMBERS)),
      // A separate peace (warAndPeace.js leavingByPeace): who it took out of a war that goes on.
      ...(list(raw.left).some((name) => clean(name)) ? { left: list(raw.left).map((name) => clean(name)).filter(Boolean).slice(0, MAX_WAR_SIDE_MEMBERS) } : {}),
      terms: normalizeTerms(raw.terms),
      by: TREATY_WAYS.includes(raw.by) ? raw.by : "offer",
    });
  }
  return [...kept.values()].slice(-TREATIES_KEPT_MOST);
};
