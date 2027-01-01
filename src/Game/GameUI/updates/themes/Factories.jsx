/*! Open Historia — the harbour at the change of shift. AGPL-3.0-or-later. */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { AMBER, INK, IVORY, TIDE } from "./factoriesChrome.js";

function Harbour({ still }) {
  const copper = "#c46e42", teal = "#347578";
  return <svg className="oh-upd-svg" viewBox="0 0 332 185" aria-hidden="true" style={{ width:"100%", display:"block" }}>
    <circle cx="158" cy="90" r="77" fill="none" stroke="#416468" strokeDasharray="2 5" />
    <circle cx="158" cy="90" r="68" fill={AMBER} />
    <path d="M92 76h132M89 87h138M91 96h134M91 105h134M99 117h118" stroke="#ea8749" strokeWidth="3" />
    <g fill="#295157">
      <path d="M17 139V97h11V82h8v15h9v-9h27v18h36V93h12V82h13v13h14v-7h25v27h41V90h8V76h4v11h12v19h20v-9h17v26h31v17z" />
      {[31, 55, 78].map((x,i) => <g key={x} transform={`translate(${x} ${i*9})`}>
        <rect x="0" y="41" width="12" height="62" fill={copper} />
        <path d="M0 49h12M0 59h12" stroke={IVORY} strokeWidth="4" />
        <path d="M-1 40h14" stroke={INK} strokeWidth="3" />
        <path d="M5 34C-2 17 21 29 10 5C28 25 8 21 14 35" fill="#709798"
          style={forever(still, "ohUpdSway", 3450, -670*i)} />
      </g>)}
    </g>
    <path d="M11 103l44-23v23l45-23v23l44-23v61H11z" fill="#22464a" stroke={INK} strokeWidth="3" />
    <path d="M7 103l49-25M53 103l48-25M98 103l47-25" stroke={TIDE} strokeWidth="3" />
    {[0,1,2].map(n => <g key={n} transform={`translate(${19+44*n} 108)`}>
      <path d="M0 4h31M0 15h31" strokeWidth="7" stroke={IVORY} strokeDasharray="8 3"
        style={motion(still,"ohUpdFade",420,180+n*130)} />
      <rect y="23" width="31" height="10" fill={INK} />
    </g>)}
    <path d="M7 137h178v12H7" fill="#43706c" />
    <path d="M5 138h180" stroke={TIDE} strokeWidth="3" />
    <g fill="none" strokeLinejoin="round">
      <path d="M146 137l24-97 22 97m-38-31 31 16-28 1 24-19-20-15 17-11-12-10 8-11m-49-16 38-25 46 25"
        stroke={INK} strokeWidth="6" />
      <path d="M145 137l22-97 23 97m-34-38 28 24h-35l29-40-15-16 10-10M121 41l42-27 56 26"
        stroke={copper} strokeWidth="3" />
      <path d="M120 43h127V33H120zm4-9 12 9 10-9 11 9 10-9 11 9 11-9 10 9 11-9 10 9 11-9 9 9"
        stroke={IVORY} strokeWidth="2" fill={INK} />
      <path d="M120 46h24v10h-24zM172 45h16v13h-16z" fill={copper} stroke={INK} strokeWidth="2" />
      <path d="M177 49h7v4h-7z" fill={TIDE} />
      <g transform="translate(222 45)">
        <g style={forever(still,"ohUpdSway",5200)}>
          <path d="M0 0v30l-16 9M0 30l16 9" stroke={INK} strokeWidth="2" />
          <rect x="-18" y="39" width="36" height="18" fill={copper} stroke={INK} strokeWidth="2" />
          <path d="M-13 48h28" stroke={AMBER} strokeDasharray="2 4" strokeWidth="12" />
        </g>
      </g>
    </g>
    <g transform="translate(193 155)">
      <path d="M-15-26h54v-9h49v-8h32l-21 39H5z" fill="#16292f" stroke={TIDE} strokeWidth="2" />
      <path d="M-1-12h106l-5 8H5z" fill={copper} />
      <path d="M64-36v-28h29v14h-6v14m-33-1v-18h7v18" fill={IVORY} />
      <path d="M70-58h21" stroke={INK} strokeWidth="5" strokeDasharray="5 2" />
      <path d="M77-64v-29m-8 9h16" stroke={IVORY} strokeWidth="2" />
      <path d="M79-95l18 5-18 6" fill={AMBER} />
      <path d="M9-20h78" stroke={IVORY} strokeWidth="3" strokeDasharray="3 7" />
    </g>
    <path d="M8 152h313l-21 12H30z" fill={teal} />
    {[0,1,2].map(i => <g key={i} style={{ "--oh-upd-from":"-5px", "--oh-upd-to":"5px",
      ...forever(still,"ohUpdDrift",3200+i*500,0,"ease-in-out"), animationDirection:"alternate" }}>
      <path d={`M${18+i*24} ${157+i*9}h${291-i*52}`} stroke={i === 1 ? AMBER : TIDE} strokeWidth="2.5"
        strokeDasharray="10 10 20 9 35 6" />
    </g>)}
    <g transform="translate(77 31) rotate(-12)">
      <g style={{ "--oh-upd-from":"-14px", "--oh-upd-to":"18px",
        ...forever(still,"ohUpdDrift",5900,0,"ease-in-out"), animationDirection:"alternate" }}>
        <path d="M-27 2l12-1m-21 5h17" stroke={TIDE} strokeWidth="1.5" />
        <path d="M-10 3l-5-13h6l6 8h13l-9-13h6l16 13h8q10 3 3 6H21L5 16H0l9-12z" fill={IVORY} stroke={INK} strokeWidth="1.4" />
      </g>
    </g>
  </svg>;
}

export default function Factories({ banner, update }) {
  const still = useStill();
  const narrow = useNarrow();
  return <Plate surface={{ background:INK, border:"1px solid #457d78", borderRadius:8 }}>
    <Brackets colour={AMBER} />
    <div style={{ padding:"clamp(1.25rem,3.8vw,2.2rem)", overflowWrap:"anywhere" }}>
      <Reveal delay={90} style={{ display:"flex", flexWrap:"wrap", gap:".6rem 1rem", alignItems:"center" }}>
        <div style={{ flex:"1.35 1 16rem" }}>
          <div style={{ color:TIDE, fontWeight:750, letterSpacing:".09em", fontSize:".77rem" }}>{noticeDate(update.date)}</div>
          <div style={{ color:IVORY, margin:".45rem 0", fontSize:"clamp(1.6rem,4.2vw,2.6rem)", lineHeight:1.13, fontWeight:850 }}>{banner.title}</div>
          <div style={{ color:"#dbf2ed", fontSize:".98rem", lineHeight:1.45 }}>{banner.lead}</div>
        </div>
        <div style={{ flex:"1 1 13rem", maxWidth:narrow ? "13rem" : "20rem", marginInline:"auto" }}>
          <Harbour still={still} />
        </div>
      </Reveal>
      <Rule colour="#507b79" margin=".8rem 0" />
      <FeatureCards accent={AMBER} soft="#def1eb" caps={false} delay={270} card={{ background:"#1b3d42" }}
        sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 13rem), 1fr))" />
    </div>
  </Plate>;
}
