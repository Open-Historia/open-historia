/*! Open Historia — Coding agents: its banner behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so you can connect directly to a harness like codex, claude code, antigravity, opencode or others to use as
// your provider. then get rid of the existing system that makes it so you have to manually send messages and only
// works with timeskips" (the owner, 2026-12-01).
//
// One page, a patch bay beside a terminal (codingAgentsChrome.js): the coding agents as jacks on the left, each with
// its status lamp; their cables run into the game's socket, the live one lit, a pulse running along it; and on the
// right a terminal where the answer is written line by line, its cursor blinking, over and over as calls come in.
// With Reduce motion nothing moves: the page is drawn as it ends. Flat shapes only: no gradient, nothing purple.

import React from "react";

import { Brackets, FeatureCards, ICONS, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { CA_AMBER, CA_FACE, CA_FAINT, CA_GREEN, CA_GROUND, CA_INK, CA_LINE, CA_MONO, CA_PANEL, CA_SIGNAL, CA_SOFT } from "./codingAgentsChrome.js";

// The theme's own motions, beside the kit's: a line of the answer typed in, the cursor's blink, and a pulse running
// the length of a cable.
const STYLE_ID = "oh-update-coding-agents-styles";
if (typeof document !== "undefined" && !document.getElementById(STYLE_ID)) {
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohCaType { 0% { transform: scaleX(0); } 14%, 86% { transform: scaleX(1); } 100% { transform: scaleX(1); opacity: 0; } }
  @keyframes ohCaBlink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
  @keyframes ohCaPulse { 0% { stroke-dashoffset: var(--oh-ca-length, 300); opacity: 0; } 10% { opacity: 1; } 90% { opacity: 1; } 100% { stroke-dashoffset: 0; opacity: 0; } }
  `;
  document.head.appendChild(style);
}

const loop = (still, name, ms, delay = 0, timing = "cubic-bezier(0.4, 0, 0.2, 1)") => (still ? {} : { animation: [name, `${ms}ms`, timing, `${delay}ms`, "infinite", "both"].join(" ") });

// The jacks: names as the agents call themselves, so never translated.
const JACKS = Object.freeze([
  { name: "Claude Code", lamp: CA_GREEN },
  { name: "Codex", lamp: CA_GREEN },
  { name: "OpenCode", lamp: CA_AMBER },
  { name: "Gemini CLI", lamp: CA_GREEN },
  { name: "Antigravity", lamp: CA_FAINT },
]);
// The answer's lines, as widths of the terminal.
const LINES = Object.freeze([0.62, 0.86, 0.48, 0.74, 0.9, 0.4]);

const Bay = ({ still, narrow }) => {
  // A phone shows only the middle of the picture (about x 170 to 630): its layout keeps inside that.
  const jackX = narrow ? 176 : 40;
  const socket = narrow ? { x: 342, y: 110 } : { x: 360, y: 110 };
  const shown = narrow ? JACKS.slice(0, 4) : JACKS;
  const rowY = (index) => (narrow ? 34 + index * 40 : 26 + index * 36);
  return (
    <svg aria-hidden="true" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 220">
      <rect fill={CA_GROUND} height="220" width="800" />
      {/* A faint grid, as on a bench. */}
      {Array.from({ length: 21 }, (_, index) => (
        <path d={`M${index * 40} 0 V220`} key={`gx${index}`} stroke="rgba(238,242,244,0.04)" strokeWidth="1" />
      ))}
      {Array.from({ length: 6 }, (_, index) => (
        <path d={`M0 ${index * 40 + 10} H800`} key={`gy${index}`} stroke="rgba(238,242,244,0.04)" strokeWidth="1" />
      ))}
      {/* The cables, drawn in one by one; the first is live and carries the pulse. */}
      {shown.map((jack, index) => {
        const y = rowY(index) + 12;
        const startX = jackX + (narrow ? 112 : 128);
        const d = `M${startX} ${y} C ${startX + 70} ${y}, ${socket.x - 80} ${socket.y}, ${socket.x - 18} ${socket.y}`;
        const live = index === 0;
        return (
          <g key={`c${jack.name}`}>
            <path d={d} fill="none" stroke={live ? CA_SIGNAL : "rgba(238,242,244,0.16)"} strokeDasharray="320" strokeLinecap="round" strokeWidth={live ? 2.2 : 1.4} style={{ "--oh-upd-length": 320, ...motion(still, "ohUpdDraw", 1200, 300 + index * 160, "cubic-bezier(0.3, 0, 0.2, 1)") }} />
            {live && !still && (
              <path d={d} fill="none" stroke={CA_INK} strokeDasharray="14 320" strokeLinecap="round" strokeWidth="3" style={{ "--oh-ca-length": 334, ...loop(still, "ohCaPulse", 1800, 1600, "linear") }} />
            )}
          </g>
        );
      })}
      {/* The jacks: a plate, a terminal mark, the name, a status lamp. */}
      <g data-no-translate="">
        {shown.map((jack, index) => (
          <g key={`j${jack.name}`} transform={`translate(${jackX} ${rowY(index)})`}>
            <g style={motion(still, "ohUpdFade", 500, 150 + index * 120)}>
            <rect fill={CA_PANEL} height="24" rx="2" stroke={index === 0 ? CA_SIGNAL : CA_FAINT} strokeWidth="1.2" width={narrow ? 112 : 128} />
            <path d="M8 8 L13 12 L8 16 M15 16 H20" fill="none" stroke={index === 0 ? CA_SIGNAL : CA_SOFT} strokeLinecap="round" strokeWidth="1.6" />
            <text fill={CA_INK} fontFamily={CA_MONO} fontSize="11" x="26" y="16">{jack.name}</text>
            <circle cx={narrow ? 103 : 119} cy="12" fill={jack.lamp} r="3.2" style={index === 0 ? forever(still, "ohUpdTwinkle", 2400, 0, "cubic-bezier(0.4, 0, 0.6, 1)") : undefined} />
            </g>
          </g>
        ))}
      </g>
      {/* The game's socket: a ring round a small globe of meridians. */}
      <g transform={`translate(${socket.x} ${socket.y})`}>
        <circle fill={CA_PANEL} r="22" stroke={CA_SIGNAL} strokeWidth="1.6" />
        <circle fill="none" r="13" stroke={CA_SIGNAL} strokeWidth="1.3" />
        <ellipse fill="none" rx="6" ry="13" stroke={CA_SIGNAL} strokeWidth="1.1" />
        <path d="M-13 0 H13 M-11 -6 H11 M-11 6 H11" stroke={CA_SIGNAL} strokeWidth="1" />
        <circle fill="none" r="28" stroke={CA_SIGNAL} strokeWidth="1" style={forever(still, "ohUpdPulse", 2600, 400, "cubic-bezier(0.4, 0, 0.6, 1)")} />
      </g>
      {/* The terminal: its bar, the prompt, the answer typed line by line, the cursor. */}
      <g transform={narrow ? "translate(394 40) scale(0.76)" : "translate(450 26)"}>
        <g style={motion(still, "ohUpdFade", 700, 500)}>
        <rect fill={CA_PANEL} height="168" rx="3" stroke={CA_LINE} strokeWidth="1.2" width="310" />
        <rect fill="rgba(238,242,244,0.05)" height="22" rx="3" width="310" />
        {[12, 24, 36].map((x) => <rect fill={CA_FAINT} height="7" key={`b${x}`} width="7" x={x} y="8" />)}
        <path d="M14 40 L20 45 L14 50" fill="none" stroke={CA_SIGNAL} strokeLinecap="round" strokeWidth="1.8" />
        <rect fill={CA_SOFT} height="5" rx="1" width="120" x="28" y="42" />
        {LINES.map((width, index) => (
          <rect
            fill={index === 2 ? CA_AMBER : "rgba(238,242,244,0.4)"}
            height="6"
            key={`l${index}`}
            rx="1"
            style={{ transformOrigin: "0% 50%", ...loop(still, "ohCaType", 7200, 900 + index * 520, "linear") }}
            width={270 * width}
            x="18"
            y={62 + index * 15}
          />
        ))}
        <rect fill={CA_SIGNAL} height="11" width="7" x="18" y="150" style={forever(still, "ohCaBlink", 1000, 0, "linear")} />
        </g>
      </g>
    </svg>
  );
};

const CodingAgents = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  return (
    <Plate surface={{ background: CA_GROUND, border: `1px solid ${CA_LINE}`, borderRadius: "4px" }}>
      <Brackets colour={CA_SIGNAL} inset="0.55rem" length="1.1rem" thickness={1.5} />
      <Reveal delay={150} style={{ borderBottom: `1px solid ${CA_SIGNAL}`, height: narrow ? "10rem" : "clamp(11rem, 23vw, 14.5rem)", overflow: "hidden", position: "relative" }}>
        <Bay narrow={narrow} still={still} />
      </Reveal>
      <div style={{ fontFamily: CA_FACE, padding: narrow ? "1.1rem 1.1rem 1.3rem" : "1.4rem 2rem 1.7rem" }}>
        <Reveal delay={300} style={{ alignItems: "center", display: "flex", gap: narrow ? "0.75rem" : "1rem" }}>
          <span style={{ border: `1px solid ${CA_LINE}`, borderRadius: "2px", color: CA_SIGNAL, display: "inline-flex", flex: "0 0 auto", padding: "0.35rem", ...motion(still, "ohUpdTurn", 800, 260) }}>{ICONS.gear(narrow ? 30 : 38)}</span>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: CA_SIGNAL, fontFamily: CA_MONO, fontSize: "0.76rem", fontWeight: 700, letterSpacing: "0.14em", textTransform: "uppercase" }}>
              Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
            </div>
            <div style={{ color: CA_INK, fontSize: narrow ? "1.9rem" : "clamp(2.1rem, 5.2vw, 3rem)", fontWeight: 900, letterSpacing: "-0.01em", lineHeight: 1.04, marginTop: "0.15rem", ...motion(still, "ohUpdFade", 500, 380) }}>{banner.title}</div>
            {banner.subtitle && <div style={{ color: CA_SOFT, fontFamily: CA_MONO, fontSize: "0.95rem", marginTop: "0.3rem" }}>{banner.subtitle}</div>}
          </div>
        </Reveal>
        {banner.lead && (
          <Reveal delay={420}>
            <p style={{ color: CA_SOFT, fontSize: "0.98rem", lineHeight: 1.6, margin: "0.9rem 0 0" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={CA_FAINT}>
          <span style={{ background: CA_SIGNAL, display: "inline-block", height: "0.6rem", width: "0.36rem", ...forever(still, "ohCaBlink", 1000, 0, "linear") }} />
        </Rule>
        <FeatureCards
          accent={CA_SIGNAL}
          caps={false}
          columns={narrow ? "1fr" : (banner.sections ?? []).length === 4 ? "repeat(2, minmax(0, 1fr))" : "repeat(auto-fit, minmax(13.5rem, 1fr))"}
          card={{ background: "rgba(43,193,243,0.035)", border: `1px solid ${CA_LINE}`, borderRadius: "2px" }}
          delay={520}
          font={CA_FACE}
          sections={banner.sections ?? []}
          soft={CA_SOFT}
        />
      </div>
    </Plate>
  );
};

export default CodingAgents;
