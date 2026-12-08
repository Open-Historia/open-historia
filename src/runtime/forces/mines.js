/*! Open Historia — forces: minefields on the sea lanes © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A minelayer (a fleet of a type whose role is `minelayer`) sent to lay mines at a place (fleets.js `mine`) sails there
// and lays a FIELD along the last of the way it came: a short stretch of water, FIELD_KM long, ending where it lies.
// From then:
//
//   a ship of the layer's enemies whose day's way (the course it sailed that day, leg by leg, measured exactly against
//   the field) passes within MINE_KM of the field strikes mines: it loses MINE_HIT
//   of its strength (less for a tough ship), and the field is the thinner for it
//   an escort of the layer's enemies (role `escort`) that comes within SWEEP_KM of the field sweeps it, SWEEP a day
//   a field swept or struck down to nothing is gone
//
// Nobody sees a field but its layer: its enemies learn of it by striking it. Drawn as short dashes along it (the map).
//
// Pure, the same on every machine, and runs in bare node.

import { FULL_STRENGTH } from "./constants.js";
import { kmBetween, localKmAround, pointBetween } from "./globe.js";

export const FIELD_KM = 40;
export const MINE_KM = 10;
export const MINE_HIT = 12;
export const SWEEP_KM = 30;
export const SWEEP = 15;
export const FIELD_WEAR = 6;
export const MINES_MOST = 200;
const LIVE = new Set(["standing", "under-way"]);
const round4 = (value) => Math.round(value * 1e4) / 1e4;
// A day's way is measured against a field in pieces no longer than this (each short enough to be taken as straight on
// the flat kilometres about the field), and only the pieces that come within PIECE_NEAR_KM of it.
const PIECE_KM = 50;
const PIECE_NEAR_KM = 120;

// The least distance between two straight stretches on the flat (east and north km): nought where they cross.
const sideOf = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const toStretch = (p, a, b) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const long = dx * dx + dy * dy;
  const t = long > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / long)) : 0;
  const x = a[0] + dx * t - p[0];
  const y = a[1] + dy * t - p[1];
  return Math.sqrt(x * x + y * y);
};
const between = (a, b, c, d) => {
  const one = sideOf(a, b, c);
  const two = sideOf(a, b, d);
  const three = sideOf(c, d, a);
  const four = sideOf(c, d, b);
  if (((one > 0 && two < 0) || (one < 0 && two > 0)) && ((three > 0 && four < 0) || (three < 0 && four > 0))) return 0;
  return Math.min(toStretch(a, c, d), toStretch(b, c, d), toStretch(c, a, b), toStretch(d, a, b));
};

// The least distance between a ship's day's way and a field: the way it sailed today, place by place of its course
// (naval.js `track`, then where it lies now), each leg in short pieces, measured exactly against the field's stretch.
const nearest = (run, ship, field) => {
  const { measure } = run.atlas;
  const way = [...(Array.isArray(ship.track) && ship.track.length > 0 ? ship.track : [[ship.fromLng ?? ship.lng, ship.fromLat ?? ship.lat]]), [ship.lng, ship.lat]];
  const middle = pointBetween(field.a[0], field.a[1], field.b[0], field.b[1], 0.5, measure);
  const flat = localKmAround(middle[0], middle[1], measure);
  const fieldA = flat(field.a[0], field.a[1]);
  const fieldB = flat(field.b[0], field.b[1]);
  const reach = kmBetween(field.a[0], field.a[1], field.b[0], field.b[1], measure) / 2 + PIECE_NEAR_KM;
  let least = Infinity;
  for (let leg = 0; leg + 1 < way.length; leg += 1) {
    const [from, to] = [way[leg], way[leg + 1]];
    const km = kmBetween(from[0], from[1], to[0], to[1], measure);
    const pieces = Math.max(1, Math.ceil(km / PIECE_KM));
    let before = from;
    for (let piece = 1; piece <= pieces; piece += 1) {
      const after = piece === pieces ? to : pointBetween(from[0], from[1], to[0], to[1], piece / pieces, measure);
      // (Only a piece that may come near: either end within its own length and the reach of the field's middle.)
      const pieceKm = km / pieces;
      if (Math.min(kmBetween(before[0], before[1], middle[0], middle[1], measure), kmBetween(after[0], after[1], middle[0], middle[1], measure)) <= reach + pieceKm) {
        const far = between(flat(before[0], before[1]), flat(after[0], after[1]), fieldA, fieldB);
        if (far < least) least = far;
      }
      before = after;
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
