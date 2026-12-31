/*! Open Historia — the order to hold fire. AGPL-3.0-or-later. */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, Rule, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { GOLD, INK, VELLUM, WAX } from "./armisticeChrome.js";

function Signatures({ still }) {
  const write = delay => ({
    strokeDasharray: 120, "--oh-upd-length": 120, ...motion(still, "ohUpdDraw", 620, delay, "ease-in-out"),
  });
  return <svg className="oh-upd-svg" viewBox="0 0 310 190" aria-hidden="true" style={{ width: "100%", display: "block" }}>
    <g fill="none" stroke="#396162">
      <circle cx="158" cy="96" r="85" />
      <circle cx="158" cy="96" r="82" strokeDasharray="1 3" />
      <path d="M7 95H303M26 101H285M26 89H285" />
    </g>
    <g transform="rotate(-6 143 90)" strokeLinejoin="round">
      <path d="M62 28H230V158H62Z" fill="#081e23" />
      <path d="M49 17H217V147H49Q63 82 49 17Z" fill={VELLUM} stroke="#cbab74" />
      <path d="M57 25H209V139H57Q69 82 57 25Z" stroke="#ad8e5e" fill="none" />
      <path d="M97 42H132L137 37L142 42H177M132 42L137 47L142 42" stroke="#a5773b" fill="none" />
      <g fill="none" strokeLinecap="round">
        <path d="M79 60H189M79 70H148M157 70H187M79 80H111M119 80H189M79 90H156" stroke="#a69372" strokeWidth="3" />
        <path d="M78 120H120M139 120H184" stroke="#b69563" />
        <path d="M76 118Q103 91 91 114T103 108Q97 120 107 113L119 115" stroke={INK} strokeWidth="2"
          style={write(310)} />
        <path d="M137 119Q158 115 151 105T147 115L160 109Q157 119 167 115L181 113" stroke={INK} strokeWidth="2"
          style={write(850)} />
      </g>
    </g>
    <g transform="translate(44 132) scale(.86)" style={{ ...motion(still, "ohUpdFade", 360, 250) }}>
      <circle r="39" fill={INK} stroke={GOLD} strokeWidth="2" />
      <circle r="33" fill="none" stroke={GOLD} strokeWidth="4" strokeDasharray="1.5 15.78" />
      <path d="M-17 -10L0 0V-24" fill="none" stroke={VELLUM} strokeWidth="3" strokeLinecap="round" />
      <circle r="3" fill={GOLD} />
    </g>
    <g transform="translate(212 126)">
      <g style={motion(still, "ohUpdStamp", 460, 1440)}>
        <path d="M-16 7L-29 48L-15 42L-7 54L1 15L13 54L19 42L33 48L17 4Z" fill="#ad3b33" />
        <circle r="28" fill={WAX} stroke="#912820" strokeWidth="3" />
        <circle r="22" fill="none" stroke="#ffaf85" />
        <path d="M-11 13Q5 3 11-11M-6 10Q-16 7-12-5Q-4-1-6 10M1 4Q-7-2-3-11Q4-8 1 4M3 3Q13-6 16-1Q13 7 3 3M-5 10Q7 7 9 10Q4 17-5 10M7-5Q5-15 13-16Q14-9 7-5"
          fill={VELLUM} stroke={VELLUM} strokeLinecap="round" />
      </g>
    </g>
  </svg>;
}

export default function Armistice({ banner, update }) {
  const still = useStill(), narrow = useNarrow();
  return <Plate surface={{ background: INK, border: "1px solid #8e815c", borderRadius: 6 }}>
    <Brackets colour={GOLD} />
    <div style={{ padding: "clamp(1.3rem,3.8vw,2.1rem)", overflowWrap: "anywhere" }}>
      <Reveal delay={90} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".65rem 1rem" }}>
        <div style={{ flex: "1.25 1 16rem" }}>
          <div style={{ color: GOLD, fontSize: ".8rem", letterSpacing: ".07em", fontWeight: 700 }}>{noticeDate(update.date)}</div>
          <div style={{ color: VELLUM, fontFamily: "Georgia, serif", fontSize: "clamp(1.8rem,4.2vw,2.85rem)", lineHeight: 1.08,
            fontWeight: 750, marginBlock: ".5rem" }}>{banner.title}</div>
          <div style={{ color: "#e1eee9", fontSize: "1rem", lineHeight: 1.4 }}>{banner.lead}</div>
        </div>
        <div style={{ flex: "1 1 13rem", maxWidth: narrow ? "11rem" : "19rem", marginInline: "auto" }}>
          <Signatures still={still} />
        </div>
      </Reveal>
      <Rule colour="#968865" margin=".8rem 0" />
      <FeatureCards accent={GOLD} soft="#def1eb" caps={false} delay={270} card={{ background: "#1d4246" }}
        sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 13rem), 1fr))" />
    </div>
  </Plate>;
}
