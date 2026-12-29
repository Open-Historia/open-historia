/*! Open Historia — local balance around deployed units. AGPL-3.0-or-later (see LICENSE). */
import { nameKey } from "../../runtime/forces/parties.js";
import { armsReader } from "../../runtime/forces/arms.js";
import { AIR_MEET_KM, PLAIN_RANGE_KM, READY_LEAST } from "../../runtime/forces/airWar.js";
import { kmBetween, offsetBy, unwrapLng } from "../../runtime/forces/globe.js";

export const strengthAt = (at, contacts, measure) => {
  let friendly = 0, opposing = 0;
  for (const contact of contacts) {
    if (kmBetween(...at, ...contact.at, measure) > contact.radius) continue;
    if (contact.own) friendly += contact.weight;
    else opposing += contact.weight;
  }
  return friendly + opposing > 0 ? Math.round(friendly * 100 / (friendly + opposing)) : null;
};
const ring = (at, radius, measure) => {
  const shape = [];
  for (let i = 0; i < 48; i++) {
    const angle = i * Math.PI / 24;
    const [lng, lat] = offsetBy(...at, Math.cos(angle) * radius, Math.sin(angle) * radius, measure);
    shape.push([measure?.flat ? lng : unwrapLng(lng, at[0]), Math.max(-89.99, Math.min(89.99, lat))]);
  }
  return [...shape, shape[0]];
};

// A local comparison of weapon strength, not a transfer of map ownership.
// Enemy air missions are private. Estimate potential opposition from visible
// bases and carrier decks in range, never from their targets or readiness.
export function coverage({ domain, forces, player, enemies, types, measure }) {
  const mine = nameKey(player);
  const hostile = new Set(enemies.map(nameKey));
  const spotted = new Set(forces.sightings?.[player] ?? []);
  const figures = armsReader(types);
  const contacts = [];
  const fleets = new Map(forces.fleets.map(f => [f.id, f]));
  for (const unit of domain === "sea" ? forces.fleets : forces.wings) {
    const own = nameKey(unit.owner) === mine;
    if (!own && !hostile.has(nameKey(unit.owner))) continue;
    if (domain === "sea") {
      if (!["at-sea", "fighting"].includes(unit.state)) continue;
      const fig = figures.ship(unit);
      if (!own && (unit.hidden || fig.hidden) && !spotted.has(unit.id)) continue;
      if (!(fig.command > 0 && fig.seesShips > 0)) continue;
      contacts.push({ own, unit, at: [unit.lng, unit.lat], radius: fig.seesShips, weight: fig.command * unit.strength });
    } else {
      const fig = figures.of(unit.unitType) ?? figures.airRole(unit.kind, unit.owner);
      if (!fig) continue;
      const carrier = fleets.get(unit.deck);
      if (unit.deck && (!carrier || (!own && carrier.hidden && !spotted.has(carrier.id)))) continue;
      const base = carrier ? [carrier.lng, carrier.lat] : unit.base;
      const range = fig.range || PLAIN_RANGE_KM;
      const weight = (fig.weapons.aircraft?.power || 0) * unit.strength;
      if (!own) {
        if (weight && !fig.hidden) contacts.push({ own, unit, at: base, radius: range, weight });
        continue;
      }
      const mission = unit.mission;
      if (!mission?.to || mission.state !== "standing" || mission.kind === "grounded"
          || unit.ready < READY_LEAST || unit.rebase || kmBetween(...base, ...mission.to, measure) > range) continue;
      contacts.push({ own, unit, at: mission.to, radius: Math.max(AIR_MEET_KM, fig.seesAircraft), weight });
    }
  }
  const places = new Map();
  for (const { own, unit, at, radius } of contacts) {
    if (!own) continue;
    const key = at.join(",");
    const zone = places.get(key) ?? { at, ids: [], radius: 0 };
    zone.ids.push(unit.id);
    zone.radius = Math.max(zone.radius, radius);
    places.set(key, zone);
  }
  return [...places.values()].map(zone => {
    const balance = strengthAt(zone.at, contacts, measure);
    const color = balance === null ? "#a5bbd3" : balance >= 60 ? "#62e2be" : balance < 40 ? "#ff887e" : "#ffd383";
    return { ...zone, balance, color, shape: ring(zone.at, zone.radius, measure) };
  }).sort((a, b) => (a.balance ?? 101) - (b.balance ?? 101));
}
