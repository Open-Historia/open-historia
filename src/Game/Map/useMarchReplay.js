/*! Open Historia — the forces engine's counters, played on the map after a skip © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// ForcesLayers.jsx's counters, played along the ways a skip's run kept
// (forcesMarchReplay.js), on the clock the arrows are played by (forcesPlay.js,
// ForcesArrows.jsx). The playing runs outside React: the counters' source is
// set straight, frame by frame, and given back the counters as they stand at
// the end. What the source is declared with comes from here: while a skip that
// has landed waits to be played, and while it plays, its counters as the run
// began, so they are never seen where they end before they have gone there.
//
// The clock may stop short of the run's end and stand (the player reading an
// event: forcesReveal.js); the counters then stand where they were that day,
// every one of them drawn, until it is sent on.

import { useEffect, useMemo, useRef, useState } from "react";
import { replayFrame, waysOf } from "./forcesMarchReplay.js";
import { isTouchPrimary } from "../../runtime/mobileUi.js";
import { FRAMES_PER_SECOND_TOUCH, arrive, frameOf, isFresh, noteFrameCost, onPlaying, playingOf, runKeyOf } from "./forcesPlay.js";

const TROOP_SOURCE = "forces-troops-source";
// While it plays, counters this far round the view (a share of its width and height) are drawn too.
const VIEW_MARGIN = 0.5;

// The counters for the troops' source: as they now stand, or as the run began while it is to be played.
//   map       the MapLibre map
//   forces    the world's forces as the map draws them
//   troops    the counters as they now stand (formationFeatures)
//   drawing   whether the counters are drawn at all
//   fan       where the counters that would cover others are drawn (forcesFan.js): `troops` are drawn so already
export const useMarchReplay = ({ map, forces, troops, drawing, fan = null }) => {
  const tracks = forces?.tracks ?? null;
  const key = useMemo(() => runKeyOf(tracks), [tracks]);
  const ways = useMemo(() => waysOf(tracks), [tracks]);
  const now = useRef(troops);
  now.current = troops;
  const fanned = useRef(fan);
  fanned.current = fan;
  // The playing under way (forcesPlay.js), told as it begins and ends.
  const [playing, setPlaying] = useState(() => playingOf(key));
  useEffect(() => onPlaying(setPlaying), []);
  const mine = playing && playing.key === key ? playing : null;
  // A run that has landed waits for the arrows to begin it, which they do once drawn: until then it is to be played.
  const held = drawing && Boolean(key) && (Boolean(mine) || isFresh(key));
  // (Where the clock was taken up from: the run's first day for one that has just landed.)
  const first = mine ? mine.from : 0;
  // (Made once a run held, and again only as the clock is taken up anew, from where it was: the source is not set
  // back while it plays, however often the world is read back as new objects in the meantime, its ways with it.)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (held ? replayFrame(troops, ways, first, { fan }) : troops), [held, key, first, held ? null : troops]);
  const active = Boolean(mine) && drawing;
  // Told to draw the counters again where the clock stands (they or their places changed while it stood).
  const redrawRef = useRef(() => {});

  useEffect(() => {
    if (!active || !map?.getSource) return undefined;
    const source = () => {
      try {
        return map.getSource(TROOP_SOURCE) ?? null;
      } catch {
        return null;
      }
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
        if (playingOf(key)) source()?.setData(replayFrame(now.current, ways, reached.day, { fan: fanned.current }));
        return;
      }
      if (reached.draw) {
        const began = performance.now();
        source()?.setData(replayFrame(now.current, ways, reached.day, { within: within(), fan: fanned.current }));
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
      source()?.setData(now.current);
    };
  }, [active, key, map, ways]);

  // The counters or the places they are drawn at changed while the clock stood: drawn again where it stands.
  useEffect(() => {
    redrawRef.current();
  }, [troops, fan]);

  return shown;
};
