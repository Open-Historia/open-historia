/*! Open Historia — the war room's hand on the map, on the forces engine: picking formations out and naming where they go © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Where the land war is the forces engine's, the war room (GameUI/forcesRoom.jsx)
// commands formations standing on the world map itself, and this is what is
// done on it:
//
//   - with the Select tool, a box dragged over the player's formations picks
//     them out (Shift adds to what is picked; a click picks the one under it,
//     or lets it go);
//   - with Move, the way the formations picked out are to go is drawn ("allow
//     you to draw a path for your troops to travel", the owner, 2026-11-26): a
//     drag draws it by hand, and clicks put its points down one by one (a
//     click on the last point again, or Enter, ends it; Backspace takes the
//     last point back). They go along it, in turn, to its end. One point put
//     down and ended is a place to go to;
//   - with Advance, an arrow is dragged: which way the formations picked out
//     are to push, and how far. While it is dragged the map draws each one's
//     own arrow (AdvanceLayers.jsx, from the room's `advance`), and once it is
//     let go each goes along its own (runtime/forces/advance.js). A click
//     names nothing;
//   - with Front, click a neighbour or right-drag to draw a custom line.
//     Selected divisions move into position. Arrows and offensive lines
//     still wait for the player's order to start the advance;
//   - with Take and Fall back, a click names the place; a drag moves the map
//     and names nothing;
//   - with the Formation tool, the shape troops are to stand in is drawn, as a
//     way is drawn with Move. Ended where it began, it is a ring. Once it is
//     drawn it waits on the map, with where each formation would stand in it
//     and the way each would go there, until it is ordered or let go (the
//     room's `formations`: GameUI/forcesFormation.jsx). The tool stays in
//     hand, and another drawn waits beside it, as many as are drawn;
//   - with Call up, a click names the town of the player's that the formations
//     called up are to form up nearest (the room's `callup`, ringed on the
//     map). The tool stays in hand while the call-up's plate is out.
//
// While a tool is in hand a sheet lies over the map and takes the pointer, so
// the map does not pan under a box being dragged and a region is not opened by
// the click that names a place; the wheel and a right-button drag still work
// the map, as off the sheet. With no tool in hand there is no sheet and the map
// is the map.
//
// What is drawn is kept as places on the map, never as px of the screen, and
// drawn where those places are on the screen as the map is now (mapScreen.js).
//
// Nothing is written here. A place that has been named is reported
// (warRoomStore.js reportWarRoomWay) and the panel does the rest.

import { hourPositions } from "./clockFront.js";
import { onHourFrame, readHourFrame } from "./clockMarch.js";
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { useActiveGameCountry } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { translateNow } from "../../runtime/translator.js";
import { motionReduced } from "../../runtime/motion.js";
import BorderPlanLayer from "./BorderPlanLayer.jsx";
import { watchOffensiveLine } from "./offensiveLine.js";
import { borderGesture, borderPointerMode } from "./borderPlanInk.js";
import { passToMap } from "./mapGestures.js";
import { nearLng, useMapScreen } from "./mapScreen.js";
import { FORCES_TOOLS, getWarRoom, reportWarRoomWay, setWarRoom, takeTool, useWarRoom } from "./warRoomStore.js";

const NONE = Object.freeze([]);
const ACCENT = "#2bc1f3";
// A drag shorter than this is a click.
const CLICK_PX = 5;
// A click picks the formation this near it.
const PICK_PX = 16;
// A point of a way drawn by hand is kept when the pointer has gone this far from the last; a shape shorter than
// this is no shape; and a click this near a point put down already is a click on that point.
const WAY_STEP_PX = 6;
const WAY_LEAST_PX = 28;
const CORNER_PX = 14;
// (Read through state.js: a world as the store brings it writes each formation as a row. Read once a record.)
const selectFormations = (world) => (world?.forces ? normalizeForces(world.forces).formations : NONE);

const homeLng = (lng) => ((((lng + 180) % 360) + 360) % 360) - 180;

const ForcesTools = () => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const open = useWarRoom((state) => state.open && state.forces);
  const tool = useWarRoom((state) => state.tool);
  const player = useActiveGameCountry();
  const recorded = useRuntimeState("world", selectFormations);
  const hour = useSyncExternalStore(onHourFrame, readHourFrame, readHourFrame);
  const formations = useMemo(() => open ? hourPositions(recorded, hour) : recorded, [open, recorded, hour]);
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
  // The box being dragged: { from, to }, each a place [lng, lat].
  const [box, setBox] = useState(null);
  // The way being drawn with Move, or the shape with the Formation tool: its points as [lng, lat] (put down one by
  // one, or drawn by hand), and where the pointer is, for the stretch from the last point to it.
  const [shape, setShape] = useState(null);
  // The arrow being dragged with Advance: { from, to }, each a place [lng, lat].
  const [arrow, setArrow] = useState(null);
  const sheetRef = useRef(null);
  const regionHint = useRef(null);
  // The formations drawn and waiting to be ordered, as the room has worked them out.
  const waiting = useWarRoom((state) => (state.open && state.forces ? state.formations : NONE));
  // The town a call-up is to form up nearest, while Call up is in hand.
  const callup = useWarRoom((state) => (state.open && state.forces && state.tool === "callup" ? state.callup : null));
  const border = useWarRoom((state) => (state.open && state.forces ? state.border : null));
  const borderMode = tool === "border" ? border?.mode : null;
  const ready = useWarRoom(state => state.planControls?.canObjective);
  const [objective, setObjective] = useState(null);
  const rightDrag = open && !!border && tool === "pan" && ready;
  useEffect(() => {
    if (!rightDrag || !map?.getContainer?.()) return undefined;
    return watchOffensiveLine(map, setObjective, way => reportWarRoomWay("border", way, { mode: "objective" }));
  }, [map, rightDrag]);
  // Where places are on the screen as the map is now: drawn again as the map moves while anything is drawn on it.
  const following = Boolean(shape) || waiting.length > 0 || Boolean(box) || Boolean(callup) || Boolean(arrow) || Boolean(border);
  const screen = useMapScreen(map, following);

  const mine = open && (tool === "select" || FORCES_TOOLS.includes(tool));

  // The camera sent where the war room asks (an army, an order, the whole war: GameUI/forcesRoom.jsx), fitted into
  // what the drawer and the rail leave of the map; at once where the map camera's motion is reduced (runtime/motion.js).
  const goTo = useWarRoom((state) => (state.open && state.forces ? state.goTo : null));
  useEffect(() => {
    if (!goTo?.bounds || !map?.fitBounds) return;
    const { cover, rail, coverage } = getWarRoom();
    try {
      const size = map.getContainer?.()?.getBoundingClientRect?.();
      const right = Math.max(0, Math.min(cover, (size?.width ?? 0) - 240));
      let left = Math.max(0, Math.min(rail, 120));
      if (coverage && size?.width > 800) {
        const panel = document.querySelector(coverage.domain === "sea" ? "[data-oh-war-room-fleets]" : "[data-oh-war-room-wings]");
        const edge = (panel?.getBoundingClientRect().right ?? 0) - size.left;
        left = Math.max(left, Math.min(edge, size.width - right - 360));
      }
      const dock = (coverage?.selection || goTo.posting) && document.querySelector("[data-oh-army-dock]");
      const bottom = dock && size ? Math.max(80, Math.min(size.height * .4, size.bottom - dock.getBoundingClientRect().top + 20)) : 80;
      const [west, south, east, north] = goTo.bounds;
      map.fitBounds([[west, south], [east, north]], {
        padding: { top: 80, bottom, left: left + 40, right: right + 40 },
        duration: motionReduced("camera") ? 0 : 900,
        // At division scale a lone fleet can fill the screen with a
        // single colour. Keep a stretch of coast and nearby zones in view.
        maxZoom: goTo.posting === "sea" ? (size?.width < 700 ? 4 : 4.7) : goTo.posting === "air" ? 5.5 : 7.5,
      });
    } catch (error) {
      console.warn("the war room could not move the camera:", error);
    }
  }, [goTo, map]);

  // Esc puts the tool down.
  useEffect(() => {
    if (!mine) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      if (tool === "border" || tool === "flightRegion") {
        // The drawer also listens for Esc when no tool is in hand. This
        // press cancels just the gesture, keeping the previous plan.
        if (event.target?.closest?.("input,textarea,select,[contenteditable=true]")) return;
        event.preventDefault();
        event.stopPropagation();
      }
      setBox(null);
      setShape(null);
      setArrow(null);
      setWarRoom({ advance: null });
      takeTool("pan");
    };
    window.addEventListener("keydown", onKey, tool === "border" || tool === "flightRegion");
    return () => window.removeEventListener("keydown", onKey, tool === "border" || tool === "flightRegion");
  }, [mine, tool]);

  // The pointer on the sheet. Its handlers are attached by hand, so that the wheel can be taken without being passive.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!mine || !sheet || !map) return undefined;
    const placing = tool !== "select";
    // (Move draws the way to go, and Formation the shape to stand in: by hand, or point by point.)
    const routing = tool === "move";
    const shaping = tool === "formation" || routing;
    // (Advance drags the arrow they are to push along.)
    const pushing = tool === "advance";
    const planning = borderMode === "draw" || borderMode === "front" || borderMode === "objective";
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
      const [sx, sy] = screenOf(place);
      return (sx - x) * (sx - x) + (sy - y) * (sy - y) <= px * px;
    };
    // A way or a shape drawn: reported. A shape too short to be one is none; a way too short to be one is the place
    // it ends at. Drawn by hand, a shape is a ring where it ends where it began.
    const finish = (points, closed = null) => {
      setShape(null);
      corners = [];
      const shown = points.map(screenOf);
      let length = 0;
      for (let index = 1; index < shown.length; index += 1) length += Math.hypot(shown[index][0] - shown[index - 1][0], shown[index][1] - shown[index - 1][1]);
      const home = ([lng, lat]) => [homeLng(lng), lat];
      if (routing) {
        if (points.length === 0) return;
        takeTool("pan");
        reportWarRoomWay("move", points.length >= 2 && length >= WAY_LEAST_PX ? points.map(home) : [home(points[points.length - 1])], {});
        return;
      }
      if (points.length < 2 || length < WAY_LEAST_PX) return;
      const last = shown[shown.length - 1];
      const round = closed ?? (points.length >= 4 && near(points[0], last, CORNER_PX));
      // (The tool stays in hand: the next shape drawn waits beside this one.)
      reportWarRoomWay("formation", points.map(([lng, lat]) => [homeLng(lng), lat]), { closed: round });
    };
    const onShapeKey = (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.key === "Enter" && corners.length >= (routing ? 1 : 2)) {
        event.preventDefault();
        finish(corners, false);
      } else if (event.key === "Backspace" && corners.length > 0) {
        event.preventDefault();
        corners = corners.slice(0, -1);
        setShape(corners.length > 0 ? { points: corners, pointer: null, corners: corners.length } : null);
      }
    };
    // (Where its counter is drawn: where it stands.)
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
    const hideRegion = () => { if (regionHint.current) regionHint.current.hidden = true; };
    const hoverRegion = event => {
      const hint = regionHint.current;
      if (!hint || held || event.buttons || event.pointerType === "touch") return hideRegion();
      const point = at(event);
      const [x, y] = placeAt(point);
      const region = getWarRoom().coverage?.chart?.regionAt(homeLng(x), y);
      if (!region?.name) return hideRegion();
      const text = translateNow(region.name);
      if (hint.textContent !== text) hint.textContent = text;
      hint.hidden = false;
      const edge = sheet.clientWidth - (getWarRoom().cover || 0);
      hint.style.left = Math.max(5, Math.min(edge - hint.offsetWidth - 8, point[0] - hint.offsetWidth / 2)) + "px";
      hint.style.top = (point[1] > hint.offsetHeight + 22 ? point[1] - hint.offsetHeight - 14 : point[1] + 14) + "px";
    };
    const down = (event) => {
      hideRegion();
      const gesture = planning ? borderPointerMode(borderMode, event.button, event.pointerType) : "";
      if (planning ? !gesture : event.button !== undefined && event.button !== 0) return;
      if (tool === "border" && !planning) return;
      if ((tool === "border" || tool === "flightRegion") && (held || event.isPrimary === false)) return;
      event.preventDefault();
      try { sheet.setPointerCapture(event.pointerId); } catch { /* optional */ }
      const point = at(event);
      const place = placeAt(point);
      held = { id: event.pointerId, gesture, from: place, last: point, moved: 0, add: event.shiftKey, way: [place] };
      if (!placing) setBox({ from: place, to: place });
    };
    const move = (event) => {
      if (tool === "flightRegion" && !held) hoverRegion(event);
      // (With points put down, the stretch from the last of them follows the pointer.)
      if (shaping && !held && corners.length > 0) setShape({ points: corners, pointer: placeAt(at(event)), corners: corners.length });
      if (!held || event.pointerId !== held.id) return;
      const point = at(event);
      held.moved += Math.abs(point[0] - held.last[0]) + Math.abs(point[1] - held.last[1]);
      if (pushing) {
        held.last = point;
        if (held.moved < CLICK_PX) return;
        const drawn = { from: held.from, to: placeAt(point) };
        setArrow(drawn);
        setWarRoom({ advance: drawn });
        return;
      }
      if (shaping || (planning && held.gesture !== "pick")) {
        held.last = point;
        if (held.moved < CLICK_PX) return;
        const last = screenOf(held.way[held.way.length - 1]);
        if ((point[0] - last[0]) * (point[0] - last[0]) + (point[1] - last[1]) * (point[1] - last[1]) < WAY_STEP_PX * WAY_STEP_PX) return;
        held.way.push(placeAt(point));
        setShape({ points: [...corners, ...held.way], pointer: null, corners: corners.length, mode: borderMode });
        return;
      }
      if (placing) {
        if (held.gesture === "pick" && held.moved < CLICK_PX) return;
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
      const point = at(event);
      if (tool === "border") {
        setShape(null);
        // A release off the map or on a panel must not set an objective
        // hidden under it. A tap and an arrow go to the preview, never to
        // the normal Advance handler.
        if (!sheet.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
        const [x0, y0] = screenOf(done.from);
        const way = borderGesture(done.gesture, done.moved, Math.hypot(point[0] - x0, point[1] - y0), done.from, placeAt(point), done.way);
        if (way.length) reportWarRoomWay("border", way, { mode: borderMode });
        return;
      }
      if (pushing) {
        // Dragged far enough to be an arrow: they advance along it. A click names nothing.
        setArrow(null);
        setWarRoom({ advance: null });
        const [x0, y0] = screenOf(done.from);
        if (done.moved < CLICK_PX || Math.hypot(point[0] - x0, point[1] - y0) < WAY_LEAST_PX) return;
        takeTool("pan");
        reportWarRoomWay("advance", [[homeLng(done.from[0]), done.from[1]], [homeLng(placeAt(point)[0]), placeAt(point)[1]]], {});
        return;
      }
      if (shaping) {
        // Drawn by hand: it is done. A click: a point, or the end of it.
        if (done.moved >= CLICK_PX) {
          finish([...corners, ...done.way]);
          return;
        }
        if (!routing && corners.length >= 3 && near(corners[0], point, CORNER_PX)) {
          finish([...corners, corners[0]], true);
          return;
        }
        if (corners.length >= 1 && near(corners[corners.length - 1], point, CORNER_PX)) {
          if (corners.length >= (routing ? 1 : 2)) finish(corners, false);
          return;
        }
        corners = [...corners, placeAt(point)];
        setShape({ points: corners, pointer: null, corners: corners.length });
        return;
      }
      if (placing) {
        if (done.moved >= CLICK_PX) return;
        if (tool === "flightRegion") {
          if (!sheet.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
          const [x0, y0] = screenOf(done.from);
          if (Math.hypot(point[0] - x0, point[1] - y0) >= CLICK_PX) return;
        }
        const place = map.unproject(point);
        const named = tool;
        // (Call up stays in hand while its plate is out: the town named is only where they are to form up.)
        if (named !== "callup" && named !== "flightRegion") takeTool("pan");
        reportWarRoomWay(named, [[homeLng(place.lng), place.lat]], {});
        if (named === "flightRegion" && getWarRoom().tool === named) takeTool("pan");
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
      setArrow(null);
      setWarRoom({ advance: null });
      if (planning) setShape(null);
      if (shaping) setShape(corners.length > 0 ? { points: corners, pointer: null, corners: corners.length } : null);
    };
    // The wheel, and a right-button press, are handed to the map under the sheet (mapGestures.js passToMap).
    const wheel = (event) => {
      event.preventDefault();
      passToMap(map, event);
    };
    const button = (event) => {
      if (!planning && event.button === 2) passToMap(map, event);
    };
    // The browser's menu is kept off the sheet, as MapLibre keeps it off the map.
    const menu = (event) => event.preventDefault();
    if (tool === "flightRegion") {
      sheet.addEventListener("pointerleave", hideRegion);
      map.on("movestart", hideRegion);
    }
    sheet.addEventListener("pointerdown", down);
    sheet.addEventListener("pointermove", move);
    sheet.addEventListener("pointerup", up);
    sheet.addEventListener("pointercancel", cancel);
    if (tool === "border" || tool === "flightRegion") sheet.addEventListener("lostpointercapture", cancel);
    sheet.addEventListener("wheel", wheel, { passive: false });
    sheet.addEventListener("mousedown", button);
    sheet.addEventListener("mouseup", button);
    sheet.addEventListener("contextmenu", menu);
    if (shaping) window.addEventListener("keydown", onShapeKey);
    return () => {
      window.removeEventListener("keydown", onShapeKey);
      if (tool === "flightRegion") {
        sheet.removeEventListener("pointerleave", hideRegion);
        map.off("movestart", hideRegion);
      }
      sheet.removeEventListener("pointerdown", down);
      sheet.removeEventListener("pointermove", move);
      sheet.removeEventListener("pointerup", up);
      sheet.removeEventListener("pointercancel", cancel);
      sheet.removeEventListener("lostpointercapture", cancel);
      sheet.removeEventListener("wheel", wheel);
      sheet.removeEventListener("mousedown", button);
      sheet.removeEventListener("mouseup", button);
      sheet.removeEventListener("contextmenu", menu);
      // A tool put down in the middle of a drag leaves nothing half drawn.
      setBox(null);
      setShape(null);
      setArrow(null);
      setWarRoom({ advance: null });
    };
  }, [mine, map, tool, borderMode]);

  const container = map?.getContainer?.() ?? null;
  if (!container || !screen) return null;
  // Where a place is on the screen as the map is now.
  const shownAt = screen;
  const pointsOf = (places) => places.map((place) => shownAt(place).join(",")).join(" ");
  // The box, from the places it was put down at to where those are on the screen now.
  const boxShown = box ? (() => {
    const [x0, y0] = shownAt(box.from);
    const [x1, y1] = shownAt(box.to);
    return { x0, y0, x1, y1 };
  })() : null;
  // The way or the shape being drawn: what is down of it, and the stretch from its last point to the pointer.
  const drawingTool = mine && (tool === "formation" || tool === "move");
  const drawing = drawingTool && shape && shape.points.length > 0 ? [...shape.points, ...(shape.pointer ? [shape.pointer] : [])] : null;
  // A way to go ends in a head that points along its last stretch.
  const headOf = (points) => {
    if (points.length < 2) return null;
    const [x1, y1] = shownAt(points[points.length - 1]);
    const [x0, y0] = shownAt(points[points.length - 2]);
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (!(length > 0)) return null;
    const [ux, uy] = [(x1 - x0) / length, (y1 - y0) / length];
    return `${x1 - ux * 12 + uy * 7},${y1 - uy * 12 - ux * 7} ${x1},${y1} ${x1 - ux * 12 - uy * 7},${y1 - uy * 12 + ux * 7}`;
  };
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
  const shapes = waiting.filter((entry) => Array.isArray(entry?.way) && entry.way.length >= 2);
  const preview = shapes.length > 0 && (
    <svg data-oh-no-motion="" data-oh-forces-formation="" width="100%" height="100%" style={{ display: "block", inset: 0, pointerEvents: "none", position: "absolute", zIndex: 3 }} aria-hidden="true">
      {/* The way each formation would go to its place, in every shape. */}
      {shapes.map((entry) => (entry.places ?? NONE).map((place) => {
        const [x1, y1] = shownAt(place.from);
        const [x2, y2] = shownAt(place.at);
        return <line key={`way-${entry.number}-${place.unit}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={ACCENT} strokeOpacity="0.7" strokeWidth="1.4" strokeDasharray="4 4" />;
      }))}
      {shapes.map((entry) => {
        // Where it begins, its number, as the plate names it ("Line 2"); one being drawn again is faint.
        const [bx, by] = shownAt(entry.way[0]);
        return (
          <g key={`shape-${entry.number}`} data-oh-forces-formation-shape={entry.number} opacity={entry.again ? 0.4 : 1}>
            {/* The shape drawn. */}
            <polyline points={pointsOf(entry.way)} fill="none" stroke="rgba(5, 8, 13, 0.85)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
            <polyline points={pointsOf(entry.way)} fill="none" stroke={ACCENT} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            {/* Each place in it, and the way it faces. */}
            {(entry.places ?? NONE).map((place) => {
              const [x, y] = shownAt(place.at);
              const tick = tickOf(place.at, place.facing);
              return (
                <g key={`at-${place.unit}`}>
                  {tick && <line x1={tick[0]} y1={tick[1]} x2={tick[2]} y2={tick[3]} stroke={ACCENT} strokeWidth="2.2" strokeLinecap="round" />}
                  <circle cx={x} cy={y} r="4.5" fill="rgba(5, 8, 13, 0.85)" stroke={ACCENT} strokeWidth="2" />
                </g>
              );
            })}
            {shapes.length > 1 && (
              <g>
                <circle cx={bx} cy={by} r="8.5" fill={ACCENT} stroke="rgba(5, 8, 13, 0.85)" strokeWidth="2" />
                <text x={bx} y={by} dy="0.35em" textAnchor="middle" fontFamily="sans-serif" fontSize="10.5" fontWeight="800" fill="rgba(5, 8, 13, 0.95)">{entry.number}</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
  const borderPreview = border && (
    <BorderPlanLayer objectiveStroke={objective} plan={border} own={own} screen={screen} centre={map.getCenter().lng}
      drawing={borderMode && shape?.mode === borderMode ? shape.points : null} />
  );
  if (!mine) return preview || borderPreview ? createPortal(<>{preview}{borderPreview}</>, container) : null;
  const town = callup && Array.isArray(callup.at) ? shownAt(callup.at) : null;
  const head = drawing && tool === "move" ? headOf(drawing) : null;
  // The arrow an advance is being dragged along (each formation's own is drawn under it: AdvanceLayers.jsx).
  const pushed = mine && tool === "advance" && arrow ? [arrow.from, arrow.to] : null;
  const pushedHead = pushed ? headOf(pushed) : null;
  return createPortal(
    <>
    {preview}
    {borderPreview}
    <div
      ref={sheetRef}
      data-oh-no-motion=""
      data-oh-forces-sheet={tool}
      data-oh-border-mode={borderMode || undefined}
      style={{ position: "absolute", inset: 0, zIndex: 4, cursor: "crosshair", touchAction: "none", userSelect: "none" }}
    >
      {tool === "flightRegion" && <span ref={regionHint} hidden aria-hidden="true" data-oh-region-hint="" data-no-translate=""
        style={{ position: "absolute", maxWidth: "min(16rem,60%)", padding: ".35rem .62rem", borderRadius: 5, pointerEvents: "none",
          fontWeight: 700, fontSize: ".8rem", overflowWrap: "anywhere", color: "#ffe199", background: "#142128",
          border: "1px solid #e6ca82", boxShadow: "0 2px 6px #0005" }} />}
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
        {drawing && (
          <g data-oh-forces-shape={tool}>
            {drawing.length > 1 && <polyline points={pointsOf(drawing)} fill="none" stroke="rgba(5, 8, 13, 0.85)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />}
            {drawing.length > 1 && <polyline points={pointsOf(drawing)} fill="none" stroke={ACCENT} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={tool === "move" ? "9 5" : undefined} />}
            {head && <polyline points={head} fill="none" stroke={ACCENT} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
            {/* The points put down: the first, larger, is where a ring is closed, or where the way begins. */}
            {shape.points.slice(0, shape.corners).map((place, index) => {
              const [x, y] = shownAt(place);
              return <circle key={index} cx={x} cy={y} r={index === 0 ? 5.5 : 4} fill={index === 0 ? ACCENT : "rgba(5, 8, 13, 0.85)"} stroke={index === 0 ? "rgba(5, 8, 13, 0.85)" : ACCENT} strokeWidth="1.8" />;
            })}
          </g>
        )}
        {pushed && (
          <g data-oh-forces-advance="">
            <polyline points={pointsOf(pushed)} fill="none" stroke="rgba(5, 8, 13, 0.85)" strokeWidth="7" strokeLinecap="round" />
            <polyline points={pointsOf(pushed)} fill="none" stroke={ACCENT} strokeWidth="3" strokeLinecap="round" strokeDasharray="9 5" />
            {pushedHead && <polyline points={pushedHead} fill="none" stroke={ACCENT} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
          </g>
        )}
        {town && (
          <g data-oh-forces-callup="">
            <circle cx={town[0]} cy={town[1]} r="13" fill="rgba(43, 193, 243, 0.16)" stroke={ACCENT} strokeWidth="2" />
            <path d={`M${town[0] - 5} ${town[1]}H${town[0] + 5}M${town[0]} ${town[1] - 5}V${town[1] + 5}`} stroke={ACCENT} strokeWidth="2.2" strokeLinecap="round" />
          </g>
        )}
      </svg>
    </div>
    </>,
    container,
  );
};

export default ForcesTools;
