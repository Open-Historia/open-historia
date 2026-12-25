import { diffGameDays, parseGameDate } from "./gameDates.js";
import { mapKm, mapOffset, mapStep } from "../../server/mapDistance.js";
import { currentMapMeasure } from "./mapMeasure.js";

/*! Open Historia — unit motion, reach & detection math © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Deterministic movement for map units — the reason a fleet sent to the
// Atlantic visibly crosses it over several turns instead of teleporting, and
// keeps working its station afterwards, without costing a single token.
//
// DELIBERATELY IMPORT-FREE. gameState.js pulls in assets.js, which imports
// maplibre-gl, so `node --test src/runtime/gameState.*.test.js` cannot even
// load without a full install. Keeping this file dependency-free (the same
// trick GameUI/eventFocus.js uses) means its tests run in a bare checkout.
// gameState.js re-exports haversineKm from here, so nothing else has to know.
// (What it imports is as bare: game dates, and the map's measure, server/mapDistance.js.)
//
// THE MAP'S MEASURE. A unit's distances follow the scenario's projection
// (server/mapDistance.js): kmOnMap, stepToward, patrolPoint and seaShareOf take
// a measure, by default the map being played (mapMeasure.js). On plain
// Mercator, which is nearly every map, they work exactly as they always did.

// ---- geometry --------------------------------------------------------------

const EARTH_RADIUS_KM = 6371;
const toRad = (deg) => (deg * Math.PI) / 180;
const toDeg = (rad) => (rad * 180) / Math.PI;

// Great-circle distance in km. Moved here from gameState.js (which now
// re-exports it) so the repo carries ONE haversine instead of the two it had —
// gameState's copy and unitCombat.js's `distanceKm` were the same function.
export const haversineKm = (lat1, lng1, lat2, lng2) => {
  const dLat = toRad((lat2 ?? 0) - (lat1 ?? 0));
  const dLng = toRad((lng2 ?? 0) - (lng1 ?? 0));
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1 ?? 0)) * Math.cos(toRad(lat2 ?? 0)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(s)));
};

// Kilometres between two stored places on the map being played (or on the
// map whose measure is given): the great circle on a world map, the straight
// line across a freeform sheet at its scale.
export const kmOnMap = (lat1, lng1, lat2, lng2, measure = currentMapMeasure()) => (
  !measure || measure.plain ? haversineKm(lat1, lng1, lat2, lng2) : mapKm(measure, lng1, lat1, lng2, lat2)
);

// Any longitude back into -180..180. A click on a world copy east or west of
// the date line (renderWorldCopies) comes in as e.g. 210.
// Arithmetic rather than a loop that steps by 360: a huge finite value from a
// save or the model would otherwise never finish.
export const wrapLng = (lng) => {
  if (lng >= -180 && lng <= 180) return lng;
  return ((((lng + 180) % 360) + 360) % 360) - 180;
};

const clampLat = (lat) => Math.max(-85, Math.min(85, lat));

// ---- seeded randomness -----------------------------------------------------

// xmur3, salvaged from the deleted unitCombat.js. Same string always yields the
// same uint32, which is what makes patrol drift reproducible across reloads.
export const hashSeed = (text) => {
  const str = String(text ?? "");
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i += 1) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
};

// ---- pace ------------------------------------------------------------------
//
// Two things are both called "a move", and they do not go at the same speed.
//
//   A REDEPLOYMENT is a formation being moved: marched along its own roads,
//   and since the railway carried by train, by road convoy and by ship. A
//   modern heavy division goes from Texas to Korea in about three weeks, and
//   across Germany by rail in two days.
//
//   An ADVANCE is a formation going forward against an enemy under its own
//   power, fighting or ready to, fed from behind. Thirty kilometres a day is a
//   good day for infantry in any century; fifty for armour.
//
// One table used to serve for both — infantry 40 km a day, armour 90, in a
// straight line. A 45-skip test (2026-10-09) showed what that did to a
// redeployment: a division ordered from Texas to Korea was 127 to 328 game
// days on the way, across Canada, the Arctic and Siberia, while the events of
// those months had it landed and fighting. So a move is now paced by what it
// is. It is an advance when the formation's posture is "assaulting", and a
// redeployment otherwise; and a redeployment is paced by how much of its way
// lies over water (`seaShare`, worked out where the map's shapes are to hand,
// AI/gameplay.js resolvePlacements), because before the railway a march and a
// voyage were very different speeds.
//
// Everything is km a day, sustained: loading, unloading, halts and weather
// are inside the figure, which is why a ship's is well under its speed
// through the water. Four eras, read off the game's own date: before 1500,
// 1500 to 1849 (sail and the musket), 1850 to 1944 (rail and steam), and from
// 1945. Garrisons are 0 because they are fixed by definition
// (buildMilitaryFeasibilityText already tells the model as much).
const ERA_STARTS = [1500, 1850, 1945];
// A formation going forward against an enemy. Before the tank, "armor" is the
// heavy cavalry of its day.
export const ADVANCE_KM_PER_DAY = {
  infantry: [18, 20, 20, 30],
  armor: [30, 35, 35, 50],
  artillery: [12, 15, 18, 30],
};
// A redeployment over land: the march, then the troop train, then rail and road.
export const OVERLAND_KM_PER_DAY = {
  infantry: [25, 28, 300, 500],
  armor: [40, 45, 300, 500],
  artillery: [18, 22, 300, 500],
};
// What crosses the sea goes at the pace of the scenario's merchant shipping (runtime/unitTypeSets.js `shipping.km`), and
// a ship or an aircraft at its own type's (a sea type's `pace`, an air type's `range` in a day): the caller says them
// (`sealift`, `pace`). Nothing of the sea or the air is read off the date. Told none, the plain merchant shipping's.
const PLAIN_SEALIFT_KM = 300;

// The formation is in contact with an enemy and goes at an advance's pace.
export const ADVANCING_POSTURES = new Set(["assaulting"]);

// Which of the four eras a game date is in. A scenario may say which outright
// (`era`, 0 to 3: warSettings.js eraSettingOf), as one with a calendar of its
// own must. Otherwise it is read off the date's year, which may have any number
// of digits ("45-03-01" is AD 45); a date that carries no year reads as the
// present, as it always has here.
export const eraOf = (gameDate, era = null) => {
  if (Number.isInteger(era) && era >= 0 && era <= 3) return era;
  const parsed = parseGameDate(gameDate);
  if (parsed) return ERA_STARTS.filter((start) => parsed.year >= start).length;
  const text = String(gameDate ?? "");
  const match = /(-?\d{3,4})/.exec(text);
  const bce = /BC|BCE/i.test(text);
  const year = match ? Number(match[1]) * (bce ? -1 : 1) : 2000;
  return ERA_STARTS.filter((start) => year >= start).length;
};

// The year a date's carriers, canals and fleets are read by (transports.js),
// kept within the era a scenario set where it set one: a war fought in its
// own calendar's middle ages has no steamships whatever its year says.
const ERA_YEARS = [1400, 1700, 1900, 2000];
export const yearInEra = (year, era = null) => {
  if (!Number.isInteger(era) || era < 0 || era > 3) return year;
  const least = era === 0 ? -Infinity : ERA_STARTS[era - 1];
  const most = era === 3 ? Infinity : ERA_STARTS[era] - 1;
  const value = Number.isFinite(year) ? year : ERA_YEARS[era];
  return value < least ? least : value > most ? most : value;
};

// Kept for whoever scales something else by the era (strike reach, supply).
export const eraSpeedFactor = (gameDate, era = null) => [0.35, 0.5, 0.75, 1][eraOf(gameDate, era)];

// How far a formation gets in a day.
//   posture      "assaulting" is an advance; anything else a redeployment.
//   seaShare     the part of the way that is over water, 0 to 1; null when
//                nobody worked it out (an order from an older save): a long
//                journey is then taken to be half by sea.
//   remainingKm  how far it still has to go, for that guess.
//   era          the era a scenario set (warSettings.js), or null
//   sealift      the km a day its scenario's shipping carries troops (unitTypeSets.js), or 0 for the plain
//   pace         a ship's or an aircraft's own km a day, from its type, or 0 for the sealift's
export const kmPerDay = (type, gameDate, { posture = "", seaShare = null, remainingKm = 0, era: setEra = null, sealift: shipping = 0, pace = 0 } = {}) => {
  const era = eraOf(gameDate, setEra);
  const bySea = Number(shipping) > 0 ? Number(shipping) : PLAIN_SEALIFT_KM;
  if (type === "garrison") return 0;
  if (type === "naval" || type === "air") return Number(pace) > 0 ? Number(pace) : bySea;
  const kind = Object.hasOwn(OVERLAND_KM_PER_DAY, type) ? type : "infantry";
  if (ADVANCING_POSTURES.has(String(posture ?? "").toLowerCase())) return ADVANCE_KM_PER_DAY[kind][era];
  const told = Number(seaShare);
  const share = seaShare !== null && seaShare !== undefined && Number.isFinite(told)
    ? Math.max(0, Math.min(1, told))
    : (Number(remainingKm) > 1500 ? 0.5 : 0);
  const overland = OVERLAND_KM_PER_DAY[kind][era];
  const sealift = bySea;
  // Each part of the way at its own pace: the days add, not the speeds.
  return Math.round(1 / ((1 - share) / overland + share / sealift));
};

export const maxTravelKm = (type, gameDate, days, options = {}) =>
  kmPerDay(type, gameDate, options) * Math.max(0, Number(days) || 0);

// The part of the great circle between two points that lies over water,
// 0 to 1, by `isLand([lng, lat])`. Sampled about every 150 km, the ends left
// out: a port is on land and its ship is not.
export const seaShareOf = (from, to, isLand, measure = currentMapMeasure()) => {
  if (typeof isLand !== "function") return null;
  const start = { lng: Number(from?.lng), lat: Number(from?.lat) };
  const end = { lng: Number(to?.lng), lat: Number(to?.lat) };
  if (![start.lng, start.lat, end.lng, end.lat].every(Number.isFinite)) return null;
  const distance = kmOnMap(start.lat, start.lng, end.lat, end.lng, measure);
  if (distance < 60) return 0;
  const steps = Math.max(6, Math.min(48, Math.round(distance / 150)));
  let water = 0;
  for (let index = 1; index < steps; index += 1) {
    const point = stepToward(start, end, (distance * index) / steps, measure);
    if (!isLand([point.lng, point.lat])) water += 1;
  }
  return Number((water / (steps - 1)).toFixed(2));
};

// What the model is told of all this, so an event does not land a division
// the map still shows at sea: the paces of this game's own era, in a line.
//   sealift  the km a day the scenario's shipping carries troops (unitTypeSets.js), or 0 for the plain
export const describeTravelPace = (gameDate, setEra = null, sealift = 0) => {
  const era = eraOf(gameDate, setEra);
  const overland = OVERLAND_KM_PER_DAY.infantry[era];
  const how = ["on the march", "on the march", "by rail", "by rail and road"][era];
  return `A formation that is redeployed covers about ${overland} km a day ${how} and about ${Number(sealift) > 0 ? Number(sealift) : PLAIN_SEALIFT_KM} by sea; `
    + "a fleet and an air wing go as their types say. "
    + `A formation advancing against an enemy (posture "assaulting") covers about ${ADVANCE_KM_PER_DAY.infantry[era]} km a day on foot `
    + `and ${ADVANCE_KM_PER_DAY.armor[era]} ${era >= 2 ? "with armour" : "mounted"}. `
    + "The engine moves each formation at that pace, and goes on moving it on later turns until it arrives: an event says a formation HAS ARRIVED only when the days since its order allow it, and otherwise that it is on its way.";
};

// Whole days between two YYYY-MM-DD dates, or null when either side is not a
// plain Gregorian date ("1200 BCE", "Third Age 3019"). null means "do not clamp":
// a fantasy or ancient scenario must never freeze because its dates don't parse.
export const daysBetweenDates = (from, to) => {
  const days = diffGameDays(from, to);
  return days === null ? null : Math.max(0, days);
};

// ---- movement --------------------------------------------------------------

// Step `from` toward `to` by at most maxKm along the great circle.
//
// This SLERPs rather than lerping the coordinates. Interpolating longitude
// linearly tears at the antimeridian: a fleet ordered Yokosuka -> San Diego
// would track backwards across Eurasia instead of over the Pacific.
// A place as [lng, lat], or null where either is missing or no number (null, "", NaN).
const pointOf = (place) => {
  const read = (value) => (typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : NaN);
  const lng = read(place?.lng);
  const lat = read(place?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
};

export const stepToward = (from, to, maxKm, measure = currentMapMeasure()) => {
  // A place that is not one is no lng 0, lat 0: a unit with nowhere to go
  // stays where it stands, its journey done; one that stood nowhere is put
  // where it was going. Both used to be read as 0, 0, so a standing order that
  // had lost its place carried its unit to the equator in the middle of the
  // ocean (a player's report, 2026-11-09).
  const start = pointOf(from);
  const end = pointOf(to);
  if (!end) return { lng: start ? wrapLng(start[0]) : NaN, lat: start ? clampLat(start[1]) : NaN, arrived: true, remainingKm: 0 };
  if (!start) return { lng: wrapLng(end[0]), lat: clampLat(end[1]), arrived: true, remainingKm: 0 };
  // A map that is not plain Mercator steps by its own measure (server/mapDistance.js).
  if (measure && !measure.plain) return mapStep(measure, from, to, maxKm);
  const [fromLng, fromLat] = start;
  const [toLng, toLat] = end;

  const distance = haversineKm(fromLat, fromLng, toLat, toLng);
  if (distance <= 0) {
    return { lng: wrapLng(toLng), lat: clampLat(toLat), arrived: true, remainingKm: 0 };
  }
  const budget = Math.max(0, Number(maxKm) || 0);
  if (budget <= 0) {
    return { lng: wrapLng(fromLng), lat: clampLat(fromLat), arrived: false, remainingKm: distance };
  }
  if (budget >= distance) {
    return { lng: wrapLng(toLng), lat: clampLat(toLat), arrived: true, remainingKm: 0 };
  }

  const omega = distance / EARTH_RADIUS_KM;
  const sinOmega = Math.sin(omega);
  const t = budget / distance;

  const unit = (lat, lng) => {
    const phi = toRad(lat);
    const lambda = toRad(lng);
    return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
  };
  const a = unit(fromLat, fromLng);
  const b = unit(toLat, toLng);

  // Guard the antipodal case: sin(omega) -> 0 makes the slerp weights blow up.
  const wa = sinOmega === 0 ? 1 - t : Math.sin((1 - t) * omega) / sinOmega;
  const wb = sinOmega === 0 ? t : Math.sin(t * omega) / sinOmega;

  const x = a[0] * wa + b[0] * wb;
  const y = a[1] * wa + b[1] * wb;
  const z = a[2] * wa + b[2] * wb;

  return {
    lng: wrapLng(toDeg(Math.atan2(y, x))),
    lat: clampLat(toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)))),
    arrived: false,
    remainingKm: distance - budget,
  };
};

// ---- patrol ----------------------------------------------------------------

// How wide a station each type works when the model says posture "patrol" and
// names no radius of its own.
export const DEFAULT_PATROL_RADIUS_KM = {
  garrison: 0,
  artillery: 25,
  infantry: 40,
  armor: 60,
  naval: 250,
  air: 300,
};

// A point on the unit's station, derived purely from the seed. Same seed always
// gives the same point, so re-reading world.json never jitters the map and the
// staged event reveal reproduces a patrol exactly. Callers seed with
// `${unit.id}|${round}|${tick}` so the position changes per turn and per idle
// pulse, but never at random. `turn`: eighths of a circle added to the
// bearing, for a caller looking round the ring for a point on its unit's own
// ground (gameState.js patrolPointOnItsGround): seeds that differ by a suffix
// hash to nearly the same bearing, so they cannot do that.
export const patrolPoint = (station, radiusKm, seed, { turn = 0, measure = currentMapMeasure() } = {}) => {
  const centreLat = Number(station?.lat) || 0;
  const centreLng = Number(station?.lng) || 0;
  const radius = Math.max(0, Number(radiusKm) || 0);
  if (radius <= 0) {
    return { lng: wrapLng(centreLng), lat: clampLat(centreLat) };
  }

  const hash = hashSeed(seed);
  const bearing = ((hash % 3600) / 3600 + (Number(turn) || 0) / 8) * Math.PI * 2;
  // Bias outward (0.55..1.0 of the radius) so a patrol reads as working its
  // station rather than loitering on top of the centre point.
  const spread = 0.55 + ((Math.floor(hash / 3600) % 1000) / 1000) * 0.45;
  // A map that is not plain Mercator puts the point by its own measure.
  if (measure && !measure.plain) {
    const [lng, lat] = mapOffset(measure, centreLng, centreLat, (bearing * 180) / Math.PI, radius * spread);
    return { lng: measure.flat ? lng : wrapLng(lng), lat: clampLat(lat) };
  }

  // Great-circle destination from (centre, bearing, distance). Offsetting the
  // degrees flat-earth style instead looks fine near the equator but overshoots
  // badly at high latitude — an Arctic station would smear its patrol hundreds
  // of km past the radius — so do the spherical trig and be exactly on station.
  const delta = (radius * spread) / EARTH_RADIUS_KM;
  const phi1 = toRad(centreLat);
  const lambda1 = toRad(centreLng);
  const phi2 = Math.asin(
    Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(bearing),
  );
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2),
    );

  return { lng: wrapLng(toDeg(lambda2)), lat: clampLat(toDeg(phi2)) };
};
