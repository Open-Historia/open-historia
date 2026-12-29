/*! Open Historia — Continuous time. AGPL-3.0-or-later (see LICENSE). */
import React from "react";

import { FeatureCards, Plate, Reveal, forever, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { BRASS, DIAL } from "./continuousTimeChrome.js";

const IVORY = "#fff4d7";
const WATER = "#8bc8bd";
const VERMILION = "#ff896d";
const marks = Array.from({ length: 60 }, (_, i) => i);

// Keep the initial angles on the parent. With motion reduced the dial reads 10:10.
const Chronometer = ({ still, narrow }) => (
  <svg aria-hidden="true" data-no-translate viewBox="-200 -137 400 274" style={{ display: "block", width: "100%", height: narrow ? "10.8rem" : "auto" }}>
    <g fill="none" stroke="#45665f" strokeWidth=".8">
      <path d="M-200 0H200 M-185 -6H185 M-185 6H185 M0 -136V136" />
      {[-28, 28].map(angle => <ellipse key={angle} rx="193" ry="71" transform={`rotate(${angle})`} strokeDasharray="3 5" />)}
      <circle r="126" />
      <circle r="119" stroke={BRASS} strokeDasharray=".6 6.88" strokeWidth="4" />
    </g>
    <g fill={BRASS}>
      {[[153, -68], [-155, 67], [-126, -82], [132, 86], [-181, -37], [172, 49]].map(([x, y], i) => (
        <path key={x} transform={`translate(${x} ${y})`} d="M0 -7L1 -1L5 0L1 1L0 7L-1 1L-5 0L-1 -1Z"
          style={forever(still, "ohUpdTwinkle", 3900, -i * 610)} />
      ))}
      <g transform="translate(-155 0)">
        <circle r="24" fill={DIAL} stroke="#486c65" />
        {marks.slice(0, 12).map(i => <path key={i} d="M0 -12V-18" transform={`rotate(${i * 30})`} stroke={BRASS} strokeWidth="1.5" />)}
        <circle r="9" />
      </g>
      <g transform="translate(155 0)">
        <circle r="24" fill={DIAL} stroke="#486c65" />
        <circle r="13" fill={IVORY} />
        <circle cx="6" cy="-4" r="13" fill={DIAL} />
        <path d="M7 -13L8 -8L12 -7L8 -6L7 -1L6 -6L2 -7L6 -8Z" />
      </g>
    </g>
    <circle r="111" fill="#80643c" stroke={BRASS} strokeWidth="2" />
    <circle r="106" fill={DIAL} stroke="#ffe0a6" strokeWidth="3" />
    <circle r="90" fill="#123739" stroke="#847451" />
    {marks.map(i => (
      <path key={i} d={i % 5 ? "M0 -101V-96" : "M0 -102V-91"} transform={`rotate(${6 * i})`}
        stroke={i % 5 ? "#a3beb1" : BRASS} strokeWidth={i % 5 ? 1 : 3.2} />
    ))}
    <g fontSize="18" fontFamily="Georgia, serif" fill={IVORY} textAnchor="middle">
      <text y="-68">12</text><text x="76" y="6">3</text><text y="81">6</text><text x="-76" y="6">9</text>
    </g>
    <g transform="rotate(-23)" stroke={WATER} strokeWidth=".9" fill="none" opacity=".58">
      <circle r="54" />
      <ellipse rx="25" ry="54" />
      <ellipse rx="45" ry="54" />
      <path d="M0 -60V60 M-54 0H54 M-48 -24H48 M-48 24H48 M-32 -43H32 M-32 43H32" />
    </g>
    <path d="M0 -55L5 -47L3 10H-3L-5 -47Z" fill={BRASS} stroke={DIAL} transform="rotate(-55)" />
    <path d="M0 -83L4 -71L2 15H-2L-4 -71Z" fill={IVORY} stroke={DIAL} transform="rotate(60)" />
    <g transform="rotate(135)">
      <g style={forever(still, "ohUpdSpin", 60000)}>
        <path d="M0 22V-98" stroke={VERMILION} strokeWidth="1.7" />
        <circle cy="25" r="4" stroke={VERMILION} strokeWidth="2" fill={DIAL} />
      </g>
    </g>
    <circle r="6" fill={DIAL} stroke={BRASS} strokeWidth="2" />
    <circle r="2" fill={VERMILION} />
  </svg>
);

const ContinuousTime = ({ banner, update }) => {
  const narrow = useNarrow(650);
  const still = useStill();
  return (
    <Plate surface={{ background: DIAL, border: "1px solid #9a8052" }}>
      <div style={{ margin: "5px", border: "1px solid #46665e", borderRadius: "5px", padding: narrow ? ".65rem" : "1.25rem 1.65rem 1.6rem" }}>
        <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", alignItems: "center", gap: narrow ? ".35rem" : "1.2rem", paddingBottom: narrow ? "1rem" : "1.25rem" }}>
          <Reveal delay={90} style={{ width: narrow ? "100%" : "43%", flexShrink: 0 }}>
            <Chronometer narrow={narrow} still={still} />
          </Reveal>
          <Reveal delay={180} style={{ textAlign: narrow ? "center" : "start", minWidth: 0 }}>
            <div style={{ color: BRASS, fontSize: ".75rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".13em" }}>{noticeDate(update.date)}</div>
            <div style={{ color: IVORY, fontSize: narrow ? "1.85rem" : "clamp(2rem,4vw,3.55rem)", lineHeight: 1.08, fontWeight: 700, fontFamily: "Georgia, serif", margin: ".45rem 0", overflowWrap: "anywhere" }}>{banner.title}</div>
            <div style={{ color: "#c5e0d9", lineHeight: 1.45, fontSize: narrow ? ".92rem" : "1.1rem" }}>{banner.lead}</div>
          </Reveal>
        </div>
        <FeatureCards accent={BRASS} soft="#d3e6e1" delay={340} caps={false} columns={narrow ? "1fr" : "repeat(2, minmax(0, 1fr))"}
          card={{ background: "#113135", border: "1px solid #41605b", borderRadius: "5px" }} sections={banner.sections} />
      </div>
    </Plate>
  );
};

export default ContinuousTime;
