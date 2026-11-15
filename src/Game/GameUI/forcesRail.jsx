/*! Open Historia — the war room's tool rail, on the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make the war room follow the style of the rest of the game, but make the
// tool bar keep its layout" (the owner, 2026-11-14).
//
// The troop tools, laid out as the war room's rail always was (warRoomRail.jsx):
// a thin plate that comes out of the left edge of the screen while the room is
// open, with a key a tool; at its head how many formations are picked out; a
// rule between each group of keys; a tab that tucks it against the edge; and
// beside it a small plate that says what the tool in hand wants done. What is
// done ON the map is beside the map, and the drawer across the screen keeps
// what is read. Its look is the game's own (warRoomLook.js).
//
// The keys are the forces engine's (runtime/forces/): a formation goes where
// it is sent and takes ground only when it is ordered to.
//
//   Select, Move            pick formations out; send them somewhere (no ground is taken on the way)
//   Advance, Take, Attack   push to a place taking the ground crossed; take the whole of a region;
//                           seek the enemy's troops and fight them (no ground is taken)
//   Dig in, Hold            where they stand
//   Fall back, Release      break off to a place; leave whatever order they are under
//   Call up, Army           more formations raised at home; an army made of those picked out
//   Aircraft                the plate that sends an air unit to strike (warRoomAircraft.jsx)
//   Fortify, Fleets, Supply a line drawn to be built; the fleets' plate; the supply lines shaded on the map
//
// The rail only shows and asks: what a key does is the panel's (forcesRoom.jsx),
// which sends every change through runtime/forcesWrites.js.

import React, { useEffect, useRef, useState } from "react";
import { setWarRoom } from "../Map/warRoomStore.js";
import { SAFE_BOTTOM, SAFE_LEFT } from "../../runtime/mobileUi.js";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { ALARM, BONE, BONE_FAINT, BONE_SOFT, RED, RED_BRIGHT, STEEL, linkStyle, plateStyle, stencilStyle } from "./warRoomLook.js";
import { AdvanceIcon, AircraftIcon, DeployIcon, DigInIcon, FallBackIcon, FleetIcon, FortifyIcon, HoldIcon, Icon, RAIL_WIDTH, ReleaseIcon, RouteIcon, SelectIcon, SupplyIcon } from "./warRoomRail.jsx";

const KEY_SIZE = "3.05rem";

// A flag planted.
const TakeIcon = () => <Icon><path d="M6 21V4" /><path d="M6 5h11l-2.4 3.5L17 12H6" /></Icon>;
// Crossed blades.
const AttackIcon = () => <Icon><path d="M5 4l12.5 12.5M16 19l3-3M18.2 17.8l2 2" /><path d="M19 4L6.5 16.5M8 19l-3-3M5.8 17.8l-2 2" /></Icon>;
// Chevrons of rank.
const ArmyIcon = () => <Icon><path d="M5 9l7-4 7 4" /><path d="M5 14l7-4 7 4" /><path d="M5 19l7-4 7 4" /></Icon>;

const keyLook = (on, disabled) => ({
  alignItems: "center",
  background: on ? RED : STEEL.raised,
  border: `1px solid ${on ? RED_BRIGHT : "var(--oh-grey-border)"}`,
  borderRadius: "10px",
  boxSizing: "border-box",
  color: disabled ? BONE_FAINT : on ? "#f4f4f5" : BONE,
  cursor: disabled ? "default" : "pointer",
  display: "flex",
  flex: "0 0 auto",
  flexDirection: "column",
  fontFamily: "inherit",
  // (The game's own lettering is wider than the stencil the rail was first lettered in: a little smaller, and
  // set closer, so that the longest word still fits its key.)
  fontSize: "0.5rem",
  fontWeight: 700,
  gap: "0.16rem",
  height: KEY_SIZE,
  justifyContent: "center",
  letterSpacing: "0.03em",
  lineHeight: 1,
  opacity: disabled ? 0.5 : 1,
  padding: "0.2rem 0.05rem",
  textTransform: "uppercase",
  width: KEY_SIZE,
});

// `on` is given for a tool, which is in hand or not; an order is a key that is only pressed.
const RailKey = ({ label, title, on, disabled = false, onClick, children }) => (
  <button type="button" className="oh-tap" aria-pressed={on === undefined ? undefined : on} disabled={disabled} onClick={onClick} title={title} aria-label={title} data-oh-war-room-key="" style={keyLook(on === true, disabled)}>
    {children}
    <span style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "clip", whiteSpace: "nowrap" }}>{label}</span>
  </button>
);

const Rule = () => <div aria-hidden="true" style={{ background: "var(--oh-grey-border)", flex: "0 0 auto", height: "1px", margin: "0.12rem 0.2rem", width: "calc(100% - 0.4rem)" }} />;

const plateBeside = (isMobile) => ({
  ...plateStyle(),
  border: `1px solid ${STEEL.seam}`,
  borderRadius: "12px",
  boxShadow: "var(--oh-hud-shadow-soft)",
  boxSizing: "border-box",
  color: BONE_SOFT,
  fontFamily: "sans-serif",
  fontSize: "0.74rem",
  lineHeight: 1.4,
  maxWidth: "min(21rem, calc(100vw - 7.5rem))",
  padding: "0.45rem 0.65rem",
  position: "fixed",
  zIndex: isMobile ? 10030 : 9997,
});

//   shown        the rail is out: the war room is open and the map is in sight
//   top          where its top is, as a CSS length
//   tool         the tool in hand ("pan" for none)
//   picked       the formations picked out, by their ids
//   locked       nothing can be ordered now (a turn is running, or a write is on its way)
//   turnRunning  it is a turn that is running
//   notice       what the last order was refused for
//   onTool(tool) a tool taken up, or put down; onOrder(kind), an order that needs no place ("dig", "hold")
//   onRelease    the formations picked out leave their order; onClear, nothing is picked out any more
//   plate        the plate out beside the rail: "callup", "army", "" (the panel's)
//   onPlate(name)   that plate put out, or away
//   canFortify   fortified lines are part of this scenario's wars, so one may be drawn
//   drafted      a line has been drawn and waits for its level (warRoomFortify.jsx)
//   navies       the scenario's wars have navies; fleets, how many the player has; fleetsOut, their plate is out
//   onFleets     the fleets' plate is put out, or away; station, what a click orders for the fleet picked out
//   aircraft     the scenario's wars have air units; wings, how many the player has; aircraftOut, their plate is out
//   onAircraft   the aircraft's plate is put out, or away
//   supply       the map shades the supply lines; onSupply, shown or not; unlaid, how many regions of the player's
//                ground have no line laid in full
//   foot         how much of the screen's foot the drawer covers, in px (a phone's folded drawer)
const ForcesRail = ({ shown, top, isMobile, tool, picked, locked, turnRunning, notice, onTool, onOrder, onRelease, onClear, plate = "", onPlate = () => {}, canFortify = false, drafted = false, navies = true, fleets = 0, fleetsOut = false, onFleets = () => {}, station = "", aircraft = true, wings = 0, aircraftOut = false, onAircraft = () => {}, supply = false, onSupply = () => {}, unlaid = 0, foot = 0 }) => {
  const none = picked.length === 0;
  const drawing = tool !== "pan";
  // Tucked away against the edge, should the player want the map under it. It comes out again each time the room is opened.
  const [tucked, setTucked] = useState(false);
  const [wasShown, setWasShown] = useState(shown);
  if (wasShown !== shown) {
    setWasShown(shown);
    if (!shown) setTucked(false);
  }
  const out = shown && !tucked;

  // How far the rail covers the map from the left, for the plates that stand beside it.
  const railRef = useRef(null);
  useEffect(() => {
    if (!out || !railRef.current) {
      setWarRoom({ rail: 0 });
      return undefined;
    }
    const measure = () => setWarRoom({ rail: Math.round(railRef.current?.getBoundingClientRect().right ?? 0) });
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(railRef.current);
    return () => {
      observer.disconnect();
      setWarRoom({ rail: 0 });
    };
  }, [out]);

  const says = shown && (turnRunning || drawing || !none || Boolean(notice) || supply);
  return (
    <>
      <div
        ref={railRef}
        data-oh-war-room-rail=""
        data-oh-no-motion=""
        role="toolbar"
        aria-label="Troop tools"
        aria-orientation="vertical"
        aria-hidden={!shown}
        style={{
          ...plateStyle(),
          position: "fixed",
          left: 0,
          top,
          maxHeight: foot > 0 ? `calc(100vh - ${top} - ${foot}px - 0.5rem)` : `calc(100vh - ${top} - 5.6rem - ${SAFE_BOTTOM})`,
          boxSizing: "border-box",
          paddingLeft: `calc(0.3rem + ${SAFE_LEFT})`,
          paddingRight: "0.3rem",
          paddingTop: "0.5rem",
          paddingBottom: "0.4rem",
          borderTop: `1px solid ${STEEL.seam}`,
          borderRight: `1px solid ${STEEL.seam}`,
          borderBottom: `1px solid ${STEEL.seam}`,
          borderRadius: "0 14px 14px 0",
          boxShadow: out ? "var(--oh-hud-shadow-soft)" : "none",
          color: BONE,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "0.28rem",
          overflowY: "auto",
          overflowX: "hidden",
          scrollbarWidth: "none",
          transform: out ? "translateX(0)" : "translateX(-100%)",
          transition: `transform ${ADVISOR_SLIDE}, box-shadow ${ADVISOR_SLIDE}`,
          visibility: shown ? "visible" : "hidden",
          zIndex: isMobile ? 10030 : 9997,
        }}
      >
        <div style={{ ...stencilStyle, flex: "0 0 auto", fontSize: "0.56rem", letterSpacing: "0.12em" }}>Troops</div>
        {/* How many are picked out: the number the keys below would order. */}
        <div
          role="status"
          title="Formations picked out"
          style={{
            alignItems: "center", background: none ? "rgba(0,0,0,0.3)" : RED, border: `1px solid ${none ? "var(--oh-grey-border)" : RED_BRIGHT}`, borderRadius: "8px", boxSizing: "border-box", color: none ? BONE_SOFT : "#f4f4f5",
            display: "flex", flex: "0 0 auto", fontSize: "0.86rem", fontWeight: 700, height: "1.45rem", justifyContent: "center", width: KEY_SIZE,
          }}
        >{picked.length}</div>
        <RailKey label="Select" title="Select formations: drag a box round them on the map" on={tool === "select"} disabled={locked} onClick={() => onTool("select")}><SelectIcon /></RailKey>
        <RailKey label="Move" title="Move: send the formations picked out to a place. They take no ground on the way" on={tool === "move"} disabled={locked || none} onClick={() => onTool("move")}><RouteIcon /></RailKey>
        <Rule />
        <RailKey label="Advance" title="Advance: the formations picked out push to a place, taking the ground they cross" on={tool === "advance"} disabled={locked || none} onClick={() => onTool("advance")}><AdvanceIcon /></RailKey>
        <RailKey label="Take" title="Take: the formations picked out take the whole of a region" on={tool === "take"} disabled={locked || none} onClick={() => onTool("take")}><TakeIcon /></RailKey>
        <RailKey label="Attack" title="Attack: the formations picked out seek the enemy's troops and fight them. No ground is taken" on={tool === "attack"} disabled={locked || none} onClick={() => onTool("attack")}><AttackIcon /></RailKey>
        <RailKey label="Dig in" title="Dig in: these formations entrench where they stand" disabled={locked || none} onClick={() => onOrder("dig")}><DigInIcon /></RailKey>
        <RailKey label="Hold" title="Hold: these formations keep their ground and fight what comes" disabled={locked || none} onClick={() => onOrder("hold")}><HoldIcon /></RailKey>
        <RailKey label="Fall back" title="Fall back: these formations break off and go to a place" on={tool === "fallback"} disabled={locked || none} onClick={() => onTool("fallback")}><FallBackIcon /></RailKey>
        <RailKey label="Release" title="Release: these formations leave the order they are under" disabled={locked || none} onClick={onRelease}><ReleaseIcon /></RailKey>
        <Rule />
        {/* What an army is made of: more formations raised at home, and those picked out put under one general. */}
        <RailKey label="Call up" title="Call up: raise more formations in your own towns" on={plate === "callup"} disabled={locked} onClick={() => onPlate("callup")}><DeployIcon /></RailKey>
        <RailKey label="Army" title="Army: put the formations picked out under one general" on={plate === "army"} disabled={locked || none} onClick={() => onPlate("army")}><ArmyIcon /></RailKey>
        {/* Deploy Aircraft: an air unit sent to strike a structure or a city when time next passes. */}
        {aircraft && <RailKey label="Aircraft" title="Deploy Aircraft: send an air unit to strike a structure or a city" on={aircraftOut || tool === "aircraft"} disabled={wings === 0} onClick={onAircraft}><AircraftIcon /></RailKey>}
        <Rule />
        {/* What is built and what sails: a fortified line drawn on the map (its level is chosen once it is drawn), and the fleets. */}
        <RailKey label="Fortify" title="Fortify: draw a line to be built, then choose how strong it is to be" on={tool === "fortify" || drafted} disabled={locked || !canFortify} onClick={() => onTool("fortify")}><FortifyIcon /></RailKey>
        {navies && <RailKey label="Fleets" title="Fleets: command your fleets at sea" on={fleetsOut || tool === "fleet"} disabled={fleets === 0} onClick={onFleets}><FleetIcon /></RailKey>}
        {/* How far the supply lines are laid, shaded on the map. */}
        <RailKey label="Supply" title="Supply: shade where your supply lines are not laid in full" on={supply} onClick={onSupply}><SupplyIcon /></RailKey>
      </div>

      {/* The tab that tucks the rail against the edge and brings it out again. */}
      <button
        type="button"
        className="oh-tap"
        onClick={() => setTucked((value) => !value)}
        title={tucked ? "Show the troop tools" : "Hide the troop tools"}
        aria-label={tucked ? "Show the troop tools" : "Hide the troop tools"}
        aria-expanded={!tucked}
        data-oh-war-room-rail-tab=""
        style={{
          ...plateStyle(),
          alignItems: "center",
          borderTop: `1px solid ${STEEL.seam}`,
          borderRight: `1px solid ${STEEL.seam}`,
          borderBottom: `1px solid ${STEEL.seam}`,
          borderLeft: "none",
          borderRadius: "0 8px 8px 0",
          color: BONE_SOFT,
          cursor: "pointer",
          display: shown ? "flex" : "none",
          height: "2.5rem",
          justifyContent: "center",
          left: out ? `calc(${RAIL_WIDTH} + ${SAFE_LEFT})` : 0,
          padding: 0,
          position: "fixed",
          top: `calc(${top} + 0.5rem)`,
          transition: `left ${ADVISOR_SLIDE}`,
          width: "1rem",
          zIndex: isMobile ? 10030 : 9997,
        }}
      >
        <svg width="9" height="13" viewBox="0 0 10 14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {tucked ? <path d="M2.5 2l5 5-5 5" /> : <path d="M7.5 2l-5 5 5 5" />}
        </svg>
      </button>

      {/* What the tool in hand wants done, beside the rail. */}
      {says && (
        <div
          role="status"
          data-oh-war-room-hint=""
          style={{
            ...plateBeside(isMobile),
            left: out ? `calc(${RAIL_WIDTH} + ${SAFE_LEFT} + 1.5rem)` : `calc(${SAFE_LEFT} + 1.5rem)`,
            top: isMobile ? `calc(${top} + 3.4rem)` : top,
            transition: `left ${ADVISOR_SLIDE}`,
          }}
        >
          {turnRunning && <>A turn is being resolved. Orders are taken once it has landed.</>}
          {!turnRunning && tool === "select" && <>Drag a box round your formations on the map. Hold Shift to add to those picked.{picked.length > 0 && <> {picked.length} picked out.</>}</>}
          {!turnRunning && tool === "move" && <>Click the place the {picked.length} picked out are to go. They take no ground on the way. Drag to move the map.</>}
          {!turnRunning && tool === "advance" && <>Click the place the {picked.length} picked out are to push to. They take the ground they cross. Drag to move the map.</>}
          {!turnRunning && tool === "take" && <>Click the region the {picked.length} picked out are to take the whole of. Drag to move the map.</>}
          {!turnRunning && tool === "attack" && <>Click where the {picked.length} picked out are to seek the enemy and fight. No ground is taken. Drag to move the map.</>}
          {!turnRunning && tool === "fallback" && <>Click the place the {picked.length} picked out are to fall back to. Drag to move the map.</>}
          {!turnRunning && tool === "fortify" && <>Draw the fortified line on the map. You choose how strong it is to be once it is drawn.</>}
          {!turnRunning && tool === "aircraft" && <>Click what the air unit is to strike. Its bombs fall inside the ring. Drag to move the map.</>}
          {!turnRunning && tool === "fleet" && station === "patrol" && <>Click the place at sea the fleet is to patrol. Drag to move the map.</>}
          {!turnRunning && tool === "fleet" && station !== "patrol" && <>Click the place at sea the fleet is to sail to. Drag to move the map.</>}
          {!turnRunning && !drawing && supply && (
            <div data-oh-war-room-supply="">
              Supply: your ground in amber has its supply line partly laid, in red it has none.
              {unlaid > 0 ? <> {unlaid} regions of yours are not fully supplied.</> : <> All your ground is fully supplied.</>}
              {" "}<button type="button" onClick={onSupply} style={linkStyle}>Hide</button>
            </div>
          )}
          {!turnRunning && !drawing && picked.length > 0 && (
            <>{picked.length} picked out. <button type="button" onClick={onClear} style={linkStyle}>Clear</button></>
          )}
          {drawing && !turnRunning && <> <button type="button" onClick={() => onTool("pan")} style={linkStyle}>Cancel</button></>}
          {notice && <div role="alert" data-no-translate style={{ color: ALARM, marginTop: turnRunning || drawing || !none ? "0.25rem" : 0 }}>{notice}</div>}
        </div>
      )}
    </>
  );
};

export { ForcesRail };
