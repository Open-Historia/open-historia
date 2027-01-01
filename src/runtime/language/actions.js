/*! Open Historia — what a scripted event or a mod does to the world, through the engine's own doors © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A run of an event's or a mod's program hands back its actions (the
// interpreter's act(op, args)); here they are carried out, in order, each
// through the door the engine already has for it. No action writes a field
// of the world itself:
//
//   changeStat, setStat     a country's sheet: gameState.js applyCountryStatPatchToWorld
//                           (the projects' and the treaties' door); its standing:
//                           agreementEngine.js withReputation
//   moveRegion              an event's region transfers: gameState.js applyEventImpactsToWorld
//   addUnits                an air wing: an event's unit spawns, the same door. An army
//                           or a fleet is the forces engine's (world.forces): formations
//                           raised at the place (forces/state.js withFormations), ships
//                           laid down in its owner's yards nearest it; in a game still on
//                           an older save's battlefields, the list the engine carries
//                           over once (world.formerUnits)
//   damageUnitsNear         air wings' strength lowered, the same door (its "strength" op,
//                           which destroys a unit left with none); the armies and fleets
//                           near the place, the forces engine's, struck through its own door:
//                           a strike order written into the world's forces (forces/
//                           strikeOrders.js queueStrike), which the next run carries out on
//                           its first morning by the engine's own rules (forces/strikeFire.js).
//                           What a mod's strike does where it lands
//   strikeForces            a strike order on armies, fleets or both, by a unit's name, a
//                           region's or a country's, through the same door
//   dissolveCountry         gameState.js dissolvePolity (the one door a country falls by)
//   startWar, endWar        the war ledger: nativeWarLedger.js applyWarUpdates, and the
//                           war's outcome: warEndings.js recordWarEndings
//   signTreaty, endTreaty   an agreement made or ended: agreementEngine.js
//                           settleAgreementStarts / settleAgreementEnds
//   changeRelation          agreementEngine.js withRelationShift
//   happen, addEvent        an event written into the history (the caller appends
//                           it through the events document's write queue) and the
//                           program log the next skip's prompt reads (ledgers.js)
//   tellAi                  the program log
//   setModStat, changeModStat   the mod's own figures (ledgers.js)
//   callEvent               a "called" trigger for the event named
//   toast, message, notice  words for the player (the caller shows them)
//   sendToMods              a "mod_message" trigger for the game's other mods, and
//                           the same for their sprites (the caller hands it on)
//
// An action that cannot be carried out (a country or region nobody has, a
// figure the sheet lacks) is refused with its reason and the rest go on: a
// program never breaks a turn. Names are the map's names, never ids: a region
// named by several regions of the map moves them all, as "holds region"
// reads them all.
//
// An author's numbers are the author's: a change is held only to what its
// figure can be (points 0-100, nothing below zero), not to the caps the AI's
// guesses are held to. A change of GDP or of the population is in percent.
//
// Pure, and loads in plain Node: the caller (language/programRuntime.js) reads
// and writes the documents.

import {
  applyCountryStatPatchToWorld,
  applyEventImpactsToWorld,
  buildOwnerFootprint,
  dissolvePolity,
  normalizeWorldState,
} from "../gameState.js";
import { settleAgreementEnds, settleAgreementStarts, withRelationShift, withReputation } from "../../Game/AI/agreementEngine.js";
import { applyWarUpdates } from "../../Game/AI/nativeWarLedger.js";
import { contentWarId, warSideOf } from "../warRecord.js";
import { recordWarEndings } from "../warEndings.js";
import { statMeasure, statValueOf } from "../projectEngine.js";
import { appendProgramLog, readModStat, writeModStat } from "./ledgers.js";
import { LAND_KINDS } from "../forces/constants.js";
import { atWarWith } from "../forces/ops.js";
import { normalizeForces, withFormations } from "../forces/state.js";
import { STRIKE_DAYS_MOST, STRIKE_HITS, STRIKE_POWER_MOST, STRIKE_UNITS_MOST, queueStrike } from "../forces/strikeOrders.js";
import { findUnitType, mayFieldUnitType, normalizeUnitTypes } from "../unitTypes.js";
import { WRITE_OPS } from "./vocabulary.js";
import { MOST_MESSAGES_PER_BATCH, MOST_UI_PER_BATCH } from "./programEngine.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLocaleLowerCase();
const finite = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);

// The treaty types an action may sign (the world's agreement types).
export const SIGNABLE_TREATY_TYPES = Object.freeze([
  "alliance", "mutual_defense", "guarantee", "non_aggression", "friendship_consultation", "trade_economic",
  "military_cooperation", "military_access", "neutrality", "peace_settlement", "other",
]);
const UNIT_KINDS = new Set(["infantry", "armor", "air", "naval", "artillery", "garrison"]);
export const MOST_UNITS_PER_ACTION = 6;
// The units one damageUnitsNear reaches (the nearest first), and how far from its place, in km.
export const MOST_UNITS_DAMAGED = 12;
export const MOST_DAMAGE_KM = 500;
const kmBetween = (a, b) => {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};
// The world-changing actions one batch carries out (every round of what its
// actions set off together): each goes through a door that reads the whole
// world again, so a loop of a thousand would hold the game for minutes. Past
// it, an action is refused ("too-many-actions") and the rest go on.
export const MOST_WRITES_PER_BATCH = 48;
// The messages one mod sends the other mods in one batch, every round together (the caller's
// count, carried through its rounds, or one call's own): past it they are refused
// ("too-many-messages"), which the game's log notes as it notes every refusal.
export const MOST_MOD_MESSAGES_PER_BATCH = 40;
// The refusals a batch lists; the rest are counted (`refusedMore`).
export const MOST_REFUSED_PER_BATCH = 200;

// --- Countries, regions and figures, by name ----------------------------------------

const countryIn = (world, name) => {
  const wanted = fold(name);
  if (!wanted) return "";
  const sheets = Object.keys(world?.countryStats ?? {});
  const overrides = Object.entries(world?.polityOverrides ?? {});
  return sheets.find((key) => fold(key) === wanted)
    ?? overrides.find(([key, row]) => fold(key) === wanted || fold(row?.name) === wanted)?.[0]
    ?? Object.values(world?.regionOwnershipOverrides ?? {}).find((owner) => fold(owner) === wanted)
    ?? Object.keys(world?.groups ?? {}).find((key) => fold(key) === wanted)
    ?? "";
};
const knownCountry = (world, name, context) => countryIn(world, name)
  || clean(list(context.regionCatalog).find((row) => clean(name) && fold(row?.country) === fold(name))?.country)
  || (context.player && fold(context.player) === fold(name) ? clean(context.player) : "");

const regionsNamed = (catalog, name) => {
  const wanted = fold(name);
  if (!wanted) return [];
  const byName = list(catalog).filter((row) => fold(row?.name) === wanted);
  return byName.length ? byName : list(catalog).filter((row) => fold(row?.id) === wanted);
};

const ownerOf = (world, row) => clean(world?.regionOwnershipOverrides?.[row.id]) || clean(row.country);

// A new value of a figure on the scale it lives on.
const settleFigure = (path, measure, current, value) => {
  let next = value;
  const key = path.split(".")[1];
  if (measure === "points" || (measure === "custom" && current >= 0 && current <= 100)) next = Math.max(0, Math.min(100, next));
  if (measure === "rate" && key === "unemployment") next = Math.max(0, Math.min(100, next));
  if (measure === "debt" || measure === "percentGdp" || measure === "percentPopulation") next = Math.max(0, next);
  if (measure === "percentPopulation") next = Math.round(next);
  return Math.round(next * 10000) / 10000;
};

const statPatch = (path, value) => {
  const [head, key] = path.split(".");
  return head === "stability" ? { stability: value } : { [head]: { [key]: value } };
};

// --- Strikes on armies and fleets ---------------------------------------------------

// A strike order written into the world's forces through the engine's door (forces/strikeOrders.js queueStrike):
// the next run carries it out. Never applied here: armies and fleets change only inside a run.
const queueForcesStrike = (world, order) => {
  const done = queueStrike(normalizeForces(world.forces), order, { normalize: normalizeForces });
  return done.forces ? { world: { ...world, forces: done.forces } } : refuse(done.refused);
};

// What a strike's target names, as the mod wrote it: a formation's or a fleet's name, a region's, a
// country's; "unit: X", "region: X" or "country: X" where a name is several of them (a plain name
// is a unit's first, then a region's, then a country's). The order's target fields, or null.
const strikeTargetOf = (world, written, context) => {
  const text = clean(written, 160);
  const tagged = text.match(/^(unit|region|country)\s*:\s*(.+)$/i);
  const kind = tagged ? tagged[1].toLowerCase() : "";
  const name = tagged ? clean(tagged[2]) : text;
  if (!name) return null;
  const forces = normalizeForces(world.forces);
  if (!kind || kind === "unit") {
    const units = [...forces.formations, ...forces.fleets].filter((unit) => fold(unit?.name) === fold(name)).map((unit) => unit.id).slice(0, STRIKE_UNITS_MOST);
    if (units.length) return [{ units }];
    if (kind) return null;
  }
  if (!kind || kind === "region") {
    const rows = regionsNamed(context.regionCatalog, name);
    if (rows.length) return rows.slice(0, 4).map((row) => ({ place: clean(row.id) }));
    if (kind) return null;
  }
  const owner = knownCountry(world, name, context);
  return owner ? [{ of: owner }] : null;
};

// --- The actions -------------------------------------------------------------------

const refuse = (reason) => ({ refused: reason });

// (No prototype: an action is found by its own name, "constructor" is none.)
const ACTIONS = {
  __proto__: null,
  changeStat: (world, args, context) => figureAction(world, args, context, "change"),
  setStat: (world, args, context) => figureAction(world, args, context, "set"),

  changeRelation: (world, { a, b, by }, context) => {
    const x = knownCountry(world, a, context);
    const y = knownCountry(world, b, context);
    if (!x || !y) return refuse("no-country");
    if (fold(x) === fold(y)) return refuse("same-country");
    const delta = finite(by);
    if (!delta) return refuse("no-change");
    return { world: withRelationShift(world, x, y, delta, { date: context.date, round: context.round }) };
  },

  moveRegion: (world, { region, to }, context) => {
    const rows = regionsNamed(context.regionCatalog, region);
    if (!rows.length) return refuse("no-region");
    const owner = knownCountry(world, to, context) || clean(to);
    if (!owner) return refuse("no-country");
    const transfers = rows.filter((row) => fold(ownerOf(world, row)) !== fold(owner))
      .map((row) => ({ regionId: row.id, regionName: clean(row.name), fromCode: ownerOf(world, row), toCode: owner, note: clean(context.sourceName) }));
    if (!transfers.length) return { world };
    return { world: throughEventDoor(world, { regionTransfers: transfers }, context) };
  },

  addUnits: (world, { country, unitType, count, region }, context) => {
    const owner = knownCountry(world, country, context);
    if (!owner) return refuse("no-country");
    const many = Math.max(0, Math.min(MOST_UNITS_PER_ACTION, Math.round(finite(count) ?? 0)));
    if (!many) return refuse("no-change");
    const own = list(world.unitTypes).find((type) => fold(type?.id) === fold(unitType) || fold(type?.name) === fold(unitType));
    const kind = UNIT_KINDS.has(fold(unitType)) ? fold(unitType) : (own ? clean(own.base) || "infantry" : "infantry");
    const place = (region ? context.placeOf?.(region, owner) : null) ?? buildOwnerFootprint(world, owner)[0] ?? context.placeOf?.("", owner) ?? null;
    if (!place || !Number.isFinite(place.lng) || !Number.isFinite(place.lat)) return refuse("no-place");
    // Each unit under an id and a name of its own: the door raises no second
    // unit of an id, nor of a name its owner already has on the map ("Infantry
    // 1" raised again would be that unit, said again), so the numbers go on
    // from the owner's highest.
    // An army or a fleet is the forces engine's, an air wing a unit of the world's (gameState.js isWorldUnit).
    const ofForces = kind !== "air";
    const forces = ofForces ? normalizeForces(world.forces) : null;
    // A game still standing on an older save's battlefields: its armies are carried over once, when its player
    // moves them in the war room (forces/begin.js), from the old list (world.formerUnits) with the battlefields;
    // what is raised until then joins that list.
    const onOldList = ofForces && list(world.battlefields).length > 0 && forces.formations.length === 0;
    // (One of the scenario's own types only for a country that may field it, as every door holds it.)
    const ownType = own ? findUnitType(normalizeUnitTypes(world.unitTypes), own.id ?? own.name) : null;
    if (ofForces && ownType && !mayFieldUnitType(ownType, owner)) return refuse("not-raised");
    const before = !ofForces ? list(world.units)
      : onOldList ? list(world.formerUnits)
      : [...forces.formations, ...forces.fleets].map((row) => ({ id: row.id, name: row.name, ownerCode: row.owner }));
    const ids = new Set(before.map((unit) => String(unit?.id ?? "")));
    const label = clean(own?.name) || `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
    const prefix = `${fold(label)} `;
    let number = before.filter((unit) => fold(unit?.ownerCode) === fold(owner))
      .map((unit) => fold(unit?.name))
      .filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
      .reduce((most, name) => Math.max(most, Number(name.slice(prefix.length))), 0);
    const stem = `program-${fold(owner).replace(/[^a-z0-9]+/g, "-")}-${context.round}`;
    let serial = 0;
    const freshId = () => {
      do serial += 1;
      while (ids.has(`${stem}-${serial}`));
      ids.add(`${stem}-${serial}`);
      return `${stem}-${serial}`;
    };
    const raised = Array.from({ length: many }, (_, at) => ({
      id: freshId(),
      name: `${label} ${(number += 1)}`,
      type: kind,
      ...(own ? { unitType: own.id } : {}),
      ownerCode: owner,
      lng: place.lng + (at % 3) * 0.08,
      lat: place.lat + Math.floor(at / 3) * 0.08,
      strength: 100,
    }));
    if (onOldList) return { world: { ...world, formerUnits: [...before, ...raised] } };
    if (ofForces && LAND_KINDS.includes(kind)) {
      // Stationed at muster unless their receiving army has a standing order.
      const [withThem, added] = withFormations(forces, raised.map((unit) => ({
        owner, kind, ...(unit.unitType ? { unitType: unit.unitType } : {}), name: unit.name, lng: unit.lng, lat: unit.lat, strength: unit.strength, mode: "station",
      })), { date: context.date, atWar: atWarWith(world.wars, owner) });
      return added.length > 0 ? { world: { ...world, forces: normalizeForces(withThem) } } : refuse("not-raised");
    }
    if (ofForces) {
      // Ships are built: laid down in its yards nearest the place, launched when time next passes (forces/ops.js `build`).
      const yards = [...list(forces.yards), ...raised.map(() => ({ owner, kind: "battleline", since: clean(context.date, 40), days: 0, near: [place.lng, place.lat] }))];
      const withYards = normalizeForces({ ...forces, yards });
      return list(withYards.yards).length > list(forces.yards).length ? { world: { ...world, forces: withYards } } : refuse("not-raised");
    }
    const unitOps = raised.map((unit) => ({ op: "spawn", unit }));
    const next = throughEventDoor(world, { unitOps }, context);
    // A door that raised none of them (a type its owner may not field, a kind
    // the scenario fights without) did nothing: it is no "done". (By their ids: the
    // door reads the whole world again, and an older save's armies leave its list
    // of units as it does.)
    const made = new Set(raised.map((unit) => unit.id));
    return list(next.units).some((unit) => made.has(unit?.id)) ? { world: next } : refuse("not-raised");
  },

  // Every air wing within `km` of the place loses `by` points of strength; one left with none is
  // destroyed (the door's own rule). The armies and fleets there are struck as time next passes
  // (a strike order: queueForcesStrike). Whose they are is no matter: a blast asks nobody.
  damageUnitsNear: (world, { lat, lon, km, by }, context) => {
    const at = { lat: finite(lat), lng: finite(lon) };
    const loss = Math.max(0, Math.min(100, Math.round(finite(by) ?? 0)));
    const reach = Math.max(0, Math.min(MOST_DAMAGE_KM, finite(km) ?? 0));
    if (at.lat === null || at.lng === null || Math.abs(at.lat) > 90 || Math.abs(at.lng) > 180) return refuse("no-place");
    if (!loss || !reach) return refuse("no-change");
    const hit = list(world.units)
      .filter((unit) => unit?.id && Number.isFinite(Number(unit.lng)) && Number.isFinite(Number(unit.lat)) && Number(unit.strength) > 0)
      .map((unit) => ({ unit, km: kmBetween(at, { lat: Number(unit.lat), lng: Number(unit.lng) }) }))
      .filter((entry) => entry.km <= reach)
      .sort((a, b) => a.km - b.km || String(a.unit.id).localeCompare(String(b.unit.id)))
      .slice(0, MOST_UNITS_DAMAGED);
    const unitOps = hit.map(({ unit }) => ({ op: "strength", unitId: String(unit.id), strength: Math.max(0, Number(unit.strength) - loss), note: clean(context.sourceName) }));
    const winged = hit.length ? throughEventDoor(world, { unitOps }, context) : world;
    const struck = queueForcesStrike(winged, { ref: clean(context.sourceName), hits: "both", power: loss, at: [at.lng, at.lat], km: reach });
    if (struck.world) return struck;
    // (Wings hit and no army or fleet near: the wings' is done. A strike past the turn's cap is refused as such.)
    if (hit.length && struck.refused === "no-units") return { world: winged };
    return refuse(struck.refused);
  },

  // A strike on armies, fleets or both (`hits`), by a unit's name, a region's or a country's
  // (strikeTargetOf), of `by` strength (1 to 100), struck by a country (`striker`, whose own are
  // spared) or by nobody, `days` after time next begins to pass (0 to 30).
  strikeForces: (world, { target, hits, by, striker, days }, context) => {
    const kind = fold(hits);
    if (!STRIKE_HITS.includes(kind)) return refuse("no-such-kind");
    const power = Math.max(0, Math.min(STRIKE_POWER_MOST, Math.round(finite(by) ?? 0)));
    if (!power) return refuse("no-change");
    const who = striker ? knownCountry(world, striker, context) : "";
    if (striker && !who) return refuse("no-country");
    const targets = strikeTargetOf(world, target, context);
    if (!targets) return refuse("no-target");
    const day = Math.max(0, Math.min(STRIKE_DAYS_MOST, Math.round(finite(days) ?? 0)));
    let next = world;
    let refused = "";
    for (const aimed of targets) {
      const done = queueForcesStrike(next, { by: who, ref: clean(context.sourceName), hits: kind, power, day, ...aimed });
      if (done.world) next = done.world;
      else refused = refused || done.refused;
    }
    return next === world ? refuse(refused || "no-units") : { world: next };
  },

  dissolveCountry: (world, { country, heir }, context) => {
    const code = countryIn(world, country);
    if (!code) return refuse("no-country");
    const next = normalizeWorldState(world);
    const heirName = heir ? knownCountry(next, heir, context) : "";
    const done = dissolvePolity(next, code, { heir: heirName, date: context.date, eventId: context.carrierId() });
    return done ? { world: next } : refuse("still-holds-land");
  },

  startWar: (world, { attacker, defender, name }, context) => {
    const a = knownCountry(world, attacker, context);
    const b = knownCountry(world, defender, context);
    if (!a || !b) return refuse("no-country");
    if (fold(a) === fold(b)) return refuse("same-country");
    const live = list(world.wars).some((war) => war?.status !== "ended" && warSideOf(war, a) && warSideOf(war, b) && warSideOf(war, a) !== warSideOf(war, b));
    if (live) return { world };
    const id = contentWarId({ sideA: [a], sideB: [b], startedDate: context.date });
    const title = clean(name, 120);
    // i18n-ignore: the war ledger's own note (its name, then its cause).
    const note = title ? `Title: ${title}; ${clean(context.sourceName)}` : clean(context.sourceName);
    const applied = applyWarUpdates({
      world,
      updates: [{ id, op: "start", actors: [a], opponents: [b], eventIds: [], baselineDate: context.date, note }],
      events: [],
      stopDate: context.date,
      round: context.round,
      limit: Infinity,
    });
    return applied.appliedIds.length ? { world: applied.world } : refuse("refused-by-ledger");
  },

  endWar: (world, { a, b, loser }, context) => {
    const x = knownCountry(world, a, context);
    const y = knownCountry(world, b, context);
    if (!x || !y) return refuse("no-country");
    const wars = list(world.wars).filter((war) => war?.status !== "ended" && warSideOf(war, x) && warSideOf(war, y) && warSideOf(war, x) !== warSideOf(war, y));
    if (!wars.length) return refuse("no-war");
    const applied = applyWarUpdates({
      world,
      updates: wars.map((war) => ({ id: war.id, op: "end", actors: [], opponents: [], eventIds: [], baselineDate: context.date, note: clean(context.sourceName) })),
      events: [],
      stopDate: context.date,
      round: context.round,
      limit: Infinity,
    });
    let next = applied.world;
    const losing = loser ? knownCountry(next, loser, context) : "";
    if (losing) {
      const read = wars.map((war) => {
        const side = warSideOf(war, losing);
        if (!side) return null;
        return { warId: war.id, lost: side === "A" ? war.sideA : war.sideB, won: side === "A" ? war.sideB : war.sideA, dissolved: "", landTo: "" };
      }).filter(Boolean);
      next = { ...next, wars: recordWarEndings(next.wars, read, { date: context.date }) };
    }
    return { world: next };
  },

  signTreaty: (world, { type, a, b }, context) => {
    const kind = fold(type).replace(/[ -]+/g, "_");
    if (!SIGNABLE_TREATY_TYPES.includes(kind)) return refuse("no-treaty-type");
    const x = knownCountry(world, a, context);
    const y = knownCountry(world, b, context);
    if (!x || !y) return refuse("no-country");
    if (fold(x) === fold(y)) return refuse("same-country");
    const id = `program-treaty-${kind}-${fold(x)}-${fold(y)}-${context.round}-${context.seq()}`.replace(/[^a-z0-9_-]+/g, "-").slice(0, 160);
    const agreement = {
      id,
      title: clean(context.sourceName, 120) || kind,
      type: kind,
      status: "active",
      parties: [x, y],
      startedDate: context.date,
      lastUpdatedDate: context.date,
      terms: "",
      createdRound: context.round,
      updatedRound: context.round,
      ...(kind === "guarantee" ? { guarantor: x, beneficiary: y } : {}),
    };
    // Through the door every signed agreement goes through: it supersedes one of its kind between the two.
    const signed = settleAgreementStarts({ ...world, agreements: [agreement, ...list(world.agreements)] }, { date: context.date, round: context.round, regions: context.regionCatalog });
    return { world: signed.world };
  },

  endTreaty: (world, { type, a, b }, context) => {
    const kind = fold(type).replace(/[ -]+/g, "_");
    const x = knownCountry(world, a, context);
    const y = knownCountry(world, b, context);
    if (!x || !y) return refuse("no-country");
    const matches = (agreement) => ["active", "suspended"].includes(fold(agreement?.status || "active"))
      && (kind === "any" || fold(agreement?.type) === kind)
      && list(agreement?.parties).some((party) => fold(party) === fold(x))
      && list(agreement?.parties).some((party) => fold(party) === fold(y));
    if (!list(world.agreements).some(matches)) return refuse("no-treaty");
    const ended = {
      ...world,
      agreements: list(world.agreements).map((agreement) => (matches(agreement)
        ? { ...agreement, status: "ended", endedDate: context.date, lastUpdatedDate: context.date, updatedRound: context.round }
        : agreement)),
    };
    return { world: settleAgreementEnds(ended, { date: context.date, round: context.round, regions: context.regionCatalog }).world };
  },

  setModStat: (world, { country, stat, to }, context) => {
    const owner = knownCountry(world, country, context) || clean(country);
    const result = writeModStat(world, context.modId, owner, stat, to, context.modStats);
    return result.refused ? refuse(result.refused) : { world: result.world };
  },
  changeModStat: (world, { country, stat, by }, context) => {
    const owner = knownCountry(world, country, context) || clean(country);
    const before = readModStat(world, context.modId, owner, stat, context.modStats);
    if (before === null) return refuse("unknown-figure");
    const result = writeModStat(world, context.modId, owner, stat, before + (finite(by) ?? 0), context.modStats);
    return result.refused ? refuse(result.refused) : { world: result.world };
  },

  happen: (world, { outcome }, context) => {
    if (context.sourceKind !== "event") return refuse("not-an-event");
    const outcomeName = clean(outcome, 140);
    const found = list(context.outcomes).find((entry) => fold(entry?.title) === fold(outcomeName));
    const title = outcomeName ? `${clean(context.sourceName, 140)}: ${outcomeName}` : clean(context.sourceName, 140);
    const text = clean(found?.text || context.sourceText || "", 4000);
    // The impacts its author attached in the simple form (the event's, or the
    // outcome's), carried out on the history event itself, through the event door.
    const impacts = isRecord(found?.impacts) ? found.impacts : isRecord(context.sourceImpacts) ? context.sourceImpacts : null;
    const event = { ...historyEvent(context, title, text), ...(impacts ? { impacts } : {}) };
    context.history.push(event);
    context.triggers.push({ type: "scripted_event", payload: { event: clean(context.sourceName), outcome: outcomeName, byProgram: true } });
    const logged = appendProgramLog(world, [{ round: context.round, date: context.date, kind: "event", title, text, source: { kind: "event", name: context.sourceName } }]);
    if (!impacts) return { world: logged };
    return { world: applyEventImpactsToWorld({ world: logged, events: [event], round: context.round, regionCatalog: context.regionCatalog }).world };
  },
  addEvent: (world, { title, text }, context) => {
    const heading = clean(title, 160);
    if (!heading) return refuse("no-title");
    const body = clean(text, 4000);
    context.history.push(historyEvent(context, heading, body));
    return { world: appendProgramLog(world, [{ round: context.round, date: context.date, kind: "event", title: heading, text: body, source: { kind: context.sourceKind, name: context.sourceName } }]) };
  },
  tellAi: (world, { text }, context) => {
    const body = clean(text, 600);
    if (!body) return refuse("no-text");
    return { world: appendProgramLog(world, [{ round: context.round, date: context.date, kind: "note", title: "", text: body, source: { kind: context.sourceKind, name: context.sourceName } }]) };
  },
  callEvent: (world, { event }, context) => {
    const name = clean(event, 160);
    if (!name) return refuse("no-event");
    context.triggers.push({ type: "called", targetEvent: name, payload: { caller: clean(context.sourceName) } });
    return { world };
  },

  message: (world, { text }, context) => say(world, context, { kind: "toast", text }),
  notice: (world, { title, text }, context) => say(world, context, { kind: "notice", title, text }),
  // A message to the mod's sprites (the page hands it on: programRuntime.js PROGRAM_UI_EVENT).
  sendToStage: (world, { text }, context) => face(world, context, { action: "sendToStage", text: clean(text, 600) }),
  // A text for every other mod of the game: their game sides hear it in the batch's next round
  // (the trigger below), their sprites through the page. It changes nothing of the world.
  sendToMods: (world, { text }, context) => {
    if (context.sourceKind !== "mod" || !context.modId) return refuse("not-a-mod");
    const sent = context.modMessages.get(context.modId) ?? 0;
    if (sent >= MOST_MOD_MESSAGES_PER_BATCH) return refuse("too-many-messages");
    context.modMessages.set(context.modId, sent + 1);
    const body = clean(text, 600);
    context.triggers.push({ type: "mod_message", fromMod: context.modId, payload: { from: clean(context.sourceName, 80), text: body } });
    return face(world, context, { action: "modMessage", from: clean(context.sourceName, 80), text: body });
  },
};

// Words and the interface's requests are held to the batch's bound as they
// are made (the rest are dropped, as a thousand toasts would be).
const face = (world, context, detail) => {
  if (context.sourceKind !== "mod" || !context.modId) return refuse("not-a-mod");
  if (context.said.ui >= MOST_UI_PER_BATCH) return { world };
  context.said.ui += 1;
  context.messages.push({ kind: "ui", ...detail, modId: context.modId, source: { kind: "mod", name: context.sourceName } });
  return { world };
};

const say = (world, context, { kind, title = "", text = "" }) => {
  const body = clean(text, 600);
  if (!body) return refuse("no-text");
  if (context.said.words >= MOST_MESSAGES_PER_BATCH) return { world };
  context.said.words += 1;
  context.messages.push({ kind, title: clean(title, 120), text: body, source: { kind: context.sourceKind, name: context.sourceName } });
  return { world };
};

const historyEvent = (context, title, text) => ({
  id: `program-${fold(context.sourceKind)}-${context.round}-${context.seq()}`,
  date: context.date,
  title,
  description: text,
  kind: "world",
  importance: "major",
  source: context.sourceKind === "mod" ? "mod" : "scripted",
  // Which program wrote it: the timeline says so, and the next skip's prompt reads it (ledgers.js).
  programSource: { kind: context.sourceKind, name: clean(context.sourceName, 120) },
});

// A sheet's figure changed or set; a country's standing through its own door.
const figureAction = (world, { country, stat, by, to }, context, mode) => {
  const path = clean(stat, 80);
  const amount = finite(mode === "change" ? by : to);
  if (amount === null) return refuse("not-a-number");
  const owner = knownCountry(world, country, context);
  if (!owner) return refuse("no-country");
  if (path === "reputation") {
    const current = finite(world?.internationalReputation?.[countryIn(world, owner)]) ?? 50;
    const delta = mode === "change" ? amount : amount - current;
    return delta ? { world: withReputation(world, owner, delta) } : { world };
  }
  if (["intelligence", "warWeariness", "warResources"].includes(path)) return refuse("figure-not-changeable");
  const measure = statMeasure(path);
  if (!measure) return refuse("unknown-figure");
  const sheetKey = Object.keys(world?.countryStats ?? {}).find((key) => fold(key) === fold(owner));
  if (!sheetKey) return refuse("no-sheet");
  const sheet = world.countryStats[sheetKey];
  const current = statValueOf(sheet, path);
  if (!Number.isFinite(current)) return refuse("no-figure");
  const percent = measure === "percentGdp" || measure === "percentPopulation";
  const raw = mode === "set" ? amount : percent ? current * (1 + amount / 100) : current + amount;
  const value = settleFigure(path, measure, current, raw);
  if (value === current) return { world };
  const next = { ...world, countryStats: { ...world.countryStats } };
  applyCountryStatPatchToWorld(next, sheetKey, statPatch(path, value));
  return { world: next };
};

// The event door: impacts carried by an event that is not on the timeline.
const throughEventDoor = (world, impacts, context) => {
  const carrier = { id: context.carrierId(), date: context.date, title: clean(context.sourceName, 140) || "Program", impacts };
  const applied = applyEventImpactsToWorld({ world, events: [carrier], round: context.round, boardOnlyEventIds: [carrier.id], regionCatalog: context.regionCatalog });
  return applied.world;
};

// Every action of a batch, in order.
//   world     the world as it stands now
//   actions   [{ key, op, args, source: { kind: "event" | "mod", name, text?, outcomes?, modId?, modStats? } }]
//   context   { date, round, player, regionCatalog: [{ id, name, country }], placeOf?(region, owner) => { lng, lat },
//               and what a batch of several calls carries through them:
//               writes? { left }      its share of world-changing actions,
//               said? { words, ui }   what it has said so far,
//               seq?() => number      a serial that never repeats (the engine's own, kept in the world:
//                                     programEngine.js nextSeq), for the ids of what is written }
// → { world, history: [event], triggers: [trigger], messages: [{ kind, title, text, source }],
//     applied: [{ key, op }], refused: [{ key, op, reason }], refusedMore: number }
export const applyProgramActions = ({ world, actions = [], context = {} }) => {
  let current = isRecord(world) ? world : {};
  const out = { history: [], triggers: [], messages: [], applied: [], refused: [], refusedMore: 0 };
  // The batch's share of world-changing actions: the caller's, shared by its rounds, or this call's own.
  const writes = isRecord(context.writes) && Number.isFinite(context.writes.left) ? context.writes : { left: MOST_WRITES_PER_BATCH };
  const said = isRecord(context.said) && Number.isFinite(context.said.words) && Number.isFinite(context.said.ui) ? context.said : { words: 0, ui: 0 };
  const modMessages = context.modMessages instanceof Map ? context.modMessages : new Map();
  // With no serial of the caller's (a test of one call), this call's own.
  let sequence = 0;
  const seq = typeof context.seq === "function" ? context.seq : () => (sequence += 1);
  const refused = (action, reason) => {
    if (out.refused.length < MOST_REFUSED_PER_BATCH) out.refused.push({ key: action?.key, op: action?.op, reason });
    else out.refusedMore += 1;
  };
  for (const action of list(actions)) {
    const handler = typeof action?.op === "string" ? ACTIONS[action.op] : null;
    if (!handler) {
      refused(action, "unknown-action");
      continue;
    }
    if (WRITE_OPS.has(action.op)) {
      if (writes.left <= 0) {
        refused(action, "too-many-actions");
        continue;
      }
      writes.left -= 1;
    }
    const source = isRecord(action.source) ? action.source : {};
    const own = {
      date: clean(context.date, 40),
      round: Math.max(0, Math.trunc(Number(context.round) || 0)),
      player: clean(context.player),
      regionCatalog: list(context.regionCatalog),
      placeOf: typeof context.placeOf === "function" ? context.placeOf : null,
      sourceKind: source.kind === "mod" ? "mod" : "event",
      sourceName: clean(source.name, 160),
      sourceText: String(source.text ?? ""),
      outcomes: list(source.outcomes),
      sourceImpacts: isRecord(source.impacts) ? source.impacts : null,
      modId: clean(source.modId, 80),
      modStats: list(source.modStats),
      history: out.history,
      triggers: out.triggers,
      messages: out.messages,
      said,
      modMessages,
      seq,
      carrierId: () => `program-carrier-${clean(context.round)}-${seq()}`,
    };
    let result;
    try {
      result = handler(current, isRecord(action.args) ? action.args : {}, own);
    } catch (error) {
      // A door that throws refuses this action only: the turn goes on.
      result = refuse(`error: ${String(error?.message || error).slice(0, 120)}`);
    }
    if (result.refused) {
      refused(action, result.refused);
      continue;
    }
    current = result.world ?? current;
    out.applied.push({ key: action.key, op: action.op });
  }
  return { world: current, ...out };
};

export const ACTION_OPS = Object.freeze(Object.keys(ACTIONS));
