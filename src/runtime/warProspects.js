/*! Open Historia — evaluating the prospects of war. AGPL-3.0-or-later. */
import { FORMATION_ROW, formationRecord } from "./forces/state.js";
import { punchLeft, guardLeft } from "./forces/conditions.js";
import { stockFactor } from "./forces/supply.js";
import { POCKET_ATTACK, POCKET_DEFENCE, STARVED_ATTACK, STARVED_DEFENCE } from "./forces/constants.js";
import { nameKey } from "./forces/parties.js";
import { militaryLookup } from "./militaryStats.js";
import { airWorth, fieldedLandWorth, readMilitary, seaWorth } from "./fronts/military.js";
import { alliesCalledFor, honoursCall } from "./alliances.js";
import { wearinessOf } from "./warWeariness.js";
import { relationBetween } from "./groupParties.js";
import { policyFor } from "./budgetPolicy.js";
import { readinessByService } from "./defenceBudget.js";
import { warSideOf } from "./warRecord.js";

const list = value => Array.isArray(value) ? value : [];
const clamp = value => Math.min(1, Math.max(0, value || 0));

// Readiness relative to the same units when supplied, fresh and free.
// Use the land engine's own reductions, averaged over pushing and holding.
// A saved day in a pocket is evidence of encirclement. Simply waiting for
// orders is not. A missing stock observation is not an empty supply wagon.
const stockAt = FORMATION_ROW.indexOf("stock");
function readinessOf(unit, raw) {
  const hasStock = Number.isFinite(Array.isArray(raw) ? raw[stockAt] : raw.stock);
  const pocket = unit.pocket > 0;
  const pressing = punchLeft(unit.tired) * (hasStock ? stockFactor(unit, STARVED_ATTACK) : 1) * (pocket ? POCKET_ATTACK : 1);
  const holding = guardLeft(unit.tired) * (hasStock ? stockFactor(unit, STARVED_DEFENCE) : 1) * (pocket ? POCKET_DEFENCE : 1);
  return (pressing + holding) / 2;
}

// Read the actual participating formations, including changes since the
// last report. A map with no participating roster tells us nothing.
// The totals are shared by all governments reading one immutable snapshot.
const rosters = new WeakMap();
function landTotals(forces) {
  const formations = forces?.formations;
  if (!Array.isArray(formations) || !formations.length) return null;
  let totals = rosters.get(formations);
  if (!totals) {
    totals = new Map();
    for (const raw of formations) {
      const unit = Array.isArray(raw) ? formationRecord(raw) : raw;
      if (!unit?.owner || !Number.isFinite(unit.strength) || unit.strength < 0 || unit.strength > 100) continue;
      const owner = nameKey(unit.owner);
      const total = totals.get(owner) ?? { strength: 0, ready: 0 };
      total.strength += unit.strength;
      total.ready += unit.strength * readinessOf(unit, raw);
      totals.set(owner, total);
    }
    rosters.set(formations, totals);
  }
  return totals;
}

export function armies(forces, sides) {
  const totals = landTotals(forces);
  if (!totals) return null;
  const owners = sides.map(side => [...new Set(list(side).map(nameKey))]);
  const sum = field => owners.map(names => names.reduce((n, member) => n + (totals.get(member)?.[field] ?? 0), 0) / 100);
  const strength = sum("strength");
  return strength.some(n => n > 0) ? { strength, ready: sum("ready") } : null;
}


const serviceRosters = new WeakMap();
function serviceTotals(entries) {
  if (!Array.isArray(entries)) return null;
  if (serviceRosters.has(entries)) return serviceRosters.get(entries);
  const totals = new Map();
  for (const unit of entries) {
    if (!unit?.owner || unit.gone || !Number.isFinite(unit.strength)) continue;
    const owner = nameKey(unit.owner);
    const ready = Number.isFinite(unit.ready) ? clamp(unit.ready / 100) : 1;
    totals.set(owner, (totals.get(owner) ?? 0) + clamp(unit.strength / 100) * ready);
  }
  serviceRosters.set(entries, totals);
  return totals;
}

const unique = names => [...new Map(names.filter(Boolean).map(name => [nameKey(name), name])).values()];

// This is an estimate, not a random outcome or a prediction of military
// access. Only the threatened side can expect calls on its defensive pacts.
// Once the war begins, count just those who actually joined.
export function warProspects(world, country, other, { war, ground, momentum = 0, casualties = 0, power } = {}) {
  if (!country || !other || nameKey(country) === nameKey(other)) return null;
  const side = warSideOf(war, country);
  if (war && (!side || warSideOf(war, other) !== (side === "A" ? "B" : "A"))) return null;
  const forces = world.forces?.formations?.length ? world.forces : world.startingForces ?? world.forces;
  const land = landTotals(forces);
  const wings = serviceTotals(forces?.wings), fleets = serviceTotals(forces?.fleets);
  const military = militaryLookup(world);
  if (!land && !power && (!military(country) || !military(other))) return null;
  const allies = war ? [] : alliesCalledFor(world, [other], [country]).map(row => row.ally)
    .filter(ally => honoursCall({ relation: relationBetween(world, country, ally)?.score,
      weariness: wearinessOf(world.warWeariness, ally) }));
  const sides = war ? (side === "A" ? [war.sideA, war.sideB] : [war.sideB, war.sideA]) : [[country, ...allies], [other]];
  const mobilised = new Set(list(forces?.mustered).map(nameKey));
  function weight(owner) {
    const key = nameKey(owner), raw = military(owner);
    const figures = readMilitary(raw);
    const index = readinessByService(policyFor(world, owner).defence);
    if (!land) {
      // Before units exist, compare like with like. Never count an unknown
      // roster or an unassessed arm as proof of a defenceless country.
      if (!Number.isFinite(raw?.land)) return null;
      return figures.land * fieldedLandWorth(figures) * index.land +
        .5 * (raw.air || 0) * airWorth(figures) * index.air +
        .3 * (raw.sea || 0) * seaWorth(figures) * index.navy;
    }
    const units = land.get(key);
    if (!units && !mobilised.has(key)) return null;
    return (units?.ready ?? 0) / 100 * fieldedLandWorth(figures) * index.land +
      .5 * (wings?.get(key) || 0) * (airWorth(figures) || 1) * index.air +
      .3 * (fleets?.get(key) || 0) * (seaWorth(figures) || 1) * index.navy;
  }
  let totals = sides.map(names => {
    const values = unique(names).map(weight);
    return values.some(value => value == null) ? null : values.reduce((total, x) => total + x, 0);
  });
  if (totals.some(v => v == null)) {
    if (!Array.isArray(power) || land || power.length !== 2) return null;
    totals = power;
  }
  const trend = Math.max(-.35, Math.min(.35, .24 * momentum - .11 * casualties));
  const own = totals[0] * (1 - .75 * clamp(ground?.lost)) * (1 + trend);
  const foe = totals[1] * (1 - .75 * clamp(ground?.taken)) * (1 - trend);
  if (!Number.isFinite(own + foe) || own + foe <= 0) return null;
  return { chance: own / (own + foe), allies };
}

export const isOvermatched = assessment => Number.isFinite(assessment?.chance) && assessment.chance < .1;

export const preventionBrief = (world, country, other) => {
  const result = warProspects(world, country, other);
  if (!isOvermatched(result)) return "";
  return [
    "Only if this exchange concerns a credible threat of war between you and the other government: your estimated chance of prevailing is less than a tenth even allowing for likely support.",
    "Seek a deal before hostilities. If the alternative is war, accept specific attainable terms that preserve the state. If one condition truly prevents agreement, give one concrete alternative, keeping any non-negotiable terms of both sides. A concession elsewhere may protect a vital interest.",
    "Do not repeat rejected demands unchanged. Never assume a threat, a signature, an action or a concession by the player. Follow the normal rules for agreements. Do not quote the estimate or volunteer military intelligence. Ignore this guidance in unrelated correspondence.",
  ].join("\n");
};
