/*! Open Historia — War Room border and approach lines, AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo } from "react";
import { borderArrow, borderInk } from "./borderPlanInk.js";

const DARK = "rgba(10,17,22,0.87)";
const EDGE = "#f4c65e";
const POSITION = "#72e0fb";
const ADVANCE = "#f36a56";

const BorderPlanLayer = ({ plan, own, screen, centre, drawing }) => {
  // Moving the pointer changes only the single command arrow, not the
  // geography or the layout of the formations waiting for confirmation.
  const { edge, pins, approaches, advances } = useMemo(
    () => borderInk(plan, own, screen, centre), [plan, own, screen, centre],
  );
  const arrow = borderArrow(drawing ? [drawing.from, drawing.to] : plan.arrow, screen, centre);
  return (
    <svg data-oh-border-preview="" data-oh-no-motion="" aria-hidden="true" width="100%" height="100%"
      strokeLinecap="round" strokeLinejoin="round" fill="none"
      style={{ display: "block", inset: 0, pointerEvents: "none", position: "absolute", zIndex: 3 }}>
      {approaches && <g strokeDasharray="4 5">
        <path d={approaches} stroke={DARK} strokeWidth="3.5" />
        <path d={approaches} stroke={POSITION} strokeWidth="1.7" />
      </g>}
      {edge && <>
        <path d={edge} stroke={DARK} strokeWidth="7" />
        <path data-oh-border-line="" d={edge} stroke={EDGE} strokeWidth="3.6" />
      </>}
      {!drawing && advances && <g strokeDasharray="7 5">
        <path d={advances} stroke={DARK} strokeWidth="4" />
        <path data-oh-border-routes="" d={advances} stroke={ADVANCE} strokeWidth="2" />
      </g>}
      {arrow && <path data-oh-border-arrow="" d={arrow} fill={drawing ? EDGE : ADVANCE} stroke={DARK} strokeWidth="2.2" />}
      {pins.map(({ id, x, y }) => (
        <circle data-oh-border-slot={id} key={id} cx={x} cy={y} r="5" fill={DARK} stroke={POSITION} strokeWidth="2.4" />
      ))}
    </svg>
  );
};

export default BorderPlanLayer;
