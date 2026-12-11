/*! Open Historia — the flag creator's canvas © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { C, button, field, iconButton } from "./flagCreatorStyle.js";
import { Icon } from "./flagCreatorIcons.jsx";
import { KEEP_ASPECT, layerBox, resizePatch, rotateValue } from "./flagGeometry.js";
import {
    SHAPE_TOOLS, TOOLS, anchorsOf, boxScale, constrainAngle, fitView, idsInMarquee, lineEnds, nodesPathD, penNodes, penPathD,
    shapeBox, spaceIsForHand, stepZoom, strokeCloses, thinPoints, unionBox, withGroups, zoomAbout,
} from "./flagTools.js";

// The flag is drawn from the core's SVG as a picture (an <img>, so nothing in
// it can run, drawn sharp at any zoom), and an SVG on top holds what the tools
// show: the selection's box and handles, points and handles being edited, the
// path the pen or pencil is drawing, the marquee, the grid and snap guides.
// Mouse, pen and touch all come in as pointer events; two fingers pinch and pan.

const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const SNAP_PX = 8;
const DRAG_PX = 3;
const DEFAULT_SHAPE = 120;
const coarsePointer = () => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const deg = (r) => (r * 180) / Math.PI;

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

// The colour a line is drawn in: the outline colour, else the fill's, else black.
const lineColour = (style) => style.stroke || (typeof style.fill === "string" && style.fill !== "none" ? style.fill : "#000000");

const NumberOption = ({ label, value, min, max, step = 1, onChange }) => (
    <label style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem", fontSize: "0.72rem", color: C.muted }}>
        {label}
        <input
            type="number"
            inputMode="decimal"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(e) => { const n = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n))); }}
            style={{ ...field, width: "3.6rem", padding: "0.25rem 0.35rem" }}
        />
    </label>
);

const FlagCanvas = ({ editor, state, svg, guides, run, multi, tool, setTool, options, setOptions, drawStyle, setDrawStyle, apiRef, isMobile }) => {
    const stageRef = useRef(null);
    const overlayRef = useRef(null);
    const drag = useRef(null);
    const pointers = useRef(new Map());
    const gestureSeq = useRef(0);
    const stage = useBox(stageRef);
    const width = state?.width || 900;
    const height = state?.height || 600;

    // --- the view: zoom and pan --------------------------------------------------------------
    const [view, setView] = useState(null);
    const fitted = useRef(true);
    const pad = isMobile ? 10 : 24;
    const fit = fitView(stage, width, height, pad);
    useEffect(() => {
        if (fitted.current && stage.w > 0) setView(fitView(stage, width, height, pad));
    }, [stage.w, stage.h, width, height, pad]); // eslint-disable-line react-hooks/exhaustive-deps
    const v = view && stage.w > 0 ? view : fit;
    const zoomTo = (zoom, at = { x: stage.w / 2, y: stage.h / 2 }) => {
        fitted.current = false;
        setView(zoomAbout(v, zoom, at));
    };
    const fitNow = () => {
        fitted.current = true;
        setView(fitView(stage, width, height, pad));
    };
    const actualSize = () => zoomTo(1);

    // --- the picture: the newest SVG once decoded (the last stays up meanwhile) ---------------
    const [picture, setPicture] = useState(null);
    useEffect(() => {
        if (!svg) return undefined;
        let live = true;
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        const img = new globalThis.Image();
        img.onload = () => {
            if (!live) {
                URL.revokeObjectURL(url);
                return;
            }
            setPicture((old) => {
                if (old) URL.revokeObjectURL(old);
                return url;
            });
        };
        img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
        return () => { live = false; };
    }, [svg]);
    const pictureRef = useRef(null);
    pictureRef.current = picture;
    useEffect(() => () => { if (pictureRef.current) URL.revokeObjectURL(pictureRef.current); }, []);

    // --- what is selected ---------------------------------------------------------------------
    const layers = state?.doc?.layers || [];
    const selection = state?.selection || [];
    const byId = new Map(layers.map((l) => [l.id, l]));
    const selected = selection.map((id) => byId.get(id)).filter(Boolean);
    const movable = selected.filter((l) => !l.locked);
    const single = selected.length === 1 && !selected[0].locked ? selected[0] : null;
    const boxOf = new Map((state?.boxes || []).map((b) => [b.id, b.bounds]));
    const selBox = movable.length > 1 ? unionBox(movable.map((l) => boxOf.get(l.id))) : null;

    // The point editing tool works on one path layer.
    const editing = tool === "direct" && single && single.kind === "path" ? single : null;
    let nodes = null;
    if (editing && editor) {
        try { nodes = JSON.parse(editor.nodes(editing.id) || "null"); } catch { nodes = null; }
    }
    const [selNodes, setSelNodes] = useState([]);
    const editingId = editing?.id;
    useEffect(() => { setSelNodes([]); }, [editingId]);
    const anchorAt = (key) => {
        const [s, i] = key.split(",").map(Number);
        return anchorsOf(nodes?.subpaths?.[s])[i];
    };

    // --- what is being drawn ------------------------------------------------------------------
    const [pen, setPen] = useState([]);
    const penRef = useRef([]);
    penRef.current = pen;
    const [hover, setHover] = useState(null);
    const [pencil, setPencil] = useState([]);
    const pencilRef = useRef([]);
    const [marquee, setMarquee] = useState(null);
    const [liveGuides, setLiveGuides] = useState([]);
    const [spaceHeld, setSpaceHeld] = useState(false);
    const [panning, setPanning] = useState(false);

    const px = 1 / v.zoom;
    const grip = coarsePointer() ? 14 : 8;
    const style = drawStyle;

    const toFlag = (event) => {
        const rect = stageRef.current.getBoundingClientRect();
        return { x: (event.clientX - rect.left - v.x) / v.zoom, y: (event.clientY - rect.top - v.y) / v.zoom };
    };
    const toStage = (event) => {
        const rect = stageRef.current.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const snapPoint = (p, exclude = []) => {
        if (!options.snap || !editor) {
            if (liveGuides.length) setLiveGuides([]);
            return p;
        }
        const r = JSON.parse(editor.snap(p.x, p.y, SNAP_PX / v.zoom, options.grid ? options.gridSize : 0, JSON.stringify(exclude)));
        setLiveGuides(r.guides || []);
        return { x: r.x, y: r.y };
    };
    const nextGesture = (kind) => `${kind}-${++gestureSeq.current}`;

    // --- the pen ------------------------------------------------------------------------------
    const finishPen = (closed = false) => {
        const anchors = penRef.current;
        penRef.current = [];
        setPen([]);
        setHover(null);
        setLiveGuides([]);
        if (anchors.length < 2) return;
        run({
            cmd: "addPath",
            nodes: penNodes(anchors, closed),
            fill: closed ? style.fill : "none",
            stroke: closed ? style.stroke || "" : lineColour(style),
            strokeWidth: style.strokeWidth || 6,
        });
    };
    useEffect(() => {
        if (tool !== "pen" && penRef.current.length) finishPen(false);
        setHover(null);
        setLiveGuides([]);
    }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

    // --- keys the canvas answers first (FlagCreator asks it before its own) --------------------
    const onKey = (event) => {
        const key = event.key;
        const d = drag.current;
        if (d?.kind === "shape" && (d.toolKind === "polygon" || d.toolKind === "star") && key.startsWith("Arrow")) {
            const patch = {};
            if (d.toolKind === "polygon" && (key === "ArrowUp" || key === "ArrowDown")) {
                patch.sides = Math.min(12, Math.max(3, options.sides + (key === "ArrowUp" ? 1 : -1)));
                setOptions({ ...options, sides: patch.sides });
            } else if (d.toolKind === "star" && (key === "ArrowUp" || key === "ArrowDown")) {
                patch.points = Math.min(24, Math.max(3, options.points + (key === "ArrowUp" ? 1 : -1)));
                setOptions({ ...options, points: patch.points });
            } else if (d.toolKind === "star") {
                patch.inner = Math.min(0.95, Math.max(0.05, Math.round((options.inner + (key === "ArrowRight" ? 0.05 : -0.05)) * 100) / 100));
                setOptions({ ...options, inner: patch.inner });
            }
            if (d.id && Object.keys(patch).length) run({ cmd: "set", ids: [d.id], patch, gesture: d.gesture });
            return true;
        }
        if (tool === "pen" && pen.length) {
            if (key === "Enter" || key === "Escape") {
                finishPen(false);
                return true;
            }
            if (key === "Backspace" || key === "Delete") {
                setPen(pen.slice(0, -1));
                return true;
            }
        }
        if (editing && selNodes.length) {
            const list = selNodes.map((k) => k.split(",").map(Number));
            if (key === "Delete" || key === "Backspace") {
                run({ cmd: "deleteNodes", id: editing.id, nodes: list });
                setSelNodes([]);
                return true;
            }
            if (key.startsWith("Arrow")) {
                const step = event.shiftKey ? 10 : 1;
                run({ cmd: "moveNodes", id: editing.id, nodes: list, dx: key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0, dy: key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0 });
                return true;
            }
            if (key === "Escape") {
                setSelNodes([]);
                return true;
            }
        }
        if ((event.ctrlKey || event.metaKey) && (key === "0" || key === "1")) {
            if (key === "0") fitNow();
            else actualSize();
            return true;
        }
        if (!event.ctrlKey && !event.metaKey && (key === "+" || key === "=" || key === "-")) {
            zoomTo(stepZoom(v.zoom, key === "-" ? -1 : 1));
            return true;
        }
        return false;
    };
    // `dragging`: a drag is under way (FlagCreator holds undo and redo back until it ends: undoing
    // under a drag would leave it working from a layer that is no longer there).
    if (apiRef) apiRef.current = { onKey, finishPen, drawing: () => penRef.current.length > 0, dragging: () => !!drag.current && drag.current.kind !== "pinch" };

    // Space held: the hand, whatever the tool.
    useEffect(() => {
        const down = (event) => {
            if (event.key === " " && spaceIsForHand(event.target)) {
                event.preventDefault();
                setSpaceHeld(true);
            }
        };
        const up = (event) => { if (event.key === " ") setSpaceHeld(false); };
        const blur = () => setSpaceHeld(false);
        window.addEventListener("keydown", down, true);
        window.addEventListener("keyup", up, true);
        window.addEventListener("blur", blur);
        return () => {
            window.removeEventListener("keydown", down, true);
            window.removeEventListener("keyup", up, true);
            window.removeEventListener("blur", blur);
        };
    }, []);

    // The wheel zooms about the pointer, Shift+wheel pans (not passive, so the page does not scroll).
    const viewRef = useRef(v);
    viewRef.current = v;
    useEffect(() => {
        const el = stageRef.current;
        if (!el) return undefined;
        const wheel = (event) => {
            event.preventDefault();
            const rect = el.getBoundingClientRect();
            const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
            const cur = viewRef.current;
            fitted.current = false;
            if (event.shiftKey && !event.ctrlKey) {
                setView({ ...cur, x: cur.x - (event.deltaY || event.deltaX) });
                return;
            }
            const factor = Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * (event.ctrlKey ? 0.01 : 0.0025));
            setView(zoomAbout(cur, cur.zoom * factor, at));
        };
        el.addEventListener("wheel", wheel, { passive: false });
        return () => el.removeEventListener("wheel", wheel);
    }, []);

    // --- pointer ------------------------------------------------------------------------------
    const endDrag = () => {
        const d = drag.current;
        drag.current = null;
        if (d?.gesture && d.moved) run({ cmd: "endGesture" });
    };

    const takeStyle = (l) => {
        const next = { fill: l.fill, stroke: l.stroke || "", strokeWidth: l.strokeWidth || drawStyle.strokeWidth, strokeJoin: l.strokeJoin || "round", strokeCap: l.strokeCap || "butt" };
        setDrawStyle(next);
        const targets = selection.filter((id) => id !== l.id);
        if (targets.length) run({ cmd: "set", ids: targets, patch: { fill: next.fill, stroke: next.stroke, strokeWidth: l.strokeWidth || 0, strokeJoin: next.strokeJoin, strokeCap: next.strokeCap } });
    };

    const addShape = (kind, box, gesture) => ({
        cmd: "add",
        kind,
        ...box,
        fill: style.fill,
        stroke: style.stroke || "",
        strokeWidth: style.stroke ? style.strokeWidth || 6 : undefined,
        strokeJoin: style.stroke ? style.strokeJoin : undefined,
        ...(kind === "rect" && options.corner ? { corner: options.corner } : {}),
        ...(kind === "polygon" ? { sides: options.sides } : {}),
        ...(kind === "star" ? { points: options.points, inner: options.inner } : {}),
        gesture,
    });

    const onPointerDown = (event) => {
        if (!editor) return;
        stageRef.current?.focus?.({ preventScroll: true });
        pointers.current.set(event.pointerId, toStage(event));
        if (pointers.current.size === 2) {
            // A second finger: pinch and pan, whatever was under way.
            // (The first finger's pen point was the pinch's start, not a point.)
            if (drag.current?.kind === "pen") {
                penRef.current = penRef.current.slice(0, -1);
                setPen(penRef.current);
            }
            endDrag();
            setLiveGuides([]);
            pencilRef.current = [];
            setPencil([]);
            setMarquee(null);
            const [a, b] = [...pointers.current.values()];
            drag.current = { kind: "pinch", dist: Math.max(1, dist(a, b)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: v };
            return;
        }
        if (pointers.current.size > 2) return;
        overlayRef.current?.setPointerCapture?.(event.pointerId);
        if (event.button === 1 || tool === "hand" || spaceHeld) {
            drag.current = { kind: "pan", start: toStage(event), view: v };
            setPanning(true);
            event.preventDefault();
            return;
        }
        if (event.button > 0) return;
        event.preventDefault();
        const p = toFlag(event);
        const target = event.target?.dataset || {};

        if (tool === "select") {
            if (target.handle && (single || selBox)) {
                const rotate = target.handle === "rotate";
                const [hx, hy] = rotate ? [0, 0] : target.handle.split(",").map(Number);
                if (!selBox) {
                    drag.current = { kind: rotate ? "rotate" : "resize", id: single.id, hx, hy, layer: { ...single }, gesture: nextGesture(rotate ? "rotate" : "resize") };
                } else {
                    const c = { x: (selBox[0] + selBox[2]) / 2, y: (selBox[1] + selBox[3]) / 2 };
                    drag.current = { kind: rotate ? "rotate-many" : "scale-many", ids: movable.map((l) => l.id), hx, hy, box: selBox, c, start: p, gesture: nextGesture(rotate ? "rotate" : "scale") };
                }
                return;
            }
            const hit = editor.hit(p.x, p.y) || null;
            const toggling = multi || event.shiftKey || event.ctrlKey || event.metaKey;
            if (!hit) {
                drag.current = { kind: "marquee", start: p, add: toggling };
                return;
            }
            const members = withGroups([hit], layers);
            if (toggling) {
                const on = selection.includes(hit);
                const ids = on ? selection.filter((id) => !members.includes(id)) : [...selection, ...members.filter((id) => !selection.includes(id))];
                run({ cmd: "select", ids });
                return;
            }
            let ids = selection;
            if (!selection.includes(hit)) {
                ids = members;
                run({ cmd: "select", ids });
            }
            const primary = byId.get(hit);
            drag.current = { kind: "move", ids, primary: hit, start: p, origin: { x: primary.x, y: primary.y }, at: { x: primary.x, y: primary.y }, moved: false, gesture: nextGesture("move") };
            return;
        }

        if (tool === "direct") {
            if (editing && target.node) {
                const key = target.node;
                const picked = event.shiftKey ? (selNodes.includes(key) ? selNodes.filter((k) => k !== key) : [...selNodes, key]) : selNodes.includes(key) ? selNodes : [key];
                setSelNodes(picked);
                const a = anchorAt(key);
                if (a && picked.includes(key)) drag.current = { kind: "node", id: editing.id, nodes: picked.map((k) => k.split(",").map(Number)), start: p, origin: a.p, moved: false, gesture: nextGesture("node") };
                return;
            }
            if (editing && target.nodeHandle) {
                const [s, i, side] = target.nodeHandle.split(",");
                drag.current = { kind: "nodeHandle", id: editing.id, node: [Number(s), Number(i)], out: side === "out", anchor: anchorAt(`${s},${i}`)?.p, gesture: nextGesture("handle") };
                return;
            }
            if (editing) {
                const near = JSON.parse(editor.nearest(editing.id, p.x, p.y) || "null");
                if (near && near.distance * v.zoom <= 8) {
                    run({ cmd: "insertNode", id: editing.id, segment: near.segment, t: near.t });
                    setSelNodes([`${near.segment[0]},${near.segment[1] + 1}`]);
                    return;
                }
            }
            const hit = editor.hit(p.x, p.y) || null;
            if (hit) {
                if (!(selection.length === 1 && selection[0] === hit)) run({ cmd: "select", ids: [hit] });
            } else {
                if (selection.length) run({ cmd: "select", ids: [] });
                setSelNodes([]);
            }
            return;
        }

        if (SHAPE_TOOLS[tool] || tool === "line") {
            drag.current = { kind: tool === "line" ? "line" : "shape", toolKind: SHAPE_TOOLS[tool], start: snapPoint(p), id: null, moved: false, gesture: nextGesture("draw") };
            return;
        }

        if (tool === "pen") {
            const anchors = penRef.current;
            const near = (a) => dist(a.p, p) * v.zoom <= grip + 4;
            if (anchors.length >= 2 && near(anchors[0])) {
                drag.current = { kind: "pen-end", closed: anchors.length >= 3 };
                return;
            }
            if (anchors.length >= 2 && near(anchors[anchors.length - 1])) {
                drag.current = { kind: "pen-end", closed: false };
                return;
            }
            const at = snapPoint(anchors.length && event.shiftKey ? constrainAngle(anchors[anchors.length - 1].p, p) : p);
            const next = [...anchors, { p: at, in: at, out: at }];
            penRef.current = next;
            setPen(next);
            drag.current = { kind: "pen", index: anchors.length, start: p, moved: false };
            return;
        }

        if (tool === "pencil") {
            drag.current = { kind: "pencil" };
            pencilRef.current = [p];
            setPencil([p]);
            return;
        }

        if (tool === "eyedropper") {
            const hit = editor.hit(p.x, p.y);
            const l = hit && byId.get(hit);
            if (l && l.kind !== "artwork" && l.kind !== "image") takeStyle(l);
        }
    };

    const onPointerMove = (event) => {
        if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, toStage(event));
        const d = drag.current;
        if (!editor) return;
        const p = toFlag(event);
        if (!d) {
            if (tool === "pen" && pen.length && event.pointerType !== "touch") {
                setHover(snapPoint(event.shiftKey ? constrainAngle(pen[pen.length - 1].p, p) : p));
            }
            return;
        }
        if (d.kind === "pinch") {
            const pts = [...pointers.current.values()];
            if (pts.length < 2) return;
            const [a, b] = pts;
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            const z = zoomAbout(d.view, d.view.zoom * (dist(a, b) / d.dist), d.mid);
            fitted.current = false;
            setView({ ...z, x: z.x + mid.x - d.mid.x, y: z.y + mid.y - d.mid.y });
            return;
        }
        if (d.kind === "pan") {
            const s = toStage(event);
            fitted.current = false;
            setView({ ...d.view, x: d.view.x + s.x - d.start.x, y: d.view.y + s.y - d.start.y });
            return;
        }
        if (d.kind === "move") {
            const want = { x: p.x - d.start.x, y: p.y - d.start.y };
            if (!d.moved && Math.hypot(want.x, want.y) * v.zoom < DRAG_PX) return;
            d.moved = true;
            const have = { x: d.at.x - d.origin.x, y: d.at.y - d.origin.y };
            const snap = options.snap && !event.altKey ? SNAP_PX / v.zoom : undefined;
            const reply = run({ cmd: "move", ids: d.ids, dx: want.x - have.x, dy: want.y - have.y, gesture: d.gesture, snap, grid: options.grid ? options.gridSize : undefined });
            const moved = reply?.state?.doc?.layers?.find((l) => l.id === d.primary);
            if (moved) d.at = { x: moved.x, y: moved.y };
            return;
        }
        if (d.kind === "marquee") {
            setMarquee({ a: d.start, b: p });
            return;
        }
        if (d.kind === "rotate") {
            d.moved = true;
            run({ cmd: "set", ids: [d.id], patch: { rot: rotateValue(d.layer, p, { steps: event.shiftKey }) }, gesture: d.gesture });
            return;
        }
        if (d.kind === "resize") {
            // Stripes and plain shapes stretch freely (Shift keeps them); symbols, stars and the
            // like keep their shape at a corner (Shift frees them). Alt resizes about the centre.
            const keepRatio = !!(d.hx && d.hy) && KEEP_ASPECT.has(d.layer.kind) !== event.shiftKey;
            const L = layerBox(d.layer);
            const at = L.rot === 0 ? snapPoint(p, [d.id]) : p;
            const patch = resizePatch(d.layer, d.hx, d.hy, at, { keepRatio, fromCenter: event.altKey });
            if (options.scaleStrokes && d.layer.stroke && d.layer.strokeWidth) patch.strokeWidth = Math.min(200, d.layer.strokeWidth * Math.sqrt((patch.w * patch.h) / (L.w * L.h)));
            d.moved = true;
            run({ cmd: "set", ids: [d.id], patch, gesture: d.gesture });
            return;
        }
        if (d.kind === "scale-many") {
            // Corners keep the selection's proportions (Shift frees them); sides stretch (Shift keeps them).
            const keepRatio = !!(d.hx && d.hy) !== event.shiftKey;
            const s = boxScale(d.box, d.hx, d.hy, snapPoint(p, d.ids), { keepRatio, fromCenter: event.altKey });
            d.moved = true;
            run({ cmd: "scale", ids: d.ids, ...s, strokes: !!options.scaleStrokes, gesture: d.gesture });
            return;
        }
        if (d.kind === "rotate-many") {
            let angle = deg(Math.atan2(p.y - d.c.y, p.x - d.c.x) - Math.atan2(d.start.y - d.c.y, d.start.x - d.c.x));
            if (event.shiftKey) angle = Math.round(angle / 15) * 15;
            d.moved = true;
            run({ cmd: "rotate", ids: d.ids, angle, ox: d.c.x, oy: d.c.y, gesture: d.gesture });
            return;
        }
        if (d.kind === "node") {
            if (!d.moved && dist(p, d.start) * v.zoom < DRAG_PX) return;
            const target = snapPoint({ x: d.origin.x + p.x - d.start.x, y: d.origin.y + p.y - d.start.y }, []);
            d.moved = true;
            run({ cmd: "moveNodes", id: d.id, nodes: d.nodes, dx: target.x - d.origin.x, dy: target.y - d.origin.y, gesture: d.gesture });
            return;
        }
        if (d.kind === "nodeHandle") {
            const at = event.shiftKey && d.anchor ? constrainAngle(d.anchor, p) : p;
            d.moved = true;
            run({ cmd: "moveHandle", id: d.id, node: d.node, out: d.out, x: at.x, y: at.y, independent: event.altKey, gesture: d.gesture });
            return;
        }
        if (d.kind === "shape") {
            if (!d.moved && dist(p, d.start) * v.zoom < DRAG_PX) return;
            const box = shapeBox(d.start, snapPoint(p), { square: event.shiftKey, fromCenter: event.altKey });
            d.moved = true;
            if (!d.id) {
                const reply = run(addShape(d.toolKind, box, d.gesture));
                d.id = reply?.ok ? reply.state.selection[0] : null;
            } else {
                run({ cmd: "set", ids: [d.id], patch: box, gesture: d.gesture });
            }
            return;
        }
        if (d.kind === "line") {
            if (!d.moved && dist(p, d.start) * v.zoom < DRAG_PX) return;
            const [a, b] = lineEnds(d.start, event.shiftKey ? p : snapPoint(p), { constrain: event.shiftKey, fromCenter: event.altKey });
            if (dist(a, b) < 0.5) return;
            const ends = penNodes([{ p: a }, { p: b }], false);
            d.moved = true;
            if (!d.id) {
                const reply = run({ cmd: "addPath", nodes: ends, fill: "none", stroke: lineColour(style), strokeWidth: style.strokeWidth || 6, strokeCap: style.strokeCap, gesture: d.gesture });
                d.id = reply?.ok ? reply.state.selection[0] : null;
            } else {
                run({ cmd: "setNodes", id: d.id, nodes: ends, gesture: d.gesture });
            }
            return;
        }
        if (d.kind === "pen") {
            if (!d.moved && dist(p, d.start) * v.zoom < DRAG_PX) return;
            d.moved = true;
            const next = penRef.current.map((a, i) => {
                if (i !== d.index) return a;
                const out = event.shiftKey ? constrainAngle(a.p, p) : p;
                // A curve: the handle dragged out, its twin mirrored (Alt: a cusp, the twin stays).
                return { ...a, out, in: event.altKey ? a.in : { x: 2 * a.p.x - out.x, y: 2 * a.p.y - out.y } };
            });
            penRef.current = next;
            setPen(next);
            return;
        }
        if (d.kind === "pencil") {
            pencilRef.current = [...pencilRef.current, p];
            setPencil(pencilRef.current);
        }
    };

    const onPointerUp = (event) => {
        pointers.current.delete(event.pointerId);
        const d = drag.current;
        setPanning(false);
        if (!d) return;
        if (d.kind === "pinch") {
            if (pointers.current.size < 2) drag.current = null;
            return;
        }
        const p = editor ? toFlag(event) : d.start || { x: 0, y: 0 };
        if (d.kind === "marquee") {
            drag.current = null;
            setMarquee(null);
            if (dist(p, d.start) * v.zoom < DRAG_PX) {
                if (!d.add && selection.length) run({ cmd: "select", ids: [] });
                return;
            }
            const free = new Set(layers.filter((l) => !l.locked && !l.hidden).map((l) => l.id));
            const inside = withGroups(idsInMarquee(state.boxes, d.start, p).filter((id) => free.has(id)), layers);
            run({ cmd: "select", ids: d.add ? [...new Set([...selection, ...inside])] : inside });
            return;
        }
        if (d.kind === "shape" && !d.moved) {
            // A click: a shape of a standard size, centred there.
            drag.current = null;
            run(addShape(d.toolKind, { x: d.start.x, y: d.start.y, w: DEFAULT_SHAPE, h: DEFAULT_SHAPE }, undefined));
            setLiveGuides([]);
            return;
        }
        if (d.kind === "pen-end") {
            drag.current = null;
            finishPen(d.closed);
            return;
        }
        if (d.kind === "pencil") {
            drag.current = null;
            const points = thinPoints(pencilRef.current, 2 / v.zoom);
            pencilRef.current = [];
            setPencil([]);
            if (points.length < 2) return;
            const closed = strokeCloses(points, 12 / v.zoom);
            run({
                cmd: "freehand",
                points: points.map((q) => [q.x, q.y]),
                closed,
                fill: closed ? style.fill : "none",
                stroke: closed ? style.stroke || "" : lineColour(style),
                strokeWidth: style.strokeWidth || 6,
                strokeCap: closed ? undefined : "round",
            });
            return;
        }
        if (d.kind === "pen") {
            drag.current = null;
            return;
        }
        setLiveGuides([]);
        endDrag();
    };

    const onDoubleClick = (event) => {
        const target = event.target?.dataset || {};
        if (tool === "direct" && editing && target.node) {
            const a = anchorAt(target.node);
            run({ cmd: "smoothNode", id: editing.id, node: target.node.split(",").map(Number), smooth: !(a && a.smooth) });
            return;
        }
        // Double-click a path with the selection tool: edit its points.
        if (tool === "select" && single && single.kind === "path") setTool("direct");
    };

    // --- what the overlay draws ----------------------------------------------------------------
    const accent = { stroke: C.accent };
    const allGuides = [...(guides || []), ...liveGuides];
    const handleRect = (cx, cy, key, cursor) => (
        <g key={key}>
            <rect x={cx - 5 * px} y={cy - 5 * px} width={10 * px} height={10 * px} rx={2 * px} fill="#f4f4f5" style={{ stroke: "#0b0b0d", pointerEvents: "none" }} strokeWidth={1.2 * px} />
            <rect data-handle={key} x={cx - grip * px} y={cy - grip * px} width={2 * grip * px} height={2 * grip * px} fill="transparent" style={{ cursor }} />
        </g>
    );
    const rotateHandle = (cx, top) => (
        <>
            <line x1={cx} y1={top} x2={cx} y2={top - 24 * px} style={{ ...accent, pointerEvents: "none" }} strokeWidth={1.5 * px} />
            {/* What is drawn stays small; what a finger or the mouse can grab is larger and unseen. */}
            <circle cx={cx} cy={top - 24 * px} r={6 * px} fill="#f4f4f5" style={{ ...accent, pointerEvents: "none" }} strokeWidth={1.5 * px} />
            <circle data-handle="rotate" cx={cx} cy={top - 24 * px} r={(grip + 2) * px} fill="transparent" style={{ cursor: "grab" }} />
        </>
    );
    const cursorOf = (hx, hy) => (hx && hy ? (hx === hy ? "nwse-resize" : "nesw-resize") : hx ? "ew-resize" : "ns-resize");

    const showBoxes = tool === "select" || tool === "direct" || tool === "eyedropper";
    const transformable = tool === "select";

    const gridLines = [];
    if (options.grid && options.gridSize * v.zoom >= 4) {
        for (let x = options.gridSize; x < width; x += options.gridSize) gridLines.push(<line key={`gx${x}`} x1={x} x2={x} y1={0} y2={height} />);
        for (let y = options.gridSize; y < height; y += options.gridSize) gridLines.push(<line key={`gy${y}`} x1={0} x2={width} y1={y} y2={y} />);
    }

    const moved = (a, side) => a[side].x !== a.p.x || a[side].y !== a.p.y;
    const penPreview = pen.length > 0 && (
        <g style={{ pointerEvents: "none" }}>
            <path d={penPathD(pen)} fill="none" style={accent} strokeWidth={1.5 * px} />
            {hover && <line x1={pen[pen.length - 1].p.x} y1={pen[pen.length - 1].p.y} x2={hover.x} y2={hover.y} style={accent} strokeWidth={px} strokeDasharray={`${4 * px} ${3 * px}`} />}
            {pen.map((a, i) => (
                <g key={`pa${i}`}>
                    {moved(a, "out") && (
                        <>
                            <line x1={a.in.x} y1={a.in.y} x2={a.out.x} y2={a.out.y} style={accent} strokeWidth={px} />
                            <circle cx={a.out.x} cy={a.out.y} r={3 * px} fill={C.accent} />
                            <circle cx={a.in.x} cy={a.in.y} r={3 * px} fill={C.accent} />
                        </>
                    )}
                    <rect x={a.p.x - (i === 0 ? 6 : 4) * px} y={a.p.y - (i === 0 ? 6 : 4) * px} width={(i === 0 ? 12 : 8) * px} height={(i === 0 ? 12 : 8) * px} fill={i === 0 ? "#f4f4f5" : C.accent} style={accent} strokeWidth={px} />
                </g>
            ))}
        </g>
    );

    const nodeOverlay = editing && nodes && (
        <g>
            <path d={nodesPathD(nodes)} fill="none" style={{ ...accent, pointerEvents: "none" }} strokeWidth={1.2 * px} />
            {nodes.subpaths.map((sub, s) => anchorsOf(sub).map((a, i) => {
                const key = `${s},${i}`;
                const on = selNodes.includes(key);
                const handles = on ? ["in", "out"].filter((side) => moved(a, side)) : [];
                return (
                    <g key={`n${key}`}>
                        {handles.map((side) => (
                            <g key={side}>
                                <line x1={a.p.x} y1={a.p.y} x2={a[side].x} y2={a[side].y} style={{ ...accent, pointerEvents: "none" }} strokeWidth={px} />
                                <circle cx={a[side].x} cy={a[side].y} r={4 * px} fill="#f4f4f5" style={{ ...accent, pointerEvents: "none" }} strokeWidth={1.2 * px} />
                                <circle data-node-handle={`${s},${i},${side}`} cx={a[side].x} cy={a[side].y} r={grip * px} fill="transparent" style={{ cursor: "move" }} />
                            </g>
                        ))}
                        <rect x={a.p.x - 4 * px} y={a.p.y - 4 * px} width={8 * px} height={8 * px} fill={on ? C.accent : "#f4f4f5"} style={{ ...accent, pointerEvents: "none" }} strokeWidth={1.2 * px} />
                        <rect data-node={key} x={a.p.x - grip * px} y={a.p.y - grip * px} width={2 * grip * px} height={2 * grip * px} fill="transparent" style={{ cursor: "move" }} />
                    </g>
                );
            }))}
        </g>
    );

    const singleBox = single && transformable && !selBox && (
        <g transform={`translate(${single.x} ${single.y}) rotate(${single.rot || 0})`}>
            {rotateHandle(0, -single.h / 2)}
            {HANDLES.map(([hx, hy]) => handleRect((hx * single.w) / 2, (hy * single.h) / 2, `${hx},${hy}`, cursorOf(hx, hy)))}
        </g>
    );

    const manyBox = selBox && transformable && (
        <g>
            <rect x={selBox[0]} y={selBox[1]} width={selBox[2] - selBox[0]} height={selBox[3] - selBox[1]} fill="none" style={{ ...accent, pointerEvents: "none" }} strokeWidth={1.5 * px} />
            {rotateHandle((selBox[0] + selBox[2]) / 2, selBox[1])}
            {HANDLES.map(([hx, hy]) => handleRect(selBox[0] + ((hx + 1) / 2) * (selBox[2] - selBox[0]), selBox[1] + ((hy + 1) / 2) * (selBox[3] - selBox[1]), `${hx},${hy}`, cursorOf(hx, hy)))}
        </g>
    );

    const cursor = panning ? "grabbing" : spaceHeld || tool === "hand" ? "grab" : tool === "select" || tool === "direct" ? "default" : tool === "eyedropper" ? "copy" : "crosshair";

    // --- the bars -----------------------------------------------------------------------------
    const toolInfo = TOOLS.find((t) => t.id === tool) || TOOLS[0];
    const toolBar = (
        <div role="toolbar" aria-label="Tools" aria-orientation={isMobile ? "horizontal" : "vertical"} style={{ display: "flex", flexDirection: isMobile ? "row" : "column", gap: "0.2rem", padding: "0.35rem", background: C.surface, borderRight: isMobile ? "none" : `1px solid ${C.line}`, borderBottom: isMobile ? `1px solid ${C.line}` : "none", overflowX: isMobile ? "auto" : "visible", overflowY: isMobile ? "hidden" : "auto", scrollbarWidth: "none", flex: "0 0 auto" }}>
            {TOOLS.map((t) => (
                <button key={t.id} type="button" className="oh-tap" aria-label={t.label} title={t.label} aria-pressed={tool === t.id} onClick={() => setTool(t.id)} style={{ ...iconButton, position: "relative", width: isMobile ? 40 : 36, height: isMobile ? 40 : 36, flex: "0 0 auto", ...(tool === t.id ? { background: C.selected, color: C.accent, border: `1px solid ${C.accent}` } : { background: "transparent", border: "1px solid transparent" }) }}>
                    <Icon name={t.icon} size={18} />
                    {t.key && !isMobile && <span aria-hidden="true" data-no-translate="true" style={{ position: "absolute", right: 2, bottom: 0, fontSize: "0.5rem", fontWeight: 700, color: C.faint }}>{t.key.toUpperCase()}</span>}
                </button>
            ))}
        </div>
    );

    const sel = selNodes.map((k) => k.split(",").map(Number));
    const small = { ...button, padding: "0.28rem 0.5rem" };
    const toolOptions = (
        <>
            {tool === "rect" && <NumberOption label="Corners" value={Math.round(options.corner * 100)} min={0} max={50} onChange={(c) => setOptions({ ...options, corner: c / 100 })} />}
            {tool === "polygon" && <NumberOption label="Sides" value={options.sides} min={3} max={12} onChange={(sides) => setOptions({ ...options, sides })} />}
            {tool === "star" && (
                <>
                    <NumberOption label="Points" value={options.points} min={3} max={24} onChange={(points) => setOptions({ ...options, points })} />
                    <NumberOption label="Inner size" value={Math.round(options.inner * 100)} min={5} max={95} onChange={(i) => setOptions({ ...options, inner: i / 100 })} />
                </>
            )}
            {(tool === "line" || tool === "pen" || tool === "pencil") && <NumberOption label="Width" value={style.strokeWidth || 6} min={1} max={200} onChange={(strokeWidth) => setDrawStyle({ ...style, strokeWidth })} />}
            {tool === "pen" && pen.length > 0 && (
                <>
                    <button type="button" className="oh-tap-row" onClick={() => finishPen(false)} disabled={pen.length < 2} style={{ ...small, opacity: pen.length < 2 ? 0.5 : 1 }}><Icon name="check" size={14} />Finish</button>
                    <button type="button" className="oh-tap-row" onClick={() => finishPen(true)} disabled={pen.length < 3} style={{ ...small, opacity: pen.length < 3 ? 0.5 : 1 }}><Icon name="closePath" size={14} />Close path</button>
                    <button type="button" className="oh-tap-row" onClick={() => setPen(pen.slice(0, -1))} style={small}>Remove last point</button>
                </>
            )}
            {tool === "direct" && editing && sel.length > 0 && (
                <>
                    <button type="button" className="oh-tap-row" onClick={() => sel.forEach((node) => run({ cmd: "smoothNode", id: editing.id, node, smooth: true }))} style={small}>Smooth point</button>
                    <button type="button" className="oh-tap-row" onClick={() => sel.forEach((node) => run({ cmd: "smoothNode", id: editing.id, node, smooth: false }))} style={small}>Corner point</button>
                    <button type="button" className="oh-tap-row" onClick={() => { run({ cmd: "deleteNodes", id: editing.id, nodes: sel }); setSelNodes([]); }} style={small}>Delete point</button>
                </>
            )}
            {tool === "direct" && single && !editing && single.kind !== "artwork" && single.kind !== "image" && (
                <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "toPath", ids: [single.id] })} style={small}>Convert to path</button>
            )}
        </>
    );

    const toggle = (on) => ({ ...iconButton, padding: "0.3rem", minWidth: "1.9rem", ...(on ? { background: C.selected, color: C.accent, border: `1px solid ${C.accent}` } : { background: "transparent" }) });
    const optionsBar = (
        // One row that never changes height, so the canvas never moves under the pointer when a
        // tool's options come and go (a phone scrolls it sideways).
        <div style={{ display: "flex", flexWrap: "nowrap", alignItems: "center", gap: "0.5rem", padding: "0 0.55rem", background: C.surface, borderBottom: `1px solid ${C.line}`, height: 42, flex: "0 0 auto", overflowX: isMobile ? "auto" : "hidden", overflowY: "hidden", scrollbarWidth: "none", whiteSpace: "nowrap" }}>
            {!isMobile && <span style={{ fontSize: "0.72rem", fontWeight: 750, color: C.text, flex: "0 0 auto" }}>{toolInfo.label}</span>}
            {toolOptions}
            {!isMobile && <span role="status" title={toolInfo.hint} style={{ flex: "1 1 0", minWidth: 0, fontSize: "0.7rem", color: C.muted, overflow: "hidden", textOverflow: "ellipsis" }}>{toolInfo.hint}</span>}
            <div style={{ display: "flex", alignItems: "center", gap: "0.2rem", marginLeft: "auto", flex: "0 0 auto" }}>
                <button type="button" className="oh-tap" aria-label="Snapping" title="Snapping" aria-pressed={options.snap} onClick={() => setOptions({ ...options, snap: !options.snap })} style={toggle(options.snap)}><Icon name="snap" size={15} /></button>
                <button type="button" className="oh-tap" aria-label="Grid" title="Grid" aria-pressed={options.grid} onClick={() => setOptions({ ...options, grid: !options.grid })} style={toggle(options.grid)}><Icon name="grid" size={15} /></button>
                <button type="button" className="oh-tap" aria-label="Zoom out" title="Zoom out" onClick={() => zoomTo(stepZoom(v.zoom, -1))} style={toggle(false)}><Icon name="zoomOut" size={15} /></button>
                <button type="button" className="oh-tap" aria-label="Actual size" title="Actual size" onClick={actualSize} style={{ ...button, padding: "0.25rem 0.35rem", minWidth: "3.2rem", fontSize: "0.7rem", background: "transparent", fontVariantNumeric: "tabular-nums" }}><span data-no-translate="true">{`${Math.round(v.zoom * 100)}%`}</span></button>
                <button type="button" className="oh-tap" aria-label="Zoom in" title="Zoom in" onClick={() => zoomTo(stepZoom(v.zoom, 1))} style={toggle(false)}><Icon name="zoomIn" size={15} /></button>
                <button type="button" className="oh-tap" aria-label="Fit the flag" title="Fit the flag" onClick={fitNow} style={toggle(false)}><Icon name="fit" size={15} /></button>
            </div>
        </div>
    );

    const pencilD = pencil.length > 1 ? `M${pencil.map((q) => `${q.x} ${q.y}`).join("L")}` : "";

    return (
        <div style={{ position: "relative", flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: isMobile ? "column" : "row" }}>
            {toolBar}
            <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
                {optionsBar}
                {isMobile && <div role="status" style={{ padding: "0.25rem 0.6rem", fontSize: "0.68rem", color: C.muted, background: C.surface, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: "0 0 auto" }}>{toolInfo.hint}</div>}
                <div ref={stageRef} tabIndex={-1} style={{ position: "relative", flex: 1, minWidth: 0, minHeight: 0, background: C.stage, overflow: "hidden", outline: "none", touchAction: "none" }}>
                    {picture && (
                        <img
                            src={picture}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                            style={{ position: "absolute", left: v.x, top: v.y, width: width * v.zoom, height: height * v.zoom, maxWidth: "none", userSelect: "none", pointerEvents: "none", boxShadow: "0 0 0 1px rgba(255,255,255,0.16), 0 12px 32px rgba(0,0,0,0.5)" }}
                        />
                    )}
                    <svg
                        ref={overlayRef}
                        role="application"
                        aria-label="Flag canvas"
                        width={stage.w}
                        height={stage.h}
                        onPointerDown={onPointerDown}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onPointerCancel={onPointerUp}
                        onPointerLeave={() => setHover(null)}
                        onDoubleClick={onDoubleClick}
                        onContextMenu={(e) => e.preventDefault()}
                        style={{ position: "absolute", inset: 0, touchAction: "none", cursor }}
                    >
                        <g transform={`translate(${v.x} ${v.y}) scale(${v.zoom})`}>
                            {/* What catches a press anywhere on the stage. */}
                            <rect x={-v.x / v.zoom} y={-v.y / v.zoom} width={Math.max(1, stage.w) / v.zoom} height={Math.max(1, stage.h) / v.zoom} fill="transparent" />
                            {gridLines.length > 0 && <g style={{ stroke: "rgba(255,255,255,0.22)", pointerEvents: "none" }} strokeWidth={px}>{gridLines}</g>}
                            {allGuides.map((g, i) => (g.axis === "x"
                                ? <line key={`g${i}`} x1={g.at} x2={g.at} y1={-height} y2={height * 2} style={{ ...accent, pointerEvents: "none" }} strokeWidth={px} strokeDasharray={`${5 * px} ${4 * px}`} />
                                : <line key={`g${i}`} y1={g.at} y2={g.at} x1={-width} x2={width * 2} style={{ ...accent, pointerEvents: "none" }} strokeWidth={px} strokeDasharray={`${5 * px} ${4 * px}`} />))}
                            {showBoxes && selected.map((l) => (
                                <g key={l.id} transform={`translate(${l.x} ${l.y}) rotate(${l.rot || 0})`} style={{ pointerEvents: "none" }}>
                                    <rect x={-l.w / 2} y={-l.h / 2} width={l.w} height={l.h} fill="none" style={accent} strokeWidth={(editing ? 0.75 : 1.5) * px} strokeDasharray={l.locked || editing ? `${4 * px} ${3 * px}` : undefined} />
                                </g>
                            ))}
                            {singleBox}
                            {manyBox}
                            {nodeOverlay}
                            {penPreview}
                            {pencilD && <path d={pencilD} fill="none" style={{ stroke: lineColour(style), pointerEvents: "none" }} strokeWidth={Math.max(px, style.strokeWidth || 6)} strokeLinecap="round" strokeLinejoin="round" opacity={0.8} />}
                            {marquee && (
                                <rect
                                    x={Math.min(marquee.a.x, marquee.b.x)}
                                    y={Math.min(marquee.a.y, marquee.b.y)}
                                    width={Math.abs(marquee.b.x - marquee.a.x)}
                                    height={Math.abs(marquee.b.y - marquee.a.y)}
                                    fill="none"
                                    style={{ ...accent, pointerEvents: "none" }}
                                    strokeWidth={px}
                                    strokeDasharray={`${4 * px} ${3 * px}`}
                                />
                            )}
                        </g>
                    </svg>
                </div>
            </div>
        </div>
    );
};

export default FlagCanvas;
