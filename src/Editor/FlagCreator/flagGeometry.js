/*! Open Historia — the flag creator's transform maths © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The maths the canvas does between the pointer and the core: a layer's box,
// and the patch a resize or rotate handle sends. Kept apart from React so it
// can be tested on its own (flagGeometry.test.js).

/**
 * A layer's box with every field the maths reads present. The core leaves a
 * field out of its JSON when it holds the default (`rot` 0, `flipX` false),
 * so a layer as the state carries it may have no `rot` at all; reading that
 * as a number gave NaN, and a resize sent `x/y/w/h: NaN` (`null` in JSON),
 * which the core ignores: nothing resized unless the layer had been turned.
 */
export const layerBox = (l) => ({
    x: Number.isFinite(l?.x) ? l.x : 0,
    y: Number.isFinite(l?.y) ? l.y : 0,
    w: Number.isFinite(l?.w) ? l.w : 1,
    h: Number.isFinite(l?.h) ? l.h : 1,
    rot: Number.isFinite(l?.rot) ? l.rot : 0,
});

/** Symbols, stars and the like keep their shape when a corner is dragged (Shift frees them). */
export const KEEP_ASPECT = new Set(["symbol", "text", "star", "polygon", "artwork", "image"]);

const MIN_SIDE = 2;

/**
 * The patch a resize handle sends. `layer` is the layer as the drag began,
 * `hx`/`hy` the handle (-1, 0 or 1 on each axis), `p` the pointer in flag
 * units. `keepRatio` keeps the proportions (corner handles), `fromCenter`
 * resizes about the centre instead of the opposite side.
 */
export const resizePatch = (layer, hx, hy, p, { keepRatio = false, fromCenter = false } = {}) => {
    const L = layerBox(layer);
    const rad = (L.rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const v = { x: p.x - L.x, y: p.y - L.y };
    const local = { x: v.x * cos + v.y * sin, y: -v.x * sin + v.y * cos };
    // The fixed point: the opposite side, or the centre.
    const anchor = fromCenter ? { x: 0, y: 0 } : { x: (-hx * L.w) / 2, y: (-hy * L.h) / 2 };
    const span = (d) => (fromCenter ? 2 : 1) * Math.abs(d);
    let w = hx ? Math.max(MIN_SIDE, span(local.x - anchor.x)) : L.w;
    let h = hy ? Math.max(MIN_SIDE, span(local.y - anchor.y)) : L.h;
    if (keepRatio) {
        // A corner scales by whichever side moved further; a side handle carries the other with it.
        const s = hx && hy ? Math.max(w / L.w, h / L.h) : hx ? w / L.w : h / L.h;
        w = Math.max(MIN_SIDE, L.w * s);
        h = Math.max(MIN_SIDE, L.h * s);
    }
    let c = { x: 0, y: 0 };
    if (!fromCenter) {
        const sx = hx ? (Math.sign(local.x - anchor.x) || hx) : 0;
        const sy = hy ? (Math.sign(local.y - anchor.y) || hy) : 0;
        c = { x: hx ? anchor.x + (sx * w) / 2 : 0, y: hy ? anchor.y + (sy * h) / 2 : 0 };
    }
    return { x: L.x + c.x * cos - c.y * sin, y: L.y + c.x * sin + c.y * cos, w, h };
};

/** The rotation a rotate handle at `p` gives (Shift: 15° steps; otherwise a soft stop at each 45°). */
export const rotateValue = (layer, p, { steps = false } = {}) => {
    const L = layerBox(layer);
    let rot = (Math.atan2(p.y - L.y, p.x - L.x) * 180) / Math.PI + 90;
    if (steps) rot = Math.round(rot / 15) * 15;
    else {
        const near = Math.round(rot / 45) * 45;
        if (Math.abs(rot - near) < 3) rot = near;
    }
    return ((rot + 180) % 360 + 360) % 360 - 180;
};
