// Cities in 3D: its banners behind the vault door. A city block seen from above at an angle, as the
// map shows one zoomed in close: two countries' ground on either side of a border, each building in
// a light shade of its country's colour.
//   scene "rise"   the block's buildings stand up from their footprints in the order they were
//                  built, as a year counter runs from 1870 on; clouds pass, and a crane works on.
//   scene "ruins"  the same block after strikes: buildings broken to their lower floors, rubble at
//                  their feet, dust rising, a strike coming down now and then, and a crane rebuilding.
// With Reduce motion nothing moves: each is drawn as it ends. Flat shapes only: nothing is a
// gradient, nothing purple.

import React, { useId } from "react";

import { Brackets, FeatureCards, ICONS, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { CITIES_FACE, CITIES_GROUND, CITIES_STONE, CITIES_STONE_SOFT, CITIES_TERRACOTTA } from "./cities3dChrome.js";

// The theme's own motions, beside the kit's: a building rising from its footprint, dust rising off
// rubble, a strike's streak coming down and the flash where it lands.
const STYLE_ID = "oh-update-cities3d-styles";
if (typeof document !== "undefined" && !document.getElementById(STYLE_ID)) {
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohCitiesRise { from { transform: translateY(var(--oh-cities-depth)); } to { transform: translateY(0); } }
  @keyframes ohCitiesDust { 0% { opacity: 0; transform: translateY(0) scale(0.6); } 25% { opacity: 0.7; } 100% { opacity: 0; transform: translateY(-56px) scale(2.2); } }
  @keyframes ohCitiesStreak { 0% { opacity: 0; transform: translate(-70px, -130px); } 20% { opacity: 1; } 42% { opacity: 1; transform: translate(0, 0); } 43%, 100% { opacity: 0; transform: translate(0, 0); } }
  @keyframes ohCitiesFlash { 0%, 41% { opacity: 0; transform: scale(0.3); } 44% { opacity: 1; transform: scale(0.7); } 70%, 100% { opacity: 0; transform: scale(2.6); } }
  `;
  document.head.appendChild(style);
}

const SOOT = "#3b3836";
const SOOT_DARK = "#2a2827";
const STREET = "rgba(231,220,200,0.08)";
// The two countries' shades of a building: its roof, its lit side and its shaded side.
const TINTS = {
  west: ["#d3dee8", "#abbdcd", "#8396a8"],
  east: ["#eedfb8", "#d3bf8f", "#ab986b"],
};
const BROKEN = ["#8c8378", "#6d655c", "#544d46"];
const YEARS = [1870, 1910, 1950, 1972, 1990, 2019];
// When each year's buildings rise, and how long the counter stays on each.
const RISE_FROM_MS = 500;
// The counter's left edge: inside what a phone shows of the picture (its middle 490 of 800).
const YEAR_X = 196;
const YEAR_MS = 620;

// The block's plots, across (gx) and down (gy) the block; the border runs between gx 3 and 4.
const COLS = 8;
const ROWS = 6;
const SIDE = 19;
const ACROSS = SIDE * 0.866;
const DOWN = SIDE * 0.5;
const OX = 400;
const OY = 88;
const at = (gx, gy, z = 0) => [OX + (gx - gy) * ACROSS, OY + (gx + gy) * DOWN - z];
const points = (list) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
const scramble = (n) => (Math.imul(n + 7, 2654435761) >>> 0) % 997;

// A building's footprint on its plot: in from the plot's edges, and its side.
const INSET = 0.12;
const FOOT = 0.76;

// Every plot but a square at the middle and a park: its year, height, and whether strikes broke it.
const PLOTS = [];
for (let gx = 0; gx < COLS; gx += 1) {
  for (let gy = 0; gy < ROWS; gy += 1) {
    if ((gx === 5 && gy === 2) || (gx === 1 && gy === 4)) continue;
    const seed = scramble(gx * 13 + gy * 7);
    // The old town at the middle first, the outskirts and the towers later.
    const fromMiddle = Math.abs(gx - 3.5) + Math.abs(gy - 2.5);
    const year = Math.min(YEARS.length - 1, Math.floor(fromMiddle / 1.2 + (seed % 3) * 0.5));
    const tall = year >= 4 && seed % 3 === 0;
    // No roof above the top of the picture, which a wide screen trims.
    const room = at(gx + INSET, gy + INSET)[1] - 26;
    PLOTS.push({
      gx, gy, seed, year,
      height: Math.min(room, tall ? 56 + (seed % 30) : 12 + year * 4 + (seed % 10)),
      country: gx < 4 ? "west" : "east",
      // Two in three come down in the ruins scene, towers among them.
      broken: (seed >> 2) % 3 !== 0,
    });
  }
}
PLOTS.sort((a, b) => a.gx + a.gy - (b.gx + b.gy) || a.gx - b.gx);

// A building on its plot: the roof and the two sides the eye sees, windows on the lit side.
const Building = ({ plot, shades, height, jagged = false }) => {
  const x0 = plot.gx + INSET;
  const y0 = plot.gy + INSET;
  const w = FOOT;
  const near = [x0, y0 + w];
  const corner = [x0 + w, y0 + w];
  const far = [x0 + w, y0];
  const top = (p, z = height) => at(p[0], p[1], z);
  // A broken building's top is torn: its edges at uneven heights.
  const torn = (k) => (jagged ? height - ((plot.seed >> k) % 9) - 2 : height);
  const lit = [at(...near), at(...corner), top(corner, torn(1)), top(near, torn(2))];
  const shaded = [at(...corner), at(...far), top(far, torn(3)), top(corner, torn(1))];
  const roof = [top([x0, y0], torn(4)), top(far, torn(3)), top(corner, torn(1)), top(near, torn(2))];
  const windows = [];
  for (let floor = 10; floor < height - 6; floor += 11) {
    for (const t of [0.2, 0.55]) {
      const along = (s, z) => at(near[0] + (corner[0] - near[0]) * s, near[1], z);
      windows.push([along(t, floor), along(t + 0.22, floor), along(t + 0.22, floor + 4), along(t, floor + 4)]);
    }
  }
  return (
    <>
      <polygon fill={shades[1]} points={points(lit)} />
      <polygon fill={shades[2]} points={points(shaded)} />
      <polygon fill={shades[0]} points={points(roof)} />
      {windows.map((window, k) => <polygon fill={CITIES_GROUND} key={k} opacity={jagged ? 0.55 : 0.28} points={points(window)} />)}
    </>
  );
};

// What lies under the block: the distant city, the streets and the border between the countries.
const Ground = ({ still }) => (
  <>
    <rect fill={CITIES_GROUND} height="240" width="800" />
    {Array.from({ length: 34 }, (_, k) => {
      const w = 14 + (scramble(k) % 16);
      const h = 10 + (scramble(k + 40) % 34);
      return <rect fill={CITIES_STONE} height={h} key={`d${k}`} opacity="0.06" width={w} x={k * 24 - 10} y={70 - h} />;
    })}
    {/* Two clouds passing. */}
    {[[34, 0], [16, 5200]].map(([y, delay]) => (
      <g key={`c${y}`} style={{ "--oh-upd-from": "-140px", "--oh-upd-to": "900px", ...(still ? { transform: `translateX(${y * 9}px)` } : forever(still, "ohUpdDrift", 24000, delay)) }}>
        <rect fill={CITIES_STONE} height="9" opacity="0.08" rx="4.5" width="96" y={y} />
        <rect fill={CITIES_STONE} height="7" opacity="0.06" rx="3.5" width="58" x="20" y={y - 6} />
      </g>
    ))}
    <polygon fill={STREET} points={points([at(0, 0), at(COLS, 0), at(COLS, ROWS), at(0, ROWS)])} />
    {Array.from({ length: COLS + 1 }, (_, gx) => (
      <polyline fill="none" key={`x${gx}`} points={points([at(gx, 0), at(gx, ROWS)])} stroke={CITIES_STONE} strokeOpacity="0.12" strokeWidth="0.8" />
    ))}
    {Array.from({ length: ROWS + 1 }, (_, gy) => (
      <polyline fill="none" key={`y${gy}`} points={points([at(0, gy), at(COLS, gy)])} stroke={CITIES_STONE} strokeOpacity="0.12" strokeWidth="0.8" />
    ))}
    <polyline fill="none" points={points([at(4, -0.4), at(4, ROWS + 0.4)])} stroke={CITIES_TERRACOTTA} strokeDasharray="7 5" strokeWidth="2" style={{ "--oh-upd-length": 400, ...motion(still, "ohUpdDraw", 1400, 200, "cubic-bezier(0.4, 0, 0.2, 1)") }} />
  </>
);

// A crane over a plot, its jib swinging and its hook going up and down.
const Crane = ({ still, plot }) => {
  const [x, y] = at(plot.gx + 0.5, plot.gy + 0.5);
  const mast = Math.min(100, y - 22);
  const top = y - mast;
  return (
    <g>
      <rect fill={CITIES_TERRACOTTA} height={mast} width="3" x={x - 1.5} y={top} />
      <g style={{ transformBox: "view-box", transformOrigin: `${x}px ${top + 2}px`, ...forever(still, "ohUpdSway", 7000, 0, "cubic-bezier(0.45, 0, 0.55, 1)") }}>
        <rect fill={CITIES_TERRACOTTA} height="3" width="84" x={x - 26} y={top} />
        <rect fill={CITIES_STONE} height="7" opacity="0.5" width="11" x={x - 26} y={top + 3} />
        <g style={{ "--oh-upd-tilt": "0deg", ...forever(still, "ohUpdBob", 3200, 400, "cubic-bezier(0.45, 0, 0.55, 1)") }}>
          <line stroke={CITIES_STONE} strokeOpacity="0.6" strokeWidth="0.8" x1={x + 46} x2={x + 46} y1={top + 3} y2={top + 46} />
          <rect fill={CITIES_STONE} height="5" opacity="0.8" width="9" x={x + 41.5} y={top + 46} />
        </g>
      </g>
    </g>
  );
};

// What lies above a footprint's two near edges: a building rising through its own footprint is seen
// only there, so it comes up out of the ground whole, its roof first, and nothing of it shows before.
const aboveFootprint = (plot) => {
  const [lx, ly] = at(plot.gx + INSET, plot.gy + INSET + FOOT);
  const [nx, ny] = at(plot.gx + INSET + FOOT, plot.gy + INSET + FOOT);
  const [rx, ry] = at(plot.gx + INSET + FOOT, plot.gy + INSET);
  return points([[lx - 0.5, ly], [nx, ny], [rx + 0.5, ry], [rx + 0.5, -40], [lx - 0.5, -40]]);
};
// How far below ground a building starts: its height, and its roof's depth on the screen.
const BURIED = 2 * FOOT * DOWN + 2;

const Rise = ({ still }) => {
  const cut = `oh-cities-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg aria-hidden="true" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 240">
      {!still && (
        <defs>
          {PLOTS.map((plot, k) => <clipPath id={`${cut}-${k}`} key={k}><polygon points={aboveFootprint(plot)} /></clipPath>)}
        </defs>
      )}
      <Ground still={still} />
      {PLOTS.map((plot, k) => (
        <g clipPath={still ? undefined : `url(#${cut}-${k})`} key={`${plot.gx}-${plot.gy}`}>
          <g style={{ "--oh-cities-depth": `${plot.height + BURIED}px`, ...motion(still, "ohCitiesRise", 900, RISE_FROM_MS + plot.year * YEAR_MS + (plot.seed % 5) * 70, "cubic-bezier(0.25, 0.9, 0.3, 1)") }}>
            <Building height={plot.height} plot={plot} shades={TINTS[plot.country]} />
          </g>
        </g>
      ))}
      <Crane plot={{ gx: 6.6, gy: 4.6 }} still={still} />
      {/* The year, turning over as each year's buildings rise: each covers the one before. */}
      <text fill={CITIES_STONE} fontFamily={CITIES_FACE} fontSize="10" letterSpacing="3" opacity="0.6" x={YEAR_X + 2} y="186">YEAR</text>
      {YEARS.map((year, k) => (
        <g key={year} style={motion(still, "ohUpdFade", 240, RISE_FROM_MS + k * YEAR_MS, "linear")}>
          <rect fill={CITIES_GROUND} height="36" width="86" x={YEAR_X} y="190" />
          <text fill={k === YEARS.length - 1 ? CITIES_TERRACOTTA : CITIES_STONE} fontFamily={CITIES_FACE} fontSize="28" fontWeight="700" x={YEAR_X + 2} y="218">{year}</text>
        </g>
      ))}
    </svg>
  );
};

const Ruins = ({ still }) => {
  const broken = PLOTS.filter((plot) => plot.broken);
  const hits = [broken[2], broken[Math.floor(broken.length / 2)], broken[broken.length - 3]].filter(Boolean);
  return (
    <svg aria-hidden="true" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 240">
      <Ground still={still} />
      {PLOTS.map((plot) => {
        const [x, y] = at(plot.gx + 0.5, plot.gy + 0.9);
        return (
          <g key={`${plot.gx}-${plot.gy}`}>
            {plot.broken ? (
              <>
                <Building height={Math.max(8, Math.round(plot.height * 0.35))} jagged plot={plot} shades={BROKEN} />
                {/* Rubble at its foot. */}
                {[-9, -2, 5, 11].map((dx, k) => (
                  <polygon fill={k % 2 ? SOOT : SOOT_DARK} key={dx} points={points([[x + dx, y], [x + dx + 5, y - 2.5], [x + dx + 9, y], [x + dx + 4, y + 2]])} />
                ))}
              </>
            ) : (
              <Building height={plot.height} plot={plot} shades={TINTS[plot.country]} />
            )}
          </g>
        );
      })}
      {/* Smoke rising off the rubble. */}
      {broken.filter((_, k) => k % 2 === 0).slice(0, 12).map((plot, k) => {
        const [x, y] = at(plot.gx + 0.5, plot.gy + 0.5, Math.round(plot.height * 0.35));
        return <circle cx={x} cy={y} fill={BROKEN[0]} key={`u${k}`} opacity={still ? 0.35 : undefined} r="8" style={forever(still, "ohCitiesDust", 3600 + (k % 3) * 500, k * 450)} />;
      })}
      {/* Strikes coming down now and then, each where a building broke. */}
      {hits.map((plot, k) => {
        const [x, y] = at(plot.gx + 0.5, plot.gy + 0.5, Math.round(plot.height * 0.35));
        return (
          <g key={`h${k}`}>
            {!still && <line stroke={CITIES_STONE} strokeLinecap="round" strokeWidth="2" style={forever(still, "ohCitiesStreak", 5400, 900 + k * 1800, "cubic-bezier(0.5, 0, 1, 1)")} x1={x - 14} x2={x} y1={y - 26} y2={y} />}
            <circle cx={x} cy={y} fill={CITIES_TERRACOTTA} opacity={still ? 0 : undefined} r="10" style={forever(still, "ohCitiesFlash", 5400, 900 + k * 1800, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />
          </g>
        );
      })}
      {/* And the rebuilding already begun. */}
      <Crane plot={{ gx: broken[1]?.gx ?? 2, gy: broken[1]?.gy ?? 3 }} still={still} />
    </svg>
  );
};

const Cities3D = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  const ruins = banner.scene === "ruins";
  return (
    <Plate surface={{ background: CITIES_GROUND, border: "1px solid rgba(231,220,200,0.2)", borderRadius: "4px" }}>
      <Brackets colour={CITIES_TERRACOTTA} inset="0.7rem" length="1.6rem" thickness={1.5} />
      <Reveal delay={150} style={{ borderBottom: `3px solid ${CITIES_TERRACOTTA}`, height: narrow ? "11rem" : "clamp(12rem, 26vw, 16.5rem)", overflow: "hidden", position: "relative" }}>
        {ruins ? <Ruins still={still} /> : <Rise still={still} />}
      </Reveal>
      <div style={{ padding: narrow ? "1.2rem 1.1rem 1.3rem" : "1.5rem 2rem 1.7rem" }}>
        <Reveal delay={300}>
          <div style={{ color: CITIES_TERRACOTTA, fontFamily: CITIES_FACE, fontSize: "0.8rem", letterSpacing: "0.22em", textTransform: "uppercase" }}>
            Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
          </div>
          <div style={{ color: CITIES_STONE, fontFamily: CITIES_FACE, fontSize: narrow ? "2.1rem" : "clamp(2.3rem, 6vw, 3.3rem)", fontWeight: 700, letterSpacing: "0.04em", lineHeight: 1.04, marginTop: "0.2rem", textTransform: "uppercase", ...motion(still, "ohUpdFade", 500, 380) }}>{banner.title}</div>
          {banner.subtitle && <div style={{ color: CITIES_TERRACOTTA, fontFamily: CITIES_FACE, fontSize: "1.05rem", letterSpacing: "0.05em", marginTop: "0.25rem" }}>{banner.subtitle}</div>}
        </Reveal>
        {banner.lead && (
          <Reveal delay={420}>
            <p style={{ color: CITIES_STONE_SOFT, fontSize: "1rem", lineHeight: 1.6, margin: "0.9rem 0 0" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={CITIES_STONE}>
          <span style={{ color: CITIES_TERRACOTTA, display: "inline-flex" }}>{(ruins ? ICONS.wall : ICONS.map)(18)}</span>
        </Rule>
        <FeatureCards
          accent={CITIES_TERRACOTTA}
          card={{ background: "rgba(231,220,200,0.05)", border: "1px solid rgba(231,220,200,0.16)", borderRadius: "3px" }}
          delay={520}
          font={CITIES_FACE}
          sections={banner.sections ?? []}
          soft={CITIES_STONE_SOFT}
        />
      </div>
    </Plate>
  );
};

export default Cities3D;
