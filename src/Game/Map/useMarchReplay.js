/*! Open Historia — the forces engine's counters, played on the map after a skip © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// ForcesLayers.jsx's counters, played along the ways a skip's run kept
// (forcesMarchReplay.js), on the clock the arrows are played by (forcesPlay.js,
// ForcesArrows.jsx). The playing runs outside React: the counters' source is
// set straight, frame by frame, and given back the counters as they stand at
// the end. What the source is declared with comes from here: while a skip that
// has landed waits to be played, and while it plays, its counters as the run
// began, so they are never seen where they end before they have gone there.
//
// The counters are two sources while a run is held: those that stand still all
// through it, set once, and those that go somewhere in it, the only ones worked
// out and handed to the map frame by frame (forcesMarchReplay.js splitMoving).
// Once it has been played, all of them stand in the first, as they now are.
//
// The clock may stop short of the run's end and stand (the player reading an
// event: forcesReveal.js); the counters then stand where they were that day,
// every one of them drawn, until it is sent on.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { replayFrame, splitMoving, waysOf } from "./forcesMarchReplay.js";
import { useCampaignClock } from "../GameUI/campaignClock.js";
import { clockCounters } from "./clockFront.js";
import { useMotionReduced } from "../../runtime/motion.js";
import { onHourFrame, onMarchFrame, readFraction, readHourFrame, readMarch, subscribeMarch } from "./clockMarch.js";
import { isTouchPrimary } from "../../runtime/mobileUi.js";
import { FRAMES_PER_SECOND_TOUCH, arrive, frameOf, isFresh, noteFrameCost, onPlaying, playingOf, runKeyOf } from "./forcesPlay.js";

export const TROOP_SOURCE = "forces-troops-source";
export const MOVING_TROOP_SOURCE = "forces-troops-moving-source";
const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
// While it plays, counters this far round the view (a share of its width and height) are drawn too.
const VIEW_MARGIN = 0.5;

// The counters for the troops' two sources: { still, moving }. As they now stand (all of them still), or as the run
// began while it is to be played.
//   map       the MapLibre map
//   forces    the world's forces as the map draws them
//   troops    the counters as they now stand (formationFeatures)
//   drawing   whether the counters are drawn at all
export const useMarchReplay = ({ map, forces, troops, drawing }) => {
  const tracks = forces?.tracks ?? null;
  const key = useMemo(() => runKeyOf(tracks), [tracks]);
  const ways = useMemo(() => waysOf(tracks), [tracks]);
  const now = useRef(troops);
  now.current = troops;
  // The playing under way (forcesPlay.js), told as it begins and ends.
  const [playing, setPlaying] = useState(() => playingOf(key));
  useEffect(() => onPlaying(setPlaying), []);
  const mine = playing && playing.key === key ? playing : null;
  // A run that has landed waits for the arrows to begin it, which they do once drawn: until then it is to be played.
  const held = drawing && Boolean(key) && (Boolean(mine) || isFresh(key));
  // (Where the clock was taken up from: the run's first day for one that has just landed.)
  const first = mine ? mine.from : 0;
  // (Made once a run held, and again only as the clock is taken up anew, from where it was: the sources are not set
  // back while it plays, however often the world is read back as new objects in the meantime, its ways with it.)
  const shown = useMemo(() => {
    if (!held) return { still: troops, moving: EMPTY };
    const split = splitMoving(troops, ways, first);
    return { still: split.still, moving: replayFrame(split.moving, ways, first) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, key, first, held ? null : troops]);
  const active = Boolean(mine) && drawing;
  // Told to draw the counters again where the clock stands (they or their places changed while it stood).
  const redrawRef = useRef(() => {});

  useEffect(() => {
    if (!active || !map?.getSource) return undefined;
    const sourceOf = (id) => {
      try {
        return map.getSource(id) ?? null;
      } catch {
        return null;
      }
    };
    // The counters as they now stand, split once for each record of them (not each frame).
    let splitFor = null;
    let split = null;
    const parts = () => {
      if (splitFor !== now.current) {
        splitFor = now.current;
        split = splitMoving(now.current, ways, playingOf(key)?.from ?? 0);
        sourceOf(TROOP_SOURCE)?.setData(split.still);
      }
      return split;
    };
    // (Only those in and round the view are drawn while it plays: a world may field tens of thousands.)
    const within = () => {
      try {
        const bounds = map.getBounds?.();
        if (!bounds) return null;
        const wide = (bounds.getEast() - bounds.getWest()) * VIEW_MARGIN;
        const high = (bounds.getNorth() - bounds.getSouth()) * VIEW_MARGIN;
        const [west, east, south, north] = [bounds.getWest() - wide, bounds.getEast() + wide, bounds.getSouth() - high, bounds.getNorth() + high];
        return (lng, lat) => lat >= south && lat <= north && ((lng >= west && lng <= east) || (lng + 360 >= west && lng + 360 <= east) || (lng - 360 >= west && lng - 360 <= east));
      } catch {
        return null;
      }
    };
    let frame = 0;
    const least = isTouchPrimary() ? 1000 / FRAMES_PER_SECOND_TOUCH : 0;
    const draw = (at) => {
      frame = 0;
      const playing = playingOf(key);
      if (!playing) return;
      // (The same frames, and the same moment in each, as the arrows: forcesPlay.js frameOf.)
      const reached = frameOf(playing, at, { least });
      if (reached.done) {
        arrive(playing);
        // (Standing short of the run's end: every counter where it was that day, the map free to be moved about.)
        if (playingOf(key)) sourceOf(MOVING_TROOP_SOURCE)?.setData(replayFrame(parts().moving, ways, reached.day));
        return;
      }
      if (reached.draw) {
        const began = performance.now();
        sourceOf(MOVING_TROOP_SOURCE)?.setData(replayFrame(parts().moving, ways, reached.day, { within: within() }));
        noteFrameCost(playing, performance.now() - began);
      }
      frame = requestAnimationFrame(draw);
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    redrawRef.current = wake;
    const unlisten = onPlaying(wake);
    wake();
    return () => {
      unlisten();
      redrawRef.current = () => {};
      if (frame) cancelAnimationFrame(frame);
      sourceOf(TROOP_SOURCE)?.setData(now.current);
      sourceOf(MOVING_TROOP_SOURCE)?.setData(EMPTY);
    };
  }, [active, key, map, ways]);

  // The counters changed while the clock stood: drawn again where it stands.
  useEffect(() => {
    redrawRef.current();
  }, [troops]);

  // Only the moving source needs refreshing when the campaign minute changes.
  // Leave the normal skip replay entirely in charge while it is showing.
  const day = useSyncExternalStore(subscribeMarch, readMarch, readMarch);
  const reduce = useMotionReduced("troops");
  const { enabled } = useCampaignClock({ coarse: true });
  const continuous = enabled && drawing && !held;
  const counters = useMemo(() => continuous ? clockCounters(troops) : null, [continuous, troops]);
  const routes = day?.clock === forces?.clock ? day?.routes : null;
  const live = useMemo(() => {
    if (!routes?.size || !counters?.moving.features.length) return null;
    const frame = () => replayFrame(counters.moving, routes, reduce ? readHourFrame()?.at ?? 0 : readFraction());
    return { frame, still: counters.still, moving: frame() };
  }, [counters, routes, reduce]);
  useEffect(() => {
    if (!live || !map?.getSource) return undefined;
    const draw = () => {
      if (document.hidden) return;
      try { map.getSource(MOVING_TROOP_SOURCE)?.setData(live.frame()); }
      catch { /* The map is between styles. */ }
    };
    const stop = reduce ? onHourFrame(draw) : onMarchFrame(draw);
    document.addEventListener("visibilitychange", draw);
    return () => { stop(); document.removeEventListener("visibilitychange", draw); };
  }, [map, live, reduce]);
  return live ?? counters ?? shown;
};
