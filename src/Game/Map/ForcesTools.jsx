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
//     moves the map and names nothing.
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
  // The box being dragged, in px of the map: { x0, y0, x1, y1 }; and the line being drawn with Move, the same way.
  const [box, setBox] = useState(null);
  const [line, setLine] = useState(null);
  const sheetRef = useRef(null);

  const mine = open && (tool === "select" || FORCES_TOOLS.includes(tool));

  // Esc puts the tool down.
  useEffect(() => {
    if (!mine) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      setBox(null);
      setLine(null);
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
    let held = null;
    const at = (event) => {
      const bounds = sheet.getBoundingClientRect();
      return [event.clientX - bounds.left, event.clientY - bounds.top];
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
      held = { id: event.pointerId, from: point, last: point, moved: 0, add: event.shiftKey };
      if (!placing) setBox({ x0: point[0], y0: point[1], x1: point[0], y1: point[1] });
    };
    const move = (event) => {
      if (!held || event.pointerId !== held.id) return;
      const point = at(event);
      held.moved += Math.abs(point[0] - held.last[0]) + Math.abs(point[1] - held.last[1]);
      if (lining) {
        held.last = point;
        if (held.moved >= CLICK_PX) setLine({ x0: held.from[0], y0: held.from[1], x1: point[0], y1: point[1] });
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
      setBox({ x0: held.from[0], y0: held.from[1], x1: point[0], y1: point[1] });
    };
    const up = (event) => {
      if (!held || event.pointerId !== held.id) return;
      const done = held;
      held = null;
      setBox(null);
      setLine(null);
      const point = at(event);
      if (placing) {
        const dragged = done.moved >= CLICK_PX;
        if (dragged && !lining) return;
        const place = map.unproject(point);
        const named = tool;
        takeTool("pan");
        // A click names one place; a line drawn with Move, its two ends.
        const from = dragged ? map.unproject(done.from) : null;
        reportWarRoomWay(named, from ? [[homeLng(from.lng), from.lat], [homeLng(place.lng), place.lat]] : [[homeLng(place.lng), place.lat]], {});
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
        const [left, right] = [Math.min(done.from[0], point[0]), Math.max(done.from[0], point[0])];
        const [top, bottom] = [Math.min(done.from[1], point[1]), Math.max(done.from[1], point[1])];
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
    return () => {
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
    };
  }, [mine, map, tool]);

  const container = map?.getContainer?.() ?? null;
  if (!mine || !container) return null;
  return createPortal(
    <div
      ref={sheetRef}
      data-oh-no-motion=""
      data-oh-forces-sheet={tool}
      style={{ position: "absolute", inset: 0, zIndex: 4, cursor: "crosshair", touchAction: "none", userSelect: "none" }}
    >
      <svg width="100%" height="100%" style={{ display: "block", pointerEvents: "none" }} aria-hidden="true">
        {box && (
          <rect
            x={Math.min(box.x0, box.x1)}
            y={Math.min(box.y0, box.y1)}
            width={Math.abs(box.x1 - box.x0)}
            height={Math.abs(box.y1 - box.y0)}
            fill="rgba(43, 193, 243, 0.14)"
            stroke={ACCENT}
            strokeWidth="1.5"
            strokeDasharray="6 4"
          />
        )}
        {line && (
          <g data-oh-forces-line="">
            <line x1={line.x0} y1={line.y0} x2={line.x1} y2={line.y1} stroke="rgba(0, 0, 0, 0.55)" strokeWidth="6" strokeLinecap="round" />
            <line x1={line.x0} y1={line.y0} x2={line.x1} y2={line.y1} stroke={ACCENT} strokeWidth="2.5" strokeLinecap="round" />
            <circle cx={line.x0} cy={line.y0} r="4" fill={ACCENT} stroke="rgba(0, 0, 0, 0.55)" strokeWidth="1.5" />
            <circle cx={line.x1} cy={line.y1} r="4" fill={ACCENT} stroke="rgba(0, 0, 0, 0.55)" strokeWidth="1.5" />
          </g>
        )}
      </svg>
    </div>,
    container,
  );
};

export default ForcesTools;
