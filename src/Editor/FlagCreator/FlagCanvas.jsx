/*! Open Historia — the flag creator's canvas © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { C } from "./flagCreatorStyle.js";

// The flag is drawn from the core's SVG as a picture (an <img>-style decode
// onto a canvas, so nothing in it can run), and a second SVG on top holds the
// selection box, its handles and the snap guides. Mouse, pen and touch all
// come in as pointer events.

const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
// Symbols, stars and the like keep their shape when a corner is dragged (Shift
// frees them); stripes and plain shapes stretch freely (Shift keeps them).
const KEEP_ASPECT = new Set(["symbol", "text", "star", "polygon", "artwork", "image"]);
const SNAP_PX = 8;
// Handles a finger can hold on a touch screen; small ones under a mouse.
const coarsePointer = () => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;

const useBox = (ref) => {
    const [box, setBox] = useState({ w: 0, h: 0 });
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref]);
    return box;
};

const FlagCanvas = ({ editor, state, svg, guides, run, multi }) => {
    const stageRef = useRef(null);
    const canvasRef = useRef(null);
    const overlayRef = useRef(null);
    const drag = useRef(null);
    const gestureSeq = useRef(0);
    const stage = useBox(stageRef);
    const width = state?.width || 900;
    const height = state?.height || 600;
    const pad = 20;
    const scale = Math.max(0.05, Math.min((stage.w - pad * 2) / width, (stage.h - pad * 2) / height));
    const cssW = Math.max(1, Math.floor(width * scale));
    const cssH = Math.max(1, Math.floor(height * scale));

    // Draw the newest SVG; an older one that finishes decoding later is dropped,
    // and the last frame stays up while the next decodes (no flicker on drags).
    const drawn = useRef(0);
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !svg) return undefined;
        const ticket = ++drawn.current;
        const dpr = Math.min(3, window.devicePixelRatio || 1);
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        const img = new globalThis.Image();
        img.onload = () => {
            if (ticket !== drawn.current) return;
            canvas.width = Math.round(cssW * dpr);
            canvas.height = Math.round(cssH * dpr);
            const ctx = canvas.getContext("2d");
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        };
        img.src = url;
        return () => URL.revokeObjectURL(url);
    }, [svg, cssW, cssH]);

    const layers = state?.doc?.layers || [];
    const selection = state?.selection || [];
    const byId = new Map(layers.map((l) => [l.id, l]));
    const selected = selection.map((id) => byId.get(id)).filter(Boolean);
    const single = selected.length === 1 && !selected[0].locked ? selected[0] : null;

    const toFlag = (event) => {
        const rect = overlayRef.current.getBoundingClientRect();
        return { x: ((event.clientX - rect.left) / rect.width) * width, y: ((event.clientY - rect.top) / rect.height) * height };
    };

    const layerIn = (reply, id) => reply?.state?.doc?.layers?.find((l) => l.id === id);

    const onPointerDown = (event) => {
        if (event.button > 0 || !editor) return;
        const p = toFlag(event);
        const handle = event.target?.dataset?.handle;
        if (handle && single) {
            const gesture = `${handle === "rotate" ? "rotate" : "resize"}-${++gestureSeq.current}`;
            const [hx, hy] = handle === "rotate" ? [0, 0] : handle.split(",").map(Number);
            drag.current = { kind: handle === "rotate" ? "rotate" : "resize", id: single.id, hx, hy, layer: { ...single }, gesture };
            overlayRef.current.setPointerCapture(event.pointerId);
            event.preventDefault();
            return;
        }
        const hit = editor.hit(p.x, p.y) || null;
        const toggling = multi || event.shiftKey || event.ctrlKey || event.metaKey;
        if (!hit) {
            if (!toggling && selection.length) run({ cmd: "select", ids: [] });
            return;
        }
        let ids = selection;
        if (toggling) {
            ids = selection.includes(hit) ? selection.filter((id) => id !== hit) : [...selection, hit];
            run({ cmd: "select", ids });
            return;
        }
        if (!selection.includes(hit)) {
            ids = [hit];
            run({ cmd: "select", ids });
        }
        const primary = byId.get(hit);
        drag.current = { kind: "move", ids, primary: hit, start: p, origin: { x: primary.x, y: primary.y }, at: { x: primary.x, y: primary.y }, moved: false, gesture: `move-${++gestureSeq.current}` };
        overlayRef.current.setPointerCapture(event.pointerId);
        event.preventDefault();
    };

    const onPointerMove = (event) => {
        const d = drag.current;
        if (!d) return;
        const p = toFlag(event);
        if (d.kind === "move") {
            const want = { x: p.x - d.start.x, y: p.y - d.start.y };
            if (!d.moved && Math.hypot(want.x, want.y) * scale < 3) return;
            d.moved = true;
            const have = { x: d.at.x - d.origin.x, y: d.at.y - d.origin.y };
            const reply = run({ cmd: "move", ids: d.ids, dx: want.x - have.x, dy: want.y - have.y, gesture: d.gesture, snap: event.altKey ? undefined : SNAP_PX / scale });
            const moved = layerIn(reply, d.primary);
            if (moved) d.at = { x: moved.x, y: moved.y };
            return;
        }
        const L = d.layer;
        const rad = (L.rot * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        if (d.kind === "rotate") {
            let rot = (Math.atan2(p.y - L.y, p.x - L.x) * 180) / Math.PI + 90;
            if (event.shiftKey) rot = Math.round(rot / 15) * 15;
            else {
                const near = Math.round(rot / 45) * 45;
                if (Math.abs(rot - near) < 3) rot = near;
            }
            rot = ((rot + 180) % 360 + 360) % 360 - 180;
            d.moved = true;
            run({ cmd: "set", ids: [d.id], patch: { rot }, gesture: d.gesture });
            return;
        }
        const v = { x: p.x - L.x, y: p.y - L.y };
        const local = { x: v.x * cos + v.y * sin, y: -v.x * sin + v.y * cos };
        const anchor = { x: (-d.hx * L.w) / 2, y: (-d.hy * L.h) / 2 };
        let w = d.hx ? Math.max(2, Math.abs(local.x - anchor.x)) : L.w;
        let h = d.hy ? Math.max(2, Math.abs(local.y - anchor.y)) : L.h;
        if (d.hx && d.hy && KEEP_ASPECT.has(L.kind) !== event.shiftKey) {
            const s = Math.max(w / L.w, h / L.h);
            w = L.w * s;
            h = L.h * s;
        }
        const sx = d.hx ? (Math.sign(local.x - anchor.x) || d.hx) : 0;
        const sy = d.hy ? (Math.sign(local.y - anchor.y) || d.hy) : 0;
        const c = { x: d.hx ? anchor.x + (sx * w) / 2 : 0, y: d.hy ? anchor.y + (sy * h) / 2 : 0 };
        d.moved = true;
        run({ cmd: "set", ids: [d.id], patch: { x: L.x + c.x * cos - c.y * sin, y: L.y + c.x * sin + c.y * cos, w, h }, gesture: d.gesture });
    };

    const onPointerUp = () => {
        const d = drag.current;
        drag.current = null;
        if (d?.moved) run({ cmd: "endGesture" });
    };

    const px = 1 / scale;
    const grip = coarsePointer() ? 14 : 8;
    const box = (l, key) => (
        <g key={key} transform={`translate(${l.x} ${l.y}) rotate(${l.rot || 0})`}>
            <rect x={-l.w / 2} y={-l.h / 2} width={l.w} height={l.h} fill="none" style={{ stroke: C.accent }} strokeWidth={1.5 * px} strokeDasharray={l.locked ? `${4 * px} ${3 * px}` : undefined} />
        </g>
    );

    return (
        <div ref={stageRef} style={{ position: "relative", flex: 1, minWidth: 0, minHeight: 0, background: C.stage, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ position: "relative", width: cssW, height: cssH, boxShadow: "0 0 0 1px rgba(255,255,255,0.16), 0 12px 32px rgba(0,0,0,0.5)" }}>
                <canvas ref={canvasRef} aria-hidden="true" style={{ position: "absolute", inset: 0, width: cssW, height: cssH, display: "block" }} />
                <svg
                    ref={overlayRef}
                    role="application"
                    aria-label="Flag canvas"
                    viewBox={`0 0 ${width} ${height}`}
                    width={cssW}
                    height={cssH}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    style={{ position: "absolute", inset: 0, overflow: "visible", touchAction: "none", cursor: "default" }}
                >
                    {(guides || []).map((g, i) => (g.axis === "x"
                        ? <line key={`g${i}`} x1={g.at} x2={g.at} y1={-height} y2={height * 2} style={{ stroke: C.accent }} strokeWidth={px} strokeDasharray={`${5 * px} ${4 * px}`} />
                        : <line key={`g${i}`} y1={g.at} y2={g.at} x1={-width} x2={width * 2} style={{ stroke: C.accent }} strokeWidth={px} strokeDasharray={`${5 * px} ${4 * px}`} />))}
                    {selected.map((l) => box(l, l.id))}
                    {single && (
                        <g transform={`translate(${single.x} ${single.y}) rotate(${single.rot || 0})`}>
                            <line x1={0} y1={-single.h / 2} x2={0} y2={-single.h / 2 - 24 * px} style={{ stroke: C.accent }} strokeWidth={1.5 * px} />
                            {/* What is drawn stays small; what a finger or the mouse can grab is larger and unseen. */}
                            <circle cx={0} cy={-single.h / 2 - 24 * px} r={6 * px} fill="#f4f4f5" style={{ stroke: C.accent, pointerEvents: "none" }} strokeWidth={1.5 * px} />
                            <circle data-handle="rotate" cx={0} cy={-single.h / 2 - 24 * px} r={(grip + 2) * px} fill="transparent" style={{ cursor: "grab" }} />
                            {HANDLES.map(([hx, hy]) => (
                                <g key={`${hx},${hy}`}>
                                    <rect x={(hx * single.w) / 2 - 5 * px} y={(hy * single.h) / 2 - 5 * px} width={10 * px} height={10 * px} rx={2 * px} fill="#f4f4f5" style={{ stroke: "#0b0b0d", pointerEvents: "none" }} strokeWidth={1.2 * px} />
                                    <rect
                                        data-handle={`${hx},${hy}`}
                                        x={(hx * single.w) / 2 - grip * px}
                                        y={(hy * single.h) / 2 - grip * px}
                                        width={2 * grip * px}
                                        height={2 * grip * px}
                                        fill="transparent"
                                        style={{ cursor: hx && hy ? "nwse-resize" : hx ? "ew-resize" : "ns-resize" }}
                                    />
                                </g>
                            ))}
                        </g>
                    )}
                </svg>
            </div>
        </div>
    );
};

export default FlagCanvas;
