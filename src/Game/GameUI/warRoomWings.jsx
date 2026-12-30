/*! Open Historia — the war room's wings © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets also do an airforce full redesign" (the owner, 2026-12-07). The rail's Wings key puts out a plate beside it:
// the player's wings (runtime/forces/wings.js), one to pick out, and for the one picked what it can be sent to do
// (runtime/forces/ops.js `wing`, `rebase`, `buildwing`):
//
//   missions     hold the sky over a place, support the army there, strike a target, interdict, cut supply, strike shipping, hunt
//                submarines, scout: each a place clicked on the map (the line to the pointer is the accent's where it
//                reaches, grey and broken where it does not: no range is drawn); stand down; call off
//   its base     another airfield of the player's, clicked on the map, or a carrier of the player's with room
//   the factories   aircraft of a type laid down, ready when their type's days are done
//
// In the drawer, the wings as they stand. Like the rail, these only show and ask: the room (forcesRoom.jsx) sends every
// order through runtime/forcesWrites.js.

import { FactoryQuote, useFactoryQuote } from "./FactoryQuote.jsx";
import React, { useEffect, useState } from "react";
import { translateNow, uiString } from "../../runtime/translator.js";
import { setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { BONE, BONE_SOFT, STEEL, keyStyle, linkStyle, stencilStyle, trayStyle } from "./warRoomLook.js";

const softText = { color: BONE_SOFT, fontSize: "0.72rem", lineHeight: 1.4 };
const smallKey = (on, disabled) => ({ ...keyStyle(on, disabled), fontSize: "0.7rem", padding: "0.34rem 0.45rem" });
const selectStyle = { backgroundColor: "rgba(0,0,0,0.5)", border: `1px solid ${STEEL.sunkLine}`, borderRadius: "8px", color: BONE, flex: 1, fontFamily: "inherit", fontSize: "0.78rem", minWidth: 0, padding: "0.3rem 0.4rem" };

// The missions flown at a place clicked on the map, and what each needs of a wing's weapons.
export const PLACED_MISSIONS = Object.freeze(["patrol", "support", "strike", "interdict", "supply", "ships", "hunt", "scout"]);
const NEEDS = Object.freeze({ patrol: ["aircraft"], support: ["troops"], strike: ["troops", "bases"], interdict: ["troops"], supply: ["bases", "troops"], ships: ["ships"], hunt: ["submarines"], scout: [] });
// Whether a wing's type can fly a mission (`hits`: the kinds its weapons hit; `sees`: whether it finds anything).
export const fliesMission = (mission, { hits = [], sees = false } = {}) => (mission === "scout" ? sees : NEEDS[mission].some((kind) => hits.includes(kind)));

const MissionWord = ({ kind }) => {
  if (kind === "patrol") return <>holding the sky</>;
  if (kind === "support") return <>supporting the army</>;
  if (kind === "strike") return <>striking</>;
  if (kind === "interdict") return <>interdicting</>;
  if (kind === "supply") return <>cutting supply</>;
  if (kind === "ships") return <>striking shipping</>;
  if (kind === "hunt") return <>hunting submarines</>;
  if (kind === "scout") return <>scouting</>;
  if (kind === "grounded") return <>stood down</>;
  return <>on the ground</>;
};
const MissionKey = ({ kind }) => {
  if (kind === "patrol") return <>Hold the sky</>;
  if (kind === "support") return <>Support</>;
  if (kind === "strike") return <>Strike</>;
  if (kind === "interdict") return <>Interdict</>;
  if (kind === "supply") return <>Cut supply</>;
  if (kind === "ships") return <>Strike shipping</>;
  if (kind === "hunt") return <>Hunt submarines</>;
  return <>Scout</>;
};
const MISSION_HINTS = Object.freeze({
  patrol: "Its fighters take on the enemy's aircraft over a place: click it on the map",
  support: "Over your army about a place: click it on the map",
  strike: "The enemy's troops at a place, else the airfield or harbour there: click it on the map",
  interdict: "The enemy's troops on the march about a place: click it on the map",
  supply: "The supply line the enemy feeds his troops along, where it runs through a place: click it on the map",
  ships: "The enemy's fleets found about a place: click it on the map",
  hunt: "The enemy's submarines about a place: click it on the map",
  scout: "Find what is about a place: click it on the map",
});

const Heading = ({ children, style = null }) => (
  <div style={{ alignItems: "center", display: "flex", gap: "0.55rem", ...style }}>
    <div style={stencilStyle}>{children}</div>
    <div aria-hidden="true" style={{ background: "var(--oh-grey-border)", flex: 1, height: "1px" }} />
  </div>
);

const missionOf = (wing) => (wing.mission && wing.mission.state === "standing" ? wing.mission.kind : "");

//   wings      the player's wings, each with `typeName`, `hits`, `sees` (forcesRoom.jsx wingRows)
//   carriers   the player's carriers with room on their decks: [{ id, name }]
//   buildable  the air types the player's country may build: [{ id, name }]
//   onPick(id), onMission(kind), onOrder(mission | null), onBase(), onDeck(id), onBuild(type, count), onClose()
//   dropping   how many of the player's formations are picked out in the room, to fly in; canDrop, whether it has
//              aircraft that carry troops
export const WingsPlate = ({ world, game, isMobile, wings, picked, carriers = [], buildable = [], locked, tool, mission, dropping = 0, canDrop = false, onPick, onMission, onOrder, onBase, onDeck, onBuild, onClose }) => {
  const rail = useWarRoom((state) => state.rail);
  const jointCover = useWarRoom((state) => state.jointCover);
  const wing = wings.find((entry) => entry.id === picked) ?? null;
  useEffect(() => {
    if (!wing && wings.length > 0) onPick(wings[0].id);
  }, [wing, wings, onPick]);
  const [type, setType] = useState("");
  const [deck, setDeck] = useState("");
  const building = buildable.some((entry) => entry.id === type) ? type : buildable[0]?.id ?? "";
  const quote = useFactoryQuote(world, game, "air", building, buildable.length ? 1 : 0);
  const ship = carriers.some((entry) => entry.id === deck) ? deck : carriers[0]?.id ?? "";
  const off = locked || !wing;
  const placing = (kind) => tool === "aircraft" && mission === kind;
  return (
    <div role="dialog" aria-label="Wings" data-oh-war-room-wings="" style={besideRailStyle(rail, isMobile)}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <div style={{ ...stencilStyle, flex: 1, fontSize: "0.72rem" }}>Wings</div>
        <button type="button" onClick={onClose} style={linkStyle}>Close</button>
      </div>
      {wings.length === 0 && <div style={softText}>You have no air force.</div>}
      <div role="listbox" aria-label="Your wings" style={{ display: "flex", flexDirection: "column", gap: "0.2rem", maxHeight: "9rem", overflowY: "auto" }}>
        {wings.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="option"
            aria-selected={entry.id === picked}
            className="oh-tap"
            data-oh-war-room-wing-key={entry.id}
            onClick={() => onPick(entry.id)}
            style={{ ...trayStyle(entry.id === picked), alignItems: "baseline", color: BONE, cursor: "pointer", display: "flex", gap: "0.45rem", padding: "0.3rem 0.45rem", textAlign: "left" }}
          >
            <span data-no-translate style={{ flex: 1, fontSize: "0.78rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.name || entry.typeName}</span>
            <span style={{ ...softText, flex: "0 0 auto" }} title="Strength and readiness">{Math.round(entry.strength)}% · {Math.round(entry.ready)}% · <MissionWord kind={missionOf(entry)} /></span>
          </button>
        ))}
      </div>
      {wing && (
        <>
          <Heading style={{ marginTop: "0.2rem" }}>Missions</Heading>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            {PLACED_MISSIONS.filter((kind) => fliesMission(kind, wing)).map((kind) => (
              <button key={kind} type="button" className="oh-tap" aria-pressed={placing(kind)} data-oh-war-room-wing-mission={kind} disabled={off} onClick={() => onMission(kind)} title={MISSION_HINTS[kind]} style={smallKey(placing(kind), off)}><MissionKey kind={kind} /></button>
            ))}
            <button type="button" className="oh-tap" data-oh-war-room-wing-mission="grounded" disabled={off} onClick={() => onOrder({ kind: "grounded" })} title="Keep it on the ground: it is made fit again the faster" style={smallKey(missionOf(wing) === "grounded", off)}>Stand down</button>
            <button type="button" className="oh-tap" disabled={off || !wing.mission} onClick={() => onOrder(null)} style={smallKey(false, off || !wing.mission)}>Call off</button>
          </div>
          <Heading style={{ marginTop: "0.2rem" }}>Base</Heading>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
            <button type="button" className="oh-tap" aria-pressed={placing("base")} data-oh-war-room-wing-mission="base" disabled={off} onClick={onBase} title="Move it to your airfield nearest a place: click it on the map" style={smallKey(placing("base"), off)}>Change base</button>
            {wing.deckable && carriers.length > 0 && (
              <div style={{ display: "flex", flex: "1 1 9rem", gap: "0.35rem" }}>
                <select data-no-translate value={ship} disabled={off} onChange={(event) => setDeck(event.target.value)} aria-label="The carrier to go aboard" style={selectStyle}>
                  {carriers.map((entry) => <option key={entry.id} value={entry.id}>{translateNow(entry.name)}</option>)}
                </select>
                <button type="button" className="oh-tap" disabled={off || !ship} onClick={() => onDeck(ship)} style={smallKey(false, off || !ship)}>Go aboard</button>
              </div>
            )}
          </div>
        </>
      )}
      {canDrop && (
        <>
          <Heading style={{ marginTop: "0.2rem" }}>Airborne</Heading>
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            <div style={{ ...softText, flex: 1 }}>{dropping === 1 ? "1 formation picked out" : `${dropping} formations picked out`}</div>
            <button type="button" className="oh-tap" aria-pressed={placing("airborne")} data-oh-war-room-wing-mission="airborne" disabled={locked || dropping === 0} onClick={() => onMission("airborne")} title="Fly the formations picked out in the room to the ground you click, and take it" style={smallKey(placing("airborne"), locked || dropping === 0)}>Drop</button>
            <button type="button" className="oh-tap" aria-pressed={jointCover} data-oh-war-room-joint="cover" onClick={() => setWarRoom({ jointCover: !jointCover })} title="Your fighters within reach hold the sky over the drop" style={smallKey(jointCover, false)}>With fighter escort</button>
          </div>
        </>
      )}
      {buildable.length > 0 && (
        <>
          <Heading style={{ marginTop: "0.2rem" }}>Factories</Heading>
          <FactoryQuote value={quote} />
          <div style={{ display: "flex", gap: "0.35rem" }}>
            <select data-no-translate value={building} disabled={locked} onChange={(event) => setType(event.target.value)} aria-label="The aircraft to build" style={selectStyle}>
              {buildable.map((entry) => <option key={entry.id} value={entry.id}>{translateNow(entry.name)}</option>)}
            </select>
            <button type="button" className="oh-tap" data-oh-war-room-wing-build="" disabled={locked || quote?.blocked} onClick={() => onBuild(building, 1)} style={smallKey(false, locked || quote?.blocked)}>Build</button>
          </div>
        </>
      )}
    </div>
  );
};

// The player's wings, for the drawer: nothing when there are none.
export const WingsList = ({ wings, picked, onPick }) => {
  if (wings.length === 0) return null;
  return (
    <>
      <Heading style={{ marginTop: "0.8rem" }}>Wings</Heading>
      {wings.map((wing) => (
        <div key={wing.id} data-oh-war-room-wing={wing.id} style={{ ...trayStyle(wing.id === picked), display: "flex", gap: "0.55rem", marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div data-no-translate style={{ fontSize: "0.8rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{wing.name || wing.typeName}</div>
            <div style={softText}><span data-no-translate="">{uiString("Strength")} {Math.round(wing.strength)}% · {uiString("Readiness")} {Math.round(wing.ready)}%</span> · <MissionWord kind={missionOf(wing)} /></div>
          </div>
          <button type="button" className="oh-tap" onClick={() => onPick(wing.id)} title="Pick out this wing" style={{ ...linkStyle, alignSelf: "center", flex: "0 0 auto" }}>Pick</button>
        </div>
      ))}
    </>
  );
};
