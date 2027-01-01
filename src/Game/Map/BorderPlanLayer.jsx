/*! Open Historia — War Room border and approach lines, AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo, useSyncExternalStore } from "react";
import { useMotionReduced } from "../../runtime/motion.js";
import { onHourFrame, readHourFrame } from "./clockMarch.js";
import { borderArrow, borderInk, pathOf } from "./borderPlanInk.js";

const DARK = "rgba(10,17,22,0.87)";
const EDGE = "#f4c65e";
const POSITION = "#72e0fb";
const ADVANCE = "#f36a56";

const idle = () => () => {};
const still = () => null;

const BorderPlanLayer = ({ plan, own, screen, centre, drawing, objectiveStroke }) => {
  // Keep the accepted strokes in view as another one is drawn.
  const reduce = useMotionReduced("troops");
  const moving = !reduce && plan.issued;
  const frame = useSyncExternalStore(moving ? onHourFrame : idle, moving ? readHourFrame : still, still);
  const { edge, liveEdge, pins, approaches, advances, arrows, destinations } = useMemo(
    () => borderInk(plan, own, screen, centre, frame?.day, frame?.at), [plan, own, screen, centre, frame],
  );
  const target = objectiveStroke || (plan.mode === "objective" && drawing) || plan.objective;
  const finish = pathOf(target, screen, centre);
  const front = plan.mode === "front" && drawing ? pathOf(drawing, screen, centre) : "";
  const arrow = plan.mode === "draw" && drawing ? borderArrow(drawing, screen, centre) : "";
  return (
    <svg data-oh-border-preview="" data-oh-no-motion="" aria-hidden="true" width="100%" height="100%"
      strokeLinecap="round" strokeLinejoin="round" fill="none"
      style={{ display: "block", inset: 0, pointerEvents: "none", position: "absolute", zIndex: 3 }}>
      {approaches && !front && <g strokeDasharray="4 5">
        <path d={approaches} stroke={DARK} strokeWidth="3.5" />
        <path d={approaches} stroke={POSITION} strokeWidth="1.7" />
      </g>}
      {edge && !front && <g opacity={liveEdge ? 0.4 : 1}>
        <path d={edge} stroke={DARK} strokeWidth="7" />
        <path data-oh-border-line="" d={edge} stroke={EDGE} strokeWidth="3.6" />
      </g>}
      {liveEdge && !front && <>
        <path d={liveEdge} stroke={DARK} strokeWidth="7" />
        <path data-oh-border-live="" d={liveEdge} stroke={EDGE} strokeWidth="3.6" />
      </>}
      {!drawing && !objectiveStroke && advances && <g strokeDasharray="7 5">
        <path d={advances} stroke={DARK} strokeWidth="4" />
        <path data-oh-border-routes="" d={advances} stroke={ADVANCE} strokeWidth="2" />
      </g>}
      {!front && !destinations.length && arrows.map((path, i) => <path key={i} data-oh-border-arrow={i} d={path} fill={ADVANCE} stroke={DARK} strokeWidth="2.2" />)}
      {finish && !front && <>
        <path d={finish} stroke={DARK} strokeWidth="8" />
        <path data-oh-border-objective="" d={finish} stroke={ADVANCE} strokeWidth="4.5" />
      </>}
      {arrow && <path data-oh-border-ink="draw" d={arrow} fill={EDGE} stroke={DARK} strokeWidth="2.2" />}
      {front && <>
        <path d={front} stroke={DARK} strokeWidth="8" />
        <path data-oh-border-ink="front" d={front} stroke={EDGE} strokeWidth="4" />
      </>}
      {!front && pins.map(({ id, x, y, advancing }) => (
        <circle data-oh-border-slot={id} key={id} cx={x} cy={y} r="5" fill={DARK} stroke={advancing ? EDGE : POSITION} strokeWidth="2.4" />
      ))}
      {!drawing && !objectiveStroke && destinations.map(({ id, x, y, angle }) => (
        <g key={id} data-oh-border-destination={id} transform={`translate(${x} ${y}) rotate(${angle ?? 0})`}>
          {angle != null && <path d="M-19,-5L-9,0L-19,5L-16,0Z" fill={ADVANCE} stroke={DARK} strokeWidth="1.5" />}
          <circle r="4.3" fill={DARK} stroke={ADVANCE} strokeWidth="2.3" />
        </g>
      ))}
    </svg>
  );
};

export default BorderPlanLayer;
