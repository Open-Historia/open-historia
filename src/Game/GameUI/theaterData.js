/*! Open Historia — regional estimates from visible forces. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays } from "../../runtime/gameDates.js";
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
  enemy: { label: "Enemy only", color: "#e52c2c", text: "#ff8074" },
  uncovered: { label: "No patrol coverage", color: "#d55441", text: "#ff9580" },
  quiet: { label: "No patrols", color: "#708b94", text: "#afc8cf" },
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
        ready: readiness, fighting: domain === "sea" && unit.state === "fighting",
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
  if (options.chart) return regionalControl(options, contacts);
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

// The overview estimates control from visible contacts. A ship still has
// to put to sea, an aircraft must be able to fly the assigned mission.
// The control figure cannot exceed the force available to patrol the area.
// A lone escort can guard a strait, not an entire ocean.
const serviceOf = contact => contact.capacity * Math.min(1.6, Math.max(.25, contact.radius / 125));

function regionalControl(options, contacts) {
  const { domain, chart, player, enemies = [], forces, gameDate, battles = [], measure } = options;
  const mine = nameKey(player);
  const hostile = new Set(enemies.map(nameKey));
  const groups = new Map();
  const groupFor = area => {
    if (!area) return null;
    if (!groups.has(area.key)) groups.set(area.key, {
      area, own: [], opposing: [], combat: [], threatened: false, friendly: 0, enemy: 0, capacity: 0,
    });
    return groups.get(area.key);
  };
  for (const country of enemies) for (const area of chart.facing(country, domain)) groupFor(area).threatened = true;
  for (const area of chart.facing(player, domain)) groupFor(area);
  for (const contact of contacts) {
    const group = groupFor(chart.locate(contact.at, domain));
    if (!group) continue;
    if (contact.own) {
      group.own.push(contact);
      group.friendly += contact.weight * contact.ready;
      group.capacity += serviceOf(contact);
    } else {
      group.opposing.push(contact);
      group.enemy += contact.weight;
    }
    if (contact.fighting && contact.own && hostile.size) group.combat.push(contact.at);
  }

  // A battle is drawn only when the viewer participated or witnessed it.
  // Never infer combat from red shading or opposing units sharing a zone.
  // The engine stamps a battle at the start of the day that just closed.
  // Reports from a long skip must not keep an old encounter in motion.
  const closed = gameDate && addGameDays(gameDate, -1);
  const fresh = date => !!gameDate && !!date && (date === gameDate || date === closed);
  if (hostile.size && domain === "sea") for (const battle of battles) {
    const at = [battle.lng, battle.lat];
    if (!point(at) || !fresh(battle.date)) continue;
    const parties = (battle.sides ?? []).flat().map(nameKey);
    if (!parties.includes(mine) || !parties.some(n => hostile.has(n))) continue;
    groupFor(chart.locate(at, domain))?.combat.push(at);
  }
  if (hostile.size) for (const path of forces.paths ?? []) {
    if (!fresh(path.date) || !point(path.t) || !(nameKey(path.o) === mine || nameKey(path.v) === mine ||
        path.w?.some(n => nameKey(n) === mine))) continue;
    if (nameKey(path.o) !== mine && !hostile.has(nameKey(path.o))) continue;
    if (nameKey(path.o) === mine && path.v && !hostile.has(nameKey(path.v))) continue;
    if (domain === "air" && !["patrol", "scout"].includes(path.k)) continue;
    if (domain === "sea" && !["ships", "hunt"].includes(path.k)) continue;
    groupFor(chart.locate(path.t, domain))?.combat.push(path.t);
  }

  const zones = [], sectors = [];
  for (const group of groups.values()) {
    const { area, own, opposing, combat, threatened, friendly, capacity } = group;
    // The enemy's published range can threaten neighbouring missions.
    // Its actual target, order and readiness are never read.
    let enemy = group.enemy, pressure = opposing.length;
    if (domain === "air" && own.length) {
      for (const other of contacts) {
        if (other.own || opposing.includes(other)) continue;
        if (own.some(u => kmBetween(...u.at, ...other.at, measure) <= other.radius)) {
          enemy += other.weight;
          pressure++;
        }
      }
    }
    const need = Math.max(1, Math.sqrt(area.size / 85000));
    const score = rating({ friendly: own.length ? friendly : undefined, opposing: enemy, capacity: capacity / need });
    const band = score?.band ?? (threatened || combat.length ? "uncovered" : "quiet");
    const balance = score?.balance ?? 0;
    const fighting = combat.length > 0;
    const points = combat.length ? combat : [...own, ...opposing].map(c => c.at);
    const at = area.at ?? points[0];
    const label = { country: area.country, name: area.name, side: area.side, water: !!area.water };
    const shape = [];
    // Focus the main body, avoiding remote islands that would otherwise
    // pull the camera back to a world view.
    let west = at[0], east = at[0], south = at[1], north = at[1];
    const span = Math.max(2, Math.sqrt(area.size) / 45);
    for (const poly of area.polygons) {
      if (!poly[0]?.length) continue;
      const [x, y] = poly[0][0];
      if (Math.abs(x - at[0]) > span * 2 || Math.abs(y - at[1]) > span) continue;
      for (const [lng, lat] of poly[0]) {
        west = Math.min(west, lng); east = Math.max(east, lng);
        south = Math.min(south, lat); north = Math.max(north, lat);
      }
    }
    if (east > west && north > south) shape.push([west, south], [east, north]);
    else shape.push(at);
    const strength = own.length ? Math.round(own.reduce((sum, c) => sum + c.strength * c.ready, 0) / own.length) : 0;
    const zone = { key: area.key, ...label, at, balance, band, fighting, shape, ids: own.map(c => c.id), own: !!own.length,
      opposition: pressure, strength, threatened, capacity: Math.round(100 * Math.min(1, capacity / need)) };
    zones.push(zone);
    sectors.push({ key: area.key, polygons: area.polygons, outline: area.outline, band, fighting,
      pulse: fighting || ["weak", "enemy", "uncovered"].includes(band) });
  }
  zones.sort((a, b) => Number(b.fighting) - Number(a.fighting) ||
    Number(a.band === "quiet") - Number(b.band === "quiet") || Number(b.own) - Number(a.own) ||
    b.opposition - a.opposition || a.balance - b.balance || (a.key < b.key ? -1 : 1));
  return { domain, regional: true, zones, sectors };
}
