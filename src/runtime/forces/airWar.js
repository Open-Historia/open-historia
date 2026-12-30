/*! Open Historia — forces: the war in the air, day by day © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The wings of every country (wings.js) fly from their airfields and their carriers' decks, each day, the missions
// they were given, within their type's range of their base: no circle of a range is drawn anywhere, and nothing is
// read off a date. What a wing can do is its scenario's air type's (arms.js), and the ONE RULE holds: a wing hurts
// only what one of its weapons hits, and only what its side has found (sight.js); and the aircraft that fly in must
// get past the defender's fighters and his anti-aircraft first.
//
// THE MORNING (airMorning: the day's step 6, air tasking). Each wing fit to fly (`ready`) and let fly by the weather
// (air.js fliesAt) goes up over its mission's place, if that is within its range of its base: it is ALOFT there for the
// day (a scout aloft finds what is about it: sight.js). The sky over each region with wings over it, and those next to it (a fight is on both sides of a border), is
// weighed: each side's fighting weight is its wings' strength times their weapon for aircraft. The side with the more
// holds it by s = (A - B) / (A + B), the more for there being few troops below (AIR_PER_TROOP), e = s d:
//
//   support     its formations there strike and stand 1 + AIR_SUPPORT e as hard (combat.js reads troop.airPunch,
//               troop.airGuard)
//   interdict   the enemy's formations there march 1 - AIR_INTERDICT e as fast (march.js reads troop.airLegs)
//
// THE MISSIONS (airMissions: step 9, after the day's movement). Over each place, in order:
//   1 fighters against fighters: every wing aloft is set on by the enemy's wings with a weapon for aircraft that are
//     aloft within what they find aircraft from of it; the side outweighed there loses the more (AIR_LOSS)
//   2 anti-aircraft: the enemy's ships and shore batteries whose weapon for aircraft reaches it fire on it (FLAK_LOSS)
//   3 bombs: what is left of it, and of the sky it holds, falls on its target: troops (on a strike, support or
//     interdiction), a base (an airfield sets back the wings on it; a harbour hurts the ships in it), a supply line (on
//     a mission to cut supply: CUTTING SUPPLY, below), or a fleet its side has found (striking shipping, hunting
//     submarines). A formation dug in or behind a line takes half (SHELTERED)
//
// CUTTING SUPPLY (the owner, 2026-12-09: "a new air mission that cuts supply lines directly"). A wing sent to cut supply
// bombs the line the enemy feeds his troops along through the region of its mission's place: the region's laying
// (supply.js: run.level, 0 to 1, a line laid in full at 1) is set back by BOMB_LINE times its weapon for bases or troops
// (the stronger), times what got through. It flies, and pays, as any strike: within its range of its base, in weather it
// flies in, set on by his fighters and fired on by his anti-aircraft first, and worn as any wing that flew. What it does
// is the line's own rules: a region whose line is not laid in full passes no supply on (the ground beyond it is fed
// only by another way, or not at all, until it is laid again), and one laid less than LINE_WORKS_AT feeds nobody there.
// The enemy lays it again as he lays any line through his own ground (supply.js layLines: RAILHEAD_KM a day, HOME_RELINK
// times that on his own land), so a cut line is repaired in days unless it is struck again. Only an enemy's line is
// struck, and only one there is: a strike on ground that is not an enemy's, or whose line is already gone, falls on
// nothing and is not drawn.
// Every mission flown is kept as a PATH, from its base to its target, with what came of it (`run.airPaths`), for the
// map to draw on its day.
//
// THE EVENING (wingsEvening: step 14). A wing that flew is the less ready (SORTIE_READY), one on the ground the more
// (REST_READY, twice that stood down). A wing whose airfield its side no longer holds, or whose carrier went down, moves
// to its side's nearest airfield; with none, it is lost. A wing worn to nothing is gone.
//
// Pure, the same on every machine, and runs in bare node.

import { rosterRoom } from "./production.js";
import { deliveredUnit } from "../industry.js";
import { workDone } from "../factoryLine.js";
import { weaponOn } from "./arms.js";
import { FULL_STRENGTH, HANGARS_MOST, LINE_WORKS_AT } from "./constants.js";
import { AIRFIELD_OFF_KM } from "../warSettings.js";
import { drawFrom, kmBetween } from "./globe.js";
import { sheetOf } from "./nearby.js";
import { nameKey } from "./parties.js";
import { landingDue } from "./naval.js";
import { findsFrom, foundBy } from "./sight.js";
import { FULL_READY, WINGS_MOST, wingMissionOf, wingRecord } from "./wings.js";

export const AIR_SUPPORT = 0.25;
export const AIR_INTERDICT = 0.2;
export const AIR_PER_TROOP = 8;
// What a wing loses in a day aloft, a full wing's strength, at no odds and all against it.
export const AIR_LOSS = 2;
// What a wing loses to anti-aircraft fire of power 1 at full strength.
export const FLAK_LOSS = 5;
// What a full wing's bombs of power 1 take of the troops below, shared among them, and of a fleet.
export const BOMB_TROOPS = 6;
export const BOMB_SHIP = 4;
// What a strike of power 1 on an airfield sets back the wings on it (readiness), and takes of ships in a harbour.
export const BOMB_FIELD = 35;
export const BOMB_HARBOUR = 4;
// What a full wing's bombs of power 1 set a supply line back by in a region: a share of its laying (CUTTING SUPPLY).
export const BOMB_LINE = 0.6;
export const SHELTERED = 0.5;
// The least readiness a wing flies at; what a day aloft costs; what a day on the ground gives back.
export const READY_LEAST = 30;
export const SORTIE_READY = 12;
export const REST_READY = 10;
// A wing with no range in its type acts within this of its base.
export const PLAIN_RANGE_KM = 500;
// Aircraft this near each other's place meet, whatever they find from (a wing over its target and one over its own).
export const AIR_MEET_KM = 40;
// A base this near a strike's place is the one struck.
export const BASE_STRUCK_KM = 30;
// The most paths a run keeps, and of one base to one target in a day (a big war's are capped and merged).
export const AIR_PATHS_MOST = 1200;

const list = (value) => (Array.isArray(value) ? value : []);
const clamp01 = (value) => Math.min(1, Math.max(0, value));
const round4 = (value) => Math.round(value * 1e4) / 1e4;

// What the weather lets fly over a place today, 0 to 1 (run.weatherAt, conditions.js skyOn). Everything flies where
// the scenario has no weather.
export const fliesOver = (run, region) => {
  if (typeof run.weatherAt !== "function") return 1;
  const air = Number(run.weatherAt(region, run.day)?.air);
  return Number.isFinite(air) ? clamp01(air) : 1;
};

// ---- the wings of the run ------------------------------------------------------------------

// The run's wings from the forces kept (wings.js records), with what each can do (its type's figures, arms.js).
//   qualityOf   (owner) => what its aircraft are worth against an ordinary country's (1)
//   airfields   the designer's word on airfields (runtime/warSettings.js airfieldsOf)
export const enlistAir = (run, stored, { qualityOf = null, daysSince = null, airfields = [] } = {}) => {
  run.airfieldMarks = list(airfields);
  run.airQualityOf = owner => {
    const quality = typeof qualityOf === "function" ? Number(qualityOf(owner)) : 1;
    return quality > 0 ? quality : 1;
  };
  run.wings = [];
  run.wingById = new Map();
  run.airPaths = [];
  run.airLog = [];
  for (const record of list(stored?.wings)) {
    const wing = wingRecord(record);
    if (!wing) continue;
    const fig = run.arms.of(wing.unitType) ?? run.arms.airRole(wing.kind, wing.owner);
    if (!fig || fig.base !== "air") continue;
    const flying = {
      ...wing,
      key: nameKey(wing.owner),
      fig,
      unitType: wing.unitType || fig.id,
      quality: run.airQualityOf(wing.owner),
      baseLng: wing.base[0],
      baseLat: wing.base[1],
      lng: wing.base[0],
      lat: wing.base[1],
      aloft: false,
      flew: false,
      gone: false,
    };
    run.wings.push(flying);
    run.wingById.set(flying.id, flying);
  }
  // (Aircraft being built, each with the day of this run it was laid down on.)
  run.hangars = list(stored?.hangars).map((entry) => ({ ...entry, began: entry.since && typeof daysSince === "function" ? -(Number(daysSince(entry.since)) || 0) : 0 }));
  // (What the war room asked of a wing's base: done now, as the run begins.)
  for (const wing of run.wings) {
    if (wing.board) rebaseWing(run, wing, { deck: wing.board });
    else if (wing.rebase) rebaseWing(run, wing, { to: wing.rebase });
    delete wing.board;
    delete wing.rebase;
  }
};

// Aircraft a country is to build, from today: ready `days` (its type's, where none is said) later at its airfield
// nearest `near`. Returns how many were laid down.
export const layDownWings = (run, owner, count, { type = "", near = null, days = null } = {}) => {
  const figures = run.arms.of(type);
  const asked = Math.max(0, Math.round(Number(count) || 0));
  if (!figures || figures.base !== "air" || !(asked > 0) || run.hangars.length + asked > HANGARS_MOST) return 0;
  if (run.factories?.has(nameKey(owner))) {
    if (run.hangars.length + asked > rosterRoom(run.wings, WINGS_MOST)) return 0;
    days = figures.days;
  }
  for (let at = 0; at < asked; at += 1) run.hangars.push({ owner, unitType: figures.id, since: run.dateOf(run.day), days: Math.max(0, Math.round(days ?? figures.days ?? 0)), began: run.day, ...(Array.isArray(near) ? { near } : {}) });
  return asked;
};

// The day's new wings: those whose days are done, at their country's airfield nearest where they were asked for (its
// capital's, where none was said); none where it holds no airfield.
export const launchWings = (run) => {
  if (!(run.hangars?.length > 0)) return;
  const kept = [];
  let room = rosterRoom(run.wings, WINGS_MOST);
  for (const entry of run.hangars) {
    const factory = run.factories?.get(nameKey(entry.owner));
    if (room <= 0 || (factory ? entry.paused || !factory.air || !workDone(entry) : run.day - entry.began < entry.days)) {
      kept.push(entry);
      continue;
    }
    const seat = run.capitalRegionOf?.(entry.owner) ?? -1;
    const near = entry.near ?? (seat >= 0 ? run.atlas.regions[seat].at : null);
    const figures = run.arms.of(entry.unitType);
    const field = near ? nearestAirfield(run, entry.owner, near, { anywhere: figures?.basing === "anywhere" }) : null;
    if (!field || !figures) {
      if (factory) kept.push(entry);
      continue;
    }
    const wing = wingRecord({ id: `w${run.next}`, owner: entry.owner, kind: figures.role || "fighter", unitType: figures.id, base: field, strength: FULL_STRENGTH });
    if (!wing) {
      if (factory) kept.push(entry);
      continue;
    }
    run.next += 1;
    const flying = { ...wing, key: nameKey(wing.owner), fig: figures, quality: run.airQualityOf(wing.owner), baseLng: field[0], baseLat: field[1], lng: field[0], lat: field[1], aloft: false, flew: false, gone: false };
    run.wings.push(flying);
    room--;
    run.wingById.set(flying.id, flying);
    if (factory) deliveredUnit(factory, run.dateOf(run.day + 1), "air", entry.unitType);
    run.say({ k: "wing raised", id: flying.id, owner: flying.owner });
  }
  run.hangars = kept;
};

const rangeOf = (wing) => wing.fig.range > 0 ? wing.fig.range : PLAIN_RANGE_KM;
const km = (run, a, b) => kmBetween(a[0], a[1], b[0], b[1], run.atlas.measure);
const airPower = (wing) => (weaponOn(wing.fig, "aircraft")?.power ?? 0) * (wing.strength / FULL_STRENGTH) * wing.quality;

// Whether a place is within a wing's range of its base.
export const inRange = (run, wing, at) => km(run, [wing.baseLng, wing.baseLat], at) <= rangeOf(wing);

// ---- the morning: tasking ------------------------------------------------------------------

// Where each wing flies today, and what the sky over each place does to the troops below.
export const airMorning = (run) => {
  launchWings(run);
  for (const troop of run.troops) {
    troop.airPunch = 1;
    troop.airGuard = 1;
    troop.airLegs = 1;
  }
  run.skyOver = new Map();
  if (run.wings.length === 0) return;
  // (A wing on a deck flies from where its carrier lies this morning.)
  for (const wing of run.wings) {
    wing.aloft = false;
    wing.flew = false;
    wing.target = null;
    if (wing.gone || !wing.deck) continue;
    const carrier = run.fleetById?.get(wing.deck);
    if (carrier && !carrier.gone) [wing.baseLng, wing.baseLat] = [carrier.lng, carrier.lat];
  }
  for (const wing of run.wings) {
    const mission = wing.mission;
    [wing.lng, wing.lat] = [wing.baseLng, wing.baseLat];
    if (wing.gone || !mission || mission.state !== "standing" || mission.kind === "grounded" || !mission.to) continue;
    if (wing.ready < READY_LEAST || wing.fig.lift > 0 && !(wing.fig.weapons && Object.keys(wing.fig.weapons).length > 0) && mission.kind !== "scout") continue;
    if (!inRange(run, wing, mission.to)) continue;
    // (One covering a landing flies from the day before it: naval.js landingDue.)
    if (mission.landing && !landingDue(run, wing.owner, mission.landing)) continue;
    const region = run.atlas.regionAt(mission.to[0], mission.to[1]);
    if (fliesOver(run, region) <= 0) continue;
    wing.aloft = true;
    wing.region = region;
    [wing.lng, wing.lat] = mission.to;
  }
  // The sky over each region with wings over it: each side's weight, and over the regions next to it too.
  const over = new Map();
  for (const wing of run.wings) {
    if (!wing.aloft || wing.region < 0) continue;
    const weight = airPower(wing) * fliesOver(run, wing.region);
    const near = [wing.region, ...neighbours(run, wing.region)];
    for (const region of near) (over.get(region) ?? over.set(region, []).get(region)).push({ wing, weight });
  }
  run.skyOver = over;
  if (over.size === 0) return;
  // What it does to the troops below.
  const counts = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0 || !over.has(troop.region)) continue;
    const entry = counts.get(troop.region) ?? counts.set(troop.region, []).get(troop.region);
    entry.push(troop);
  }
  for (const [region, troops] of counts) {
    const weights = over.get(region);
    for (const troop of troops) {
      let friends = 0;
      let foes = 0;
      let supporting = false;
      let interdicting = false;
      for (const { wing, weight } of weights) {
        const mine = wing.key === troop.key || run.relations.together(troop.owner, wing.owner);
        // (Bombers with no guns for aircraft still count over their target, for what they do there.)
        const counted = weight > 0 ? weight : (wing.strength / FULL_STRENGTH) * 0.25;
        if (mine) {
          friends += counted;
          if (wing.mission.kind === "support") supporting = true;
        } else if (run.relations.hostile(troop.owner, wing.owner)) {
          foes += counted;
          if (wing.mission.kind === "interdict") interdicting = true;
        }
      }
      const total = friends + foes;
      if (!(total > 0)) continue;
      const holds = friends >= foes;
      const superiority = Math.abs(friends - foes) / total;
      let covered = 0;
      for (const other of troops) if (holds ? run.relations.together(troop.owner, other.owner) : run.relations.hostile(troop.owner, other.owner)) covered += 1;
      const edge = superiority * (covered > 0 ? Math.min(1, (Math.max(friends, foes) * FULL_STRENGTH) / (AIR_PER_TROOP * covered * 10)) : 1);
      if (!(edge > 0)) continue;
      if (holds && supporting) {
        troop.airPunch = 1 + AIR_SUPPORT * edge;
        troop.airGuard = 1 + AIR_SUPPORT * edge;
      } else if (!holds && interdicting) {
        troop.airLegs = 1 - AIR_INTERDICT * edge;
      }
    }
  }
};

const neighbours = (run, region) => {
  const out = [];
  for (const at of run.atlas.regions[region]?.links ?? []) {
    const link = run.atlas.links[at];
    out.push(link.a === region ? link.b : link.a);
  }
  return out;
};

// ---- the missions --------------------------------------------------------------------------

// The target of a wing sent against shipping or submarines: the nearest of the enemy's fleets its side has found of
// the kind it hunts, within what it finds them from of where it flies, else within its range of its base. null for none.
const shipTarget = (run, wing) => {
  const hunting = wing.mission.kind === "hunt";
  const kind = hunting ? "submarines" : "ships";
  if (!weaponOn(wing.fig, kind)) return null;
  let best = null;
  let least = Infinity;
  // (Of the fleets filed by place this afternoon, those within its range of its base.)
  for (const ship of run.fleetSheet?.near(wing.baseLng, wing.baseLat, rangeOf(wing)) ?? []) {
    if (ship.gone || ship.fig.target !== kind || !run.relations.hostile(wing.owner, ship.owner) || !run.found?.(wing.owner, ship)) continue;
    if (!inRange(run, wing, [ship.lng, ship.lat])) continue;
    const far = km(run, [wing.lng, wing.lat], [ship.lng, ship.lat]);
    if (far < least || (far === least && best && ship.id < best.id)) {
      least = far;
      best = ship;
    }
  }
  return best;
};

// Every mission flown today, resolved.
export const airMissions = (run) => {
  const aloft = run.wings.filter((wing) => !wing.gone && wing.aloft && wing.strength > 0);
  if (aloft.length === 0) return;
  const { measure } = run.atlas;
  // (The fleets where they are now, filed by place once for every wing that goes after one.)
  // (Kept by the run until it is filed again, and then let go: nearby.js.)
  run.fleetSheet?.release?.();
  run.fleetSheet = null;
  if (aloft.some((wing) => wing.mission.kind === "ships" || wing.mission.kind === "hunt")) {
    run.fleetSheet = sheetOf(measure, null, undefined, { lasting: true });
    for (const ship of run.fleets ?? []) if (!ship.gone) run.fleetSheet.add(ship);
  }
  const sheet = sheetOf(measure);
  let seesMost = AIR_MEET_KM;
  for (const wing of aloft) {
    sheet.add(wing);
    if (wing.fig.seesAircraft > seesMost) seesMost = wing.fig.seesAircraft;
    if (wing.fig.seesSubmarines > seesMost) seesMost = wing.fig.seesSubmarines;
  }
  // 1 fighters against fighters: what each wing aloft has against it, and with it, in the sky about it.
  const sky = new Map();
  for (const wing of aloft) {
    let mine = 0;
    let theirs = 0;
    for (const other of sheet.near(wing.lng, wing.lat, seesMost)) {
      const far = kmBetween(wing.lng, wing.lat, other.lng, other.lat, measure);
      const weight = airPower(other) * fliesOver(run, other.region);
      if (other.key === wing.key || run.relations.together(wing.owner, other.owner)) {
        if (far <= Math.max(AIR_MEET_KM, other.fig.seesAircraft * (wing.fig.low ? 0.5 : 1))) mine += weight;
        continue;
      }
      // (The enemy sets on it only where he finds it, as the sight table does (sight.js findsFrom): a low wing from half
      // as far, though always over one place; a hidden one only by what finds the hidden, from no nearer than that.)
      const finds = findsFrom(other.fig, wing.fig);
      const meets = wing.fig.hidden ? finds : Math.max(AIR_MEET_KM, finds);
      if (meets > 0 && far <= meets && run.relations.hostile(wing.owner, other.owner)) theirs += weight;
    }
    sky.set(wing.id, { mine, theirs });
  }
  for (const wing of aloft) {
    const { mine, theirs } = sky.get(wing.id);
    const lost = mine + theirs > 0 ? theirs / (mine + theirs) : 0;
    wing.skyLost = lost;
    if (theirs > 0) wing.strength = Math.max(0, wing.strength - (AIR_LOSS * 2 * lost * Math.min(2, theirs + 0.25)) / wing.fig.toughness);
  }
  // 2 and 3: anti-aircraft, then bombs, wing by wing in a fixed order.
  for (const wing of [...aloft].sort((one, other) => (one.id < other.id ? -1 : 1))) {
    if (!(wing.strength > 0)) continue;
    const mission = wing.mission.kind;
    // (A path is drawn for an attack or a fight that happened, never for a routine flight: a patrol or a scout's has
    // one only where it met the enemy in the sky; a wing of a country at war with nobody draws none, nor a strike that
    // fell on nothing of an enemy's.)
    if (mission === "patrol" || mission === "scout") {
      wing.flew = true;
      if (sky.get(wing.id).theirs > 0) addPath(run, { kind: mission, owner: wing.owner, from: [wing.baseLng, wing.baseLat], to: [wing.lng, wing.lat], result: "", by: wing.id, thing: wing });
      continue;
    }
    // Its target: troops, a base or a fleet.
    let fleet = null;
    let at = mission === "ships" || mission === "hunt" ? null : [wing.lng, wing.lat];
    if (!at) {
      fleet = shipTarget(run, wing);
      if (!fleet) {
        wing.flew = true;
        continue;
      }
      at = [fleet.lng, fleet.lat];
    }
    const flak = flakAt(run, wing, at);
    if (flak > 0) wing.strength = Math.max(0, wing.strength - (FLAK_LOSS * flak) / wing.fig.toughness);
    wing.flew = true;
    // (What gets through: its strength left, the less for a sky the enemy holds.)
    const through = (wing.strength / FULL_STRENGTH) * wing.quality * (1 - 0.6 * (wing.skyLost ?? 0)) * fliesOver(run, wing.region);
    let result = "missed";
    if (!(wing.strength > 0)) result = "lost";
    else if (through <= 0.05) result = "turned back";
    else if (fleet) result = hitFleet(run, wing, fleet, through);
    else if (mission === "supply") result = cutLine(run, wing, wing.region, through);
    else result = mission === "strike" ? bombPlace(run, wing, at, through) : hitTroops(run, wing, wing.region, through * (mission === "interdict" ? 0.5 : mission === "support" ? 0.6 : 1));
    const region = run.atlas.regionAt(at[0], at[1]);
    const victim = fleet ? fleet.owner : region >= 0 ? run.holders.holder(region) : "";
    const fellOnNothing = (mission === "strike" || mission === "supply") && result === "missed" && !fleet && !(victim && run.relations.hostile(wing.owner, victim));
    if (!run.relations.fights(wing.owner) || fellOnNothing) continue;
    addPath(run, { kind: mission, owner: wing.owner, victim, from: [wing.baseLng, wing.baseLat], to: at, result, by: wing.id, place: fleet ? "" : run.regionName(region), thing: wing });
  }
};

// The anti-aircraft fire a wing flies into at a place: the enemy's ships and shore batteries whose weapon for aircraft
// reaches it there, and which have found it (a ship by what it finds aircraft from; a battery fires on what is over it).
const flakAt = (run, wing, at) => {
  let fire = 0;
  for (const ship of run.fleets ?? []) {
    if (ship.gone || !run.relations.hostile(ship.owner, wing.owner)) continue;
    const gun = weaponOn(ship.fig, "aircraft");
    if (!gun) continue;
    const far = km(run, [ship.lng, ship.lat], at);
    // (A hidden wing is fired on only by a ship that finds it.)
    if (far <= Math.max(gun.reach, 5) && (!wing.fig.hidden || (findsFrom(ship.fig, wing.fig) > 0 && far <= findsFrom(ship.fig, wing.fig)))) fire += gun.power * (ship.strength / FULL_STRENGTH) * ship.quality;
  }
  if (run.arms.shore.size > 0 && !wing.fig.hidden) {
    for (const troop of run.troops) {
      if (troop.gone || troop.region < 0 || !run.arms.shore.has(troop.unitType) || !run.relations.hostile(troop.owner, wing.owner)) continue;
      const gun = weaponOn(run.arms.shore.get(troop.unitType), "aircraft");
      if (!gun) continue;
      if (km(run, [troop.lng, troop.lat], at) <= Math.max(gun.reach, 5)) fire += gun.power * (troop.strength / FULL_STRENGTH);
    }
  }
  return fire * (wing.fig.low ? 0.5 : 1);
};

// Bombs on the enemy's troops in a region: shared among them. Returns what came of it.
const hitTroops = (run, wing, region, through) => {
  const gun = weaponOn(wing.fig, "troops");
  if (!gun || region < 0) return "missed";
  const below = run.troops.filter((troop) => !troop.gone && troop.region === region && !troop.aboard && run.relations.hostile(wing.owner, troop.owner));
  if (below.length === 0) return "missed";
  const pool = BOMB_TROOPS * gun.power * through;
  for (const troop of below) run.lose(troop, Math.min(troop.strength, (pool / below.length) * (troop.works > 0 || troop.lineLevel > 0 ? SHELTERED : 1)), wing.owner);
  return "hit";
};

// A strike: the troops at the place, else the base there (an airfield's wings set back; a harbour's ships hurt).
const bombPlace = (run, wing, at, through) => {
  if (hitTroops(run, wing, run.atlas.regionAt(at[0], at[1]), through) === "hit") return "hit";
  const gun = weaponOn(wing.fig, "bases");
  if (!gun) return "missed";
  let any = false;
  for (const other of run.wings) {
    if (other.gone || !run.relations.hostile(wing.owner, other.owner) || other.deck) continue;
    if (km(run, [other.baseLng, other.baseLat], at) > BASE_STRUCK_KM) continue;
    other.ready = Math.max(0, other.ready - BOMB_FIELD * gun.power * through);
    other.strength = Math.max(0, other.strength - 2 * gun.power * through);
    any = true;
  }
  for (const ship of run.fleets ?? []) {
    if (ship.gone || ship.state !== "in-port" || !run.relations.hostile(wing.owner, ship.owner)) continue;
    if (km(run, [ship.lng, ship.lat], at) > BASE_STRUCK_KM) continue;
    ship.strength = Math.max(0, ship.strength - (BOMB_HARBOUR * gun.power * through) / ship.toughness);
    any = true;
  }
  return any ? "hit" : "missed";
};

// What a wing cuts a supply line with: the stronger of its weapons for bases and for troops, or null.
const lineWeapon = (fig) => {
  const bases = weaponOn(fig, "bases");
  const troops = weaponOn(fig, "troops");
  if (!bases || !troops) return bases ?? troops ?? null;
  return bases.power >= troops.power ? bases : troops;
};
// Whether a wing's type can cut supply at all.
export const cutsSupply = (fig) => Boolean(lineWeapon(fig));

// Bombs on the enemy's supply line through a region (CUTTING SUPPLY): its laying set back. Returns what came of it.
const cutLine = (run, wing, region, through) => {
  const gun = lineWeapon(wing.fig);
  if (!gun || region < 0 || !run.level) return "missed";
  const holder = run.holders.holder(region);
  if (!holder || !run.relations.hostile(wing.owner, holder)) return "missed";
  const was = run.level[region];
  if (!(was > 0)) return "missed";
  run.level[region] = Math.max(0, was - BOMB_LINE * gun.power * through);
  // (A line laid in full no longer is: the supply nets are made again in the morning, the ground beyond it fed only by
  // another way.)
  if (was >= 1) run.networksStale = true;
  return "hit";
};

// The enemy's supply lines worth cutting, for a staff (jointStaff.js): of the regions his side holds whose line feeds
// troops (laid at least LINE_WORKS_AT), those in or beside his troops, each with the strength it feeds there (his troops
// that face the owner's side, run.danger, in full; the rest, which use less, at REAR_FED); behind his front first (a
// region with none of his facing the owner's side in it), then by that strength, then by region. [{ region, at, fed }]
const REAR_FED = 0.25;
export const lineTargets = (run, owner) => {
  if (!run.level) return [];
  const { atlas } = run;
  const front = new Float64Array(atlas.regions.length);
  const facing = new Uint8Array(atlas.regions.length);
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0 || !run.relations.hostile(owner, troop.owner)) continue;
    const faces = run.danger?.get(troop.key)?.[troop.region] === 1;
    front[troop.region] += troop.strength * (faces ? 1 : REAR_FED);
    if (faces) facing[troop.region] = 1;
  }
  const found = [];
  for (let region = 0; region < atlas.regions.length; region += 1) {
    if (!(run.level[region] >= LINE_WORKS_AT)) continue;
    const holder = run.holders.holder(region);
    if (!holder || !run.relations.hostile(owner, holder)) continue;
    let fed = front[region];
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      fed += front[link.a === region ? link.b : link.a];
    }
    if (!(fed > 0)) continue;
    const place = run.townOf?.[region] ?? atlas.regions[region].at;
    found.push({ region, at: [round4(place[0]), round4(place[1])], fed, behind: facing[region] ? 0 : 1 });
  }
  return found.sort((one, other) => other.behind - one.behind || other.fed - one.fed || one.region - other.region);
};

// Bombs and torpedoes on a fleet its side found.
const hitFleet = (run, wing, fleet, through) => {
  const gun = weaponOn(wing.fig, fleet.fig.target);
  if (!gun) return "missed";
  // (Its own fighters and guns about it make some miss.)
  const luck = 0.7 + 0.6 * drawFrom(`${run.seed}|air-ship|${run.day}|${wing.id}|${fleet.id}`);
  const lost = (BOMB_SHIP * gun.power * through * luck) / fleet.toughness;
  fleet.strength = Math.max(0, fleet.strength - lost);
  return "hit";
};

// A path of the day's: from a base or a ship to its target, with what came of it. Two of one base to one target in a
// day are one, and a run keeps AIR_PATHS_MOST.
//   thing   what fired (a wing, a ship): the countries whose side found it see its path too (sight.js foundBy)
export const addPath = (run, { kind, owner, victim = "", from, to, result, by = "", place = "", thing = null }) => {
  const seenBy = thing ? foundBy(run, thing).filter((name) => name !== owner && name !== victim) : [];
  const paths = run.airPaths ?? (run.airPaths = []);
  const f = [round4(from[0]), round4(from[1])];
  const t = [round4(to[0]), round4(to[1])];
  const same = paths.find((path) => path.d === run.day && path.k === kind && path.o === owner && path.f[0] === f[0] && path.f[1] === f[1] && path.t[0] === t[0] && path.t[1] === t[1]);
  if (same) {
    same.n += 1;
    if (result === "hit") same.r = "hit";
    for (const name of seenBy) if (!same.w?.includes(name)) same.w = [...(same.w ?? []), name].sort();
    return same;
  }
  if (paths.length >= AIR_PATHS_MOST) return null;
  const date = run.dateOf?.(run.day);
  const path = { d: run.day, ...(date ? { date } : {}), k: kind, o: owner, ...(victim ? { v: victim } : {}), f, t, r: result, n: 1, ...(by ? { by } : {}), ...(place ? { p: place } : {}), ...(seenBy.length > 0 ? { w: seenBy } : {}) };
  paths.push(path);
  return path;
};

// ---- the evening ---------------------------------------------------------------------------

// Whether a region is its side's own ground.
const ownGround = (run, owner, region) => {
  const holder = run.holders.holder(region);
  return Boolean(holder) && (nameKey(holder) === nameKey(owner) || run.relations.together(owner, holder));
};
// The nearest airfield a country holds to a place: the main town of a region its side holds (the middle of the region,
// where its side holds no town at all: airForces.js airfieldsOf). null for none. For a type based `anywhere`, which
// needs no airfield, the middle of its side's own ground nearest.
export const nearestAirfield = (run, owner, at, { anywhere = false } = {}) => {
  const ours = (region) => ownGround(run, owner, region);
  // (The designer's word: fields added, and towns' taken away. runtime/warSettings.js airfieldsOf)
  const marks = list(run.airfieldMarks);
  const off = marks.filter((mark) => mark.off);
  const closed = (field) => off.some((mark) => km(run, [mark.lng, mark.lat], field) <= AIRFIELD_OFF_KM);
  let added = null;
  let addedKm = Infinity;
  for (const mark of marks) {
    if (mark.off) continue;
    const region = run.atlas.regionAt(mark.lng, mark.lat);
    const far = km(run, [mark.lng, mark.lat], at);
    if (region >= 0 && ours(region) && far < addedKm) {
      added = [mark.lng, mark.lat];
      addedKm = far;
    }
  }
  for (const towns of anywhere ? [false] : [true, false]) {
    let best = anywhere ? null : added;
    let least = anywhere ? Infinity : addedKm;
    for (let region = 0; region < run.atlas.regions.length; region += 1) {
      const field = towns ? run.townOf?.[region] : run.atlas.regions[region].at;
      if (!field || !ours(region) || closed(field)) continue;
      const far = km(run, field, at);
      if (far < least) {
        least = far;
        best = field;
      }
    }
    if (best) return best;
  }
  return null;
};

export const wingsEvening = (run) => {
  for (const wing of run.wings) {
    if (wing.gone) continue;
    // (A mission of one day, an event's strike, is over: the wing is its staff's again.)
    if (wing.mission?.once && wing.mission.state === "standing") {
      const missed = wing.mission.clearance && !(wing.flew && wing.aloft);
      wing.mission = { ...wing.mission, state: missed ? "stopped" : "done" };
    }
    if (!(wing.strength >= 1)) {
      wing.gone = true;
      run.say({ k: "wing lost", id: wing.id, owner: wing.owner });
      continue;
    }
    const resting = !wing.flew;
    wing.ready = Math.max(0, Math.min(FULL_READY, wing.ready + (wing.flew ? -SORTIE_READY : wing.mission?.kind === "grounded" ? 2 * REST_READY : REST_READY)));
    if (resting && wing.strength < FULL_STRENGTH) wing.strength = Math.min(FULL_STRENGTH, wing.strength + 0.5);
    // Its base: a carrier afloat, an airfield its side holds; else the nearest of its side's.
    if (wing.deck) {
      const carrier = run.fleetById?.get(wing.deck);
      if (carrier && !carrier.gone) continue;
      wing.deck = "";
    } else {
      const region = run.atlas.regionAt(wing.baseLng, wing.baseLat);
      const holder = region >= 0 ? run.holders.holder(region) : "";
      if (holder && (nameKey(holder) === wing.key || run.relations.together(wing.owner, holder))) continue;
    }
    const field = nearestAirfield(run, wing.owner, [wing.baseLng, wing.baseLat], { anywhere: wing.fig.basing === "anywhere" });
    if (!field) {
      wing.gone = true;
      run.say({ k: "wing lost", id: wing.id, owner: wing.owner, why: "no airfield" });
      continue;
    }
    [wing.baseLng, wing.baseLat] = field;
    run.say({ k: "wing rebased", id: wing.id, owner: wing.owner, at: run.atlas.regionAt(field[0], field[1]) });
  }
};

// ---- orders ------------------------------------------------------------------------------

// A country's wings given a mission: those named (by id), or so many of its own nearest the place that may reach it.
// Returns the wings that took it.
//   once   a mission of that one day (an event's strike): done in the evening (wingsEvening)
export const sendWings = (run, owner, { ids = null, count = 0, mission = "support", to = null, place = "", by = "story", type = "", once = false } = {}) => {
  const given = wingMissionOf({ kind: mission, to, place, by, issued: run.dateOf(run.day), state: "standing", once });
  if (!given) return [];
  const key = nameKey(owner);
  let mine = run.wings.filter((wing) => !wing.gone && wing.key === key && (!ids || ids.includes(wing.id)) && (!type || wing.fig.id === type || nameKey(wing.fig.name) === nameKey(type)));
  if (to && mission !== "grounded") mine = mine.filter((wing) => inRange(run, wing, to)).sort((one, other) => km(run, [one.baseLng, one.baseLat], to) - km(run, [other.baseLng, other.baseLat], to) || (one.id < other.id ? -1 : 1));
  const sent = count > 0 ? mine.slice(0, count) : mine;
  for (const wing of sent) wing.mission = { ...given };
  return sent;
};

// A wing moved to another airfield its side holds, or onto a carrier of its side's with room on its deck.
export const rebaseWing = (run, wing, { to = null, deck = "" } = {}) => {
  if (deck) {
    const carrier = run.fleetById?.get(deck);
    if (!carrier || carrier.gone || !(carrier.fig.deck > 0) || !run.relations.together(wing.owner, carrier.owner) && carrier.key !== wing.key) return false;
    const aboard = run.wings.filter((other) => !other.gone && other.deck === deck).length;
    if (aboard >= carrier.fig.deck) return false;
    wing.deck = deck;
    [wing.baseLng, wing.baseLat] = [carrier.lng, carrier.lat];
    return true;
  }
  if (!to) return false;
  // (A type based `anywhere` lies wherever it is sent on its side's own ground; any other at its side's airfield
  // nearest there.)
  const region = run.atlas.regionAt(to[0], to[1]);
  const field = wing.fig.basing === "anywhere" && region >= 0 && ownGround(run, wing.owner, region) ? [to[0], to[1]] : nearestAirfield(run, wing.owner, to, { anywhere: wing.fig.basing === "anywhere" });
  if (!field) return false;
  wing.deck = "";
  [wing.baseLng, wing.baseLat] = field;
  return true;
};

// ---- what the run keeps ------------------------------------------------------------------

export const wingsResult = (run) => run.wings.filter((wing) => !wing.gone).map((wing) => wingRecord({
  id: wing.id,
  owner: wing.owner,
  kind: wing.kind,
  unitType: wing.unitType,
  name: wing.name,
  base: [wing.baseLng, wing.baseLat],
  deck: wing.deck,
  strength: wing.strength,
  ready: wing.ready,
  mission: wing.mission,
})).filter(Boolean);
