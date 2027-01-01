/*! Open Historia — the assembly chamber. AGPL-3.0-or-later. */
import React from "react";
import { FeatureCards, Plate, Reveal, forever, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { JADE, IVORY, GOLD } from "./assemblyChrome.js";

const MINT = "#9cd6be", WOOD = "#b46542", INK = "#0b2327";

// An evening session. The lamps above the delegations come on in turns.
function Chamber({ still }) {
  const colours = [MINT, GOLD, "#d55941", IVORY, "#64b1ba", WOOD, GOLD, MINT];
  return <svg viewBox="0 0 400 240" aria-hidden="true" width="100%" style={{ display: "block", borderRadius: 8 }}>
    <rect width="400" height="240" fill={INK} />
    <path d="M37 0H363L336 142H64Z" fill="#204b44" />
    {Array.from({ length: 19 }, (_, i) =>
      <path key={i} d={`M${47 + 17 * i} 0L${74 + 14 * i} 141`} stroke="#305d51" strokeWidth="7" />)}
    <path d="M0 0H400V6Q200 20 0 6Z" fill={GOLD} />
    <path d="M0 13Q200 27 400 13" fill="none" stroke={GOLD} />
    <circle cx="200" cy="76" r="52" fill={JADE} stroke={GOLD} strokeWidth="1.5" />
    <g fill="none" stroke={GOLD} strokeWidth="2.1">
      <circle cx="200" cy="76" r="35" />
      <ellipse cx="200" cy="76" rx="17" ry="35" />
      <path d="M165 76H235M200 41V111M171 56Q200 67 229 56M171 96Q200 85 229 96" />
      <circle cx="200" cy="76" r="44" strokeDasharray="1 9" strokeWidth="4"
        style={{ transformOrigin: "200px 76px", ...forever(still, "ohAssemblyMeridian", 54000) }} />
    </g>
    {colours.map((cloth, i) => <g key={i} transform={`translate(${i < 4 ? 9 + 33 * i : 262 + 33 * (i - 4)} ${26 + (i % 4) * 4})`}>
      <path d="M0 2V119" stroke={GOLD} strokeWidth="2" />
      <circle r="3" fill={IVORY} />
      <path d="M1 7L29 13V85L1 79Z" fill={cloth} />
      <path d="M1 25L29 31V36L1 30Z" fill={IVORY} opacity=".7" />
      <path d="M14 10L22 12V83L14 82Z" fill={INK} opacity=".13" />
    </g>)}
    <path d="M0 138H400V240H0Z" fill="#163a37" />
    <path d="M0 138H400M0 142H400" stroke={GOLD} />
    <path d="M166 185L177 122H223L234 185Z" fill={WOOD} />
    <path d="M164 121H236V132H164Z" fill={GOLD} />
    <path d="M194 122Q192 110 182 111M206 122Q208 110 218 111" stroke={INK} fill="none" strokeWidth="3" />
    <circle cx="200" cy="151" r="10" fill={GOLD} />
    <path d="M189 151H211M200 140V162" stroke={WOOD} strokeWidth="2" />
    <path d="M0 174Q200 214 400 174V240H0Z" fill={INK} />
    {[0, 1, 2].map(j => <g key={j} transform={`translate(0 ${j * 31})`}>
      <path d="M-5 149Q200 222 405 149V162Q200 238 -5 162Z" fill={WOOD} />
      <path d="M-5 148Q200 221 405 148" stroke={GOLD} strokeWidth="2" fill="none" />
      {Array.from({ length: 12 }, (_, i) => {
        const x = 13 + 34 * i;
        return <g key={i} transform={`translate(${x} ${181 - .00087 * (x - 200) ** 2})`}>
          <path d="M-12 5Q-11 -7 0 -7Q11 -7 12 5Z" fill={INK} />
          <circle cy="-12" r="6" fill={INK} />
          <rect x="-7" y="6" width="14" height="4" fill={IVORY} rx="1" />
          <circle cx="10" cy="8" r="2" fill={MINT}
            style={forever(still, "ohAssemblyLight", 6400, -(i * 1700 + j * 740), "ease-in-out")} />
        </g>;
      })}
    </g>)}
  </svg>;
}

function Shipyard({ still }) {
  const tiles = [GOLD, MINT, WOOD, "#4e8b88"];
  return <svg viewBox="0 0 400 240" width="100%" aria-hidden="true" style={{ display: "block", borderRadius: 8 }}>
    <rect width="400" height="240" fill={INK} />
    <circle cx="87" cy="93" r="63" fill={GOLD} />
    <g fill="#295552">
      <path d="M0 94H26V68H59V134H77V107H126V65H154V124H199V103H271V124H309V87H341V117H400V214H0Z" />
      {Array.from({ length: 10 }, (_, i) =>
        <rect key={i} x={20 + i * 36} y={128 - (i * 13 % 34)} width="19" height="56" />)}
    </g>
    <path d="M0 143L45 118V142L91 118V142L137 118V151H157V191H0Z" fill="#133837" />
    {[27, 46, 99].map((x, i) => <g key={x}>
      <rect x={x} y={72 + 9 * i} width="12" height={61 - 9 * i} fill={INK} />
      <path d={`M${x} ${79 + 9 * i}h12`} stroke={WOOD} strokeWidth="5" />
      <rect x={x - 2} y={71 + 9 * i} width="16" height="4" fill={IVORY} />
    </g>)}
    {Array.from({ length: 12 }, (_, i) => <g key={i} fill={i % 3 === 0 ? GOLD : MINT}>
      <rect x={9 + i * 12} y="150" width="7" height="7" />
      <rect x={9 + i * 12} y="163" width="7" height="7" opacity=".62" />
    </g>)}
    <path d="M0 183H235V203H0Z" fill={WOOD} />
    <path d="M0 182H235M0 198H235" stroke={IVORY} strokeWidth="3" />
    <g stroke={GOLD} strokeWidth="4" fill="none" strokeLinejoin="round">
      <path d="M168 181L188 56H206L226 181M173 153H221L179 117H215L184 85H211" />
      <path d="M145 53L197 16L342 53M197 16V52M145 53H350V62H145Z" />
    </g>
    <path d="M137 61H180V83H137Z" fill={WOOD} />
    <path d="M181 62H215V88H181Z" fill="#34736a" stroke={IVORY} strokeWidth="2" />
    <path d="M188 68H209V78H188Z" fill={INK} />
    <g style={forever(still, "ohAssemblyTrolley", 5400, 0, "ease-in-out")}>
      <rect x="286" y="52" width="21" height="14" rx="2" fill={MINT} />
      <path d="M296 66V92L275 105H317L296 92" fill="none" stroke={IVORY} strokeWidth="2" />
      <rect x="273" y="105" width="46" height="18" rx="2" fill={WOOD} />
      <path d="M282 108v12m9-12v12m9-12v12m9-12v12" stroke={GOLD} strokeWidth="2" />
    </g>
    <path d="M349 158V123H377V181H349Z" fill={IVORY} />
    <path d="M345 126H380V131H345Z" fill={MINT} />
    <path d="M353 139H372M363 123V104" fill="none" stroke={INK} strokeWidth="4" />
    {tiles.map((fill, i) => <rect key={i} x={252 + i % 2 * 46} y={136 + Math.floor(i / 2) * 17} width="43" height="15" rx="1" fill={fill} />)}
    <path d="M236 163L283 174H394L385 206H269L244 183Z" fill="#356d68" stroke={IVORY} strokeWidth="3" />
    <path d="M261 194H389L385 206H270Z" fill={WOOD} />
    {[275, 286, 297, 308].map(x => <circle key={x} cx={x} cy="184" r="3" fill={INK} />)}
    <rect y="205" width="400" height="35" fill="#19494d" />
    {Array.from({ length: 23 }, (_, i) => <rect key={i} y={208 + (i * 13 % 29)}
      x={(i * 63 % 390) - 5} rx="1.5" height="2.5" width={13 + i % 4 * 8} fill={i % 4 ? MINT : GOLD}
      style={forever(still, "ohAssemblyLight", 4800, -i * 320, "ease-in-out")} />)}
  </svg>;
}

export default function Assembly({ banner, update }) {
  const narrow = useNarrow(710), still = useStill();
  return <Plate surface={{ background: JADE, border: "1px solid #59796e" }}>
    <style>{`@keyframes ohAssemblyTrolley {0%,100% {transform:translateX(-55px)} 45%,60% {transform:translateX(13px)}}
      @keyframes ohAssemblyMeridian {to {transform: rotate(360deg)}}
      @keyframes ohAssemblyLight {0%,30%,100% {opacity:.2} 40%,80% {opacity:1}}`}</style>
    <div style={{ padding: narrow ? ".92rem" : "1.5rem" }} data-still={still ? "" : undefined}>
      <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", alignItems: "center",
        gap: narrow ? ".75rem" : "1.5rem", paddingBottom: "1.1rem" }}>
        <Reveal delay={90} style={{ width: narrow ? "min(90%,16rem)" : "42%", flexShrink: 0 }}>
          {banner.scene === "industry" ? <Shipyard still={still} /> : <Chamber still={still} />}
        </Reveal>
        <Reveal delay={170} style={{ minWidth: 0, textAlign: narrow ? "center" : "start" }}>
          <div style={{ color: GOLD, fontSize: ".8rem", letterSpacing: ".12em", fontWeight: 700 }}>{noticeDate(update.date)}</div>
          <div style={{ color: IVORY, font: narrow ? "bold 1.63rem/1.12 Georgia,serif" : "bold clamp(2rem,4vw,2.95rem)/1.07 Georgia,serif",
            margin: ".43rem 0", textWrap: "balance", overflowWrap: "anywhere" }}>{banner.title}</div>
          <div style={{ fontSize: narrow ? ".88rem" : "1.02rem", color: "#dfede4", lineHeight: 1.45 }}>{banner.lead}</div>
        </Reveal>
      </div>
      <FeatureCards accent={GOLD} soft="#d6e8de" delay={300} sections={banner.sections} caps={false}
        columns={narrow ? "1fr" : "repeat(2,minmax(0,1fr))"} card={{ background: "#1d4642", border: "1px solid #456b60", borderRadius: 8 }} />
    </div>
  </Plate>;
}
