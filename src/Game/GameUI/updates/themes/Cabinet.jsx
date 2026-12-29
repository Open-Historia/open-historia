/*! Open Historia — the cabinet desk. AGPL-3.0-or-later. */
import React from "react";
import { FeatureCards, Plate, Reveal, forever, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { NAVY, BRASS } from "./cabinetChrome.js";

const paper = "#f3e7c7", line = "#26475c", land = "#76ada6", soft = "#d1e4eb";
const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i));

// i18n-ignore: an unlettered map, ledger, compass and seal.
function Desk({ narrow, still }) {
  return <svg viewBox="0 0 400 240" aria-hidden="true" data-no-translate=""
    style={{ display: "block", width: "100%", height: narrow ? 124 : "auto" }}>
    <style>{"@keyframes ohCabinetRoute{to{stroke-dashoffset:-28}}@keyframes ohCabinetNeedle{0%,100%{transform:rotate(21deg)}50%{transform:rotate(34deg)}}"}</style>
    <g transform="translate(22 29) rotate(-5 140 92)">
      <rect x="4" y="6" width="290" height="185" fill="#071624" rx="3" />
      <rect width="290" height="185" fill="#3c7285" stroke={paper} strokeWidth="5" rx="2" />
      <path d="M1 1H212L203 23L185 34L179 58L154 81L123 84L113 106L85 114L70 131L40 137L25 161L1 159Z" fill={land} />
      <path d="M1 1H155L131 21L139 43L105 61L102 86L81 102L56 97L35 115L1 106Z" fill="#b5ccac" />
      <path d="M288 27L237 31L219 52L232 78L179 109L151 139L114 145L88 183H288Z" fill="#5c988e" />
      <path d="M155 1L131 21L139 43L105 61L102 86L81 102L56 97L35 115L1 106M288 27L237 31L219 52L232 78L179 109L151 139L114 145L88 183" stroke={line} fill="none" strokeWidth="1.5" />
      <g stroke={paper} opacity=".26">
        {repeat(11, i => <path key={i} d={"M" + (13+i*26) + " 0v185"} />)}
        {repeat(7, i => <path key={i} d={"M0 " + (15+i*26) + "h290"} />)}
      </g>
      <path d="M94 0v185M196 0v185" stroke={paper} strokeWidth="3" opacity=".54" />
      <path d="M35 65Q59 99 104 61T191 51Q241 72 186 121" fill="none" stroke={NAVY} strokeWidth="4" />
      <path d="M35 65Q59 99 104 61T191 51Q241 72 186 121" fill="none" stroke={BRASS} strokeWidth="2.8"
        strokeDasharray="9 5" style={forever(still, "ohCabinetRoute", 1450)} />
      {[[35,65],[104,61],[191,51],[186,121]].map(([x,y]) =>
        <g transform={"translate("+x+" "+y+")"} key={x}>
          <ellipse rx="9" ry="3" fill={NAVY} opacity=".45" />
          <path d="M0 0V-22" stroke={NAVY} strokeWidth="2.5" />
          <path d="M1-23H19L15-17L19-12H1Z" fill="#d06446" stroke="#653e2c" />
        </g>)}
    </g>
    <g transform="translate(249 41) rotate(9 60 80)">
      <rect x="-7" y="-3" width="134" height="176" rx="5" fill="#7e4c30" stroke="#b57f4c" strokeWidth="3" />
      <rect width="120" height="165" fill={paper} />
      <path d="M10 19H110M11 70H109M12 108H107M12 117H87M12 126H103M12 135H68M12 144H80" stroke={line} strokeWidth="2" />
      <rect x="36" y="-9" width="49" height="18" rx="3" fill="#be8446" stroke={BRASS} strokeWidth="3" />
      {[15,28,21,34,40,31,42].map((h,i) => <rect key={i} x={14+14*i} y={67-h} width="9" height={h} fill={i === 6 ? "#c95c3f" : "#316967"} />)}
      <g stroke={line} opacity=".75">{repeat(4, i=><path key={i} d={"M12 " + (78+i*6) + "h94"} />)}</g>
      <path d="M61 75V99M87 75V99" stroke={line} />
      <circle cx="94" cy="142" r="15" fill="#b44735" stroke="#883225" strokeWidth="2" />
      <path d="M94 132L97 139L104 140L99 145L100 151L94 148L88 151L89 145L84 140L91 139Z" fill="#f3a476" />
    </g>
    <g transform="translate(83 169)">
      <circle r="50" fill="#845936" stroke={BRASS} strokeWidth="2" />
      <circle r="45" fill={NAVY} stroke={paper} />
      {repeat(32, i => <path key={i} d={i%4 ? "M0-42v4" : "M0-42v8"} transform={"rotate(" + 11.25*i + ")"} stroke={paper} strokeWidth={i%4 ? 1 : 2} />)}
      <g style={forever(still, "ohCabinetNeedle", 4900, -900, "cubic-bezier(.45,0,.55,1)")}>
        <g transform={still ? "rotate(25)" : undefined}>
          <path d="M0-36L8 0H-8Z" fill="#ec7953" />
          <path d="M0 36L8 0H-8Z" fill={soft} />
          <circle r="5" stroke="#925f2e" fill={BRASS} />
        </g>
      </g>
    </g>
  </svg>;
}

export default function Cabinet({ banner, update }) {
  const narrow = useNarrow(710), still = useStill();
  return <Plate surface={{ background: NAVY, border: "1px solid #977b52" }}>
    <div style={{ margin: 6, padding: narrow ? ".6rem" : "1.25rem", border: "1px solid #476177", borderRadius: 4 }}>
      <div style={{ display:"flex", flexDirection:narrow ? "column" : "row", alignItems:"center", gap:narrow ? ".4rem" : "1.35rem", paddingBottom:"1rem" }}>
        <Reveal delay={90} style={{ width:narrow ? "100%" : "41%", flexShrink:0 }}>
          <Desk still={still} narrow={narrow} />
        </Reveal>
        <Reveal delay={170} style={{ minWidth:0, textAlign:narrow ? "center" : "start" }}>
          <div style={{ color:BRASS, fontSize:".8rem", letterSpacing:".1em", fontWeight:700 }}>{noticeDate(update.date)}</div>
          <div style={{ color:paper, font:narrow ? "bold 1.65rem/1.1 Georgia,serif" : "bold clamp(2rem,4vw,2.85rem)/1.07 Georgia,serif",
            margin:".48rem 0", overflowWrap:"anywhere", textWrap:"balance" }}>{banner.title}</div>
          <div style={{ color:soft, fontSize:narrow ? ".86rem" : "1rem", lineHeight:1.45 }}>{banner.lead}</div>
        </Reveal>
      </div>
      <FeatureCards accent={BRASS} soft={soft} delay={275} columns={narrow ? "1fr" : "repeat(3,minmax(0,1fr))"} caps={false}
        card={{ background:"#182f44", border:"1px solid #385670", borderRadius:"5px" }} sections={banner.sections} />
    </div>
  </Plate>;
}
