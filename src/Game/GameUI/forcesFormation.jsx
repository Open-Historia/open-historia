/*! Open Historia — the war room's formations drawn, waiting to be ordered © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make a tool in the war room called formation where you draw a formation and
// the troops nearest organize themselves into that formation" (the owner,
// 2026-11-26). "you should be able to draw multiple formations and it should
// recheck where troops come from for the other formations for max efficiency"
// (the owner, 2026-11-27).
//
// A formation is drawn on the map with the rail's Formation key (Map/
// ForcesTools.jsx): a line, by hand or corner by corner, or a ring. The key
// stays in hand, and each shape drawn after it waits beside it. Each waits on
// the map with where each formation would stand in it, the way each faces and
// the way each would go there, and here, on a plate beside the rail, in a list:
// its name ("Line 1", "Ring 2"), how long it is, and how many stand in it (as
// many as fill it by default; the player may ask for more or fewer), with a key
// to draw it again and one to take it away. Who goes to which is chosen for all
// of them together, again whenever any of them changes (runtime/forces/
// formationShape.js planFormations): those picked out, else the player's own
// whose marches come shortest in all. One Confirm orders them all, each one
// order in the room's list: hold along it, each formation at its own place.
//
// Like the rail, this only shows and asks: the panel (forcesRoom.jsx) sends
// what is confirmed through runtime/forcesWrites.js.

import React from "react";
import { useWarRoom } from "../Map/warRoomStore.js";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { BONE_SOFT, keyStyle, linkStyle, stencilStyle } from "./warRoomLook.js";

const softText = { color: BONE_SOFT, fontSize: "0.72rem", lineHeight: 1.4 };

// One formation drawn, in the list: its name and length, how many stand in it, and the keys to draw it again or
// take it away.
const DrawnRow = ({ entry, locked, again, onCount, onRemove, onDraw }) => {
  const { number, shape, plan } = entry;
  const km = Math.round(shape.km);
  const count = plan.count;
  // As many as fill it, of those that can go to it.
  const filling = Math.min(plan.most, plan.fit);
  const step = (by) => onCount(number, Math.max(1, Math.min(plan.most, count + by)));
  const small = (off) => ({ ...keyStyle(false, locked || off), justifyContent: "center", minWidth: "1.7rem", padding: "0.2rem 0.35rem" });
  const name = shape.closed ? <>Ring {number}</> : <>Line {number}</>;
  return (
    <div data-oh-war-room-formation-row={number} style={{ borderTop: "1px solid var(--oh-hud-border)", display: "flex", flexDirection: "column", gap: "0.2rem", paddingTop: "0.3rem" }}>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
        <span style={{ alignItems: "baseline", display: "inline-flex", flex: "1 1 6rem", flexWrap: "wrap", fontSize: "0.8rem", gap: "0.4rem", minWidth: 0 }}>
          <span style={{ fontWeight: 750 }}>{name}</span>
          <span style={softText}>{shape.closed ? <>{km} km round</> : <>{km} km long</>}</span>
        </span>
        <span role="group" aria-label="How many formations" style={{ alignItems: "center", display: "inline-flex", gap: "0.25rem" }}>
          <button type="button" className="oh-tap" aria-label="Fewer formations" disabled={locked || count <= 1} onClick={() => step(-1)} style={small(count <= 1)}>−</button>
          <span data-oh-war-room-formation-count="" style={{ fontSize: "0.9rem", fontWeight: 750, minWidth: "1.8rem", textAlign: "center" }}>{count}</span>
          <button type="button" className="oh-tap" aria-label="More formations" disabled={locked || count >= plan.most} onClick={() => step(1)} style={small(count >= plan.most)}>+</button>
        </span>
        <button type="button" className="oh-tap" aria-label="Remove" title="Remove" disabled={locked} onClick={() => onRemove(number)} style={small(false)}>×</button>
      </div>
      <div style={{ ...softText, alignItems: "baseline", display: "flex", flexWrap: "wrap", gap: "0.15rem 0.6rem" }}>
        <span>
          {count === 0
            ? <>None is left to stand in it.</>
            : again
              ? <>Draw it again on the map.</>
              : plan.fit === count ? <>That fills it.</> : <>{plan.fit} would fill it.</>}
        </span>
        {count > 0 && !again && filling !== count && <button type="button" disabled={locked} onClick={() => onCount(number, filling)} style={linkStyle}>Use that</button>}
        <button type="button" disabled={locked} onClick={() => onDraw(number)} style={linkStyle}>{again ? <>Keep it</> : <>Draw again</>}</button>
      </div>
    </div>
  );
};

//   drawn      the formations drawn, in the order they were drawn: [{ number, shape, plan }], each shape formationShape.js
//              formationWay's and its plan planFormations' ({ fit, count, most, places })
//   pool       how many formations could go in all
//   picked     how many formations are picked out: those are the ones they are for, where there are any
//   far        how far the farthest of them goes to its place, in km
//   drawing    the Formation key is in hand: another drawn on the map is added
//   redrawing  the number of the one being drawn again, or 0
//   locked     nothing can be ordered now
//   onCount(number, count), onRemove(number), onDraw(number: 0 for another), onConfirm(), onCancel()
export const FormationPlate = ({ isMobile, drawn, pool, picked, far, drawing, redrawing, locked, onCount, onRemove, onDraw, onConfirm, onCancel }) => {
  const rail = useWarRoom((state) => state.rail);
  const none = pool === 0;
  const sent = drawn.reduce((sum, entry) => sum + entry.plan.count, 0);
  const farKm = Math.round(far);
  return (
    <div role="dialog" aria-label="Formation" data-oh-war-room-formation="" style={besideRailStyle(rail, isMobile)}>
      <div style={{ alignItems: "baseline", display: "flex", flexWrap: "wrap", gap: "0.6rem" }}>
        <div style={{ ...stencilStyle, fontSize: "0.72rem" }}>Formation</div>
        {!none && drawn.length === 1 && <div style={softText}>{picked > 0 ? <>The formations picked out form up in it</> : <>Your formations nearest it form up in it</>}</div>}
        {!none && drawn.length > 1 && <div style={softText}>{picked > 0 ? <>The formations picked out form up in them</> : <>Your formations nearest them form up in them</>}</div>}
      </div>
      {none && (
        <div style={softText}>
          {picked > 0
            ? <>None of the formations picked out is yours.</>
            : <>None of your formations can be sent: garrisons, those at sea and those the story has given orders stay where they are.</>}
        </div>
      )}
      {drawn.map((entry) => (
        <DrawnRow key={entry.number} entry={entry} locked={locked} again={redrawing === entry.number} onCount={onCount} onRemove={onRemove} onDraw={onDraw} />
      ))}
      {!none && sent > 0 && <div style={softText}>Each goes to its own place by its own way, and holds it facing out. The farthest has {farKm} km to go.</div>}
      {drawing && redrawing === 0 && <div style={softText}>Draw another on the map to add it: who goes where is chosen again for all of them.</div>}
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
        <button type="button" className="oh-tap" disabled={locked || none || sent === 0} onClick={onConfirm} style={keyStyle(true, locked || none || sent === 0)}>Confirm</button>
        {!drawing && <button type="button" className="oh-tap" disabled={locked} onClick={() => onDraw(0)} style={keyStyle(false, locked)}>Draw another</button>}
        <button type="button" onClick={onCancel} style={linkStyle}>Cancel</button>
      </div>
    </div>
  );
};
