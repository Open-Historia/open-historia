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

import React, { useEffect, useState } from "react";
import { FactoryQuote, useFactoryQuote } from "./FactoryQuote.jsx";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { linkStyle } from "./warRoomLook.js";
import { assigned, filterWings, missionOf, resting, wingCanFly } from "./wingRoster.js";
import "./wingRoster.css";

export const PLACED_MISSIONS = Object.freeze(["patrol", "support", "strike", "interdict", "supply", "ships", "hunt", "scout"]);
export const fliesMission = wingCanFly;
const MISSIONS = {
  patrol: "Hold the sky", support: "Support", strike: "Strike", interdict: "Disrupt movement",
  supply: "Cut supply", ships: "Strike shipping", hunt: "Hunt submarines", scout: "Air reconnaissance",
  base: "Change base", airborne: "Drop troops", grounded: "Rest and refit",
};
const WORDS = {
  patrol: "holding the sky", support: "supporting the army", strike: "striking",
  interdict: "interdicting", supply: "cutting supply", ships: "striking shipping",
  hunt: "hunting submarines", scout: "scouting", grounded: "stood down",
};
const stateOf = wing => t(WORDS[missionOf(wing)] || "on the ground");
const titleOf = wing => wing.name || translateNow(wing.typeName);
const searchText = wing => [stateOf(wing), translateNow(wing.typeName), translateNow(wing.stationName)].join(" ");
const MISSION_HINTS = Object.freeze({
  base: "Move it to your airfield nearest a place: click it on the map",
  airborne: "Fly the formations picked out in the room to the ground you click, and take it",
  grounded: "Keep it on the ground: it is made fit again the faster",
  patrol: "Its fighters take on the enemy's aircraft over a place: click it on the map",
  support: "Over your army about a place: click it on the map",
  strike: "The enemy's troops at a place, else the airfield or harbour there: click it on the map",
  interdict: "The enemy's troops on the march about a place: click it on the map",
  supply: "The supply line the enemy feeds his troops along, where it runs through a place: click it on the map",
  ships: "The enemy's fleets found about a place: click it on the map",
  hunt: "The enemy's submarines about a place: click it on the map",
  scout: "Find what is about a place: click it on the map",
});


const WingMark = () => (
  <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 1C13.2 1 13.7 3.2 13.7 4.8V8.6L22 14V16L13.5 13.6L13 18.5L16 20.5V22L12 21L8 22V20.5L11 18.5L10.5 13.6L2 16V14L10.3 8.6V4.8C10.3 3.2 10.8 1 12 1Z"/>
  </svg>
);
const percent = value => Math.round(value) + "%";
const filters = [
  ["", "All"], ["assigned", "On mission"], ["idle", "Idle"], ["rest", "Needs rest"],
];

function Roster({ wings, picked, onPick, compact = false }) {
  const [query, search] = useState("");
  const [filter, show] = useState("");
  const [limit, setLimit] = useState(48);
  const rows = filterWings(wings, query, filter, searchText);
  const counts = [wings.length, wings.filter(assigned).length];
  counts.push(wings.length - counts[1], wings.filter(resting).length);
  return (
    <div className="oh-wing-roster" data-compact={compact || undefined} data-no-translate="">
      {!compact && <div className="oh-wing-heading"><WingMark />{t("Wings")} · {wings.length}</div>}
      <div className="oh-wing-filters">
        <input type="search" value={query} aria-label={t("Search wings")} placeholder={t(compact ? "Search…" : "Search wings")}
          onChange={event => { search(event.target.value); setLimit(48); }} />
        <select aria-label={t("Your wings")} value={filter}
          onChange={event => { show(event.target.value); setLimit(48); }}>
          {filters.map(([id, name], i) => <option key={id} value={id}>{t(name)} · {counts[i]}</option>)}
        </select>
      </div>
      <div role="group" className="oh-wing-list" aria-label={t("Your wings")}>
        {rows.slice(0, limit).map(entry => (
          <button type="button" className="oh-tap oh-wing-row" key={entry.id} aria-pressed={entry.id === picked}
            data-oh-war-room-wing-key={compact ? entry.id : undefined} data-oh-war-room-wing={compact ? undefined : entry.id}
            title={[titleOf(entry), translateNow(entry.typeName), translateNow(entry.stationName), stateOf(entry)].filter(Boolean).join(" · ")}
            onClick={() => onPick(entry.id)}>
            <span className="oh-wing-main">
              <strong><bdi>{titleOf(entry)}</bdi></strong>
              <span>{entry.stationName && <><bdi>{translateNow(entry.stationName)}</bdi> · </>}{stateOf(entry)}</span>
            </span>
            <span className="oh-wing-score" data-low={resting(entry)}>
              <span>{t("Readiness")}</span><bdi>{percent(entry.ready)}</bdi>
              <span className="oh-wing-meter" aria-hidden="true"><i style={{ width: percent(entry.ready) }} /></span>
            </span>
          </button>
        ))}
        {rows.length > limit && <button type="button" onClick={() => setLimit(limit + 48)} style={linkStyle}>{t("Show more")}</button>}
        {!rows.length && <span role="status">{t("No matches")}</span>}
      </div>
    </div>
  );
}

function Station({ wing, onLocate }) {
  const station = wing.stationName ? translateNow(wing.stationName)
    : wing.station.map(value => value.toFixed(2) + "°").join("  ");
  return <section className="oh-wing-station">
    <div className="oh-wing-caption">
      <strong><bdi>{titleOf(wing)}</bdi></strong>
      {wing.name && <span>{translateNow(wing.typeName)}</span>}
    </div>
    <div className="oh-wing-data">
      {[[t("Strength"), percent(wing.strength)], [t("Readiness"), percent(wing.ready)],
        [t("Flight range"), wing.range > 0 ? wing.range + " " + t("km") : "—"]].map(([key, value]) => (
        <span key={key}><small>{key}</small><bdi>{value}</bdi></span>
      ))}
    </div>
    <div className="oh-wing-base">
      <button type="button" style={linkStyle} onClick={() => onLocate(wing.station)} title={t("Show on map")}
        data-oh-part="wings.locate"><span aria-hidden="true">⌖ </span><bdi>{station}</bdi></button>
      <span>{stateOf(wing)}</span>
    </div>
    {resting(wing) && <small className="oh-wing-warning">{t("Needs rest")} · {t(MISSION_HINTS.grounded)}</small>}
    {wing.mission?.state === "stopped" && wing.mission.reason && <small className="oh-wing-warning">{t(wing.mission.reason)}</small>}
    {(wing.board || wing.rebase) && <small>{t("Change base")} · {t("Pending")}</small>}
  </section>;
}

export const WingsList = props => props.wings.length ? <Roster {...props} /> : null;

export function WingsPlate({ world, game, isMobile, wings, picked, carriers = [], buildable = [], locked, tool, mission,
  dropping = 0, canDrop = false, onPick, onLocate, onMission, onOrder, onBase, onDeck, onBuild, onCancel, onClose }) {
  const rail = useWarRoom(state => state.rail);
  const jointCover = useWarRoom(state => state.jointCover);
  const wing = wings.find(entry => entry.id === picked) ?? null;
  useEffect(() => {
    if (!wing && wings.length) onPick(wings[0].id);
  }, [wing, wings, onPick]);
  const [type, setType] = useState("");
  const [deck, setDeck] = useState("");
  const building = buildable.some(entry => entry.id === type) ? type : buildable[0]?.id ?? "";
  const quote = useFactoryQuote(world, game, "air", building, buildable.length ? 1 : 0);
  const ship = carriers.some(entry => entry.id === deck) ? deck : carriers[0]?.id ?? "";
  const placing = wing && tool === "aircraft" && MISSION_HINTS[mission];
  const step = direction => {
    const index = wings.findIndex(row => row.id === picked);
    onPick(wings[(index + direction + wings.length) % wings.length].id);
  };
  const style = { ...besideRailStyle(rail, isMobile), width: "23rem", maxWidth: rail > 0
    ? `calc(100vw - ${rail}px - 2.3rem)` : "calc(100vw - 7.5rem)" };
  return <div role="dialog" className="oh-wing-plate" data-no-translate="" aria-label={t("Wings")}
    data-oh-war-room-wings="" style={style}>
    <div className="oh-wing-heading">
      <WingMark /><strong>{t("Wings")} · {wings.length}</strong>
      {!isMobile && !placing && wings.length > 1 && <div className="oh-wing-line" dir="ltr">
        <button type="button" aria-label={t("Previous")} title={t("Previous")} onClick={() => step(-1)}>‹</button>
        <button type="button" aria-label={t("Next")} title={t("Next")} onClick={() => step(1)}>›</button>
      </div>}
      <button type="button" onClick={onClose} data-oh-part="wings.close" style={linkStyle}>{t("Close")}</button>
    </div>
    {!wings.length && <span>{t("You have no air force.")}</span>}
    {placing ? (
      <div className="oh-wing-aim" role="status">
        <b>{titleOf(wing)} · {t(MISSIONS[mission])}</b>
        <span>{t(MISSION_HINTS[mission])}</span>
        <button type="button" className="oh-tap" data-oh-part="wings.cancel" onClick={onCancel}>{t("Cancel")}</button>
      </div>
    ) : <>
      {isMobile && wings.length > 0 && <Roster wings={wings} picked={picked} onPick={onPick} compact />}
      {wing && <>
        <Station wing={wing} onLocate={onLocate} />
        <h3>{t("Missions")}</h3>
        <div className="oh-wing-orders">
          {PLACED_MISSIONS.filter(kind => fliesMission(kind, wing)).map(kind => (
            <button type="button" key={kind} aria-pressed={missionOf(wing) === kind} data-oh-war-room-wing-mission={kind}
              disabled={locked} onClick={() => onMission(kind)} title={t(MISSION_HINTS[kind])}>{t(MISSIONS[kind])}</button>
          ))}
          <button type="button" data-oh-war-room-wing-mission="grounded" aria-pressed={missionOf(wing) === "grounded"}
            disabled={locked} onClick={() => onOrder({ kind: "grounded" })} title={t(MISSION_HINTS.grounded)}>{t("Rest and refit")}</button>
          <button type="button" data-oh-part="wings.recall" disabled={locked || !wing.mission} onClick={() => onOrder(null)}>{t("Call off")}</button>
          <button type="button" data-oh-war-room-wing-mission="base" disabled={locked} onClick={onBase}
            title={t(MISSION_HINTS.base)}>{t("Change base")}</button>
        </div>
        {wing.deckable && carriers.length > 0 && (
          <div className="oh-wing-line">
            <select value={ship} disabled={locked} onChange={event => setDeck(event.target.value)} aria-label={t("The carrier to go aboard")}>
              {carriers.map(entry => <option key={entry.id} value={entry.id}>{translateNow(entry.name)}</option>)}
            </select>
            <button type="button" disabled={locked || !ship} onClick={() => onDeck(ship)}>{t("Go aboard")}</button>
          </div>
        )}
      </>}
      {canDrop && <>
        <h3>{t("Airborne troops")} · {dropping}</h3>
        <div className="oh-wing-line">
          <button type="button" data-oh-war-room-wing-mission="airborne" disabled={locked || !dropping}
            onClick={() => onMission("airborne")} title={t(MISSION_HINTS.airborne)}>{t(MISSIONS.airborne)}</button>
          <button type="button" aria-pressed={jointCover} data-oh-war-room-joint="cover"
            onClick={() => setWarRoom({ jointCover: !jointCover })}
            title={t("Your fighters within reach hold the sky over the drop")}>{t("With fighter escort")}</button>
        </div>
      </>}
      {!!buildable.length && <>
        <h3>{t("Factories")}</h3>
        <div className="oh-wing-line">
          <select value={building} disabled={locked} onChange={event => setType(event.target.value)} aria-label={t("The aircraft to build")}>
            {buildable.map(entry => <option key={entry.id} value={entry.id}>{translateNow(entry.name)}</option>)}
          </select>
          <button type="button" data-oh-war-room-wing-build="" disabled={locked || quote?.blocked}
            onClick={() => onBuild(building, 1)}>{t("Build")}</button>
        </div>
        <FactoryQuote value={quote} />
      </>}
    </>}
  </div>;
}
