/*! Open Historia — set the far edge of an advance with the right mouse button. AGPL-3.0-or-later (see LICENSE). */
import { borderGesture } from "./borderPlanInk.js";

// Listen before the map's rotate gesture. Ordinary pan, selection, zoom
// and right drags without a front keep their usual behaviour.
export const watchOffensiveLine = (map, preview, accept) => {
  const box = map.getContainer();
  let pen;
  const onMap = element => box.contains(element) &&
    !element?.closest?.("button,input,select,textarea,a,[role=dialog],.maplibregl-ctrl");
  const stop = event => { event.preventDefault(); event.stopPropagation(); };
  const cancel = () => {
    if (!pen) return;
    if (box.hasPointerCapture?.(pen.id)) box.releasePointerCapture(pen.id);
    pen = null;
    preview(null);
  };
  const pos = event => {
    const rect = box.getBoundingClientRect();
    const p = map.unproject([event.clientX - rect.left, event.clientY - rect.top]);
    return [p.lng, p.lat];
  };
  const down = event => {
    if (event.button !== 2 || event.isPrimary === false || !onMap(event.target)) return;
    stop(event);
    const start = pos(event);
    pen = { id: event.pointerId, x: event.clientX, y: event.clientY, path: [start], last: event };
    try { box.setPointerCapture(event.pointerId); } catch { /* window still sees the drag */ }
  };
  const move = event => {
    if (!pen || event.pointerId !== pen.id) return;
    stop(event);
    if (Math.hypot(event.clientX - pen.last.clientX, event.clientY - pen.last.clientY) < 5) return;
    pen.last = event;
    pen.path.push(pos(event));
    preview(pen.path.slice());
  };
  const up = event => {
    if (!pen || event.pointerId !== pen.id) return;
    stop(event);
    const drag = pen;
    cancel();
    if (!onMap(document.elementFromPoint(event.clientX, event.clientY))) return;
    const span = Math.hypot(event.clientX - drag.x, event.clientY - drag.y);
    const points = borderGesture("objective", span, span, drag.path[0], pos(event), drag.path);
    if (points.length > 1) accept(points);
  };
  const key = e => { if (pen && e.key === "Escape") { stop(e); cancel(); } };
  const right = e => { if ((e.type === "contextmenu" || e.button === 2) && onMap(e.target)) stop(e); };
  const handlers = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel,
    mousedown: right, contextmenu: right, keydown: key, blur: cancel };
  for (const [type, handler] of Object.entries(handlers)) window.addEventListener(type, handler, true);
  return () => {
    for (const [type, handler] of Object.entries(handlers)) window.removeEventListener(type, handler, true);
    cancel();
  };
};
