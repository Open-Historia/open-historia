/*! Open Historia — war weariness, alliances coming due, and peace on terms: what the game does with them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "A peace offer the player accepts or declines, with war weariness." "Also
// have war weariness, wars that end with terms and reparations." "Alliances
// that pull members into wars, with broken treaties costing reputation."
//
// The rules are in three small files that know nothing of the game's world
// (runtime/warWeariness.js, runtime/peaceTerms.js, runtime/alliances.js). This
// is where they meet it: the war ledger, who holds what, the sheets of
// statistics, reputations and agreements.
//
// Whether a country wants peace, and on what terms, is the AI's to say ("it
// should not be fully deterministic anymore", the owner, 2026-10-30): the time
// skip writes it (a letter offering a person peace, a peace two countries
// nobody plays have made), and so does a leader in a chat (an offer, or its
// answer to terms a person put). The game checks what it is told and carries
// it out.
//
// AT THE END OF EVERY TURN (turnWarAndPeace, called by the turn after the
// ledgers the story wrote are merged), in this order:
//
//   reparations   are paid for the period, out of the payer's sheet into the receiver's
//   alliances     the wars that began this turn call on those bound to defend
//                 whoever was attacked: countries nobody plays come in or break
//                 the treaty, and a person is asked
//   weariness     every country's is moved by what the turn did to it, and
//                 lowered by the propaganda the skip says its government ran
//   peace         the peaces the skip says two sides nobody plays made are
//                 made; offers whose war is over, or that stood too long,
//                 lapse. The offers the skip's letters carry are added as the
//                 letters are written (offerPeace)
//
// BETWEEN TURNS a person answers: an offer of peace (acceptPeaceOffer,
// declinePeaceOffer), a call to arms (answerCallToArms), or puts terms of
// their own (proposePeace) to an enemy nobody plays, which its leader answers
// in the chat (answerPeaceProposal), or to another person, who takes or
// declines them as any offer.
//
// A PEACE MADE (makePeace) ends the war in the ledger, settles the ground the
// two sides hold of each other's as its terms say, begins any reparations, and
// is kept (world.peaceTreaties) for the next period's story to tell. A person's
// peace is their own country's: with another person in the war who did not
// make it, it is a separate peace, and the war goes on for the rest
// (leavingByPeace).
//
// Everything here takes a world and returns one: nothing is read or written
// but what it is handed, so the same turn applied twice is the same world.

import { TREATY_BROKEN_REPUTATION, agreementsWithout, agreementForCallReference, callsForTurn, defendersOf, honoursCall, normalizeCallsToArms, reputationAfterBreaking } from "../../runtime/alliances.js";
import { asksForCeasefire, canPauseWar, daysAtRest, pauseUntil, resumeCeasefires, validCeasefire } from "../../runtime/ceasefire.js";
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { sharesHeld } from "../../runtime/dividedRegions.js";
import { applyCountryStatPatchToWorld, applyEventImpactsToWorld } from "../../runtime/gameState.js";
import {
  TERRITORY_AS_HELD,
  TERRITORY_RESTORED, PEACE_CESSIONS_MOST, REPARATIONS_YEARS_CAP, REPARATIONS_SHARE_CAP, REPARATIONS_SHARE_LEAST,
  PEACE_TERRITORIES,
  samePeaceTerms,
  clampTerms,
  describeTerms,
  normalizePeaceOffer,
  normalizePeaceOffers,
  normalizePeaceTreaties,
  normalizeReparations,
  normalizeTerms,
  offerFromAi,
  openOfferBetween,
  peaceOfferId,
  peaceTreatyId,
  reparationsDue,
  reparationsOf,
  treatyFromSkip,
  withOffer,
  withTurnPeaceOffers,
} from "../../runtime/peaceTerms.js";
import { conditionalAcceptance, conflictsWithTerms } from "../../runtime/peaceReservations.js";
import { startingWearinessOf } from "../../runtime/militaryStats.js";
import { withTurnTreatyOffers } from "../../runtime/treatyOffers.js";
import { landWeightsOf } from "../../runtime/militaryPower.js";
import { populationFigureOf } from "../../runtime/populationFigure.js";
import { normalizeWarWeariness, wearinessGoingIn, wearinessOf, withPropaganda, withTurnWeariness } from "../../runtime/warWeariness.js";
import { economyRate, withTurnResources } from "../../runtime/warResources.js";
import { withTurnAttrition } from "../../runtime/attrition.js";
import { middleFundingPerHead } from "../../runtime/militaryFunding.js";
import { warSettingsOf } from "../../runtime/warSettings.js";
import { subjectWars } from "../../runtime/puppetWar.js";
import { warSideOf } from "../../runtime/warRecord.js";
import { applyWarUpdates } from "./nativeWarLedger.js";
import { applyAgreementEffectList } from "./agreementEngine.js";
import { normalizeAgreementEffects } from "../../runtime/agreementEffects.js";
import { projectedTitles } from "./peaceProjection.js";
import { pendingVictory, recordVictories, settlementWar, signSettlement } from "../../runtime/victorySettlement.js";
import { countryAnnexation, regionOwnerNow } from "../../runtime/gmAnnex.js";
import { cessionMap } from "./cessionMap.js";

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const figure = (value) => {
  const read = Number(value);
  return Number.isFinite(read) ? read : 0;
};
const sidesOf = (war) => [list(war?.sideA).map((name) => clean(name)).filter(Boolean), list(war?.sideB).map((name) => clean(name)).filter(Boolean)];
const active = (war) => fold(war?.status || "active") === "active";
const settleable = (war) => ["active", "ceasefire"].includes(fold(war?.status || "active"));

// ---- who holds what -----------------------------------------------------------------------

// How many regions each country holds, from the world alone: Map of its name
// in lower case to the count. Right for a map whose every region the world
// lists (a hand-drawn one); the turn counts them from the map itself
// (frontApply.js regionHoldingsOf).
// A region held in parts (world.forces.shares, the forces engine's: runtime/dividedRegions.js), as long as it stands:
// { holder: share }, or {} for one held whole.
const splitOf = (world, regionId) => record(sharesHeld(world, regionId, clean(world?.groupAreas?.[regionId]) || clean(world?.regionOwnershipOverrides?.[regionId])));

export const regionHoldingsFromWorld = (world) => {
  const held = new Map();
  // A region held in parts counts for each of its holders as much of it as each holds: a country holding parts of
  // regions holds land.
  const add = (name, amount) => {
    const key = fold(name);
    if (key && amount > 0) held.set(key, (held.get(key) ?? 0) + amount);
  };
  const ownership = record(world?.regionOwnershipOverrides);
  for (const [regionId, holder] of Object.entries(ownership)) {
    const split = splitOf(world, regionId);
    if (Object.keys(split).length > 0) for (const [name, share] of Object.entries(split)) add(name, Number(share));
    else add(holder, 1);
  }
  for (const regionId of Object.keys(record(world?.forces?.shares))) {
    if (regionId in ownership) continue;
    for (const [name, share] of Object.entries(splitOf(world, regionId))) add(name, Number(share));
  }
  // (`complete` where the world lists every region: a country it gives none holds no land at all.)
  return world?.customRegions === true ? Object.assign(held, { complete: true }) : held;
};

// How a war stands for each country in it, on the ground: (warId, name) =>
// { lost, taken }, the share of its own regions the other side holds and the
// share of the other side's it holds. From the regions held by one country
// and lawfully another's (world.regionSovereigntyOverrides lists exactly those).
// Pass { counts: true } to read region counts instead, including partial control.
//   held   regionHoldingsFromWorld, or the turn's count
export const groundReader = (world, held = null) => {
  const holdings = held instanceof Map ? held : regionHoldingsFromWorld(world);
  const ownership = record(world?.regionOwnershipOverrides);
  const sovereignty = record(world?.regionSovereigntyOverrides);
  // [lawful owner, holder, how much]: a region held whole by another than its lawful owner, or of one held in parts
  // what each but its lawful owner holds of it.
  const occupied = [];
  for (const [regionId, sovereign] of Object.entries(sovereignty)) {
    if (Object.keys(splitOf(world, regionId)).length > 0) continue;
    const lawful = fold(sovereign);
    const holder = fold(ownership[regionId]);
    if (lawful && holder && lawful !== holder) occupied.push([lawful, holder, 1]);
  }
  for (const regionId of Object.keys(record(world?.forces?.shares))) {
    const lawful = fold(sovereignty[regionId] ?? ownership[regionId]);
    if (!lawful) continue;
    for (const [name, share] of Object.entries(splitOf(world, regionId))) {
      const holder = fold(name);
      if (holder && holder !== lawful && Number(share) > 0) occupied.push([lawful, holder, Number(share)]);
    }
  }
  // The denominator is all of a country's lawful territory. Conquests and
  // occupations in other wars must not change its size in this war.
  const lawfulHoldings = new Map(holdings);
  for (const [sovereign, holder, amount] of occupied) {
    lawfulHoldings.set(sovereign, (lawfulHoldings.get(sovereign) ?? 0) + amount);
    lawfulHoldings.set(holder, (lawfulHoldings.get(holder) ?? 0) - amount);
  }
  const own = (name) => Math.max(1, lawfulHoldings.get(name) ?? 0);
  const cache = new Map();
  const read = (warId) => {
    if (cache.has(warId)) return cache.get(warId);
    const war = list(world?.wars).find((entry) => clean(entry?.id) === clean(warId));
    const sides = sidesOf(war).map((members) => new Set(members.map(fold)));
    const sideOf = (name) => (sides[0].has(name) ? 0 : sides[1].has(name) ? 1 : -1);
    const lost = new Map();
    const taken = new Map();
    for (const [sovereign, holder, amount] of occupied) {
      const from = sideOf(sovereign);
      const to = sideOf(holder);
      if (from < 0 || to < 0 || from === to) continue;
      lost.set(sovereign, (lost.get(sovereign) ?? 0) + amount);
      taken.set(holder, (taken.get(holder) ?? 0) + amount);
    }
    const sideOwn = sides.map((members) => [...members].reduce((sum, name) => sum + own(name), 0));
    const table = { sides, sideOf, lost, taken, own, sideOwn };
    cache.set(warId, table);
    return table;
  };
  return (warId, name, { counts = false, coalition = false } = {}) => {
    const table = read(clean(warId));
    const key = fold(name);
    const side = table.sideOf(key);
    if (coalition) {
      // Only count the opposing side's lawful territory. An exiled ally
      // adds no land, and occupations in a different war add no captures.
      let taken = 0, total = 0;
      if (side >= 0) for (const opponent of table.sides[1 - side]) {
        taken += table.lost.get(opponent) ?? 0;
        total += Math.max(0, lawfulHoldings.get(opponent) ?? 0);
      }
      return { taken: Math.min(taken, total), total };
    }
    if (side < 0) return { lost: 0, taken: 0 };
    const lost = table.lost.get(key) ?? 0;
    const taken = table.taken.get(key) ?? 0;
    return counts ? { lost, taken } : { lost: lost / table.own(key), taken: taken / Math.max(1, table.sideOwn[1 - side]) };
  };
};

// ---- small writes -------------------------------------------------------------------------

const sheetKeyOf = (world, name) => Object.keys(record(world?.countryStats)).find((key) => fold(key) === fold(name)) ?? "";

// A country's people as the game knows them: its sheet's, else what the scenario's author gave it. 0 for neither.
const peopleOf = (world, name) => {
  const total = figure(record(world?.countryStats)[sheetKeyOf(world, name)]?.population?.total);
  if (total > 0) return total;
  const overrides = record(world?.polityOverrides);
  const key = Object.keys(overrides).find((entry) => fold(entry) === fold(name));
  return key ? populationFigureOf(overrides[key]) : 0;
};

// The score of two countries' relation, -100 to 100: 0 where none is recorded.
const relationOf = (world, a, b) => {
  const [first, second] = [fold(a), fold(b)];
  for (const row of list(world?.relations)) {
    const pair = [fold(row?.a), fold(row?.b)];
    if ((pair[0] === first && pair[1] === second) || (pair[0] === second && pair[1] === first)) return figure(row.score);
  }
  return 0;
};

// A world with one country's standing set (world.internationalReputation, and
// the figure on its sheet where its sheet carries one).
export const withReputation = (world, name, value) => {
  const country = clean(name);
  if (!country) return world;
  const map = record(world?.internationalReputation);
  // (By the name the world already has for it: its entry here, its sheet's, its own record's.)
  const named = (table) => Object.keys(record(table)).find((entry) => fold(entry) === fold(country));
  const key = named(map) ?? named(world?.countryStats) ?? named(world?.polityOverrides) ?? country;
  const next = { ...world, internationalReputation: { ...map, [key]: Math.max(0, Math.min(100, Math.round(figure(value)))) } };
  const sheetKey = sheetKeyOf(world, country);
  const indices = sheetKey ? record(world.countryStats[sheetKey]?.indices) : {};
  if (sheetKey && Number.isFinite(Number(indices.internationalReputation))) {
    next.countryStats = { ...world.countryStats };
    applyCountryStatPatchToWorld(next, sheetKey, { indices: { internationalReputation: next.internationalReputation[key] } });
  }
  return next;
};

// A world with a treaty broken: the breaker is out of the agreement, and what the agreement says a breach
// costs is carried out with the breaker in it (its onBreak effects, written by the request that made it:
// AI/agreementEngine.js); an agreement with none written costs nothing more. A member of an institution
// that will not fight keeps its seat, and its standing falls by TREATY_BROKEN_REPUTATION: an institution's
// charter is no agreement with effects of its own.
export const withTreatyBroken = (world, { ally, via }, { date = "", round = 0, regions = [], onPayment } = {}) => {
  // (An agreement the story itself ended while its partner was attacked, "ended", is broken by the one bound
  // to defend: its breach is carried out here, and not again as its end, endApplied.)
  const agreement = agreementForCallReference(world?.agreements,via);
  // An unresolved old Agreement reference is not an institutional breach.
  // Do not mutate the wrong treaty or impose an unrelated reputation penalty.
  if(["agreement","ended"].includes(via?.kind)&&!agreement)return world;
  if (agreement) {
    // Multiple wars may call the same ally under the same treaty. A prior
    // departure/settled end is not a second breach; distinct remaining
    // members of a multilateral treaty may still leave independently.
    if(agreement.endApplied===true||!list(agreement.parties).some(party=>fold(party)===fold(ally)))return world;
    let next = { ...world, agreements: agreementsWithout(world?.agreements, { ...via, kind: "agreement" }, ally, { date, round }) };
    const effects = normalizeAgreementEffects(agreement.effects);
    next = applyAgreementEffectList(next, agreement, "onBreak", { date, round, regions, breaker: clean(ally), onPayment });
    if (effects) {
      next = {
        ...next,
        agreements: list(next.agreements).map((entry) => {
          if (entry?.id !== agreement.id) return entry;
          const ended = via.kind === "ended" || fold(entry?.status) === "ended";
          return ended ? { ...entry, brokenBy: clean(ally), effectsApplied: true, endApplied: true } : entry;
        }),
      };
    }
    return next;
  }
  const map = record(world?.internationalReputation);
  const key = Object.keys(map).find((entry) => fold(entry) === fold(ally));
  const sheet = record(world?.countryStats)[sheetKeyOf(world, ally)];
  const before = key ? map[key] : sheet?.indices?.internationalReputation;
  const next = withReputation(world, ally, reputationAfterBreaking(before));
  return { ...next, agreements: agreementsWithout(next.agreements, via, ally, { date, round }) };
};

// ---- a peace made -------------------------------------------------------------------------

// What a peace does to the ground: for every region one side of the war holds
// and that is lawfully the other's, a cession to whoever holds it ("as held")
// or its return to whose it is ("restored"). As an event's impacts.
// Of a region held in parts (runtime/dividedRegions.js), each part the other side holds: restored, each such part
// goes back (a control entry with `heldBy`: that part moves, gameState.js); as held, its ground is already its
// holder's and stays so, and the title follows the part of the region's holder in the records where that is one.
//   leaving   a separate peace's countries (leavingByPeace): only the ground
//             between them and the side they fought is settled, and what the
//             others hold of each other's is theirs to fight over still
export const peaceImpacts = (world, war, territory, { leaving = null, retiring = "" } = {}) => {
  // A named annexation transfers the subject's own land to its one
  // successor. Temporary occupations cannot partition that estate.
  const keep = (lawful, holder) => territory === TERRITORY_AS_HELD &&
    (!retiring || (fold(lawful) !== fold(retiring) && fold(holder) !== fold(retiring)));
  const sides = sidesOf(war).map((members) => new Set(members.map(fold)));
  const sideOf = (name) => (sides[0].has(fold(name)) ? 0 : sides[1].has(fold(name)) ? 1 : -1);
  const leavers = leaving ? new Set(list(leaving).map(fold)) : null;
  const ownership = record(world?.regionOwnershipOverrides);
  const sovereignty = record(world?.regionSovereigntyOverrides);
  const note = `Peace: ${clean(war?.title) || clean(war?.id)}`;
  const regionTransfers = [];
  const regionControlOps = [];
  for (const regionId of Object.keys(record(world?.forces?.shares))) {
    const split = splitOf(world, regionId);
    if (Object.keys(split).length === 0) continue;
    const holder = clean(ownership[regionId]);
    const lawful = clean(sovereignty[regionId]) || holder;
    const from = sideOf(lawful);
    if (!lawful || from < 0) continue;
    for (const [name, share] of Object.entries(split)) {
      const to = sideOf(name);
      if (!(Number(share) > 0) || to < 0 || to === from) continue;
      if (leavers && !leavers.has(fold(lawful)) && !leavers.has(fold(name))) continue;
      if (keep(lawful, name)) {
        if (fold(name) === fold(holder)) regionTransfers.push({ regionId, fromCode: lawful, toCode: clean(name), heldBy: clean(name), basis: "treaty", note });
      } else {
        regionControlOps.push({ op: "control", regionId, fromCode: clean(name), toCode: lawful, heldBy: clean(name), basis: "treaty", note });
        if (fold(name) === fold(holder)) regionControlOps.push({ op: "clear_contest", regionId, fromCode: lawful, claimantCode: holder, clearAll: false, note });
      }
    }
  }
  for (const [regionId, sovereign] of Object.entries(sovereignty)) {
    // (A region held in parts is settled part by part, above.)
    if (Object.keys(splitOf(world, regionId)).length > 0) continue;
    const holder = clean(ownership[regionId]);
    const from = sideOf(sovereign);
    const to = sideOf(holder);
    if (!holder || from < 0 || to < 0 || from === to) continue;
    if (leavers && !leavers.has(fold(sovereign)) && !leavers.has(fold(holder))) continue;
    if (keep(sovereign, holder)) {
      regionTransfers.push({ regionId, fromCode: clean(sovereign), toCode: holder, basis: "treaty", note });
    } else {
      regionControlOps.push(
        { op: "control", regionId, fromCode: holder, toCode: clean(sovereign), basis: "treaty", note },
        { op: "clear_contest", regionId, fromCode: clean(sovereign), claimantCode: holder, clearAll: false, note },
      );
    }
  }
  return { regionTransfers, regionControlOps };
};

// The regions a peace's own terms move, after the ground is settled: every
// region of a country annexed, to the other of the two, and every region
// ceded by name, from the other of the two to the one named. A cession is one
// region (peaceTerms.js readTermsLine: a cede~ part a region), found on the
// map's catalog (`regions`, [{ id, name, countryCode, country }]) by its exact
// name or id, among titles the giver can cede; a name the giver has no title to
// is left out. (A name was split at an English " and " when it was not found
// whole: "Dospad and Wesk" was two regions, and a region named so was cut in two.)
// Returns { impacts, ceded, missed }: the event's impacts, the regions ceded by
// their names on the map, and those found nowhere ([{ region, to }]).
export const termsImpacts = (world, terms, { from = "", to = "", regions = [], note = "", grantor = "" } = {}) => {
  const read = normalizeTerms(terms);
  const parties = [clean(from), clean(to)];
  const otherOf = (name) => parties.find((entry) => entry && fold(entry) !== fold(name)) ?? "";
  const overrides = record(world?.regionOwnershipOverrides);
  const sovereignty = record(world?.regionSovereigntyOverrides);
  const catalog = list(regions);
  const ceded = [];
  const missed = [];
  const moves = new Map();
  const regionControlOps = [];
  const titleOf = region => clean(sovereignty[clean(region?.id)]) || regionOwnerNow(region, overrides);
  const move = (region, receiver) => {
    const id = clean(region?.id);
    const from = titleOf(region);
    if (!id || fold(from) === fold(receiver)) return;
    moves.set(id, { regionId: id, regionName: clean(region?.name) || id, fromCode: from, toCode: receiver, basis: "treaty", note });
  };
  // Of a region held in parts (runtime/dividedRegions.js), a giver's part moves, not the region: { id: { ... } }.
  const parts = new Map();
  const divided = (region) => Object.keys(splitOf(world, clean(region?.id))).length > 0;
  const movePart = (region, giver, receiver) => {
    const id = clean(region?.id);
    const key = `${id}|${fold(giver)}`;
    if (!id || fold(giver) === fold(receiver) || parts.has(key)) return;
    parts.set(key, { regionId: id, regionName: clean(region?.name) || id, fromCode: clean(giver), toCode: clean(receiver), heldBy: clean(giver), basis: "treaty", ...(note ? { note } : {}) });
  };
  const available = read.cessions?.length && cessionMap(world, catalog, parties);
  for (const entry of list(read.cessions)) {
    // Each conference article has one giver and can name several occupiers.
    const giver = grantor || otherOf(entry.to);
    const match = available(giver)?.resolve(entry.region);
    const region = match?.row;
    if (!region) {
      missed.push(entry);
      continue;
    }
    if (divided(region)) movePart(region, giver, entry.to);
    else move(region, entry.to);
    ceded.push({ region: match.ref, to: entry.to });
  }
  if (read.annexed?.country && read.annexed.by) {
    const annexed = clean(read.annexed.country);
    const { impacts } = countryAnnexation(world, catalog, annexed, read.annexed.by, note);
    for (const transfer of impacts.regionTransfers) {
      const row = { ...transfer, basis: "treaty" };
      if (row.heldBy) parts.set(row.regionId + "|" + fold(row.heldBy), row);
      else moves.set(row.regionId, row);
    }
    // A treaty can settle the ground before the government is retired.
    // Release its foreign occupations without making their owners heirs.
    for (const [regionId, sovereign] of Object.entries(sovereignty)) {
      if (!clean(sovereign) || fold(sovereign) === fold(annexed) ||
          fold(overrides[regionId]) !== fold(annexed) || divided({ id: regionId })) continue;
      regionControlOps.push(
        { op: "control", regionId, fromCode: annexed, toCode: sovereign, basis: "treaty", note },
        { op: "clear_contest", regionId, fromCode: sovereign, claimantCode: annexed, clearAll: false, note },
      );
    }
  }
  const impacts = { regionTransfers: [...parts.values(), ...moves.values()], regionControlOps };
  return { impacts, ceded, missed };
};

// A world with one country made another's puppet by a peace. A live row that
// puts it under some other overlord ends, released: a country has one overlord.
export const withTreatyPuppet = (world, puppet, { warId = "", date = "", round = 0 } = {}) => {
  const subject = clean(puppet?.subject);
  const overlord = clean(puppet?.overlord);
  if (!subject || !overlord || fold(subject) === fold(overlord)) return world;
  const turn = Math.max(0, Math.round(figure(round)));
  const rows = list(world?.puppets).map((row) => (fold(row?.puppet) === fold(subject) && fold(row?.status || "active") === "active"
    ? { ...row, status: "released", endedDate: clean(date), lastUpdatedDate: clean(date), updatedRound: turn }
    : row));
  return {
    ...world,
    puppets: [...rows, {
      id: `puppet:treaty:${clean(warId)}:${fold(subject)}`,
      overlord,
      puppet: subject,
      kind: clean(puppet.kind) || "satellite",
      loyalty: 50,
      secrecy: "open",
      knownTo: [],
      status: "active",
      startedDate: clean(date),
      lastUpdatedDate: clean(date),
      sourceEventIds: [],
      createdRound: turn,
      updatedRound: turn,
    }],
  };
};

// A world with an event's impacts applied: no time passes (the ground a peace settles).
const withImpacts = (world, impacts, { id = "", date = "", round = 0, description = "", regionCatalog = null } = {}) => {
  if (list(impacts?.regionTransfers).length === 0 && list(impacts?.regionControlOps).length === 0) return world;
  return applyEventImpactsToWorld({
    world,
    round,
    regionCatalog,
    events: [{
      id,
      date: clean(date),
      title: "Peace",
      description,
      importance: "minor",
      kind: "world",
      notable: false,
      playerRelated: false,
      impacts,
      source: "manual-admin",
    }],
  }).world;
};

// WHO A PEACE TAKES OUT OF ITS WAR. A person's war ends only by that person's
// own peace (playersWarsHold.js), and in a shared game "each country making its
// own peace while the war goes on for the rest" (the owner, 2026-11-15). One
// person's taking an offer ended the war for every person on their side, and
// handed back the land the others had taken: they were never asked.
// A peace with no other person in its war ends the war, as it always has, and
// the countries the AI plays on both sides follow it. With another person in it
// who did not make it, it is a separate peace: of the two who made it, each a
// person plays leaves the war, unless a person who did not make it fights on
// against it (that war is still theirs to end too); a country the AI plays
// fights on with the rest. Returns null for the war's end, or the countries
// that leave it: none when no peace can be made yet without another person's.
const leavingByPeace = (war, { from = "", to = "", players = [] } = {}) => {
  const played = new Set(list(players).map(fold).filter(Boolean));
  const parties = new Set([fold(from), fold(to)]);
  const sides = sidesOf(war);
  const others = sides.map((members) => members.filter((member) => played.has(fold(member)) && !parties.has(fold(member))));
  if (others[0].length === 0 && others[1].length === 0) return null;
  const leaving = [];
  for (const party of [from, to]) {
    if (!played.has(fold(party))) continue;
    const side = sides.findIndex((members) => members.some((member) => fold(member) === fold(party)));
    if (side < 0 || others[1 - side].length > 0) continue;
    leaving.push(sides[side].find((member) => fold(member) === fold(party)));
  }
  return leaving;
};

// A named transfer is an exception to the general border. In a peace
// along the front, an occupier can return a province to its former owner.
// The declaration of ownership before the peace cannot answer that question.
// Check the complete list even on custom maps without an economic forecast.
function offeredRegionProblem(world, war, { from, to, terms }, regions, players) {
  if (!terms.cessions?.length) return null;
  const invalid = { error: "unknown-region", rows: [] };
  if (!war || !regions?.length) return invalid;
  const leaving = leavingByPeace(war, { from, to, players });
  const ground = peaceImpacts(world, war, terms.territory, { leaving, retiring: terms.annexed?.country });
  const choices = cessionMap(world, regions, [from, to], ground);
  const seen = new Set();
  for (const entry of terms.cessions) {
    const giver = fold(entry.to) === fold(from) ? to : from;
    const match = choices(giver)?.resolve(entry.region);
    if (!match) {
      const kept = choices(entry.to)?.resolve(entry.region);
      if (!kept || kept.share < 1 - 1e-8) return invalid;
      return { ...invalid, retained: { id: kept.id, name: kept.name, to: entry.to } };
    }
    if (seen.has(match.id)) return invalid;
    seen.add(match.id);
  }
  return null;
}

// Use the very same ground settlement and named cessions as a signature.
// No units, ledgers or diplomatic state are changed by a preview.
export function peaceProjection(world, war, { from, to, terms, regions = [], players = [], details = false }) {
  if (!war || !terms || asksForCeasefire(terms) || players.length > 1 ||
      (!regions.length && terms.cessions?.length)) return null;
  const read = normalizeTerms(terms);
  const subject = read.annexed?.country;
  const grantor = war.status === "ended" && war.outcome?.settlement === "pending" ? to : "";
  if (details && !grantor) {
    const issue = offeredRegionProblem(world, war, { from, to, terms: read }, regions, players);
    if (issue) return issue;
  }
  const partiesForTerms = grantor ? settlementWar(war, to) : war;
  const ground = peaceImpacts(world, partiesForTerms, read.territory, { retiring: subject });
  const parties = sidesOf(partiesForTerms).flat();
  return projectedTitles(world, {
    ground, parties, subject, details: details && !grantor,
    keep: read.territory === TERRITORY_AS_HELD ? sidesOf(partiesForTerms) : null,
    transfers: stage => read.annexed || read.cessions ? termsImpacts(stage, read, { from, to, regions, grantor }) : null,
  });
}

// Pausing combat does not settle titles, rearrange the map, decide
// independence, start payments, or clear a country's mobilisation.
// Retire outstanding bids for this war so a late signature cannot
// silently replace the pause with a permanent settlement.
const agreeCeasefire = (world, war, { from, to, players, terms, date, round }) => {
  if (!validCeasefire(terms) || !canPauseWar(war, from, to, players)) return world;
  const ids = new Set([war.id, ...twinWarsOf(world, war).map(twin => twin.id)]);
  const wars = pauseUntil(world.wars, ids, date, terms.ceasefireDays, round);
  if (wars === world.wars) return world;
  const peaceOffers = normalizePeaceOffers(world.peaceOffers).map(offer =>
    offer.status === "open" && ids.has(offer.warId) ? { ...offer, status: "lapsed", answeredRound: round } : offer);
  return { ...world, wars, peaceOffers };
};

// A world with a war ended on terms, or with the countries a separate peace
// takes out of it gone from it (leavingByPeace).
//   warId        the war
//   from, to     who offered, and who took it
//   terms        { territory, reparations, annexed?, cessions?, puppet?, conditions? }
//   date, round  when
//   by           how it came about: "offer" (a person took one), "proposal" (a
//                person's own terms were taken), "settled" (two countries nobody plays)
//   players      the countries people play
//   regions      the map's region catalog, for the regions annexed or ceded by
//                name (termsImpacts): with none, only regions the world itself
//                hands out are found
// The same world when the war is not being fought, or when nobody can leave it
// yet.
export const makePeace = (world, options) => applyPeace(world, options);

const applyPeace = (world, { warId = "", from = "", to = "", terms = null, date = "", round = 0, by = "offer", players = [], regions = [] } = {}, victory = false) => {
  const original = list(world?.wars).find((entry) => clean(entry?.id) === clean(warId));
  const war = original && victory ? settlementWar(original, to) : original;
  if (!war || (!victory && !settleable(war))) return world;
  if (asksForCeasefire(terms)) return agreeCeasefire(world, war, { from, to, players, terms, date, round });
  const leaving = victory ? null : leavingByPeace(war, { from, to, players });
  if (leaving && leaving.length === 0) return world;
  let read = normalizeTerms(terms);
  if (read.annexed && read.reparations) return world;
  // Never downgrade a promised transfer to a narrative condition while
  // charging the agreed price. Keep legacy non-offer settlements intact.
  const offered = !victory && read.cessions?.length && (by === "proposal" ||
    (by === "offer" && openOfferBetween(world?.peaceOffers, from, to)?.warId === warId));
  if (offered && offeredRegionProblem(world, war, { from, to, terms: read }, regions, players)) return world;
  if (peaceProjection(world, war, { from, to, terms: read, regions, players })?.error) return world;
  const turn = Math.max(0, Math.round(figure(round)));
  // Peace terms already have the active map's region catalog; pass its baked
  // owner into the same native title/Stats guard used by time skips. With no
  // verified catalog, preserve the existing world-only compatibility path.
  const regionCatalog = Array.isArray(regions) && regions.length ? regions : null;
  let next = withImpacts(world, peaceImpacts(world, war, read.territory, { leaving, retiring: read.annexed?.country }), { id: `peace-${clean(warId)}-${clean(date)}`, date, round: turn, description: "The ground as the peace settles it.", regionCatalog });
  if (read.annexed || read.cessions) {
    const moved = termsImpacts(next, read, { from, to, regions, grantor: victory ? to : "", note: `Peace: ${clean(war?.title) || clean(warId)}` });
    next = withImpacts(next, moved.impacts, { id: `peace-terms-${clean(warId)}-${clean(date)}`, date, round: turn, description: "The land the peace's terms hand over.", regionCatalog });
    if ((victory || offered) && moved.missed.length) return world;
    // (Kept as ceded on the map; a name found nowhere is told as a condition, for the story to settle.)
    read = normalizeTerms({
      ...read,
      cessions: moved.ceded,
      conditions: [...list(read.conditions), ...moved.missed.map((entry) => `${entry.region} passes to ${entry.to}`)],
    });
  }
  if (read.puppet && !(read.annexed && fold(read.annexed.country) === fold(read.puppet.subject))) next = withTreatyPuppet(next, read.puppet, { warId, date, round: turn });
  // And every twin of it: a war the ledger started twice between the same sides
  // (warAndPeace.test.js has the ledger doing so) is the same war, and its
  // battlefields fought on after the peace that ended the other.
  const ended = new Set([clean(warId), ...(victory ? [] : twinWarsOf(world, war)).map((entry) => clean(entry.id))]);
  // (A separate peace: those who made it leave, and the war goes on for the rest.)
  const op = leaving ? { op: "leave", actors: leaving } : { op: "end", actors: [] };
  if (!victory) next = applyWarUpdates({
    world: next,
    updates: [...ended].map((id) => ({ id, ...op, opponents: [], eventIds: [], baselineDate: clean(date), note: `Peace: ${describeTerms(read)}` })),
    events: [],
    stopDate: clean(date),
    round: turn,
    limit: Infinity,
  }).world;
  const [sideA, sideB] = sidesOf(war);
  const treaty = {
    id: peaceTreatyId({ warId: war.id, from, to, date, left: leaving }),
    warId: war.id,
    title: clean(war.title) || clean(warId),
    date: clean(date),
    round: turn,
    from: clean(from),
    to: clean(to),
    sides: [sideA, sideB],
    ...(leaving ? { left: leaving } : {}),
    terms: read,
    by: ["offer", "proposal", "settled"].includes(by) ? by : "offer",
  };
  if (victory) {
    // Keep the full coalition roster and the date combat actually ended.
    if (world.peaceTreaties?.some(row => row.id === treaty.id)) return world;
    const outcome = signSettlement(original, treaty);
    next = { ...next, wars: next.wars.map(entry => entry.id === war.id ? { ...entry, outcome } : entry) };
  }
  const leavers = new Set(list(leaving).map(fold));
  // What was offered in that war is answered by its ending; by a separate peace, only what was offered to or by
  // those who left, and the calls to arms for them.
  const answered = (entry, ...names) => ended.has(clean(entry?.warId)) && entry.status === "open" && (!leaving || names.some((name) => leavers.has(fold(name))));
  return {
    ...next,
    reparations: normalizeReparations([...list(next.reparations), ...reparationsOf(read, { warId: war.id, date })]),
    peaceTreaties: normalizePeaceTreaties([...list(next.peaceTreaties).filter((entry) => entry?.id !== treaty.id), treaty]),
    peaceOffers: normalizePeaceOffers(list(next.peaceOffers).map((offer) => (answered(offer, offer.from, offer.to) ? { ...offer, status: "lapsed", answeredRound: turn } : offer))),
    callsToArms: normalizeCallsToArms(list(next.callsToArms).map((call) => (answered(call, call.defender, call.ally) ? { ...call, status: "lapsed", answeredRound: turn } : call))),
  };
};

// The other wars still to be settled that are the same war as this one: fought
// between countries all of them on its sides, on the same sides as in it.
const twinWarsOf = (world, war) => {
  const [a, b] = sidesOf(war).map((members) => new Set(members.map(fold)));
  const within = (members, side) => members.length > 0 && members.every((name) => side.has(fold(name)));
  return list(world?.wars).filter((other) => {
    if (!other || clean(other.id) === clean(war?.id) || !settleable(other)) return false;
    const [x, y] = sidesOf(other);
    return (within(x, a) && within(y, b)) || (within(x, b) && within(y, a));
  });
};

// ---- the turn -----------------------------------------------------------------------------

// A world with a period's reparations paid: on the backend of each sheet, the
// payer owes more by what it paid and the receiver less.
const withReparationsPaid = (world, days, deferredReparationIds = []) => {
  const gdpOf = (name) => figure(record(world?.countryStats)[sheetKeyOf(world, name)]?.economy?.gdp);
  const deferred=new Set(deferredReparationIds);
  const entries=normalizeReparations(world?.reparations);
  const due = reparationsDue(deferred.size?entries.filter(entry=>!deferred.has(entry.id)):world?.reparations, { days, gdpOf });
  if(deferred.size){
    const remaining=new Map(due.reparations.map(entry=>[entry.id,entry]));
    due.reparations=entries.flatMap(entry=>deferred.has(entry.id)?[entry]:remaining.has(entry.id)?[remaining.get(entry.id)]:[]);
  }
  if (due.payments.length === 0) return list(world?.reparations).length === due.reparations.length && due.reparations.every((entry, at) => entry.paidDays === world.reparations[at]?.paidDays) ? world : { ...world, reparations: due.reparations };
  const next = { ...world, reparations: due.reparations, countryStats: { ...record(world.countryStats) } };
  // Scenarios without cash accounts settle against public debt. Keep
  // a day of a small annual percentage representable across reloads.
  // A 365-day year is exact in these units. Net concurrent obligations
  // before applying the debt limits, splitting only when one expires.
  const units = 100000000;
  const perPoint = 365 * units;
  const changes = new Map();
  const owes = (name, points, span) => {
    const key = sheetKeyOf(next, name);
    if (!key || !span) return;
    if (!changes.has(key)) changes.set(key, new Map());
    const until = changes.get(key);
    const daily = Math.round(points * perPoint / span);
    until.set(span, (until.get(span) ?? 0) + daily);
  };
  for (const payment of due.payments) {
    owes(payment.payer, payment.share * 100, payment.days);
    const receiverGdp = gdpOf(payment.receiver);
    if (receiverGdp > 0) owes(payment.receiver, -(payment.amount / receiverGdp) * 100, payment.days);
  }
  for (const [key, until] of changes) {
    let debt = Math.round(figure(next.countryStats[key]?.economy?.publicDebt) * perPoint);
    let at = 0;
    let rate = [...until.values()].reduce((sum, contribution) => sum + contribution, 0);
    for (const [end, expiring] of [...until].sort(([a], [b]) => a - b)) {
      debt = Math.min(1000 * perPoint, Math.max(0, debt + (end - at) * rate));
      rate -= expiring;
      at = end;
    }
    applyCountryStatPatchToWorld(next, key, { economy: { publicDebt: debt / perPoint } });
  }
  return next;
};

// A declaration between turns calls the same allies. No existing call
// ages and no other treaty is settled while the calendar stands still.
export const settleAlliances = ({ world, baseWorld, players, date, round: turn, regions, onPayment, isolated = false }) => {
  let next = world;
  // ---- alliances come due ----
  const fought = new Set(list(baseWorld?.wars).filter(active).map((war) => clean(war.id)));
  const began = list(next.wars).filter((war) => active(war) && !fought.has(clean(war.id))).map((war) => clean(war.id));
  const before = normalizeWarWeariness(baseWorld?.warWeariness);
  // (What each weighs in a land war: its people and what its forces have to spend, never the land it holds.)
  const strengthOf = landWeightsOf(next);
  const due = callsForTurn({
    world: next,
    wars: next.wars,
    began,
    calls: isolated ? [] : baseWorld?.callsToArms,
    players,
    honours: (ally, defender) => honoursCall({ relation: relationOf(next, ally, defender), weariness: wearinessOf(before, ally) }),
    strengthOf,
    round: turn,
    date,
  });
  // A bond the story itself ended this turn while its partner was attacked is a treaty broken too: the breaker pays.
  const broken = [...due.broken];
  for (const id of began) {
    const war = list(next.wars).find((entry) => clean(entry?.id) === id);
    const [attackers, defenders] = sidesOf(war);
    const defender = defenders[0];
    if (!defender) continue;
    const inWar = new Set([...attackers, ...defenders].map(fold));
    const still = new Set(defendersOf(next, defender).map((entry) => fold(entry.ally)));
    for (const entry of defendersOf(baseWorld, defender)) {
      if (still.has(fold(entry.ally)) || inWar.has(fold(entry.ally))) continue;
      if (broken.some((other) => fold(other.ally) === fold(entry.ally) && other.warId === id)) continue;
      broken.push({ ally: entry.ally, defender, via: { ...entry.via, kind: "ended" }, warId: id });
    }
  }
  if (due.joins.length > 0) {
    next = applyWarUpdates({
      world: next,
      // (No note: the war's own is the story's.)
      updates: due.joins.map((join) => ({ id: join.warId, op: "join-b", actors: [join.ally], opponents: [], eventIds: [], baselineDate: clean(date) })),
      events: [],
      stopDate: clean(date),
      round: turn,
      limit: Infinity,
    }).world;
  }
  for (const entry of broken) next = withTreatyBroken(next, entry, { date, round: turn, regions, onPayment });
  return { ...next, callsToArms: isolated ? [...list(baseWorld.callsToArms), ...due.calls] : due.calls };
};

// What the end of a turn does.
//   world       the world as the turn's ledgers leave it
//   baseWorld   the world as the turn began
//   days        how long the period was
//   date, round the turn it now is
//   players     the countries people play
//   fronts      what the land and sea war came to (frontTurn.js runTurnFronts), or null
//   held        how many regions each country holds now (regionHoldingsFromWorld, or the map's count)
//   treaties    the peaces the skip says two countries nobody plays made:
//               [{ from, to, terms }] (peaceTerms.js readTreatyLines), each
//               checked before it is made
//   onRefused   (treaty with its `reason`) => anything, for each one refused
//   propaganda  the propaganda the skip says a government ran at home:
//               [{ country, points, how }] (warWeariness.js readPropagandaLines)
//   onPropaganda ({ country, before, after, how }) => anything, for each one that lowered a weariness
export const turnWarAndPeace = ({ world = {}, baseWorld = {}, deferMorning = false, playerSettlement = false, days = 0, date = "", round = 0, players = [], fronts = null, held = null, treaties = [], onRefused = null, proposals = [], onProposed = null, regions = [], deferredReparationIds = [], onPayment, propaganda = [], onPropaganda = null } = {}) => {
  const holdings = held instanceof Map ? held : regionHoldingsFromWorld(world);
  const turn = Math.max(0, Math.round(figure(round)));
  let next = withReparationsPaid(world, days, deferredReparationIds);

  next = settleAlliances({ world: next, baseWorld, players, date, round: turn, regions, onPayment });
  const before = normalizeWarWeariness(baseWorld?.warWeariness);
  // ---- weariness ----
  // (A country that goes to war with none yet goes as weary as its own military figures say.)
  const fought = days > 1 ? resumeCeasefires(next.wars, addGameDays(date, -1), turn) : next.wars;
  const weariness = withTurnWeariness(wearinessGoingIn(before, { wars: fought, startOf: startingWearinessOf(next) }), {
    days,
    wars: fought,
    rest: daysAtRest(fought, baseWorld?.wars, date, days),
    manpower: fronts?.manpower,
    peopleOf: (name) => peopleOf(next, name),
    flips: fronts?.flips,
    heldBy: (name) => holdings.get(fold(name)) ?? 0,
    blockades: fronts?.sea?.blockades,
    // (And what attrition took, where the scenario's wars count it: runtime/fronts/attrition.js.)
    attrition: fronts?.attrition,
  });
  // (And what the period's propaganda took off it, after what the period added: warWeariness.js withPropaganda.)
  const rallied = withPropaganda(weariness, propaganda);
  if (typeof onPropaganda === "function") for (const entry of rallied.applied) onPropaganda(entry);
  next = { ...next, warWeariness: rallied.weariness };
  // What attrition has cost each country at war (runtime/attrition.js).
  if (warSettingsOf(next).mechanics.attrition) next = { ...next, attrition: withTurnAttrition(baseWorld?.attrition, { attrition: fronts?.attrition, wars: next.wars }) };

  // ---- war resources ----
  // What advancing and building fortified lines spent, and what each country's
  // economy refilled, less under the period's blockades (runtime/warResources.js),
  // where the scenario's wars use them.
  if (warSettingsOf(next).mechanics.supply) {
    const sheets = next.countryStats && typeof next.countryStats === "object" ? next.countryStats : {};
    const middle = middleFundingPerHead(sheets);
    const sheetOf = (name) => sheets[Object.keys(sheets).find((key) => fold(key) === fold(name)) ?? ""] ?? null;
    const pressed = new Map(list(fronts?.sea?.blockades).map((entry) => [fold(entry?.country), Number(entry?.pressure) || 0]));
    next = {
      ...next,
      warResources: withTurnResources(baseWorld?.warResources, {
        days,
        toDate: date,
        effort: fronts?.effort,
        fortifications: next.fortifications,
        attrition: fronts?.attrition,
        rateOf: (name) => economyRate({ sheet: sheetOf(name), middle, pressure: pressed.get(fold(name)) ?? 0 }),
      }),
    };
  }

  // ---- peace ----
  // "an action shouldnt inherently be able to end a war, but it offers peace to the opponent" (the owner,
  // 2026-11-03): a person's order to end their war is put to the other side as their offer of peace, each keeping
  // what it holds and nobody paying. Put first, so that the government it is put to may take it in the same answer
  // (its peace line, below): "a peace treaty was signed with the netherlands ... i simmed 6 months but they still
  // fought" (a player's report, 2026-11-09). The skip told the treaty the order brought about, and its line
  // accepting the offer was refused for want of an offer, which was made only after it.
  for (const { warId, from } of list(proposals)) {
    const put = proposePeace(next, { warId, from, terms: { territory: TERRITORY_AS_HELD }, players, date, round: turn });
    if (put.offer) next = put.world;
    if (typeof onProposed === "function") onProposed({ warId, from, to: put.to, offer: put.offer, reason: put.reason });
  }
  // Only what the skip says was made. Weariness is a figure the AI is told
  // (warStatsPrompt.js), never what makes a peace.
  for (const told of list(treaties)) {
    const checked = treatyFromSkip({ ...told, wars: next.wars, players, offers: next.peaceOffers });
    if (!checked.treaty) {
      if (typeof onRefused === "function") onRefused({ ...told, reason: checked.reason });
      continue;
    }
    // (A person's own offer accepted by the country it was put to: their peace, on their terms.)
    const { accepts, ...treaty } = checked.treaty;
    const made = makePeace(next, { ...treaty, date, round: turn, by: accepts ? "proposal" : "settled", players, regions });
    // The front may have moved since the letter was sent. A conquest
    // ending the war below must never stand in for the missing signature.
    if (made === next) {
      if (typeof onRefused === "function") onRefused({ ...told, reason: "settlement-unavailable" });
      continue;
    }
    next = made;
    if (accepts) next = { ...next, peaceOffers: normalizePeaceOffers(list(next.peaceOffers).map(offer =>
      offer?.id === accepts ? { ...offer, status: "accepted", answeredRound: turn,
        ...(isCanonicalGameDate(date) ? { answeredDate: date } : {}) } : offer)) };
  }
  next = endWarsOnPuppets(next, { date, round: turn });
  next = endConqueredWars(next, { held: holdings, date, round: turn, winner: playerSettlement && players.length === 1 ? players[0] : "" });
  const resumed = deferMorning ? next.wars : resumeCeasefires(next.wars, date, turn);
  if (resumed !== next.wars) next = { ...next, wars: resumed };
  next = { ...next, peaceOffers: withTurnPeaceOffers(next.peaceOffers, { wars: next.wars, round: turn, date }) };
  // (And a treaty one player put to another lapses when it stood too long, or the two went to war: treatyOffers.js.)
  if (Array.isArray(next.treatyOffers) && next.treatyOffers.length) next = { ...next, treatyOffers: withTurnTreatyOffers(next.treatyOffers, { wars: next.wars, round: turn }) };
  return next;
};

// "fully conquouring an enemy should end the war" (the owner, 2026-11-03): a war
// in which every country of one side holds no land at all, and the other side
// some, is over. A group is left out of the count (groups fight without land of
// their own), and a side made only of groups never ends this way. Ended with no
// terms: the conqueror keeps what it took.
//   held   Map, folded name -> how many regions it holds (regionHoldingsFromWorld or the map's count)
export const endConqueredWars = (world, { held = null, date = "", round = 0, winner = "" } = {}) => {
  const holdings = held instanceof Map ? held : regionHoldingsFromWorld(world);
  // (Only on a count of every region: one of the regions that changed hands alone would find landless a country
  // that holds all it ever did.)
  if (holdings.complete !== true) return world;
  const groups = new Set([
    ...Object.keys(world?.groups && typeof world.groups === "object" ? world.groups : {}),
    ...Object.keys(world?.defunctGroups && typeof world.defunctGroups === "object" ? world.defunctGroups : {}),
  ].map(fold));
  const countries = (side) => side.filter((name) => !groups.has(fold(name)));
  const landless = (side) => countries(side).length > 0 && countries(side).every((name) => !((holdings.get(fold(name)) ?? 0) > 0));
  const holdsLand = (side) => side.some((name) => (holdings.get(fold(name)) ?? 0) > 0);
  const ended = [];
  for (const war of list(world?.wars).filter(active)) {
    const [sideA, sideB] = sidesOf(war);
    const beaten = landless(sideB) && holdsLand(sideA) ? sideB : landless(sideA) && holdsLand(sideB) ? sideA : null;
    if (!beaten) continue;
    const victors = beaten === sideB ? sideA : sideB;
    ended.push({ id: clean(war.id), op: "end", actors: [], opponents: [], eventIds: [], baselineDate: clean(date), note: `${countries(beaten).join(", ")} fully conquered by ${victors.join(", ")}.` });
  }
  if (ended.length === 0) return list(world.wars).some(w => w.outcome?.settlement === "pending")
    ? recordVictories(world, new Set(), "") : world;
  const turn = Math.max(0, Math.round(figure(round)));
  const gone = new Set(ended.map((update) => update.id));
  const next = applyWarUpdates({ world, updates: ended, events: [], stopDate: clean(date), round: turn, limit: Infinity }).world;
  return {
    ...recordVictories(next, gone, winner),
    callsToArms: normalizeCallsToArms(list(next.callsToArms).map((call) => (gone.has(clean(call?.warId)) && call.status === "open" ? { ...call, status: "lapsed", answeredRound: turn } : call))),
  };
};

// A war in which every member of one side is now a puppet of a member of the
// other is over: a subject does not fight its overlord. "i conquered czechia
// fully as germany and i want to end the war but somehow my game still thinks
// im in war" (a player's report, 2026-11-03): Germany had made Czechia its
// protectorate, and its war on the protectorate went on for two years, the
// protectorate building fortified lines against it. Ended with no terms: what
// the overlord holds it keeps, and the puppet is its to command. The same world
// where no war is one.
export const endWarsOnPuppets = (world, { date = "", round = 0 } = {}) => {
  const puppets = list(world?.puppets).filter((row) => fold(row?.status || "active") === "active");
  if (puppets.length === 0) return world;
  const overlordsOf = (name) => puppets.filter((row) => fold(row?.puppet) === fold(name)).map((row) => fold(row?.overlord));
  const subjectTo = (subjects, rulers) => {
    const ruling = new Set(rulers.map(fold));
    return subjects.length > 0 && subjects.every((name) => overlordsOf(name).some((overlord) => ruling.has(overlord)));
  };
  const ended = [];
  for (const war of list(world?.wars).filter(active)) {
    const [sideA, sideB] = sidesOf(war);
    const subjects = subjectTo(sideB, sideA) ? sideB : subjectTo(sideA, sideB) ? sideA : null;
    if (!subjects) continue;
    const rulers = subjects === sideB ? sideA : sideB;
    const row = puppets.find((entry) => subjects.some((name) => fold(entry?.puppet) === fold(name)) && rulers.some((name) => fold(entry?.overlord) === fold(name)));
    ended.push({
      id: clean(war.id),
      op: "end",
      actors: [],
      opponents: [],
      eventIds: [],
      baselineDate: clean(date),
      note: `${subjects.join(", ")} became ${clean(row?.overlord)}'s ${clean(row?.kind) || "puppet"}.`,
    });
  }
  if (ended.length === 0) return world;
  const turn = Math.max(0, Math.round(figure(round)));
  const gone = new Set(ended.map((update) => update.id));
  const next = applyWarUpdates({ world, updates: ended, events: [], stopDate: clean(date), round: turn, limit: Infinity }).world;
  return {
    ...next,
    // Whatever was asked in those wars is answered by their ending.
    callsToArms: normalizeCallsToArms(list(next.callsToArms).map((call) => (gone.has(clean(call?.warId)) && call.status === "open" ? { ...call, status: "lapsed", answeredRound: turn } : call))),
  };
};

// The length of a turn's period, in days.
export const turnDays = (baseGame, nextGame) => {
  const days = diffGameDays(clean(baseGame?.gameDate || baseGame?.startDate), clean(nextGame?.gameDate));
  return Number.isFinite(days) && days > 0 ? days : 0;
};

// ---- a person's answers -------------------------------------------------------------------

// A world with an offer of peace taken: the war ends on its terms, or, with
// another person in it, the taker leaves it (makePeace). The same world when
// the offer is not open.
//   players   the countries people play
export const acceptPeaceOffer = (world, offerId, { date = "", round = 0, players = [], regions = [] } = {}) => {
  const offer = normalizePeaceOffers(world?.peaceOffers).find((entry) => entry.id === clean(offerId, 80));
  if (!offer || offer.status !== "open") return world;
  const made = makePeace(world, { warId: offer.warId, from: offer.from, to: offer.to, terms: offer.terms, date, round, by: "offer", players, regions });
  if (made === world) return world;
  return { ...made, peaceOffers: normalizePeaceOffers(list(made.peaceOffers).map((entry) => (entry.id === offer.id ? { ...entry, status: "accepted", answeredRound: Math.max(1, Math.round(figure(round))) } : entry))) };
};

// A front can move while a reply is on the way. Explain why the
// signature failed without withdrawing the offer or scheduling a retry.
function failedSignature(world, offer, players, regions, fallback) {
  const war = list(world.wars).find(row => row?.id === offer.warId);
  if (!war || !settleable(war)) return fallback;
  if (offeredRegionProblem(world, war, offer, regions, players)) return "unknown-region";
  return peaceProjection(world, war, { ...offer, regions, players })?.error || fallback;
}

// A world with an offer of peace turned down: its maker does not offer again for a while.
export const declinePeaceOffer = (world, offerId, { round = 0, date = "" } = {}) => {
  const offers = normalizePeaceOffers(world?.peaceOffers);
  if (!offers.some((entry) => entry.id === clean(offerId, 80) && entry.status === "open")) return world;
  return { ...world, peaceOffers: offers.map((entry) => (entry.id === clean(offerId, 80) ? { ...entry, status: "declined", answeredRound: Math.max(1, Math.round(figure(round))), ...(isCanonicalGameDate(date) ? { answeredDate: date } : {}) } : entry)) };
};

// An offer of peace an AI makes a person: a letter of the time skip's, or a
// leader's chat reply. Checked by peaceTerms.js offerFromAi; an open offer
// between the two in that war gives way to it.
//   from, to            the AI's country, the person's
//   terms               as the AI wrote them
//   players             the countries people play
//   source              "skip" | "chat" | "counter"
//   chatId, messageId   the thread and the message that carry it
// Returns { world, offer, reason }: `reason` says why nothing was offered ("" when it was).
export const offerPeace = (world, { from = "", to = "", terms = null, players = [], date = "", round = 0, source = "skip", chatId = "", messageId = "", netLossAtOffer, regions = [] } = {}) => {
  const made = offerFromAi({ from, to, terms, wars: world?.wars, players, round, date, source, chatId, messageId, offers: world?.peaceOffers });
  if (!made.offer) return { world, offer: null, reason: made.reason };
  const war = list(world.wars).find(entry => entry.id === made.offer.warId);
  if (offeredRegionProblem(world, war, made.offer, regions, players)) return { world, offer: null, reason: "unknown cession" };
  const issue = peaceProjection(world, war, { ...made.offer, players, regions })?.error;
  if (issue) return { world, offer: null, reason: issue };
  const offer = Number.isFinite(netLossAtOffer) && source === "skip"
    ? normalizePeaceOffer({ ...made.offer, netLossAtOffer }) : made.offer;
  return { world: { ...world, peaceOffers: withOffer(world?.peaceOffers, offer) }, offer, reason: "" };
};

// A person puts terms to the other side of a war. Nothing is decided here: the
// terms wait, open, for an answer. A side the AI plays answers through its
// first country, whose leader answers in the chat (answerPeaceProposal). A
// person is put terms by name, and takes or declines them as any offer: "offers
// between players, each country making its own peace" (the owner, 2026-11-15).
//   from      the country proposing (a person's)
//   to        the country they are put to: a person on the other side, by name; for a side the AI plays, its first
//   players   the countries people play
//   chatId, messageId   the thread and the person's message that put them, where known
// Returns { world, offer, to, reason }: `reason` says why nothing happened ("" when the terms were put): "played"
// for terms put to the AI on a side a person leads, "crossed" for a peace nobody could leave the war by
// (leavingByPeace: another person fights on against each of the two).
export const proposePeace = (world, { warId = "", from = "", to: named = "", answering = null, terms = null, players = [], regions = [], date = "", round = 0, chatId = "", messageId = "" } = {}) => {
  const war = list(world?.wars).find((entry) => clean(entry?.id) === clean(warId));
  if (!war || !settleable(war)) return { world, offer: null, to: "", reason: "no-war" };
  const sides = sidesOf(war);
  const mine = sides.findIndex((members) => members.some((member) => fold(member) === fold(from)));
  if (mine < 0) return { world, offer: null, to: "", reason: "not-in-war" };
  const played = new Set(list(players).map(fold));
  const person = clean(named) ? sides[1 - mine].find((member) => fold(member) === fold(named) && played.has(fold(member))) : null;
  // An unsolicited proposal goes to the coalition leader. A counter goes
  // back to the actual signatory, including a non-leading coalition member.
  const signer = answering && sides[1 - mine].find(member => fold(member) === fold(answering.from));
  if (answering && !signer) return { world, offer: null, to: "", reason: "not-open" };
  const to = person ?? signer ?? sides[1 - mine][0];
  // The participant can change while a chat draft is open. Do not
  // create a binding offer addressed to somebody outside that chat.
  if (chatId && clean(named) && fold(named) !== fold(to)) return { world, offer: null, to: "", reason: "not-open" };
  // An incoming message can arrive while a proposal form is open. The
  // player needs to see it and counter that exact offer before replacing it.
  if (chatId && !answering && openOfferBetween(world?.peaceOffers, from, to)) {
    return { world, offer: null, to: "", reason: "not-open" };
  }
  if (!to || (!person && played.has(fold(to)))) return { world, offer: null, to: to ?? "", reason: "played" };
  const leaving = leavingByPeace(war, { from, to, players });
  if (leaving && leaving.length === 0) return { world, offer: null, to, reason: person ? "crossed" : "played" };
  if (asksForCeasefire(terms) && (!validCeasefire(terms) || !canPauseWar(war, from, to, players))) {
    return { world, offer: null, to, reason: "ceasefire" };
  }
  const turn = Math.max(0, Math.round(figure(round)));
  const own = sides[mine].find((member) => fold(member) === fold(from)) ?? clean(from);
  const [offer] = normalizePeaceOffers([{
    id: peaceOfferId(world?.peaceOffers, { warId, from: own, round: turn }),
    warId: clean(warId),
    from: own,
    to,
    terms: clampTerms(terms, { from: own, to }),
    date: clean(date),
    round: turn,
    status: "open",
    source: "player",
    chatId,
    messageId,
  }]);
  if (!offer || (offer.terms.annexed && offer.terms.reparations)) return { world, offer: null, to, reason: "invalid-terms" };
  if (offeredRegionProblem(world, war, offer, regions, players)) return { world, offer: null, to, reason: "unknown-region" };
  const issue = peaceProjection(world, war, { ...offer, players, regions })?.error;
  if (issue) return { world, offer: null, to, reason: issue };
  if (answering && samePeaceTerms(offer.terms, answering.terms)) {
    return { world, offer: null, to, reason: "unchanged" };
  }
  const offered = { ...world, peaceOffers: withOffer(world?.peaceOffers, offer) };
  return { world: answering ? markCountered(offered, answering.id, offer.id) : offered, offer, to, reason: "" };
};

// Link the old card to its replacement only after the new offer exists.
// Keep the original status for older saves and history readers.
const markCountered = (world, original, replacement) => ({
  ...world,
  peaceOffers: world.peaceOffers.map(entry => entry.id === original ? { ...entry, counteredBy: replacement } : entry),
});

// What a leader nobody plays says of peace in a chat with a person: it answers
// the terms that person put to it (accept, decline, counter), or it offers
// peace of its own. Nothing the leader did not say is done: a reply that says
// nothing of the terms leaves them open.
//   from        the leader's country
//   to          the person's
//   verdict     { verdict: "accept" | "decline" | "counter" | "offer", terms? } (peaceTerms.js readPeaceVerdict)
//   players     the countries people play
//   chatId, messageId   the thread and the leader's message
// Returns { world, outcome, reason }: outcome "peace" | "declined" | "offered" | "", `reason` when nothing was done.
export const answerPeaceProposal = (world, { from = "", to = "", verdict = null, reply = "", players = [], date = "", round = 0, chatId = "", messageId = "", regions = [] } = {}) => {
  const word = clean(verdict?.verdict).toLowerCase();
  const turn = Math.max(1, Math.round(figure(round)));
  const open = openOfferBetween(world?.peaceOffers, from, to);
  const put = open && fold(open.from) === fold(to) && fold(open.to) === fold(from) ? open : null;
  const packageTerms = word === "accept" ? put?.terms : verdict?.terms;
  if (conditionalAcceptance(word, reply) || conflictsWithTerms(packageTerms, from, reply, verdict?.terms && put?.terms, regions)) {
    return { world, outcome: "", reason: "conflicting terms" };
  }
  const marked = (offers, status) => normalizePeaceOffers(list(offers).map((entry) => (entry?.id === put.id ? { ...entry, status, answeredRound: turn, ...(isCanonicalGameDate(date) ? { answeredDate: date } : {}) } : entry)));
  if (word === "accept") {
    if (!put) return { world, outcome: "", reason: "nothing put" };
    const made = makePeace(world, { warId: put.warId, from: put.from, to: put.to, terms: put.terms, date, round, by: "proposal", players, regions });
    if (made === world) return { world, outcome: "", reason: failedSignature(world, put, players, regions, "no-war") };
    return { world: { ...made, peaceOffers: marked(made.peaceOffers, "accepted") },
      outcome: validCeasefire(put.terms) ? "ceasefire" : "peace", reason: "" };
  }
  if (word === "decline") {
    if (!put) return { world, outcome: "", reason: "nothing put" };
    return { world: { ...world, peaceOffers: marked(world.peaceOffers, "declined") }, outcome: "declined", reason: "" };
  }
  if (word === "counter" || word === "offer") {
    if (!verdict?.terms) return { world, outcome: "", reason: "nothing put" };
    if (open && samePeaceTerms(open.terms, verdict.terms)) return { world, outcome: "", reason: "unchanged" };
    // A counter turns down what was put and offers other terms; an offer is made fresh.
    const base = put ? { ...world, peaceOffers: marked(world.peaceOffers, "declined") } : world;
    const made = offerPeace(base, { from, to, terms: verdict?.terms, players, regions, date, round, source: put ? "counter" : "chat", chatId, messageId });
    if (!made.offer) return { world, outcome: "", reason: made.reason };
    return { world: put ? markCountered(made.world, put.id, made.offer.id) : made.world, outcome: "offered", reason: "" };
  }
  return { world, outcome: "", reason: "unread" };
};

// A world with a call to arms answered.
//   honour   true joins the war on the defender's side; false breaks the treaty
// The same world when the call is not open.
export const answerCallToArms = (world, callId, honour, { date = "", round = 0, regions = [], onPayment } = {}) => {
  const calls = normalizeCallsToArms(world?.callsToArms);
  const call = calls.find((entry) => entry.id === clean(callId, 120));
  if (!call || call.status !== "open") return world;
  const turn = Math.max(1, Math.round(figure(round)));
  const answered = (status) => calls.map((entry) => (entry.id === call.id ? { ...entry, status, answeredRound: turn } : entry));
  if (!honour) return { ...withTreatyBroken(world, call, { date, round: turn, regions, onPayment }), callsToArms: answered("refused") };
  const war = list(world?.wars).find((entry) => clean(entry?.id) === call.warId);
  if (!war || !active(war)) return { ...world, callsToArms: answered("lapsed") };
  const side = sidesOf(war)[0].some((member) => fold(member) === fold(call.defender)) ? "join-a" : "join-b";
  const joined = applyWarUpdates({
    world,
    updates: [{ id: call.warId, op: side, actors: [call.ally], opponents: [], eventIds: [], baselineDate: clean(date) }],
    events: [],
    stopDate: clean(date),
    round: turn,
    limit: Infinity,
  }).world;
  return { ...joined, callsToArms: answered("honoured") };
};

// One thing a person does about a war between turns, whoever's screen it came from.
//   op        "direct" (order a subject to join a reviewed war),
//             "accept" | "decline" (an offer of peace, by its id), "honour" | "refuse"
//             (a call to arms, by its id), "propose" (terms of their own, for a war by
//             its id, which wait for the other side to answer: proposePeace)
//   ref       the offer's, call's or war's id
//   to        for "propose": the country the terms are put to (a person's, by name)
//   country   who is doing it: the offer or call must be theirs
// Returns { world, error, accepted, to, offerId }: `error` is a word for why
// nothing was done ("" when something was), `accepted` whether an offer or a
// call was taken, `offerId` the terms a "propose" put.
//   chatId, messageId   for "propose": the thread and the message that put the terms
export const playerDiplomacy = (world, { op = "", ref = "", terms = null, to = "", country = "", players = [], date = "", round = 0, chatId = "", messageId = "", regions = [], onPayment } = {}) => {
  const who = fold(country);
  const nothing = (error) => ({ world, error, accepted: false, to: "" });
  if (!who) return nothing("nobody");
  if (op === "direct") {
    const authority = subjectWars(world, country, to, players);
    if (!authority) return nothing("not-yours");
    const war = authority.choices.find((choice) => choice.id === ref);
    if (!war || war.review !== terms?.review) return nothing("not-open");
    const turn = Math.max(1, Math.round(figure(round)));
    const subject = authority.target;
    const joined = applyWarUpdates({
      world,
      updates: [{ id: ref, op: war.side === "A" ? "join-a" : "join-b", actors: [subject], opponents: [], eventIds: [], baselineDate: clean(date) }],
      events: [], stopDate: clean(date), round: turn, limit: Infinity,
    });
    const result = joined.wars.find((row) => row.id === ref);
    if (!joined.appliedIds.includes(ref) || warSideOf(result, subject) !== war.side) return nothing("not-open");
    const next = { ...world, wars: joined.wars };
    // A prior invitation cannot subsequently pull this country to the other side.
    if (Array.isArray(world.callsToArms)) {
      next.callsToArms = world.callsToArms.map((call) =>
        call.status === "open" && call.warId === ref && fold(call.ally) === fold(subject)
          ? { ...call, status: warSideOf(result, call.defender) === war.side ? "honoured" : "lapsed", answeredRound: turn }
          : call);
    }
    return { world: next, error: "", accepted: true, to: subject };
  }
  if (op === "accept" || op === "decline" || op === "counter" || op === "withdraw") {
    const offer = normalizePeaceOffers(world?.peaceOffers).find((entry) => entry.id === clean(ref, 80));
    if (!offer || offer.status !== "open") return nothing("not-open");
    // Withdrawal and acceptance both claim the same open offer inside
    // the world write. A reply still in flight no longer has its session.
    if (op === "withdraw") {
      if (fold(offer.from) !== who) return nothing("not-yours");
      const answeredRound = Math.max(1, Math.round(figure(round)));
      const peaceOffers = normalizePeaceOffers(world.peaceOffers).map(row =>
        row.id === offer.id ? { ...row, status: "withdrawn", answeredRound } : row);
      return { world: { ...world, peaceOffers }, error: "", accepted: false, to: offer.to };
    }
    if (fold(offer.to) !== who) return nothing("not-yours");
    // Terms a person put are taken only while that person plays their country
    // (multiplayer/host/foundings.js withSeatLetGo lapses a let-go player's).
    if (op !== "decline" && offer.source === "player" && !list(players).some((name) => fold(name) === fold(offer.from))) return nothing("maker-gone");
    if (op === "counter") {
      // The reference is the exact incoming offer. Never replace a newer
      // proposal that arrived while this player was editing an older one.
      if ((to && fold(to) !== fold(offer.from)) || !(PEACE_TERRITORIES.includes(terms?.territory) || validCeasefire(terms))) return nothing("not-open");
      if (!samePeaceTerms(terms, clampTerms(terms, { from: country, to: offer.from }))) return nothing("invalid-terms");
      const put = proposePeace(world, { warId: offer.warId, from: country, to: offer.from, answering: offer, terms, players, regions, date, round, chatId, messageId });
      return { world: put.world, error: put.reason, accepted: false, to: put.to, offerId: put.offer?.id ?? "" };
    }
    const next = op === "accept" ? acceptPeaceOffer(world, offer.id, { date, round, players, regions }) : declinePeaceOffer(world, offer.id, { round, date });
    if (next === world) return nothing(op === "accept" ? failedSignature(world, offer, players, regions, "not-open") : "not-open");
    return { world: next, error: "", accepted: op === "accept", to: offer.from };
  }
  if (op === "honour" || op === "refuse") {
    const call = normalizeCallsToArms(world?.callsToArms).find((entry) => entry.id === clean(ref, 120));
    if (!call || call.status !== "open") return nothing("not-open");
    if (fold(call.ally) !== who) return nothing("not-yours");
    return { world: answerCallToArms(world, call.id, op === "honour", { date, round, regions, onPayment }), error: "", accepted: op === "honour", to: call.defender };
  }
  if (op === "propose") {
    const put = proposePeace(world, { warId: ref, from: country, to, terms, players, regions, date, round, chatId, messageId });
    return { world: put.world, error: put.reason, accepted: false, to: put.to, offerId: put.offer?.id ?? "" };
  }
  return nothing("unknown");
};

export { TREATY_BROKEN_REPUTATION };

// The explicit, final decision from a victory report. A general command,
// peace letter, agreement or answer to a former bid cannot use this path.
// Start by returning occupations. Named cessions then keep the selected
// provinces, or explicit annexation transfers the entire estate.
export function settleVictory(world, { warId, winner, loser: requested, stamp, terms, date, round, regions } = {}) {
  const war = list(world.wars).find(w => w.id === warId);
  const review = pendingVictory(world, war, winner, requested);
  if (!review || !stamp || stamp !== review.stamp || !isCanonicalGameDate(date) || compareGameDates(date, war.endedDate) < 0 ||
      !Array.isArray(regions) || !regions.length || terms?.territory !== TERRITORY_RESTORED ||
      asksForCeasefire(terms) || terms.conditions?.length) return world;
  const { loser, beneficiary, annexable, canSubordinate } = review;
  const { annexed, puppet, reparations: fee, cessions = [] } = terms;
  const read = normalizeTerms(terms);
  if (annexed && (!annexable || annexed.country !== loser || annexed.by !== beneficiary ||
      puppet || fee || cessions.length)) return world;
  if (puppet && (!canSubordinate || puppet.subject !== loser || puppet.overlord !== beneficiary ||
      read.puppet?.kind !== puppet.kind)) return world;
  // Only the player can commit their own money. An independent partner's
  // treasury cannot be made to pay compensation on the player's orders.
  if (fee && (!read.reparations || fee.share !== read.reparations.share || fee.share < REPARATIONS_SHARE_LEAST / 2 ||
      fee.share > REPARATIONS_SHARE_CAP || fee.years !== read.reparations.years || fee.years > REPARATIONS_YEARS_CAP ||
      !(fee.payer === loser && fee.receiver === beneficiary ||
        fee.payer === winner && winner === beneficiary && fee.receiver === loser))) return world;
  if (!Array.isArray(cessions) || cessions.length > PEACE_CESSIONS_MOST ||
      cessions.length !== list(read.cessions).length || cessions.length >= review.count) return world;
  const claims = new Map();
  if (cessions.length) {
    const source = cessionMap(world, regions, [loser])(loser);
    for (const entry of read.cessions) {
      const area = source?.resolve(entry.region);
      if (!area || claims.has(area.id) || review.delegates.get(review.occupiers.get(area.id)) !== entry.to) return world;
      claims.set(area.id, entry.to);
    }
  }
  const next = applyPeace(world, { warId, from: beneficiary, to: loser, terms: read, date, round,
    by: "settled", players: [winner], regions }, true);
  if (next === world) return world;
  // Verify exact titles and actual control after the native map operations.
  // A return of only the largest share is not a return of the province.
  for (const [id, owner] of Object.entries(world.regionOwnershipOverrides)) {
    const title = world.regionSovereigntyOverrides?.[id] || owner;
    const target = next.regionOwnershipOverrides[id], legal = next.regionSovereigntyOverrides?.[id] || target;
    if (title === loser) {
      const expected = annexed?.by || claims.get(id) || loser;
      if (legal !== expected || target !== expected || Object.keys(splitOf(next, id)).length) return world;
    } else if (title !== legal || owner !== target) return world;
  }
  return next;
}
