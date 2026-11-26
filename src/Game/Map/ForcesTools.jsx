/*! Open Historia — the war room's hand on the map, on the forces engine: picking formations out and naming where they go © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Where the land war is the forces engine's, the war room (GameUI/forcesRoom.jsx)
// commands formations standing on the world map itself, and this is what is
// done on it:
//
//   - with the Select tool, a box dragged over the player's formations picks
//     them out (Shift adds to what is picked; a click picks the one under it,
//     or lets it go);
//   - with a tool that gives an order (Move, Take, Fall back: warRoomStore.js
//     FORCES_TOOLS), a click names the place the formations picked out are
//     sent to. With Move a drag draws a line, from where it is pressed to
//     where it is let go, and that is the line they are to form up along
//     ("you should need to manually deploy them there", the owner, 2026-11-14:
//     this is how a front is put together by hand). With the others a drag
//     moves the map and names nothing;
//   - with the Formation tool, the shape troops are to stand in is drawn: a
//     drag draws it by hand, and clicks put its corners down one by one (a
//     click on the last corner again, or Enter, ends it; Backspace takes the
//     last corner back). Ended where it began, it is a ring. Once it is drawn
//     it waits on the map, with where each formation would stand in it and the
//     way each would go there, until it is ordered or let go (the room's
//     `formation`: GameUI/forcesFormation.jsx).
//
// While a tool is in hand a sheet lies over the map and takes the pointer, so
// the map does not pan under a box being dragged and a region is not opened by
// the click that names a place; the wheel and a right-button drag still work
// the map, as off the sheet. With no tool in hand there is no sheet and the map
// is the map.
//
// Nothing is written here. A place that has been named is reported
// (warRoomStore.js reportWarRoomWay) and the panel does the rest.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { useActiveGameCountry } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { passToMap } from "./mapGestures.js";
import { FORCES_TOOLS, getWarRoom, reportWarRoomWay, setWarRoom, takeTool, useWarRoom } from "./warRoomStore.js";

const NONE = Object.freeze([]);
const ACCENT = "#2bc1f3";
// A drag shorter than this is a click.
const CLICK_PX = 5;
// A click picks the formation this near it.
const PICK_PX = 16;
// A point of a shape drawn by hand is kept when the pointer has gone this far from the last; a shape shorter than
// this is no shape; and a click this near a corner put down already is a click on that corner.
const WAY_STEP_PX = 6;
const WAY_LEAST_PX = 28;
const CORNER_PX = 14;
const selectFormations = (world) => (Array.isArray(world?.forces?.formations) ? world.forces.formations : NONE);

// The longitude of a place as the screen has it: the copy of it nearest the middle of the map.
const nearLng = (lng, middle) => {
  let value = lng;
  while (value - middle > 180) value -= 360;
  while (value - middle < -180) value += 360;
  return value;
};
const homeLng = (lng) => ((((lng + 180) % 360) + 360) % 360) - 180;

const ForcesTools = () => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const open = useWarRoom((state) => state.open && state.forces);
  const tool = useWarRoom((state) => state.tool);
  const player = useActiveGameCountry();
  const formations = useRuntimeState("world", selectFormations);
  // The formations the player may pick: its own.
  const own = useMemo(() => {
    const key = nameKey(player);
    return key ? formations.filter((formation) => nameKey(formation.owner) === key) : NONE;
  }, [formations, player]);
  // (For the pointer's handlers, which are attached once a tool and must see the formations where they stand now.)
  const ownRef = useRef(own);
  useEffect(() => {
    ownRef.current = own;
  }, [own]);
  // The box being dragged, and the line being drawn with Move: { from, to }, each a place [lng, lat]. What is drawn is
  // kept as places on the map, never as px of the screen, so that the map zoomed or moved while it is drawn leaves it
  // where it was put down.
  const [box, setBox] = useState(null);
  const [line, setLine] = useState(null);
  // The shape being drawn with the Formation tool: its points as [lng, lat] (corners put down, or drawn by hand),
  // and where the pointer is, for the stretch from the last corner to it.
  const [shape, setShape] = useState(null);
  const sheetRef = useRef(null);
  // A formation drawn and waiting to be ordered, as the room has worked it out.
  const waiting = useWarRoom((state) => (state.open && state.forces ? state.formation : null));
  // The map moved: what is drawn over it in px is drawn again where it now is.
  const [, setMoved] = useState(0);
  const following = Boolean(shape) || Boolean(waiting) || Boolean(box) || Boolean(line);
  useEffect(() => {
    if (!map || !following) return undefined;
    const again = () => setMoved((count) => (count + 1) % 1000000);
    map.on("move", again);
    return () => map.off("move", again);
  }, [map, following]);

  const mine = open && (tool === "select" || FORCES_TOOLS.includes(tool));

  // Esc puts the tool down.
  useEffect(() => {
    if (!mine) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      setBox(null);
      setLine(null);
      setShape(null);
      takeTool("pan");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mine]);

  // The pointer on the sheet. Its handlers are attached by hand, so that the wheel can be taken without being passive.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!mine || !sheet || !map) return undefined;
    const placing = tool !== "select";
    // (Move draws: a drag is the line to form up along.)
    const lining = tool === "move";
    // (Formation draws a shape: by hand, or corner by corner.)
    const shaping = tool === "formation";
    let held = null;
    let corners = [];
    const at = (event) => {
      const bounds = sheet.getBoundingClientRect();
      return [event.clientX - bounds.left, event.clientY - bounds.top];
    };
    const placeAt = (point) => {
      const place = map.unproject(point);
      return [place.lng, place.lat];
    };
    // Where a place put down is on the screen now: the map may have been zoomed or moved since.
    const screenOf = (place) => {
      const shown = map.project([nearLng(place[0], map.getCenter().lng), place[1]]);
      return [shown.x, shown.y];
    };
    const near = (place, [x, y], px) => {
      const shown = map.project(place);
      return (shown.x - x) * (shown.x - x) + (shown.y - y) * (shown.y - y) <= px * px;
    };
    // A shape drawn: reported, unless it is too short to be one. Drawn by hand, it is a ring where it ends where it began.
    const finish = (points, closed = null) => {
      setShape(null);
      corners = [];
      const shown = points.map((place) => map.project(place));
      let length = 0;
      for (let index = 1; index < shown.length; index += 1) length += Math.hypot(shown[index].x - shown[index - 1].x, shown[index].y - shown[index - 1].y);
      if (points.length < 2 || length < WAY_LEAST_PX) return;
      const last = shown[shown.length - 1];
      const round = closed ?? (points.length >= 4 && near(points[0], [last.x, last.y], CORNER_PX));
      takeTool("pan");
      reportWarRoomWay("formation", points.map(([lng, lat]) => [homeLng(lng), lat]), { closed: round });
    };
    const onShapeKey = (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.key === "Enter" && corners.length >= 2) {
        event.preventDefault();
        finish(corners, false);
      } else if (event.key === "Backspace" && corners.length > 0) {
        event.preventDefault();
        corners = corners.slice(0, -1);
        setShape(corners.length > 0 ? { points: corners, pointer: null, corners: corners.length } : null);
      }
    };
    const onScreen = (formation) => map.project([nearLng(formation.lng, map.getCenter().lng), formation.lat]);
    const pickAt = ([x, y]) => {
      let best = "";
      let least = PICK_PX * PICK_PX;
      for (const formation of ownRef.current) {
        const shown = onScreen(formation);
        const off = (shown.x - x) * (shown.x - x) + (shown.y - y) * (shown.y - y);
        if (off <= least) {
          least = off;
          best = formation.id;
        }
      }
      return best;
    };
    const down = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      try { sheet.setPointerCapture(event.pointerId); } catch { /* optional */ }
      const point = at(event);
      const place = placeAt(point);
      held = { id: event.pointerId, from: place, last: point, moved: 0, add: event.shiftKey, way: [place] };
      if (!placing) setBox({ from: place, to: place });
    };
    const move = (event) => {
      // (With corners put down, the stretch from the last of them follows the pointer.)
      if (shaping && !held && corners.length > 0) setShape({ points: corners, pointer: placeAt(at(event)), corners: corners.length });
      if (!held || event.pointerId !== held.id) return;
      const point = at(event);
      held.moved += Math.abs(point[0] - held.last[0]) + Math.abs(point[1] - held.last[1]);
      if (shaping) {
        held.last = point;
        if (held.moved < CLICK_PX) return;
        const last = screenOf(held.way[held.way.length - 1]);
        if ((point[0] - last[0]) * (point[0] - last[0]) + (point[1] - last[1]) * (point[1] - last[1]) < WAY_STEP_PX * WAY_STEP_PX) return;
        held.way.push(placeAt(point));
        setShape({ points: [...corners, ...held.way], pointer: null, corners: corners.length });
        return;
      }
      if (lining) {
        held.last = point;
        if (held.moved >= CLICK_PX) setLine({ from: held.from, to: placeAt(point) });
        return;
      }
      if (placing) {
        // The place may be far off: dragging moves the map under the pointer, and only a click names it.
        try {
          map.panBy([held.last[0] - point[0], held.last[1] - point[1]], { duration: 0 });
        } catch { /* the map is between styles */ }
        held.last = point;
        return;
      }
      held.last = point;
      setBox({ from: held.from, to: placeAt(point) });
    };
    const up = (event) => {
      if (!held || event.pointerId !== held.id) return;
      const done = held;
      held = null;
      setBox(null);
      setLine(null);
      const point = at(event);
      if (shaping) {
        // Drawn by hand: the shape is done. A click: a corner, or the end of it.
        if (done.moved >= CLICK_PX) {
          finish([...corners, ...done.way]);
          return;
        }
        if (corners.length >= 3 && near(corners[0], point, CORNER_PX)) {
          finish([...corners, corners[0]], true);
          return;
        }
        if (corners.length >= 1 && near(corners[corners.length - 1], point, CORNER_PX)) {
          if (corners.length >= 2) finish(corners, false);
          return;
        }
        corners = [...corners, placeAt(point)];
        setShape({ points: corners, pointer: null, corners: corners.length });
        return;
      }
      if (placing) {
        const dragged = done.moved >= CLICK_PX;
        if (dragged && !lining) return;
        const place = map.unproject(point);
        const named = tool;
        takeTool("pan");
        // A click names one place; a line drawn with Move, its two ends.
        const from = dragged ? done.from : null;
        reportWarRoomWay(named, from ? [[homeLng(from[0]), from[1]], [homeLng(place.lng), place.lat]] : [[homeLng(place.lng), place.lat]], {});
        return;
      }
      // (Read from the store now: the handlers are attached once a tool.)
      const before = new Set(done.add ? getWarRoom().picked : []);
      if (done.moved < CLICK_PX) {
        const id = pickAt(point);
        if (id) {
          if (before.has(id)) before.delete(id);
          else before.add(id);
        }
      } else {
        const start = screenOf(done.from);
        const [left, right] = [Math.min(start[0], point[0]), Math.max(start[0], point[0])];
        const [top, bottom] = [Math.min(start[1], point[1]), Math.max(start[1], point[1])];
        for (const formation of ownRef.current) {
          const shown = onScreen(formation);
          if (shown.x >= left && shown.x <= right && shown.y >= top && shown.y <= bottom) before.add(formation.id);
        }
      }
      setWarRoom({ picked: [...before].sort() });
    };
    const cancel = (event) => {
      if (!held || event.pointerId !== held.id) return;
      held = null;
      setBox(null);
      setLine(null);
      if (shaping) setShape(corners.length > 0 ? { points: corners, pointer: null, corners: corners.length } : null);
    };
    // The wheel, and a right-button press, are handed to the map under the sheet (mapGestures.js passToMap).
    const wheel = (event) => {
      event.preventDefault();
      passToMap(map, event);
    };
    const button = (event) => {
      if (event.button === 2) passToMap(map, event);
    };
    // The browser's menu is kept off the sheet, as MapLibre keeps it off the map.
    const menu = (event) => event.preventDefault();
    sheet.addEventListener("pointerdown", down);
    sheet.addEventListener("pointermove", move);
    sheet.addEventListener("pointerup", up);
    sheet.addEventListener("pointercancel", cancel);
    sheet.addEventListener("wheel", wheel, { passive: false });
    sheet.addEventListener("mousedown", button);
    sheet.addEventListener("mouseup", button);
    sheet.addEventListener("contextmenu", menu);
    if (shaping) window.addEventListener("keydown", onShapeKey);
    return () => {
      window.removeEventListener("keydown", onShapeKey);
      sheet.removeEventListener("pointerdown", down);
      sheet.removeEventListener("pointermove", move);
      sheet.removeEventListener("pointerup", up);
      sheet.removeEventListener("pointercancel", cancel);
      sheet.removeEventListener("wheel", wheel);
      sheet.removeEventListener("mousedown", button);
      sheet.removeEventListener("mouseup", button);
      sheet.removeEventListener("contextmenu", menu);
      // A tool put down in the middle of a drag leaves nothing half drawn.
      setBox(null);
      setLine(null);
      setShape(null);
    };
  }, [mine, map, tool]);

  const container = map?.getContainer?.() ?? null;
  if (!container) return null;
  // Where a place is on the screen: the copy of it nearest the middle of the map.
  const middle = map.getCenter().lng;
  const shownAt = (place) => {
    const point = map.project([nearLng(place[0], middle), place[1]]);
    return [point.x, point.y];
  };
  const pointsOf = (places) => places.map((place) => shownAt(place).join(",")).join(" ");
  // The box and the Move line, from the places they were put down at to where those are on the screen now.
  const spanOf = (span) => {
    if (!span) return null;
    const [x0, y0] = shownAt(span.from);
    const [x1, y1] = shownAt(span.to);
    return { x0, y0, x1, y1 };
  };
  const boxShown = spanOf(box);
  const lineShown = spanOf(line);
  // The shape being drawn: what is down of it, and the stretch from its last corner to the pointer.
  const drawing = mine && tool === "formation" && shape && shape.points.length > 0 ? [...shape.points, ...(shape.pointer ? [shape.pointer] : [])] : null;
  // The way a formation faces from its place, as a short stroke on the screen: a point a little way off that way, projected.
  const tickOf = (place, facing) => {
    const [x, y] = shownAt(place);
    const turn = (facing * Math.PI) / 180;
    const lat = place[1] + 0.05 * Math.cos(turn);
    const lng = place[0] + (0.05 * Math.sin(turn)) / Math.max(0.05, Math.cos((place[1] * Math.PI) / 180));
    const [tx, ty] = shownAt([lng, lat]);
    const length = Math.hypot(tx - x, ty - y);
    return length > 0 ? [x, y, x + ((tx - x) / length) * 11, y + ((ty - y) / length) * 11] : null;
  };
  const preview = waiting && Array.isArray(waiting.way) && waiting.way.length >= 2 && (
    <svg data-oh-no-motion="" data-oh-forces-formation="" width="100%" height="100%" style={{ display: "block", inset: 0, pointerEvents: "none", position: "absolute", zIndex: 3 }} aria-hidden="true">
      {/* The way each formation would go to its place. */}
      {(waiting.places ?? NONE).map((place) => {
        const [x1, y1] = shownAt(place.from);
        const [x2, y2] = shownAt(place.at);
        return <line key={`way-${place.unit}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={ACCENT} strokeOpacity="0.7" strokeWidth="1.4" strokeDasharray="4 4" />;
      })}
      {/* The shape drawn. */}
      <polyline points={pointsOf(waiting.way)} fill="none" stroke="rgba(5, 8, 13, 0.85)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <polyline points={pointsOf(waiting.way)} fill="none" stroke={ACCENT} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      {/* Each place in it, and the way it faces. */}
      {(waiting.places ?? NONE).map((place) => {
        const [x, y] = shownAt(place.at);
        const tick = tickOf(place.at, place.facing);
        return (
          <g key={`at-${place.unit}`}>
            {tick && <line x1={tick[0]} y1={tick[1]} x2={tick[2]} y2={tick[3]} stroke={ACCENT} strokeWidth="2.2" strokeLinecap="round" />}
            <circle cx={x} cy={y} r="4.5" fill="rgba(5, 8, 13, 0.85)" stroke={ACCENT} strokeWidth="2" />
          </g>
        );
      })}
    </svg>
  );
  if (!mine) return preview ? createPortal(preview, container) : null;
  return createPortal(
    <>
    {preview}
    <div
      ref={sheetRef}
      data-oh-no-motion=""
      data-oh-forces-sheet={tool}
      style={{ position: "absolute", inset: 0, zIndex: 4, cursor: "crosshair", touchAction: "none", userSelect: "none" }}
    >
      <svg width="100%" height="100%" style={{ display: "block", pointerEvents: "none" }} aria-hidden="true">
        {boxShown && (
          <rect
            x={Math.min(boxShown.x0, boxShown.x1)}
            y={Math.min(boxShown.y0, boxShown.y1)}
            width={Math.abs(boxShown.x1 - boxShown.x0)}
            height={Math.abs(boxShown.y1 - boxShown.y0)}
            fill="rgba(43, 193, 243, 0.14)"
            stroke={ACCENT}
            strokeWidth="1.5"
            strokeDasharray="6 4"
          />
        )}
        {lineShown && (
          <g data-oh-forces-line="">
            <line x1={lineShown.x0} y1={lineShown.y0} x2={lineShown.x1} y2={lineShown.y1} stroke="rgba(0, 0, 0, 0.55)" strokeWidth="6" strokeLinecap="round" />
            <line x1={lineShown.x0} y1={lineShown.y0} x2={lineShown.x1} y2={lineShown.y1} stroke={ACCENT} strokeWidth="2.5" strokeLinecap="round" />
            <circle cx={lineShown.x0} cy={lineShown.y0} r="4" fill={ACCENT} stroke="rgba(0, 0, 0, 0.55)" strokeWidth="1.5" />
            <circle cx={lineShown.x1} cy={lineShown.y1} r="4" fill={ACCENT} stroke="rgba(0, 0, 0, 0.55)" strokeWidth="1.5" />
          </g>
        )}
        {drawing && (
          <g data-oh-forces-shape="">
            {drawing.length > 1 && <polyline points={pointsOf(drawing)} fill="none" stroke="rgba(5, 8, 13, 0.85)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />}
            {drawing.length > 1 && <polyline points={pointsOf(drawing)} fill="none" stroke={ACCENT} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
            {/* The corners put down: the first, larger, is where a ring is closed. */}
            {shape.points.slice(0, shape.corners).map((place, index) => {
              const [x, y] = shownAt(place);
              return <circle key={index} cx={x} cy={y} r={index === 0 ? 5.5 : 4} fill={index === 0 ? ACCENT : "rgba(5, 8, 13, 0.85)"} stroke={index === 0 ? "rgba(5, 8, 13, 0.85)" : ACCENT} strokeWidth="1.8" />;
            })}
          </g>
        )}
      </svg>
    </div>
    </>,
    container,
  );
};

export default ForcesTools;
