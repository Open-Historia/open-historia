/*! Open Historia — Achievements: its banners behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Two pages (notes.js "2026-12-achievements"), told apart by the banner's `scene`:
//   cabinet  a trophy room: a wall of medals that light up one after another,
//            the unlock card dropping in as each does, and the count of the
//            whole filling below.
//   blocks   a scenario author's achievement being built: blocks slide in and
//            snap together (when a war ends, wait for a treaty within 30 days,
//            hold the regions for a year, unlock), then the medal they make
//            lights up.
// Flat shapes only (noGradients.test.js), nothing purple, every motion through
// the kit (motion / forever), still when the player asks for still.

import React, { useEffect, useState } from "react";

import { Brackets, FeatureCards, ICONS, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import {
  BLOCK_ACTION,
  BLOCK_CONTROL,
  BLOCK_EVENT,
  BLOCK_WORLD,
  TROPHY_CREAM,
  TROPHY_FACE,
  TROPHY_GOLD,
  TROPHY_GOLD_SOFT,
  TROPHY_GROUND,
  TROPHY_INK,
  TROPHY_LINE,
  TROPHY_LIT,
  TROPHY_SHELF,
  TROPHY_SOFT,
} from "./achievementsChrome.js";

// The medals' faces: simple marks, drawn in a 24-unit square.
const FACES = [
  "M12 4l2.4 5 5.6.6-4.2 3.8 1.2 5.6L12 16.2 7 19l1.2-5.6L4 9.6 9.6 9z",
  "M5 19L19 5M15 5h4v4M5 15v4h4",
  "M4 9l8-5 8 5M6 9v8M10 9v8M14 9v8M18 9v8M4 19h16",
  "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c2.5 2.4 3.5 5 3.5 8s-1 5.6-3.5 8c-2.5-2.4-3.5-5-3.5-8s1-5.6 3.5-8z",
  "M6 18V6M6 6h10l-2 3.5L16 13H6",
  "M12 5v14M7 9l5-4 5 4M7 15l5 4 5-4",
  "M4 14c3-1 5-5 8-9 3 4 5 8 8 9-3 2-5 4-8 6-3-2-5-4-8-6z",
  "M7 4h10v5a5 5 0 0 1-10 0zM12 14v3M8 20h8",
  "M5 12a7 7 0 1 0 14 0 7 7 0 0 0-14 0zM12 8v4l3 2",
  "M4 18l5-6 4 3 7-9",
  "M12 4l7 4v5c0 4-3 6-7 7-4-1-7-3-7-7V8z",
  "M5 8h14v11H5zM9 8V5h6v3M5 12h14",
];
// Five medals a shelf on a wide page, the right of the picture left to the
// card that drops in as one is lit; a phone shows the medals alone.
const COLUMNS = 5;
const WALL_WIDE = 600;
const LIGHT_EVERY_MS = 1400;

// The medal wall, lighting one more medal every so often until all are lit, then again.
const useLit = (still, total) => {
  const [lit, setLit] = useState(still ? total : 1);
  useEffect(() => {
    if (still) return undefined;
    const timer = setTimeout(() => setLit((count) => (count >= total ? 1 : count + 1)), lit >= total ? LIGHT_EVERY_MS * 3 : LIGHT_EVERY_MS);
    return () => clearTimeout(timer);
  }, [still, lit, total]);
  return lit;
};

const Medal = ({ x, y, face, on, fresh, still }) => (
  <g style={{ transform: `translate(${x}px, ${y}px)` }}>
    {fresh && !still && <circle fill="none" r="30" stroke={TROPHY_LIT} strokeWidth="2" style={motion(still, "ohUpdRing", 1100)} />}
    <circle fill={on ? TROPHY_GOLD_SOFT : TROPHY_SHELF} r="24" stroke={on ? TROPHY_GOLD : TROPHY_LINE} strokeWidth="2.2" />
    <circle fill="none" r="19" stroke={on ? TROPHY_LIT : TROPHY_LINE} strokeDasharray="2 3" strokeWidth="1.2" />
    <g style={{ transform: "translate(-12px, -12px)" }}>
      <path d={face} fill="none" stroke={on ? TROPHY_CREAM : TROPHY_LINE} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" />
    </g>
    {/* The medal's ribbon. */}
    <path d="M-9 22 L-13 36 L-6 32 L0 38 L6 32 L13 36 L9 22" fill={on ? TROPHY_LIT : TROPHY_LINE} opacity={on ? 0.9 : 0.5} />
  </g>
);

const Cabinet = ({ still, narrow }) => {
  const shown = narrow ? FACES.slice(0, 8) : FACES.slice(0, COLUMNS * 2);
  const lit = useLit(still, shown.length);
  const columns = narrow ? 4 : COLUMNS;
  const width = narrow ? 420 : 800;
  const wall = narrow ? width : WALL_WIDE;
  const step = wall / (columns + 0.5);
  const share = Math.min(lit, shown.length) / shown.length;
  return (
    <svg aria-label="A wall of medals lighting up one by one" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" role="img" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} 240`}>
      <rect fill={TROPHY_GROUND} height="240" width={width} />
      {/* The shelves. */}
      {[96, 196].map((y) => <rect fill={TROPHY_SHELF} height="6" key={y} width={wall - 40} x="20" y={y} />)}
      {shown.map((face, index) => {
        const row = Math.floor(index / columns);
        const column = index % columns;
        const x = step * 0.75 + column * step;
        const y = 52 + row * 100;
        return (
          <Medal
            face={face}
            fresh={index === lit - 1}
            key={face}
            on={index < lit}
            still={still}
            x={x}
            y={y}
          />
        );
      })}
      {/* The count of the whole, filling. */}
      <g style={{ transform: `translate(20px, 222px)` }}>
        <rect fill={TROPHY_SHELF} height="8" rx="4" width={wall - 40} />
        <rect fill={TROPHY_LIT} height="8" rx="4" style={{ transition: still ? "none" : "width 600ms cubic-bezier(0.2, 0.7, 0.2, 1)" }} width={(wall - 40) * share} />
      </g>
    </svg>
  );
};

// The card that drops in as a medal is lit.
const UnlockCard = ({ still, narrow }) => (
  <div aria-hidden="true" style={{ alignItems: "center", background: TROPHY_INK, border: `1px solid ${TROPHY_LIT}`, borderRadius: "12px", boxShadow: "0 10px 26px rgba(0,0,0,0.5)", display: "flex", gap: "0.6rem", padding: "0.55rem 0.8rem", position: "absolute", right: "4%", top: "38%", ...forever(still, "ohUpdBob", 5200, 1200, "cubic-bezier(0.45, 0, 0.55, 1)"), "--oh-upd-tilt": "0deg" }}>
    <span style={{ alignItems: "center", border: `1px solid ${TROPHY_LIT}`, borderRadius: "9px", color: TROPHY_LIT, display: "flex", height: "2rem", justifyContent: "center", width: "2rem" }}>{ICONS.star(18)}</span>
    <span style={{ color: TROPHY_LIT, fontFamily: TROPHY_FACE, fontSize: narrow ? "0.62rem" : "0.7rem", fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase" }}>Achievement unlocked</span>
  </div>
);

// --- The blocks page ---------------------------------------------------------------

// A block of the editor's kind: a coloured slab with a notch, its words, sliding in from the left.
const Block = ({ x, y, width, colour, label, hat = false, delay, still, narrow }) => (
  <g style={{ transform: `translate(${x}px, ${y}px)` }}>
    <g style={motion(still, "ohUpdRise", 520, delay)}>
      {hat
        ? <path d={`M0 18 Q ${width * 0.18} -6 ${width * 0.36} 18 L ${width} 18 L ${width} 50 L 34 50 L 28 56 L 16 56 L 10 50 L 0 50 Z`} fill={colour} />
        : <path d={`M0 0 L 10 0 L 16 6 L 28 6 L 34 0 L ${width} 0 L ${width} 34 L 34 34 L 28 40 L 16 40 L 10 34 L 0 34 Z`} fill={colour} />}
      <text fill={TROPHY_INK} fontFamily={TROPHY_FACE} fontSize={narrow ? 13 : 15} fontWeight="700" x="14" y={hat ? 40 : 23}>{label}</text>
    </g>
  </g>
);

const Blocks = ({ still, narrow }) => {
  const width = narrow ? 420 : 800;
  const left = narrow ? 18 : 60;
  const blockWidth = narrow ? 300 : 380;
  const rows = [
    { colour: BLOCK_EVENT, label: "when a war ends · we won", hat: true, y: 14 },
    { colour: BLOCK_CONTROL, label: "wait for a peace treaty · within 30 days", y: 70 },
    { colour: BLOCK_WORLD, label: "hold 5 regions · for 365 days", y: 110 },
    { colour: BLOCK_ACTION, label: "unlock this achievement", y: 150 },
  ];
  return (
    <svg aria-label="Blocks snapping together into an achievement" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" role="img" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} 240`}>
      <rect fill={TROPHY_GROUND} height="240" width={width} />
      {/* The workspace's dots. */}
      {Array.from({ length: Math.ceil(width / 24) }, (_, column) => Array.from({ length: 10 }, (_, row) => (
        <circle cx={12 + column * 24} cy={12 + row * 24} fill={TROPHY_LINE} key={`${column}-${row}`} opacity="0.5" r="1.1" />
      )))}
      {rows.map((row, index) => (
        <Block
          colour={row.colour}
          delay={300 + index * 650}
          hat={row.hat}
          key={row.label}
          narrow={narrow}
          still={still}
          width={blockWidth}
          label={row.label}
          x={left}
          y={row.y}
        />
      ))}
      {/* The medal the blocks make, lit once they have snapped together. */}
      {!narrow && (
        <g style={{ transform: "translate(640px, 118px)" }}>
          <g style={motion(still, "ohUpdStamp", 620, 3200)}>
            <circle fill="none" r="44" stroke={TROPHY_LIT} strokeWidth="2" style={forever(still, "ohUpdRing", 2600, 3600)} />
            <circle fill={TROPHY_GOLD_SOFT} r="38" stroke={TROPHY_GOLD} strokeWidth="2.6" />
            <g style={{ transform: "translate(-16px, -16px) scale(1.33)" }}>
              <path d={FACES[0]} fill="none" stroke={TROPHY_CREAM} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
            </g>
            <path d="M-14 36 L-20 58 L-9 52 L0 60 L9 52 L20 58 L14 36" fill={TROPHY_LIT} />
          </g>
        </g>
      )}
    </svg>
  );
};

const Achievements = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  const blocks = banner.scene === "blocks";
  return (
    <Plate surface={{ background: TROPHY_GROUND, border: `1px solid ${TROPHY_LINE}`, borderRadius: "12px" }}>
      <Brackets colour={TROPHY_GOLD} inset="0.7rem" length="1.6rem" thickness={1.5} />
      <Reveal delay={150} style={{ borderBottom: `3px solid ${TROPHY_GOLD}`, height: narrow ? "12.5rem" : "clamp(13rem, 27vw, 17rem)", overflow: "hidden", position: "relative" }}>
        {blocks ? <Blocks narrow={narrow} still={still} /> : <Cabinet narrow={narrow} still={still} />}
        {!blocks && !narrow && <UnlockCard narrow={narrow} still={still} />}
      </Reveal>
      <div style={{ padding: narrow ? "1.2rem 1.1rem 1.3rem" : "1.5rem 2rem 1.7rem" }}>
        <Reveal delay={300}>
          <div style={{ color: TROPHY_GOLD, fontFamily: TROPHY_FACE, fontSize: "0.76rem", fontWeight: 800, letterSpacing: "0.22em", textTransform: "uppercase" }}>
            Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
          </div>
          <div style={{ color: TROPHY_CREAM, fontFamily: TROPHY_FACE, fontSize: narrow ? "1.9rem" : "clamp(2.1rem, 5.5vw, 3rem)", fontWeight: 800, letterSpacing: "0.01em", lineHeight: 1.05, marginTop: "0.25rem" }}>{banner.title}</div>
          {banner.subtitle && <div style={{ color: TROPHY_LIT, fontFamily: TROPHY_FACE, fontSize: "0.98rem", marginTop: "0.3rem" }}>{banner.subtitle}</div>}
        </Reveal>
        {banner.lead && (
          <Reveal delay={420}>
            <p style={{ color: TROPHY_SOFT, fontSize: "1rem", lineHeight: 1.6, margin: "0.9rem 0 0" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={TROPHY_GOLD}>
          <span style={{ color: TROPHY_LIT, display: "inline-flex" }}>{ICONS.star(18)}</span>
        </Rule>
        <FeatureCards
          accent={TROPHY_GOLD}
          card={{ background: "rgba(241,236,224,0.035)", border: `1px solid ${TROPHY_LINE}`, borderRadius: "10px" }}
          delay={520}
          font={TROPHY_FACE}
          sections={banner.sections ?? []}
          soft={TROPHY_SOFT}
        />
      </div>
    </Plate>
  );
};

export default Achievements;
