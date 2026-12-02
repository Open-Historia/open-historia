/*! Open Historia — the flag creator's layers and properties © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import { C, button, chosen, field, iconButton, section, sectionTitle } from "./flagCreatorStyle.js";
import { layerLabel } from "./flagCreatorText.js";
import { Icon } from "./flagCreatorIcons.jsx";

const firstColor = (fill) => (typeof fill === "string" ? fill : fill?.stops?.[0]?.color || "#ffffff");
const secondColor = (fill) => (typeof fill === "string" ? fill : fill?.stops?.at(-1)?.color || "#ffffff");

const Row = ({ children, wrap = true }) => (
    <div style={{ display: "flex", flexWrap: wrap ? "wrap" : "nowrap", gap: "0.35rem", alignItems: "center" }}>{children}</div>
);

const Slider = ({ label, min, max, step = 1, value, onChange, onDone, suffix = "" }) => (
    <label style={{ display: "grid", gridTemplateColumns: "6.2rem 1fr 2.8rem", alignItems: "center", gap: "0.45rem", fontSize: "0.74rem", color: C.muted }}>
        <span>{label}</span>
        <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(e) => onChange(Number(e.target.value))}
            onPointerUp={onDone}
            onKeyUp={onDone}
            onBlur={onDone}
            style={{ width: "100%", accentColor: "#9a9aa2" }}
        />
        <span style={{ textAlign: "right", color: C.text, fontVariantNumeric: "tabular-nums" }}>{`${Math.round(value * 100) / 100}${suffix}`}</span>
    </label>
);

const NumberField = ({ label, value, onChange, onDone }) => (
    <label style={{ display: "grid", gap: "0.15rem", fontSize: "0.66rem", color: C.muted }}>
        <span>{label}</span>
        <input
            type="number"
            inputMode="decimal"
            value={Number.isFinite(value) ? Math.round(value * 10) / 10 : ""}
            onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(v)) onChange(v); }}
            onBlur={onDone}
            style={{ ...field, width: "100%" }}
        />
    </label>
);

export const LayersList = ({ state, run, multi, setMulti }) => {
    const layers = state?.doc?.layers || [];
    const selection = state?.selection || [];
    const pick = (id, event) => {
        const add = multi || event.shiftKey || event.ctrlKey || event.metaKey;
        const ids = add ? (selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]) : [id];
        run({ cmd: "select", ids });
    };
    return (
        <div style={section}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "0.45rem" }}>
                <h3 style={{ ...sectionTitle, margin: 0 }}>Layers</h3>
                <button type="button" className="oh-tap-row" aria-pressed={multi} onClick={() => setMulti(!multi)} style={{ ...button, padding: "0.25rem 0.5rem", fontSize: "0.7rem", ...(multi ? chosen : null) }}>Select several</button>
            </div>
            <div role="list" style={{ display: "grid", gap: "0.2rem" }}>
                {[...layers].reverse().map((layer, i) => {
                    const index = layers.length - 1 - i;
                    const label = layerLabel(layer);
                    const isSel = selection.includes(layer.id);
                    return (
                        <div key={layer.id} role="listitem" style={{ display: "flex", alignItems: "center", gap: "0.2rem", borderRadius: 7, border: `1px solid ${isSel ? C.lineStrong : "transparent"}`, background: isSel ? C.selected : "transparent", padding: "0.1rem" }}>
                            <button type="button" className="oh-tap" aria-label={layer.hidden ? "Show" : "Hide"} title={layer.hidden ? "Show" : "Hide"} onClick={() => run({ cmd: "set", ids: [layer.id], patch: { hidden: !layer.hidden } })} style={{ ...iconButton, background: "transparent", border: "none", opacity: layer.hidden ? 0.45 : 0.9 }}><Icon name={layer.hidden ? "eyeOff" : "eye"} size={14} /></button>
                            <button type="button" className="oh-tap" aria-label={layer.locked ? "Unlock" : "Lock"} title={layer.locked ? "Unlock" : "Lock"} onClick={() => run({ cmd: "set", ids: [layer.id], patch: { locked: !layer.locked } })} style={{ ...iconButton, background: "transparent", border: "none", opacity: layer.locked ? 0.95 : 0.35 }}><Icon name={layer.locked ? "lock" : "unlock"} size={14} /></button>
                            <span aria-hidden="true" style={{ width: 14, height: 14, flex: "0 0 auto", borderRadius: 3, background: layer.kind === "artwork" || layer.kind === "image" ? C.faint : firstColor(layer.fill), boxShadow: "0 0 0 1px rgba(255,255,255,0.25)" }} />
                            <button type="button" className="oh-tap-row" onClick={(e) => pick(layer.id, e)} style={{ flex: 1, minWidth: 0, textAlign: "left", background: "transparent", border: "none", color: layer.hidden ? C.faint : C.text, cursor: "pointer", fontSize: "0.76rem", fontWeight: isSel ? 750 : 550, padding: "0.35rem 0.3rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {label.own ? <span data-no-translate="true">{label.text}</span> : label.text}
                            </button>
                            <button type="button" className="oh-tap" aria-label="Move up" title="Move up" disabled={index === layers.length - 1} onClick={() => run({ cmd: "reorder", id: layer.id, index: index + 1 })} style={{ ...iconButton, background: "transparent", border: "none", opacity: index === layers.length - 1 ? 0.25 : 0.8 }}><Icon name="up" size={14} /></button>
                            <button type="button" className="oh-tap" aria-label="Move down" title="Move down" disabled={index === 0} onClick={() => run({ cmd: "reorder", id: layer.id, index: index - 1 })} style={{ ...iconButton, background: "transparent", border: "none", opacity: index === 0 ? 0.25 : 0.8 }}><Icon name="down" size={14} /></button>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export const Properties = ({ state, run, catalog }) => {
    const layers = state?.doc?.layers || [];
    const ids = state?.selection || [];
    const selected = ids.map((id) => layers.find((l) => l.id === id)).filter(Boolean);
    if (!selected.length) {
        return <div style={{ ...section, color: C.faint, fontSize: "0.78rem" }}>Select a layer to edit it.</div>;
    }
    const l = selected[0];
    const one = selected.length === 1;
    const key = ids.join(",");
    const set = (patch, gesture) => run({ cmd: "set", ids, patch, gesture: gesture ? `${gesture}-${key}` : undefined });
    const done = () => run({ cmd: "endGesture" });
    const drawable = l.kind !== "artwork" && l.kind !== "image";
    const gradient = typeof l.fill === "object" && l.fill !== null;
    const setFill = (color) => {
        if (gradient) set({ fill: { ...l.fill, stops: [{ at: 0, color }, ...(l.fill.stops || []).slice(1)] } });
        else set({ fill: color });
    };
    const face = l.kind === "text" ? (catalog?.fonts || []).find((f) => f.id === (l.font || "cinzel")) : null;

    return (
        <>
            {drawable && (
                <div style={section}>
                    <h3 style={sectionTitle}>Fill</h3>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(1.55rem, 1fr))", gap: "0.3rem", marginBottom: "0.5rem" }}>
                        {(catalog?.palette || []).map((color) => (
                            <button key={color} type="button" aria-label={color} title={color} onClick={() => setFill(color)} style={{ aspectRatio: "1", borderRadius: 6, cursor: "pointer", background: color, border: firstColor(l.fill) === color ? `2px solid ${C.accent}` : "1px solid rgba(255,255,255,0.22)", padding: 0 }} />
                        ))}
                    </div>
                    <Row>
                        <label style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.74rem", color: C.muted }}>
                            <input type="color" aria-label="Custom colour" value={firstColor(l.fill)} onChange={(e) => setFill(e.target.value)} style={{ width: 34, height: 26, border: "none", padding: 0, background: "transparent" }} />
                            Custom colour
                        </label>
                        <div style={{ flex: 1 }} />
                        <button type="button" className="oh-tap-row" aria-pressed={!gradient} onClick={() => gradient && set({ fill: firstColor(l.fill) })} style={{ ...button, padding: "0.3rem 0.5rem", ...(gradient ? null : chosen) }}>Solid</button>
                        <button type="button" className="oh-tap-row" aria-pressed={gradient} onClick={() => !gradient && set({ fill: { type: "linear", angle: 90, stops: [{ at: 0, color: firstColor(l.fill) }, { at: 1, color: "#000000" }] } })} style={{ ...button, padding: "0.3rem 0.5rem", ...(gradient ? chosen : null) }}>Gradient</button>
                    </Row>
                    {gradient && (
                        <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.5rem" }}>
                            <Row>
                                <input type="color" aria-label="First colour" value={firstColor(l.fill)} onChange={(e) => setFill(e.target.value)} style={{ width: 34, height: 26, border: "none", padding: 0, background: "transparent" }} />
                                <input type="color" aria-label="Second colour" value={secondColor(l.fill)} onChange={(e) => set({ fill: { ...l.fill, stops: [l.fill.stops[0], { at: 1, color: e.target.value }] } })} style={{ width: 34, height: 26, border: "none", padding: 0, background: "transparent" }} />
                            </Row>
                            <Slider label="Angle" min={0} max={360} value={l.fill.angle || 0} onChange={(angle) => set({ fill: { ...l.fill, angle } }, "angle")} onDone={done} suffix="°" />
                        </div>
                    )}
                </div>
            )}
            {drawable && (
                <div style={section}>
                    <h3 style={sectionTitle}>Outline</h3>
                    <Row>
                        <button type="button" className="oh-tap-row" aria-pressed={!l.stroke} onClick={() => set({ stroke: "" })} style={{ ...button, padding: "0.3rem 0.5rem", ...(l.stroke ? null : chosen) }}>None</button>
                        <input type="color" aria-label="Outline colour" value={l.stroke || "#000000"} onChange={(e) => set({ stroke: e.target.value }, "stroke")} onBlur={done} style={{ width: 34, height: 26, border: "none", padding: 0, background: "transparent" }} />
                    </Row>
                    {l.stroke && <div style={{ marginTop: "0.45rem" }}><Slider label="Width" min={1} max={60} value={l.strokeWidth || 6} onChange={(strokeWidth) => set({ strokeWidth }, "width")} onDone={done} /></div>}
                </div>
            )}
            <div style={section}>
                <Slider label="Opacity" min={0} max={100} value={Math.round((l.opacity ?? 1) * 100)} onChange={(v) => set({ opacity: v / 100 }, "opacity")} onDone={done} suffix="%" />
                {one && l.kind === "star" && (
                    <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.45rem" }}>
                        <Slider label="Points" min={3} max={24} value={l.points || 5} onChange={(points) => set({ points }, "points")} onDone={done} />
                        <Slider label="Inner size" min={5} max={95} value={Math.round((l.inner ?? 0.382) * 100)} onChange={(v) => set({ inner: v / 100 }, "inner")} onDone={done} suffix="%" />
                    </div>
                )}
                {one && l.kind === "polygon" && <div style={{ marginTop: "0.45rem" }}><Slider label="Sides" min={3} max={12} value={l.sides || 6} onChange={(sides) => set({ sides }, "sides")} onDone={done} /></div>}
                {one && l.kind === "rect" && <div style={{ marginTop: "0.45rem" }}><Slider label="Corners" min={0} max={50} value={Math.round((l.corner || 0) * 100)} onChange={(v) => set({ corner: v / 100 }, "corner")} onDone={done} suffix="%" /></div>}
                {one && l.kind === "text" && (
                    <div style={{ display: "grid", gap: "0.45rem", marginTop: "0.5rem" }}>
                        <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.7rem", color: C.muted }}>
                            <span>Text</span>
                            <input type="text" data-no-translate="true" value={l.text || ""} maxLength={120} onChange={(e) => e.target.value.trim() && set({ text: e.target.value }, "text")} onBlur={done} style={field} />
                        </label>
                        <Row>
                            <label style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.72rem", color: C.muted }}>
                                Typeface
                                <select value={l.font || "cinzel"} onChange={(e) => set({ font: e.target.value, weight: e.target.value === "cinzel" ? 700 : 400, italic: false })} style={field}>
                                    {(catalog?.fonts || []).map((f) => <option key={f.id} value={f.id} data-no-translate="true">{f.label}</option>)}
                                </select>
                            </label>
                            {face && face.faces.some((x) => x.italic) ? (
                                <button type="button" className="oh-tap-row" aria-pressed={!!l.italic} onClick={() => set({ italic: !l.italic })} style={{ ...button, padding: "0.3rem 0.5rem", fontStyle: "italic", ...(l.italic ? chosen : null) }}>Italic</button>
                            ) : (
                                <label style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.72rem", color: C.muted }}>
                                    Weight
                                    <select value={l.weight || 700} onChange={(e) => set({ weight: Number(e.target.value) })} style={field}>
                                        {(face?.faces || []).map((x) => <option key={x.key} value={x.weight}>{x.weight}</option>)}
                                    </select>
                                </label>
                            )}
                        </Row>
                        <Slider label="Letter spacing" min={-20} max={100} value={Math.round((l.spacing || 0) * 100)} onChange={(v) => set({ spacing: v / 100 }, "spacing")} onDone={done} suffix="%" />
                    </div>
                )}
            </div>
            {one && (
                <div style={section}>
                    <h3 style={sectionTitle}>Position</h3>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "0.35rem" }}>
                        <NumberField label="X" value={l.x} onChange={(x) => set({ x }, "x")} onDone={done} />
                        <NumberField label="Y" value={l.y} onChange={(y) => set({ y }, "y")} onDone={done} />
                        <NumberField label="W" value={l.w} onChange={(w) => set({ w }, "w")} onDone={done} />
                        <NumberField label="H" value={l.h} onChange={(h) => set({ h }, "h")} onDone={done} />
                        <NumberField label="°" value={l.rot || 0} onChange={(rot) => set({ rot }, "rot")} onDone={done} />
                    </div>
                </div>
            )}
            <div style={section}>
                <h3 style={sectionTitle}>Arrange</h3>
                <Row>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "arrange", ids, to: "front" })} style={button}>Bring to front</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "arrange", ids, to: "forward" })} style={button}>Bring forward</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "arrange", ids, to: "backward" })} style={button}>Send backward</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "arrange", ids, to: "back" })} style={button}>Send to back</button>
                </Row>
            </div>
            <div style={section}>
                <h3 style={sectionTitle}>Mirror</h3>
                <Row>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "mirror", ids, axis: "x" })} style={button}><span aria-hidden="true">⇋</span>Flip horizontally</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "mirror", ids, axis: "y" })} style={button}><span aria-hidden="true">⇵</span>Flip vertically</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "mirror", ids, axis: "x", copy: true })} style={button}>Mirror copy</button>
                </Row>
            </div>
            <div style={section}>
                <h3 style={sectionTitle}>Align</h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.3rem" }}>
                    {[["left", "Align left", "⇤"], ["hcenter", "Centre horizontally", "↔"], ["right", "Align right", "⇥"], ["top", "Align top", "⤒"], ["vcenter", "Centre vertically", "↕"], ["bottom", "Align bottom", "⤓"]].map(([to, label, icon]) => (
                        <button key={to} type="button" className="oh-tap-row" aria-label={label} title={label} onClick={() => run({ cmd: "align", ids, to })} style={{ ...button, padding: "0.35rem 0.3rem" }}>
                            <span aria-hidden="true">{icon}</span>
                        </button>
                    ))}
                </div>
            </div>
            {selected.length > 1 && (
                <div style={section}>
                    <h3 style={sectionTitle}>Combine</h3>
                    <Row>
                        {[["unite", "Unite"], ["subtract", "Subtract"], ["intersect", "Intersect"], ["exclude", "Exclude"]].map(([op, label]) => (
                            <button key={op} type="button" className="oh-tap-row" onClick={() => run({ cmd: "boolean", ids, op })} style={button}>{label}</button>
                        ))}
                    </Row>
                </div>
            )}
            <div style={{ ...section, borderBottom: "none" }}>
                <Row>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "duplicate", ids })} style={button}>Duplicate</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "delete", ids })} style={{ ...button, color: "#fca5a5", borderColor: "rgba(239,68,68,0.35)" }}>Delete</button>
                </Row>
            </div>
        </>
    );
};
