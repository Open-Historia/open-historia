/*! Open Historia — the war room on the forces engine: calling men up, and making an army © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The plates that stand beside the rail (forcesRail.jsx), as the fortified
// line's, the fleets' and the aircraft's do (warRoomFortify.jsx besideRailStyle):
//
//   Call up   a country keeps a part of its army under arms in peace and calls
//             up the rest when its commander says (runtime/forces/muster.js):
//             here the player says how many formations more, and may click one
//             of its towns on the map for them to form up nearest. They are new
//             formations, drafted from its men, and form up in its own towns as
//             the weeks pass, never on a border; none of those it has is moved.
//             Where the scenario has troop types of its own the country may
//             field (runtime/forces/troopTypes.js), they may all be of one
//             It stands while the Call up tool is in hand (Map/ForcesTools.jsx)
//   Army      the formations picked out put under one general, with a name: an
//             army is picked out and ordered as one
//   Stand down  those picked out, or all of them, withdrawn home or disbanded
//
// Both only show and ask: the panel (forcesRoom.jsx) writes.

import React, { useEffect, useState } from "react";
import { ServicePanel } from "./ServicePanel.jsx";
import { deploymentOf } from "../../runtime/forces/reinforcement.js";
import { atWarWith } from "../../runtime/forces/ops.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { FactoryQuote, useFactoryQuote } from "./FactoryQuote.jsx";
import { uiString } from "../../runtime/translator.js";
import { useWarRoom } from "../Map/warRoomStore.js";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { BONE, BONE_SOFT, STEEL, keyStyle, linkStyle, stencilStyle } from "./warRoomLook.js";

const softText = { color: BONE_SOFT, fontSize: "0.72rem", lineHeight: 1.4 };
const Name = ({ children }) => <span data-no-translate>{children}</span>;
const fieldStyle = { backgroundColor: "rgba(0,0,0,0.3)", border: `1px solid ${STEEL.sunkLine}`, borderRadius: "8px", boxSizing: "border-box", color: BONE, fontFamily: "inherit", fontSize: "0.8rem", outline: "none", padding: "0.35rem 0.5rem", width: "100%" };

//   under      how many formations the player's country has under arms
//   coming     how many it is calling up that have not come yet
//   reserve    how many more it could still call up
//   town       the town clicked on the map that they are to form up nearest, by its name ("" for none)
//   types      the scenario's troop types the country may field: [{ id, name }]
//   locked     nothing can be ordered now
//   onCall(count, unitType, destination) with an optional fixed recipient.
//   onRally sends already mustered, idle units to the displayed order.
const t = key => uiString(key);
const receiverName = (a, index) => a.name || a.general || t("Army") + " " + (index + 1);
const directive = order => {
  if (order.kind === "take") return t("Take territory");
  if (order.arrows || order.kind === "attack") return t("Advance");
  if (order.shape === "line" || order.shape === "border") return t("Front line");
  if (order.kind === "move") return t("Move");
  if (order.kind === "withdraw") return t("Withdraw");
  return t("Hold");
};
export const CallUpPlate = ({ world, game, isMobile, under, coming, reserve, service, capacity, people, town = "", types = [], locked, onCall,
  onAnyTown = () => {}, onClose, armies = [], forces, player, wars, placeName, onRally }) => {
  const rail = useWarRoom((state) => state.rail);
  const most = Math.max(0, reserve);
  const [asked, setCount] = useState(() => Math.min(most, Math.max(1, Math.round(most / 4))));
  const [chosenType, setType] = useState("");
  const [destination, sendTo] = useState("");
  const auto = armies.find(a => a.reinforce);
  const selected = destination ? armies.find(a => a.id === destination) : auto;
  const missing = !!destination && destination !== "reserve" && !selected;
  const deployment = selected && forces && deploymentOf(forces,
    forces.armies.find(a => a.id === selected.id && nameKey(a.owner) === nameKey(player)), atWarWith(wars, player));
  const order = deployment?.order;
  const target = order?.target || (order?.shape === "border" && order.shapeAt);
  const pending = new Map();
  for (const batch of forces?.callups ?? []) {
    if (nameKey(batch.owner) !== nameKey(player)) continue;
    const id = batch.destination ?? "";
    pending.set(id, (pending.get(id) ?? 0) + batch.want - batch.raised);
  }
  const route = id => {
    if (!id) return t("Automatic") + " · " + (auto ? receiverName(auto, armies.indexOf(auto)) : t("Unassigned"));
    const index = armies.findIndex(a => a.id === id);
    return index >= 0 ? receiverName(armies[index], index) : t("Reserve");
  };
  // (A type that is no longer one it may field is none.)
  const unitType = types.some((type) => type.id === chosenType) ? chosenType : "";
  // (What is left to call changes as men are called: the number asked for is never more than it.)
  const count = Math.max(most > 0 ? 1 : 0, Math.min(asked, most));
  const quote = useFactoryQuote(world, game, "land", unitType, count);
  const off = locked || most === 0 || missing;
  const step = (by) => setCount(Math.max(1, Math.min(most, count + by)));
  return (
    <div role="dialog" aria-label="Call up" data-oh-war-room-callup="" style={besideRailStyle(rail, isMobile)}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <div style={{ ...stencilStyle, flex: 1 }}>Call up</div>
        <button type="button" onClick={onClose} style={linkStyle}>Close</button>
      </div>
      <div style={softText}>
        {under} formations under arms.
        {coming > 0 && <> {coming} more are on their way.</>}
        {most > 0 ? <> {most} more can be called up.</> : null}
      </div>
      <ServicePanel service={service} capacity={capacity} people={people} details />
      <div data-no-translate="" style={{ display: "grid", gap: ".32rem", ...softText }}>
        <label style={{ display: "grid", gap: ".22rem", color: BONE }}>
          <b>{t("Deployment destination")}</b>
          <select aria-label={t("Deployment destination")} data-oh-callup-destination="" value={destination}
            disabled={locked} onChange={event => sendTo(event.target.value)} style={{ ...fieldStyle, colorScheme: "dark", minWidth: 0 }}>
            <option value="">{route("")}</option>
            <option value="reserve">{t("Keep in reserve")}</option>
            {missing && <option disabled value={destination}>{t("That army is not yours.")}</option>}
            {armies.map((a, index) => <option value={a.id} key={a.id}>{receiverName(a, index)} · {a.count}</option>)}
          </select>
        </label>
        <div data-oh-callup-route="" aria-live="polite" style={{ overflowWrap: "anywhere" }}>
          <span>{town || t("Any town")} → </span>
          <b style={{ color: BONE }}>{route(destination)}</b>
          {order && <> → {directive(order)}{target && <> · <bdi>{placeName(target)}</bdi></>}</>}
        </div>
        <span>{missing ? t("The army has changed. Review it again.")
          : destination === "reserve" ? t("These divisions stay at their muster towns until you assign them.")
            : !selected ? t("Choose a receiving army at any time to collect unassigned recruits.")
              : !order ? t("This army has no shared order. New divisions will wait for one.")
                : t("New divisions join this army and follow its current order.")}</span>
        {!!deployment?.idle.length && <button type="button" className="oh-tap" disabled={locked}
          style={{ ...keyStyle(false, locked), justifyContent: "center", whiteSpace: "normal" }} data-oh-callup-rally=""
          onClick={() => onRally({ op: "rally", army: selected.id, order: order.id, units: deployment.idle })}>
          {t("Send idle divisions")} · {deployment.idle.length}
        </button>}
        {pending.size > 0 && <div style={{ borderTop: "1px solid " + STEEL.sunkLine, paddingTop: ".25rem" }}>
          {Array.from(pending, ([key, amount]) => <div key={key} style={{ overflowWrap: "anywhere" }}>
            {amount} → {route(key)}
          </div>)}
        </div>}
      </div>
      {most > 0 && (
        <>
          <div style={{ alignItems: "center", display: "flex", gap: "0.35rem" }}>
            <button type="button" className="oh-tap" aria-label="Fewer" disabled={off || count <= 1} onClick={() => step(-1)} style={{ ...keyStyle(false, off || count <= 1), justifyContent: "center", minWidth: "2.1rem" }}>−</button>
            <input
              type="number"
              aria-label="Formations to call up"
              data-oh-war-room-callup-count=""
              min={1}
              max={most}
              value={count}
              disabled={off}
              onChange={(event) => {
                const value = Math.round(Number(event.target.value));
                if (Number.isFinite(value)) setCount(Math.max(1, Math.min(most, value)));
              }}
              style={{ ...fieldStyle, textAlign: "center", width: "4.6rem" }}
            />
            <button type="button" className="oh-tap" aria-label="More" disabled={off || count >= most} onClick={() => step(1)} style={{ ...keyStyle(false, off || count >= most), justifyContent: "center", minWidth: "2.1rem" }}>+</button>
            <button type="button" className="oh-tap" disabled={off} onClick={() => setCount(most)} style={{ ...linkStyle, marginLeft: "0.2rem" }}>All</button>
          </div>
          {types.length > 0 && (
            <label style={{ ...softText, display: "grid", gap: "0.2rem" }}>
              Of unit type
              <select aria-label="Of unit type" data-oh-war-room-callup-type="" disabled={off} value={unitType} onChange={(event) => setType(event.target.value)} style={{ ...fieldStyle, colorScheme: "dark" }}>
                <option value="">As your army is raised</option>
                {types.map((type) => <option key={type.id} value={type.id} data-no-translate>{type.name}</option>)}
              </select>
            </label>
          )}
          <FactoryQuote value={quote} />
          <div data-oh-war-room-callup-town="" style={softText}>
            {town
              ? <>They form up in your towns nearest <Name>{town}</Name> as the weeks pass. <button type="button" onClick={onAnyTown} style={linkStyle}>Any town</button></>
              : <>They form up in your own towns as the weeks pass. Click one of your towns on the map to have them form up nearest it.</>}
          </div>
          <div style={{ display: "flex", gap: "0.3rem" }}>
            <button type="button" className="oh-tap" disabled={off || count < 1} onClick={() => onCall(count, unitType, destination)} style={keyStyle(true, off || count < 1)}>Call them up</button>
          </div>
        </>
      )}
    </div>
  );
};

// Stand down: the formations picked out, or with none picked out all of the player's, sent home. Withdrawn, they
// break off and march to the country's towns nearest them, and can be sent back to where they stood; stood down,
// they are disbanded and their men go home (runtime/forces/ops.js standdown), asked twice, in the page.
//   picked     how many are picked out; all, how many the player has
//   home       the town most of them would withdraw to, by its name ("" where the country has none)
//   locked     nothing can be ordered now
//   onWithdraw(), onStandDown(), onClose()
export const StandDownPlate = ({ isMobile, picked, all, home = "", locked, onWithdraw, onStandDown, onClose }) => {
  const rail = useWarRoom((state) => state.rail);
  const [sure, setSure] = useState(false);
  const count = picked > 0 ? picked : all;
  // The parent keys the plate by the actual target IDs, including the all-army case.
  const off = locked || count === 0;
  return (
    <div role="dialog" aria-label="Stand down" data-oh-war-room-standdown="" style={besideRailStyle(rail, isMobile)}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <div style={{ ...stencilStyle, flex: 1 }}>Stand down</div>
        <button type="button" onClick={onClose} style={linkStyle}>Close</button>
      </div>
      <div style={softText}>{picked > 0 ? <>The {picked} picked out.</> : <>None is picked out: all {all} of your formations.</>}</div>
      <div style={softText}>
        {home
          ? <>Withdrawn, they break off and march to your towns nearest them, most to <Name>{home}</Name>. You can send them back.</>
          : <>Your country has no town to withdraw them to.</>}
      </div>
      <div style={{ display: "flex", gap: "0.3rem" }}>
        <button type="button" className="oh-tap" disabled={off || !home} onClick={onWithdraw} style={keyStyle(false, off || !home)}>Withdraw home</button>
      </div>
      <div style={softText}>Stood down, they are disbanded and their men go home.</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
        {!sure && <button type="button" className="oh-tap" disabled={off} onClick={() => setSure(true)} style={keyStyle(false, off)}>Stand them down</button>}
        {sure && (
          <>
            <button type="button" className="oh-tap" disabled={off} onClick={onStandDown} data-oh-war-room-standdown-sure="" style={keyStyle(true, off)}>Stand down {count}</button>
            <button type="button" className="oh-tap" onClick={() => setSure(false)} style={keyStyle(false, false)}>Cancel</button>
          </>
        )}
      </div>
    </div>
  );
};

//   picked     how many formations are picked out
//   army       the army they are all of, where they are of one: { id, name, general }; null otherwise
//   locked     nothing can be ordered now
//   onForm({ name, general })   those picked out are made an army (or, of one already, it is renamed)
//   onDisperse()                the army they are of is broken up: its formations stay
//   onClose()
export const ArmyPlate = ({ isMobile, picked, army, locked, onForm, onDisperse, onClose }) => {
  const rail = useWarRoom((state) => state.rail);
  const [name, setName] = useState(army?.name ?? "");
  const [general, setGeneral] = useState(army?.general ?? "");
  // (Another army picked out: its own name and general are what is shown.)
  const armyId = army?.id ?? "";
  useEffect(() => {
    setName(army?.name ?? "");
    setGeneral(army?.general ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [armyId]);
  const off = locked || picked === 0;
  return (
    <div role="dialog" aria-label="Army" data-oh-war-room-army="" style={besideRailStyle(rail, isMobile)}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <div style={{ ...stencilStyle, flex: 1 }}>Army</div>
        <button type="button" onClick={onClose} style={linkStyle}>Close</button>
      </div>
      <div style={softText}>
        {army ? <>The {picked} picked out are one army.</> : <>The {picked} picked out become one army, under one general.</>}
      </div>
      <input type="text" aria-label="The army's name" placeholder="Name" maxLength={80} value={name} disabled={off} onChange={(event) => setName(event.target.value)} style={fieldStyle} />
      <input type="text" aria-label="Its general" placeholder="General" maxLength={80} value={general} disabled={off} onChange={(event) => setGeneral(event.target.value)} style={fieldStyle} />
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
        <button type="button" className="oh-tap" disabled={off} onClick={() => onForm({ name, general })} style={keyStyle(true, off)}>{army ? <>Rename</> : <>Form the army</>}</button>
        {army && <button type="button" className="oh-tap" disabled={locked} onClick={onDisperse} style={keyStyle(false, locked)}>Break it up</button>}
      </div>
    </div>
  );
};
