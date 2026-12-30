/*! Open Historia — the war room's fleets © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "The war room should also be able to command fleets." And since "lets build a full naval war system into the war
// engine" (the owner, 2026-11-29), they are the forces engine's (runtime/forces/fleets.js, naval.js).
//
// The rail's Fleets key puts out a plate beside it (beside the map its orders are given on): the player's fleets, one
// to pick out, and for the one picked what it can be told (runtime/forces/ops.js `fleet`, `landing`, `build`):
//
//   orders       Patrol at, Seek battle about, or Hunt convoys about, a place clicked on the map; Put into port; Call off
//   a blockade   of a country the player is at war with, from the water off its coast nearest the fleet
//   an escort    of the player's transports and troops at sea
//   a landing    the formations picked out in the room carried across the sea and put ashore in the region clicked,
//                taking it, by the player's transports, the fleet picked escorting them
//   the yards    ships of a kind laid down, launched months later
//
// In the drawer, the fleets as they stand: kind, strength, and what each is doing. Like the rail, these only show and
// ask: the room (forcesRoom.jsx) sends every order through runtime/forcesWrites.js.

import { FactoryQuote, useFactoryQuote } from "./FactoryQuote.jsx";
import React, { useEffect, useState } from "react";
import { translateNow, uiString } from "../../runtime/translator.js";
import { fleetTypeName } from "../../runtime/forces/fleetNames.js";
import { isTransport } from "../../runtime/forces/fleets.js";
import { setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { BONE, BONE_SOFT, STEEL, keyStyle, linkStyle, stencilStyle, trayStyle } from "./warRoomLook.js";

const softText = { color: BONE_SOFT, fontSize: "0.72rem", lineHeight: 1.4 };
const smallKey = (on, disabled) => ({ ...keyStyle(on, disabled), fontSize: "0.7rem", padding: "0.34rem 0.45rem" });
const selectStyle = { backgroundColor: "rgba(0,0,0,0.5)", border: `1px solid ${STEEL.sunkLine}`, borderRadius: "8px", color: BONE, flex: 1, fontFamily: "inherit", fontSize: "0.78rem", minWidth: 0, padding: "0.3rem 0.4rem" };
const LIVE = new Set(["standing", "under-way"]);

// What a fleet is doing, as it stands.
const OrderWord = ({ fleet }) => {
  const order = fleet.order && LIVE.has(fleet.order.state) ? fleet.order : null;
  if (fleet.state === "fighting") return <>in action</>;
  if (!order) return fleet.state === "in-port" ? <>in port</> : fleet.state === "refitting" ? <>refitting</> : <>at sea</>;
  if (order.kind === "patrol") return <>patrolling</>;
  if (order.kind === "blockade") return <>blockading {order.against}</>;
  if (order.kind === "attack") return <>seeking battle</>;
  if (order.kind === "hunt") return <>hunting convoys</>;
  if (order.kind === "escort") return <>escorting</>;
  if (order.kind === "transport") return fleet.cargo?.length > 0 ? <>carrying troops to {order.landingName}</> : <>waiting for troops</>;
  if (order.kind === "port") return <>making for port</>;
  if (order.kind === "bombard") return <>shelling the shore</>;
  if (order.kind === "home") return <>changing its home harbour</>;
  if (order.kind === "mine") return <>laying mines</>;
  return <>under way</>;
};

// Its order, in words: what came of the last one, where it was stopped.
const OrderLine = ({ fleet }) => {
  const order = fleet.order;
  if (!order) return <>No standing order.</>;
  if (order.state === "stopped") return <>Its last order was given up: {order.reason}.</>;
  if (order.kind === "transport" && fleet.cargo?.length > 0) return <>{fleet.cargo.length === 1 ? "1 formation aboard" : `${fleet.cargo.length} formations aboard`}, to land in {order.landingName}.</>;
  return <><OrderWord fleet={fleet} />{order.sea ? <> in the {order.sea}</> : null}.</>;
};

// A heading stencilled on the plate, ruled off to the right (as the drawer's own are).
const Heading = ({ children, style = null }) => (
  <div style={{ alignItems: "center", display: "flex", gap: "0.55rem", ...style }}>
    <div style={stencilStyle}>{children}</div>
    <div aria-hidden="true" style={{ background: "var(--oh-grey-border)", flex: 1, height: "1px" }} />
  </div>
);

// A fleet's name as the player reads it: its own, else its country's and its ships'.
//   types   the scenario's unit types: a fleet is called by the name its scenario gives its type of ship
export const fleetTitle = (fleet, types) => fleet.name || `${fleet.owner} ${fleetTypeName(types, fleet).toLowerCase()}`;

//   fleets     the player's fleets (runtime/forces/fleets.js); picked, the id of the one picked out
//   enemies    the countries the player is at war with
//   cover      what the player has at sea to escort: { transports: [ids], troops: [ids] }
//   landing    how many of the player's formations are picked out in the room, to land
//   types      the scenario's unit types (runtime/unitTypeSets.js armsOf): what its ships are called, and the sea
//              types the player's country may build (`buildable`)
//   locked     nothing can be ordered now
//   tool, station   the tool in hand, and what a click orders for the fleet
//   onPick(id), onOrder(order | null), onPlace("patrol" | "attack" | "hunt" | "landing"), onBuild(kind, count), onClose()
export const FleetsPlate = ({ world, game, isMobile, fleets, picked, enemies, cover, landing, types = [], buildable = [], locked, tool, station, onPick, onOrder, onPlace, onBuild, onClose }) => {
  const rail = useWarRoom((state) => state.rail);
  const jointBombard = useWarRoom((state) => state.jointBombard);
  const jointCover = useWarRoom((state) => state.jointCover);
  const fleet = fleets.find((entry) => entry.id === picked) ?? null;
  // The first is picked out while none is (and when the one picked is gone).
  useEffect(() => {
    if (!fleet && fleets.length > 0) onPick(fleets[0].id);
  }, [fleet, fleets, onPick]);
  const [enemy, setEnemy] = useState("");
  const [kind, setKind] = useState("");
  const target = enemies.includes(enemy) ? enemy : enemies[0] ?? "";
  const building = buildable.some((type) => type.id === kind) ? kind : buildable[0]?.id ?? "";
  const quote = useFactoryQuote(world, game, "sea", building, buildable.length ? 1 : 0);
  const carrying = fleet?.cargo?.length > 0;
  const warship = fleet && !isTransport(fleet);
  const off = locked || !fleet || carrying;
  const placing = (kindOf) => tool === "fleet" && station === kindOf;
  const covering = [...cover.transports, ...cover.troops];
  return (
    <div role="dialog" aria-label="Fleets" data-oh-war-room-fleets="" style={besideRailStyle(rail, isMobile)}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <div style={{ ...stencilStyle, flex: 1, fontSize: "0.72rem" }}>Fleets</div>
        <button type="button" onClick={onClose} style={linkStyle}>Close</button>
      </div>
      {fleets.length === 0 && <div style={softText}>You have no fleets.</div>}
      <div role="listbox" aria-label="Your fleets" style={{ display: "flex", flexDirection: "column", gap: "0.2rem", maxHeight: "9rem", overflowY: "auto" }}>
        {fleets.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="option"
            aria-selected={entry.id === picked}
            className="oh-tap"
            data-oh-war-room-fleet-key={entry.id}
            onClick={() => onPick(entry.id)}
            style={{ ...trayStyle(entry.id === picked), alignItems: "baseline", color: BONE, cursor: "pointer", display: "flex", gap: "0.45rem", padding: "0.3rem 0.45rem", textAlign: "left" }}
          >
            <span data-no-translate style={{ flex: 1, fontSize: "0.78rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fleetTitle(entry, types)}</span>
            <span style={{ ...softText, flex: "0 0 auto" }}>{Math.round(entry.strength)}% · <OrderWord fleet={entry} /></span>
          </button>
        ))}
      </div>
      {fleet && (
        <>
          <div style={softText}><OrderLine fleet={fleet} /></div>
          {carrying && <div style={softText}>It takes no other order until the troops aboard are ashore.</div>}
          <Heading style={{ marginTop: "0.2rem" }}>Orders</Heading>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            <button type="button" className="oh-tap" aria-pressed={placing("patrol")} data-oh-war-room-fleet-order="patrol" disabled={off} onClick={() => onPlace("patrol")} title="Hold the water about a place: click it on the map" style={smallKey(placing("patrol"), off)}>Patrol at</button>
            <button type="button" className="oh-tap" aria-pressed={placing("attack")} data-oh-war-room-fleet-order="attack" disabled={off || !warship} onClick={() => onPlace("attack")} title="Go after the enemy's fleets about a place: click it on the map" style={smallKey(placing("attack"), off || !warship)}>Seek battle</button>
            <button type="button" className="oh-tap" aria-pressed={placing("hunt")} data-oh-war-room-fleet-order="hunt" disabled={off || !warship} onClick={() => onPlace("hunt")} title="Go after the enemy's troops at sea and his laden transports about a place: click it on the map" style={smallKey(placing("hunt"), off || !warship)}>Hunt convoys</button>
            <button type="button" className="oh-tap" aria-pressed={placing("bombard")} data-oh-war-room-fleet-order="bombard" disabled={off || !warship} onClick={() => onPlace("bombard")} title="Shell a place on the coast from the water off it: click it on the map" style={smallKey(placing("bombard"), off || !warship)}>Bombard</button>
            {fleet.kind === "minelayer" && <button type="button" className="oh-tap" aria-pressed={placing("mine")} data-oh-war-room-fleet-order="mine" disabled={off} onClick={() => onPlace("mine")} title="Lay a minefield on the water you click: the enemy's ships that cross it strike it" style={smallKey(placing("mine"), off)}>Lay mines</button>}
            <button type="button" className="oh-tap" data-oh-war-room-fleet-order="port" disabled={off} onClick={() => onOrder({ kind: "port" })} style={smallKey(false, off)}>Put into port</button>
            <button type="button" className="oh-tap" aria-pressed={placing("home")} data-oh-war-room-fleet-order="home" disabled={off} onClick={() => onPlace("home")} title="Make your harbour nearest a place its home: click it on the map" style={smallKey(placing("home"), off)}>Change home</button>
            <button type="button" className="oh-tap" disabled={off || !fleet.order} onClick={() => onOrder(null)} style={smallKey(false, off || !fleet.order)}>Call off</button>
          </div>
          {warship && enemies.length > 0 && (
            <>
              <Heading style={{ marginTop: "0.2rem" }}>Blockade a country</Heading>
              <div style={{ display: "flex", gap: "0.35rem" }}>
                <select data-no-translate value={target} disabled={off} onChange={(event) => setEnemy(event.target.value)} aria-label="The country to blockade" style={selectStyle}>
                  {enemies.map((name) => <option key={name} value={name}>{translateNow(name)}</option>)}
                </select>
                <button type="button" className="oh-tap" data-oh-war-room-fleet-order="blockade" disabled={off || !target} onClick={() => onOrder({ kind: "blockade", against: target })} style={smallKey(false, off || !target)}>Blockade</button>
              </div>
            </>
          )}
          {warship && covering.length > 0 && (
            <>
              <Heading style={{ marginTop: "0.2rem" }}>Escort</Heading>
              <div style={{ alignItems: "center", display: "flex", gap: "0.35rem" }}>
                <div style={{ ...softText, flex: 1 }}>{cover.transports.length > 0 ? <>Your transports under way</> : <>Your troops at sea</>}</div>
                <button type="button" className="oh-tap" data-oh-war-room-fleet-order="escort" disabled={off} onClick={() => onOrder({ kind: "escort", cover: covering })} style={smallKey(false, off)}>Escort</button>
              </div>
            </>
          )}
          <Heading style={{ marginTop: "0.2rem" }}>Land troops</Heading>
          <div style={{ alignItems: "center", display: "flex", gap: "0.35rem" }}>
            <div style={{ ...softText, flex: 1 }}>{landing > 0 ? <>{landing === 1 ? "1 formation picked out" : `${landing} formations picked out`}: click the coast to land them on.</> : <>Pick out formations in the room first.</>}</div>
            <button type="button" className="oh-tap" aria-pressed={placing("landing")} data-oh-war-room-fleet-order="landing" disabled={locked || landing === 0} onClick={() => onPlace("landing")} style={smallKey(placing("landing"), locked || landing === 0)}>Land</button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            <button type="button" className="oh-tap" aria-pressed={jointBombard} data-oh-war-room-joint="bombard" onClick={() => setWarRoom({ jointBombard: !jointBombard })} title="Your warships that can shell the shore bombard the beach" style={smallKey(jointBombard, false)}>With bombardment</button>
            <button type="button" className="oh-tap" aria-pressed={jointCover} data-oh-war-room-joint="cover" onClick={() => setWarRoom({ jointCover: !jointCover })} title="Your fighters within reach hold the sky over the beach" style={smallKey(jointCover, false)}>With air cover</button>
          </div>
        </>
      )}
      {buildable.length > 0 && (
        <>
          <Heading style={{ marginTop: "0.2rem" }}>Shipyards</Heading>
          <FactoryQuote value={quote} />
          <div style={{ display: "flex", gap: "0.35rem" }}>
            <select data-no-translate value={building} disabled={locked} onChange={(event) => setKind(event.target.value)} aria-label="The ships to build" style={selectStyle}>
              {buildable.map((type) => <option key={type.id} value={type.id}>{translateNow(type.name)}</option>)}
            </select>
            <button type="button" className="oh-tap" data-oh-war-room-fleet-order="build" disabled={locked || quote?.blocked} onClick={() => onBuild(building, 1)} style={smallKey(false, locked || quote?.blocked)}>Lay down</button>
          </div>
        </>
      )}
    </div>
  );
};

// The player's fleets, for the drawer: nothing when there are none.
//   onPick(id)   the fleet is picked out on the plate beside the rail
export const FleetsList = ({ fleets, picked, types = [], onPick }) => {
  if (fleets.length === 0) return null;
  return (
    <>
      <Heading style={{ marginTop: "0.8rem" }}>Fleets</Heading>
      <div style={{ ...softText, marginTop: "0.3rem" }}>Pick one to command it from the plate beside the map.</div>
      {fleets.map((fleet) => (
        <div key={fleet.id} data-oh-war-room-fleet={fleet.id} style={{ ...trayStyle(fleet.id === picked), display: "flex", gap: "0.55rem", marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div data-no-translate style={{ fontSize: "0.8rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fleetTitle(fleet, types)}</div>
            <div style={softText}><span data-no-translate="">{uiString("Strength")} {Math.round(fleet.strength)}%</span> · <OrderWord fleet={fleet} /></div>
            <div style={softText}><OrderLine fleet={fleet} /></div>
          </div>
          <button type="button" className="oh-tap" onClick={() => onPick(fleet.id)} title="Pick out this fleet" style={{ ...linkStyle, alignSelf: "center", flex: "0 0 auto" }}>Pick</button>
        </div>
      ))}
    </>
  );
};
