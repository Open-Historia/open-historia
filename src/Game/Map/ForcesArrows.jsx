/*! Open Historia — the forces engine's formations on the map: the ways they came, as arrows © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The arrows of the old engine's battlefields (FrontLayers.jsx), drawn for the
// forces engine's formations (forcesArrows.js): the same layers with the same
// paint, the same zooms, and played the same way.
//
// What is drawn is PLAYED. A skip's run is worked out whole before any of it is
// shown, and the world keeps where each formation went in it (runtime/forces/
// tracks.js); when a new one comes in, the arrows are played from its first
// day to its last, each growing behind its formation as it goes, and then
// stand as the run left them until the next skip. What is in a save as it is
// opened is shown as it stands, as the old engine's was. With the game's Reduce
// motion on, nothing is played: the arrows are drawn as the run left them. As
// with FrontLayers.jsx the playing runs outside React: one render to declare
// the layers, then setData straight on the source.
//
// Stacking is MAP_LAYER_ORDER's (mapLayerOrder.js): over the borders and under
// every label, beside the battlefields' own arrows.

import React, { useEffect, useMemo, useRef } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { reduceMotionEnabled } from "../../runtime/mapSettings.js";
import { isTouchPrimary } from "../../runtime/mobileUi.js";
import { SEEN_MARGIN, arrowColoursOf, forcesArrowFeatures, forcesArrowStage } from "./forcesArrows.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
export const FORCES_ARROW_SOURCE = "forces-arrows-source";

// As FrontLayers.jsx plays a battlefield's run: how long a day takes, and the
// least and most a playing lasts; so many redraws a second, a phone half.
const PLAY_MS_PER_DAY = 320;
const PLAY_MS_LEAST = 1400;
const PLAY_MS_MOST = 10000;
const PLAY_FRAMES_PER_SECOND = 24;
const PLAY_FRAMES_PER_SECOND_TOUCH = 12;
// ...and drawn the same: raised off the map by its shadow, the edge that gives
// it depth and its face, each a little up and to the left of the one before,
// from the zoom the battlefields' are.
const ARROW_SHADOW_SHIFT = [3, 4];
const ARROW_EDGE_SHIFT = [1.4, 2];
const ARROW_MIN_ZOOM = 4.25;
const CASING_COLOR = "rgba(5, 8, 13, 0.92)";
const SHOWN = ["coalesce", ["get", "alpha"], 1];
// An arrow drawn for one zoom is the wrong width at another, and stands for
// the wrong formations: drawn again once the map has been zoomed this much.
const REDRAW_ZOOM = 0.12;
// A playing waits while the map is covered (the loading cover, the vault door,
// the notice of an update, as ForcesLayers.jsx's closing-in waits) or the page
// is hidden, and begins as the map comes into view; past this it lets it go.
const COVERS = ".oh-loading-screen, [data-oh-vault], .ohr-root, .oh-upd-anim";
const WAIT_MOST_MS = 600000;

// The runs shown already this session, by what they hold: each is played once.
const PLAYED = new Set();
const runKeyOf = (tracks) => {
  const text = JSON.stringify(tracks ?? null);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${(hash >>> 0).toString(36)}:${text.length}`;
};

// Opt-in only, with the map's other probes (?mapFillProbe=1, or localStorage
// oh:mapFillProbe = "1"): lets a test hold the playing at a day of its choice.
const isProbeEnabled = () => {
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("mapFillProbe") === "1") return true;
    return window.localStorage?.getItem("oh:mapFillProbe") === "1";
  } catch {
    return false;
  }
};

//   forces     the world's forces (null while the engine has nothing on the map)
//   colorOf    (owner) => the colour its counters are drawn in
//   beforeId   the layer the arrows go under, as the map has it now
const ForcesArrows = ({ forces = null, colorOf = null, beforeId = undefined }) => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const stage = useMemo(() => forcesArrowStage(forces), [forces]);
  const colours = useMemo(() => arrowColoursOf(colorOf), [colorOf]);
  const coloursRef = useRef(colours);
  coloursRef.current = colours;
  const repaintRef = useRef(() => {});
  // Whether this map has been shown any forces yet: the first it is shown are drawn as they stand.
  const openedRef = useRef(false);
  const present = Boolean(forces);
  const tracks = forces?.tracks ?? null;
  const key = useMemo(() => (stage ? runKeyOf(tracks) : ""), [stage, tracks]);
  // The playing under way, { key, asked, started }: the world read back anew in the middle of it does not cut it
  // short, it goes on from where it was.
  const playRef = useRef(null);

  useEffect(() => {
    if (!map?.on) return undefined;
    const source = () => {
      try {
        return map.getSource(FORCES_ARROW_SOURCE) ?? null;
      } catch {
        return null;
      }
    };
    let day = stage ? stage.end : 0;
    let frame = 0;
    let retry = 0;
    let drawnZoom = -1;
    // The part of the map the arrows were last worked out for, as far round the view as they were (forcesArrows.js).
    let drawnFor = null;
    let painted = null;
    const viewOf = () => {
      try {
        const bounds = map.getBounds?.();
        return bounds ? { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() } : null;
      } catch {
        return null;
      }
    };
    // How long the last drawing took to work out: a playing draws no more often than twice that, so a war of
    // thousands of formations plays more coarsely, never more slowly.
    let cost = 0;
    const paint = (attempt = 0) => {
      const target = source();
      if (!target?.setData) {
        // react-map-gl makes the source in an effect of its own, which may not have run yet.
        if (attempt < 90) retry = requestAnimationFrame(() => paint(attempt + 1));
        return;
      }
      const zoom = map.getZoom?.() ?? 5;
      const bounds = viewOf();
      const began = performance.now();
      drawnZoom = zoom;
      painted = target;
      drawnFor = bounds && {
        west: bounds.west - (bounds.east - bounds.west) * SEEN_MARGIN,
        east: bounds.east + (bounds.east - bounds.west) * SEEN_MARGIN,
        south: bounds.south - (bounds.north - bounds.south) * SEEN_MARGIN,
        north: bounds.north + (bounds.north - bounds.south) * SEEN_MARGIN,
      };
      // (From further off than the arrows are shown, nothing is worked out.)
      target.setData(stage && zoom >= ARROW_MIN_ZOOM - REDRAW_ZOOM ? forcesArrowFeatures(stage, day, { zoom, colorsOf: coloursRef.current, bounds }) : EMPTY);
      cost = performance.now() - began;
    };
    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      if (retry) cancelAnimationFrame(retry);
      frame = 0;
      retry = 0;
    };
    const play = (playing) => {
      const duration = Math.max(PLAY_MS_LEAST, Math.min(PLAY_MS_MOST, (stage.end - stage.start) * PLAY_MS_PER_DAY));
      const frameMs = 1000 / (isTouchPrimary() ? PLAY_FRAMES_PER_SECOND_TOUCH : PLAY_FRAMES_PER_SECOND);
      let paintedAt = 0;
      const tick = (now) => {
        if (playing.started < 0) {
          const covered = document.hidden || Boolean(document.querySelector(COVERS));
          if (covered && now - playing.asked < WAIT_MOST_MS) {
            frame = requestAnimationFrame(tick);
            return;
          }
          playing.started = now;
        }
        const part = Math.min(1, (now - playing.started) / duration);
        if (part >= 1) {
          frame = 0;
          if (playRef.current === playing) playRef.current = null;
          day = stage.end;
          paint();
          return;
        }
        if (now - paintedAt >= Math.max(frameMs, cost * 2)) {
          paintedAt = now;
          // The days go by at one pace: a formation's own pace is in its way.
          day = stage.start + (stage.end - stage.start) * part;
          paint();
        }
        frame = requestAnimationFrame(tick);
      };
      day = playing.started < 0 ? stage.start : stage.start + (stage.end - stage.start) * Math.min(1, (performance.now() - playing.started) / duration);
      paint();
      frame = requestAnimationFrame(tick);
    };
    const playAnew = () => {
      playRef.current = { key, asked: performance.now(), started: -1 };
      play(playRef.current);
    };

    const opened = openedRef.current;
    if (present) openedRef.current = true;
    const fresh = Boolean(stage) && opened && !PLAYED.has(key);
    if (key) PLAYED.add(key);
    if (fresh && !reduceMotionEnabled() && typeof document !== "undefined") playAnew();
    else if (stage && playRef.current?.key === key) play(playRef.current);
    else paint();

    // ...and the map moved past the part they were worked out for.
    const onMoveEnd = () => {
      if (frame) return;
      const view = viewOf();
      const within = !view || !drawnFor || (view.west >= drawnFor.west && view.east <= drawnFor.east && view.south >= drawnFor.south && view.north <= drawnFor.north);
      if (Math.abs((map.getZoom?.() ?? drawnZoom) - drawnZoom) > REDRAW_ZOOM || !within) paint();
    };
    // The source comes back new and empty when the map rebuilds its style.
    const onStyleData = () => {
      if (frame) return;
      const now = source();
      if (now && now !== painted) paint();
    };
    map.on("moveend", onMoveEnd);
    map.on("styledata", onStyleData);
    repaintRef.current = () => {
      if (!frame) paint();
    };

    let probe = null;
    if (stage && isProbeEnabled()) {
      probe = {
        // Holds the arrows at a day of the run (its last where none is given) and draws them.
        seek: (at) => {
          stop();
          day = Number.isFinite(at) ? Math.max(stage.start, Math.min(stage.end, at)) : stage.end;
          paint();
          return { day, of: stage.end };
        },
        // Plays the run from its first day.
        replay: () => {
          stop();
          playAnew();
          return { of: stage.end };
        },
        state: () => ({ day, of: stage.end, playing: Boolean(frame), countries: stage.sides.length, formations: stage.troops.reduce((sum, ways) => sum + ways.length, 0) }),
      };
      window.__OH_FORCES_ARROWS__ = probe;
    }

    return () => {
      stop();
      map.off("moveend", onMoveEnd);
      map.off("styledata", onStyleData);
      repaintRef.current = () => {};
      if (probe && window.__OH_FORCES_ARROWS__ === probe) delete window.__OH_FORCES_ARROWS__;
    };
  }, [map, stage, key, present]);

  // A country's colour changed (the diplomatic map, a group's own): the arrows as they stand, in the new colours.
  useEffect(() => {
    repaintRef.current();
  }, [colours]);

  return (
    // The data prop stays referentially stable on purpose: react-map-gl only pushes it when it CHANGES, and every
    // update here is the playing's.
    <Source id={FORCES_ARROW_SOURCE} type="geojson" data={EMPTY} tolerance={0.15}>
      <Layer
        id="forces-arrows-past"
        type="line"
        beforeId={beforeId}
        minzoom={ARROW_MIN_ZOOM}
        filter={["get", "past"]}
        layout={{ "line-cap": "round", "line-join": "round" }}
        paint={{
          "line-color": ["get", "rgb"],
          "line-width": ["interpolate", ["linear"], ["zoom"], 4.5, 0.7, 7, 1.2, 10, 1.8],
          "line-opacity": ["*", 0.4, SHOWN],
        }}
      />
      <Layer
        id="forces-arrows-shadow"
        type="fill"
        beforeId={beforeId}
        minzoom={ARROW_MIN_ZOOM}
        filter={["!", ["get", "past"]]}
        paint={{
          "fill-color": CASING_COLOR,
          "fill-opacity": ["*", 0.28, SHOWN],
          "fill-translate": ARROW_SHADOW_SHIFT,
          "fill-translate-anchor": "viewport",
        }}
      />
      <Layer
        id="forces-arrows-edge"
        type="fill"
        beforeId={beforeId}
        minzoom={ARROW_MIN_ZOOM}
        filter={["!", ["get", "past"]]}
        paint={{
          "fill-color": ["get", "dark"],
          "fill-opacity": ["*", 0.95, SHOWN],
          "fill-translate": ARROW_EDGE_SHIFT,
          "fill-translate-anchor": "viewport",
        }}
      />
      <Layer
        id="forces-arrows"
        type="fill"
        beforeId={beforeId}
        minzoom={ARROW_MIN_ZOOM}
        filter={["!", ["get", "past"]]}
        paint={{
          "fill-color": ["get", "rgb"],
          "fill-opacity": ["*", 0.94, SHOWN],
          "fill-outline-color": ["get", "dark"],
        }}
      />
    </Source>
  );
};

export default ForcesArrows;
