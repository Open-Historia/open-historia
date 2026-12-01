/*! Open Historia — forces: a place drawn over the water brought ashore © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A way, a line or a formation drawn in the war room by hand runs over the
// water as readily as over land: a bay crossed on the way to the far shore, the
// end of a line dragged a little past a coast. A formation sent to a place in
// the sea had no way there (march.js finds none to a place in no region): it
// stood where it was, its order stopped, or, where others of it got to their
// places, under way for ever.
//
// So a place an order sends a formation to is taken where it is on land, and
// otherwise at the nearest land within ASHORE_KM of it: looked for on rings round
// it, ASHORE_STEP_KM apart, at ASHORE_BEARINGS bearings each, the nearest ring
// first and on each the bearing nearest north first, clockwise. With no land that
// near it is no place to go: null.
//
// Pure, the same on every machine, and runs in bare node.

import { cosine, offsetBy, sine } from "./globe.js";

export const ASHORE_KM = 60;
const ASHORE_STEP_KM = 2;
const ASHORE_BEARINGS = 16;
const TURN = 2 * 3.141592653589793;

// The place itself where it is on land, else the nearest land within ASHORE_KM of it ([lng, lat]), else null.
// `kept`: a Map the answers are kept in by place (a run's, for its mornings).
export const ashore = (atlas, place, kept = null) => {
  if (!Array.isArray(place) || !Number.isFinite(place[0]) || !Number.isFinite(place[1])) return null;
  if (atlas.regionAt(place[0], place[1]) >= 0) return place;
  const key = `${place[0]}|${place[1]}`;
  if (kept?.has(key)) return kept.get(key);
  let found = null;
  for (let km = ASHORE_STEP_KM; km <= ASHORE_KM && !found; km += ASHORE_STEP_KM) {
    for (let at = 0; at < ASHORE_BEARINGS; at += 1) {
      const turn = (at * TURN) / ASHORE_BEARINGS;
      const tried = offsetBy(place[0], place[1], km * sine(turn), km * cosine(turn), atlas.measure);
      if (atlas.regionAt(tried[0], tried[1]) < 0) continue;
      found = tried;
      break;
    }
  }
  kept?.set(key, found);
  return found;
};

// A way drawn as the war room sends it: each place on it ashore, those at sea with no land near dropped, and the end
// ashore. null where the end has no land near it.
export const wayAshore = (atlas, way) => {
  const points = Array.isArray(way) ? way : [];
  if (points.length === 0) return null;
  const end = ashore(atlas, points[points.length - 1]);
  if (!end) return null;
  const kept = [];
  for (const point of points.slice(0, -1)) {
    const place = ashore(atlas, point);
    const last = kept[kept.length - 1];
    if (place && !(last && last[0] === place[0] && last[1] === place[1])) kept.push(place);
  }
  return [...kept, end];
};
