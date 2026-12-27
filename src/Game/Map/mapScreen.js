/*! Open Historia — where places on the map are on the screen, as the map is now © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the war room draws over the map by hand (a box dragged, a line or a
// shape being drawn, a formation waiting to be ordered: ForcesTools.jsx,
// WarRoomTools.jsx) is kept as places on the map and drawn, each time, where
// those places are on the screen. Where they are on the screen changes with
// the map's view and with nothing else, so the view is what drawing them is
// worked out from: `useMapScreen` gives a function from a place to its px on
// the screen, a new one whenever the view has changed (zoomed, moved, turned,
// tilted, resized or put on another projection) and the same one while it has
// not.
//
// It has to be a value the drawing is worked out from. The game is built with
// the React compiler, which keeps what a component worked out for as long as
// the values it was worked out from are the same: a drawing worked out from the
// map object alone (the same object however the map is zoomed) was kept as it
// was first worked out, and a formation waiting on the map stayed where it had
// been on the screen while the map was zoomed under it (the owner, 2026-11-26:
// "after drawing a line on the map zooming in or out doesnt keep the line in
// the right place on the map").

import { useMemo, useSyncExternalStore } from "react";
import { projectionOf } from "../../runtime/mapProjection.js";

// The longitude of a place as the screen has it: the copy of it nearest the middle of the map.
export const nearLng = (lng, middle) => {
  let value = lng;
  while (value - middle > 180) value -= 360;
  while (value - middle < -180) value += 360;
  return value;
};

// What a map's view is, as one string: the same view, the same string.
export const viewKeyOf = (map) => {
  const centre = map.getCenter();
  const box = map.getContainer?.();
  const projection = projectionOf(map);
  return [centre.lng, centre.lat, map.getZoom(), map.getBearing?.() ?? 0, map.getPitch?.() ?? 0, box?.clientWidth ?? 0, box?.clientHeight ?? 0, typeof projection === "string" ? projection : JSON.stringify(projection)].join("|");
};

// The screen as a map's view has it now: (place [lng, lat]) => [x, y] in px of the map, the copy of the place
// nearest the middle of the map.
export const screenOf = (map) => {
  const middle = map.getCenter().lng;
  return (place) => {
    const point = map.project([nearLng(place[0], middle), place[1]]);
    return [point.x, point.y];
  };
};

// A map's screen as something to read and to be told of: `read()` gives the screen as it is now, the same function
// until the view changes; `subscribe(tell)` tells of every change of view.
export const mapScreenStore = (map) => {
  let key = null;
  let screen = null;
  const read = () => {
    const now = viewKeyOf(map);
    if (now !== key || !screen) {
      key = now;
      screen = screenOf(map);
    }
    return screen;
  };
  const subscribe = (tell) => {
    map.on("move", tell);
    map.on("resize", tell);
    return () => {
      map.off("move", tell);
      map.off("resize", tell);
    };
  };
  return { read, subscribe };
};

const NOTHING = () => null;
const IDLE = () => () => {};

// The screen as `map` has it now, for a component that draws places over it. While `following`, the component is
// drawn again at every change of view; while not, it reads the view as it is whenever it is drawn.
export const useMapScreen = (map, following = true) => {
  const store = useMemo(() => (map ? mapScreenStore(map) : null), [map]);
  return useSyncExternalStore(store && following ? store.subscribe : IDLE, store ? store.read : NOTHING, NOTHING);
};
