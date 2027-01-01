/*! Open Historia — a stamping press on the factory floor. AGPL-3.0-or-later. */
import React from "react";
import { FeatureCards, Plate, Reveal, forever, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { GLASS, INK, LIGHT, YELLOW } from "./machineShopChrome.js";

const iron = "#345d54", dark = "#0b1c19", red = "#e76c42";
const repeat = (n, fn) => Array.from({ length:n }, (_, i) => fn(i));

function Flywheel({ still }) {
  return <g transform="translate(319 87)">
    <circle r="49" fill={INK} stroke={dark} strokeWidth="4" />
    <g style={forever(still, "ohShopWheel", 7600)}>
      {repeat(8, i => <path key={i} transform={"rotate(" + i * 45 + ")"}
        d="M-5-42h10L3-6h-6Z" fill="#629e86" />)}
      <circle r="40" fill="none" stroke={GLASS} strokeWidth="5" />
      {repeat(8, i => <circle key={i} transform={"rotate(" + i * 45 + ")"} cy="-37" r="2" fill={INK} />)}
      <circle r="17" fill={iron} stroke={GLASS} strokeWidth="3" />
      <circle r="8" fill={YELLOW} />
    </g>
  </g>;
}

function Crate({ x }) {
  return <g transform={"translate(" + x + " 139)"}>
    <rect x="-28" width="56" height="28" rx="3" fill="#db9754" stroke={dark} strokeWidth="2" />
    <path d="M-27 4h54v4h-54Z" fill="#f3bf73" />
    <path d="M-19 1v26M19 1v26" stroke="#985534" strokeWidth="5" />
    <path d="M-6 10h13v9H-6Z" fill={LIGHT} />
    <path d="M-3 13h7m-7 3h4" stroke={iron} strokeWidth="1.5" />
  </g>;
}

function Shop({ still }) {
  return <svg viewBox="0 0 416 216" width="100%" aria-hidden="true"
    style={{ display:"block", background:dark, borderRadius:7, border:"1px solid #4e806d", overflow:"hidden" }}>
    <rect y="20" width="416" height="109" fill="#69af99" />
    <circle cx="64" cy="72" r="28" fill={LIGHT} />
    <path d="M0 81l47 11V77l43 14V57h10v23l54 15h104l28-28v15l56-20v17l38-9V44h10v43h26v48H0Z" fill="#468576" />
    <path d="M0 99h44v12h17V95h25v12h14V89h14v22h174V98h29V82h15v32h61V94h23v40H0Z" fill={iron} />
    <path d="M0 65h416M0 105h416" stroke={INK} strokeWidth="3" />
    {repeat(8, i => <rect key={i} x={i*58} y="14" width="6" height="131" fill={INK} />)}
    <path d="M0 17h416M0 132h416" stroke={dark} strokeWidth="11" />
    <path d="M0 16h416M0 130h416M0 182h416" stroke={iron} strokeWidth="3" />
    <path d="M30 17v18h17M385 17v18h-17" stroke={dark} strokeWidth="5" fill="none" />
    {[47,368].map(x => <g key={x} transform={"translate(" + x + " 35)"}>
      <circle r="8" fill={LIGHT} />
      <path d="M-14 3L-6-6H6l8 9Z" fill={INK} />
    </g>)}
    <rect x="7" y="106" width="114" height="76" rx="7" fill="#204039" stroke={dark} strokeWidth="4" />
    {repeat(8, i => <path key={i} d={"M" + (13+13*i) + " 117h9"} stroke={GLASS} strokeWidth="3" />)}
    <path d="M103 130V48h33m134-4h52v41" stroke={dark} strokeWidth="14" fill="none" />
    <path d="M103 130V48h33m134-4h52v41" stroke={YELLOW} strokeWidth="6" fill="none" />
    <Flywheel still={still} />
    <path d="M137 171V37l12-12h118l12 12v134h-22V63h-98v108Z" fill={iron} stroke={dark} strokeWidth="4" />
    <path d="M148 88v61m119-61v61" stroke={GLASS} strokeWidth="5" />
    <g style={forever(still, "ohShopRam", 3000, 0, "ease-in-out")}>
      <rect x="190" y="46" width="36" height="52" fill={LIGHT} stroke={dark} strokeWidth="4" />
      <path d="M197 45v53" stroke="#adad89" strokeWidth="6" />
      <rect x="169" y="93" width="78" height="17" rx="3" fill={red} stroke={dark} strokeWidth="3" />
      <path d="M175 110h66" stroke={dark} strokeWidth="5" />
      {repeat(5, i => <path key={i} d={"M"+ (177+i*13) + " 104l6-6"} stroke={YELLOW} strokeWidth="5" />)}
    </g>
    <rect x="132" y="29" width="152" height="46" rx="6" fill={YELLOW} stroke={dark} strokeWidth="4" />
    <rect x="142" y="40" width="48" height="23" rx="3" fill={dark} />
    {repeat(5, i => <path key={i} d={"M" + (150+i*8) + " 45v13"} stroke={GLASS} strokeWidth="3"
      style={forever(still, "ohShopMeter", 1400, -180*i)} />)}
    <circle cx="232" cy="52" r="13" fill={LIGHT} stroke={INK} strokeWidth="3" />
    <path d="M232 52l5-7" stroke={INK} strokeWidth="2.5" />
    <circle cx="262" cy="52" r="7" fill={GLASS} stroke={INK} strokeWidth="3" />
    <path d="M0 180h416v36H0Z" fill="#204039" />
    <g style={forever(still, "ohShopBelt", 3000)}>
      {repeat(7, i => <Crate key={i} x={i*88-56} />)}
    </g>
    <rect x="-2" y="167" width="420" height="26" fill={iron} stroke={dark} strokeWidth="4" />
    {repeat(16, i => <g key={i} transform={"translate("+(13+26*i)+" 180)"}>
      <circle r="8" fill={INK} stroke="#669984" strokeWidth="2" />
      <path d="M-3 0H3" stroke={GLASS} strokeWidth="2" style={forever(still,"ohShopRoll",3000)} />
    </g>)}
    {repeat(4, i => <path key={i} d={"M"+(35+116*i)+" 194h13v22H"+(35+116*i)+"Z"} fill={dark} />)}
  </svg>;
}

export default function MachineShop({ banner, update }) {
  const narrow = useNarrow(710);
  const still = useStill();
  return <Plate surface={{ background:INK }}>
    <style>{`
      @keyframes ohShopRam {0%,30%,70%,100% {transform:translateY(0)} 44%,56% {transform:translateY(26px)}}
      @keyframes ohShopBelt {0% {transform:translateX(-44px)} 33%,67% {transform:translateX(0)} 100% {transform:translateX(44px)}}
      @keyframes ohShopRoll {0% {transform:rotate(0)} 33%,67% {transform:rotate(180deg)} 100% {transform:rotate(360deg)}}
      @keyframes ohShopMeter {0%,100% {opacity:.4} 45% {opacity:1}}
      @keyframes ohShopWheel {to {transform:rotate(360deg)}}`}</style>
    <div style={{ padding:narrow ? ".9rem" : "1.5rem", overflowWrap:"anywhere" }}>
      <div style={{ display:"flex", gap:narrow ? ".7rem" : "1.55rem", marginBottom:"1.15rem",
        flexDirection:narrow ? "column" : "row", alignItems:"center" }}>
        <Reveal delay={90} style={{ width:narrow ? "min(90%,16rem)" : "45%", flexShrink:0 }}>
          <Shop still={still} />
        </Reveal>
        <Reveal delay={170} style={{ textAlign:narrow ? "center" : "start", minWidth:0 }}>
          <div style={{ color:GLASS, fontWeight:750, letterSpacing:".12em", fontSize:".77rem" }}>{noticeDate(update.date)}</div>
          <div style={{ color:LIGHT, fontSize:narrow ? "1.68rem" : "clamp(2rem,4vw,2.7rem)", letterSpacing:"-.035em",
            fontWeight:840, lineHeight:1.04, marginBlock:".55rem" }}>{banner.title}</div>
          <div style={{ color:"#e4f2e3", fontSize:narrow ? ".9rem" : "1rem", lineHeight:1.42 }}>{banner.lead}</div>
        </Reveal>
      </div>
      <FeatureCards accent={YELLOW} soft="#dcebe1" sections={banner.sections} caps={false} delay={300}
        columns={narrow ? "1fr" : "repeat(2,minmax(0,1fr))"}
        card={{ background:"#1a3831", border:"1px solid #416c59", borderRadius:7 }} />
    </div>
  </Plate>;
}
