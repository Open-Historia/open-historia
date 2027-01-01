/*! Open Historia — employment and strategic reserves. AGPL-3.0-or-later. */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useStill } from "../updateKit.jsx";
import { STEEL, BRASS, BONE, MOSS } from "./workforceChrome.js";

function Workshop({ still }) {
  return <svg viewBox="-156 -94 312 188" aria-hidden="true" style={{ width:"100%", display:"block" }}>
    <g stroke="#415f73" fill="none">
      {[-60,-30,0,30,60].map(y => <path key={y} d={`M-141 ${y}H141`} strokeDasharray="2 5" />)}
      {[-126,-96,96,126].map(x => <path key={x} d={`M${x} -62V67`} strokeDasharray="2 5" />)}
    </g>
    <circle r="77" fill="#163549" stroke={BRASS} strokeWidth="2" strokeDasharray="484"
      style={{ "--oh-upd-length":484, ...motion(still,"ohUpdDraw",1350,140) }} />
    <g style={forever(still, "ohUpdSpin", 56000)}>
      {Array.from({ length:24 }, (_, i) =>
        <rect key={i} x="-5" y="-75" width="10" height="13" rx="1" transform={`rotate(${i*15})`} fill="#567f92" />)}
      <circle r="62" fill="none" stroke="#567f92" strokeWidth="10" />
    </g>
    <circle r="51" fill={STEEL} stroke="#8eb5bf" />
    <g transform="translate(0 1)">
      <path d="M-39 17V-4L-18-15V-4L3-15V-4L24-15V17Z" fill={BRASS} />
      <path d="M-37 18H39M27 16L29-34H36L39 16" stroke={BONE} fill={BONE} strokeWidth="2" />
      {[-33,-17,-1,15].map((x,i) => <rect key={x} x={x} y="4" width="5" height="8" fill={STEEL}
        style={motion(still,"ohUpdFade",350,420+90*i)} />)}
      <g transform="translate(-32 26)" fill={MOSS}>
        <rect width="64" height="3" style={motion(still,"ohUpdGrow",900,460)} />
        <rect x="10" y="7" width="44" height="3" style={motion(still,"ohUpdGrow",900,590)} />
      </g>
    </g>
    {[-1,1].map(side => <g key={side} transform={`scale(${side} 1)`}>
      <path d="M58 67Q121 42 122-42" fill="none" stroke={MOSS} strokeWidth="3" />
      {[[83,51,48],[99,36,33],[110,18,23],[117,-3,13],[121,-25,2]].map(([x,y,a],i) =>
        <g key={x} transform={`translate(${x} ${y}) rotate(${a})`}>
          <path d="M0 0Q-16 -2 -17 -24Q0 -18 0 0M3 -1Q7 -16 22 -20Q18 -3 3 -1" fill={MOSS}
            style={motion(still,"ohUpdFade",430,450+i*90)} />
        </g>)}
      <path d="M121-34Q106-47 120-67Q132-49 121-34" fill={BRASS} />
    </g>)}
  </svg>;
}

export default function Workforce({ banner, update }) {
  const still = useStill();
  return <Plate surface={{ background:STEEL, border:"1px solid #506277", borderRadius:8 }}>
    <Brackets colour={BRASS} />
    <div style={{ padding:"clamp(1.25rem,3.8vw,2.2rem)", overflowWrap:"anywhere" }}>
      <Reveal delay={90} style={{ display:"flex", flexWrap:"wrap", gap:".5rem 1rem", alignItems:"center" }}>
        <div style={{ flex:"1.8 1 17rem" }}>
          <div style={{ color:BRASS, fontWeight:700, letterSpacing:".1em", fontSize:".77rem" }}>{noticeDate(update.date)}</div>
          <div style={{ color:BONE, margin:".45rem 0", fontSize:"clamp(1.6rem,4.2vw,2.55rem)", lineHeight:1.13, fontWeight:850 }}>{banner.title}</div>
          <div style={{ color:"#dbebf0", fontSize:".96rem", lineHeight:1.45 }}>{banner.lead}</div>
        </div>
        <div style={{ flex:"1 1 12rem", maxWidth:"clamp(12rem,35vw,16rem)", marginInline:"auto" }}>
          <Workshop still={still} />
        </div>
      </Reveal>
      <Rule colour="#688295" margin=".8rem 0" />
      <FeatureCards accent={BRASS} soft="#dcebfa" caps={false} delay={270} card={{ background:"#1a3447" }}
        sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 12rem), 1fr))" />
    </div>
  </Plate>;
}
