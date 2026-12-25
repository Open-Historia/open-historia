/*! Open Historia — The new war engine: its banners behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update's own look: a command map on the game's grey table. A survey grid,
// contour rings, one's own troops and the ground they hold in the game's accent,
// the enemy in a dull red; every shape flat (nothing is a gradient, nothing
// purple). Three scenes, one a banner (notes.js `scene`):
//
//   advance   formations cross a border, the ground they walk over painted
//             behind each of them, and two of them close a ring round the
//             enemy, which fills
//   command   the war room: an arrow dragged across the map and the formations
//             that follow it, a line formed up, a general's headquarters, a
//             fleet with its transports at sea, wings overhead, rain in a corner
//   staff     the days after: a country's staff weighing where to strike, the
//             advisor's question card with one answer chosen, and the report
//             of what was taken and lost
//
// With Reduce motion everything is drawn where it ends, and nothing moves.

import React from "react";

import { Brackets, FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { CM_FACE, CM_FAINT, CM_FOE, CM_GRID, CM_GROUND, CM_HELD, CM_INK, CM_LINE, CM_OWN, CM_SEA, CM_SOFT, CM_TABLE } from "./commandMapChrome.js";

const EASE = "cubic-bezier(0.45, 0, 0.2, 1)";
const BREATH = "cubic-bezier(0.4, 0, 0.6, 1)";

// A line drawn along itself: `length` at least as long as the line.
const drawn = (still, length, duration, delay) => (still
  ? {}
  : { strokeDasharray: length, "--oh-upd-length": length, ...motion(still, "ohUpdDraw", duration, delay, EASE) });
// Something carried across from `from` to `to` (in px), once or for ever. Still, it stands where it ends.
const carried = (still, from, to, duration, delay, again = false) => (still
  ? (again ? {} : { transform: `translateX(${to}px)` })
  : { "--oh-upd-from": `${from}px`, "--oh-upd-to": `${to}px`, ...(again ? forever(still, "ohUpdDrift", duration, delay) : motion(still, "ohUpdDrift", duration, delay, EASE)) });

// The table every scene is laid on: the survey grid and a few contour rings.
const Table = ({ rings = [] }) => (
  <>
    <rect fill={CM_TABLE} height="180" width="800" />
    {Array.from({ length: 21 }, (_, at) => <line key={`v${at}`} stroke={CM_GRID} x1={at * 40} x2={at * 40} y1="0" y2="180" />)}
    {Array.from({ length: 5 }, (_, at) => <line key={`h${at}`} stroke={CM_GRID} x1="0" x2="800" y1={at * 40} y2={at * 40} />)}
    {rings.map(([cx, cy, rx, ry]) => (
      <g key={`${cx}-${cy}`}>
        <ellipse cx={cx} cy={cy} fill="none" rx={rx} ry={ry} stroke={CM_FAINT} strokeWidth="0.8" />
        <ellipse cx={cx} cy={cy} fill="none" rx={rx * 0.62} ry={ry * 0.62} stroke={CM_FAINT} strokeWidth="0.8" />
        <ellipse cx={cx} cy={cy} fill="none" rx={rx * 0.28} ry={ry * 0.28} stroke={CM_FAINT} strokeWidth="0.8" />
      </g>
    ))}
  </>
);

// A formation's counter: a box with the cross of infantry, or the oval of armour.
const Counter = ({ x, y, colour, armour = false, style = null }) => (
  <g style={style}>
    <rect fill={CM_GROUND} height="15" stroke={colour} strokeWidth="1.6" width="24" x={x} y={y} />
    {armour
      ? <ellipse cx={x + 12} cy={y + 7.5} fill="none" rx="7" ry="3.6" stroke={colour} strokeWidth="1.3" />
      : <path d={`M${x} ${y} L${x + 24} ${y + 15} M${x + 24} ${y} L${x} ${y + 15}`} stroke={colour} strokeWidth="1.1" />}
  </g>
);

// The ways four formations go across the border, each its own: the ground each walks over is painted along its way.
const WAYS = [
  { y: 30, d: "M150 37 C230 30 300 44 388 36", armour: false },
  { y: 66, d: "M150 73 C240 80 320 62 420 70", armour: true },
  { y: 102, d: "M150 109 C230 100 330 118 412 106", armour: false },
  { y: 138, d: "M150 145 C250 150 310 134 380 142", armour: false },
];

const Advance = ({ still }) => (
  <svg className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 180">
    <Table rings={[[90, 60, 70, 34], [690, 120, 80, 36]]} />
    {/* The border as the records have it. */}
    <path d="M250 0 C238 40 262 70 248 104 S236 150 252 180" fill="none" stroke={CM_INK} strokeDasharray="7 6" strokeWidth="1.4" opacity="0.5" />
    {/* The ground taken: a band along each formation's own way, laid as it goes. */}
    {WAYS.map((way, at) => (
      <path d={way.d} fill="none" key={`band${at}`} stroke={CM_HELD} strokeLinecap="round" strokeWidth="30" style={drawn(still, 300, 2600, 500 + at * 140)} />
    ))}
    {WAYS.map((way, at) => (
      <path d={way.d} fill="none" key={`way${at}`} stroke={CM_OWN} strokeDasharray={still ? "3 6" : undefined} strokeWidth="1.2" opacity="0.7" style={drawn(still, 300, 2600, 500 + at * 140)} />
    ))}
    {WAYS.map((way, at) => (
      <Counter armour={way.armour} colour={CM_OWN} key={`own${at}`} style={carried(still, 0, 240 + (at % 2) * 26 - (at === 3 ? 18 : 0), 2600, 500 + at * 140)} x={150} y={way.y} />
    ))}
    {/* The enemy's line, which gives way; and the body that is gone round. */}
    {[[470, 24], [500, 148]].map(([x, y], at) => <Counter colour={CM_FOE} key={`foe${at}`} x={x} y={y} />)}
    <Counter colour={CM_FOE} x={588} y={82} />
    <Counter armour colour={CM_FOE} x={618} y={98} />
    {/* The ring: two arms round him, meeting behind, and what is inside falling. */}
    <path d="M440 66 C500 20 640 26 690 78" fill="none" stroke={CM_OWN} strokeLinecap="round" strokeWidth="3.5" style={drawn(still, 320, 1300, 3000)} />
    <path d="M440 112 C500 160 640 158 690 104" fill="none" stroke={CM_OWN} strokeLinecap="round" strokeWidth="3.5" style={drawn(still, 320, 1300, 3000)} />
    <path d="M440 66 C500 20 640 26 690 78 L690 104 C640 158 500 160 440 112 Z" fill={CM_HELD} style={motion(still, "ohUpdFade", 900, 4300)} />
    <path d="M682 66 L700 91 L682 116" fill="none" stroke={CM_OWN} strokeLinecap="round" strokeLinejoin="round" strokeWidth="3.5" style={motion(still, "ohUpdFade", 300, 4200)} />
    <circle cx="612" cy="92" fill="none" r="40" stroke={CM_FOE} strokeWidth="1.2" style={forever(still, "ohUpdRing", 2600, 4600, BREATH)} />
  </svg>
);

// A ship seen from the side, and an aircraft from above (nose to the right).
const Ship = ({ x, y, small = false }) => (
  <path d={small ? `M${x} ${y} h26 l-4 6 h-18 z M${x + 10} ${y} v-7 h6 v7` : `M${x} ${y} h44 l-7 8 h-30 z M${x + 14} ${y} v-9 h14 v9 M${x + 20} ${y - 9} v-7`} fill={CM_INK} opacity="0.8" />
);
const Wing = ({ y, style = null }) => (
  <g style={style}>
    <path d={`M0 ${y} l14 -2 6 -9 h3 l-3 9 10 -1.5 3 -3 h2.5 l-1.5 5 1.5 5 h-2.5 l-3 -3 -10 -1.5 3 9 h-3 l-6 -9 z`} fill={CM_INK} opacity="0.85" style={{ transform: "scaleX(-1)" }} />
  </g>
);

const Command = ({ still }) => (
  <svg className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 180">
    <Table rings={[[300, 50, 90, 34]]} />
    {/* The sea, and its shore. */}
    <path d="M0 132 C110 120 210 140 330 130 S590 118 800 134 V180 H0 Z" fill={CM_SEA} />
    <path d="M0 132 C110 120 210 140 330 130 S590 118 800 134" fill="none" stroke={CM_FAINT} strokeWidth="1.2" />
    {/* Rain in a corner. */}
    {Array.from({ length: 14 }, (_, at) => (
      <line key={`rain${at}`} stroke={CM_INK} strokeLinecap="round" strokeWidth="1" opacity="0.4" x1={640 + ((at * 29) % 150)} x2={636 + ((at * 29) % 150)} y1={4 + ((at * 13) % 30)} y2={14 + ((at * 13) % 30)} style={still ? {} : { "--oh-upd-fall": "70px", ...forever(still, "ohUpdFall", 1300 + (at % 4) * 180, at * 140) }} />
    ))}
    {/* The headquarters, and the general in it. */}
    <rect fill={CM_GROUND} height="26" stroke={CM_OWN} strokeWidth="1.6" width="34" x="58" y="50" />
    <path d="M75 55 L78 61 L85 62 L80 66.5 L81.5 73 L75 69.5 L68.5 73 L70 66.5 L65 62 L72 61 Z" fill={CM_OWN} />
    <line stroke={CM_OWN} strokeWidth="1.6" x1="58" x2="58" y1="76" y2="96" />
    <circle cx="75" cy="63" fill="none" r="30" stroke={CM_LINE} strokeWidth="1.2" style={forever(still, "ohUpdPulse", 1800, 0, BREATH)} />
    {/* A line formed up, each formation at its own place on it. */}
    <path d="M196 22 C208 50 200 84 214 112" fill="none" stroke={CM_OWN} strokeDasharray="2 5" strokeWidth="1.4" opacity="0.8" />
    {[[188, 18], [194, 46], [192, 74], [202, 100]].map(([x, y], at) => <Counter colour={CM_OWN} key={`line${at}`} style={motion(still, "ohUpdFade", 400, 300 + at * 160)} x={x} y={y} />)}
    {/* The arrow dragged, and the formations picked out going along it, each along its own. */}
    <path d="M250 64 C340 60 420 44 520 50" fill="none" stroke={CM_OWN} strokeLinecap="round" strokeWidth="6" style={drawn(still, 290, 1200, 1100)} />
    <path d="M518 36 L548 50 L518 66 Z" fill={CM_OWN} style={motion(still, "ohUpdFade", 300, 2200)} />
    {[[250, 30], [262, 84]].map(([x, y], at) => (
      <g key={`pick${at}`}>
        <path d={`M${x + 24} ${y + 7} h210`} fill="none" stroke={CM_OWN} strokeDasharray="3 6" strokeWidth="1.1" opacity="0.6" style={motion(still, "ohUpdFade", 500, 2300)} />
        <Counter armour={at === 1} colour={CM_OWN} style={carried(still, 0, 210, 2600, 2400 + at * 160)} x={x} y={y} />
      </g>
    ))}
    {[[590, 28], [606, 74]].map(([x, y], at) => <Counter colour={CM_FOE} key={`foe${at}`} x={x} y={y} />)}
    {/* Wings overhead, and the fleet with its transports at sea. */}
    {[0, 3400].map((delay, at) => <Wing key={delay} style={carried(still, -60, 860, 9500, delay, true)} y={14 + at * 10} />)}
    <g style={carried(still, 0, 150, 7000, 600)}>
      <Ship x={60} y={152} />
      <Ship small x={116} y={160} />
      <Ship small x={30} y={164} />
    </g>
    <path d="M250 158 C340 150 440 156 520 146" fill="none" stroke={CM_INK} strokeDasharray="2 7" strokeWidth="1.2" opacity="0.45" style={motion(still, "ohUpdFade", 600, 1400)} />
    <path d="M514 140 L530 145 L516 154" fill="none" stroke={CM_INK} strokeWidth="1.2" opacity="0.6" style={motion(still, "ohUpdFade", 600, 1400)} />
  </svg>
);

// Where a staff might strike: the ways it weighs, faint, and the one it takes.
const WEIGHED = [[250, 28], [270, 150], [226, 96], [286, 60]];

const Staff = ({ still }) => (
  <svg className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 180">
    <Table rings={[[150, 96, 80, 40]]} />
    {/* A staff nobody plays, reading its war. */}
    <rect fill={CM_GROUND} height="24" stroke={CM_FOE} strokeWidth="1.6" width="32" x="52" y="80" />
    <path d="M60 98 L68 86 L76 98 Z" fill={CM_FOE} />
    <circle cx="68" cy="92" fill="none" r="28" stroke={CM_FOE} strokeWidth="1" opacity="0.5" style={forever(still, "ohUpdPulse", 1700, 0, BREATH)} />
    {WEIGHED.map(([x, y], at) => (
      <path d={`M86 92 Q${(86 + x) / 2} ${y < 92 ? y - 12 : y + 12} ${x} ${y}`} fill="none" key={`weighed${at}`} stroke={CM_INK} strokeDasharray={still ? "4 5" : undefined} strokeWidth="1.2" opacity="0.3" style={drawn(still, 260, 650, 300 + at * 240)} />
    ))}
    <path d="M86 92 C140 70 200 118 262 112" fill="none" stroke={CM_FOE} strokeLinecap="round" strokeWidth="4.5" style={drawn(still, 200, 900, 1400)} />
    <path d="M258 100 L282 113 L257 124 Z" fill={CM_FOE} style={motion(still, "ohUpdFade", 300, 2200)} />
    {/* The advisor's question card: what it asks, and the answer chosen. */}
    <g style={motion(still, "ohUpdRise", 600, 900)}>
      <rect fill={CM_GROUND} height="124" stroke={CM_LINE} strokeWidth="1.4" width="196" x="326" y="28" />
      <rect fill={CM_OWN} height="4" width="196" x="326" y="28" />
      <circle cx="346" cy="52" fill="none" r="8" stroke={CM_OWN} strokeWidth="1.6" />
      <path d="M343 50 c0 -5 7 -5 7 -1 c0 3 -4 3 -4 6 M346 58.5 v0.5" fill="none" stroke={CM_OWN} strokeLinecap="round" strokeWidth="1.6" />
      {[[364, 46, 130], [364, 56, 96], [340, 74, 164], [340, 84, 118]].map(([x, y, width], at) => <rect fill={CM_INK} height="3.5" key={`q${at}`} opacity={at < 2 ? 0.75 : 0.35} width={width} x={x} y={y} />)}
      <rect fill="none" height="22" stroke={CM_FAINT} strokeWidth="1.2" width="78" x="340" y="114" />
      <rect fill={CM_INK} height="3.5" opacity="0.4" width="44" x="357" y="123" />
      <rect fill={CM_OWN} height="22" width="78" x="430" y="114" style={forever(still, "ohUpdPulse", 1500, 1800, BREATH)} />
      <path d="M458 125 l7 6 l14 -12" fill="none" stroke={CM_GROUND} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" style={drawn(still, 40, 400, 2000)} />
    </g>
    {/* The report: what each side took and lost. */}
    <g style={motion(still, "ohUpdRise", 600, 1300)}>
      <rect fill={CM_GROUND} height="140" stroke={CM_FAINT} strokeWidth="1.4" width="180" x="566" y="20" />
      {[[584, 36, 96], [584, 46, 60]].map(([x, y, width], at) => <rect fill={CM_INK} height="3.5" key={`r${at}`} opacity="0.7" width={width} x={x} y={y} />)}
      {[[66, 128, CM_OWN], [82, 74, CM_FOE], [106, 104, CM_OWN], [122, 40, CM_FOE]].map(([y, width, colour], at) => (
        <rect fill={colour} height="9" key={`bar${at}`} opacity="0.85" width={width} x="584" y={y} style={still ? {} : { transformOrigin: "left center", ...motion(still, "ohUpdGrow", 800, 1900 + at * 180, EASE) }} />
      ))}
      <rect fill={CM_INK} height="3.5" opacity="0.35" width="112" x="584" y="144" />
    </g>
  </svg>
);

const SCENES = { advance: Advance, command: Command, staff: Staff };

const CommandMap = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  const Scene = SCENES[banner.scene] ?? Advance;
  return (
    <Plate surface={{ background: CM_GROUND, border: `1px solid ${CM_LINE}`, borderRadius: "4px" }}>
      <Brackets colour={CM_OWN} />
      <div style={{ fontFamily: CM_FACE, padding: narrow ? "1.6rem 1.1rem 1.2rem" : "1.9rem 1.9rem 1.6rem" }}>
        <Reveal delay={120} style={{ alignItems: "center", display: "flex", gap: narrow ? "0.7rem" : "1rem" }}>
          {/* A formation's counter as the update's mark: it steps up into its place. */}
          <svg aria-hidden="true" className="oh-upd-svg" height={narrow ? 44 : 62} style={{ flexShrink: 0 }} viewBox="0 0 64 64" width={narrow ? 44 : 62}>
            <rect fill={CM_TABLE} height="62" stroke={CM_LINE} width="62" x="1" y="1" />
            <g style={motion(still, "ohUpdRise", 700, 260)}>
              <rect fill={CM_GROUND} height="26" stroke={CM_OWN} strokeWidth="2.4" width="40" x="12" y="24" />
              <path d="M12 24 L52 50 M52 24 L12 50" stroke={CM_OWN} strokeWidth="1.8" />
              <path d="M22 16 h20 M27 10 h10" stroke={CM_OWN} strokeLinecap="round" strokeWidth="2.4" />
            </g>
          </svg>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: CM_OWN, fontSize: narrow ? "0.68rem" : "0.8rem", fontWeight: 700, letterSpacing: narrow ? "0.12em" : "0.22em", textTransform: "uppercase" }}>
              Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
            </div>
            <div style={{ color: CM_INK, fontSize: "clamp(1.7rem, 5.4vw, 2.7rem)", fontWeight: 800, letterSpacing: "0.03em", lineHeight: 1.04, textTransform: "uppercase" }}>{banner.title}</div>
            {banner.subtitle && <div style={{ color: CM_SOFT, fontSize: narrow ? "0.86rem" : "1rem", letterSpacing: narrow ? "0.1em" : "0.18em", marginTop: "0.2rem", textTransform: "uppercase" }}>{banner.subtitle}</div>}
          </div>
        </Reveal>
        <Reveal delay={260} style={{ border: `1px solid ${CM_LINE}`, height: "clamp(7rem, 22vw, 11rem)", marginTop: "1.1rem", overflow: "hidden", position: "relative" }}>
          <Scene still={still} />
        </Reveal>
        {banner.lead && (
          <Reveal delay={420}>
            <p style={{ borderLeft: `3px solid ${CM_OWN}`, color: CM_SOFT, fontSize: "0.98rem", lineHeight: 1.55, margin: "1rem 0 0", paddingLeft: "0.8rem" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={CM_OWN}>
          <span style={{ border: `1.5px solid ${CM_OWN}`, display: "inline-block", height: "0.5rem", width: "0.8rem" }} />
        </Rule>
        <FeatureCards accent={CM_OWN} card={{ background: CM_TABLE, border: `1px solid ${CM_FAINT}`, borderRadius: "2px" }} delay={520} font={CM_FACE} sections={banner.sections ?? []} soft={CM_SOFT} />
      </div>
    </Plate>
  );
};

export default CommandMap;
