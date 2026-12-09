/*! Open Historia — Modding: its banners behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Five pages (notes.js "2026-12-modding"), told apart by the banner's `scene`:
//   events    a workbench: a scripted event's program typed out as text on the
//             left while the same program's blocks snap together on the right,
//             the switch between the two views lit in the middle.
//   mods      the Modding tab: mod cards slide into a game's slots one after
//             another, each switch turning on, a figure of a mod rising.
//   describe  Describe it: a line of the player's words, a spark, and the
//             blocks the words become, laid out one by one.
//   community the Community tab's switcher, its accent moving from Scenarios
//             to Flags to Mods, and under it what each one browses.
//   stage     a mod's stage: a square runs, jumps a wall and reaches a flag,
//             under the mod's own button on the game's screen.
// Flat shapes only (noGradients.test.js), nothing purple, every motion through
// the kit (motion / forever), still when the player asks for still.

import React, { useEffect, useState } from "react";

import { Brackets, FeatureCards, ICONS, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import {
  BENCH_BRASS,
  BENCH_BRASS_SOFT,
  BENCH_CODE,
  BENCH_FACE,
  BENCH_GROUND,
  BENCH_INK,
  BENCH_LINE,
  BENCH_LIT,
  BENCH_PANEL,
  BENCH_PAPER,
  BENCH_SOFT,
  BLOCK_CONTROL,
  BLOCK_HAT,
  BLOCK_MESSAGE,
  BLOCK_WAR,
  BLOCK_WORLD,
  CODE_COMMENT,
  CODE_KEYWORD,
  CODE_NUMBER,
  CODE_STRING,
  CODE_TRIGGER,
} from "./moddingChrome.js";

const TYPE_EVERY_MS = 700;

// How many of `total` lines are shown: one more every so often, then again from the first.
const useTyped = (still, total, every = TYPE_EVERY_MS) => {
  const [shown, setShown] = useState(still ? total : 1);
  useEffect(() => {
    if (still) return undefined;
    const timer = setTimeout(() => setShown((count) => (count >= total ? 1 : count + 1)), shown >= total ? every * 5 : every);
    return () => clearTimeout(timer);
  }, [still, shown, total, every]);
  return still ? total : shown;
};

// One line of the program, in its colours: [text, colour] pieces.
const CODE_LINES = [
  [["// The crisis of July 1914", CODE_COMMENT]],
  // i18n-ignore: a program's text, not interface.
  [["when ", CODE_KEYWORD], ["date reached ", CODE_TRIGGER], ["\"1914-06-28\"", CODE_STRING], [" {", BENCH_PAPER]],
  [["  happen", BENCH_PAPER], ["()", BENCH_SOFT]],
  [["  startWar", BENCH_PAPER], ["(", BENCH_SOFT], ["\"Austria\"", CODE_STRING], [", ", BENCH_SOFT], ["\"Serbia\"", CODE_STRING], [")", BENCH_SOFT]],
  [["  ask", BENCH_PAPER], ["(", BENCH_SOFT], ["\"Mobilise?\"", CODE_STRING], [", ", BENCH_SOFT], ["\"Yes\"", CODE_STRING], [", ", BENCH_SOFT], ["\"No\"", CODE_STRING], [")", BENCH_SOFT]],
  [["  if ", CODE_KEYWORD], ["chance", BENCH_PAPER], ["(", BENCH_SOFT], ["40", CODE_NUMBER], [") {", BENCH_SOFT]],
  [["    changeStat", BENCH_PAPER], ["(", BENCH_SOFT], ["player", CODE_KEYWORD], [", ", BENCH_SOFT], ["\"stability\"", CODE_STRING], [", ", BENCH_SOFT], ["-5", CODE_NUMBER], [")", BENCH_SOFT]],
  [["  }", BENCH_SOFT]],
  [["}", BENCH_PAPER]],
];
// The blocks of the same program, by the line each appears with.
const BLOCK_ROWS = [
  { line: 1, colour: BLOCK_HAT, label: "when the date reaches 1914-06-28", hat: true, indent: 0 },
  { line: 2, colour: BLOCK_MESSAGE, label: "this event happens", indent: 0 },
  { line: 3, colour: BLOCK_WAR, label: "Austria goes to war with Serbia", indent: 0 },
  { line: 4, colour: BLOCK_MESSAGE, label: "ask the player: Mobilise?", indent: 0 },
  { line: 5, colour: BLOCK_CONTROL, label: "if chance of 40 percent", indent: 0 },
  { line: 6, colour: BLOCK_WORLD, label: "change stability by −5", indent: 1 },
];

// A block: a slab with its notch, words in it.
const Slab = ({ x, y, width, colour, label, hat = false, still, delay = 0, small = false }) => (
  <g style={{ transform: `translate(${x}px, ${y}px)` }}>
    <g style={motion(still, "ohUpdRise", 420, delay)}>
      {hat
        ? <path d={`M0 12 Q ${width * 0.16} -4 ${width * 0.32} 12 L ${width} 12 L ${width} 36 L 30 36 L 25 41 L 14 41 L 9 36 L 0 36 Z`} fill={colour} />
        : <path d={`M0 0 L 9 0 L 14 5 L 25 5 L 30 0 L ${width} 0 L ${width} 24 L 30 24 L 25 29 L 14 29 L 9 24 L 0 24 Z`} fill={colour} />}
      <text fill={BENCH_INK} fontFamily={BENCH_FACE} fontSize={small ? 10.5 : 12} fontWeight="700" x="12" y={hat ? 29 : 16.5}>{label}</text>
    </g>
  </g>
);

// The two views of one program, and the switch between them.
const TwoViews = ({ still, narrow }) => {
  const shown = useTyped(still, CODE_LINES.length);
  const width = narrow ? 420 : 800;
  if (narrow) {
    return (
      <svg aria-label="A scripted event's program as text becoming blocks" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" role="img" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} 240`}>
        <rect fill={BENCH_GROUND} height="240" width={width} />
        {BLOCK_ROWS.filter((row) => row.line < shown).map((row, index) => (
          <Slab colour={row.colour} hat={row.hat} key={row.label} label={row.label} still={still} width={300 - row.indent * 18} x={40 + row.indent * 18} y={18 + index * 34 + (row.hat ? 0 : 10)} />
        ))}
      </svg>
    );
  }
  return (
    <svg aria-label="A scripted event's program typed as text on the left and built as blocks on the right" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" role="img" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} 240`}>
      <rect fill={BENCH_GROUND} height="240" width={width} />
      {/* The text view. */}
      <rect fill={BENCH_PANEL} height="212" rx="8" stroke={BENCH_LINE} width="356" x="14" y="14" />
      {CODE_LINES.slice(0, shown).map((pieces, row) => (
        <text fontFamily={BENCH_CODE} fontSize="12" key={row} x="30" y={38 + row * 21}>
          <tspan fill={BENCH_LINE} x="22">{row + 1}</tspan>
          {pieces.map(([text, colour], at) => <tspan fill={colour} key={at} x={at === 0 ? 44 : undefined}>{text}</tspan>)}
        </text>
      ))}
      {shown < CODE_LINES.length && !still ? <rect fill={BENCH_LIT} height="14" style={forever(still, "ohUpdPulse", 900)} width="7" x="44" y={27 + shown * 21} /> : null}
      {/* The switch between the two views. */}
      <g style={{ transform: "translate(400px, 120px)" }}>
        <circle fill={BENCH_INK} r="18" stroke={BENCH_LIT} strokeWidth="2" />
        <circle fill="none" r="18" stroke={BENCH_LIT} strokeWidth="1.5" style={forever(still, "ohUpdRing", 2400)} />
        <path d="M-8 -4 H7 L3 -8 M8 4 H-7 L-3 8" fill="none" stroke={BENCH_LIT} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      </g>
      {/* The blocks view. */}
      <rect fill={BENCH_PANEL} height="212" rx="8" stroke={BENCH_LINE} width="356" x="430" y="14" />
      {Array.from({ length: 14 }, (_, column) => Array.from({ length: 8 }, (_, row) => (
        <circle cx={444 + column * 25} cy={30 + row * 25} fill={BENCH_LINE} key={`${column}-${row}`} opacity="0.45" r="1" />
      )))}
      {BLOCK_ROWS.filter((row) => row.line < shown).map((row, index) => (
        <Slab colour={row.colour} hat={row.hat} key={row.label} label={row.label} small still={still} width={300 - row.indent * 18} x={446 + row.indent * 18} y={24 + index * 30 + (row.hat ? 0 : 12)} />
      ))}
    </svg>
  );
};

// --- The Modding tab ---------------------------------------------------------------

const MODS = [
  { name: "Faith and Crowns", colour: BLOCK_HAT, changes: true },
  { name: "Weather Diary", colour: BLOCK_WORLD, changes: false },
  { name: "Great Powers", colour: BLOCK_WAR, changes: true },
];

const Mods = ({ still, narrow }) => {
  const slotted = useTyped(still, MODS.length + 1, 1300);
  const width = narrow ? 420 : 800;
  const cardWidth = narrow ? 120 : 200;
  const gap = narrow ? 12 : 30;
  const left = (width - (MODS.length * cardWidth + (MODS.length - 1) * gap)) / 2;
  return (
    <svg aria-label="Mods slotted into a game, each switched on" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" role="img" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} 240`}>
      <rect fill={BENCH_GROUND} height="240" width={width} />
      {/* The game's slots. */}
      <rect fill={BENCH_PANEL} height="70" rx="10" stroke={BENCH_LINE} width={width - 40} x="20" y="150" />
      {MODS.map((mod, index) => {
        const x = left + index * (cardWidth + gap);
        const inSlot = index < slotted - 1;
        return (
          <g key={mod.name}>
            <rect fill="none" height="44" rx="6" stroke={BENCH_LINE} strokeDasharray="4 4" width={cardWidth} x={x} y="163" />
            <g style={{ transform: `translate(${x}px, ${inSlot ? 112 : 24}px)`, transition: still ? "none" : "transform 700ms cubic-bezier(0.2, 0.8, 0.2, 1)" }}>
              <rect fill={BENCH_INK} height="92" rx="8" stroke={inSlot ? BENCH_LIT : BENCH_BRASS} strokeWidth="1.6" width={cardWidth} />
              <rect fill={mod.colour} height="22" rx="4" width="22" x="10" y="10" />
              <text fill={BENCH_PAPER} fontFamily={BENCH_FACE} fontSize={narrow ? 9.5 : 12} fontWeight="700" x="40" y="26">{mod.name}</text>
              {/* Its switch. */}
              <rect fill={inSlot ? "rgba(43,193,243,0.35)" : "rgba(255,255,255,0.12)"} height="14" rx="7" width="26" x={cardWidth - 38} y="62" />
              <circle cx={inSlot ? cardWidth - 19 : cardWidth - 31} cy="69" fill={inSlot ? BENCH_LIT : BENCH_SOFT} r="5" style={{ transition: still ? "none" : "cx 300ms ease" }} />
              <text fill={mod.changes ? BENCH_BRASS : BENCH_LIT} fontFamily={BENCH_CODE} fontSize={narrow ? 7.5 : 9} x="10" y="74">{mod.changes ? "CHANGES THE WORLD" : "KEEPS ACHIEVEMENTS"}</text>
            </g>
          </g>
        );
      })}
    </svg>
  );
};

// --- Describe it -------------------------------------------------------------------

const WORDS = "Every country has a Faith figure that rises in peace.";
const DESCRIBED = [
  { colour: BLOCK_HAT, label: "when time passes", hat: true },
  { colour: BLOCK_CONTROL, label: "if the player is not at war" },
  { colour: BLOCK_WORLD, label: "change Faith of the player by 1" },
];

const Describe = ({ still, narrow }) => {
  const step = useTyped(still, DESCRIBED.length + 2, 900);
  const width = narrow ? 420 : 800;
  const bubbleWidth = narrow ? 380 : 470;
  return (
    <svg aria-label="A sentence becoming blocks" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" role="img" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} 240`}>
      <rect fill={BENCH_GROUND} height="240" width={width} />
      {/* The player's words. */}
      <g style={{ transform: "translate(20px, 18px)" }}>
        <path d={`M0 0 H${bubbleWidth} V48 H60 L44 62 L44 48 H0 Z`} fill={BENCH_PANEL} stroke={BENCH_BRASS} strokeWidth="1.4" />
        <text fill={BENCH_PAPER} fontFamily={BENCH_FACE} fontSize={narrow ? 11 : 14} x="16" y="30">{narrow ? `${WORDS.slice(0, 44)}…` : WORDS}</text>
      </g>
      {/* The spark. */}
      <g style={{ transform: `translate(${narrow ? 60 : 90}px, 128px)` }}>
        <g style={forever(still, "ohUpdSpin", 9000)}>
          <path d="M0 -22 V-8 M0 8 V22 M-22 0 H-8 M8 0 H22 M-15 -15 L-6 -6 M6 6 L15 15 M15 -15 L6 -6 M-6 6 L-15 15" stroke={BENCH_LIT} strokeLinecap="round" strokeWidth="2.6" />
        </g>
        <circle fill="none" r="26" stroke={BENCH_LIT} strokeWidth="1.4" style={forever(still, "ohUpdRing", 2200)} />
      </g>
      {/* The blocks the words became. */}
      {DESCRIBED.slice(0, Math.max(0, step - 1)).map((row, index) => (
        <Slab colour={row.colour} hat={row.hat} key={row.label} label={row.label} small={narrow} still={still} width={narrow ? 250 : 330} x={narrow ? 140 : 180 + index * 10} y={100 + index * 32 + (row.hat ? 0 : 10)} />
      ))}
      {!narrow && step > DESCRIBED.length ? (
        <g style={{ transform: "translate(620px, 120px)" }}>
          <g style={motion(still, "ohUpdStamp", 600)}>
            <rect fill={BENCH_BRASS_SOFT} height="34" rx="6" stroke={BENCH_BRASS} width="128" x="-64" y="-17" />
            <text fill={BENCH_PAPER} fontFamily={BENCH_CODE} fontSize="12" fontWeight="700" textAnchor="middle" y="5">1 REQUEST</text>
          </g>
        </g>
      ) : null}
    </svg>
  );
};

// --- the Community tab ------------------------------------------------------------

const VIEWS = ["Scenarios", "Flags", "Mods"];
// Flags as stripes and a star: flat colours of the game's flags, nothing purple.
const SHARED_FLAGS = [
  { stripes: ["#1f6b45", "#f4f1e8", "#b3262e"], star: "#e3b23c" },
  { stripes: ["#1d4e89", "#f4f1e8", "#1d4e89"], star: null },
  { stripes: ["#b3262e", "#e3b23c", "#b3262e"], star: "#f4f1e8" },
];

const Community = ({ still, narrow }) => {
  // Still: the Flags view, open. Moving: each view in turn.
  const tick = useTyped(still, 3, 1800);
  const open = still ? 1 : (tick + 2) % 3;
  const width = narrow ? 420 : 800;
  const tabWidth = narrow ? 112 : 150;
  const bar = tabWidth * 3 + 12;
  const barLeft = (width - bar) / 2;
  const tile = narrow ? 104 : 150;
  const tileGap = narrow ? 18 : 40;
  const tilesLeft = (width - (tile * 3 + tileGap * 2)) / 2;
  return (
    <svg aria-label="The Community tab's switcher: Scenarios, Flags and Mods" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" role="img" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} 240`}>
      <rect fill={BENCH_GROUND} height="240" width={width} />
      {/* The switcher. */}
      <rect fill={BENCH_PANEL} height="40" rx="11" stroke={BENCH_LINE} width={bar} x={barLeft} y="18" />
      <g style={{ transform: `translate(${barLeft + 6 + open * tabWidth}px, 22px)`, transition: still ? "none" : "transform 420ms cubic-bezier(0.2, 0.8, 0.2, 1)" }}>
        <rect fill={BENCH_INK} height="32" rx="8" stroke={BENCH_LINE} width={tabWidth} />
        <rect fill={BENCH_LIT} height="2.5" width={tabWidth - 16} x="8" y="29" />
      </g>
      {VIEWS.map((label, index) => (
        <text fill={index === open ? BENCH_PAPER : BENCH_SOFT} fontFamily={BENCH_FACE} fontSize={narrow ? 11 : 13} fontWeight="700" key={label} textAnchor="middle" x={barLeft + 6 + index * tabWidth + tabWidth / 2} y="43">{label}</text>
      ))}
      {/* What the open view browses. */}
      {[0, 1, 2].map((index) => {
        const x = tilesLeft + index * (tile + tileGap);
        return (
          <g key={`${open}-${index}`} style={{ transform: `translate(${x}px, 82px)` }}>
            <g style={{ ...motion(still, "ohUpdRise", 500), animationDelay: still ? undefined : `${index * 120}ms` }}>
            <rect fill={BENCH_INK} height="132" rx="10" stroke={BENCH_LINE} width={tile} />
            {open === 1 ? (
              <g style={{ transform: `translate(12px, 14px)` }}>
                {SHARED_FLAGS[index].stripes.map((colour, stripe) => (
                  <rect fill={colour} height={((tile - 24) * 2) / 9} key={stripe} width={tile - 24} y={(stripe * (tile - 24) * 2) / 9} />
                ))}
                {SHARED_FLAGS[index].star ? <circle cx={(tile - 24) / 2} cy={(tile - 24) / 3} fill={SHARED_FLAGS[index].star} r={narrow ? 6 : 9} /> : null}
              </g>
            ) : open === 2 ? (
              <g style={{ transform: "translate(12px, 14px)" }}>
                <rect fill={MODS[index].colour} height="26" rx="5" width="26" />
                <rect fill={BENCH_LINE} height="8" rx="3" width={tile - 64} x="36" y="4" />
                <rect fill={BENCH_LINE} height="6" rx="3" width={tile - 84} x="36" y="17" />
              </g>
            ) : (
              <g style={{ transform: "translate(12px, 14px)" }}>
                <path d={`M0 ${(tile - 24) / 2} l${(tile - 24) / 3} -18 l${(tile - 24) / 3} 14 l${(tile - 24) / 3} -20 V${(tile - 24) * 0.66} H0 Z`} fill={BENCH_BRASS_SOFT} stroke={BENCH_BRASS} strokeWidth="1.2" />
              </g>
            )}
            <rect fill={BENCH_LINE} height="7" rx="3" width={tile - 40} x="12" y={narrow ? 96 : 108} />
            <rect fill={index === 0 ? BENCH_LIT : BENCH_PANEL} height="16" rx="5" stroke={BENCH_LIT} width={narrow ? 40 : 54} x="12" y={narrow ? 108 : 112} />
            </g>
          </g>
        );
      })}
    </svg>
  );
};

// --- a mod's stage -------------------------------------------------------------------

// Where the square is at each step of its run: along the ground, over the wall, to the flag.
const RUN = [[0, 0], [1, 0], [2, 0], [2.6, 1.2], [3.2, 1.6], [3.8, 1.2], [4.4, 0], [5, 0], [6, 0]];

const Stage = ({ still, narrow }) => {
  const step = useTyped(still, RUN.length, 450);
  const at = still ? RUN.length - 1 : Math.min(step, RUN.length - 1);
  const width = narrow ? 420 : 800;
  const frame = narrow ? { x: 30, y: 52, w: 360, h: 172 } : { x: 170, y: 46, w: 460, h: 180 };
  const unit = frame.w / 7.5;
  const ground = frame.y + frame.h - 28;
  const [step0, lift] = RUN[at];
  const square = { x: frame.x + unit * 0.5 + step0 * unit, y: ground - 22 - lift * 34 };
  const wallX = frame.x + unit * 3.2;
  const flagX = frame.x + unit * 6.6;
  return (
    <svg aria-label="A mini-game on the game's screen: a square runs, jumps a wall and reaches a flag" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" role="img" style={{ display: "block", height: "100%", width: "100%" }} viewBox={`0 0 ${width} 240`}>
      <rect fill={BENCH_GROUND} height="240" width={width} />
      {/* The mod's button on the game's screen. */}
      <g style={{ transform: `translate(${frame.x}px, 12px)` }}>
        <rect fill={BENCH_INK} height="26" rx="7" stroke={BENCH_LIT} width="92" />
        <text fill={BENCH_PAPER} fontFamily={BENCH_FACE} fontSize="12" fontWeight="700" x="14" y="17">▶ Play</text>
      </g>
      {/* The stage. */}
      <rect fill={BENCH_PAPER} height={frame.h} rx="8" stroke={BENCH_LINE} strokeWidth="2" width={frame.w} x={frame.x} y={frame.y} />
      <rect fill={BLOCK_WORLD} height="28" width={frame.w - 4} x={frame.x + 2} y={ground} />
      <rect fill={BENCH_BRASS} height="38" width="16" x={wallX} y={ground - 38} />
      <rect fill={BENCH_CODE} height="52" width="4" x={flagX} y={ground - 52} />
      <path d={`M${flagX + 4} ${ground - 52} l26 9 l-26 9 z`} fill={BLOCK_WAR} />
      <rect fill={BLOCK_HAT} height="22" rx="3" style={{ transition: still ? "none" : "x 420ms ease, y 420ms ease" }} width="22" x={square.x} y={square.y} />
      {at === RUN.length - 1 ? (
        <g style={motion(still, "ohUpdStamp", 500)}>
          <rect fill={BENCH_INK} height="24" rx="8" width="92" x={square.x - 34} y={square.y - 34} />
          <text fill={BENCH_PAPER} fontFamily={BENCH_FACE} fontSize="11" fontWeight="700" textAnchor="middle" x={square.x + 12} y={square.y - 18}>Made it!</text>
        </g>
      ) : null}
    </svg>
  );
};

const PICTURES = { events: TwoViews, mods: Mods, describe: Describe, community: Community, stage: Stage };
const MARKS = { events: ICONS.book, mods: ICONS.gear, describe: ICONS.note, community: ICONS.people, stage: ICONS.star };

const Modding = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  const Picture = PICTURES[banner.scene] ?? TwoViews;
  const mark = MARKS[banner.scene] ?? ICONS.gear;
  return (
    <Plate surface={{ background: BENCH_GROUND, border: `1px solid ${BENCH_LINE}`, borderRadius: "10px" }}>
      <Brackets colour={BENCH_BRASS} inset="0.7rem" length="1.5rem" thickness={1.5} />
      <Reveal delay={150} style={{ borderBottom: `3px solid ${BENCH_BRASS}`, height: narrow ? "12.5rem" : "clamp(13rem, 27vw, 17rem)", overflow: "hidden", position: "relative" }}>
        <Picture narrow={narrow} still={still} />
      </Reveal>
      <div style={{ padding: narrow ? "1.2rem 1.1rem 1.3rem" : "1.5rem 2rem 1.7rem" }}>
        <Reveal delay={300}>
          <div style={{ color: BENCH_BRASS, fontFamily: BENCH_CODE, fontSize: "0.74rem", fontWeight: 800, letterSpacing: "0.18em", textTransform: "uppercase" }}>
            Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
          </div>
          <div style={{ color: BENCH_PAPER, fontFamily: BENCH_FACE, fontSize: narrow ? "1.9rem" : "clamp(2.1rem, 5.5vw, 3rem)", fontWeight: 800, letterSpacing: "0.005em", lineHeight: 1.05, marginTop: "0.25rem" }}>{banner.title}</div>
          {banner.subtitle && <div style={{ color: BENCH_LIT, fontFamily: BENCH_FACE, fontSize: "0.98rem", marginTop: "0.3rem" }}>{banner.subtitle}</div>}
        </Reveal>
        {banner.lead && (
          <Reveal delay={420}>
            <p style={{ color: BENCH_SOFT, fontSize: "1rem", lineHeight: 1.6, margin: "0.9rem 0 0" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={BENCH_BRASS}>
          <span style={{ color: BENCH_LIT, display: "inline-flex" }}>{mark(18)}</span>
        </Rule>
        <FeatureCards
          accent={BENCH_BRASS}
          card={{ background: "rgba(236,231,220,0.035)", border: `1px solid ${BENCH_LINE}`, borderRadius: "8px" }}
          delay={520}
          font={BENCH_FACE}
          sections={banner.sections ?? []}
          soft={BENCH_SOFT}
        />
      </div>
    </Plate>
  );
};

export default Modding;
