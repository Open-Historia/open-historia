// Where the 3D buildings are brought down (BuildingLayers.jsx): the world's ruins as the fork's
// Map#setFillExtrusionDamage takes them, as they stand on the game's date.
//
// Pure but for the map's measure (strikeScene.js placeFrom): the place finder is handed in.

import { damageOf, ruinDamage, ruinHits, shareDownOn, FIGHTING } from "../../runtime/ruins.js";
import { fliesAsAircraft } from "../../runtime/strikes.js";
import { salvoOf } from "./strikeScene.js";

// Missiles and beams come down apart, each where the map's strike shows it (strikeScene.js): a
// crater for each of those seen, the strike's hits shared among them. An aircraft's bombs (a
// bombing run's scatter, a nuclear bomber's one bomb) stay one place.
const comesDownApart = (weapon) => Boolean(weapon) && weapon !== FIGHTING && !fliesAsAircraft(weapon);

const craters = (ruin, at, hits) => {
  const count = Math.max(hits, Number(ruin.count) || 0);
  const salvo = salvoOf({ id: ruin.id, weapon: ruin.weapon, count, down: count - hits }, at);
  const landed = [];
  for (let index = 0; index < salvo.shown; index += 1) if (!salvo.lost.has(index)) landed.push(salvo.lands(index));
  const each = landed.length ? damageOf({ weapon: ruin.weapon, count: hits / landed.length }) : null;
  return each ? landed.map((lands) => ({ lands, damage: each })) : [];
};

// [{ lng, lat, radius, share, soft?, edge? }], each sized as runtime/ruins.js ruinDamage says now; soft
// ones fade from the middle (ground fighting's, a gradient away from the front, and a bombing run's),
// those with an edge only over that share of their radius (a strike's circle).
// strikeHits(id): the hits of a strike still in the world, for a ruin kept before ruins kept theirs.
// A ruin kept by name alone is looked for with findPlace(name) -> [lng, lat] or null.
export const ruinPlaces = (ruins, gameDate, findPlace, strikeHits = null) => {
  const places = [];
  for (const ruin of Array.isArray(ruins) ? ruins : []) {
    const damage = ruinDamage(ruin, strikeHits);
    if (shareDownOn({ ...ruin, share: damage.share }, gameDate) <= 0.02 || !(damage.radiusM > 0)) continue;
    const at = Number.isFinite(ruin.lng) && Number.isFinite(ruin.lat) ? [ruin.lng, ruin.lat] : findPlace?.(ruin.name) ?? null;
    if (!at) continue;
    const hits = ruinHits(ruin, strikeHits);
    const parts = hits > 0 && comesDownApart(ruin.weapon) ? craters(ruin, at, hits) : [{ lands: at, damage }];
    for (const { lands, damage: part } of parts) {
      const share = shareDownOn({ ...ruin, share: part.share }, gameDate);
      if (share <= 0.02) continue;
      places.push({ lng: lands[0], lat: lands[1], radius: part.radiusM, share, ...(part.soft ? { soft: true } : null), ...(part.edge > 0 ? { edge: part.edge } : null) });
    }
  }
  return places;
};
