/*! Open Historia — the relief emblem. AGPL-3.0-or-later. */
import React from "react";
import { FeatureCards, Plate, Reveal, Rule, motion, noticeDate, useStill } from "../updateKit.jsx";
import { INK, MINT, PAPER } from "./reliefChrome.js";

function Globe({ still }) {
  return <svg viewBox="-145 -82 290 164" aria-hidden="true" style={{ width: "100%", display: "block" }}>
    <g fill="none" stroke="#487977" strokeWidth="1">
      {[-1, 1].map(side => <g key={side} transform={`scale(${side} 1)`}>
        <path d="M75 0h67M84-8h42M84 8h42M95-16h18M95 16h18" />
        <path d="M108 -42l2 7 6 2-6 2-2 7-2-7-6-2 6-2z" stroke={PAPER} fill={PAPER} />
      </g>)}
      <circle r="71" strokeDasharray="1 4" stroke={MINT} />
      <circle r="59" stroke={MINT} fill="#15393d" />
      <ellipse rx="39" ry="59" />
      <ellipse rx="16" ry="59" />
      <path d="M-59 0H59M-54-23Q0-8 54-23M-40-43Q0-29 40-43M-54 23Q0 8 54 23M-40 43Q0 29 40 43" />
      <circle r="64" strokeWidth="2" stroke="#80c4b8" strokeDasharray="404"
        style={{ "--oh-upd-length": 404, ...motion(still, "ohUpdDraw", 1120, 170) }} />
    </g>
    <g style={motion(still, "ohUpdRise", 700, 470)} strokeLinejoin="round">
      <path d="M-28 10Q-34-12-43-25Q-16-16-5 5L-9 12Z" fill="#c6d9cd" />
      <path d="M-46 32l18-20Q-11 13-6 10Q-27-7-24-42Q-8-20 6-16Q14-13 17-5
        Q21-18 29-19Q37-20 41-13L53-11L40-7Q33 18 2 22L-15 32L-12 23Z" fill={PAPER} stroke={INK} strokeWidth="2" />
      <circle cx="33" cy="-13" r="1.8" fill={INK} />
      <path d="M-17-24Q-7-7 6-7M-13-10Q-4 0 5 0" fill="none" stroke="#9c8b69" strokeWidth="1.6" />
    </g>
    {[-1, 1].map(side => <g key={side} transform={`scale(${side} 1)`}>
      <path d="M3 78Q-79 74-88-32" stroke={MINT} strokeWidth="2" fill="none" strokeDasharray="167"
        style={{ "--oh-upd-length": 167, ...motion(still, "ohUpdDraw", 750, 520) }} />
      {[-8, 8, 24, 40, 56].map((deg, i) => <g key={deg} transform={`rotate(${-deg}) translate(-84 0)`}>
        <path d="M0 0Q-16-3-18-22Q-3-17 0 0M0 0Q-3-16 9-22Q13-8 0 0" fill={MINT}
          style={motion(still, "ohUpdFade", 350, 1250 - i * 120)} />
      </g>)}
    </g>)}
  </svg>;
}

export default function Relief({ banner, update }) {
  const still = useStill();
  return <Plate surface={{ background: INK, borderRadius: 9, border: "1px solid #618882" }}>
    <div style={{ padding: "clamp(1.05rem,3.8vw,2.1rem)", overflowWrap: "anywhere" }}>
      <Reveal delay={90} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".55rem 1rem" }}>
        <div style={{ flex: "2 1 16rem" }}>
          <div style={{ color: MINT, fontSize: ".76rem", fontWeight: 700, letterSpacing: ".1em" }}>{noticeDate(update.date)}</div>
          <div style={{ color: PAPER, fontSize: "clamp(1.6rem,4.2vw,2.6rem)", fontWeight: 850, lineHeight: 1.12, margin: ".45rem 0" }}>{banner.title}</div>
          <div style={{ color: "#dae9e4", lineHeight: 1.5, fontSize: ".94rem" }}>{banner.lead}</div>
        </div>
        <div style={{ flex: "1.25 1 12rem", maxWidth: "clamp(12rem,35vw,17rem)", marginInline: "auto" }}>
          <Globe still={still} />
        </div>
      </Reveal>
      <Rule colour="#527475" margin=".85rem 0" />
      <FeatureCards accent={MINT} delay={300} soft="#dbe8e6" caps={false} card={{ background: "#1d383a" }}
        sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 12rem), 1fr))" />
    </div>
  </Plate>;
}
