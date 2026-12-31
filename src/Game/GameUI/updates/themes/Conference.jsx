/*! Open Historia — seats at the peace conference. AGPL-3.0-or-later. */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, Rule, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { BRASS, LINEN, MINT, SLATE } from "./conferenceChrome.js";

const anchored = { transformOrigin: "0 0", transformBox: "view-box" };

function Table({ still }) {
  // A pair of delegations sit across a folded survey. The ink dries
  // before the pennants take their places.
  const mark = (x, y, colour, delay) => <g transform={`translate(${x} ${y})`}>
    <g style={motion(still, "ohUpdRise", 410, delay)}>
      <ellipse cx="1" cy="1" rx="8" ry="3" fill="#584e30" opacity=".55" />
      <ellipse rx="5" ry="2.5" fill="#e1af5f" stroke="#48321e" />
      <path d="M0 0V-34" stroke="#4a3723" strokeWidth="2" />
      <path d="M1 -32L27 -27 20 -21 27 -16 1 -19Z" fill={colour} stroke="#493522" />
      <path d="M4 -29L6 -28V-20L4 -21Z" fill="#fff6d8" />
      <circle cy="-34" r="2.4" fill={BRASS} stroke="#573e26" />
    </g>
  </g>;
  return <svg className="oh-upd-svg" viewBox="0 0 344 216" aria-hidden="true" style={{ width: "100%", display: "block" }}>
    <g fill="#0c1926" stroke="#486171">
      <path d="M14 109H330M172 4V212M55 32L289 186M55 186L289 32" strokeDasharray="2 5" />
      <ellipse cx="172" cy="110" rx="156" ry="91" fill="none" strokeDasharray="3 5" />
    </g>
    {[84, 146, 208].map((x, i) => <g key={x}>
      {[false, true].map(top => <g key={String(top)} style={anchored} transform={`translate(${x} ${top ? 4 : 212}) scale(1 ${top ? 1 : -1})`}>
        <rect x="3" y="2" width="46" height="31" rx="8" fill="#493229" stroke="#be874e" />
        <rect x="8" y="6" width="36" height="24" rx="5" fill={top ? "#537c79" : "#805044"} />
        <path d="M14 9H38M14 12H38" stroke={BRASS} opacity={i === 1 ? .75 : .46} />
      </g>)}
    </g>)}
    <rect x="23" y="32" width="298" height="159" rx="69" fill="#0b1621" />
    <rect x="23" y="26" width="298" height="156" rx="68" fill="#8f5838" stroke="#e1aa67" strokeWidth="2" />
    <rect x="29" y="32" width="286" height="144" rx="62" fill="#483127" stroke="#ad7046" strokeWidth="2" />
    <rect x="36" y="39" width="272" height="130" rx="55" fill="#254341" stroke="#d4a36a" />
    <g style={anchored} transform="rotate(-5 166 106)" strokeLinejoin="round">
      <path d="M81 63L146 69 210 56 270 65V161L210 152 146 166 81 158Z" fill="#0b2627" />
      <path d="M76 58L141 64 205 51 265 60V156L205 147 141 161 76 153Z" fill="#eee2be" stroke="#fff4e0" />
      <path d="M141 64L205 51V147L141 161Z" fill="#d4c396" />
      <path d="M83 66L141 71 205 58 258 66V148L205 140 141 154 83 146Z" fill="#8ebabc" stroke="#94764f" />
      <g stroke="#6b6a4e" strokeWidth="1.3">
        <path d="M83 66L141 71 161 67 155 79 168 86 165 101 151 107 133 105 122 120 98 115 83 125Z" fill="#ddae67" />
        <path d="M161 67L205 58 258 66V123L241 112 231 115 219 101 203 107 189 98 175 107 165 101 168 86 155 79Z" fill="#87ab89" />
        <path d="M122 120L133 105 151 107 165 101 175 107 189 98 203 107 197 120 175 127 160 147 143 135 135 141Z" fill="#f3d9a1" />
        <path d="M85 99L109 106 120 95 133 105M141 71L120 95M189 98L181 77 207 65 228 80 219 101M228 80L254 86" fill="none" />
      </g>
      <path d="M141 65V159M205 52V146" stroke="#fff4dc" opacity=".45" />
      <path d="M96 115L122 120 133 105 151 107 165 101 175 107 189 98 203 107 219 101 231 115" fill="none"
        stroke="#934734" strokeWidth="2.4" strokeDasharray="180"
        style={{ "--oh-upd-length": 180, ...motion(still, "ohUpdDraw", 680, 250, "ease-in-out") }} />
      <circle cx="238" cy="133" r="10" stroke="#365d64" fill="none" />
      <path d="M238 119L241 131 250 133 241 135 238 146 235 135 226 133 235 131Z" fill={LINEN} stroke="#365d64" />
      {mark(113, 95, "#c97040", 650)}
      {mark(204, 88, "#286d68", 820)}
    </g>
    <g style={anchored} transform="translate(57 112) rotate(-19)">
      <rect x="-7" y="-13" width="17" height="26" fill={LINEN} />
      <path d="M-4 -9H6M-4 -5H6M-4 -1H2" stroke="#8e7148" />
      <circle cx="4" cy="7" r="3" fill="#ac5039" />
    </g>
    <g style={anchored} transform="rotate(18 280 109)">
      <path d="M277 81H284V131L280 141 277 131Z" fill="#142932" stroke={BRASS} />
      <path d="M277 93H284M277 126H284" stroke={BRASS} strokeWidth="3" />
    </g>
  </svg>;
}

export default function Conference({ banner, update }) {
  const narrow = useNarrow(), still = useStill();
  return <Plate surface={{ background: SLATE, border: "1px solid #7d978e", borderRadius: 5 }}>
    <Brackets colour={BRASS} />
    <div style={{ padding: "clamp(1.35rem,3.8vw,2.1rem)", color: LINEN, overflowWrap: "anywhere" }}>
      <Reveal delay={90} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".65rem 1rem" }}>
        <div style={{ flex: "1.18 1 15rem" }}>
          <div style={{ color: MINT, letterSpacing: ".07em", fontWeight: 700, fontSize: ".8rem" }}>{noticeDate(update.date)}</div>
          <div style={{ fontFamily: "Georgia, serif", fontSize: "clamp(1.75rem,4vw,2.75rem)", lineHeight: 1.06,
            marginBlock: ".5rem", fontWeight: 700 }}>{banner.title}</div>
          <div style={{ lineHeight: 1.45, fontSize: "1rem" }}>{banner.lead}</div>
        </div>
        <div style={{ flex: "1 1 14rem", maxWidth: narrow ? "13rem" : "22rem", marginInline: "auto" }}>
          <Table still={still} />
        </div>
      </Reveal>
      <Rule colour="#83958f" margin=".8rem 0" />
      <FeatureCards accent={BRASS} soft={LINEN} caps={false} delay={300} card={{ background: "#24394a" }}
        sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 14rem), 1fr))" />
    </div>
  </Plate>;
}
