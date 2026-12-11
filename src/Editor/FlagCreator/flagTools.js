/*! Open Historia — the flag creator's drawing tools © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// What the tools are and the maths each does between the pointer and the
// core's commands, kept apart from React so it can be tested on its own
// (flagTools.test.js). FlagCanvas.jsx drives these; the core (crates/flagcraft)
// makes the layers.

/**
 * The tool bar, in order. `key` is the shortcut (none while typing in a
 * field), `hint` the line the canvas shows while the tool is in use.
 */
export const TOOLS = [
    { id: "select", key: "v", icon: "select", label: "Select", hint: "Click to select, drag to move. Drag across empty space to select several. Shift adds to the selection; Alt moves without snapping." },
    { id: "direct", key: "a", icon: "direct", label: "Edit points", hint: "Drag a point or a handle. Click the outline to add a point; double-click a point to make it smooth or a corner." },
    { id: "rect", key: "m", icon: "rect", label: "Rectangle", hint: "Drag to draw. Shift: a square. Alt: from the centre." },
    { id: "ellipse", key: "l", icon: "ellipse", label: "Ellipse", hint: "Drag to draw. Shift: a circle. Alt: from the centre." },
    { id: "polygon", key: "", icon: "polygon", label: "Polygon", hint: "Drag to draw. Up and down arrows change the sides as you draw." },
    { id: "star", key: "", icon: "star", label: "Star", hint: "Drag to draw. Up and down arrows change the points, left and right the inner size." },
    { id: "line", key: "\\", icon: "line", label: "Line", hint: "Drag to draw a line. Shift: in steps of 45°. Alt: from the centre." },
    { id: "pen", key: "p", icon: "pen", label: "Pen", hint: "Click for corners, drag for curves. Click the first point to close; Enter or Esc to finish." },
    { id: "pencil", key: "n", icon: "pencil", label: "Pencil", hint: "Draw freely; the stroke is smoothed. End near the start to close it." },
    { id: "eyedropper", key: "i", icon: "eyedropper", label: "Eyedropper", hint: "Click a layer to take its fill and outline for the selection and for what you draw next." },
    { id: "hand", key: "h", icon: "hand", label: "Hand", hint: "Drag to move the view. Hold Space with any tool to do the same." },
];

const BY_KEY = new Map(TOOLS.filter((t) => t.key).map((t) => [t.key, t.id]));

/** The tool a key press picks, or null (letters only without Ctrl, Alt or Cmd). */
export const toolForKey = (event) => {
    if (!event || event.ctrlKey || event.metaKey || event.altKey) return null;
    return BY_KEY.get(String(event.key || "").toLowerCase()) || null;
};

/** Whether a key press belongs to a field being typed in (tool keys then do nothing). */
export const isTyping = (target) => !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || !!target.isContentEditable);

/**
 * Whether Space pressed on `target` is the hand's: not while typing, and not on a button, link or
 * other control, where Space presses it (Finish, Close path, the discard dialog's Discard).
 */
export const spaceIsForHand = (target) => !isTyping(target) && !target?.closest?.("button, a[href], summary, [role='button'], [role='checkbox'], [role='switch'], [role='tab'], [role='menuitem'], [role='option'], [contenteditable='true']");

/** The tools that draw shapes from a dragged box, and the layer kind each makes. */
export const SHAPE_TOOLS = { rect: "rect", ellipse: "ellipse", polygon: "polygon", star: "star" };

/**
 * The box (centre `x`, `y`, size `w`, `h`) dragged from `a` to `b`.
 * `square` keeps the sides equal (Shift), `fromCenter` grows it about `a` (Alt).
 */
export const shapeBox = (a, b, { square = false, fromCenter = false } = {}) => {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    if (square) {
        const s = Math.max(Math.abs(dx), Math.abs(dy));
        dx = (Math.sign(dx) || 1) * s;
        dy = (Math.sign(dy) || 1) * s;
    }
    if (fromCenter) return { x: a.x, y: a.y, w: Math.max(1, Math.abs(dx) * 2), h: Math.max(1, Math.abs(dy) * 2) };
    return { x: a.x + dx / 2, y: a.y + dy / 2, w: Math.max(1, Math.abs(dx)), h: Math.max(1, Math.abs(dy)) };
};

/** `b` turned about `a` to the nearest `step` degrees (Shift on a line or a handle). */
export const constrainAngle = (a, b, step = 45) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const angle = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / ((step * Math.PI) / 180)) * ((step * Math.PI) / 180);
    return { x: a.x + Math.cos(angle) * len, y: a.y + Math.sin(angle) * len };
};

/** A line's two ends dragged from `a` to `b`: in 45° steps (`constrain`), or through `a` (`fromCenter`). */
export const lineEnds = (a, b, { constrain = false, fromCenter = false } = {}) => {
    const end = constrain ? constrainAngle(a, b) : b;
    const start = fromCenter ? { x: 2 * a.x - end.x, y: 2 * a.y - end.y } : a;
    return [start, end];
};

const pt = (p) => [p.x, p.y];
const same = (a, b) => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;

/**
 * Pen anchors (`{p, in, out}` points in flag units; a handle on its point is
 * none) as the core's `nodes`: `{subpaths: [{anchors: [{p: [x, y], in?, out?}], closed}]}`.
 */
export const penNodes = (anchors, closed) => ({
    subpaths: [{
        closed: !!closed,
        anchors: anchors.map((a) => ({
            p: pt(a.p),
            ...(a.in && !same(a.in, a.p) ? { in: pt(a.in) } : {}),
            ...(a.out && !same(a.out, a.p) ? { out: pt(a.out) } : {}),
        })),
    }],
});

const num = (v) => Math.round(v * 100) / 100;

/** SVG path data through pen anchors (what the canvas previews while the pen draws). */
export const penPathD = (anchors, closed = false) => {
    if (!anchors.length) return "";
    const seg = (a, b) => {
        const c1 = a.out || a.p;
        const c2 = b.in || b.p;
        return same(c1, a.p) && same(c2, b.p) ? `L${num(b.p.x)} ${num(b.p.y)}` : `C${num(c1.x)} ${num(c1.y)} ${num(c2.x)} ${num(c2.y)} ${num(b.p.x)} ${num(b.p.y)}`;
    };
    let d = `M${num(anchors[0].p.x)} ${num(anchors[0].p.y)}`;
    for (let i = 1; i < anchors.length; i += 1) d += seg(anchors[i - 1], anchors[i]);
    if (closed && anchors.length > 1) d += `${seg(anchors[anchors.length - 1], anchors[0])}Z`;
    return d;
};

/** The core's nodes JSON (anchors with `p`, `in`, `out` as `[x, y]`) as pen anchors. */
export const anchorsOf = (sub) => (sub?.anchors || []).map((a) => {
    const p = { x: a.p[0], y: a.p[1] };
    return { p, in: a.in ? { x: a.in[0], y: a.in[1] } : p, out: a.out ? { x: a.out[0], y: a.out[1] } : p, smooth: a.kind === "Smooth" };
});

/** SVG path data of the core's nodes JSON (every subpath). */
export const nodesPathD = (nodes) => (nodes?.subpaths || []).map((sub) => penPathD(anchorsOf(sub), sub.closed)).join("");

/** A freehand stroke's points thinned to at least `min` apart (the pointer reports many more). */
export const thinPoints = (points, min) => {
    const out = [];
    for (const p of points) {
        const last = out[out.length - 1];
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= min) out.push(p);
    }
    const end = points[points.length - 1];
    if (end && out.length > 1 && !same(out[out.length - 1], end)) out.push(end);
    return out;
};

/** Whether a freehand stroke ends where it began (within `near`), so it closes. */
export const strokeCloses = (points, near) => points.length > 8 && Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y) <= near;

/** The axis-aligned box `[x0, y0, x1, y1]` round several. */
export const unionBox = (boxes) => {
    const list = boxes.filter(Boolean);
    if (!list.length) return null;
    return [Math.min(...list.map((b) => b[0])), Math.min(...list.map((b) => b[1])), Math.max(...list.map((b) => b[2])), Math.max(...list.map((b) => b[3]))];
};

/** The ids of the state's `boxes` that a marquee from `a` to `b` touches. */
export const idsInMarquee = (boxes, a, b) => {
    const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    return (boxes || []).filter(({ bounds: [bx0, by0, bx1, by1] }) => bx0 <= x1 && bx1 >= x0 && by0 <= y1 && by1 >= y0).map((b) => b.id);
};

/** Ids with every other member of their groups added, in stack order. */
export const withGroups = (ids, layers) => {
    const groups = new Set(layers.filter((l) => ids.includes(l.id) && l.group).map((l) => l.group));
    return layers.filter((l) => ids.includes(l.id) || (l.group && groups.has(l.group))).map((l) => l.id);
};

/**
 * The scale a handle of a selection's box (`[x0, y0, x1, y1]`) gives when
 * dragged to `p`: `{sx, sy, ox, oy}` about the opposite side, or the centre
 * (`fromCenter`). `keepRatio` scales both ways alike.
 */
export const boxScale = (box, hx, hy, p, { keepRatio = false, fromCenter = false } = {}) => {
    const [x0, y0, x1, y1] = box;
    const w = Math.max(1e-6, x1 - x0);
    const h = Math.max(1e-6, y1 - y0);
    const c = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    const o = fromCenter ? c : { x: hx > 0 ? x0 : hx < 0 ? x1 : c.x, y: hy > 0 ? y0 : hy < 0 ? y1 : c.y };
    const reach = (from, to, side, half) => (fromCenter ? (to - from) / half : (to - from) / side);
    let sx = hx ? reach(o.x, p.x, w * hx, (w / 2) * hx) : 1;
    let sy = hy ? reach(o.y, p.y, h * hy, (h / 2) * hy) : 1;
    // Never flat: a box dragged onto its own far side is kept a hair wide.
    const floor = (s) => (Math.abs(s) < 0.01 ? (s < 0 ? -0.01 : 0.01) : s);
    sx = floor(sx);
    sy = floor(sy);
    if (keepRatio) {
        const s = hx && hy ? (Math.abs(sx) > Math.abs(sy) ? sx : sy) : hx ? sx : sy;
        sx = Math.sign(sx) * Math.abs(s);
        sy = Math.sign(sy) * Math.abs(s);
    }
    return { sx, sy, ox: o.x, oy: o.y };
};

/** The zoom steps the zoom buttons and keys go through (flag units to screen pixels). */
export const ZOOM_STEPS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16];
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 32;

/** The next zoom step in (`dir` 1) or out (-1) from `zoom`. */
export const stepZoom = (zoom, dir) => {
    if (dir > 0) return ZOOM_STEPS.find((z) => z > zoom * 1.001) ?? MAX_ZOOM;
    return [...ZOOM_STEPS].reverse().find((z) => z < zoom * 0.999) ?? MIN_ZOOM;
};

/**
 * A view zoomed to `zoom` about the screen point `at` (stage pixels): the
 * flag point under `at` stays under it. A view is `{zoom, x, y}`, the flag's
 * top left corner on the stage.
 */
export const zoomAbout = (view, zoom, at) => {
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    const fx = (at.x - view.x) / view.zoom;
    const fy = (at.y - view.y) / view.zoom;
    return { zoom: z, x: at.x - fx * z, y: at.y - fy * z };
};

/** The view that fits a flag of `width` by `height` in a stage, with `pad` pixels round it. */
export const fitView = (stage, width, height, pad = 20) => {
    const zoom = Math.max(MIN_ZOOM, Math.min((stage.w - pad * 2) / width, (stage.h - pad * 2) / height));
    return { zoom, x: (stage.w - width * zoom) / 2, y: (stage.h - height * zoom) / 2 };
};
