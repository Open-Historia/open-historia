/*! Open Historia — the command map. AGPL-3.0-or-later. */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, Rule, noticeDate, useStill, forever, motion } from "../updateKit.jsx";
import { MINT, BRASS } from "./patrolsChrome.js";

const Chart = ({ still }) => <svg aria-hidden="true" viewBox="0 0 310 144" style={{ width: "100%", display: "block" }}>
  <g fill="#29554f" stroke="#67948a" strokeLinejoin="round">
    <path d="M1 4h124l-13 12 3 21-16 5-10-13-14 3-2 17-28 15-12-5-7 12L1 81Z"/>
    <path d="M2 122l24-11 38 3 13-13 13 3 17 20 24 6 6 11H2Z"/>
    <path d="M309 56l-26 8-7 18-21 7 3 14-30 20-8 18h89Z"/>
    <path d="M126 93l15-11 9 1 4 7-14 12-10-3Z"/>
  </g>
  <g stroke="#86cdb7" strokeWidth=".6" opacity=".28" fill="none">
    {Array.from({ length: 10 }, (_,i) => <path key={i} d={"M"+(19+30*i)+" 3v138"}/>)}
    {Array.from({ length: 5 }, (_,i) => <path key={i} d={"M2 "+(12+30*i)+"h306"}/>)}
  </g>
  <g fill="none" stroke={BRASS} strokeWidth=".8" opacity=".58">
    <circle cx="185" cy="63" r="52" strokeDasharray="1 3" strokeWidth="3" />
    <circle cx="185" cy="63" r="39" /><circle cx="185" cy="63" r="25" />
    <path d="M125 63h120M185 4v118" />
    <path d="M185 63l46-25-10-12Z" fill={MINT} stroke={MINT} style={{
      ...forever(still, "ohUpdSpin", 8000), transformOrigin: "185px 63px" }} />
  </g>
  <path d="M34 99C74 109 88 61 131 68S199 102 241 58" fill="none" stroke={BRASS} strokeWidth="2"
    strokeDasharray="260" style={{ "--oh-upd-length": 260, ...motion(still, "ohUpdDraw", 1700, 360) }}/>
  <g transform="translate(245 54) rotate(37)">
    <path d="M0-19Q3-17 3-6L17 4v3L3 4l-1 9 5 4v2l-7-2-7 2v-2l5-4-1-9-14 3V4L-3-6Q-3-17 0-19" fill="#fcf1d3" stroke="#122327" strokeWidth="1.2"/>
  </g>
  <g transform="translate(87 85) rotate(-23)">
    <path d="M-39-5L-18-3M-37 5L-18 3" stroke={MINT} strokeWidth="1" strokeDasharray="3 2" />
    <path d="M-20-4L7-5 24 0 7 5-20 4Z" fill={MINT} stroke="#051e1a" strokeWidth="2"/>
    <rect x="-9" y="-2.5" width="13" height="5" rx="1" fill="#1e5652" />
  </g>
  <g transform="translate(124 47)" style={forever(still, "ohUpdPulse", 2300)}>
    <circle r="8" fill="none" stroke="#f59d7e" /><circle r="3" fill="#ffb497"/>
  </g>
</svg>;

export default function Patrols({ banner, update }) {
  const still = useStill();
  return <Plate surface={{ background: "#11272b", border: "1px solid #547870" }}>
    <Brackets colour={BRASS} length="1.45rem" thickness={1.5} />
    <div style={{ padding: "clamp(1.7rem,4vw,2.4rem)", overflowWrap: "anywhere" }}>
      <Reveal delay={90} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".65rem 1.25rem" }}>
        <div style={{ flex: "2 1 16rem" }}>
          <div style={{ color: BRASS, fontSize: ".76rem", fontWeight: 700, letterSpacing: ".12em" }}>{noticeDate(update.date)}</div>
          <div style={{ color: "#f8f6e8", fontSize: "clamp(1.65rem,4.4vw,2.75rem)", fontWeight: 850, lineHeight: 1.12, margin: ".4rem 0" }}>{banner.title}</div>
          <div style={{ color: "#c5e1d8", lineHeight: 1.5, fontSize: ".91rem" }}>{banner.lead}</div>
        </div>
        <div style={{ flex: "1.5 1 14rem", maxWidth: "21rem", marginInline: "auto" }}><Chart still={still} /></div>
      </Reveal>
      <Rule colour="#527670" margin="1rem 0" />
      <FeatureCards accent={MINT} delay={270} soft="#d1e4dc" caps={false} card={{ background: "#193637" }}
        sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 12.2rem), 1fr))" />
    </div>
  </Plate>;
}
