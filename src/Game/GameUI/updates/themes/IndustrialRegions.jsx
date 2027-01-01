/*! Open Historia — a folded map of manufacturing districts. AGPL-3.0-or-later. */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { SEA, LAND, PAPER, PIN } from "./industrialRegionsChrome.js";

function Districts({ still }) {
  return <svg className="oh-upd-svg" viewBox="0 0 310 184" aria-hidden="true" style={{ width: "100%", display: "block" }}>
    <g fill="none" stroke="#396074">
      <path d="M17 51H297M17 86H297M17 121H297M17 156H297M50 21V169M105 21V169M160 21V169M215 21V169M270 21V169"
        strokeDasharray="2 4" />
      <circle cx="158" cy="93" r="88" />
    </g>
    <g strokeLinejoin="round" strokeWidth="3" stroke={PAPER}>
      <path d="M17 62 104 33 202 63 283 35 296 139 209 171 105 145 24 174Z" fill="#255775" />
      <path d="M17 62 104 33 105 145 24 174Z" fill="#548d76" />
      <path d="M104 33 202 63 209 171 105 145Z" fill="#397f74" />
      <path d="M202 63 283 35 288 74 260 107 231 111 221 132 207 131Z" fill="#6fb699" />
    </g>
    <g fill="none" stroke={SEA} strokeWidth="1.7">
      <path d="m20 87 29 9 13-27 21 3 19-16M25 153l29-21 27 3 23-22m-50 19L49 96M108 127l18-20 1-41-20-10M127 66l43 9 21-14m-21 14 8 44 26 6m-26-6-52-12m52 12-36 33M239 52l5 39-39 9m39-9 16 15" />
    </g>
    <path d="M127 66l43 9 8 44-52-12Z" stroke={PAPER} strokeWidth="2" fill="#eabc67" />
    <path d="M48 124 Q76 86 110 101T185 102L254 73" fill="none" stroke={SEA} strokeWidth="6" />
    <path d="M48 124 Q76 86 110 101T185 102L254 73" fill="none" stroke={PAPER} strokeWidth="2" strokeDasharray="5 6" />
    {[48, 254].map((x, i) => <g key={x} transform={"translate(" + x + " " + (i ? 73 : 124) + ")"}>
      <circle r="13" fill="none" stroke={PAPER} strokeWidth="1.5" style={forever(still, "ohUpdRing", 3400, i * 1200)} />
      <circle r="6" fill={PIN} stroke={SEA} strokeWidth="3" />
    </g>)}
    <ellipse cx="153" cy="97" rx="13" ry="5" fill="#926442" />
    <g transform="translate(153 95)">
      <g style={motion(still, "ohUpdRise", 730, 190)}>
        <path d="M0 0C-9-13-34-36-34-55a34 34 0 0 1 68 0C34-35 8-12 0 0Z" fill={PIN} stroke={SEA} strokeWidth="3" />
        <circle cy="-55" r="26" fill={SEA} />
        <path d="M-17-44v-19l11 6v-8l13 7 2-12h6l2 26Z" fill={PAPER} />
        <path d="M-12-50h24" stroke={SEA} strokeWidth="5" strokeDasharray="5 3" />
      </g>
    </g>
    <g stroke={PAPER} strokeWidth="2" fill="none" strokeLinecap="round" style={forever(still, "ohUpdPulse", 4200)}>
      <path d="M255 127l5 2 6-2 5 2 5-2m-27 8 5 2 6-2 5 2 6-2M60 13v13m-7-6h14m155 1v13m-7-6h14" />
    </g>
  </svg>;
}

export default function IndustrialRegions({ banner, update }) {
  const still = useStill(), narrow = useNarrow();
  return <Plate surface={{ background: SEA, border: "1px solid #659897", borderRadius: 9 }}>
    <Brackets colour={LAND} />
    <div style={{ padding: "clamp(1.25rem,3.8vw,2.2rem)", overflowWrap: "anywhere" }}>
      <Reveal delay={90} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".55rem 1rem" }}>
        <div style={{ flex: "1.25 1 16rem" }}>
          <div style={{ color: LAND, fontSize: ".8rem", letterSpacing: ".07em", fontWeight: 720 }}>{noticeDate(update.date)}</div>
          <div style={{ color: PAPER, fontSize: "clamp(1.65rem,4.2vw,2.8rem)", lineHeight: 1.08, fontWeight: 850, marginBlock: ".5rem" }}>{banner.title}</div>
          <div style={{ color: "#e1eee9", fontSize: ".98rem", lineHeight: 1.45 }}>{banner.lead}</div>
        </div>
        <div style={{ flex: "1 1 13rem", maxWidth: narrow ? "12rem" : "19rem", marginInline: "auto" }}>
          <Districts still={still} />
        </div>
      </Reveal>
      <Rule colour="#527684" margin=".8rem 0" />
      <FeatureCards accent={PIN} soft="#def1eb" caps={false} delay={270} card={{ background: "#1d4050" }}
        sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 13rem), 1fr))" />
    </div>
  </Plate>;
}
