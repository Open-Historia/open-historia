/*! Open Historia — the ground taken drawn as the troops go, frame by frame © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// While a skip's war is played on the map (forcesPlay.js: the events stepped through, or the run played out), the
// ground taken grows behind the troops in the frames the counters and the arrows are drawn in, for the same moment
// (frameOf). The ground's whole shapes are worked out off the page as they stood at the last evening passed
// (forcesGround.js, a day at a time, and they may come in a little later); the rows laid since the evening the
// shapes of a region were drawn as of are drawn here over them: the days gone by whole, the day under way as far as
// each formation has got (forcesTaking.js). As each region's newer shapes are drawn on the map, what they hold is no
// longer drawn here.
//
// Drawn as the old engine drew its ground (FrontLayers.jsx, frontPaint.js): a picture laid over the map, each
// holder's colour painted in it solid and the whole of it laid on at the strength the map gives a country's land.
// So that the colour is the land's own and not mixed into the colour under it, the picture holds the whole of each
// region it draws in: its shapes as last worked out, and over them what has been taken since; and the map's
// drawing of those regions' ground is left out while the picture holds them (the feature state `taking` of the
// ground's source, ForcesLayers.jsx). The borders stay the map's, as last worked out.
//
// A day's taking (the day's strokes of a region as the engine laid them down that evening: forcesTaking.js) is
// painted over its own day as the troops of its holder passed its places that day; and so, in a world written before
// the engine kept its days, a part it folded a region's rows into during the run, from the run's first morning. The
// moment each place was passed is read on a grid over the shape on the picture, once for each laying out of the
// picture, and each frame the shape is painted through a mask of the places passed by then.
//
// Kept quick: the picture covers only the regions being drawn, as far round the view as is seen; their shapes and
// the days gone by are painted once (each day, or as the shapes come in) and kept, and each frame only the day
// under way is cut and painted over them. With "Troops marching" reduced the clock jumps (forcesPlay.js steer) and
// so does this: it draws the ground as it stood on the day the clock stands at, the day's whole shapes and a part
// the engine folded as far as the troops had passed it by then, and nothing moves. (It drew nothing at all with the
// motion reduced, and stood at an event dated before a fold, the map showed none of the ground taken in that region,
// the month before's with it.)

import { useEffect, useRef } from "react";
import { isTouchPrimary } from "../../runtime/mobileUi.js";
import { FRAMES_PER_SECOND_TOUCH, frameOf, noteFrameCost, onPlaying, playingOf } from "./forcesPlay.js";
import { regionPolygons } from "./forcesGroundJobs.js";
import { enforceMapLayerOrder } from "./mapLayerOrder.js";
import { getGroundHeldIds, subscribeGroundHeldIds } from "./frontGround.js";
import { ringOf, shownOf, takingDue } from "./forcesTaking.js";

export const TAKING_SOURCE = "forces-taking-source";
export const TAKING_LAYER = "forces-taking";
const GROUND_SOURCE = "forces-ground-source";
// The picture covers the regions drawn as far as this share of the view round it, and is laid out again once the
// map has been moved past that or zoomed this much.
const VIEW_MARGIN = 0.3;
const REZOOM = 0.5;
// No larger than this many pixels across or up, and no finer than so many to a pixel of the screen.
const PICTURE_PX_MOST = 2048;
const PIXEL_RATIO_MOST = 1.5;
const LAT_MOST = 85.05;
// The grid the moments a part's places were passed are read on, in pixels of the picture.
const REVEAL_CELL_PX = 3;

// Where a place lies on the map's own sheet (Web Mercator, 0 to 1 across and down), and the place at a point of it.
const sheetX = (lng) => (lng + 180) / 360;
const sheetY = (lat) => {
  const at = (Math.max(-LAT_MOST, Math.min(LAT_MOST, lat)) * Math.PI) / 180;
  return (1 - Math.log(Math.tan(Math.PI / 4 + at / 2)) / Math.PI) / 2;
};
const lngOfSheet = (x) => x * 360 - 180;
const latOfSheet = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

// Opt-in only, with the map's other probes (?mapFillProbe=1, or localStorage oh:mapFillProbe = "1").
const isProbeEnabled = () => {
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("mapFillProbe") === "1") return true;
    return window.localStorage?.getItem("oh:mapFillProbe") === "1";
  } catch {
    return false;
  }
};

//   map       the MapLibre map
//   runKey    the run being played (forcesPlay.js runKeyOf)
//   taking    forcesTaking.js takingOf's, for that run
//   ground    the regions' whole shapes as the map draws them (forcesGround.js getForcesGround: with their day)
//   atlas     the forces engine's map (its regions' shapes)
//   colourOf  (owner, regionId) => the colour its ground is painted in there
//   opacity   the strength the map gives a country's land (a MapLibre expression of the zoom)
//   drawing   whether the forces are drawn at all
export const useGroundTaking = ({ map, runKey, taking, ground, atlas, colourOf, opacity, drawing }) => {
  const groundRef = useRef(ground);
  const colourRef = useRef(colourOf);
  const opacityRef = useRef(opacity);
  const wakeRef = useRef(() => {});
  const colourVersionRef = useRef(0);
  // The days each region's shapes on the map were drawn as of, once the map has them (and those it is taking in).
  const shownRef = useRef({ days: new Map(), pending: null, version: 0 });

  colourRef.current = colourOf;
  // The shapes told to the map: what it draws once its source has taken them in.
  useEffect(() => {
    groundRef.current = ground;
    shownRef.current.pending = { frames: 0, days: new Map(ground.map((region) => [region.id, Number.isFinite(region.day) ? region.day : Infinity])) };
    wakeRef.current();
  }, [ground]);
  useEffect(() => {
    opacityRef.current = opacity;
    try {
      if (map?.getLayer?.(TAKING_LAYER)) map.setPaintProperty(TAKING_LAYER, "raster-opacity", opacity);
    } catch { /* the style is being rebuilt */ }
  }, [map, opacity]);
  useEffect(() => {
    colourVersionRef.current += 1;
    wakeRef.current();
  }, [colourOf]);

  useEffect(() => {
    if (!drawing || !map?.on || typeof document === "undefined" || !atlas || !taking || taking.regions.size === 0) return undefined;
    const picture = document.createElement("canvas");
    picture.width = 1;
    picture.height = 1;
    const kept = document.createElement("canvas");
    let layout = null;
    let keptFor = "";
    // The regions the picture holds now, and whose drawing on the map is left out.
    let holding = new Set();
    let frame = 0;
    let quiet = true;
    let lastAt = NaN;
    let lastSignature = "";
    const least = isTouchPrimary() ? 1000 / FRAMES_PER_SECOND_TOUCH : 0;
    const stats = { at: null, regions: 0, rows: 0, revealed: 0, frameMs: 0, keptMs: 0, frames: 0, px: [0, 0] };

    const source = () => {
      try {
        return map.getSource(TAKING_SOURCE) ?? null;
      } catch {
        return null;
      }
    };
    const coordinatesOf = (box) => [[box.west, box.north], [box.east, box.north], [box.east, box.south], [box.west, box.south]];
    const ensure = (box) => {
      try {
        if (!map.style) return false;
        if (!map.getSource(TAKING_SOURCE)) map.addSource(TAKING_SOURCE, { type: "canvas", canvas: picture, coordinates: coordinatesOf(box), animate: false });
        if (!map.getLayer(TAKING_LAYER)) {
          const before = ["forces-filling", "forces-supply-fill", "polity-boundaries-shadow", "polity-boundaries"].find((id) => map.getLayer(id));
          map.addLayer({
            id: TAKING_LAYER,
            type: "raster",
            source: TAKING_SOURCE,
            paint: { "raster-opacity": opacityRef.current, "raster-fade-duration": 0, "raster-resampling": "linear" },
          }, before);
          enforceMapLayerOrder(map);
        }
        return true;
      } catch {
        return false;
      }
    };
    const hold = (next) => {
      const set = (id, value) => {
        try {
          map.setFeatureState({ source: GROUND_SOURCE, id }, { taking: value });
        } catch { /* the source is being made again */ }
      };
      for (const id of holding) if (!next.has(id)) set(id, false);
      for (const id of next) if (!holding.has(id)) set(id, true);
      holding = next;
    };
    const clear = () => {
      hold(new Set());
      const context = picture.getContext("2d");
      if (context && picture.width > 0) context.clearRect(0, 0, picture.width, picture.height);
      const target = source();
      try {
        target?.play?.();
        target?.pause?.();
      } catch { /* not loaded yet */ }
      layout = null;
      keptFor = "";
      lastSignature = "";
    };

    // The picture laid out over every region the run takes ground in, as far round the view as is seen: laid out
    // again only as the map is moved or zoomed (laying it out anew leaves the map without it for a frame).
    const runIds = [...taking.regions.keys()];
    // Each region is laid out in the copy of the world nearest the middle of the view (`shifts`, whole turns of 360
    // degrees by its id), so that one across the date line from the view is on the picture and not a world away.
    const boxOfRegion = (id) => {
      const region = atlas.regions[atlas.indexOf.get(id)];
      let west = Infinity;
      let east = -Infinity;
      let south = Infinity;
      let north = -Infinity;
      for (const shape of region?.shapes ?? []) {
        if (shape.west < west) west = shape.west;
        if (shape.east > east) east = shape.east;
        if (shape.south < south) south = shape.south;
        if (shape.north > north) north = shape.north;
      }
      return west <= east ? { west, east, south, north } : null;
    };
    const layoutFor = (ids) => {
      let west = Infinity;
      let east = -Infinity;
      let south = Infinity;
      let north = -Infinity;
      let bounds = null;
      try {
        bounds = map.getBounds();
      } catch {
        bounds = null;
      }
      const middle = bounds ? (bounds.getWest() + bounds.getEast()) / 2 : 0;
      const shifts = new Map();
      const boxes = new Map();
      for (const id of ids) {
        const box = boxOfRegion(id);
        if (!box) continue;
        const shift = Math.round((middle - (box.west + box.east) / 2) / 360) * 360;
        shifts.set(id, shift);
        boxes.set(id, box);
        if (box.west + shift < west) west = box.west + shift;
        if (box.east + shift > east) east = box.east + shift;
        if (box.south < south) south = box.south;
        if (box.north > north) north = box.north;
      }
      if (bounds) {
        const wide = (bounds.getEast() - bounds.getWest()) * VIEW_MARGIN;
        const high = (bounds.getNorth() - bounds.getSouth()) * VIEW_MARGIN;
        west = Math.max(west, bounds.getWest() - wide);
        east = Math.min(east, bounds.getEast() + wide);
        south = Math.max(south, bounds.getSouth() - high);
        north = Math.min(north, bounds.getNorth() + high);
      }
      south = Math.max(-LAT_MOST, south);
      north = Math.min(LAT_MOST, north);
      if (!(west < east) || !(south < north)) return null;
      const zoom = map.getZoom?.() ?? 5;
      const ratio = Math.min(PIXEL_RATIO_MOST, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
      const x0 = sheetX(west);
      const y0 = sheetY(north);
      let scale = 512 * 2 ** zoom * ratio;
      const across = (sheetX(east) - x0) * scale;
      const up = (sheetY(south) - y0) * scale;
      const most = Math.max(across, up);
      if (most > PICTURE_PX_MOST) scale *= PICTURE_PX_MOST / most;
      const width = Math.max(1, Math.round((sheetX(east) - x0) * scale));
      const height = Math.max(1, Math.round((sheetY(south) - y0) * scale));
      // (Whether a region lies on the picture at all: one that does not is neither painted nor has its own drawing
      // left out, so that no region is ever left with nothing drawn of it while the map is moved about.)
      const covers = (id) => {
        const box = boxes.get(id);
        const shift = shifts.get(id) ?? 0;
        return Boolean(box) && box.west + shift < east && box.east + shift > west && box.south < north && box.north > south;
      };
      return { west, east, south, north, x0, y0, scale, width, height, zoom, bounds, shifts, covers, paths: new Map(), at: (layouts += 1) };
    };
    // The turn of the world the region being painted is laid out in (layout.shifts), set as each region is painted.
    let drawShift = 0;
    const shiftFor = (id) => {
      drawShift = layout?.shifts?.get(id) ?? 0;
    };
    let layouts = 0;
    const stillFits = () => {
      if (!layout) return false;
      const zoom = map.getZoom?.() ?? layout.zoom;
      if (Math.abs(zoom - layout.zoom) > REZOOM) return false;
      try {
        const bounds = map.getBounds();
        return bounds.getWest() >= layout.bounds.getWest() - (layout.bounds.getEast() - layout.bounds.getWest()) * VIEW_MARGIN * 0.8
          && bounds.getEast() <= layout.bounds.getEast() + (layout.bounds.getEast() - layout.bounds.getWest()) * VIEW_MARGIN * 0.8
          && bounds.getSouth() >= layout.bounds.getSouth() - (layout.bounds.getNorth() - layout.bounds.getSouth()) * VIEW_MARGIN * 0.8
          && bounds.getNorth() <= layout.bounds.getNorth() + (layout.bounds.getNorth() - layout.bounds.getSouth()) * VIEW_MARGIN * 0.8;
      } catch {
        return true;
      }
    };
    // (On the picture; or, with `left`, `top` and `size`, on a piece of it that far in, so many pixels of the picture
    // to one of the piece.)
    const traceRings = (path, rings, left = 0, top = 0, size = 1) => {
      for (const ring of rings) {
        for (let at = 0; at < ring.length; at += 1) {
          const x = ((sheetX(ring[at][0] + drawShift) - layout.x0) * layout.scale - left) / size;
          const y = ((sheetY(ring[at][1]) - layout.y0) * layout.scale - top) / size;
          if (at === 0) path.moveTo(x, y);
          else path.lineTo(x, y);
        }
        path.closePath();
      }
    };
    // A band's ring, always gone round the same way: the bands of one run of a holder's are one path, filled by
    // "nonzero", where two that overlap are one ground only if they turn the same way.
    const traceBand = (path, ring) => {
      let twice = 0;
      for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) twice += ring[before][0] * ring[at][1] - ring[at][0] * ring[before][1];
      traceRings(path, [twice < 0 ? [...ring].reverse() : ring]);
    };
    const regionPath = (id) => {
      let path = layout.paths.get(id);
      if (!path) {
        shiftFor(id);
        path = new Path2D();
        for (const polygon of regionPolygons(atlas, id) ?? []) traceRings(path, polygon);
        layout.paths.set(id, path);
      }
      return path;
    };
    // A part being revealed: its box on the picture, the moment each cell of the grid over it was passed (NaN off the
    // part), and the canvases its mask and its paint are made in. Read once for each laying out of the picture.
    let reveals = new Map();
    const revealOf = (id, entry) => {
      const key = `${layout.at}|${id}|${entry.r}|${entry.owner}|${entry.n}`;
      if (reveals.has(key)) return reveals.get(key);
      let made = null;
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      for (const polygon of entry.shape ?? []) {
        for (const ring of polygon) {
          for (const [lng, lat] of ring) {
            const x = (sheetX(lng + drawShift) - layout.x0) * layout.scale;
            const y = (sheetY(lat) - layout.y0) * layout.scale;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
          }
        }
      }
      left = Math.max(0, Math.floor(left));
      top = Math.max(0, Math.floor(top));
      right = Math.min(layout.width, Math.ceil(right));
      bottom = Math.min(layout.height, Math.ceil(bottom));
      if (right > left && bottom > top) {
        const cols = Math.ceil((right - left) / REVEAL_CELL_PX);
        const rows = Math.ceil((bottom - top) / REVEAL_CELL_PX);
        // (Which cells lie in the part: it painted on the grid.)
        const mask = document.createElement("canvas");
        mask.width = cols;
        mask.height = rows;
        const maskContext = mask.getContext("2d", { willReadFrequently: true });
        const inside = new Path2D();
        for (const polygon of entry.shape ?? []) traceRings(inside, polygon, left, top, REVEAL_CELL_PX);
        maskContext.fillStyle = "#000";
        maskContext.fill(inside, "evenodd");
        const covered = maskContext.getImageData(0, 0, cols, rows).data;
        const times = new Float32Array(cols * rows).fill(Number.NaN);
        for (let row = 0; row < rows; row += 1) {
          const lat = latOfSheet(layout.y0 + (top + (row + 0.5) * REVEAL_CELL_PX) / layout.scale);
          for (let col = 0; col < cols; col += 1) {
            const cell = row * cols + col;
            if (covered[cell * 4 + 3] === 0) continue;
            times[cell] = entry.reveal.timeAt(lngOfSheet(layout.x0 + (left + (col + 0.5) * REVEAL_CELL_PX) / layout.scale) - drawShift, lat);
          }
        }
        const sheet = document.createElement("canvas");
        sheet.width = right - left;
        sheet.height = bottom - top;
        made = { left, top, cols, rows, times, mask, image: maskContext.createImageData(cols, rows), sheet, at: Number.NaN };
      }
      reveals.set(key, made);
      return made;
    };
    const paintRevealed = (context, id, entry, at, colour) => {
      const made = revealOf(id, entry);
      if (!made) return;
      if (made.at !== at) {
        const { data } = made.image;
        for (let cell = 0; cell < made.times.length; cell += 1) data[cell * 4 + 3] = made.times[cell] <= at ? 255 : 0;
        made.mask.getContext("2d").putImageData(made.image, 0, 0);
        made.at = at;
      }
      const sheet = made.sheet.getContext("2d");
      sheet.globalCompositeOperation = "source-over";
      sheet.clearRect(0, 0, made.sheet.width, made.sheet.height);
      const path = new Path2D();
      for (const polygon of entry.shape ?? []) traceRings(path, polygon, made.left, made.top, 1);
      sheet.fillStyle = colour;
      sheet.fill(path, "evenodd");
      // (Only where the mask is: drawn up to the picture's pixels, smoothly, so its edge is soft and not in steps.)
      sheet.globalCompositeOperation = "destination-in";
      sheet.imageSmoothingEnabled = true;
      sheet.drawImage(made.mask, 0, 0, made.cols * REVEAL_CELL_PX, made.rows * REVEAL_CELL_PX);
      sheet.globalCompositeOperation = "source-over";
      context.drawImage(made.sheet, made.left, made.top);
      stats.revealed += 1;
    };
    const paintPieces = (context, id, entries, at) => {
      const index = atlas.indexOf.get(id);
      const region = atlas.regions[index];
      if (!region) return 0;
      let rows = 0;
      context.save();
      context.clip(regionPath(id), "evenodd");
      shiftFor(id);
      // (Painted a run of one holder's at a time, each run as one path: the newest over the older.)
      let path = null;
      let colour = "";
      const flush = () => {
        if (!path) return;
        context.fillStyle = colour;
        context.fill(path, "nonzero");
        path = null;
      };
      for (const entry of entries) {
        const piece = at === null ? entry : shownOf(entry, at);
        const drawn = ringOf(piece, region.kx, region.ky);
        if (!drawn) continue;
        const next = colourRef.current(entry.owner, id);
        if (next !== colour) {
          flush();
          colour = next;
        }
        path ??= new Path2D();
        if (drawn.ring) traceBand(path, drawn.ring);
        else if (drawn.rings) for (const ring of drawn.rings) traceBand(path, ring);
        else if (drawn.reveal) {
          flush();
          paintRevealed(context, id, entry, drawn.at, colour);
        } else {
          // (A part's own holes are its own: painted by itself.)
          flush();
          path = new Path2D();
          for (const polygon of drawn.polygons ?? []) traceRings(path, polygon);
          context.fillStyle = colour;
          context.fill(path, "evenodd");
          path = null;
        }
        rows += 1;
      }
      flush();
      context.restore();
      return rows;
    };
    // The regions' shapes as the map last drew them, and the days gone by over them: painted once and kept.
    const paintKept = (due, byId) => {
      const began = performance.now();
      if (kept.width !== layout.width || kept.height !== layout.height) {
        kept.width = layout.width;
        kept.height = layout.height;
      }
      const context = kept.getContext("2d");
      context.clearRect(0, 0, kept.width, kept.height);
      for (const [id, { whole }] of due) {
        shiftFor(id);
        for (const fill of byId.get(id)?.shapes?.fills ?? []) {
          const path = new Path2D();
          for (const polygon of fill.polygons ?? []) traceRings(path, polygon);
          context.fillStyle = colourRef.current(fill.land, id);
          context.fill(path, "evenodd");
        }
        paintPieces(context, id, whole, null);
      }
      stats.keptMs = performance.now() - began;
    };

    const draw = (now) => {
      frame = 0;
      const playing = playingOf(runKey);
      let at = taking.days;
      let going = false;
      if (playing) {
        const reached = frameOf(playing, now, { least });
        if (!reached.draw) {
          frame = requestAnimationFrame(draw);
          return;
        }
        at = reached.day;
        going = !reached.done;
      }
      // (The map's drawing of each region's shapes is what it has taken in: told once its source has them.)
      const shown = shownRef.current;
      if (shown.pending) {
        shown.pending.frames += 1;
        let loaded = false;
        try {
          loaded = shown.pending.frames >= 2 && map.isSourceLoaded(GROUND_SOURCE);
        } catch {
          loaded = shown.pending.frames >= 2;
        }
        if (loaded) {
          shown.days = shown.pending.days;
          shown.pending = null;
          shown.version += 1;
        }
      }
      const began = performance.now();
      // What is to be drawn over each region's shapes on the map: only where the picture can hold the region whole
      // (its shapes are on the map, its own fill hidden).
      const due = new Map();
      const handed = getGroundHeldIds();
      const byId = new Map(groundRef.current.map((region) => [region.id, region]));
      for (const [id, entries] of taking.regions) {
        const from = shown.days.get(id);
        if (from === undefined || !handed.has(id) || !byId.has(id)) continue;
        const rows = takingDue(entries, { from, at });
        if (rows.whole.length > 0 || rows.going.length > 0) due.set(id, rows);
      }
      const wanted = due.size;
      if (due.size > 0) {
        if (!stillFits()) {
          layout = layoutFor(runIds);
          keptFor = "";
          reveals = new Map();
          if (layout && ensure(layout)) {
            picture.width = layout.width;
            picture.height = layout.height;
            try {
              source()?.setCoordinates(coordinatesOf(layout));
            } catch { /* not loaded yet */ }
          }
        }
        // (Only the regions on the picture: one off it keeps its own drawing, not left out with nothing over it. With
        // none on it the picture is kept laid out as it is, empty, until the map is moved.)
        if (layout) for (const id of [...due.keys()]) if (!layout.covers(id)) due.delete(id);
        if (layout && due.size === 0 && holding.size > 0) {
          hold(new Set());
          const context = picture.getContext("2d");
          if (context) context.clearRect(0, 0, picture.width, picture.height);
          try {
            source()?.play?.();
            source()?.pause?.();
          } catch { /* not loaded yet */ }
          lastSignature = "";
        }
        if (layout && due.size > 0 && ensure(layout)) {
          const whole = Math.floor(at + 1e-9);
          const keyOfKept = `${layout.at}|${[...due.keys()].join(",")}|${whole}|${shown.version}|${colourVersionRef.current}`;
          const signature = `${keyOfKept}|${at}`;
          if (signature !== lastSignature) {
            if (keyOfKept !== keptFor) {
              paintKept(due, byId);
              keptFor = keyOfKept;
            }
            const context = picture.getContext("2d");
            context.clearRect(0, 0, picture.width, picture.height);
            context.drawImage(kept, 0, 0);
            stats.revealed = 0;
            let rows = 0;
            for (const [id, { going: under }] of due) if (under.length > 0) rows += paintPieces(context, id, under, at);
            hold(new Set(due.keys()));
            try {
              source()?.play?.();
            } catch { /* not loaded yet */ }
            quiet = false;
            lastSignature = signature;
            stats.rows = rows;
            stats.frames += 1;
          } else if (!quiet) {
            // (Nothing has changed since the frame before: the map need not take the picture in again.)
            try {
              source()?.pause?.();
            } catch { /* not loaded yet */ }
            quiet = true;
          }
        }
      }
      // Nothing to draw over the map's own shapes any more: the picture is let go. (Something to draw, none of it on
      // the picture as it is laid out: kept, empty, as above.)
      if (wanted === 0 && (holding.size > 0 || layout)) clear();
      const spent = performance.now() - began;
      stats.at = at;
      stats.regions = due.size;
      stats.frameMs = spent;
      stats.px = layout ? [layout.width, layout.height] : [0, 0];
      if (playing) noteFrameCost(playing, spent);
      lastAt = at;
      // On while the troops go, while the map has not yet taken in the shapes of what was taken, and for the one frame
      // after a picture is painted that stills the map's source. Not while nothing moves: a moment of the run held
      // still (an event being read) is painted once, and the loop sleeps until it is woken (the playing, the ground
      // handed over, the map moved, its style rebuilt). It ran every frame while an event was read, painting nothing.
      if (going || shown.pending || (due.size > 0 && !quiet)) frame = requestAnimationFrame(draw);
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    wakeRef.current = wake;
    const unlistenPlaying = onPlaying(wake);
    const unlistenHeld = subscribeGroundHeldIds(wake);
    const onMoveEnd = () => wake();
    // The source comes back new and empty when the map rebuilds its style.
    const onStyleData = () => {
      if (layout && !source()) {
        layout = null;
        keptFor = "";
        lastSignature = "";
        holding = new Set();
        wake();
      }
    };
    map.on("moveend", onMoveEnd);
    map.on("styledata", onStyleData);
    wake();
    if (isProbeEnabled()) window.__OH_FORCES_TAKING__ = { stats: () => ({ ...stats, holding: [...holding], lastAt }) };

    return () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      wakeRef.current = () => {};
      unlistenPlaying();
      unlistenHeld();
      map.off("moveend", onMoveEnd);
      map.off("styledata", onStyleData);
      hold(new Set());
      try {
        if (map.getLayer(TAKING_LAYER)) map.removeLayer(TAKING_LAYER);
        if (map.getSource(TAKING_SOURCE)) map.removeSource(TAKING_SOURCE);
      } catch { /* the style is gone already */ }
      if (typeof window !== "undefined" && window.__OH_FORCES_TAKING__?.stats) delete window.__OH_FORCES_TAKING__;
    };
  }, [drawing, map, atlas, taking, runKey]);
};
