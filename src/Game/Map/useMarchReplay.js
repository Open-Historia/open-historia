/*! Open Historia — the forces engine's counters, played on the map after a skip © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// ForcesLayers.jsx's counters, played along the ways a skip's run kept
// (forcesMarchReplay.js), on the clock the arrows are played by (forcesPlay.js,
// ForcesArrows.jsx). The playing runs outside React: the counters' source is
// set straight, frame by frame, and given back the counters as they stand at
// the end. What the source is declared with comes from here: while a skip that
// has landed waits to be played, and while it plays, its counters as the run
// began, so they are never seen where they end before they have gone there.

import { useEffect, useMemo, useRef, useState } from "react";
import { replayFrame, waysOf } from "./forcesMarchReplay.js";
import { dayOf, endPlaying, isFresh, onPlaying, playingOf, runKeyOf } from "./forcesPlay.js";

const TROOP_SOURCE = "forces-troops-source";
// So many redraws a second at most; fewer where a frame takes long to draw (as the arrows).
const FRAMES_PER_SECOND = 24;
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
  const start = mine?.start ?? 0;
  // (Made once a run held: the source is not set back to the run's first day while it plays, however often the world
  // is read back as new objects in the meantime, its ways with it.)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (held ? replayFrame(troops, ways, start, { fan }) : troops), [held, key, start, held ? null : troops]);

  useEffect(() => {
    if (!mine || !drawing || !map?.getSource) return undefined;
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
    let drawnAt = -Infinity;
    let cost = 0;
    const draw = (at) => {
      const reached = dayOf(mine, at);
      if (reached.done) {
        frame = 0;
        endPlaying(mine);
        return;
      }
      if (at - drawnAt >= Math.max(1000 / FRAMES_PER_SECOND, cost * 2)) {
        drawnAt = at;
        const began = performance.now();
        source()?.setData(replayFrame(now.current, ways, reached.day, { within: within(), fan: fanned.current }));
        cost = performance.now() - began;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      source()?.setData(now.current);
    };
  }, [mine, drawing, map, ways]);

  return shown;
};
