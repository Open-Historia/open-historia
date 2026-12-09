/*! Open Historia — what achievements see of a world, and what changed © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The one place achievement triggers come from. The world is written by many
// hands (a time skip, the war engine, the projects clock, the Game Master, an
// order the player gives), and an achievement must hear of a war however it
// began. So nothing in those writers announces anything: after each write the
// game's documents are read into FACTS (buildFacts: who owns each region,
// every war, treaty, relation, puppet, project, structure, unit, spy, figure,
// group, offer, event and message, by its id), and two readings are compared
// ledger by ledger (diffFacts). What differs is the list of triggers, in a
// fixed order, each with its details (triggers.js).
//
// Everything read is a structured record: ids, the map's names, the ledgers'
// closed words, numbers and dates. No text is read for what it means.
//
// Pure, and loads in plain Node: the caller hands it the documents and the
// region catalog (runtime/assets.js loadRegionCatalog).

import { nameKey, sameName } from "../../../server/nameKey.js";
import { regionOwnerName } from "../../Game/AI/regionVocab.js";
import { filterToRenderedRegions } from "../renderedRegions.js";
import { outcomeSideOf } from "../warEndings.js";
import { warSideOf } from "../warRecord.js";
import { diffGameDays, gameDateDayNumber } from "../gameDates.js";
import { toCountryName } from "../ownerNames.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : []);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const lower = (value) => clean(value).toLowerCase();
const number = (value) => (value === null || value === undefined || value === "" ? null : (Number.isFinite(Number(value)) ? Number(value) : null));
const names = (value) => [...new Map(list(value).map(clean).filter(Boolean).map((name) => [nameKey(name), name])).values()];

// At most this many triggers of each kind come out of one comparison: a whole
// map changing hands at once (a scenario switched under a game) cannot flood
// the engine, and a flood of one kind (every figure of every country
// recalibrated) never pushes out another (the turn's notable event). The kinds
// that come one per region or per figure have room for more.
const MAX_TRIGGERS_PER_KIND = 500;
export const TRIGGER_CAPS = Object.freeze({
  region_changed: 1500,
  region_gained: 1500,
  region_lost: 1500,
  stat_changed: 1500,
});
const capOf = (type) => TRIGGER_CAPS[type] ?? MAX_TRIGGERS_PER_KIND;
// A trigger's lists of names are cut to this.
const MAX_NAMES = 24;
const cut = (items) => items.slice(0, MAX_NAMES);

// The source the game marks a public statement's event with, and the audiences it may be made to
// (runtime/publicCommunications.js PUBLICATION_SOURCE, PUBLIC_AUDIENCES; a test holds them alike).
export const PUBLICATION_SOURCE = "player-publication";
export const STATEMENT_AUDIENCES = Object.freeze(["domestic", "foreign-public", "worldwide", "institution"]);
// An institution's name, by the key it is kept under.
const institutionName = (world, id) => {
  const key = clean(id);
  if (!key || !isRecord(world?.institutions)) return "";
  const byId = isRecord(world.institutions.byId) ? world.institutions.byId : world.institutions;
  return clean(byId[key]?.name);
};

// The game's own figures every country has, whatever its stat sheet: read by
// the "stat" value and the stat_changed trigger beside the sheet's own paths.
export const GAME_FIGURES = Object.freeze(["reputation", "intelligence", "warWeariness", "warResources"]);
const RESOURCES_FULL = 100;

// A country's stat sheet as flat paths: stability, indices.x, economy.gdp,
// military.land, population.total, customStats.k. Only numbers.
const flattenSheet = (sheet) => {
  const out = new Map();
  if (!isRecord(sheet)) return out;
  const stability = number(sheet.stability);
  if (stability !== null) out.set("stability", stability);
  for (const head of ["indices", "economy", "military", "population", "customStats"]) {
    if (!isRecord(sheet[head])) continue;
    for (const [key, value] of Object.entries(sheet[head])) {
      const read = number(value);
      if (read !== null && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(key)) out.set(`${head}.${key}`, read);
    }
  }
  return out;
};

// A figure by country (name key -> value), and each country's name as the
// figure wrote it into `named` (key -> name), so a change is told by the name.
const byCountry = (rows, named) => {
  const out = new Map();
  for (const row of list(rows)) {
    const country = clean(row?.country);
    const value = number(row?.value);
    if (!country || value === null) continue;
    out.set(nameKey(country), value);
    if (!named.has(nameKey(country))) named.set(nameKey(country), country);
  }
  return out;
};
const byName = (record, named) => {
  const out = new Map();
  for (const [name, raw] of Object.entries(isRecord(record) ? record : {})) {
    const key = nameKey(name);
    const value = number(raw);
    if (!key || value === null) continue;
    out.set(key, value);
    if (!named.has(key)) named.set(key, clean(name));
  }
  return out;
};

// The facts of one reading. `catalog`: the region catalog (id, name, country).
export const buildFacts = ({ world = {}, game = {}, events = [], chats = [], catalog = [] } = {}) => {
  const w = isRecord(world) ? world : {};
  const player = clean(game?.country);
  const date = clean(game?.gameDate);
  const startDate = clean(game?.startDate) || date;
  const facts = {
    player,
    playerKey: nameKey(player),
    date,
    startDate,
    dayNumber: gameDateDayNumber(date),
    daysPlayed: Math.max(0, diffGameDays(startDate, date) ?? 0),
    round: Number(game?.round) || 1,
    difficulty: clean(game?.difficulty),
  };

  // The map: each region's owner, and how many each owner holds.
  const overrides = isRecord(w.regionOwnershipOverrides) ? w.regionOwnershipOverrides : {};
  const regions = filterToRenderedRegions(catalog, w);
  const owners = new Map();
  const regionNames = new Map();
  const counts = new Map();
  for (const region of regions) {
    const id = clean(region?.id);
    if (!id) continue;
    const owner = clean(regionOwnerName(region, overrides));
    regionNames.set(id, clean(region?.name) || id);
    if (!owner) continue;
    owners.set(id, owner);
    const key = nameKey(owner);
    const entry = counts.get(key) ?? { name: owner, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  facts.owners = owners;
  facts.regionNames = regionNames;
  facts.counts = counts;
  facts.regionTotal = owners.size;

  // Countries: whoever holds land, and every declared polity that is not dissolved.
  const polities = new Map();
  const dissolved = new Set();
  for (const [key, entry] of counts) polities.set(key, entry.name);
  // The names each polity was keyed by before a rename re-keyed it (gameState.js formerNames).
  const formerNames = new Map();
  for (const [key, record] of Object.entries(isRecord(w.polityOverrides) ? w.polityOverrides : {})) {
    const name = clean(record?.name) || clean(key);
    if (!name) continue;
    const former = list(record?.formerNames).map(clean).filter(Boolean).map(nameKey);
    if (former.length) formerNames.set(nameKey(name), former);
    if (lower(record?.status) === "dissolved") {
      dissolved.add(nameKey(name));
      polities.delete(nameKey(name));
    } else if (!polities.has(nameKey(name))) {
      polities.set(nameKey(name), name);
    }
  }
  if (player && !dissolved.has(facts.playerKey) && !polities.has(facts.playerKey)) polities.set(facts.playerKey, player);
  facts.polities = polities;
  facts.dissolved = dissolved;
  facts.formerNames = formerNames;

  // Groups, and the regions each controls.
  const groups = new Map();
  for (const [key, record] of Object.entries(isRecord(w.groups) ? w.groups : {})) {
    const name = clean(record?.name) || clean(key);
    if (name) groups.set(nameKey(name), name);
  }
  const groupAreas = new Map();
  for (const groupName of Object.values(isRecord(w.groupAreas) ? w.groupAreas : {})) {
    const key = nameKey(groupName);
    if (key) groupAreas.set(key, (groupAreas.get(key) ?? 0) + 1);
  }
  facts.groups = groups;
  facts.groupAreas = groupAreas;

  facts.wars = new Map(list(w.wars).filter((war) => clean(war?.id)).map((war) => [clean(war.id), {
    id: clean(war.id),
    title: clean(war.title),
    status: lower(war.status),
    sideA: names(war.sideA),
    sideB: names(war.sideB),
    startedDate: clean(war.startedDate),
    endedDate: clean(war.endedDate),
    outcome: isRecord(war.outcome) ? { lost: names(war.outcome.lost), dissolved: names(war.outcome.dissolved) } : null,
    record: war,
  }]));

  facts.agreements = new Map(list(w.agreements).filter((row) => clean(row?.id)).map((row) => [clean(row.id), {
    id: clean(row.id),
    type: lower(row.type),
    status: lower(row.status),
    parties: names(row.parties),
    guarantor: clean(row.guarantor),
  }]));

  facts.relations = new Map();
  for (const row of list(w.relations)) {
    const a = clean(row?.a);
    const b = clean(row?.b);
    if (!a || !b) continue;
    const pair = [nameKey(a), nameKey(b)].sort().join("|");
    facts.relations.set(pair, { a, b, score: number(row?.score) ?? 0, status: lower(row?.status) });
  }

  facts.puppets = new Map(list(w.puppets).filter((row) => clean(row?.id)).map((row) => [clean(row.id), {
    overlord: clean(row.overlord), puppet: clean(row.puppet), kind: lower(row.kind), status: lower(row.status),
  }]));

  const ownerOf = (row) => clean(toCountryName(clean(row?.ownerCode || row?.owner)) || row?.ownerCode || row?.owner);
  facts.projects = new Map(list(w.projects).filter((row) => clean(row?.id)).map((row) => [clean(row.id), { owner: ownerOf(row), status: lower(row.status) }]));
  facts.markers = new Map(list(w.markers).filter((row) => clean(row?.id)).map((row) => [clean(row.id), {
    owner: ownerOf(row), family: lower(row.family), status: lower(row.status) || "active",
  }]));
  facts.units = new Map(list(w.units).filter((row) => clean(row?.id)).map((row) => [clean(row.id), {
    owner: ownerOf(row), type: lower(row.unitType || row.type), status: lower(row.status),
  }]));
  // Armies and fleets are the forces engine's (world.forces: runtime/forces/state.js): a formation and a fleet are
  // units too, of their troop type or their kind (a fleet's kind is told as "naval", as a unit's was), there while
  // they stand; and so are those of an older save's list the engine has not carried over yet (world.formerUnits).
  // Ids of the lists never meet: each is kept under its own list's mark (`of`).
  for (const row of list(w.formerUnits)) {
    const id = clean(row?.id);
    if (!id || !(Number(row?.strength ?? 100) > 0)) continue;
    facts.units.set(`former:${id}`, { owner: ownerOf(row), type: lower(row.unitType || row.type), status: "idle", of: "former" });
  }
  for (const [mark, rows] of [["formation", list(w.forces?.formations)], ["fleet", list(w.forces?.fleets)]]) {
    for (const row of rows) {
      // (A formation is kept as a record, or as a row of its fields in order: forces/state.js FORMATION_ROW.)
      const record = Array.isArray(row) ? { id: row[0], owner: row[1], kind: row[2], strength: row[5], unitType: row[14] } : row;
      const id = clean(record?.id);
      if (!id || !(Number(record.strength ?? 100) > 0)) continue;
      facts.units.set(`${mark}:${id}`, {
        owner: clean(toCountryName(clean(record.owner)) || record.owner),
        type: lower(record.unitType || (mark === "fleet" ? "naval" : record.kind) || "infantry"),
        status: "idle",
        of: mark,
      });
    }
  }
  facts.spies = new Map(list(w.spies).filter((row) => clean(row?.id)).map((row) => [clean(row.id), {
    owner: clean(row.owner), target: clean(row.target), status: lower(row.status) || "active",
  }]));
  {
    const stats = new Map();
    for (const [country, sheet] of Object.entries(isRecord(w.countryStats) ? w.countryStats : {})) {
      const flat = flattenSheet(sheet);
      if (flat.size) stats.set(nameKey(country), { name: clean(country), figures: flat });
    }
    facts.stats = stats;
  }
  // The game's own figures, for every country that has one.
  const figureNames = new Map();
  facts.reputation = byName(w.internationalReputation, figureNames);
  facts.intelligence = byName(w.intelligence, figureNames);
  facts.warWeariness = byCountry(w.warWeariness, figureNames);
  facts.warResources = byCountry(w.warResources, figureNames);
  facts.figureNames = figureNames;

  facts.treatyOffers = new Map(list(w.treatyOffers).filter((row) => clean(row?.id)).map((row) => [clean(row.id), {
    from: clean(row.from), to: clean(row.to), type: lower(row.type), status: lower(row.status),
  }]));
  facts.peaceOffers = new Map(list(w.peaceOffers).filter((row) => clean(row?.id)).map((row) => [clean(row.id), {
    from: clean(row.from), to: clean(row.to), status: lower(row.status),
  }]));

  facts.events = new Map(list(events).filter((event) => clean(event?.id)).map((event) => [clean(event.id), event]));
  // Public statements a government made: the events the game writes for them (runtime/publicCommunications.js
  // planPublicPublication), told by their record, never their words: who made it, and to whom. Only
  // a statement that is final: the player may withdraw one until the next time skip takes it in
  // (publicCommunications.js canCancelPublicStatement: made today, and not yet heard by a skip), and
  // a withdrawn one leaves no trace in the history, so it is never counted, nor heard as made.
  facts.statements = new Map();
  const lastSkip = list(w.simulationHistory).find((row) => row?.mode === "jump" || row?.mode === "auto");
  const statementCursor = Number.isSafeInteger(w.publicStatementCursor) ? w.publicStatementCursor : 0;
  const heardFrom = Math.max(Number(lastSkip?.round) || 0, statementCursor);
  const withdrawable = (event, row) => clean(event.date) === date && Number.isSafeInteger(row.round) && row.round >= heardFrom && row.round <= facts.round && !event.audience?.length;
  for (const [id, event] of facts.events) {
    const row = event?.source === PUBLICATION_SOURCE && isRecord(event.publicStatement) ? event.publicStatement : null;
    const country = clean(toCountryName(clean(row?.polity)));
    if (!country || withdrawable(event, row)) continue;
    const audience = lower(row.audience?.kind);
    const target = clean(row.audience?.target);
    // The country or institution it was made to, by its name ("" for its own people or the whole world).
    const to = audience === "foreign-public" ? clean(toCountryName(target)) : audience === "institution" ? clean(institutionName(w, target) || row.audienceLabel) : "";
    facts.statements.set(id, { country, audience: STATEMENT_AUDIENCES.includes(audience) ? audience : "", to });
  }
  // Loans a government took: the financing agreements it signed (runtime/projectFinance.js, an "authorize"
  // receipt each), as the Government Finances page lists them. Of three kinds (`kind`): "market" (borrowed
  // from the domestic or international market), "recorded" (a loan from the historical record, with
  // the date its contract was made) and "project" (a lender financing projects, repaid from their
  // allowance). Its years run from the contract's date, for a recorded loan booked later.
  facts.loans = new Map();
  for (const receipt of list(w.projectFinance?.receipts)) {
    if (receipt?.type !== "authorize" || !clean(receipt.facilityId)) continue;
    const country = clean(toCountryName(clean(receipt.borrower)));
    if (!country) continue;
    const kind = lower(receipt.lenderKind);
    const lender = kind === "polity" ? clean(toCountryName(clean(receipt.lenderId))) : kind === "institution" ? clean(institutionName(w, receipt.lenderId)) : "";
    const recorded = Boolean(clean(receipt.contractDate));
    const days = diffGameDays(clean(receipt.contractDate) || clean(receipt.date), clean(receipt.maturity));
    facts.loans.set(clean(receipt.facilityId), {
      country,
      // Millions of 2026 US dollars (cents in the ledger), a percentage a year, whole years.
      amount: Math.round((Number(receipt.limitMinor) || 0) / 1e6) / 100,
      interest: Math.round(Number(receipt.annualRateBps) || 0) / 100,
      years: Number.isFinite(days) ? Math.max(0, Math.round(days / 365)) : 0,
      fromMarket: kind === "market",
      kind: recorded ? "recorded" : kind === "market" ? "market" : "project",
      lender,
    });
  }
  {
    // Each conversation's messages the player wrote, counted.
    facts.messages = new Map();
    for (const chat of list(chats)) {
      const id = clean(chat?.id);
      if (!id) continue;
      const sent = list(chat?.messages).filter((message) => lower(message?.role) === "user").length;
      const to = names(list(chat?.countries).map((entry) => (typeof entry === "string" ? entry : entry?.name)))
        .filter((name) => !sameName(name, player));
      facts.messages.set(id, { sent, to, group: to.length > 1 });
    }
  }
  return facts;
};

// --- What changed ---------------------------------------------------------------

const WAR_ENDED = "ended";
const LIVE_AGREEMENT = "active";

const sideOfPlayer = (war, player) => (player ? warSideOf(war.record ?? war, player) : "");
const enemiesOf = (war, side) => (side === "A" ? war.sideB : side === "B" ? war.sideA : []);
const alliesOf = (war, side, player) => (side === "A" ? war.sideA : side === "B" ? war.sideB : []).filter((name) => !sameName(name, player));

// Whether two names are at war in a reading: an active or ceasefire war has them on opposite sides.
export const atWarIn = (facts, a, b) => {
  for (const war of facts?.wars?.values() ?? []) {
    if (war.status === WAR_ENDED) continue;
    const sideA = warSideOf(war.record ?? war, a);
    const sideB = warSideOf(war.record ?? war, b);
    if (sideA && sideB && sideA !== sideB) return true;
  }
  return false;
};

// The countries that took a new name between two readings: new name key -> old
// name key. A rename re-keys a polity (its regions, figures and relations move
// to the new name), so it is told apart from a conquest by the structured
// records, never by the words: the new name's record names the old one among
// its former names (server/polityRename.js), or the player's country changed
// to a name new to the map. Either way the old name is gone and the new one
// was not there before. (A name new to the map taking all of a country's land
// with no such record is a country founded and one fallen.)
const renamesBetween = (before, after) => {
  const out = new Map();
  const taken = new Set();
  const consider = (oldKey, newKey) => {
    if (!oldKey || !newKey || oldKey === newKey || out.has(newKey) || taken.has(oldKey)) return;
    if (!before.polities.has(oldKey) || after.polities.has(oldKey) || after.dissolved.has(oldKey)) return;
    if (before.polities.has(newKey) || !after.polities.has(newKey)) return;
    out.set(newKey, oldKey);
    taken.add(oldKey);
  };
  for (const [newKey, olds] of after.formerNames ?? []) for (const oldKey of olds) consider(oldKey, newKey);
  if (before.player && after.player) consider(before.playerKey, after.playerKey);
  return out;
};

// The triggers between two readings, in a fixed order: time, the map,
// countries, wars, treaties and offers, relations and puppets, projects,
// structures, forces, spies, figures, groups, events, messages. A null
// `before` is the first reading of a game: nothing has changed yet.
export const diffFacts = (before, after) => {
  if (!before || !after) return [];
  const out = [];
  const counted = new Map();
  const push = (type, payload) => {
    const count = counted.get(type) ?? 0;
    if (count >= capOf(type)) return;
    counted.set(type, count + 1);
    out.push({ type, payload });
  };
  const player = after.player;
  const isPlayer = (name) => Boolean(player) && sameName(name, player);
  // Countries renamed: new key -> old key, and the other way.
  const renames = renamesBetween(before, after);
  const renamedFrom = new Set(renames.values());
  const formerKey = (key) => renames.get(key) ?? key;
  const isRename = (from, to) => renames.get(nameKey(to)) === nameKey(from);

  // Time.
  if (after.player && before.player && !sameName(before.player, after.player)) {
    push("player_country_changed", { from: before.player, to: after.player, renamed: isRename(before.player, after.player) });
  }
  if ((after.dayNumber ?? 0) > (before.dayNumber ?? 0) || after.round > before.round) {
    push("turn", {
      days: Math.max(0, (after.dayNumber ?? 0) - (before.dayNumber ?? 0)),
      fromDate: before.date,
      toDate: after.date,
      round: after.round,
    });
  }

  // The map. Who took the most of each owner's regions, for a country that fell.
  const takenFrom = new Map();
  for (const [id, to] of after.owners) {
    const from = before.owners.get(id);
    if (!from || sameName(from, to) || isRename(from, to)) continue;
    const region = after.regionNames.get(id) ?? id;
    push("region_changed", { region, from, to });
    if (isPlayer(to)) push("region_gained", { region, from });
    if (isPlayer(from)) push("region_lost", { region, to });
    const key = nameKey(from);
    const takers = takenFrom.get(key) ?? new Map();
    takers.set(nameKey(to), { name: to, count: (takers.get(nameKey(to))?.count ?? 0) + 1 });
    takenFrom.set(key, takers);
  }

  // Countries that came onto the map, and those that fell.
  for (const [key, name] of after.polities) {
    if (!before.polities.has(key) && !before.dissolved.has(key) && !renames.has(key)) push("polity_founded", { country: name });
  }
  for (const [key, name] of before.polities) {
    if (renamedFrom.has(key)) continue;
    const nowDissolved = after.dissolved.has(key) && !before.dissolved.has(key);
    const heldLand = (before.counts.get(key)?.count ?? 0) > 0;
    const holdsLand = (after.counts.get(key)?.count ?? 0) > 0;
    const landless = !nowDissolved && heldLand && !holdsLand;
    if (!nowDissolved && !landless) continue;
    const takers = [...(takenFrom.get(key)?.values() ?? [])].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    push("polity_dissolved", { country: name, reason: nowDissolved ? "dissolved" : "landless", by: takers[0]?.name ?? "", isPlayer: isPlayer(name) });
  }

  // Wars.
  for (const [id, war] of after.wars) {
    const was = before.wars.get(id);
    const side = sideOfPlayer(war, player);
    const base = { war: war.title, enemies: cut(enemiesOf(war, side)), allies: cut(alliesOf(war, side, player)), involvesPlayer: Boolean(side) };
    if (!was) {
      if (war.status !== WAR_ENDED) {
        push("war_started", { ...base, sideA: cut(war.sideA), sideB: cut(war.sideB), playerRole: side === "A" ? "attacker" : side === "B" ? "defender" : "none" });
      }
    } else {
      // Countries that joined a war already being fought.
      const joined = [...war.sideA.map((name) => ["A", name]), ...war.sideB.map((name) => ["B", name])]
        .filter(([, name]) => !warSideOf(was.record ?? was, name)
          && !(renames.has(nameKey(name)) && warSideOf(was.record ?? was, before.polities.get(renames.get(nameKey(name))) ?? "")));
      for (const [joinedSide, name] of joined) {
        const own = joinedSide === "A" ? war.sideA : war.sideB;
        const other = joinedSide === "A" ? war.sideB : war.sideA;
        push("war_joined", { war: war.title, country: name, enemies: cut(other), allies: cut(own.filter((member) => !sameName(member, name))), isPlayer: isPlayer(name), involvesPlayer: Boolean(side) });
      }
      if (war.status === "ceasefire" && was.status === "active") push("war_ceasefire", { war: war.title, enemies: base.enemies, involvesPlayer: base.involvesPlayer });
    }
    // A war's end counts once its outcome is known (warEndings.js): the skip
    // that ends a war is asked how it ended, the same turn or the next.
    const endedNow = war.status === WAR_ENDED && war.outcome && !(was && was.status === WAR_ENDED && was.outcome);
    if (endedNow) {
      const lost = war.outcome.lost;
      const losersA = war.sideA.some((name) => lost.some((loser) => sameName(loser, name)));
      const losersB = war.sideB.some((name) => lost.some((loser) => sameName(loser, name)));
      const losers = losersA ? war.sideA : losersB ? war.sideB : [];
      const winners = losersA ? war.sideB : losersB ? war.sideA : [];
      const outcome = side ? outcomeSideOf(war.record ?? war, player) : "";
      const result = !side ? "none" : outcome === "won" ? "won" : outcome === "lost" ? "lost" : lost.length === 0 ? "draw"
        // A player on the winning side who was not named among the losers.
        : winners.some((name) => isPlayer(name)) ? "won" : "lost";
      const days = Math.max(0, diffGameDays(war.startedDate, war.endedDate || after.date) ?? 0);
      push("war_ended", {
        ...base,
        result,
        winners: cut(winners),
        losers: cut(losers),
        dissolved: cut(war.outcome.dissolved),
        days,
        playerRole: side === "A" ? "attacker" : side === "B" ? "defender" : "none",
      });
    }
  }

  // Treaties.
  for (const [id, row] of after.agreements) {
    const was = before.agreements.get(id);
    const involvesPlayer = row.parties.some(isPlayer);
    const others = cut(row.parties.filter((name) => !isPlayer(name)));
    if (row.status === LIVE_AGREEMENT && (!was || was.status !== LIVE_AGREEMENT)) {
      push("treaty_signed", {
        type: row.type, parties: cut(row.parties), others, guarantor: row.guarantor, involvesPlayer,
        withGroup: row.parties.some((name) => after.groups.has(nameKey(name))),
      });
    }
    if (was && was.status === LIVE_AGREEMENT && row.status !== LIVE_AGREEMENT) {
      const broken = row.parties.some((a) => row.parties.some((b) => a !== b && atWarIn(after, a, b)));
      push("treaty_ended", { type: row.type, parties: cut(row.parties), others, how: ["ended", "expired", "suspended"].includes(row.status) ? row.status : "ended", broken, involvesPlayer });
    }
  }
  for (const [id, row] of before.agreements) {
    if (after.agreements.has(id) || row.status !== LIVE_AGREEMENT) continue;
    const broken = row.parties.some((a) => row.parties.some((b) => a !== b && atWarIn(after, a, b)));
    push("treaty_ended", { type: row.type, parties: cut(row.parties), others: cut(row.parties.filter((name) => !isPlayer(name))), how: "ended", broken, involvesPlayer: row.parties.some(isPlayer) });
  }
  for (const [id, row] of after.treatyOffers) {
    const was = before.treatyOffers.get(id);
    if (was && was.status === "open" && row.status !== "open") {
      push("treaty_offer_answered", { from: row.from, to: row.to, type: row.type, answer: row.status, involvesPlayer: isPlayer(row.from) || isPlayer(row.to) });
    }
  }
  for (const [id, row] of after.peaceOffers) {
    const was = before.peaceOffers.get(id);
    if (was && was.status === "open" && row.status !== "open") {
      push("peace_offer_answered", { from: row.from, to: row.to, answer: row.status, involvesPlayer: isPlayer(row.from) || isPlayer(row.to) });
    }
  }

  // Relations.
  for (const [pair, row] of after.relations) {
    const was = before.relations.get(pair) ?? before.relations.get([formerKey(nameKey(row.a)), formerKey(nameKey(row.b))].sort().join("|"));
    const fromScore = was ? was.score : 0;
    if (was && was.score === row.score && was.status === row.status) continue;
    const involvesPlayer = isPlayer(row.a) || isPlayer(row.b);
    push("relation_changed", {
      other: involvesPlayer ? (isPlayer(row.a) ? row.b : row.a) : "",
      a: row.a, b: row.b, fromScore, toScore: row.score,
      fromStatus: was ? was.status : "", toStatus: row.status, involvesPlayer,
    });
  }

  // Puppets.
  for (const [id, row] of after.puppets) {
    const was = before.puppets.get(id);
    const change = !was && row.status === "active" ? "installed"
      : was && was.status !== row.status && ["released", "annexed", "revolted"].includes(row.status) ? row.status
        : was && was.status !== "active" && row.status === "active" ? "installed" : "";
    if (change) push("puppet_changed", { overlord: row.overlord, puppet: row.puppet, kind: row.kind, change, involvesPlayer: isPlayer(row.overlord) || isPlayer(row.puppet) });
  }

  // Projects.
  if (after.projects && before.projects) {
    const OPEN = new Set(["planning", "active", "stalled", "paused"]);
    for (const [id, row] of after.projects) {
      const was = before.projects.get(id);
      if (!was && OPEN.has(row.status)) push("project_started", { owner: row.owner, isPlayer: isPlayer(row.owner) });
      if (row.status === "complete" && was?.status !== "complete") push("project_completed", { owner: row.owner, isPlayer: isPlayer(row.owner) });
      if ((row.status === "failed" || row.status === "cancelled") && was && OPEN.has(was.status)) {
        push("project_failed", { owner: row.owner, isPlayer: isPlayer(row.owner), cancelled: row.status === "cancelled" });
      }
    }
  }

  // Structures: built when standing and new or newly finished; lost when destroyed or gone.
  if (after.markers && before.markers) {
    // gameState.js MARKER_STATUSES: planned and under_construction are not built
    // yet; destroyed and abandoned are gone.
    const STANDING = new Set(["active", "damaged", "inactive"]);
    const standing = (row) => Boolean(row) && STANDING.has(row.status);
    const gone = (row) => row?.status === "destroyed" || row?.status === "abandoned";
    for (const [id, row] of after.markers) {
      const was = before.markers.get(id);
      if (standing(row) && !standing(was) && !gone(was)) push("structure_built", { owner: row.owner, family: row.family, isPlayer: isPlayer(row.owner) });
      if (was && standing(was) && gone(row)) push("structure_lost", { owner: was.owner, family: was.family, isPlayer: isPlayer(was.owner) });
    }
    for (const [id, was] of before.markers) {
      if (!after.markers.has(id) && standing(was)) push("structure_lost", { owner: was.owner, family: was.family, isPlayer: isPlayer(was.owner) });
    }
  }

  // Forces: a unit raised (not one still pending the player's deployment), a unit gone.
  if (after.units && before.units) {
    const alive = (row) => row && row.status !== "defeated" && row.status !== "pending";
    // When the forces engine takes a game's armies over (as it is first entered, or an older save's moved over
    // once: forces/begin.js) nobody is raised and nobody destroyed: the armies there before are the formations there after,
    // and each country is given the army it keeps in peace. Only the world's own units are told of then.
    const engines = (facts) => [...facts.units.values()].some((row) => row.of === "formation" || row.of === "fleet");
    const begun = !engines(before) && engines(after);
    const told = (row) => !begun || !row?.of;
    for (const [id, row] of after.units) {
      if (!told(row)) continue;
      const was = before.units.get(id);
      if (alive(row) && !alive(was) && !(was && was.status === "defeated")) push("unit_created", { owner: row.owner, unitType: row.type, isPlayer: isPlayer(row.owner) });
      if (was && alive(was) && row.status === "defeated") {
        push("unit_destroyed", { owner: was.owner, unitType: was.type, isPlayer: isPlayer(was.owner), enemyOfPlayer: Boolean(player) && atWarIn(before, player, was.owner) });
      }
    }
    for (const [id, was] of before.units) {
      if (!told(was)) continue;
      if (!after.units.has(id) && alive(was)) {
        push("unit_destroyed", { owner: was.owner, unitType: was.type, isPlayer: isPlayer(was.owner), enemyOfPlayer: Boolean(player) && atWarIn(before, player, was.owner) });
      }
    }
  }

  // Spies.
  if (after.spies && before.spies) {
    for (const [id, row] of after.spies) {
      const was = before.spies.get(id);
      const change = !was ? (row.status === "active" ? "deployed" : "") : was.status !== row.status ? row.status : "";
      if (change && change !== "active") {
        push("spy_changed", { owner: row.owner, target: row.target, change, ownedByPlayer: isPlayer(row.owner), targetsPlayer: isPlayer(row.target) });
      }
    }
  }

  // Figures: the sheets, and the game's own.
  const figure = (country, stat, beforeValue, afterValue) => {
    if (afterValue === null || afterValue === undefined || beforeValue === null || beforeValue === undefined || afterValue === beforeValue) return;
    push("stat_changed", { country, stat, before: beforeValue, after: afterValue, delta: Math.round((afterValue - beforeValue) * 1000) / 1000, isPlayer: isPlayer(country) });
  };
  if (after.stats && before.stats) {
    for (const [key, entry] of after.stats) {
      const was = before.stats.get(key) ?? before.stats.get(formerKey(key));
      if (!was) continue;
      for (const [path, value] of entry.figures) figure(entry.name, path, was.figures.get(path), value);
    }
  }
  const polityName = (key) => after.polities.get(key) ?? before.polities.get(key) ?? after.figureNames?.get(key) ?? before.figureNames?.get(key) ?? key;
  for (const [figureName, fallback] of [["reputation", null], ["intelligence", null], ["warWeariness", 0], ["warResources", RESOURCES_FULL]]) {
    // A renamed country's figure is told under its new name, from its old name's value.
    const keys = new Set([...after[figureName].keys(), ...[...before[figureName].keys()].filter((key) => !renamedFrom.has(key))]);
    for (const key of keys) {
      const beforeKey = before[figureName].has(key) ? key : formerKey(key);
      const was = before[figureName].has(beforeKey) ? before[figureName].get(beforeKey) : fallback;
      const now = after[figureName].has(key) ? after[figureName].get(key) : fallback;
      figure(polityName(key), figureName, was, now);
    }
  }

  // Groups.
  for (const [key, name] of after.groups) if (!before.groups.has(key)) push("group_formed", { group: name });
  for (const [key, name] of before.groups) {
    if (after.groups.has(key)) continue;
    const foughtPlayer = Boolean(player) && [...after.wars.values()].some((war) => {
      const playerSide = warSideOf(war.record ?? war, player);
      const groupSide = warSideOf(war.record ?? war, name);
      return playerSide && groupSide && playerSide !== groupSide;
    });
    push("group_ended", { group: name, foughtPlayer });
  }

  // Events new to the history.
  if (after.events && before.events) {
    for (const [id, event] of after.events) {
      if (before.events.has(id)) continue;
      const parties = [...list(event?.combatants), ...list(event?.concerns).map((entry) => (typeof entry === "string" ? entry : entry?.name ?? entry?.polity))];
      push("event_applied", {
        importance: lower(event?.importance) || "minor",
        tags: cut(names(event?.tags)),
        notable: event?.notable === true,
        involvesPlayer: event?.playerRelated === true || parties.some((name) => isPlayer(name)),
        warRelated: Boolean(clean(event?.warId)),
      });
    }
  }

  // Public statements made, and loans taken: each new one once.
  if (after.statements && before.statements) {
    for (const [id, row] of after.statements) {
      if (!before.statements.has(id)) push("statement_made", { country: row.country, audience: row.audience, to: row.to, isPlayer: isPlayer(row.country) });
    }
  }
  if (after.loans && before.loans) {
    for (const [id, row] of after.loans) {
      if (!before.loans.has(id)) push("loan_taken", { ...row, isPlayer: isPlayer(row.country) });
    }
  }

  // Messages the player wrote.
  if (after.messages && before.messages) {
    for (const [id, thread] of after.messages) {
      const sent = thread.sent - (before.messages.get(id)?.sent ?? 0);
      if (sent > 0) push("message_sent", { to: cut(thread.to), group: thread.group });
    }
  }
  return out;
};
