/*! Open Historia — Flag Creator: its banner behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "in the flag menu, there should be a button that opens a full Vector art flag
// creator where you can easily make your flag" (the owner, 2026-12-01).
//
// A heraldic drafting table at night. On the pole a flag is drawn as the
// creator draws one: its three stripes laid down one after another, a gold star
// set in the middle, the creator's selection box and snap guides closing round
// it; beside it the palette and the symbol tray, and along the foot the pattern
// book of starting designs. With Reduce motion everything stands drawn.
//
// Flat shapes only: nothing is a gradient, nothing purple.

import React from "react";

import { Brackets, FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import {
  STUDIO_CRIMSON,
  STUDIO_FACE,
  STUDIO_GOLD,
  STUDIO_GREEN,
  STUDIO_HANDLE,
  STUDIO_INK,
  STUDIO_NAVY,
  STUDIO_PARCHMENT,
  STUDIO_PARCHMENT_SOFT,
  STUDIO_RULE,
  STUDIO_SLATE,
  STUDIO_TABLE,
} from "./flagCreatorChrome.js";

const star = (cx, cy, r, inner = 0.382) => Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 5;
  const rr = i % 2 === 0 ? r : r * inner;
  return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`;
}).join(" ");

// The flag on its pole, drawn as the creator draws it.
const Flag = ({ still }) => {
  const x = 78;
  const y = 44;
  const w = 330;
  const h = 220;
  const stripe = (fill, at, delay) => (
    <rect fill={fill} height={h / 3} width={w} x={x} y={y + (at * h) / 3} style={{ transformOrigin: `${x}px ${y + (at * h) / 3}px`, transformBox: "view-box", ...motion(still, "ohUpdGrow", 700, delay) }} />
  );
  return (
    <g>
      <rect fill="#8b9099" height="270" width="8" x="66" y="34" />
      <circle cx="70" cy="30" fill={STUDIO_GOLD} r="9" />
      <g style={{ transformOrigin: `${x}px ${y + h / 2}px`, transformBox: "view-box", ...forever(still, "ohUpdSway", 7000, 2600, "cubic-bezier(0.45, 0, 0.55, 1)") }}>
        <rect fill="none" height={h} stroke={STUDIO_RULE} strokeDasharray="4 5" width={w} x={x} y={y} />
        {stripe(STUDIO_GREEN, 0, 300)}
        {stripe(STUDIO_PARCHMENT, 1, 600)}
        {stripe(STUDIO_CRIMSON, 2, 900)}
        <g style={motion(still, "ohUpdStamp", 700, 1350)}>
          <circle cx={x + w / 2} cy={y + h / 2} fill={STUDIO_NAVY} r="58" />
          <polygon fill={STUDIO_GOLD} points={star(x + w / 2, y + h / 2, 44)} />
        </g>
        {/* The creator's selection round the emblem: its box, eight handles and the rotate handle. */}
        <g style={motion(still, "ohUpdFade", 500, 2000)}>
          <rect fill="none" height="124" stroke={STUDIO_HANDLE} strokeWidth="2" width="124" x={x + w / 2 - 62} y={y + h / 2 - 62} />
          <line stroke={STUDIO_HANDLE} strokeWidth="2" x1={x + w / 2} x2={x + w / 2} y1={y + h / 2 - 62} y2={y + h / 2 - 84} />
          <circle cx={x + w / 2} cy={y + h / 2 - 88} fill={STUDIO_PARCHMENT} r="6" stroke={STUDIO_HANDLE} strokeWidth="2" />
          {[[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]].map(([hx, hy]) => (
            <rect fill={STUDIO_PARCHMENT} height="10" key={`${hx}${hy}`} rx="1.5" stroke={STUDIO_INK} strokeWidth="1.2" width="10" x={x + w / 2 + hx * 62 - 5} y={y + h / 2 + hy * 62 - 5} />
          ))}
        </g>
        <g style={forever(still, "ohUpdTwinkle", 2600, 2400)}>
          <line stroke={STUDIO_HANDLE} strokeDasharray="6 5" strokeWidth="1.4" x1={x + w / 2} x2={x + w / 2} y1={y - 16} y2={y + h + 16} />
          <line stroke={STUDIO_HANDLE} strokeDasharray="6 5" strokeWidth="1.4" x1={x - 12} x2={x + w + 16} y1={y + h / 2} y2={y + h / 2} />
        </g>
      </g>
    </g>
  );
};

// The palette and the symbol tray beside the flag.
const Tray = ({ still }) => {
  const colours = [STUDIO_CRIMSON, STUDIO_GOLD, STUDIO_GREEN, STUDIO_NAVY, STUDIO_PARCHMENT, "#0b0c0e", "#d9632b", "#4f8fc9"];
  const charges = [
    <polygon fill={STUDIO_GOLD} key="s" points={star(0, 0, 15)} />,
    <path d="M-14 0a15 15 0 1 0 24-12 11 11 0 1 1-24 12z" fill={STUDIO_GOLD} key="c" />,
    <path d="M-4-15h8v11h11v8H4v11h-8V4h-11v-8h11z" fill={STUDIO_GOLD} key="x" />,
    <path d="M-14 10v-17l7 8 7-12 7 12 7-8v17z" fill={STUDIO_GOLD} key="k" />,
    <g key="l"><circle fill={STUDIO_GOLD} r="7" /><path d="M0-16v32M-16 0h32M-11-11l22 22M11-11l-22 22" stroke={STUDIO_GOLD} strokeWidth="3" /></g>,
    <path d="M0-15l13 7.5v15L0 15l-13-7.5v-15z" fill={STUDIO_GOLD} key="h" />,
  ];
  return (
    <g>
      <rect fill={STUDIO_TABLE} height="250" rx="8" stroke={STUDIO_RULE} width="300" x="458" y="34" />
      {colours.map((c, i) => (
        <rect fill={c} height="26" key={c} rx="4" stroke="rgba(255,255,255,0.18)" width="26" x={478 + i * 33} y="54" style={motion(still, "ohUpdRise", 500, 500 + i * 70)} />
      ))}
      <line stroke={STUDIO_RULE} x1="478" x2="738" y1="98" y2="98" />
      {charges.map((charge, i) => (
        <g key={i} transform={`translate(${518 + (i % 3) * 90} ${148 + Math.floor(i / 3) * 84})`}>
          <g style={motion(still, "ohUpdRise", 550, 900 + i * 120)}>
            <rect fill={STUDIO_SLATE} height="64" rx="8" stroke={i === 0 ? STUDIO_HANDLE : STUDIO_RULE} strokeWidth={i === 0 ? 2 : 1} width="64" x="-32" y="-32" />
            {charge}
          </g>
        </g>
      ))}
    </g>
  );
};

// The pattern book: a row of starting designs.
const Patterns = ({ still }) => {
  const designs = [
    (x) => <g key="n"><rect fill={STUDIO_NAVY} height="40" width="60" x={x} y="0" /><rect fill={STUDIO_GOLD} height="8" width="60" x={x} y="16" /><rect fill={STUDIO_GOLD} height="40" width="8" x={x + 16} y="0" /></g>,
    (x) => <g key="s"><rect fill={STUDIO_NAVY} height="40" width="60" x={x} y="0" /><path d={`M${x} 0l60 40M${x + 60} 0l-60 40`} stroke={STUDIO_PARCHMENT} strokeWidth="6" /></g>,
    (x) => <g key="c"><rect fill={STUDIO_CRIMSON} height="40" width="60" x={x} y="0" /><rect fill={STUDIO_NAVY} height="20" width="30" x={x} y="0" /><polygon fill={STUDIO_PARCHMENT} points={star(x + 15, 10, 6)} /></g>,
    (x) => <g key="v"><rect fill={STUDIO_PARCHMENT} height="20" width="60" x={x} y="0" /><rect fill={STUDIO_CRIMSON} height="20" width="60" x={x} y="20" /><polygon fill={STUDIO_NAVY} points={`${x},0 ${x + 26},20 ${x},40`} /></g>,
    (x) => <g key="q"><rect fill={STUDIO_PARCHMENT} height="40" width="60" x={x} y="0" /><rect fill={STUDIO_CRIMSON} height="20" width="30" x={x + 30} y="0" /><rect fill={STUDIO_CRIMSON} height="20" width="30" x={x} y="20" /></g>,
    (x) => <g key="t"><rect fill={STUDIO_GREEN} height="40" width="20" x={x} y="0" /><rect fill={STUDIO_PARCHMENT} height="40" width="20" x={x + 20} y="0" /><rect fill={STUDIO_CRIMSON} height="40" width="20" x={x + 40} y="0" /></g>,
  ];
  return (
    <g transform="translate(78 300)">
      {designs.map((draw, i) => (
        <g key={i} style={motion(still, "ohUpdRise", 500, 1600 + i * 90)}>
          {draw(i * 74)}
        </g>
      ))}
    </g>
  );
};

// The drawing tools (2026-12-08, scene "tools"): "make it so you can draw your own shapes and lines and
// things, and so you can freeform" (the owner). The tool bar down the side; on the flag, a rectangle
// dragged out from its corner, a pen path laid point by point with a curve's handles pulled out, a
// pencil stroke drawn free, and the points of a shape being edited.
const TOOL_GLYPHS = [
  "M-6-8l13 7-5 1.5-2.6 6.5z",
  "M-7-6h14v12h-14z",
  "M0-7c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z",
  "M-7 7L7-7",
  "M0 8l-5-6 5-9 5 9z",
  "M-7 7l1-4 9-9 3 3-9 9z",
];
const Tools = ({ still }) => {
  const x = 150;
  const y = 40;
  const w = 450;
  const h = 300;
  const draw = (length, ms, delay) => ({ strokeDasharray: length, "--oh-upd-length": length, ...motion(still, "ohUpdDraw", ms, delay, "cubic-bezier(0.45, 0, 0.2, 1)") });
  const anchors = [[x + 250, y + 70], [x + 400, y + 60], [x + 370, y + 210], [x + 265, y + 190]];
  return (
    <g>
      {/* The tool bar. */}
      <rect fill={STUDIO_TABLE} height="300" rx="6" stroke={STUDIO_RULE} width="56" x="62" y="40" />
      {TOOL_GLYPHS.map((d, i) => (
        <g key={d} transform={`translate(90 ${74 + i * 44})`}>
          <g style={motion(still, "ohUpdRise", 450, 200 + i * 90)}>
            <rect fill={i === 4 ? STUDIO_INK : "none"} height="32" rx="5" stroke={i === 4 ? STUDIO_HANDLE : "none"} width="32" x="-16" y="-16" />
            <path d={d} fill="none" stroke={i === 4 ? STUDIO_HANDLE : STUDIO_PARCHMENT} strokeLinejoin="round" strokeWidth="1.6" />
          </g>
        </g>
      ))}
      {/* The flag being drawn on. */}
      <rect fill={STUDIO_NAVY} height={h} width={w} x={x} y={y} style={motion(still, "ohUpdFade", 500, 150)} />
      {/* A rectangle dragged out from its corner: its box grows, then it is filled. */}
      <g style={{ transformOrigin: `${x + 40}px ${y + 40}px`, transformBox: "view-box", ...motion(still, "ohUpdGrow", 900, 700) }}>
        <rect fill={STUDIO_CRIMSON} height="110" width="150" x={x + 40} y={y + 40} />
      </g>
      {/* A pen path, point by point, closed on its first point. */}
      <path d={`M${anchors[0]}L${anchors[1]}C${x + 440} ${y + 120} ${x + 420} ${y + 200} ${anchors[2]}L${anchors[3]}Z`} fill={STUDIO_GOLD} style={motion(still, "ohUpdFade", 500, 2900)} />
      <path d={`M${anchors[0]}L${anchors[1]}C${x + 440} ${y + 120} ${x + 420} ${y + 200} ${anchors[2]}L${anchors[3]}Z`} fill="none" stroke={STUDIO_HANDLE} strokeWidth="2" style={draw(640, 1500, 1400)} />
      <g style={motion(still, "ohUpdFade", 400, 2000)}>
        <line stroke={STUDIO_HANDLE} strokeWidth="1.4" x1={x + 420} x2={x + 320} y1={y + 200} y2={y + 220} />
        <circle cx={x + 420} cy={y + 200} fill={STUDIO_HANDLE} r="4" />
        <circle cx={x + 320} cy={y + 220} fill={STUDIO_HANDLE} r="4" />
      </g>
      {anchors.map(([ax, ay], i) => (
        <g key={`${ax}-${ay}`} style={motion(still, "ohUpdFade", 300, 1400 + i * 380)}>
          <rect fill={i === 0 ? STUDIO_PARCHMENT : STUDIO_HANDLE} height="10" stroke={STUDIO_HANDLE} strokeWidth="1.4" width="10" x={ax - 5} y={ay - 5} />
        </g>
      ))}
      {/* A pencil stroke, drawn free and smoothed. */}
      <path d={`M${x + 40} ${y + 240}C${x + 90} ${y + 180} ${x + 130} ${y + 300} ${x + 180} ${y + 240}S${x + 260} ${y + 200} ${x + 300} ${y + 260}`} fill="none" stroke={STUDIO_PARCHMENT} strokeLinecap="round" strokeWidth="9" style={draw(420, 1600, 3300)} />
      {/* Snap guides catching the stroke's end. */}
      <g style={forever(still, "ohUpdTwinkle", 2600, 4600)}>
        <line stroke={STUDIO_HANDLE} strokeDasharray="6 5" strokeWidth="1.2" x1={x + 300} x2={x + 300} y1={y - 14} y2={y + h + 14} />
        <line stroke={STUDIO_HANDLE} strokeDasharray="6 5" strokeWidth="1.2" x1={x - 14} x2={x + w + 14} y1={y + 260} y2={y + 260} />
      </g>
      {/* Beside it, the path operations: two shapes become one. */}
      <g transform="translate(660 120)">
        <rect fill={STUDIO_TABLE} height="190" rx="8" stroke={STUDIO_RULE} width="110" x="-10" y="-40" />
        <g style={motion(still, "ohUpdRise", 500, 3900)}>
          <rect fill={STUDIO_GOLD} height="44" width="44" x="6" y="-24" />
          <circle cx="62" cy="10" fill={STUDIO_GREEN} r="24" />
        </g>
        <path d="M45 46v18" stroke={STUDIO_PARCHMENT_SOFT} strokeWidth="2" style={motion(still, "ohUpdFade", 300, 4300)} />
        <path d="M40 58l5 6 5-6" fill="none" stroke={STUDIO_PARCHMENT_SOFT} strokeWidth="2" style={motion(still, "ohUpdFade", 300, 4300)} />
        <g style={motion(still, "ohUpdFade", 500, 4500)}>
          <rect fill={STUDIO_GOLD} height="44" width="44" x="6" y="76" />
          <circle cx="62" cy="110" fill={STUDIO_GOLD} r="24" />
        </g>
      </g>
    </g>
  );
};

const FlagCreatorBanner = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  return (
    <Plate surface={{ background: STUDIO_SLATE, border: `1px solid ${STUDIO_RULE}` }}>
      <Brackets colour={STUDIO_GOLD} />
      <div style={{ padding: narrow ? "1.4rem 1.1rem" : "2rem 2.2rem" }}>
        <Reveal delay={120}>
          <div style={{ color: STUDIO_GOLD, fontFamily: STUDIO_FACE, fontSize: "0.78rem", letterSpacing: "0.24em", textTransform: "uppercase" }}>{noticeDate(update.date)}</div>
          <div style={{ color: STUDIO_PARCHMENT, fontFamily: STUDIO_FACE, fontSize: narrow ? "1.75rem" : "2.5rem", fontWeight: 700, letterSpacing: "0.04em", lineHeight: 1.15, marginTop: "0.3rem" }}>{banner.title}</div>
          {banner.subtitle && <div style={{ color: STUDIO_PARCHMENT_SOFT, fontFamily: "\"EB Garamond\", Georgia, serif", fontSize: narrow ? "1rem" : "1.18rem", fontStyle: "italic", marginTop: "0.25rem" }}>{banner.subtitle}</div>}
        </Reveal>
        <div className="oh-upd-anim" style={{ margin: "1.1rem 0 0.4rem" }}>
          <svg aria-hidden="true" viewBox="0 0 800 350" style={{ display: "block", width: "100%", height: "auto" }}>
            {Array.from({ length: 21 }, (_, i) => <line key={`v${i}`} stroke={STUDIO_RULE} strokeWidth="0.6" x1={i * 40} x2={i * 40} y1="0" y2="350" />)}
            {Array.from({ length: 9 }, (_, i) => <line key={`h${i}`} stroke={STUDIO_RULE} strokeWidth="0.6" x1="0" x2="800" y1={i * 40 + 10} y2={i * 40 + 10} />)}
            {banner.scene === "tools" ? <Tools still={still} /> : (
              <>
                <Flag still={still} />
                <Tray still={still} />
                <Patterns still={still} />
              </>
            )}
          </svg>
        </div>
        {banner.lead && (
          <Reveal delay={300}>
            <p style={{ color: STUDIO_PARCHMENT_SOFT, fontSize: "0.95rem", lineHeight: 1.55, margin: "0.4rem 0 0" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={STUDIO_GOLD} />
        <FeatureCards accent={STUDIO_GOLD} card={{ background: "rgba(239,230,209,0.04)", border: `1px solid ${STUDIO_RULE}` }} delay={500} font={STUDIO_FACE} sections={banner.sections ?? []} soft={STUDIO_PARCHMENT_SOFT} />
        {banner.note && (
          <Reveal delay={900}>
            <p style={{ color: "rgba(239,230,209,0.5)", fontSize: "0.72rem", margin: "1rem 0 0" }}>{banner.note}</p>
          </Reveal>
        )}
      </div>
    </Plate>
  );
};

export default FlagCreatorBanner;
