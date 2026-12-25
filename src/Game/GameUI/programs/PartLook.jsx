/*! Open Historia — one of the game's own parts, drawn as the game showed it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Draws a look noted from the game (runtime/ui/partLooks.js): each box where
// the browser put it, with the colours, borders, corners, shadow, opacity and
// lettering the browser computed, its words, pictures and icons. Nothing here
// is the game's own component: it is a picture made of boxes, so it cannot be
// clicked, and it holds only what readLook lets through.

import React from "react";

const shapeProps = (styles) => ({ ...styles });

const Shape = ({ node }) => React.createElement(node.t, { ...node.a, style: shapeProps(node.s) }, ...(node.c ?? []).map((child, index) => <Shape key={index} node={child} />));

const Node = ({ node }) => {
  const [left, top, width, height] = node.r;
  if (typeof node.x === "string") {
    return (
      <span data-no-translate="" style={{ alignItems: node.m ? "center" : "flex-start", display: "flex", height, left, opacity: node.o ?? 1, overflow: "hidden", position: "absolute", top, width: width + 1.5 }}>
        <span style={{ minWidth: 0, ...(node.m ? { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } : {}) }}>{node.x}</span>
      </span>
    );
  }
  const place = { boxSizing: "border-box", height, left, margin: 0, padding: 0, position: "absolute", top, width };
  if (node.t === "svg") {
    return (
      <svg aria-hidden="true" style={{ ...place, ...node.s, overflow: "visible" }} viewBox={node.v}>
        {node.c.map((child, index) => <Shape key={index} node={child} />)}
      </svg>
    );
  }
  if (node.t === "img") return <img alt="" draggable={false} src={node.p} style={{ ...place, ...node.s }} />;
  return (
    <div style={{ ...place, ...node.s }}>
      {(node.c ?? []).map((child, index) => <Node key={index} node={child} />)}
    </div>
  );
};

// `fit`: { width, height } to scale the look into (kept whole, centred); without it, its own size.
// `tint`: a colour a script gave the part (setColor): its ground, as in the game.
const PartLook = ({ look, fit = null, style = null, tint = "" }) => {
  if (!look) return null;
  const [, , width, height] = look.r;
  const root = { ...look, r: [0, 0, width, height], ...(/^#[0-9A-F]{6}$/.test(tint) ? { s: { ...look.s, backgroundColor: tint } } : {}) };
  if (!fit) return <div aria-hidden="true" style={{ height, pointerEvents: "none", position: "relative", width, ...style }}><Node node={root} /></div>;
  const scale = Math.min(fit.width / Math.max(width, 1), fit.height / Math.max(height, 1), fit.most ?? 1);
  return (
    <div aria-hidden="true" style={{ alignItems: "center", display: "flex", height: fit.height, justifyContent: "center", overflow: "hidden", pointerEvents: "none", width: fit.width, ...style }}>
      <div style={{ flex: "0 0 auto", height: height * scale, position: "relative", width: width * scale }}>
        <div style={{ height, left: 0, position: "absolute", top: 0, transform: `scale(${scale})`, transformOrigin: "0 0", width }}><Node node={root} /></div>
      </div>
    </div>
  );
};

export default PartLook;
