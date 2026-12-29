/*! Open Historia — field tool help. AGPL-3.0-or-later (see LICENSE). */
import React, { createContext, useContext, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { uiString } from "../../runtime/translator.js";
import { BONE, STEEL, plateStyle } from "./warRoomLook.js";

const Help = createContext(null);

// Cards in the scrolling room and the army dock also need help when a
// command is disabled. Anchor outside either clipping container.
export const FieldButton = ({ advice, children, ...rest }) => {
  const [at, place] = useState(null);
  const id = useId();
  const clear = () => place(null);
  useEffect(() => {
    if (!at) return undefined;
    const key = e => { if (e.key === "Escape") clear(); };
    window.addEventListener("keydown", key);
    window.addEventListener("resize", clear);
    document.addEventListener("scroll", clear, true);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", clear);
      document.removeEventListener("scroll", clear, true);
    };
  }, [at]);
  const explain = event => {
    if (!advice || event.pointerType === "touch") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.min(290, innerWidth - 20);
    const left = Math.max(10, Math.min(innerWidth - width - 10, rect.left + (rect.width - width) / 2));
    place({ left, width, ...(rect.top > innerHeight / 2 ? { bottom: innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }) });
  };
  return <>
    <button type="button" className="oh-tap" {...rest} aria-describedby={at ? id : undefined}
      onPointerEnter={explain} onPointerLeave={clear} onPointerDown={clear}
      onFocus={e => { if (e.currentTarget.matches(":focus-visible")) explain(e); }} onBlur={clear}>
      {children}
    </button>
    {at && advice && createPortal(
      <div role="tooltip" data-oh-field-advice="" data-no-translate="" id={id} style={{ ...plateStyle(), ...at,
        position: "fixed", zIndex: 11000, lineHeight: 1.45, fontSize: ".8rem", padding: ".65rem .8rem", borderRadius: 9,
        color: BONE, pointerEvents: "none", boxSizing: "border-box", border: "1px solid " + STEEL.seam,
        boxShadow: "var(--oh-hud-shadow-soft)" }}>{advice}</div>, document.body)}
  </>;
};

export const RailHelp = ({ shown, isMobile, children }) => {
  const [reading, read] = useState(false);
  const [hint, show] = useState(null);
  if (!shown && (reading || hint)) { read(false); show(null); }
  useEffect(() => {
    if (!hint && !reading) return undefined;
    const dismiss = () => { show(null); read(false); };
    const away = e => { if (!e.target.closest?.("[data-oh-war-room-rail]")) dismiss(); };
    const key = e => { if (e.key === "Escape") { e.stopPropagation(); dismiss(); } };
    const clear = () => show(null);
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", clear);
    document.addEventListener("scroll", clear, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", clear);
      document.removeEventListener("scroll", clear, true);
    };
  }, [hint, reading]);
  return (
    <Help.Provider value={{ reading, show, isMobile, hint }}>
      <button type="button" className="oh-tap" data-oh-tool-help="" aria-label={uiString("Help")}
        title={uiString("Help")} aria-pressed={reading} onClick={() => { show(null); read(!reading); }}
        style={{ border: "1px solid " + STEEL.seam, borderRadius: "50%", flex: "0 0 auto", cursor: "pointer",
          width: "1.65rem", height: "1.65rem", color: BONE, fontWeight: 800, background: reading ? "#367586" : "#18222c" }}>?</button>
      {children}
      {hint && shown && createPortal(
        <div role="tooltip" data-no-translate="" id={hint.id}
          style={{ ...plateStyle(), position: "fixed", left: hint.x, top: hint.y, transform: "translateY(-50%)",
            zIndex: 11000, lineHeight: 1.45, fontSize: ".8rem", padding: ".65rem .8rem", borderRadius: 9,
            maxWidth: "min(19rem, calc(100vw - 7rem))", color: BONE, pointerEvents: "none", boxSizing: "border-box",
            border: "1px solid " + STEEL.seam, boxShadow: "var(--oh-hud-shadow-soft)" }}>
          {hint.text}
        </div>, document.body)}
    </Help.Provider>
  );
};

// The wrapper receives hover even when the command itself is unavailable.
// On touch, ? switches the whole rail to a safe, read-only mode.
export const RailButton = ({ front, title, disabled, onClick, ...rest }) => {
  const { reading, show, isMobile, hint } = useContext(Help);
  const id = useId();
  const text = uiString(front ? (isMobile
    ? "Tap a neighbour to cover its border, or drag to draw your own front."
    : "Click a neighbour to cover its border, or right-drag to draw your own front.") : title);
  const explain = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    show({ id, text, x: rect.right + 10, y: Math.min(innerHeight - 92, Math.max(92, rect.top + rect.height / 2)) });
  };
  const clear = () => show(current => current?.id === id ? null : current);
  return (
    <div style={{ display: "flex", width: "100%", flex: "0 0 auto", justifyContent: "center" }}
      onPointerEnter={e => { if (e.pointerType !== "touch" && !reading) explain(e); }}
      onPointerLeave={() => { if (!reading) clear(); }}>
      <button type="button" {...rest} aria-label={text} aria-describedby={hint?.id === id ? id : undefined}
        onFocus={e => { if (e.currentTarget.matches(":focus-visible")) explain(e); }} onBlur={() => { if (!reading) clear(); }}
        disabled={!reading && disabled} onClick={reading ? explain : e => { clear(); onClick(e); }} />
    </div>
  );
};
