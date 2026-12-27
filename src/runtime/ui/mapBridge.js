/*! Open Historia — the game's map, as the mods' sprites are told of it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A mod's sprite may be on the map (language/stageEngine.js): the engine asks
// "where on the screen is this latitude, longitude and altitude, and is it to
// be seen?", and this answers from the live MapLibre map. The map's own
// component hands the map in (Game/Map/ModMapLayers.jsx registerModMap); the
// sprites' layer (Game/GameUI/programs/SpriteLayer.jsx) makes the `map` object
// an engine takes with createMapBridge(). With no map registered every answer
// is "nowhere", and a sprite on the map is simply not drawn.
//
// FLAT MAP. The place is the map's own projection of it (map.project), of the
// copy of the world nearest the middle of the view. Altitude shows nothing.
//
// GLOBE. The ground's place is again the map's own. Altitude is drawn eased (drawnAltitudeKm). Altitude is worked out
// from a model of the map's camera, because MapLibre has no call for a point
// above the ground:
//
//   - the Earth is a sphere of radius 1; in pixels its radius is
//     worldSize / 2π / cos(latitude of the view's middle), which is the size
//     MapLibre draws its globe at;
//   - the camera looks at the ground in the middle of the view from
//     cameraToCenterDistance pixels away, tilted by the pitch and turned by the
//     bearing, with the map's field of view;
//   - a place at altitude a is the point (1 + a / 6371) along its own radius,
//     put through that camera (plain perspective);
//   - it is hidden when the straight line from the camera to it passes
//     through the sphere: so a place on the ground is hidden past the horizon,
//     and one high up is seen further round, above the limb.
//
// What is drawn is the map's own point for the ground plus the model's step
// from the ground to the altitude, so a sprite at altitude 0 sits exactly
// where the map draws that place; if the map's point and the model's ever
// disagree by much (a projection in between two, a point the map will not
// place) the model's alone is used. The limits: the Earth is taken as a
// sphere (no flattening, no terrain height), the camera's roll is not
// modelled, and while the map is changing between globe and flat (it does so
// by itself far zoomed in) whichever it is nearer to is used.
//
// Also here: the drawings a mod makes on the map (lines along great circles,
// circles, tinted regions) as the GeoJSON the map draws, kept per mod; the
// camera's moves; and where the sprites on the map are put in the page (a box
// inside the map's own, so they lie over the map and under the interface).
//
// The projection and the drawings are pure and load in plain Node; only
// createMapBridge and the host box touch a page.

import { projectionOf } from "../mapProjection.js";
import { EARTH_KM, alongGreatCircle, greatCircleKm, normalLatitude, normalLongitude } from "../language/stageEngine.js";

const rad = (degrees) => (degrees * Math.PI) / 180;
const deg = (radians) => (radians * 180) / Math.PI;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mix = (a, p, b, q) => [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q];
const unit = (lat, lon) => [Math.cos(rad(lat)) * Math.cos(rad(lon)), Math.cos(rad(lat)) * Math.sin(rad(lon)), Math.sin(rad(lat))];
const finite = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

// --- the globe's camera ---------------------------------------------------------------

/**
 * The camera of a globe map. `lat`, `lon`: the ground in the middle of the view; `pitch`, `bearing`,
 * `fov` in degrees; `height`: the view's height in pixels; `worldSize`: 512 × 2^zoom;
 * `focal`: the camera's distance from that ground in pixels (worked out from the field of view when absent).
 */
export const globeView = ({ lat = 0, lon = 0, pitch = 0, bearing = 0, fov = 36.87, height = 720, worldSize = 512, focal = 0 } = {}) => {
  const radiusPx = worldSize / (2 * Math.PI) / Math.max(0.01, Math.cos(rad(lat)));
  const reach = focal > 0 ? focal : height / 2 / Math.tan(rad(fov) / 2);
  const up = unit(lat, lon);
  const east = [-Math.sin(rad(lon)), Math.cos(rad(lon)), 0];
  const north = [-Math.sin(rad(lat)) * Math.cos(rad(lon)), -Math.sin(rad(lat)) * Math.sin(rad(lon)), Math.cos(rad(lat))];
  // The way that is up the screen along the ground, and the way that is right.
  const ahead = mix(north, Math.cos(rad(bearing)), east, Math.sin(rad(bearing)));
  const right = mix(east, Math.cos(rad(bearing)), north, -Math.sin(rad(bearing)));
  const distance = reach / radiusPx;
  const back = mix(up, Math.cos(rad(pitch)), ahead, -Math.sin(rad(pitch)));
  return {
    radiusPx,
    focal: reach,
    eye: [up[0] + back[0] * distance, up[1] + back[1] * distance, up[2] + back[2] * distance],
    forward: [-back[0], -back[1], -back[2]],
    right,
    top: mix(ahead, Math.cos(rad(pitch)), up, Math.sin(rad(pitch))),
  };
};

// A place through that camera: { x, y } in pixels from the middle of the view (x right, y UP), and
// whether it is to be seen (in front of the camera, and the Earth not in the way).
export const projectOnGlobe = (view, lat, lon, altitudeKm = 0) => {
  const r = 1 + Math.max(0, finite(altitudeKm)) / EARTH_KM;
  const place = unit(lat, lon);
  const v = [place[0] * r - view.eye[0], place[1] * r - view.eye[1], place[2] * r - view.eye[2]];
  const depth = dot(v, view.forward);
  if (!(depth > 1e-9)) return { x: 0, y: 0, visible: false };
  const x = (view.focal * dot(v, view.right)) / depth;
  const y = (view.focal * dot(v, view.top)) / depth;
  // Where the line from the eye to the place first meets the sphere: before the place, it is hidden.
  const a = dot(v, v);
  const b = 2 * dot(view.eye, v);
  const c = dot(view.eye, view.eye) - 1;
  const disc = b * b - 4 * a * c;
  const hidden = disc > 0 && (-b - Math.sqrt(disc)) / (2 * a) > 0 && (-b - Math.sqrt(disc)) / (2 * a) < 1 - 1e-6;
  return { x, y, visible: !hidden };
};

// How high a place at an altitude is DRAWN over the globe, in km. MapLibre's camera is close: at
// zoom 3.5 it is about 7,500 km over the ground, so a true height would put a satellite of 9,000 km
// behind the camera, and one of 2,000 km half a screen off its place. Drawn height is the true one
// eased towards a ceiling of a quarter of the Earth's radius (about 1,600 km): low orbits keep about
// their true height, every higher one is drawn a little higher than the one below it (their order
// is kept), and none is ever drawn past the ceiling. Scripts still read the true altitude.
export const DRAWN_CEILING_KM = EARTH_KM / 4;
export const drawnAltitudeKm = (km) => {
  const real = Math.max(0, finite(km));
  return (DRAWN_CEILING_KM * real) / (real + DRAWN_CEILING_KM);
};

// --- drawings as the map draws them ---------------------------------------------------

// Longitudes followed from one point to the next, so a line over the date line is one line.
const followed = (points) => {
  let before = null;
  return points.map(([lon, lat]) => {
    const next = before === null ? lon : lon - Math.round((lon - before) / 360) * 360;
    before = next;
    return [Math.round(next * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];
  });
};
// The points of the short way from one place to another: enough of them to bend on the globe.
export const greatCircleLine = (from, to) => {
  const km = greatCircleKm(from, to);
  const steps = Math.max(1, Math.min(128, Math.ceil(km / 150)));
  return followed(Array.from({ length: steps + 1 }, (_, at) => {
    const place = at === 0 ? from : at === steps ? to : alongGreatCircle(from, to, at / steps);
    return [place.lon, place.lat];
  }));
};
// The ring `km` from a place, every five degrees round it.
export const circleRing = (at, km) => {
  const angle = Math.min(Math.PI - 0.001, km / EARTH_KM);
  const lat1 = rad(at.lat);
  const points = [];
  for (let bearing = 0; bearing <= 360; bearing += 5) {
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angle) + Math.cos(lat1) * Math.sin(angle) * Math.cos(rad(bearing)));
    const lon2 = rad(at.lon) + Math.atan2(Math.sin(rad(bearing)) * Math.sin(angle) * Math.cos(lat1), Math.cos(angle) - Math.sin(lat1) * Math.sin(lat2));
    points.push([deg(lon2), deg(lat2)]);
  }
  const ring = followed(points);
  ring[ring.length - 1] = ring[0];
  return ring;
};
// The lines and circles of every mod's drawings (snapshot().drawings), as one collection of features.
export const drawingFeatures = (byMod) => {
  const features = [];
  for (const [mod, drawings] of byMod) {
    for (const drawing of drawings ?? []) {
      if (drawing.kind === "line") features.push({ type: "Feature", properties: { mod, colour: drawing.colour, width: drawing.width }, geometry: { type: "LineString", coordinates: greatCircleLine(drawing.from, drawing.to) } });
      if (drawing.kind === "circle") features.push({ type: "Feature", properties: { mod, colour: drawing.colour, width: 2 }, geometry: { type: "Polygon", coordinates: [circleRing(drawing.at, drawing.km)] } });
    }
  }
  return { type: "FeatureCollection", features };
};
// The regions every mod's drawings tint: [[colour, [region id]]], a region tinted once (the later mod's
// colour, and within a mod a region's own colour over its country's). `idsOf(kind, name)`: the ids of the
// region so named, or of the regions the country so named holds now.
export const paintedRegions = (byMod, idsOf) => {
  const colourOf = new Map();
  for (const drawings of byMod.values()) {
    for (const kind of ["country", "region"]) {
      for (const drawing of drawings ?? []) {
        if (drawing.kind !== kind) continue;
        for (const id of idsOf(kind, drawing.name) ?? []) colourOf.set(String(id), drawing.colour);
      }
    }
  }
  const byColour = new Map();
  for (const [id, colour] of colourOf) byColour.set(colour, [...(byColour.get(colour) ?? []), id]);
  return [...byColour.entries()].map(([colour, ids]) => [colour, ids.sort()]);
};

// --- the live map ---------------------------------------------------------------------

let live = null;
let host = null;
const defaultClock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
// Whether the player has the map in hand now (dragging, zooming, turning it): no mod moves the camera then.
let playerMoving = false;
// When the player last touched the map (a press, a drag, the wheel, a pinch, a move of theirs, its
// glide after a fling), by the registered map's clock.
let playerTouchedAt = -Infinity;
// Whether a move of the camera the game itself began (search's "go to", a jump to an event) is under
// way: no mod cuts it off.
let gameMoving = false;
// The map's events that begin a move of the player's own when they come from an event of the page
// (the move lasts until the map stands still), and those that are only a touch of it (a press, a
// wheel turn: a press with no drag never ends in a stand-still).
const GRAB_EVENTS = ["dragstart", "zoomstart", "rotatestart", "pitchstart"];
const TOUCH_EVENTS = ["mousedown", "touchstart", "wheel"];
export const playerMovingMap = () => playerMoving;
// The least time between two moves of the camera by one mod (lookAt, flyTo), in milliseconds.
export const CAMERA_GAP_MS = 500;
// How long after the player's last touch of the map no mod moves the camera, in milliseconds:
// counted from the player's last input (not from the map standing still), so a script that looks
// somewhere forever cannot snap the view back as soon as the player lets go.
export const PLAYER_QUIET_MS = 4000;
const mapListeners = new Set();
const moveListeners = new Set();
const clickListeners = new Set();
const drawingListeners = new Set();
let drawingsByMod = new Map();
const tell = (listeners, ...args) => {
  for (const listener of [...listeners]) {
    try {
      listener(...args);
    } catch { /* one listener's trouble is not the others' */ }
  }
};
const subscribeTo = (listeners) => (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// The map came, or went.
export const subscribeModMap = subscribeTo(mapListeners);
// The map moved (panned, zoomed, turned, resized): the sprites on it are to be placed again.
export const subscribeMapMoves = subscribeTo(moveListeners);
// The player clicked the map: ({ lat, lon, country, region }).
export const subscribeMapClicks = subscribeTo(clickListeners);
// A mod's drawings changed.
export const subscribeModDrawings = subscribeTo(drawingListeners);
export const liveModMap = () => live?.map ?? null;
export const modDrawings = () => drawingsByMod;
// What one mod has drawn now ([] takes it all away).
export const setModDrawings = (modId, drawings) => {
  const next = new Map(drawingsByMod);
  if (Array.isArray(drawings) && drawings.length) next.set(String(modId), drawings);
  else if (!next.delete(String(modId))) return;
  drawingsByMod = next;
  tell(drawingListeners);
};

/**
 * The game's map is here. `map`: the MapLibre map; `whatIsAt(point)`: the names of the country and the
 * region under a point of the map ({ country, region }, "" over the sea). Returns the call that takes it away.
 */
export const registerModMap = (map, { whatIsAt = null, clock = defaultClock } = {}) => {
  const entry = { map, whatIsAt, clock };
  // The player's own hand on the map (a press, a drag, a wheel or a pinch: what comes from an event
  // of the page), until the map stands still again, and PLAYER_QUIET_MS after their last input.
  const touched = () => {
    playerTouchedAt = clock();
  };
  const grabbed = (event) => {
    if (!event?.originalEvent && event?.type !== "dragstart") return;
    playerMoving = true;
    touched();
  };
  const pressed = (event) => {
    if (event?.originalEvent) touched();
  };
  const moved = (event) => {
    if (event?.originalEvent) touched();
    tell(moveListeners);
  };
  const resized = () => tell(moveListeners);
  // A move with no event of the page and not a mod's: the game's own.
  const started = (event) => {
    if (event?.originalEvent) grabbed(event);
    else if (!event?.ohModCamera) gameMoving = true;
  };
  const stood = (event) => {
    if (event?.originalEvent) touched();
    playerMoving = false;
    gameMoving = false;
  };
  const clicked = (event) => {
    if (!clickListeners.size || !event?.lngLat) return;
    let names = null;
    try {
      names = whatIsAt?.(event.point) ?? null;
    } catch { /* the map is between styles */ }
    tell(clickListeners, { lat: normalLatitude(event.lngLat.lat), lon: normalLongitude(event.lngLat.lng), country: String(names?.country ?? ""), region: String(names?.region ?? "") });
  };
  live = entry;
  playerMoving = false;
  gameMoving = false;
  playerTouchedAt = -Infinity;
  map.on("move", moved);
  map.on("resize", resized);
  map.on("movestart", started);
  // Beside the game's own answer to the click, never in its place.
  map.on("click", clicked);
  for (const type of GRAB_EVENTS) map.on(type, grabbed);
  for (const type of TOUCH_EVENTS) map.on(type, pressed);
  map.on("moveend", stood);
  tell(mapListeners);
  return () => {
    map.off("move", moved);
    map.off("resize", resized);
    map.off("movestart", started);
    map.off("click", clicked);
    for (const type of GRAB_EVENTS) map.off(type, grabbed);
    for (const type of TOUCH_EVENTS) map.off(type, pressed);
    map.off("moveend", stood);
    if (live !== entry) return;
    live = null;
    playerMoving = false;
    gameMoving = false;
    host?.remove();
    host = null;
    tell(mapListeners);
  };
};

// The box the sprites on the map are drawn in: inside the map's own, over its picture and under the
// interface, taking no clicks itself. null with no map.
export const mapSpriteHost = () => {
  const container = live?.map?.getContainer?.();
  if (!container || typeof document === "undefined") return null;
  if (!host || host.parentElement !== container) {
    host?.remove();
    host = document.createElement("div");
    host.setAttribute("data-oh-map-sprites", "");
    // A mod's own box (uiParts.js MOD_LAYER_ATTRIBUTE): what is drawn in it never covers the player's way out of the game.
    host.setAttribute("data-oh-mod-layer", "");
    Object.assign(host.style, { inset: "0", overflow: "hidden", pointerEvents: "none", position: "absolute", zIndex: "3" });
    container.appendChild(host);
  }
  return host;
};

// The map's camera as MapLibre keeps it (our fork keeps it on the map's camera, as Game/Map/GlobeEffects.jsx reads it).
const transformOf = (map) => map?._camera?.transform ?? map?.transform ?? map?.painter?.transform ?? null;
const globeShare = (map) => {
  try {
    if (projectionOf(map) !== "globe") return 0;
    const share = Number(transformOf(map)?.getProjectionDataForCustomLayer?.(true)?.projectionTransition);
    return Number.isFinite(share) ? share : 1;
  } catch {
    return 0;
  }
};
// What a mod's move of the camera carries in its events: the globe's idle spin (Game/Map/GlobeEffects.jsx)
// waits after it as after the player's own, so the view a mod chose is not turned away at once.
export const MOD_CAMERA = Object.freeze({ ohModCamera: true });
// How far the map's own point for a place on the ground may lie from the model's before the model is used alone (pixels).
const TRUSTED_PX = 24;

/**
 * The `map` a stage engine takes, over the live map. `placeOf(kind, name)`: where a country or a region
 * is ({ lat, lon } | null); `reduceMotion()`: the player wants no flying; `clock()`: milliseconds.
 * flyTo and lookAt take who asks (a mod's id) last: one mod moves the camera at most once every
 * CAMERA_GAP_MS; no mod moves it while the player has the map in hand, nor for PLAYER_QUIET_MS
 * after the player's last input on it, nor while a move the game itself began is under way; a move
 * refused is nothing (flyTo takes 0 seconds), so a script that looks somewhere forever never holds
 * the map.
 */
export const createMapBridge = ({ placeOf = () => null, reduceMotion = () => false, clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now()) } = {}) => {
  // When each mod last moved the camera.
  const movedAt = new Map();
  const cameraFree = (who) => {
    if (playerMoving || gameMoving) return false;
    const touchedClock = live?.clock ?? clock;
    if (touchedClock() - playerTouchedAt < PLAYER_QUIET_MS) return false;
    const at = clock();
    const key = String(who ?? "");
    if (movedAt.has(key) && at - movedAt.get(key) < CAMERA_GAP_MS) return false;
    movedAt.set(key, at);
    return true;
  };
  // What is asked of the map once and used for every sprite of a frame.
  let seen = null;
  const look = () => {
    const map = liveModMap();
    if (!map) return null;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (seen && seen.map === map && now - seen.at < 4) return seen;
    try {
      const box = map.getContainer().getBoundingClientRect();
      const t = transformOf(map);
      const centre = map.getCenter();
      const globe = globeShare(map) >= 0.5;
      const middle = map.project(centre);
      seen = {
        map,
        at: now,
        box,
        centre,
        globe,
        middle,
        view: globe ? globeView({ lat: centre.lat, lon: centre.lng, pitch: finite(map.getPitch()), bearing: finite(map.getBearing()), fov: finite(t?.fov, 36.87), height: finite(t?.height, box.height), worldSize: finite(t?.worldSize, 512 * 2 ** map.getZoom()), focal: finite(t?.cameraToCenterDistance) }) : null,
      };
    } catch {
      seen = null;
    }
    return seen;
  };
  // A point of the map's own box as the sprites measure the screen (0 0 its middle, y up).
  const toScreen = (now, x, y) => ({ x: now.box.left + x - window.innerWidth / 2, y: window.innerHeight / 2 - (now.box.top + y) });
  return {
    project(lat, lon, altitudeKm = 0) {
      const now = look();
      if (!now) return null;
      try {
        if (!now.globe) {
          const near = lon - Math.round((lon - now.centre.lng) / 360) * 360;
          const at = now.map.project([near, lat]);
          return { ...toScreen(now, at.x, at.y), visible: true };
        }
        const ground = projectOnGlobe(now.view, lat, lon, 0);
        const high = altitudeKm > 0 ? projectOnGlobe(now.view, lat, lon, drawnAltitudeKm(altitudeKm)) : ground;
        const model = (point) => ({ x: now.middle.x + point.x, y: now.middle.y - point.y });
        const own = now.map.project([lon, lat]);
        const modelled = model(ground);
        const trusted = Number.isFinite(own?.x) && Number.isFinite(own?.y) && Math.hypot(own.x - modelled.x, own.y - modelled.y) <= TRUSTED_PX;
        const lifted = model(high);
        const at = trusted ? { x: own.x + (lifted.x - modelled.x), y: own.y + (lifted.y - modelled.y) } : lifted;
        return { ...toScreen(now, at.x, at.y), visible: high.visible };
      } catch {
        return null;
      }
    },
    unproject(x, y) {
      const now = look();
      if (!now) return null;
      try {
        const point = [x + window.innerWidth / 2 - now.box.left, window.innerHeight / 2 - y - now.box.top];
        if (point[0] < 0 || point[1] < 0 || point[0] > now.box.width || point[1] > now.box.height) return null;
        const t = transformOf(now.map);
        if (t?.isPointOnMapSurface && !t.isPointOnMapSurface({ x: point[0], y: point[1] })) return null;
        const at = now.map.unproject(point);
        return Number.isFinite(at?.lat) && Number.isFinite(at?.lng) ? { lat: normalLatitude(at.lat), lon: normalLongitude(at.lng) } : null;
      } catch {
        return null;
      }
    },
    camera() {
      const map = liveModMap();
      if (!map) return null;
      try {
        const centre = map.getCenter();
        return { lat: centre.lat, lon: normalLongitude(centre.lng), zoom: map.getZoom(), globe: projectionOf(map) === "globe" };
      } catch {
        return null;
      }
    },
    placeOf,
    // → the seconds it takes (0 when it is there at once).
    flyTo(lat, lon, zoom, who = "") {
      const map = liveModMap();
      if (!map || !cameraFree(who)) return 0;
      try {
        const centre = map.getCenter();
        const km = greatCircleKm({ lat: centre.lat, lon: centre.lng }, { lat, lon });
        const seconds = Math.min(5, 0.8 + km / 2500 + Math.abs(map.getZoom() - zoom) * 0.25);
        if (reduceMotion() || (km < 1 && Math.abs(map.getZoom() - zoom) < 0.01)) {
          map.jumpTo({ center: [lon, lat], zoom }, MOD_CAMERA);
          return 0;
        }
        map.flyTo({ center: [lon, lat], zoom, duration: seconds * 1000, essential: true }, MOD_CAMERA);
        return seconds;
      } catch {
        return 0;
      }
    },
    lookAt(lat, lon, who = "") {
      const map = liveModMap();
      if (!map || !cameraFree(who)) return;
      try {
        map.jumpTo({ center: [lon, lat] }, MOD_CAMERA);
      } catch { /* the map is gone */ }
    },
  };
};
