/*! Open Historia — regional survey chart. AGPL-3.0-or-later. */
import React from "react";
import { FeatureCards, Plate, Reveal, forever, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { INK, SEA, PAPER, MINT, OCHRE } from "./resourcesChrome.js";

const route = "M98 73C132 23 211 37 214 99S282 191 331 142";
function Survey({ still }) {
  return <svg viewBox="0 0 432 242" width="100%" aria-hidden="true"
    style={{ display: "block", background: SEA, borderRadius: 10 }}>
    <g stroke="#bce9cf" opacity=".14">
      {Array.from({ length: 14 }, (_, i) => <path key={i} d={"M" + (8 + 32 * i) + " 0v242"} />)}
      {Array.from({ length: 8 }, (_, i) => <path key={i} d={"M0 " + (9 + 32 * i) + "h432"} />)}
    </g>
    <g stroke={INK} strokeWidth="2" strokeLinejoin="round">
      <path d="M0 0H147L162 20L146 36L116 21L79 33L57 62L34 50L0 68Z" fill="#80b793" />
      <path d="M0 68L34 50L57 62L64 88L41 115L50 144L0 167Z" fill="#469e8d" />
      <path d="M79 33L116 21L146 36L151 67L167 77L139 105L105 101L93 127L64 88L57 62Z" fill={OCHRE} />
      <path d="M64 88L93 127L105 101L139 105L155 127L132 150L101 142L93 170L74 184L50 144L41 115Z" fill="#8ecf91" />
      <path d="M0 167L50 144L74 184L57 199L69 225L57 242H0Z" fill="#317976" />
      <path d="M98 188L114 178L128 190L121 208L97 202Z" fill="#70ad94" />
      <path d="M432 52L402 69L383 57L355 85L367 110L383 107L413 133L432 121Z" fill="#358d81" />
      <path d="M355 85L367 110L383 107L392 146L362 169L333 165L314 185L278 144L275 111L311 97L331 111Z" fill="#74bf96" />
      <path d="M432 121L413 133L383 107L392 146L362 169L333 165L314 185L348 229L401 210L432 224Z" fill="#e1ae57" />
      <path d="M278 144L314 185L348 229L401 210L432 224V242H254L253 206L271 196L253 171Z" fill="#519f8a" />
      <path d="M264 63L288 53L302 62L289 75L269 80Z" fill="#78af84" />
    </g>
    <g fill="none" strokeLinecap="round">
      <path d={route} stroke={INK} strokeWidth="7" strokeOpacity=".64" />
      <path d={route} stroke={PAPER} strokeWidth="3" strokeDasharray="7 9"
        style={forever(still, "ohSurveyRoute", 1200, 0, "linear")} />
      <circle cx="98" cy="73" r="37" stroke={PAPER} strokeWidth="2.5"
        style={forever(still, "ohSurveySignal", 3400, -450, "ease-in-out")} />
      <circle cx="331" cy="142" r="37" stroke={PAPER} strokeWidth="2.5"
        style={forever(still, "ohSurveySignal", 3400, -2100, "ease-in-out")} />
    </g>
    {[[98, 73], [331, 142]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="25" fill={INK}
      stroke={PAPER} strokeWidth="2" />)}
    <g fill="none" strokeLinejoin="round" strokeWidth="3">
      <path d="M82 84L94 70L99 75L106 64L115 84Z" fill={OCHRE} stroke={OCHRE} />
      <path d="M89 69L94 61L99 67" stroke={PAPER} />
      <path d="M316 154V141L325 136V141L334 136V141H344V154Z" fill={MINT} stroke={MINT} />
      <path d="M339 141V129H344V141" stroke={MINT} />
      <path d="M320 148H324M328 148H332M336 148H340" stroke={INK} />
      <circle cx="384" cy="35" r="17" stroke={MINT} strokeOpacity=".55" strokeWidth="1" />
      <path d="M378 41L390 29M378 29L390 41" stroke={MINT} strokeOpacity=".55" strokeWidth="1" />
      <path d="M384 13L388 31L406 35L388 39L384 57L380 39L362 35L380 31Z"
        stroke={PAPER} strokeWidth="1.5" fill={INK} />
    </g>
    {["#317976", "#469e8d", "#8ecf91", OCHRE].map((c, i) =>
      <rect x={143 + i * 22} y="216" width="21" height="7" fill={c} stroke={INK} key={c} />)}
    <rect x="5" y="5" width="422" height="232" fill="none" stroke={PAPER} strokeOpacity=".5" rx="6" />
  </svg>;
}

export default function Resources({ banner, update }) {
  const narrow = useNarrow(710), still = useStill();
  return <Plate surface={{ background: INK, border: "1px solid #47726b" }}>
    <style>{`@keyframes ohSurveyRoute {to {stroke-dashoffset:-32}}
      @keyframes ohSurveySignal {0% {r:26px;opacity:0;stroke:#98e4bd} 24% {opacity:.85} 80%,100% {r:49px;opacity:0;stroke:#fff2cf}}`}</style>
    <div style={{ padding: narrow ? ".92rem" : "1.5rem" }} data-still={still ? "" : undefined}>
      <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", alignItems: "center",
        gap: narrow ? ".7rem" : "1.5rem", marginBottom: "1rem" }}>
        <Reveal delay={90} style={{ width: narrow ? "min(92%,17rem)" : "47%", flexShrink: 0 }}>
          <Survey still={still} />
        </Reveal>
        <Reveal delay={160} style={{ minWidth: 0, textAlign: narrow ? "center" : "start" }}>
          <div style={{ color: MINT, fontWeight: 770, fontSize: ".8rem", letterSpacing: ".1em" }}>{noticeDate(update.date)}</div>
          <div style={{ color: PAPER, fontSize: narrow ? "1.72rem" : "clamp(2rem,4vw,2.77rem)", lineHeight: 1.08,
            letterSpacing: "-.035em", fontWeight: 820, marginBlock: ".5rem", overflowWrap: "anywhere" }}>{banner.title}</div>
          <div style={{ color: "#e1eee6", lineHeight: 1.46, fontSize: narrow ? ".88rem" : "1.02rem" }}>{banner.lead}</div>
        </Reveal>
      </div>
      <FeatureCards accent={OCHRE} soft="#d7ece6" caps={false} delay={320} sections={banner.sections}
        columns={narrow ? "1fr" : "repeat(3,minmax(0,1fr))"} card={{ background: "#173d3e", border: "1px solid #406a63", borderRadius: 9 }} />
    </div>
  </Plate>;
}
