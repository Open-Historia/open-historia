/*! Open Historia — Industry and continuous time. AGPL-3.0-or-later. */
import React from "react";
import { FeatureCards, Plate, Reveal, forever, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { INK, COPPER } from "./industryChrome.js";

const CREAM = "#ffebbf";
const MINT = "#9cd6c7";
const LIGHT = "#d2e7dc";
const PANEL = "#19363e";

// i18n-ignore: vector silhouettes, the only lettering is the translated banner below.
function Turbine({ still, x, y, scale, delay }) {
  return <g transform={translate(x, y) + " scale(" + scale + ")"}>
    <path d="M-1 0L-4 110H4L1 0Z" fill={MINT} />
    <g style={forever(still, "ohUpdSpin", 10200, delay)}>
      {[0, 120, 240].map(a => <path key={a} transform={"rotate(" + a + ")"} d="M-1 0L-5 -12L-1 -57L2 -15L1 0Z" fill={CREAM} />)}
      <circle r="3.5" fill={COPPER} stroke={INK} />
    </g>
  </g>;
}
const translate = (x, y) => "translate(" + x + " " + y + ")";

function Works({ still, narrow }) {
  return (
    <svg viewBox="0 0 400 235" aria-hidden="true" data-no-translate="" style={{ width: "100%", height: narrow ? 124 : "auto", display: "block" }}>
      <style>{"@keyframes ohIndustryFreight{from{transform:translateX(-270px)}to{transform:translateX(415px)}}"}</style>
      <rect x="4" y="12" width="392" height="206" fill="#204953" rx="8" />
      <circle cx="156" cy="106" r="79" fill="#d8844d" />
      <circle cx="156" cy="106" r="72" fill={COPPER} />
      {Array.from({ length: 12 }, (_, i) => <path key={i} d="M156 39v9" stroke="#ad633f" strokeWidth="2" transform={"rotate(" + i * 30 + " 156 106)"} />)}
      <g transform="translate(156 106)">
        <path d="M0 5V-39" stroke={INK} strokeWidth="5" transform="rotate(58)" />
        <path d="M0 8V-55" stroke={INK} strokeWidth="2.5" style={forever(still, "ohUpdSpin", 60000, -35000)} />
        <circle r="4.3" fill={INK} />
      </g>
      <path d="M4 139L71 101L92 120L150 143L255 85L293 113L359 73L396 99V213H4Z" fill="#337078" />
      <path d="M4 156L98 129L182 148L266 116L376 143L396 138V211H4Z" fill={PANEL} />
      <Turbine x={332} y={77} scale={1.04} still={still} delay={-1200} />
      <Turbine x={258} y={85} scale={.65} still={still} delay={-2400} />
      <Turbine x={379} y={127} scale={.36} still={still} delay={-6400} />
      <g fill="#0c2530" stroke={MINT} strokeWidth="1.5">
        <path d="M33 176L36 66H49L53 176M72 172L74 92H85L87 172" />
        <path d="M24 173V124L76 144V124L124 144V124L171 144V173Z" />
        <path d="M187 177V134Q213 109 239 134V177M250 177V145Q270 130 290 145V177" />
        <path d="M187 138H239M250 148H290M37 78H48M74 103H86M187 155H239" />
      </g>
      {Array.from({ length: 9 }, (_, i) => <rect key={i} x={33 + i * 15} y="150" width="9" height="11" fill={i % 3 === 0 ? MINT : COPPER} />)}
      <path d="M4 173H396V211H4Z" fill={INK} />
      <path d="M4 205H396M4 211H396" stroke="#719891" strokeWidth="2" />
      <svg x="4" y="178" width="392" height="32" overflow="hidden">
        <g style={still ? { transform: "translateX(92px)" } : forever(false, "ohIndustryFreight", 13200, -7300)}>
          {[0, 62, 124, 186].map(x => <g key={x} transform={translate(x, 0)}>
            {x < 186 ? <rect width="57" y="2" height="18" rx="2" fill={x === 62 ? "#b95836" : "#438586"} /> :
              <path d="M0 20V4H23V0H39L55 15V20Z" fill={COPPER} />}
            {x < 186 ? [6, 15, 24, 33, 42, 51].map(at => <path key={at} d={"M" + at + " 5v12"} stroke={CREAM} opacity=".45" />) :
              <path d="M26 3H38L46 10H26Z" fill={INK} />}
            <path d="M0 21H61" stroke={MINT} strokeWidth="2" />
            <circle cx="12" cy="24" r="3" fill={CREAM} />
            <circle cx="44" cy="24" r="3" fill={CREAM} />
          </g>)}
        </g>
      </svg>
    </svg>
  );
}

export default function Industry({ banner, update }) {
  const narrow = useNarrow(710);
  const still = useStill();
  return <Plate surface={{ background: INK, border: "1px solid #74a299" }}>
    <div style={{ border: "1px solid #3e6c6d", borderRadius: "6px", margin: 5, padding: narrow ? ".65rem" : "1.35rem" }}>
      <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", alignItems: "center", gap: narrow ? ".5rem" : "1.4rem", paddingBottom: "1rem" }}>
        <Reveal delay={90} style={{ width: narrow ? "100%" : "42%", flexShrink: 0 }}>
          <Works narrow={narrow} still={still} />
        </Reveal>
        <Reveal delay={170} style={{ textAlign: narrow ? "center" : "start", minWidth: 0 }}>
          <div style={{ color: COPPER, fontWeight: 700, fontSize: ".8rem", letterSpacing: ".1em" }}>{noticeDate(update.date)}</div>
          <div style={{ color: CREAM, font: narrow ? "bold 1.65rem/1.1 Georgia,serif" : "bold clamp(2rem,4vw,3rem)/1.08 Georgia,serif", margin: ".45rem 0", overflowWrap: "anywhere", textWrap: "balance" }}>{banner.title}</div>
          <div style={{ color: LIGHT, fontSize: narrow ? ".87rem" : "1rem", lineHeight: 1.45 }}>{banner.lead}</div>
        </Reveal>
      </div>
      <FeatureCards accent={COPPER} soft={LIGHT} delay={290} caps={false} columns={narrow ? "1fr" : "repeat(3,minmax(0,1fr))"}
        card={{ background: PANEL, border: "1px solid #437271", borderRadius: "6px" }} sections={banner.sections} />
    </div>
  </Plate>;
}
