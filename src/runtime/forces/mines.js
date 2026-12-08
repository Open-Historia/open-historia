/*! Open Historia — forces: minefields on the sea lanes © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A minelayer (a fleet of a type whose role is `minelayer`) sent to lay mines at a place (fleets.js `mine`) sails there
// and lays a FIELD along the last of the way it came: a short stretch of water, FIELD_KM long, ending where it lies.
// From then:
//
//   a ship of the layer's enemies whose day's way passes within MINE_KM of the field strikes mines: it loses MINE_HIT
//   of its strength (less for a tough ship), and the field is the thinner for it
//   an escort of the layer's enemies (role `escort`) that comes within SWEEP_KM of the field sweeps it, SWEEP a day
//   a field swept or struck down to nothing is gone
//
// Nobody sees a field but its layer: its enemies learn of it by striking it. Drawn as short dashes along it (the map).
//
// Pure, the same on every machine, and runs in bare node.

import { FULL_STRENGTH } from "./constants.js";
import { kmBetween, pointBetween } from "./globe.js";

export const FIELD_KM = 40;
export const MINE_KM = 10;
export const MINE_HIT = 12;
export const SWEEP_KM = 30;
export const SWEEP = 15;
export const FIELD_WEAR = 6;
export const MINES_MOST = 200;
const LIVE = new Set(["standing", "under-way"]);
const SAMPLES = Object.freeze([0, 0.25, 0.5, 0.75, 1]);
const round4 = (value) => Math.round(value * 1e4) / 1e4;

// The least distance between a ship's day's way and a field, sampled along both.
const nearest = (run, ship, field) => {
  const { measure } = run.atlas;
  let least = Infinity;
  for (const one of SAMPLES) {
    const a = one >= 1 ? [ship.lng, ship.lat] : pointBetween(ship.fromLng ?? ship.lng, ship.fromLat ?? ship.lat, ship.lng, ship.lat, one, measure);
    for (const two of SAMPLES) {
      const b = pointBetween(field.a[0], field.a[1], field.b[0], field.b[1], two, measure);
      const km = kmBetween(a[0], a[1], b[0], b[1], measure);
      if (km < least) least = km;
    }
  }
  return least;
};

// The day's mines: fields laid by minelayers come to their place, ships of the layers' enemies that strike them, and
// escorts that sweep them.
export const mineDay = (run) => {
  run.mines = run.mines ?? [];
  const { measure } = run.atlas;
  for (const ship of run.fleets ?? []) {
    const order = ship.order;
    if (ship.gone || order?.kind !== "mine" || !LIVE.has(order.state) || !order.to || ship.fig.role !== "minelayer") continue;
    if (kmBetween(ship.lng, ship.lat, order.to[0], order.to[1], measure) > MINE_KM) continue;
    // Across the way it came: along its last leg, centred where it lies.
    const back = ship.fromLng !== undefined && (ship.fromLng !== ship.lng || ship.fromLat !== ship.lat) ? [ship.fromLng, ship.fromLat] : [ship.lng - 1, ship.lat];
    const away = kmBetween(ship.lng, ship.lat, back[0], back[1], measure) || 1;
    const a = pointBetween(ship.lng, ship.lat, back[0], back[1], Math.min(1, FIELD_KM / away), measure);
    const b = [ship.lng, ship.lat];
    if (run.mines.length < MINES_MOST) {
      run.mines.push({ id: `m${run.next}`, owner: ship.owner, a: [round4(a[0]), round4(a[1])], b: [round4(b[0]), round4(b[1])], strength: Math.round((ship.strength / FULL_STRENGTH) * 100), since: run.dateOf(run.day) });
      run.next += 1;
      run.say({ k: "mines laid", id: ship.id, owner: ship.owner });
    }
    order.state = "done";
  }
  if (run.mines.length === 0) return;
  for (const field of run.mines) {
    if (!(field.strength > 0)) continue;
    for (const ship of run.fleets ?? []) {
      if (ship.gone || !run.relations.hostile(field.owner, ship.owner)) continue;
      const far = nearest(run, ship, field);
      if (ship.fig.role === "escort" && far <= SWEEP_KM) {
        field.strength = Math.max(0, field.strength - SWEEP * (ship.strength / FULL_STRENGTH));
        continue;
      }
      if (far > MINE_KM || ship.fig.hidden) continue;
      const lost = (MINE_HIT * (field.strength / 100)) / ship.toughness;
      ship.strength = Math.max(0, ship.strength - lost);
      ship.struck = true;
      field.strength = Math.max(0, field.strength - FIELD_WEAR);
      run.say({ k: "mined", id: ship.id, owner: ship.owner, by: field.owner, lost: Math.round(lost) });
      if (!(field.strength > 0)) break;
    }
  }
  run.mines = run.mines.filter((field) => field.strength > 0);
};
