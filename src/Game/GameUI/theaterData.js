/*! Open Historia — regional estimates from visible forces. AGPL-3.0-or-later (see LICENSE). */
import { nameKey } from "../../runtime/forces/parties.js";
import { armsReader } from "../../runtime/forces/arms.js";
import { AIR_MEET_KM, PLAIN_RANGE_KM, READY_LEAST } from "../../runtime/forces/airWar.js";
import { FULL_STRENGTH } from "../../runtime/forces/constants.js";
import { FULL_READY } from "../../runtime/forces/wings.js";
import { kmBetween } from "../../runtime/forces/globe.js";
import { coverageGrid, focusBounds } from "./theaterGrid.js";

export const bands = {
  strong: { label: "Strong", color: "#21e58e", text: "#6bf6b1" },
  contested: { label: "Contested", color: "#ffb734", text: "#ffcf6a" },
  weak: { label: "Weak", color: "#ff5049", text: "#ff9180" },
  enemy: { label: "Enemy only", color: "#d41e54", text: "#ff749a" },
};

const point = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[1]) <= 90;
const visible = (unit, fig, sightings) => (!unit.hidden && !fig.hidden) || sightings.has(unit.id);

// A hostile wing is only visible at its base. Its potential range is public,
// its current mission, destination, rebase order and readiness are private.
function contactsOf({ domain, forces, player, enemies = [], types, measure }) {
  const mine = nameKey(player);
  const hostile = new Set(enemies.map(nameKey));
  const spotted = new Set(Object.entries(forces.sightings ?? {}).filter(([key]) => nameKey(key) === mine).flatMap(([, ids]) => ids));
  const figures = armsReader(types);
  const contacts = [];
  const fleets = new Map((forces.fleets ?? []).map(f => [f.id, f]));
  for (const unit of (domain === "sea" ? forces.fleets : forces.wings) ?? []) {
    const own = nameKey(unit.owner) === mine;
    if (!own && !hostile.has(nameKey(unit.owner))) continue;
    if (!(unit.strength > 0) || !Number.isFinite(unit.strength)) continue;
    const strength = Math.min(FULL_STRENGTH, unit.strength);
    const add = (at, radius, power, readiness = 1, base, range) => {
      if (!point(at) || !(radius > 0) || !Number.isFinite(radius)) return;
      contacts.push({ own, at, radius, strength, id: own ? unit.id : "", base, range,
        weight: power * strength / FULL_STRENGTH,
        capacity: Math.min(1, power) * strength / FULL_STRENGTH * readiness });
    };
    if (domain === "sea") {
      if (!["at-sea", "fighting"].includes(unit.state)) continue;
      const fig = figures.ship(unit);
      if (!own && !visible(unit, fig, spotted)) continue;
      if (fig.command > 0) add([unit.lng, unit.lat], fig.seesShips, fig.command * fig.attack);
      continue;
    }
    const fig = figures.of(unit.unitType) ?? figures.airRole(unit.kind, unit.owner);
    if (!fig || (!own && !visible(unit, fig, spotted))) continue;
    const carrier = fleets.get(unit.deck);
    if (unit.deck && (!carrier || (!own && !visible(carrier, figures.ship(carrier), spotted)))) continue;
    const base = carrier ? [carrier.lng, carrier.lat] : unit.base;
    if (!point(base)) continue;
    const range = fig.range || PLAIN_RANGE_KM;
    const power = fig.weapons.aircraft?.power || 0;
    if (!own) {
      if (power > 0) add(base, range, power);
      continue;
    }
    const mission = unit.mission;
    if (!point(mission?.to) || mission.state !== "standing" || mission.kind === "grounded"
      || !(unit.ready >= READY_LEAST) || unit.rebase || kmBetween(...base, ...mission.to, measure) > range) continue;
    add(mission.to, Math.min(range, Math.max(AIR_MEET_KM, fig.seesAircraft)), power,
      Math.min(1, unit.ready / FULL_READY), base, range);
  }
  return contacts;
}

// Separate combat weight from the capacity to cover a sector. A lone ship
// at 5% strength cannot hold open water just because no opponent was seen.
// The outer part of a patrol is harder to cover. Support overlaps add up.
const contribute = (cell, contact, at, measure) => {
  const distance = kmBetween(...at, ...contact.at, measure);
  if (distance > contact.radius || (contact.base && kmBetween(...at, ...contact.base, measure) > contact.range)) return;
  const reach = 1 - 0.8 * (distance / contact.radius) ** 2;
  if (contact.own) {
    cell.friendly = (cell.friendly ?? 0) + contact.weight * reach;
    cell.capacity = (cell.capacity ?? 0) + contact.capacity * reach;
  } else cell.opposing = (cell.opposing ?? 0) + contact.weight * reach;
};

const rating = ({ friendly, opposing = 0, capacity = 0 }) => {
  if (friendly === undefined) return opposing > 0 ? { band: "enemy", balance: 0 } : null;
  const share = friendly ? friendly / (friendly + opposing) : 0;
  const balance = Math.round(100 * Math.min(share, capacity));
  return { balance, band: balance >= 60 ? "strong" : balance >= 40 ? "contested" : "weak" };
};

export function coverage(options) {
  const { measure } = options;
  const contacts = contactsOf(options);
  const places = new Map();
  for (const { own, at, radius, id, strength } of contacts) {
    const key = at.join(",");
    const zone = places.get(key) ?? { at, ids: [], radius: 0, strength: 0, own };
    if (zone.own && !own) continue;
    if (own && !zone.own) Object.assign(zone, { ids: [], radius: 0, strength: 0, own });
    zone.ids.push(id);
    zone.strength += strength;
    zone.radius = Math.max(zone.radius, radius);
    places.set(key, zone);
  }
  const sectors = coverageGrid(contacts, measure, contribute, cell => rating(cell)?.band, places);
  const zones = [];
  for (const { sample, ...zone } of places.values()) {
    const score = rating(sample);
    if (!score || (!zone.own && score.band !== "enemy")) continue;
    // Keep centring near the antimeridian local, even on a wrapped map.
    const shape = focusBounds(zone, measure);
    zones.push({ ...zone, ...score, strength: Math.round(zone.strength / zone.ids.length), shape });
  }
  zones.sort((a, b) => Number(b.own) - Number(a.own) || a.balance - b.balance);
  return { zones, sectors };
}
