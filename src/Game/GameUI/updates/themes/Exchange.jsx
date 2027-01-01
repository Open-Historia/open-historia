/*! Open Historia — trade routes and the chart table. AGPL-3.0-or-later. */
import React from "react";
import { FeatureCards, Plate, Reveal, forever, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { NAVY, BRASS } from "./exchangeChrome.js";

const PAPER = "#fff1d2", AQUA = "#91ded1", LIGHT = "#c8e1e6";
const WAVE = "#376377";

function Harbour({ still }) {
  return (
    <g>
      <circle cx="277" cy="79" r="52" fill={BRASS} />
      <path d="M0 104 59 98 88 109 141 98 172 110 236 85 270 105 316 97 353 81 400 97V153H0Z" fill="#346378" />
      <path d="M0 126H200V112H231V122H261V103H271V93H274V103H287V129H391V153H0Z" fill="#1e465c" />
      <g fill="none" stroke={AQUA} strokeWidth="3" strokeLinejoin="round">
        {[42,104].map((x, i) => <g key={x} transform={"translate(" + x + " " + (i * 13 + 36) + ")"}>
          <path d="M0 98 17 2 36 96M-14 40H93L17 2 -14 40M9 49H27M6 69H31M17 2V40" />
          <path d="M79 40V65" strokeWidth="1.5" />
          <path d="M-16 32H1V44H-16Z" fill={WAVE} />
        </g>)}
      </g>
      <path d="M327 126 333 53H349L355 134Z" fill={PAPER} />
      <path d="M329 76H351V90H329ZM326 110H355V125H326ZM326 50H356L341 36Z" fill="#d5684e" />
      <path d="M341 36V29M327 53H355M332 65H350" stroke={NAVY} strokeWidth="4" />
      <path d="M0 144H400V218H0Z" fill="#24516b" />
      <path d="M302 146 335 128H366L400 137V153H296ZM0 128H125V148H0Z" fill={NAVY} />
      <g style={forever(still, "ohExchangeSail", 11500)}>
        <path d="M88 141H309L291 170H102Z" fill="#101e2d" />
        <path d="M99 164H295L291 170H102Z" fill="#e57952"/>
        <path d="M110 139V107H144V139ZM103 113V101H148V113Z" fill={PAPER} />
        <path d="M120 97V82H130V97M126 83V71M111 107H141" stroke={NAVY} strokeWidth="4" />
        {[0, 1, 2, 3].map(i => <g key={i} transform={"translate(" + (152 + 33 * i) + " 0)"}>
          <rect y="124" width="31" height="15" rx="1" fill={i % 2 ? "#cb704d" : BRASS} />
          <rect y="107" width="31" height="15" rx="1" fill={i % 2 ? AQUA : "#377483"} />
          {i !== 3 && <rect y="90" width="31" height="15" rx="1" fill={i === 1 ? "#d67049" : BRASS} />}
          <path d="M5 126V137M13 126V137M21 126V137M28 126V137M5 109V120M13 109V120M21 109V120M28 109V120" stroke={NAVY} strokeWidth="2" opacity=".34" />
        </g>)}
        <path d="M94 172H297M306 158H319" stroke={AQUA} strokeWidth="3" />
      </g>
      <g stroke={AQUA} strokeWidth="2" strokeLinecap="round" style={forever(still, "ohExchangeWake", 9200)}>
        <path d="M23 162H57M14 182H119M159 185H214M301 181H367M108 195H171M221 197H256M285 191H302" />
      </g>
    </g>
  );
}

function Chart({ still }) {
  return <g>
    <g stroke="#456b78" strokeWidth="1" opacity=".65">
      {Array.from({ length: 10 }, (_, i) => <path key={i} d={"M" + (8 + 42 * i) + " 0v214M0 " + (30 * i) + "H400"} />)}
    </g>
    <path d="M-2 0H142L127 28 136 49 116 56 91 51 84 77 63 87 69 115 45 131 55 146 30 157 27 202 -4 230Z
      M180 0H405V208L373 193 355 152 307 138 296 109 270 117 258 92 217 98 221 76 192 55 163 68 156 44 175 36Z
      M120 182 166 171 182 194 171 215H89ZM149 137 165 147 138 158 130 147Z" fill="#28616b" stroke={AQUA} strokeWidth="2" />
    <g fill="none" stroke="#60989b" strokeWidth="1.4">
      <path d="M94 0 74 40 95 51 M0 54 46 72 51 94 68 108 M212 94 264 55 282 44 292 0 M273 116 308 77 342 83 399 60 M342 83 359 107 355 152" />
    </g>
    <circle cx="235" cy="84" r="42" stroke={PAPER} fill="none" strokeDasharray="2 5"/>
    <path d="M68 104Q171 25 251 78T334 164" fill="none" stroke={BRASS} strokeWidth="3" strokeDasharray="10 8" style={forever(still, "ohExchangeRoute", 5200)} />
    {[[68,104], [334,164]].map(([x,y]) => <circle key={x} cx={x} cy={y} r="6" fill={BRASS} stroke={NAVY} strokeWidth="3" />)}
    <g transform="translate(207 88) rotate(64)">
      <path d="M0 -47Q6 -44 6 -29V-12L41 8V16L6 10 4 29 16 37V42L0 39 -16 42V37L-4 29 -6 10 -41 16V8L-6 -12V-29Q-6 -44 0 -47Z"
        fill={PAPER} stroke={NAVY} strokeWidth="3" />
      <path d="M0 0V30M-3 -26Q0 -29 3 -26" fill="none" stroke={WAVE} strokeWidth="3" />
    </g>
  </g>;
}

export default function Exchange({ banner, update }) {
  const narrow = useNarrow(710), still = useStill();
  return <Plate surface={{ background: NAVY, border: "1px solid #446e81" }}>
    <style>{`@keyframes ohExchangeSail {0%,100% {transform:translate(-23px,0)}50% {transform:translate(24px,2px)}}
      @keyframes ohExchangeWake {0%,100%{transform:translateX(20px)}50%{transform:translateX(-22px)}}
      @keyframes ohExchangeRoute {to {stroke-dashoffset:-90}}`}</style>
    <div style={{ padding: narrow ? ".85rem" : "1.5rem" }} data-still={still ? "" : undefined}>
      <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", alignItems: "center",
        gap: narrow ? ".65rem" : "1.4rem", paddingBottom: "1.15rem" }}>
        <Reveal delay={90} style={{ width: narrow ? "min(92%,18rem)" : "42%", flexShrink: 0 }}>
          <svg width="100%" aria-hidden="true" viewBox="0 0 400 210" style={{ display: "block", background: "#16354b", borderRadius: 10 }}>
            {banner.scene === "chart" ? <Chart still={still} /> : <Harbour still={still} />}
          </svg>
        </Reveal>
        <Reveal delay={160} style={{ textAlign: narrow ? "center" : "start", minWidth: 0 }}>
          <div style={{ color: AQUA, letterSpacing: ".1em", fontWeight: 700, fontSize: ".8rem" }}>{noticeDate(update.date)}</div>
          <div style={{ color: PAPER, textWrap: "balance", font: narrow ? "bold 1.65rem/1.1 Georgia,serif" : "bold clamp(2rem,4vw,2.9rem)/1.07 Georgia,serif",
            overflowWrap: "anywhere", margin: ".45rem 0" }}>{banner.title}</div>
          <div style={{ fontSize: narrow ? ".87rem" : "1rem", color: LIGHT, lineHeight: 1.45 }}>{banner.lead}</div>
        </Reveal>
      </div>
      <FeatureCards accent={BRASS} soft={LIGHT} delay={300} sections={banner.sections} caps={false}
        columns={narrow ? "1fr" : "repeat(2,minmax(0,1fr))"} card={{ background: "#173549", border: "1px solid #375c70", borderRadius: 9 }} />
    </div>
  </Plate>;
}
