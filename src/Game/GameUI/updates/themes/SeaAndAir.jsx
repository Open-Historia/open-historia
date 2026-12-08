/*! Open Historia — sea and air: its banner behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets do [the navy redesign] and lets also do an airforce full redesign so all three work in conjunction with them to
// attack each other (ships attacking land should show visual paths)" (the owner, 2026-12-07).
//
// A coast seen from the sea: a line of warships on a grey swell, their shells drawn as lines arcing onto the shore, a
// harbour's square mark on the quay, and aircraft crossing from a carrier to the land, each with its path drawn behind
// it. The paths draw themselves in turn, as the map plays a day's fire. With Reduce motion everything stands drawn.
//
// Flat shapes only: nothing is a gradient, nothing purple, and no circle of a range anywhere.

import React from "react";

import { Brackets, FeatureCards, ICONS, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { SEA_AIR_DEEP, SEA_AIR_FACE, SEA_AIR_SEA, SEA_AIR_SHOT, SEA_AIR_SKY, SEA_AIR_SKY_SOFT } from "./seaAndAirChrome.js";

const LAND = "#3a4238";
const HULL = "#4c5864";
const DECK = "#6b7884";
const PLANE = "#2a3540";
// How long a path takes to draw, and the wait between them.
const DRAW_MS = 1400;
const CYCLE_MS = 5600;

// A warship side on, its bow to the right; a carrier, flat-decked; an aircraft from above, nose to the right.
const Warship = () => <path d="M0 0 L60 0 L54 8 L4 8 Z M16 0 L16 -7 L28 -7 L28 0 M30 -4 L42 -4 L42 0 M20 -7 L20 -13" fill={HULL} stroke={DECK} strokeWidth="1" />;
const Carrier = () => <path d="M0 0 L84 0 L78 9 L6 9 Z M0 0 L88 -3 L88 0 Z M58 -3 L58 -12 L66 -12 L66 -3" fill={HULL} stroke={DECK} strokeWidth="1" />;
const Aircraft = () => <path d="M0 -1.4 L11 -1.4 L13 0 L11 1.4 L0 1.4 Z M4 -7 L6.5 -7 L8 -1.4 L5 -1.4 Z M4 7 L6.5 7 L8 1.4 L5 1.4 Z" fill={PLANE} stroke={SEA_AIR_SKY} strokeOpacity="0.7" strokeWidth="0.5" />;

// The paths of a day's fire: from a ship or a deck to a place ashore, each with its arrowhead.
const PATHS = [
  { d: "M150 150 Q300 60 560 118", head: [560, 118, -14], delay: 0 },
  { d: "M250 156 Q400 76 600 132", head: [600, 132, -10], delay: 900 },
  { d: "M360 146 Q470 40 640 104", head: [640, 104, -18], delay: 1800 },
];

const Coast = ({ still }) => (
  <svg aria-hidden="true" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 220">
    <rect fill={SEA_AIR_SKY} height="220" width="800" />
    {/* The shore to the right, with a harbour's square mark on the quay. */}
    <path d="M520 220 L540 130 L600 112 L700 96 L800 90 L800 220 Z" fill={LAND} />
    <rect fill={SEA_AIR_SHOT} height="10" width="10" x="548" y="128" />
    {/* The sea. */}
    <rect fill={SEA_AIR_SEA} height="70" width="560" y="150" />
    {Array.from({ length: 9 }, (_, at) => (
      <path d={`M${at * 64} ${172 + (at % 3) * 12} q16 -5 32 0 t32 0`} fill="none" key={`w${at}`} stroke={SEA_AIR_SKY} strokeOpacity="0.25" strokeWidth="1.2" style={forever(still, "ohUpdBob", 3800 + (at % 4) * 400, at * 260, "cubic-bezier(0.45, 0, 0.55, 1)")} />
    ))}
    {/* The line of ships, and the carrier behind them. */}
    {[[110, 150], [210, 156], [320, 146]].map(([x, y], at) => (
      <g key={`s${x}`} style={{ transform: `translate(${x}px, ${y}px)` }}>
        <g style={forever(still, "ohUpdBob", 4200, at * 500, "cubic-bezier(0.45, 0, 0.55, 1)")}><Warship /></g>
      </g>
    ))}
    <g style={{ transform: "translate(24px, 182px)" }}><Carrier /></g>
    {/* The paths of the day's fire, drawn in turn, with what they came to. */}
    {PATHS.map((path) => (
      <g key={path.d}>
        <path d={path.d} fill="none" stroke={SEA_AIR_DEEP} strokeLinecap="round" strokeOpacity="0.55" strokeWidth="4" />
        <path d={path.d} fill="none" pathLength="1000" stroke={SEA_AIR_SHOT} strokeDasharray="1000" strokeLinecap="round" strokeWidth="2" style={{ "--oh-upd-length": "1000", ...(still ? {} : forever(still, "ohUpdDraw", CYCLE_MS, path.delay, "cubic-bezier(0.3, 0, 0.4, 1)")) }} />
        <g style={{ transform: `translate(${path.head[0]}px, ${path.head[1]}px) rotate(${path.head[2]}deg)` }}>
          <path d="M0 0 L-10 -5 L-10 5 Z" fill={SEA_AIR_SHOT} />
        </g>
        <rect fill={SEA_AIR_DEEP} height="6" style={forever(still, "ohUpdPulse", CYCLE_MS, path.delay + DRAW_MS, "cubic-bezier(0.4, 0, 0.6, 1)")} width="6" x={path.head[0] - 3} y={path.head[1] - 3} />
      </g>
    ))}
    {/* Aircraft from the carrier to the land, each with its path behind it. */}
    <path d="M90 176 Q300 30 690 70" fill="none" stroke={PLANE} strokeDasharray="5 5" strokeOpacity="0.6" strokeWidth="1.4" />
    {[0, 1].map((at) => (
      <g key={`a${at}`} style={{ "--oh-upd-from": "100px", "--oh-upd-to": "700px", ...(still ? { transform: `translate(${380 + at * 70}px, ${52 + at * 8}px)` } : forever(still, "ohUpdDrift", 7000, at * 900, "linear")) }}>
        <g style={{ transform: `translateY(${52 + at * 8}px)` }}><Aircraft /></g>
      </g>
    ))}
  </svg>
);

const SeaAndAir = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  return (
    <Plate surface={{ background: SEA_AIR_DEEP, border: "1px solid rgba(217,221,224,0.22)", borderRadius: "4px" }}>
      <Brackets colour={SEA_AIR_SHOT} inset="0.7rem" length="1.6rem" thickness={1.5} />
      <Reveal delay={150} style={{ borderBottom: `3px solid ${SEA_AIR_SHOT}`, height: narrow ? "11rem" : "clamp(12rem, 25vw, 16rem)", overflow: "hidden", position: "relative" }}>
        <Coast still={still} />
      </Reveal>
      <div style={{ padding: narrow ? "1.2rem 1.1rem 1.3rem" : "1.5rem 2rem 1.7rem" }}>
        <Reveal delay={300}>
          <div style={{ color: SEA_AIR_SHOT, fontFamily: SEA_AIR_FACE, fontSize: "0.8rem", letterSpacing: "0.22em", textTransform: "uppercase" }}>
            Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
          </div>
          <div style={{ color: SEA_AIR_SKY, fontFamily: SEA_AIR_FACE, fontSize: narrow ? "2.1rem" : "clamp(2.3rem, 6vw, 3.3rem)", fontWeight: 700, letterSpacing: "0.02em", lineHeight: 1.02, marginTop: "0.2rem", textTransform: "uppercase", ...motion(still, "ohUpdFade", 500, 380) }}>{banner.title}</div>
          {banner.subtitle && <div style={{ color: SEA_AIR_SHOT, fontFamily: SEA_AIR_FACE, fontSize: "1.1rem", letterSpacing: "0.06em", marginTop: "0.25rem" }}>{banner.subtitle}</div>}
        </Reveal>
        {banner.lead && (
          <Reveal delay={420}>
            <p style={{ color: SEA_AIR_SKY_SOFT, fontSize: "1rem", lineHeight: 1.6, margin: "0.9rem 0 0" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={SEA_AIR_SKY}>
          <span style={{ color: SEA_AIR_SHOT, display: "inline-flex" }}>{banner.scene === "air" ? ICONS.plane(18) : ICONS.ship(18)}</span>
        </Rule>
        <FeatureCards
          accent={SEA_AIR_SHOT}
          card={{ background: "rgba(217,221,224,0.05)", border: "1px solid rgba(217,221,224,0.18)", borderRadius: "3px" }}
          delay={520}
          font={SEA_AIR_FACE}
          sections={banner.sections ?? []}
          soft={SEA_AIR_SKY_SOFT}
        />
      </div>
    </Plate>
  );
};

export default SeaAndAir;
