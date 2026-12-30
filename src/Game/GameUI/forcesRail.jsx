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
// The keys are the forces engine's (runtime/forces/). "there shuld be modes based on the general thing the
// troops are doing like conquor to take territory, station to build a base and stay there" (the owner,
// 2026-11-15): what a formation does is its mode, and where it goes is an order.
//
//   Select, Move            pick formations out; draw the way they are to go, which they go along to its end
//   Advance                 drag an arrow: each formation picked out pushes that way and that far, along its own
//                           arrow from where it stands (runtime/forces/advance.js)
//   Formation               draw a shape (a line, an arc, a wedge, a ring) and the formations picked out, or else
//                           those nearest it, stand in it (forcesFormation.jsx)
//   At ease, Station,       the mode of the formations picked out (runtime/forces/state.js MODES). The key of the
//   Defend, Attack, Conquer mode they are all in is lit. Only conquering takes ground
//   Take, Fall back,        go through a region and take the whole of it; break off to a place; leave whatever
//   Release, Withdraw       order they are under; go home, or be stood down and their men sent home (its plate:
//                           forcesPlates.jsx StandDownPlate), those picked out or, with none picked out, all of them
//   Call up, Army           new formations raised at home, near a town clicked on the map where one is; an army
//                           made of those picked out
//   Aircraft                the wings' plate: an air unit sent on a mission, or to a base (warRoomWings.jsx)
//   Fortify, Fleets, Supply a line drawn to be built; the fleets' plate; the supply lines shaded on the map
//
// The rail only shows and asks: what a key does is the panel's (forcesRoom.jsx),
// which sends every change through runtime/forcesWrites.js.

import { RailButton, RailHelp } from "./RailHelp.jsx";
import React, { useEffect, useRef, useState } from "react";
import { setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { SAFE_BOTTOM, SAFE_LEFT } from "../../runtime/mobileUi.js";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { ALARM, BONE, BONE_FAINT, BONE_SOFT, RED, RED_BRIGHT, STEEL, linkStyle, plateStyle, stencilStyle } from "./warRoomLook.js";
import { AircraftIcon, FallBackIcon, FleetIcon, FortifyIcon, HoldIcon, Icon, RAIL_WIDTH, ReleaseIcon, RouteIcon, SelectIcon, SupplyIcon } from "./warRoomRail.jsx";

const KEY_SIZE = "3.05rem";
// A key is as tall as it is wide where the screen has the height for all of them, and lower where it has not:
// every key is in sight on a laptop's screen, and none has to be found by scrolling a rail with no scroll bar.
const KEY_HEIGHT = `clamp(2.2rem, calc((100vh - 19.5rem) / 20), ${KEY_SIZE})`;

const FrontIcon = () => <Icon><path d="M3 16Q7 7 12 11T21 8M6 12 4 9M12 11l1-4M18 11l-2-3" /><circle cx="3" cy="16" r="1.5" /><circle cx="21" cy="8" r="1.5" /></Icon>;

// Three arrows pushing forward, each from its own place and each as far: an advance, a formation an arrow.
const AdvanceArrowsIcon = () => <Icon><path d="M5.5 20.5v-9M3 14l2.5-2.5L8 14" /><path d="M12 17V5M9.5 7.5L12 5l2.5 2.5" /><path d="M18.5 21v-9M16 14.5l2.5-2.5 2.5 2.5" /></Icon>;
// A flag planted.
const ConquerIcon = () => <Icon><path d="M6 21V4" /><path d="M6 5h11l-2.4 3.5L17 12H6" /></Icon>;
// A piece of the map with a flag in it.
const TakeIcon = () => <Icon><path d="M4 9l5-5 8 1.5 3 6.5-3.5 7-8.5 1-4-6.5z" /><path d="M11 15V8.5h4.5l-1.2 1.6 1.2 1.6H11" /></Icon>;
// Arms piled: a rest.
const EaseIcon = () => <Icon><path d="M7 20l5-15 5 15" /><path d="M9 20l6.5-13M15 20L8.5 7" /></Icon>;
// A base: a hut under its flag.
const StationIcon = () => <Icon><path d="M4 20v-8l6-4 6 4v8z" /><path d="M8.5 20v-4.5h3V20" /><path d="M19 20V5h-4v3h4" /></Icon>;
// Crossed blades.
const AttackIcon = () => <Icon><path d="M5 4l12.5 12.5M16 19l3-3M18.2 17.8l2 2" /><path d="M19 4L6.5 16.5M8 19l-3-3M5.8 17.8l-2 2" /></Icon>;
// Counters standing along an arc, each facing out of it.
const FormationIcon = () => <Icon><path d="M4 16c2.5-6 13.5-6 16 0" strokeDasharray="2 3" /><circle cx="5.2" cy="13.6" r="1.6" /><circle cx="12" cy="10" r="1.6" /><circle cx="18.8" cy="13.6" r="1.6" /><path d="M12 7.6V4.5M6.4 11.6L5 9.2M17.6 11.6L19 9.2" /></Icon>;
// A counter and a plus: a formation more.
const CallUpIcon = () => <Icon><path d="M3.5 8.5h10v8h-10z" /><path d="M3.5 8.5l10 8M13.5 8.5l-10 8" /><path d="M18.5 9v7M15 12.5h7" /></Icon>;
// Chevrons of rank.
const ArmyIcon = () => <Icon><path d="M5 9l7-4 7 4" /><path d="M5 14l7-4 7 4" /><path d="M5 19l7-4 7 4" /></Icon>;
// A counter going home under a roof.
const StandDownIcon = () => <Icon><path d="M3.5 11L12 4l8.5 7" /><path d="M6 9.5V20h12V9.5" /><path d="M9 15h6M12.5 12.5L15 15l-2.5 2.5" /></Icon>;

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
  minHeight: KEY_HEIGHT,
  justifyContent: "center",
  letterSpacing: "-0.03em",
  lineHeight: 1,
  opacity: disabled ? 0.5 : 1,
  padding: "0.2rem 0",
  textTransform: "uppercase",
  width: KEY_SIZE,
});

// `on` is given for a tool, which is in hand or not; an order is a key that is only pressed.
const RailKey = ({ label, title, on, disabled = false, onClick, children, front = false }) => (
  <RailButton front={front} className="oh-tap" aria-pressed={on === undefined ? undefined : on} disabled={disabled} onClick={onClick} title={title} data-oh-war-room-key="" data-oh-front-tool={front ? "" : undefined} style={keyLook(on === true, disabled)}>
    {children}
    <span style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere", textWrap: "balance", hyphens: "auto" }}>{label}</span>
  </RailButton>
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
//   onTool(tool) a tool taken up, or put down
//   mode         the mode the formations picked out are all in ("" where they are in several); onMode(mode), they are put in one
//   onRelease    the formations picked out leave their order; onClear, nothing is picked out any more
//   plate        the plate out beside the rail: "army", "standdown", "" (the panel's). Call up's stands while its tool is in hand
//   formations   how many formations the player has (Stand down, with none picked out, is for all of them)
//   onPlate(name)   that plate put out, or away
//   canFortify   fortified lines are part of this scenario's wars, so one may be drawn
//   drafted      a line has been drawn and waits for its level (warRoomFortify.jsx)
//   formed       a formation has been drawn and waits to be ordered (forcesFormation.jsx)
//   navies       the scenario's wars have navies; fleets, how many the player has; fleetsOut, their plate is out
//   onFleets     the fleets' plate is put out, or away; station, what a click orders for the fleet picked out
//   aircraft     the scenario's wars have air units; wings, how many the player has; aircraftOut, their plate is out
//   onAircraft   the aircraft's plate is put out, or away
//   supply       the map shades the supply lines; onSupply, shown or not; unlaid, how many regions of the player's
//                ground have no line laid in full
//   foot         how much of the screen's foot the drawer covers, in px (a phone's folded drawer)
const ForcesRail = ({ shown, top, isMobile, tool, picked, locked, turnRunning, notice, onTool, mode = "", onMode = () => {}, onRelease, onClear, plate = "", onPlate = () => {}, formations = 0, canFortify = false, drafted = false, formed = false, navies = true, fleets = 0, canOrderShips = false, fleetsOut = false, onFleets = () => {}, station = "", aircraft = true, wings = 0, canOrderAircraft = false, aircraftOut = false, onAircraft = () => {}, supply = false, onSupply = () => {}, unlaid = 0, supplyKm2 = null, foot = 0 }) => {
  const none = picked.length === 0;
  const drawing = tool !== "pan";
  const frontAvailable = useWarRoom((state) => state.frontAvailable);
  const drawingFront = useWarRoom((state) => state.tool === "border" && state.border?.mode === "front");
  const frontRibbon = useWarRoom(state => state.planControls?.open && state.planControls?.pending);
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

  const says = shown && tool !== "border" && !frontRibbon && (turnRunning || drawing || !none || Boolean(notice) || supply);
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
        <RailHelp shown={out} isMobile={isMobile}>
        <RailKey label="Select" title="Select formations: drag a box round them on the map" on={tool === "select"} disabled={locked} onClick={() => onTool("select")}><SelectIcon /></RailKey>
        <RailKey front label="Front" title="Front line" on={drawingFront} disabled={locked || !frontAvailable} onClick={() => window.dispatchEvent(new CustomEvent("oh:draw-front"))}><FrontIcon /></RailKey>
        <RailKey label="Move" title="Move: draw the way the formations picked out are to go, and they go along it to its end" on={tool === "move"} disabled={locked || none} onClick={() => onTool("move")}><RouteIcon /></RailKey>
        <RailKey label="Advance" title="Advance: drag an arrow on the map, and each formation picked out pushes that way, as far, along its own arrow" on={tool === "advance"} disabled={locked || none} onClick={() => onTool("advance")}><AdvanceArrowsIcon /></RailKey>
        <RailKey label="Formation" title="Formation: draw a line or a ring on the map, and the formations picked out, or else those nearest it, form up in it" on={tool === "formation" || formed} disabled={locked} onClick={() => onTool("formation")}><FormationIcon /></RailKey>
        <Rule />
        {/* What they do, wherever they are: the key of the mode they are all in is lit. */}
        <RailKey label="At ease" title="At ease: these formations take no ground, start no fight and hold no line" on={mode === "ease"} disabled={locked || none} onClick={() => onMode("ease")}><EaseIcon /></RailKey>
        <RailKey label="Station" title="Station: these formations build a base where they stand, or where they are sent, and stay" on={mode === "station"} disabled={locked || none} onClick={() => onMode("station")}><StationIcon /></RailKey>
        <RailKey label="Defend" title="Defend: these formations dig in, hold a line with those beside them and fight what comes" on={mode === "defend"} disabled={locked || none} onClick={() => onMode("defend")}><HoldIcon /></RailKey>
        <RailKey label="Attack" title="Attack: these formations go for the enemy's troops and fight them. No ground is taken" on={mode === "attack"} disabled={locked || none} onClick={() => onMode("attack")}><AttackIcon /></RailKey>
        <RailKey label="Conquer" title="Conquer: these formations take the ground they cover, and fight what bars their way" on={mode === "conquer"} disabled={locked || none} onClick={() => onMode("conquer")}><ConquerIcon /></RailKey>
        <Rule />
        <RailKey label="Take" title="Take: the formations picked out go through a region and take the whole of it" on={tool === "take"} disabled={locked || none} onClick={() => onTool("take")}><TakeIcon /></RailKey>
        <RailKey label="Fall back" title="Fall back: these formations break off and go to a place" on={tool === "fallback"} disabled={locked || none} onClick={() => onTool("fallback")}><FallBackIcon /></RailKey>
        <RailKey label="Release" title="Release: these formations leave the order they are under" disabled={locked || none} onClick={onRelease}><ReleaseIcon /></RailKey>
        {/* Home: those picked out, or with none picked out all of the player's, withdrawn to their towns or stood down. */}
        <RailKey label="Withdraw" title="Withdraw or stand down: withdraw the formations picked out home, or all of yours with none picked out, or stand them down and send their men home" on={plate === "standdown"} disabled={locked || formations === 0} onClick={() => onPlate("standdown")}><StandDownIcon /></RailKey>
        <Rule />
        {/* What an army is made of: more formations raised at home, and those picked out put under one general. */}
        <RailKey label="Call up" title="Call up: raise new formations from your country's men, in your own towns" on={tool === "callup"} disabled={locked} onClick={() => onTool("callup")}><CallUpIcon /></RailKey>
        <RailKey label="Army" title="Army: put the formations picked out under one general" on={plate === "army"} disabled={locked || none} onClick={() => onPlate("army")}><ArmyIcon /></RailKey>
        {/* The wings: their missions, their bases and the factories (warRoomWings.jsx). */}
        {aircraft && <RailKey label="Wings" title="Your wings: send them on missions, move their bases, build aircraft" on={aircraftOut || tool === "aircraft"} disabled={wings === 0 && !canOrderAircraft} onClick={onAircraft}><AircraftIcon /></RailKey>}
        <Rule />
        {/* What is built and what sails: a fortified line drawn on the map (its level is chosen once it is drawn), and the fleets. */}
        <RailKey label="Fortify" title="Fortify: draw a line to be built, then choose how strong it is to be" on={tool === "fortify" || drafted} disabled={locked || !canFortify} onClick={() => onTool("fortify")}><FortifyIcon /></RailKey>
        {navies && <RailKey label="Fleets" title="Fleets: command your fleets at sea" on={fleetsOut || tool === "fleet"} disabled={fleets === 0 && !canOrderShips} onClick={onFleets}><FleetIcon /></RailKey>}
        {/* How far the supply lines are laid, shaded on the map. */}
        <RailKey label="Supply" title="Supply: shade where your ground is stretched thin or cut off, and where the enemy's is cut off" on={supply} onClick={onSupply}><SupplyIcon /></RailKey>
        </RailHelp>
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
          {!turnRunning && tool === "move" && <>Draw the way the {picked.length} picked out are to go: drag it by hand, or click its points and click the last one again. They go along it to its end.</>}
          {!turnRunning && tool === "advance" && <>Drag an arrow the way the {picked.length} picked out are to push, as long as they are to go. Each goes along its own arrow from where it stands.</>}
          {!turnRunning && tool === "take" && <>Click the region the {picked.length} picked out are to take the whole of. Drag to move the map.</>}
          {!turnRunning && tool === "fallback" && <>Click the place the {picked.length} picked out are to fall back to. Drag to move the map.</>}
          {!turnRunning && tool === "formation" && <>Draw the formation by hand, or click its corners and click the last one again. End it where it began for a ring.</>}
          {!turnRunning && tool === "callup" && <>Click one of your towns for the new formations to form up nearest it.</>}
          {!turnRunning && tool === "fortify" && <>Draw the fortified line on the map. You choose how strong it is to be once it is drawn.</>}
          {!turnRunning && tool === "aircraft" && <>Click what the air unit is to strike. Its bombs fall inside the ring. Drag to move the map.</>}
          {!turnRunning && tool === "fleet" && station === "patrol" && <>Click the place at sea the fleet is to patrol. Drag to move the map.</>}
          {!turnRunning && tool === "fleet" && station === "attack" && <>Click the water where the fleet is to seek out the enemy's fleets. Drag to move the map.</>}
          {!turnRunning && tool === "fleet" && station === "hunt" && <>Click the water where the fleet is to hunt the enemy's troops at sea. Drag to move the map.</>}
          {!turnRunning && tool === "fleet" && station === "landing" && <>Click the coast to land the formations picked out on. Drag to move the map.</>}
          {!turnRunning && !drawing && supply && (
            <div data-oh-war-room-supply="">
              Supply: in amber your ground with its line still being laid or stretched thin, in red your ground cut off, and pale the enemy's ground cut off.
              {supplyKm2 && (supplyKm2.stretched > 0 || supplyKm2.cut > 0 || supplyKm2["theirs-cut"] > 0)
                ? (
                  <>
                    {supplyKm2.stretched > 0 && <> Stretched: about {supplyKm2.stretched.toLocaleString()} km².</>}
                    {supplyKm2.cut > 0 && <> Cut off: about {supplyKm2.cut.toLocaleString()} km².</>}
                    {supplyKm2["theirs-cut"] > 0 && <> The enemy's cut off: about {supplyKm2["theirs-cut"].toLocaleString()} km².</>}
                  </>
                )
                : unlaid > 0 ? <> {unlaid} regions of yours are not fully supplied.</> : <> All your ground is fully supplied.</>}
              {" "}<button type="button" onClick={onSupply} style={linkStyle}>Hide</button>
            </div>
          )}
          {!turnRunning && !drawing && picked.length > 0 && (
            <>{picked.length} picked out. <button type="button" onClick={onClear} style={linkStyle}>Clear</button></>
          )}
          {drawing && !turnRunning && <> <button type="button" onClick={() => onTool("pan")} style={linkStyle}>Cancel</button></>}
          {notice && <div role="alert" style={{ color: ALARM, marginTop: turnRunning || drawing || !none ? "0.25rem" : 0 }}>{notice}</div>}
        </div>
      )}
    </>
  );
};

export { ForcesRail };
