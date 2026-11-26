/*! Open Historia — the war room's formation drawn, waiting to be ordered © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make a tool in the war room called formation where you draw a formation and
// the troops nearest organize themselves into that formation" (the owner,
// 2026-11-26).
//
// A formation is drawn on the map with the rail's Formation key (Map/
// ForcesTools.jsx): a line, by hand or corner by corner, or a ring. It waits
// on the map with where each formation would stand in it, the way each faces
// and the way each would go there, and here, on a plate beside the rail: who
// stands in it (those picked out, else the player's nearest: runtime/forces/
// formationShape.js), how many (as many as fill it by default; the player may
// ask for more or fewer), and how far the farthest of them has to go, before
// the player confirms it. Confirmed, it is one order in the room's list: hold
// along it, each formation at its own place.
//
// Like the rail, this only shows and asks: the panel (forcesRoom.jsx) sends
// what is confirmed through runtime/forcesWrites.js.

import React from "react";
import { useWarRoom } from "../Map/warRoomStore.js";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { BONE_SOFT, keyStyle, linkStyle, stencilStyle } from "./warRoomLook.js";

const softText = { color: BONE_SOFT, fontSize: "0.72rem", lineHeight: 1.4 };

//   shape      the shape drawn (formationShape.js formationWay): { way, closed, km }
//   plan       what it comes to (formationShape.js planFormation): { fit, count, most, places }
//   picked     how many formations are picked out: those are the ones it is for, where there are any
//   far        how far the farthest of them goes to its place, in km
//   locked     nothing can be ordered now
//   onCount(count), onConfirm(), onRedraw(), onCancel()
export const FormationPlate = ({ isMobile, shape, plan, picked, far, locked, onCount, onConfirm, onRedraw, onCancel }) => {
  const rail = useWarRoom((state) => state.rail);
  const km = Math.round(shape.km);
  const count = plan.count;
  const none = plan.most === 0;
  // As many as fill it, of those that can go.
  const filling = Math.min(plan.most, plan.fit);
  const farKm = Math.round(far);
  const step = (by) => onCount(Math.max(1, Math.min(plan.most, count + by)));
  const small = { ...keyStyle(false, locked || none), justifyContent: "center", minWidth: "2rem", padding: "0.3rem 0.45rem" };
  return (
    <div role="dialog" aria-label="Formation" data-oh-war-room-formation="" style={besideRailStyle(rail, isMobile)}>
      <div style={{ alignItems: "baseline", display: "flex", gap: "0.6rem" }}>
        <div style={{ ...stencilStyle, fontSize: "0.72rem" }}>Formation</div>
        <div style={softText}>{shape.closed ? <>A ring {km} km round</> : <>A line {km} km long</>}</div>
      </div>
      {none && (
        <div style={softText}>
          {picked > 0
            ? <>None of the formations picked out is yours.</>
            : <>None of your formations can be sent: garrisons, those at sea and those the story has given orders stay where they are.</>}
        </div>
      )}
      {!none && (
        <>
          <div style={{ fontSize: "0.82rem", fontWeight: 700 }}>
            {picked > 0 ? <>The formations picked out form up in it</> : <>Your formations nearest it form up in it</>}
          </div>
          <div role="group" aria-label="How many formations" style={{ alignItems: "center", display: "flex", gap: "0.35rem" }}>
            <button type="button" className="oh-tap" aria-label="Fewer formations" disabled={locked || count <= 1} onClick={() => step(-1)} style={small}>−</button>
            <span data-oh-war-room-formation-count="" style={{ fontSize: "0.95rem", fontWeight: 750, minWidth: "2.2rem", textAlign: "center" }}>{count}</span>
            <button type="button" className="oh-tap" aria-label="More formations" disabled={locked || count >= plan.most} onClick={() => step(1)} style={small}>+</button>
            <span style={softText}>of {plan.most} that can go</span>
          </div>
          <div style={softText}>
            {plan.fit === count ? <>That fills it, a line's spacing apart.</> : <>{plan.fit} would fill it, a line's spacing apart.</>}
            {filling !== count && <>{" "}<button type="button" disabled={locked} onClick={() => onCount(filling)} style={linkStyle}>Use that</button></>}
          </div>
          <div style={softText}>Each goes to its own place by its own way, and holds it facing out. The farthest has {farKm} km to go.</div>
        </>
      )}
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
        <button type="button" className="oh-tap" disabled={locked || none} onClick={onConfirm} style={keyStyle(true, locked || none)}>Confirm</button>
        <button type="button" className="oh-tap" disabled={locked} onClick={onRedraw} style={keyStyle(false, locked)}>Draw again</button>
        <button type="button" onClick={onCancel} style={linkStyle}>Cancel</button>
      </div>
    </div>
  );
};
