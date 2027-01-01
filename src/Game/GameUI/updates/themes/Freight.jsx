/*! Open Historia — from the factory yard to the harbour. AGPL-3.0-or-later. */
import React from "react";
import { FeatureCards, Plate, Reveal, forever, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { AMBER, INK, PAPER, SKY } from "./freightChrome.js";

const copper = "#c96136", blue = "#295569", dark = "#112b3a";
const colours = [copper, SKY, AMBER, "#487e84"];

function Wagon({ x, colour }) {
  return <g transform={`translate(${x} 0)`}>
    <path d="M-5 161H53" stroke={PAPER} strokeWidth="2" />
    <rect y="139" width="48" height="24" rx="2" fill={INK} />
    <path d="M2 141H46L42 157H6Z" fill={colour} />
    <path d="M9 143L11 155M19 143V155M29 143V155M39 143L37 155" stroke={INK} strokeWidth="2" opacity=".5" />
    {[9, 39].map(i => <circle key={i} cx={i} cy="163" r="4" fill={PAPER} stroke={INK} strokeWidth="3" />)}
  </g>;
}

function Railway({ still }) {
  return <>
    <path d="M0 151L89 131L200 151L375 130L426 152V218H0Z" fill="#41838d" />
    {[65, 103].map((x, i) => <g key={x} transform={`translate(${x} ${i * 13})`}>
      <path d="M0 132L6 36H18L24 132Z" fill={INK} />
      <path d="M5 43H19M4 57H20" stroke={copper} strokeWidth="7" />
      {[0, 1, 2, 3].map(n => <ellipse key={n} cx={13 + n * 11} cy={30 - n * 6} rx={6 + n * 3} ry={5 + n}
        fill={PAPER} opacity=".68" style={forever(still, "ohFreightSteam", 4800, -n * 760, "ease-in-out")} />)}
    </g>)}
    <path d="M0 121L51 89V121L104 89V121L157 89V121L210 89V166H0Z" fill={blue} stroke={PAPER} strokeWidth="2" />
    {Array.from({ length: 16 }, (_, i) => <rect key={i} x={8 + i * 12.5} y="125" width="8" height="9" fill={i % 5 === 1 ? SKY : AMBER} />)}
    <path d="M0 165H420V220H0Z" fill="#112834" />
    {[16, 97, 178, 259, 340].map(x => <path key={x} transform={`translate(${x} 0)`}
      d="M0 223V211A32 32 0 0 1 64 211V223Z" fill={blue} />)}
    <path d="M0 168H420" stroke={SKY} strokeWidth="3" />
    <g style={forever(still, "ohFreightRail", 1750, 0, "linear")}>
      {Array.from({ length: 13 }, (_, i) => <Wagon key={i} x={(i - 4) * 55} colour={colours[i % 4]} />)}
    </g>
    <path d="M278 85L269 68H278L298 83L322 82L297 48H307L352 81Q379 81 381 90L331 94L300 118H287L305 94H293Z"
      stroke={INK} strokeWidth="2" fill={PAPER} />
  </>;
}

function Port({ still }) {
  return <>
    {[15, 58, 101].map(x => <g key={x} transform={`translate(${x} 0)`}>
      <path d="M0 168V87L19 72L38 87V168Z" fill="#41838d" stroke={INK} strokeWidth="2" />
      <path d="M5 163V90L19 80" fill="none" stroke={SKY} strokeWidth="3" />
    </g>)}
    <path d="M0 168H218V220H0Z" fill={INK} />
    <g fill="none" stroke={dark} strokeWidth="5">
      <path d="M143 166L175 19L204 166M164 77L193 112L149 140L202 164M151 62H299L317 75H151Z" />
      <path d="M121 61L175 18L299 62M176 18L231 61" strokeWidth="3" />
    </g>
    <rect x="114" y="58" width="57" height="23" fill={dark} />
    <rect x="179" y="67" width="26" height="18" fill={AMBER} stroke={dark} strokeWidth="5" />
    <g style={forever(still, "ohFreightLift", 6200, -1800, "ease-in-out")}>
      <path d="M249 75V103M266 75V103M234 113L258 98L281 113" stroke={dark} strokeWidth="2" fill="none" />
      <rect x="234" y="112" width="48" height="19" fill={copper} stroke={dark} strokeWidth="2" />
      {[244, 251, 258, 265, 272].map(x => <path key={x} d={`M${x} 114v15`} stroke={AMBER} strokeWidth="2"/>)}
    </g>
    <g style={forever(still, "ohFreightKeel", 4100, 0, "ease-in-out")}>
      <path d="M314 162V116H377V127H364V162Z" fill={PAPER} stroke={INK} strokeWidth="3" />
      <path d="M348 116V91M338 103H358M317 136H356" stroke={INK} strokeWidth="4" />
      {colours.map((fill, i) => <rect key={fill} x={183 + i * 31} y={143} width="30" height="16" fill={fill} stroke={dark} />)}
      <path d="M156 150L196 158H384L399 148L387 194H188Z" fill={INK} stroke={PAPER} strokeWidth="3" />
      <path d="M174 176H392L386 193H188Z" fill={copper} />
      {[306, 324, 342, 360].map(x => <circle key={x} cx={x} cy="167" r="3" fill={AMBER} />)}
    </g>
    <rect y="189" width="420" height="31" fill={blue} />
    {Array.from({ length: 30 }, (_, i) => <rect key={i} x={i * 73 % 400} y={194 + i * 11 % 25}
      width={6 + (i % 5) * 7} height="2.5" rx="1" fill={i % 3 ? SKY : AMBER}
      style={forever(still, "ohFreightRipple", 3600, -210 * i, "ease-in-out")} />)}
  </>;
}

function Panorama({ still, harbour }) {
  return <svg viewBox="0 0 420 220" width="100%" aria-hidden="true" style={{ display: "block", background: "#346d80", borderRadius: 9 }}>
    <circle cx="331" cy="72" r="52" fill={harbour ? PAPER : AMBER} />
    <path d="M0 118L109 60L175 98L242 86L322 119L383 94L420 112V220H0Z" fill="#569597" />
    <path d="M0 120L99 112L213 125L279 107L361 125L420 119V220H0Z" fill={blue} />
    <path d="M23 32H68M215 36H282M193 46H248M346 48H401" stroke={PAPER} strokeOpacity=".6" strokeWidth="3" strokeLinecap="round" />
    {harbour ? <Port still={still} /> : <Railway still={still} />}
    <rect x="3" y="3" width="414" height="214" rx="7" stroke={PAPER} opacity=".35" strokeWidth="1.5" fill="none" />
  </svg>;
}

export default function Freight({ banner, update }) {
  const narrow = useNarrow(710), still = useStill();
  return <Plate surface={{ background: INK, border: "1px solid #446876" }}>
    <style>{`@keyframes ohFreightRail {to {transform:translateX(220px)}}
      @keyframes ohFreightSteam {50% {opacity:.33;transform:translate(6px,-3px)}}
      @keyframes ohFreightLift {0%,100% {transform:translateY(-13px)} 44%,58% {transform:translateY(7px)}}
      @keyframes ohFreightKeel {50% {transform:translateY(3px)}}
      @keyframes ohFreightRipple {50% {transform:translateX(9px);opacity:.28}}`}</style>
    <div style={{ padding: narrow ? ".92rem" : "1.5rem" }} data-still={still ? "" : undefined}>
      <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", alignItems: "center",
        gap: narrow ? ".7rem" : "1.5rem", marginBottom: "1.15rem" }}>
        <Reveal delay={90} style={{ width: narrow ? "min(92%,17rem)" : "47%", flexShrink: 0 }}>
          <Panorama still={still} harbour={banner.scene === "harbour"} />
        </Reveal>
        <Reveal delay={160} style={{ minWidth: 0, textAlign: narrow ? "center" : "start" }}>
          <div style={{ color: SKY, fontWeight: 770, fontSize: ".8rem", letterSpacing: ".12em" }}>{noticeDate(update.date)}</div>
          <div style={{ color: PAPER, fontSize: narrow ? "1.72rem" : "clamp(2rem,4vw,2.77rem)", lineHeight: 1.08,
            letterSpacing: "-.035em", fontWeight: 820, marginBlock: ".5rem", overflowWrap: "anywhere" }}>{banner.title}</div>
          <div style={{ color: "#e1eced", lineHeight: 1.44, fontSize: narrow ? ".88rem" : "1.02rem" }}>{banner.lead}</div>
        </Reveal>
      </div>
      <FeatureCards accent={AMBER} soft="#d7e8eb" caps={false} delay={320} sections={banner.sections}
        columns={narrow ? "1fr" : "repeat(2,minmax(0,1fr))"} card={{ background: "#193949", border: "1px solid #406272", borderRadius: 7 }} />
    </div>
  </Plate>;
}
