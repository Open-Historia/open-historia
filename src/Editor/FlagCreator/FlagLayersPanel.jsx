/*! Open Historia — the flag creator's layers and properties © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import { C, button, chosen, field, iconButton, section, sectionTitle } from "./flagCreatorStyle.js";
import { layerLabel } from "./flagCreatorText.js";
import { Icon } from "./flagCreatorIcons.jsx";
import { unionBox } from "./flagTools.js";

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
                        <div key={layer.id} role="listitem" style={{ display: "flex", alignItems: "center", gap: "0.2rem", borderRadius: 7, border: `1px solid ${isSel ? C.lineStrong : "transparent"}`, background: isSel ? C.selected : "transparent", padding: "0.1rem", boxShadow: layer.group ? `inset 3px 0 0 ${C.lineStrong}` : "none" }}>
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

const JOINS = [["miter", "Sharp corners"], ["round", "Round corners"], ["bevel", "Cut corners"]];
const CAPS = [["butt", "Flat ends"], ["round", "Round ends"], ["square", "Square ends"]];

const Choice = ({ on, onClick, children, label }) => (
    <button type="button" className="oh-tap-row" aria-pressed={on} aria-label={label} title={label} onClick={onClick} style={{ ...button, padding: "0.3rem 0.5rem", ...(on ? { background: C.selected, color: "#f4f4f5", border: `1px solid ${C.lineStrong}` } : null) }}>{children}</button>
);

/**
 * Fill and outline: of the selected layers (`onChange` sends a `set` patch) or,
 * with nothing selected, of what the drawing tools make next.
 */
const StyleEditor = ({ value, onChange, done, palette }) => {
    const fill = value.fill;
    const none = fill === "none";
    const gradient = typeof fill === "object" && fill !== null;
    const setColor = (color) => {
        if (gradient) onChange({ fill: { ...fill, stops: [{ at: 0, color }, ...(fill.stops || []).slice(1)] } });
        else onChange({ fill: color });
    };
    const lastSolid = none ? "#fcd116" : firstColor(fill);
    return (
        <>
            <div style={section}>
                <h3 style={sectionTitle}>Fill</h3>
                <Row>
                    <Choice on={none} onClick={() => onChange({ fill: "none" })}>None</Choice>
                    <Choice on={!none && !gradient} onClick={() => onChange({ fill: lastSolid })}>Solid</Choice>
                    <Choice on={gradient} onClick={() => !gradient && onChange({ fill: { type: "linear", angle: 90, stops: [{ at: 0, color: lastSolid }, { at: 1, color: "#000000" }] } })}>Gradient</Choice>
                </Row>
                {!none && (
                    <>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(1.55rem, 1fr))", gap: "0.3rem", margin: "0.5rem 0" }}>
                            {(palette || []).map((color) => (
                                <button key={color} type="button" aria-label={color} title={color} onClick={() => setColor(color)} style={{ aspectRatio: "1", borderRadius: 6, cursor: "pointer", background: color, border: firstColor(fill) === color ? `2px solid ${C.accent}` : "1px solid rgba(255,255,255,0.22)", padding: 0 }} />
                            ))}
                        </div>
                        <Row>
                            <label style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.74rem", color: C.muted }}>
                                <ColorPicker aria-label="Custom colour" value={firstColor(fill)} onChange={setColor} style={{ width: 34, height: 26, border: "none", padding: 0, background: "transparent" }} />
                                {gradient ? "First colour" : "Custom colour"}
                            </label>
                            {gradient && (
                                <label style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.74rem", color: C.muted }}>
                                    <ColorPicker aria-label="Second colour" value={secondColor(fill)} onChange={(color) => onChange({ fill: { ...fill, stops: [fill.stops[0], { at: 1, color }] } })} style={{ width: 34, height: 26, border: "none", padding: 0, background: "transparent" }} />
                                    Second colour
                                </label>
                            )}
                        </Row>
                        {gradient && (
                            <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.5rem" }}>
                                <Row>
                                    <Choice on={fill.type !== "radial"} onClick={() => onChange({ fill: { ...fill, type: "linear" } })}>Linear</Choice>
                                    <Choice on={fill.type === "radial"} onClick={() => onChange({ fill: { ...fill, type: "radial" } })}>Radial</Choice>
                                </Row>
                                {fill.type !== "radial" && <Slider label="Angle" min={0} max={360} value={fill.angle || 0} onChange={(angle) => onChange({ fill: { ...fill, angle } }, "angle")} onDone={done} suffix="°" />}
                            </div>
                        )}
                    </>
                )}
            </div>
            <div style={section}>
                <h3 style={sectionTitle}>Outline</h3>
                <Row>
                    <Choice on={!value.stroke} onClick={() => onChange({ stroke: "" })}>None</Choice>
                    <ColorPicker aria-label="Outline colour" value={value.stroke || "#000000"} onChange={(color) => onChange({ stroke: color, ...(value.strokeWidth ? {} : { strokeWidth: 6 }) })} style={{ width: 34, height: 26, border: "none", padding: 0, background: "transparent" }} />
                </Row>
                {value.stroke && (
                    <div style={{ display: "grid", gap: "0.45rem", marginTop: "0.45rem" }}>
                        <Slider label="Width" min={1} max={100} value={value.strokeWidth || 6} onChange={(strokeWidth) => onChange({ strokeWidth }, "width")} onDone={done} />
                        <Row>
                            {JOINS.map(([join, label]) => <Choice key={join} label={label} on={(value.strokeJoin || "round") === join} onClick={() => onChange({ strokeJoin: join })}><JoinIcon kind={join} /></Choice>)}
                            <span style={{ width: "0.4rem" }} />
                            {CAPS.map(([cap, label]) => <Choice key={cap} label={label} on={(value.strokeCap || "butt") === cap} onClick={() => onChange({ strokeCap: cap })}><CapIcon kind={cap} /></Choice>)}
                        </Row>
                    </div>
                )}
            </div>
        </>
    );
};

const JoinIcon = ({ kind }) => (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinejoin={kind} strokeLinecap="butt"><path d="M3 13V3h10" /></svg>
);
const CapIcon = ({ kind }) => (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap={kind}><path d="M4 8h7" /></svg>
);

const ActionButton = ({ onClick, children, danger, disabled, label }) => (
    <button type="button" className="oh-tap-row" disabled={disabled} aria-label={label} title={label} onClick={onClick} style={{ ...button, opacity: disabled ? 0.45 : 1, ...(danger ? { color: "#fca5a5", border: "1px solid rgba(239,68,68,0.35)" } : null) }}>{children}</button>
);

export const Properties = ({ state, run, catalog, drawStyle, setDrawStyle, options, setOptions, onCopy, onCut, onPaste, canPaste }) => {
    const layers = state?.doc?.layers || [];
    const ids = state?.selection || [];
    const selected = ids.map((id) => layers.find((l) => l.id === id)).filter(Boolean);
    const palette = catalog?.palette || [];
    if (!selected.length) {
        return (
            <>
                <div style={{ ...section, paddingBottom: 0, borderBottom: "none" }}>
                    <h3 style={{ ...sectionTitle, margin: 0 }}>Drawing style</h3>
                </div>
                <StyleEditor value={drawStyle} onChange={(patch) => setDrawStyle({ ...drawStyle, ...patch })} done={() => {}} palette={palette} />
                {canPaste && <div style={{ ...section, borderBottom: "none" }}><ActionButton onClick={onPaste}>Paste</ActionButton></div>}
            </>
        );
    }
    const l = selected[0];
    const one = selected.length === 1;
    const key = ids.join(",");
    const set = (patch, gesture) => run({ cmd: "set", ids, patch, gesture: gesture ? `${gesture}-${key}` : undefined });
    const done = () => run({ cmd: "endGesture" });
    const drawable = selected.every((x) => x.kind !== "artwork" && x.kind !== "image");
    const face = l.kind === "text" ? (catalog?.fonts || []).find((f) => f.id === (l.font || "cinzel")) : null;
    const box = unionBox(ids.map((id) => (state.boxes || []).find((b) => b.id === id)?.bounds));
    const grouped = selected.some((x) => x.group);
    const free = selected.filter((x) => !x.locked).map((x) => x.id);
    // Typed sizes of several layers scale them together about the selection's top left.
    const setBox = (field, value) => {
        if (!box || !Number.isFinite(value)) return;
        const [x0, y0, x1, y1] = box;
        const gesture = `box-${field}-${key}`;
        if (field === "x" || field === "y") run({ cmd: "move", ids: free, dx: field === "x" ? value - x0 : 0, dy: field === "y" ? value - y0 : 0 });
        else if (value > 0) run({ cmd: "scale", ids: free, sx: field === "w" ? value / Math.max(1e-6, x1 - x0) : 1, sy: field === "h" ? value / Math.max(1e-6, y1 - y0) : 1, ox: x0, oy: y0, strokes: !!options.scaleStrokes, gesture });
    };

    return (
        <>
            {drawable && <StyleEditor value={{ fill: l.fill, stroke: l.stroke, strokeWidth: l.strokeWidth, strokeJoin: l.strokeJoin, strokeCap: l.strokeCap }} onChange={set} done={done} palette={palette} />}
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
            <div style={section}>
                <h3 style={sectionTitle}>Position and size</h3>
                {one ? (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: "0.35rem" }}>
                        <NumberField label="X" value={l.x} onChange={(x) => set({ x }, "x")} onDone={done} />
                        <NumberField label="Y" value={l.y} onChange={(y) => set({ y }, "y")} onDone={done} />
                        <NumberField label="W" value={l.w} onChange={(w) => set({ w, ...(options.scaleStrokes && l.stroke && l.strokeWidth ? { strokeWidth: Math.min(200, l.strokeWidth * Math.sqrt(w / l.w)) } : {}) }, "w")} onDone={done} />
                        <NumberField label="H" value={l.h} onChange={(h) => set({ h, ...(options.scaleStrokes && l.stroke && l.strokeWidth ? { strokeWidth: Math.min(200, l.strokeWidth * Math.sqrt(h / l.h)) } : {}) }, "h")} onDone={done} />
                        <NumberField label="°" value={l.rot || 0} onChange={(rot) => set({ rot }, "rot")} onDone={done} />
                    </div>
                ) : box && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "0.35rem" }}>
                        <NumberField label="X" value={box[0]} onChange={(v) => setBox("x", v)} onDone={done} />
                        <NumberField label="Y" value={box[1]} onChange={(v) => setBox("y", v)} onDone={done} />
                        <NumberField label="W" value={box[2] - box[0]} onChange={(v) => setBox("w", v)} onDone={done} />
                        <NumberField label="H" value={box[3] - box[1]} onChange={(v) => setBox("h", v)} onDone={done} />
                    </div>
                )}
                <div style={{ marginTop: "0.5rem" }}>
                    <Row>
                        <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "mirror", ids, axis: "x" })} style={button}><span aria-hidden="true">⇋</span>Flip horizontally</button>
                        <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "mirror", ids, axis: "y" })} style={button}><span aria-hidden="true">⇵</span>Flip vertically</button>
                        <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "mirror", ids, axis: "x", copy: true })} style={button}>Mirror copy</button>
                    </Row>
                    <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginTop: "0.5rem", fontSize: "0.74rem", color: C.muted }}>
                        <input type="checkbox" checked={!!options.scaleStrokes} onChange={(e) => setOptions({ ...options, scaleStrokes: e.target.checked })} style={{ accentColor: "#9a9aa2" }} />
                        Scale outlines with the shape
                    </label>
                </div>
            </div>
            <div style={section}>
                <h3 style={sectionTitle}>Arrange</h3>
                <Row>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "arrange", ids, to: "front" })} style={button}>Bring to front</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "arrange", ids, to: "forward" })} style={button}>Bring forward</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "arrange", ids, to: "backward" })} style={button}>Send backward</button>
                    <button type="button" className="oh-tap-row" onClick={() => run({ cmd: "arrange", ids, to: "back" })} style={button}>Send to back</button>
                </Row>
                <div style={{ marginTop: "0.45rem" }}>
                    <Row>
                        <ActionButton disabled={selected.length < 2} onClick={() => run({ cmd: "group", ids })}>Group</ActionButton>
                        <ActionButton disabled={!grouped} onClick={() => run({ cmd: "ungroup", ids })}>Ungroup</ActionButton>
                    </Row>
                </div>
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
                {selected.length > 2 && (
                    <div style={{ marginTop: "0.4rem" }}>
                        <Row>
                            <ActionButton onClick={() => run({ cmd: "distribute", ids, axis: "x" })}>Space evenly across</ActionButton>
                            <ActionButton onClick={() => run({ cmd: "distribute", ids, axis: "y" })}>Space evenly down</ActionButton>
                        </Row>
                    </div>
                )}
            </div>
            {drawable && (
                <div style={section}>
                    <h3 style={sectionTitle}>Path</h3>
                    {selected.length > 1 && (
                        <div style={{ marginBottom: "0.4rem" }}>
                            <Row>
                                {[["unite", "Unite"], ["subtract", "Subtract"], ["intersect", "Intersect"], ["exclude", "Exclude"]].map(([op, label]) => (
                                    <button key={op} type="button" className="oh-tap-row" onClick={() => run({ cmd: "boolean", ids, op })} style={button}>{label}</button>
                                ))}
                            </Row>
                        </div>
                    )}
                    <Row>
                        <ActionButton disabled={selected.every((x) => x.kind === "path")} onClick={() => run({ cmd: "toPath", ids })}>Convert to path</ActionButton>
                        <ActionButton disabled={!selected.some((x) => x.stroke && x.strokeWidth)} onClick={() => run({ cmd: "outlineStroke", ids })}>Outline to shape</ActionButton>
                    </Row>
                </div>
            )}
            <div style={{ ...section, borderBottom: "none" }}>
                <Row>
                    <ActionButton onClick={onCopy}>Copy</ActionButton>
                    <ActionButton onClick={onCut}>Cut</ActionButton>
                    <ActionButton disabled={!canPaste} onClick={onPaste}>Paste</ActionButton>
                    <ActionButton onClick={() => run({ cmd: "duplicate", ids })}>Duplicate</ActionButton>
                    <ActionButton danger onClick={() => run({ cmd: "delete", ids })}>Delete</ActionButton>
                </Row>
            </div>
        </>
    );
};
