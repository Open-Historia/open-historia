/*! Open Historia — the flag creator © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sanitizeFlagSvg, isSvgFlagValue, svgFromFlagValue } from "../../../server/flagSvg.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import FlagCanvas from "./FlagCanvas.jsx";
import { LayersList, Properties } from "./FlagLayersPanel.jsx";
import { Icon } from "./flagCreatorIcons.jsx";
import { C, accentButton, button, chosen, field, iconButton, section, sectionTitle } from "./flagCreatorStyle.js";
import { SYMBOL_CATEGORIES, SYMBOL_NAMES, TEMPLATE_NAMES } from "./flagCreatorText.js";
import { isTyping, toolForKey, withGroups } from "./flagTools.js";
import { loadFlagcraft, loadMissingFonts } from "./flagcraft.js";

// A full vector flag creator: the editing core is crates/flagcraft (Rust, built
// on VectorCraft's geometry and booleans) compiled to WebAssembly; this is its
// interface. It is lazy-loaded from the flag menus (GameFlagPicker, the
// Workshop's FlagPicker); `onSave` gets the finished SVG, cleaned, and stores it
// the way that menu stores any flag. docs/flag-creator.md.

const ACCEPT = "image/svg+xml,.svg";
const DESKTOP_TABS = [
    { id: "start", label: "Start" },
    { id: "symbols", label: "Symbols" },
    { id: "text", label: "Text" },
    { id: "import", label: "Import" },
];
const PHONE_TABS = [...DESKTOP_TABS, { id: "layers", label: "Layers" }, { id: "edit", label: "Edit" }];

// What Copy holds: layers as the state carries them, kept while the game runs so a
// design can be carried from one flag to the next.
let clipboard = null;
const PASTE_OFFSET = 20;

const DEFAULT_OPTIONS = { snap: true, grid: false, gridSize: 25, sides: 6, points: 5, inner: 0.382, corner: 0, scaleStrokes: false };
const DEFAULT_STYLE = { fill: "#fcd116", stroke: "", strokeWidth: 6, strokeJoin: "round", strokeCap: "butt" };
const solidOf = (fill) => (typeof fill === "string" && fill !== "none" ? fill : "#fcd116");

const svgDataUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
// The notices public/licenses/ holds (scripts/flagcraft/third-party.mjs).
const LICENCE_FILES = ["vectorcraft/NOTICE", "vectorcraft/LICENSE-MIT", "vectorcraft/LICENSE-APACHE", "flagcraft/THIRD-PARTY.txt"];
const licenceBase = () => {
    const base = import.meta.env?.BASE_URL || "/";
    return `${base.endsWith("/") ? base : `${base}/`}licenses/`;
};

// The current flag as a picture to trace over, stretched to the flag's shape.
const rasterize = (url, width, height) => new Promise((resolve, reject) => {
    const img = new globalThis.Image();
    img.crossOrigin = "anonymous";
    img.onerror = () => reject(new Error("The current flag could not be loaded."));
    img.onload = () => {
        try {
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(width);
            canvas.height = Math.round(height);
            canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL("image/png"));
        } catch {
            reject(new Error("The current flag could not be loaded."));
        }
    };
    img.src = url;
});

const FlagCreator = ({ onClose, onSave, initialSvg = null, currentFlagUrl = null, subject = "" }) => {
    const isMobile = useIsMobile();
    const [core, setCore] = useState(null);
    const [failed, setFailed] = useState("");
    const [state, setState] = useState(null);
    const [svg, setSvg] = useState("");
    const [guides, setGuides] = useState([]);
    const [tab, setTab] = useState("start");
    const [multi, setMulti] = useState(false);
    const [notice, setNotice] = useState(null);
    const [saving, setSaving] = useState(false);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const [about, setAbout] = useState(false);
    const [licences, setLicences] = useState(null);
    const [category, setCategory] = useState("all");
    const [tool, setTool] = useState("select");
    const [options, setOptions] = useState(DEFAULT_OPTIONS);
    const [drawStyle, setDrawStyle] = useState(DEFAULT_STYLE);
    const [canPaste, setCanPaste] = useState(!!clipboard);
    const canvasApi = useRef(null);
    const addColor = solidOf(drawStyle.fill);
    const setAddColor = (color) => setDrawStyle({ ...drawStyle, fill: color });
    const [words, setWords] = useState("");
    const [typeface, setTypeface] = useState("cinzel");
    const editorRef = useRef(null);
    const coreRef = useRef(null);
    const startDoc = useRef("");
    const stateRef = useRef(null);
    const fontsPending = useRef(new Set());
    const openRef = useRef(null);
    const placeRef = useRef(null);
    stateRef.current = state;

    const refresh = (reply) => {
        const ed = editorRef.current;
        if (!ed || !reply?.state) return;
        setState(reply.state);
        setSvg(ed.viewSvg());
        setGuides(reply.guides || []);
        const missing = (reply.state.missingFonts || []).filter((k) => !fontsPending.current.has(k));
        if (missing.length && coreRef.current) {
            missing.forEach((k) => fontsPending.current.add(k));
            loadMissingFonts(ed, coreRef.current.catalog, missing)
                .then((loaded) => { if (loaded && editorRef.current === ed) refresh(JSON.parse(ed.state())); })
                .catch(() => setNotice({ kind: "error", text: "The typefaces could not be loaded." }))
                .finally(() => missing.forEach((k) => fontsPending.current.delete(k)));
        }
    };

    const run = (cmd) => {
        const ed = editorRef.current;
        if (!ed) return null;
        const reply = JSON.parse(ed.apply(JSON.stringify(cmd)));
        if (!reply.ok && cmd.cmd !== "undo" && cmd.cmd !== "redo") setNotice({ kind: "error", text: reply.error });
        refresh(reply);
        return reply;
    };

    useEffect(() => {
        let cancelled = false;
        loadFlagcraft().then((loaded) => {
            if (cancelled) return;
            let ed = null;
            let openError = "";
            if (initialSvg) {
                try { ed = loaded.FlagEditor.open(initialSvg); } catch (error) { openError = error?.message || String(error); }
            }
            ed ??= new loaded.FlagEditor(2, 3);
            editorRef.current = ed;
            coreRef.current = loaded;
            setCore(loaded);
            const reply = JSON.parse(ed.state());
            startDoc.current = JSON.stringify(reply.state.doc);
            refresh(reply);
            if (openError) setNotice({ kind: "error", text: openError, open: true });
        }).catch((error) => { if (!cancelled) setFailed(String(error?.message || error)); });
        return () => {
            cancelled = true;
            editorRef.current?.free?.();
            editorRef.current = null;
        };
        // The creator opens on one flag; a new one is a new creator.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const dirty = !!state && startDoc.current !== JSON.stringify(state.doc);
    const fontsMissing = (state?.missingFonts?.length || 0) > 0;
    const requestClose = () => {
        if (dirty) {
            setConfirmDiscard(true);
            return false;
        }
        onClose?.();
        return true;
    };
    useBackToClose(true, requestClose);

    const selectedLayers = () => {
        const st = stateRef.current;
        const ids = st?.selection || [];
        return (st?.doc?.layers || []).filter((l) => ids.includes(l.id));
    };
    const copy = () => {
        const layers = selectedLayers().filter((l) => l.kind !== "image");
        if (!layers.length) return false;
        clipboard = layers;
        setCanPaste(true);
        return true;
    };
    const cut = () => {
        if (copy()) run({ cmd: "delete", ids: stateRef.current.selection });
    };
    const paste = () => {
        if (clipboard?.length) run({ cmd: "paste", layers: clipboard, dx: PASTE_OFFSET, dy: PASTE_OFFSET });
    };

    useEffect(() => {
        const onKey = (event) => {
            const typing = isTyping(event.target);
            const mod = event.ctrlKey || event.metaKey;
            const key = String(event.key || "").toLowerCase();
            // The creator is over everything: the keys it uses are its own, not the game's or the
            // Workshop's behind it (caught first, and stopped there).
            const own = () => {
                event.preventDefault();
                event.stopPropagation();
            };
            if (mod && (key === "z" || key === "y") && !typing) {
                own();
                // Not in the middle of a drag (it is one step, undone once it ends); while the pen
                // is drawing, undo takes back its last point.
                if (canvasApi.current?.dragging?.()) return;
                if (key === "z" && !event.shiftKey && canvasApi.current?.drawing?.()) canvasApi.current.onKey({ key: "Backspace" });
                else run({ cmd: key === "y" || event.shiftKey ? "redo" : "undo" });
                return;
            }
            if (typing) return;
            if (canvasApi.current?.onKey?.(event)) {
                own();
                return;
            }
            const next = toolForKey(event);
            if (next) {
                own();
                setTool(next);
                return;
            }
            const st = stateRef.current;
            const sel = st?.selection || [];
            if (mod && key === "v") {
                own();
                paste();
                return;
            }
            if (mod && key === "a") {
                own();
                run({ cmd: "select", ids: (st?.doc?.layers || []).filter((l) => !l.locked && !l.hidden).map((l) => l.id) });
                return;
            }
            if (event.key === "Escape") {
                own();
                if (sel.length) run({ cmd: "select", ids: [] });
                else if (tool !== "select") setTool("select");
                else requestClose();
                return;
            }
            if (!sel.length) return;
            if (event.key === "Delete" || event.key === "Backspace") {
                own();
                run({ cmd: "delete", ids: sel });
            } else if (mod && key === "c") {
                own();
                copy();
            } else if (mod && key === "x") {
                own();
                cut();
            } else if (mod && key === "d") {
                own();
                run({ cmd: "duplicate", ids: sel });
            } else if (mod && key === "g") {
                own();
                if (event.shiftKey || sel.length > 1) run({ cmd: event.shiftKey ? "ungroup" : "group", ids: sel });
            } else if (mod && (event.key === "]" || event.key === "[" || event.key === "}" || event.key === "{")) {
                own();
                const up = event.key === "]" || event.key === "}";
                run({ cmd: "arrange", ids: sel, to: event.shiftKey ? (up ? "front" : "back") : up ? "forward" : "backward" });
            } else if (event.key.startsWith("Arrow")) {
                own();
                const step = event.shiftKey ? 10 : 1;
                const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
                const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
                run({ cmd: "move", ids: withGroups(sel, st?.doc?.layers || []), dx, dy });
            }
        };
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
    });

    const ratio = state?.doc?.ratio || { h: 2, w: 3 };
    const ratioH = ratio.h;
    const ratioW = ratio.w;
    const ratios = useMemo(() => {
        const list = (core?.catalog?.ratios || []).map(([h, w]) => ({ h, w }));
        if (!list.some((r) => r.h === ratioH && r.w === ratioW)) list.push({ h: ratioH, w: ratioW });
        return list;
    }, [core, ratioH, ratioW]);
    const templateThumbs = useMemo(() => {
        if (!core) return {};
        return Object.fromEntries(core.catalog.templates.map((t) => [t.id, svgDataUrl(core.templatePreview(t.id, ratioH, ratioW) || "")]));
    }, [core, ratioH, ratioW]);

    const save = async () => {
        const ed = editorRef.current;
        if (!ed || saving) return;
        let out;
        try {
            out = ed.exportSvg();
        } catch (error) {
            setNotice({ kind: "error", text: error?.message || String(error), save: true });
            return;
        }
        const clean = sanitizeFlagSvg(out);
        if (!clean.ok) {
            setNotice({ kind: "error", text: clean.error, save: true });
            return;
        }
        setSaving(true);
        try {
            await onSave?.(clean.svg);
            startDoc.current = JSON.stringify(stateRef.current?.doc);
            onClose?.();
        } catch (error) {
            setNotice({ kind: "error", text: error?.message || String(error), save: true });
        } finally {
            setSaving(false);
        }
    };

    const importFile = async (event, replace) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        const text = await file.text();
        const reply = run({ cmd: "import", svg: text, replace });
        if (reply && !reply.ok) setNotice({ kind: "error", text: reply.error, open: true });
    };

    const canEditCurrent = !!currentFlagUrl && (isSvgFlagValue(currentFlagUrl) || /\.svg(?:[?#]|$)/i.test(currentFlagUrl));
    const editCurrent = async () => {
        try {
            const text = isSvgFlagValue(currentFlagUrl)
                ? svgFromFlagValue(currentFlagUrl)
                : await fetch(bundledFlagUrl(currentFlagUrl)).then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.text(); });
            const reply = run({ cmd: "import", svg: text || "", replace: true });
            if (reply && !reply.ok) setNotice({ kind: "error", text: reply.error, open: true });
        } catch (error) {
            setNotice({ kind: "error", text: error?.message || String(error), open: true });
        }
    };
    const traceCurrent = async () => {
        try {
            const href = await rasterize(bundledFlagUrl(currentFlagUrl, { raster: !isSvgFlagValue(currentFlagUrl) && !/\.svg(?:[?#]|$)/i.test(currentFlagUrl) }), state.width, state.height);
            run({ cmd: "trace", href });
        } catch (error) {
            setNotice({ kind: "error", text: error?.message || String(error) });
        }
    };

    const addText = async () => {
        const ed = editorRef.current;
        if (!ed || !words.trim() || !core) return;
        const family = core.catalog.fonts.find((f) => f.id === typeface) || core.catalog.fonts[0];
        const face = family.faces.find((f) => !f.italic && f.weight === (family.id === "cinzel" ? 700 : 400)) || family.faces[0];
        try {
            await loadMissingFonts(ed, core.catalog, [face.key]);
        } catch {
            setNotice({ kind: "error", text: "The typefaces could not be loaded." });
            return;
        }
        run({ cmd: "add", kind: "text", text: words, font: family.id, fill: addColor });
        setWords("");
    };

    const loadLicences = async () => {
        if (licences) return;
        try {
            const texts = await Promise.all(LICENCE_FILES.map((name) => fetch(`${licenceBase()}${name}`).then((r) => (r.ok ? r.text() : ""))));
            setLicences(texts.filter(Boolean).join("\n\n----------------------------------------\n\n"));
        } catch {
            setLicences("");
        }
    };

    const palette = core?.catalog?.palette || [];
    const colorPick = (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem", alignItems: "center", marginBottom: "0.6rem" }}>
            {palette.map((c) => (
                <button key={c} type="button" aria-label={c} title={c} onClick={() => setAddColor(c)} style={{ width: "1.35rem", height: "1.35rem", borderRadius: 5, background: c, cursor: "pointer", padding: 0, border: addColor === c ? `2px solid ${C.accent}` : "1px solid rgba(255,255,255,0.22)" }} />
            ))}
            <ColorPicker aria-label="Custom colour" value={addColor} onChange={(color) => setAddColor(color)} style={{ width: 30, height: 24, border: "none", padding: 0, background: "transparent" }} />
        </div>
    );

    const ratioSelect = (
        <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.74rem", color: C.muted }}>
            Flag shape
            <select value={`${ratio.h}:${ratio.w}`} onChange={(e) => { const [h, w] = e.target.value.split(":").map(Number); run({ cmd: "ratio", h, w }); }} style={field} aria-label="Flag shape">
                {ratios.map((r) => <option key={`${r.h}:${r.w}`} value={`${r.h}:${r.w}`} data-no-translate="true">{`${r.h}:${r.w}`}</option>)}
            </select>
        </label>
    );

    const panel = (id) => {
        if (!core || !state) return null;
        switch (id) {
            case "start":
                return (
                    <div style={section}>
                        {isMobile && <div style={{ marginBottom: "0.6rem" }}>{ratioSelect}</div>}
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(7.2rem, 1fr))", gap: "0.5rem" }}>
                            {core.catalog.templates.map((t) => (
                                <button key={t.id} type="button" onClick={() => run({ cmd: "template", id: t.id })} style={{ ...button, flexDirection: "column", alignItems: "stretch", padding: "0.35rem", gap: "0.3rem", whiteSpace: "normal" }}>
                                    <img src={templateThumbs[t.id]} alt="" style={{ width: "100%", aspectRatio: `${ratio.w} / ${ratio.h}`, objectFit: "contain", borderRadius: 4, boxShadow: "0 0 0 1px rgba(255,255,255,0.16)", background: "#000" }} />
                                    <span style={{ fontSize: "0.7rem", fontWeight: 650 }}>{TEMPLATE_NAMES[t.id]?.label || t.id}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                );
            case "symbols": {
                const shown = core.catalog.symbols.filter((s) => category === "all" || s.category === category);
                return (
                    <div style={section}>
                        {colorPick}
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginBottom: "0.6rem" }}>
                            {SYMBOL_CATEGORIES.map((c) => (
                                <button key={c.id} type="button" className="oh-tap-row" aria-pressed={category === c.id} onClick={() => setCategory(c.id)} style={{ ...button, padding: "0.25rem 0.55rem", fontSize: "0.7rem", ...(category === c.id ? chosen : null) }}>{c.label}</button>
                            ))}
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(3.6rem, 1fr))", gap: "0.4rem" }}>
                            {shown.map((s) => (
                                <button key={s.id} type="button" aria-label={SYMBOL_NAMES[s.id]?.label || s.id} title={SYMBOL_NAMES[s.id]?.label || s.id} onClick={() => run({ cmd: "add", kind: "symbol", symbol: s.id, fill: addColor })} style={{ ...button, padding: "0.4rem", aspectRatio: "1", color: addColor }}>
                                    <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true"><path d={s.d} fill="currentColor" /></svg>
                                </button>
                            ))}
                        </div>
                    </div>
                );
            }
            case "text":
                return (
                    <div style={{ ...section, display: "grid", gap: "0.55rem" }}>
                        {colorPick}
                        <input type="text" value={words} maxLength={120} placeholder="Your text" aria-label="Your text" onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addText(); }} style={field} />
                        <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.74rem", color: C.muted }}>
                            Typeface
                            <select value={typeface} onChange={(e) => setTypeface(e.target.value)} style={{ ...field, flex: 1 }}>
                                {core.catalog.fonts.map((f) => <option key={f.id} value={f.id} data-no-translate="true">{f.label}</option>)}
                            </select>
                        </label>
                        <button type="button" className="oh-tap-row" disabled={!words.trim()} onClick={addText} style={{ ...button, opacity: words.trim() ? 1 : 0.5 }}>Add text</button>
                    </div>
                );
            case "import":
                return (
                    <div style={{ ...section, display: "grid", gap: "0.45rem" }}>
                        <button type="button" className="oh-tap-row" onClick={() => openRef.current?.click()} style={button}>Open an SVG file</button>
                        <button type="button" className="oh-tap-row" onClick={() => placeRef.current?.click()} style={button}>Place an SVG on the flag</button>
                        {currentFlagUrl && <button type="button" className="oh-tap-row" onClick={traceCurrent} style={button}>Trace the current flag</button>}
                        {canEditCurrent && <button type="button" className="oh-tap-row" onClick={editCurrent} style={button}>Edit the current flag</button>}
                        <input ref={openRef} type="file" accept={ACCEPT} onChange={(e) => importFile(e, true)} style={{ display: "none" }} />
                        <input ref={placeRef} type="file" accept={ACCEPT} onChange={(e) => importFile(e, false)} style={{ display: "none" }} />
                        {isMobile && <button type="button" className="oh-tap-row" onClick={() => { setAbout(true); loadLicences(); }} style={{ ...button, marginTop: "0.4rem" }}>About the flag creator</button>}
                    </div>
                );
            case "layers":
                return <LayersList state={state} run={run} multi={multi} setMulti={setMulti} />;
            case "edit":
                return <Properties state={state} run={run} catalog={core.catalog} drawStyle={drawStyle} setDrawStyle={setDrawStyle} options={options} setOptions={setOptions} onCopy={copy} onCut={cut} onPaste={paste} canPaste={canPaste} />;
            default:
                return null;
        }
    };

    const tabs = isMobile ? PHONE_TABS : DESKTOP_TABS;
    const tabStrip = (
        <div role="tablist" style={{ display: "flex", flexWrap: isMobile ? "nowrap" : "wrap", gap: "0.2rem", padding: "0.5rem 0.6rem", borderBottom: `1px solid ${C.line}`, overflowX: isMobile ? "auto" : "visible", scrollbarWidth: "none", flex: "0 0 auto" }}>
            {tabs.map((t) => (
                <button key={t.id} type="button" role="tab" className="oh-tap-row" aria-selected={tab === t.id} onClick={() => setTab(t.id)} style={{ ...button, padding: "0.32rem 0.5rem", ...(tab === t.id ? chosen : { background: "transparent", borderColor: "transparent" }) }}>{t.label}</button>
            ))}
        </div>
    );

    const header = (
        <header style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: isMobile ? "0.45rem 0.55rem" : "0.6rem 0.8rem", background: C.header, borderBottom: `1px solid ${C.line}`, flex: "0 0 auto" }}>
            {isMobile && <button type="button" className="oh-tap" aria-label="Cancel" onClick={requestClose} style={{ ...iconButton, background: "transparent" }}><Icon name="close" /></button>}
            <div style={{ minWidth: 0, marginRight: "0.4rem" }}>
                <div style={{ fontWeight: 800, fontSize: isMobile ? "0.92rem" : "1rem", whiteSpace: "nowrap" }}>Design a flag</div>
                {subject && !isMobile && <div data-no-translate="true" style={{ color: C.muted, fontSize: "0.7rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "16rem" }}>{subject}</div>}
            </div>
            {!isMobile && core && ratioSelect}
            <button type="button" className="oh-tap" aria-label="Undo" title="Undo" disabled={!state?.canUndo} onClick={() => run({ cmd: "undo" })} style={{ ...iconButton, opacity: state?.canUndo ? 1 : 0.4 }}><Icon name="undo" /></button>
            <button type="button" className="oh-tap" aria-label="Redo" title="Redo" disabled={!state?.canRedo} onClick={() => run({ cmd: "redo" })} style={{ ...iconButton, opacity: state?.canRedo ? 1 : 0.4 }}><Icon name="redo" /></button>
            <div style={{ flex: 1 }} />
            {!isMobile && <button type="button" className="oh-tap" aria-label="About the flag creator" title="About the flag creator" onClick={() => { setAbout(true); loadLicences(); }} style={{ ...iconButton, background: "transparent" }}><Icon name="info" /></button>}
            {!isMobile && <button type="button" className="oh-tap-row" onClick={requestClose} style={button}>Cancel</button>}
            {/* Not while a typeface the lettering uses is still arriving: the picture would leave the lettering out (the core refuses too). */}
            <button type="button" className="oh-tap-row" disabled={saving || !core || fontsMissing} onClick={save} style={{ ...accentButton, opacity: saving || !core || fontsMissing ? 0.6 : 1 }}>{saving ? "Saving…" : "Save flag"}</button>
        </header>
    );

    const bars = (
        <>
            {notice && (
                <div role="alert" style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.45rem 0.8rem", background: "rgba(239,68,68,0.12)", borderBottom: "1px solid rgba(239,68,68,0.35)", color: "#fca5a5", fontSize: "0.76rem", flex: "0 0 auto" }}>
                    <span style={{ flex: 1 }}>
                        {notice.save ? "The flag could not be saved: " : notice.open ? "That SVG could not be opened: " : ""}
                        <span data-no-translate="true">{notice.text}</span>
                    </span>
                    <button type="button" className="oh-tap" aria-label="Close" onClick={() => setNotice(null)} style={{ ...iconButton, background: "transparent", border: "none", color: "inherit" }}><Icon name="close" size={14} /></button>
                </div>
            )}
            {confirmDiscard && (
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem", padding: "0.5rem 0.8rem", background: C.surface, borderBottom: `1px solid ${C.line}`, fontSize: "0.8rem", flex: "0 0 auto" }}>
                    <span style={{ flex: 1, fontWeight: 700 }}>Discard this design?</span>
                    <button type="button" className="oh-tap-row" onClick={() => setConfirmDiscard(false)} style={button}>Keep editing</button>
                    <button type="button" className="oh-tap-row" onClick={() => { setConfirmDiscard(false); onClose?.(); }} style={{ ...button, color: "#fca5a5", borderColor: "rgba(239,68,68,0.35)" }}>Discard</button>
                </div>
            )}
        </>
    );

    const aboutView = (
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "1.2rem", display: "grid", alignContent: "start", gap: "0.8rem", maxWidth: "46rem", width: "100%", margin: "0 auto" }}>
            <h2 style={{ margin: 0, fontSize: "1.05rem" }}>About the flag creator</h2>
            <p style={{ margin: 0, color: C.muted, fontSize: "0.82rem", lineHeight: 1.5 }}>The flag creator is built on VectorCraft's geometry and path operations (MIT or Apache-2.0).</p>
            <p data-no-translate="true" style={{ margin: 0, color: C.faint, fontSize: "0.74rem" }}>VectorCraft · github.com/storytold/vectorcraft · 50608f3cdf9f48b653efd23e2f43a705ac4c6964</p>
            <h3 style={{ ...sectionTitle, margin: "0.4rem 0 0" }}>Licences</h3>
            <pre data-no-translate="true" style={{ margin: 0, padding: "0.8rem", background: C.bg, border: `1px solid ${C.line}`, borderRadius: 8, color: C.muted, fontSize: "0.68rem", whiteSpace: "pre-wrap", maxHeight: "50vh", overflowY: "auto" }}>{licences ?? "…"}</pre>
            <div><button type="button" className="oh-tap-row" onClick={() => setAbout(false)} style={button}>Close</button></div>
        </div>
    );

    const canvas = (
        <FlagCanvas
            editor={editorRef.current}
            state={state}
            svg={svg}
            guides={guides}
            run={run}
            multi={multi}
            tool={tool}
            setTool={setTool}
            options={options}
            setOptions={setOptions}
            drawStyle={drawStyle}
            setDrawStyle={setDrawStyle}
            apiRef={canvasApi}
            isMobile={isMobile}
        />
    );

    let body;
    if (failed) {
        body = <div style={{ flex: 1, display: "grid", placeItems: "center", color: "#fca5a5", fontSize: "0.85rem", padding: "1rem" }}>The flag creator could not start.</div>;
    } else if (!core || !state) {
        body = <div style={{ flex: 1, display: "grid", placeItems: "center", color: C.muted, fontSize: "0.85rem" }}>Loading the flag creator…</div>;
    } else if (about) {
        body = aboutView;
    } else if (isMobile) {
        body = (
            <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
                <div style={{ height: "52%", minHeight: 240, display: "flex", flex: "0 0 auto" }}>{canvas}</div>
                {tabStrip}
                <div style={{ flex: 1, minHeight: 0, overflowY: "auto", background: C.surface }}>{panel(tab)}</div>
            </div>
        );
    } else {
        body = (
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
                <aside style={{ width: 304, flex: "0 0 auto", display: "flex", flexDirection: "column", borderRight: `1px solid ${C.line}`, background: C.surface, minHeight: 0 }}>
                    {tabStrip}
                    <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>{panel(tab)}</div>
                </aside>
                {canvas}
                <aside style={{ width: 318, flex: "0 0 auto", borderLeft: `1px solid ${C.line}`, background: C.surface, overflowY: "auto", minHeight: 0 }}>
                    <LayersList state={state} run={run} multi={multi} setMulti={setMulti} />
                    <Properties state={state} run={run} catalog={core.catalog} drawStyle={drawStyle} setDrawStyle={setDrawStyle} options={options} setOptions={setOptions} onCopy={copy} onCut={cut} onPaste={paste} canPaste={canPaste} />
                </aside>
            </div>
        );
    }

    return createPortal(
        <div style={{ position: "fixed", inset: 0, zIndex: 12100, background: "rgba(8,9,11,0.78)", display: "flex", alignItems: "stretch", justifyContent: "center", padding: isMobile ? `${SAFE_TOP} ${SAFE_RIGHT} ${SAFE_BOTTOM} ${SAFE_LEFT}` : "0.6rem" }}>
            <div role="dialog" aria-modal="true" aria-label="Design a flag" style={{ width: "100%", height: isMobile ? `calc(${APP_HEIGHT} - ${SAFE_TOP} - ${SAFE_BOTTOM})` : "auto", display: "flex", flexDirection: "column", background: C.bg, color: C.text, border: isMobile ? "none" : `1px solid ${C.line}`, borderRadius: isMobile ? 0 : 14, overflow: "hidden", fontFamily: "\"Segoe UI\", system-ui, sans-serif", boxShadow: "0 24px 70px rgba(0,0,0,0.6)" }}>
                {header}
                {bars}
                {body}
            </div>
        </div>,
        document.body,
    );
};

export default FlagCreator;
