// Ruins: where strikes brought buildings down, kept in the world as `ruins` after the strikes
// themselves are let go (runtime/strikes.js), and drawn by the 3D buildings (Map/BuildingLayers.jsx).
//
//   { id, round, date, weapon, name, lng, lat, radiusM, share, base? }
//
//   radiusM  how far from the place the damage reaches, in metres
//   share    of the buildings at the centre, how many are down (0..1); fewer toward the edge
//   hits     a strike's: how many got through; the map sizes the ruin from it and the weapon
//            (damageOf), so damage retuned reaches games already played
//   count    a strike's: how many were sent, so the map knows which of those seen were shot down
//            and leaves a crater where each of the rest came down (Map/ruinPlaces.js)
//   spreadKm a bombing run's, when it was given one
//   base     ground fighting only (weapon "fighting"): what was down there before its round's
//            fighting, so a turn applied again is not counted twice
//
// Ground fighting (fronts/fightingRuins.js) keeps one ruin a cell, worn down further each turn it is fought over.
//
// A city is rebuilt over the years after (REBUILD_YEARS): the share falls with the game's date.
// A place the turn could not find is kept by its name, and the map looks for it, as for a strike.
//
// Pure. Loads in plain Node.

import { parseGameDate } from "./gameDates.js";
import { isBeam, isNuclear, normalizeStrikes } from "./strikes.js";

export const RUINS_KEPT_MOST = 200;
// Ground fighting's, kept apart so a long front does not push out the strikes': enough for a
// game's fronts all at once (seven of a modern-day game came to about 960 blocks), some 170 KB.
export const FIGHTING_RUINS_KEPT_MOST = 1200;
export const FIGHTING = "fighting";
// The most a cell's fighting brings down, turn after turn.
const FIGHTING_SHARE_MOST = 0.8;
// How much a nuclear strike brings down, as a share of its centre with its reach fading from halfway
// out (damageOf): less than missiles', over far wider ground.
const NUCLEAR_SHARE = 0.64;
// The most of a missile strike's centre, so reckoned (fading from the middle), however many get through.
const MISSILE_SHARE_MOST = 0.95;
// A strike's ruin as drawn: this share of its middle down, fading only over this outer share of its
// radius, a circle with a sharp rim (the fork's damage map `edge`).
const CIRCLE_SHARE = 0.95;
export const CIRCLE_EDGE = 0.3;
// Years until a place is standing again.
export const REBUILD_YEARS = Object.freeze({ nuclear: 20, other: 6 });

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

const hitsOf = (strike) => Math.max(0, (Number(strike?.count) || 0) - (Number(strike?.down) || 0));

// Of a place's area, the share brought down with all of its centre down and fading over `edge` of
// its radius (a smoothstep, as the fork's damage map fades).
export const downIn = (edge) => (1 - edge) ** 2 + edge * (1 - edge) + 0.3 * edge ** 2;
// The buildings a place fading over `edge` brings down, gathered into a strike's circle.
const asCircle = (radiusM, share, edge) => {
  const middle = Math.max(share, CIRCLE_SHARE);
  return { radiusM: radiusM * Math.sqrt((share * downIn(edge)) / (middle * downIn(CIRCLE_EDGE))), share: middle, edge: CIRCLE_EDGE };
};

// How far one strike's damage reaches and how much of the centre it brings down, by its weapon
// and how many got through. Many hits on one place cover more ground, not the same ground harder.
// How many buildings each brings down is reckoned as a share of a centre fading out over its reach
// (a missile's from the middle, a nuclear strike's and a beam's from halfway), then drawn as a
// circle bringing down as many: nearly all of its middle, and few past its rim.
// A bombing run's stays `soft`: worst at the middle and thinning all the way out, as its bombs scatter
// (Map/strikeScene.js, up to 24 km).
export const damageOf = (strike) => {
  const hits = hitsOf(strike);
  if (hits <= 0) return null;
  const root = Math.sqrt(hits);
  if (isNuclear(strike.weapon)) return asCircle(Math.min(30000, 6000 * root), NUCLEAR_SHARE, 0.5);
  if (isBeam(strike.weapon)) return asCircle(Math.min(7000, 1500 * root), 1, 0.5);
  if (strike.weapon === "bombing run") {
    const spread = Number(strike.spreadKm) > 0 ? strike.spreadKm * 1000 : 1500 * root;
    return { radiusM: Math.min(24000, spread), share: Math.min(0.8, 0.3 + 0.05 * root), soft: true };
  }
  return asCircle(Math.min(9000, 1000 * root), Math.min(MISSILE_SHARE_MOST, 0.686 + 0.1176 * root), 1);
};

// A strike's ruin as the map draws it: sized from its hits, those of its strike (still in the
// world's strikes, by id) for one kept before hits were.
// How many of a strike's got through: kept with its ruin, or its strike's for one kept before.
export const ruinHits = (ruin, strikeHits = null) => (Number(ruin?.hits) > 0 ? Number(ruin.hits) : ruin?.weapon === FIGHTING ? 0 : strikeHits?.(ruin?.id) ?? 0);

export const ruinDamage = (ruin, strikeHits = null) => {
  if (ruin?.weapon === FIGHTING) return { radiusM: ruin.radiusM, share: ruin.share, soft: true };
  const hits = ruinHits(ruin, strikeHits);
  const damage = hits > 0 ? damageOf({ weapon: ruin.weapon, count: hits, spreadKm: ruin.spreadKm }) : null;
  return damage ?? { radiusM: ruin?.radiusM, share: ruin?.share };
};

const decimalYear = (value) => {
  const date = parseGameDate(value);
  return date ? date.year + (date.month - 1) / 12 + (date.day - 1) / 365 : null;
};

// How much of a ruin's centre is still down on a game date: all of it at first, none once rebuilt.
export const shareDownOn = (ruin, gameDate) => {
  const since = decimalYear(ruin?.date);
  const now = decimalYear(gameDate);
  const years = since === null || now === null ? 0 : Math.max(0, now - since);
  const rebuild = isNuclear(ruin?.weapon) ? REBUILD_YEARS.nuclear : REBUILD_YEARS.other;
  return clamp((Number(ruin?.share) || 0) * (1 - years / rebuild), 0, 1);
};

export const normalizeRuin = (entry) => {
  if (!entry || typeof entry !== "object") return null;
  const id = clean(entry.id, 40);
  const name = clean(entry.name);
  const lng = Number(entry.lng);
  const lat = Number(entry.lat);
  const placed = entry.lng !== null && entry.lat !== null && Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90;
  const radiusM = Number(entry.radiusM);
  const share = Number(entry.share);
  if (!id || (!name && !placed) || !(radiusM > 0) || !(share > 0)) return null;
  return {
    id,
    round: Math.max(0, Math.round(Number(entry.round) || 0)),
    date: clean(entry.date, 40),
    weapon: clean(entry.weapon, 40),
    name,
    lng: placed ? Math.round(lng * 10000) / 10000 : null,
    lat: placed ? Math.round(lat * 10000) / 10000 : null,
    radiusM: Math.round(clamp(radiusM, 1, 30000)),
    share: Math.round(clamp(share, 0, 1) * 100) / 100,
    ...(Number(entry.hits) > 0 ? { hits: Math.min(100000, Math.round(Number(entry.hits))) } : null),
    ...(Number(entry.count) > 0 ? { count: Math.min(100000, Math.round(Number(entry.count))) } : null),
    ...(Number(entry.spreadKm) > 0 ? { spreadKm: Math.min(200, Math.round(Number(entry.spreadKm) * 10) / 10) } : null),
    ...(Number(entry.base) > 0 ? { base: Math.round(clamp(Number(entry.base), 0, 1) * 100) / 100 } : null),
  };
};

export const normalizeRuins = (value) => {
  const kept = [];
  const seen = new Set();
  for (const entry of list(value)) {
    const ruin = normalizeRuin(entry);
    if (!ruin || seen.has(ruin.id)) continue;
    seen.add(ruin.id);
    kept.push(ruin);
  }
  // Of ground fighting's, those fought over latest are kept, then the worst hit.
  const fighting = kept.filter((ruin) => ruin.weapon === FIGHTING);
  const worst = fighting.length > FIGHTING_RUINS_KEPT_MOST
    ? new Set([...fighting].sort((a, b) => b.round - a.round || b.share - a.share).slice(0, FIGHTING_RUINS_KEPT_MOST))
    : null;
  const strikes = kept.filter((ruin) => ruin.weapon !== FIGHTING);
  return [...strikes.slice(-RUINS_KEPT_MOST), ...(worst ? fighting.filter((ruin) => worst.has(ruin)) : fighting)];
};

// The world's ruins after a turn: those still not rebuilt, and those its strikes and ground
// fighting (fronts/fightingRuins.js fightingDamage) left. A turn applied again replaces its own.
export const withTurnRuins = (before, strikes, { round, gameDate, fighting = [] } = {}) => {
  const turn = Math.max(0, Math.round(Number(round) || 0));
  const kept = normalizeRuins(before);
  // A fought-over cell's ruin, as it stood before this turn's fighting.
  const priorOf = new Map();
  for (const ruin of kept) {
    if (ruin.weapon !== FIGHTING) continue;
    priorOf.set(ruin.id, ruin.round === turn ? (ruin.base ?? 0) : shareDownOn(ruin, gameDate));
  }
  const fought = list(fighting).map((cell) => {
    const hit = clamp(Number(cell?.hit) || 0, 0, 1);
    if (!cell?.id || !(hit > 0)) return null;
    const prior = priorOf.get(cell.id) ?? 0;
    const share = Math.min(FIGHTING_SHARE_MOST, 1 - (1 - prior) * (1 - hit));
    return { id: cell.id, round: turn, date: gameDate, weapon: FIGHTING, name: cell.name, lng: cell.lng, lat: cell.lat, radiusM: cell.radiusM, share: Math.max(share, prior), base: prior };
  }).filter(Boolean);
  const foughtIds = new Set(fought.map((ruin) => ruin.id));
  const earlier = kept.filter((ruin) => !foughtIds.has(ruin.id) && ruin.round !== turn && shareDownOn(ruin, gameDate) > 0.02);
  // A cell this turn's fighting left alone, kept as its last fighting left it.
  const untouched = kept.filter((ruin) => ruin.weapon === FIGHTING && !foughtIds.has(ruin.id) && ruin.round === turn && (ruin.base ?? 0) > 0.02)
    .map((ruin) => ({ ...ruin, share: ruin.base }));
  const fresh = normalizeStrikes(strikes).map((strike) => {
    const damage = damageOf(strike);
    if (!damage) return null;
    return { id: strike.id, round: turn, date: strike.date || gameDate, weapon: strike.weapon, name: strike.to?.name, lng: strike.to?.lng, lat: strike.to?.lat, radiusM: damage.radiusM, share: damage.share, hits: hitsOf(strike), count: strike.count, spreadKm: strike.spreadKm };
  });
  return normalizeRuins([...earlier, ...untouched, ...fresh, ...fought]);
};
