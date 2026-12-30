/*! Open Historia — the service register. AGPL-3.0-or-later. */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, Rule, noticeDate, useStill, motion } from "../updateKit.jsx";
import { GOLD, PAPER, INK } from "./reservesChrome.js";

function Register({ still }) {
  return <svg viewBox="0 0 310 153" aria-hidden="true" style={{ width: "100%", display: "block" }}>
    <g fill="none" stroke="#688099" strokeWidth=".8" opacity=".7">
      {[16, 29, 42, 55, 68].map(r => <circle key={r} r={r} cx="73" cy="79" />)}
      <path d="M1 79h301M73 5v147M6 140L136 9M6 18l132 129" strokeDasharray="3 4" />
    </g>
    <g transform="translate(101 19) rotate(-5 88 60)" strokeLinejoin="round">
      <path d="M-9 10H61l9 8h122v111H-9z" fill="#996338" stroke="#080f18" strokeWidth="3" />
      <path d="M-3 -4h164l21 21v103H-3z" fill={PAPER} stroke="#bc9b61" strokeWidth="2" />
      <path d="M161-3V18h20" fill="#d2b37d" stroke="#8f704d" />
      <path d="M14 13h68M14 20h40" stroke={INK} strokeWidth="3.5" />
      <path d="M15 30h150M15 57h150M15 84h150M15 111h150M137 30v81" stroke="#b09a77" />
      {[0, 1, 2].map((n) => <g key={n} transform={"translate(26 " + (42 + n * 27) + ")"}>
        <circle cy="-3" r="4" fill="#315360" />
        <path d="M-7 8v-2q0-5 7-5t7 5v2z" fill="#315360" />
        <path d="M16-1h78M16 5h49" stroke="#756856" strokeWidth="2.6" />
        <rect x="118" y="-6" width="13" height="13" fill="none" stroke="#847d69" />
        <path d="M119 0l5 5 10-13" stroke="#1b6658" strokeWidth="3" fill="none" strokeLinecap="round"
          strokeDasharray="28" style={{ "--oh-upd-length": 28, ...motion(still, "ohUpdDraw", 410, 410 + n * 340) }} />
      </g>)}
    </g>
    <g transform="translate(69 72)" strokeLinejoin="round">
      <path d="M-29 17l-15 49 24-9 13 14 10-46 12 46 11-16 21 5-18-47" fill="#b55042" stroke="#532f29" strokeWidth="3" />
      <circle r="49" fill={GOLD} stroke="#070f18" strokeWidth="3" />
      <circle r="41" fill={INK} stroke="#986b3c" strokeWidth="2" />
      <path d="M-25-15l25-11 25 11v14q0 17-25 31Q-25 16-25-1z" fill="#345769" stroke={GOLD} strokeWidth="2.3" />
      <path d="M-16-3L0-12 16-3M-16 8L0-1 16 8" stroke={PAPER} strokeWidth="4" fill="none" />
    </g>
  </svg>;
}

export default function Reserves({ banner, update }) {
  const still = useStill();
  return <Plate surface={{ background: INK, border: "1px solid #658092", borderRadius: 7 }}>
    <Brackets colour={GOLD} length="1.45rem" thickness={2} />
    <div style={{ padding: "clamp(1.45rem,4vw,2.1rem)", overflowWrap: "anywhere" }}>
      <Reveal delay={90} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".65rem 1.1rem" }}>
        <div style={{ flex: "2 1 16rem" }}>
          <div style={{ color: GOLD, fontSize: ".76rem", fontWeight: 700, letterSpacing: ".12em" }}>{noticeDate(update.date)}</div>
          <div style={{ color: PAPER, fontSize: "clamp(1.65rem,4.4vw,2.7rem)", fontWeight: 850, lineHeight: 1.1, margin: ".45rem 0" }}>{banner.title}</div>
          <div style={{ color: "#d2e0eb", lineHeight: 1.5, fontSize: ".94rem" }}>{banner.lead}</div>
        </div>
        <div style={{ flex: "1.5 1 14rem", maxWidth: "19rem", marginInline: "auto" }}><Register still={still} /></div>
      </Reveal>
      <Rule colour="#6f8593" margin=".95rem 0" />
      <FeatureCards accent={GOLD} delay={270} soft="#d8e4ed" caps={false} card={{ background: "#1d3144" }}
        sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 12.2rem), 1fr))" />
    </div>
  </Plate>;
}
