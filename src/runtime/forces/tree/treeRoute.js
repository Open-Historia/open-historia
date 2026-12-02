/*! Open Historia — forces: a way overland found over the ground tree's leaves © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One map for the ground, the march and supply (a prototype beside atlas.js
// findRoute, measured side by side with it): the way from one place to another
// is looked for over the ground tree's leaves, from leaf to leaf across their
// edges (A*), each step weighed by how far it goes on the ground and how slow
// the ground it goes into is (its region's going: conditions.js groundOf), and
// barred where the mover may not go (`enter`) or by sea. Big leaves where the
// ground is all one make long steps: a way across a plain is a few hundred
// leaves, not thousands. The leaves' middles it went by are then pulled
// straight wherever the straight way between them keeps to ground it may go
// on (string-pulling), so the way is not a zigzag of triangles.
//
// Pure, the same on every machine, and runs in bare node.

import { heapPop, heapPush } from "../atlas.js";
import { homeLng } from "../globe.js";
import { SEA, across, cornersOf, locate as locateLeaf } from "./bintree.js";
import { X_TURN, kmPerUnitAt, toLat, toLng, toX, toY } from "./project.js";

// The straight way between two places of a way is asked of every so many kilometres along it.
const SIGHT_STEP_KM = 2;
// ...and pulled straight no more than so many places of the way ahead.
const SIGHT_AHEAD = 48;
// A way is looked for over this many leaves at most.
const LEAVES_MOST = 400000;

// The way overland from one place to another over a ground's tree (treeGround.js).
//   enter   (region) => false where the mover may not go
//   cost    (region) => how many times as long a kilometre of it counts (1)
//   least   the least that is of any region the way may go through (what is left of the way is guessed at that)
// Returns { points: [[lng, lat]...], km, leaves } (`leaves` the number looked at), or null where there is no way.
export const findTreeRoute = (ground, from, to, { enter = null, cost = null, least = 1 } = {}) => {
  const t = ground.tree();
  const v = new Float64Array(6);
  const leafOf = (lng, lat) => {
    const x = toX(homeLng(lng));
    return x >= X_TURN ? -1 : locateLeaf(t, x, toY(lat));
  };
  const weights = new Map();
  const weigh = (region) => {
    let known = weights.get(region);
    if (known === undefined) {
      known = region === SEA || (enter && enter(region) === false) ? Infinity : Math.max(1e-3, cost ? Number(cost(region)) || 1 : 1);
      weights.set(region, known);
    }
    return known;
  };
  const middles = new Map();
  const middleOf = (n) => {
    let known = middles.get(n);
    if (!known) {
      cornersOf(t, n, v);
      known = [(v[0] + v[2] + v[4]) / 3, (v[1] + v[3] + v[5]) / 3];
      middles.set(n, known);
    }
    return known;
  };
  // Kilometres between two places of the flat world, at their middle's scale.
  const kmApart = (ax, ay, bx, by) => {
    const [sx, sy] = kmPerUnitAt(toLat((ay + by) / 2));
    const dx = (bx - ax) * sx;
    const dy = (by - ay) * sy;
    return Math.sqrt(dx * dx + dy * dy);
  };
  const start = leafOf(Number(from.lng), Number(from.lat));
  const goal = leafOf(Number(to.lng), Number(to.lat));
  if (start < 0 || goal < 0 || weigh(t.reg[start]) === Infinity || weigh(t.reg[goal]) === Infinity) return null;
  const gx = toX(homeLng(Number(to.lng)));
  const gy = toY(Number(to.lat));
  const floor = Math.min(1, least);
  const best = new Map([[start, 0]]);
  const cameBy = new Map();
  const heap = [];
  const [sx0, sy0] = middleOf(start);
  heapPush(heap, kmApart(sx0, sy0, gx, gy) * floor, start);
  let looked = 0;
  let found = false;
  while (heap.length > 0 && looked < LEAVES_MOST) {
    const [, n] = heapPop(heap);
    looked += 1;
    if (n === goal) {
      found = true;
      break;
    }
    const so = best.get(n);
    const [ax, ay] = middleOf(n);
    for (let edge = 0; edge < 3; edge += 1) {
      const m = across(t, n, edge);
      if (m < 0) continue;
      const w = weigh(t.reg[m]);
      if (w === Infinity) continue;
      const [bx, by] = middleOf(m);
      const total = so + kmApart(ax, ay, bx, by) * (w + weigh(t.reg[n])) * 0.5;
      const known = best.get(m);
      if (known !== undefined && known <= total) continue;
      best.set(m, total);
      cameBy.set(m, n);
      heapPush(heap, total + kmApart(bx, by, gx, gy) * floor, m);
    }
  }
  if (!found) return null;
  const chain = [];
  for (let n = goal; n !== undefined; n = cameBy.get(n)) chain.push(n);
  chain.reverse();
  const places = [[toX(homeLng(Number(from.lng))), toY(Number(from.lat))], ...chain.slice(1, -1).map(middleOf), [gx, gy]];
  // Pulled straight: from each place, on to the farthest place ahead the straight way to which keeps to ground it may go
  // on and is no slower going than the way it replaces.
  const clear = (ax, ay, bx, by) => {
    const far = kmApart(ax, ay, bx, by);
    const steps = Math.max(1, Math.ceil(far / SIGHT_STEP_KM));
    for (let step = 1; step < steps; step += 1) {
      const n = locateLeaf(t, ax + ((bx - ax) * step) / steps, ay + ((by - ay) * step) / steps);
      if (n < 0 || weigh(t.reg[n]) === Infinity) return false;
    }
    return true;
  };
  const kept = [places[0]];
  let at = 0;
  while (at < places.length - 1) {
    let next = at + 1;
    for (let ahead = Math.min(places.length - 1, at + SIGHT_AHEAD); ahead > at + 1; ahead -= 1) {
      if (clear(places[at][0], places[at][1], places[ahead][0], places[ahead][1])) {
        next = ahead;
        break;
      }
    }
    kept.push(places[next]);
    at = next;
  }
  let km = 0;
  for (let leg = 0; leg + 1 < kept.length; leg += 1) km += kmApart(kept[leg][0], kept[leg][1], kept[leg + 1][0], kept[leg + 1][1]);
  return { points: kept.map(([x, y]) => [toLng(x), toLat(y)]), km, leaves: looked };
};
