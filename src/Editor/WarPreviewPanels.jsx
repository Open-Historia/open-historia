/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// What the War workspace's tabs show of the forces engine's own reading of the
// map (warPreview.js, worked out in a worker: useWarPreview.js), beside what
// each tab edits. Read only: nothing here changes the document.
//
//   OpeningForces   the Forces tab: each country's count of what a game made
//                   from the map begins with, split into placed, raised at
//                   home and on fronts; an arm a country placed anything of
//                   is marked As placed, and what of it could not be stood
//                   anywhere is counted
//   FrontsList      the Fronts tab: each starting front, each side's members
//                   with their stretch of border and how many stand on it, and
//                   by name each member that shares no border with the other
//                   side, whom the game passes over
//   GoingKey        the Ground tab's key to the going overlay
//   WeatherAhead    the Climate tab: the weather at the region picked on the
//                   map, from a day picked on a slider
//   SeaAirFound     the Sea and air tab: how many harbours, waters and
//                   airfields the engine finds

import { matchesCountrySearch } from "../runtime/countrySearch.js";
import { useMemo, useState } from "react";
import { Row, Toggle } from "./fields.jsx";
import { pillButton } from "./editorStyles.js";
import { WorkspaceMore, WorkspaceSearch, workspaceCard, workspaceMuted } from "./EditorWorkspaceControls.jsx";
import { addGameDays } from "../runtime/gameDates.js";
import { WATER_TINTS, goingFill } from "./warPreviewLayers.js";

const SHOWN_FIRST = 12;
const warn = { fontSize: 11.5, lineHeight: 1.45, color: "#fbbf24" };
const head = { fontSize: 12.5, fontWeight: 700 };
const Swatch = ({ color, size = 12, round = false }) => (
  <span aria-hidden="true" style={{ width: size, height: size, flexShrink: 0, borderRadius: round ? "50%" : 3, background: color, boxShadow: "0 0 0 1px rgba(0,0,0,0.5)" }} />
);

// The in-use line under a tab's overlay: worked out, being worked out, or not.
export const PreviewStatus = ({ preview }) => {
  if (preview?.error) return <div style={warn}>The engine could not read this map.</div>;
  if (preview?.busy && !preview?.value) return <div style={workspaceMuted}>Reading the map as the engine does…</div>;
  return null;
};

// The switch for a tab's overlay on the map.
export const OverlaySwitch = ({ label, title, value, onChange }) => (
  <Row label={label} title={title}>
    <Toggle value={value} onChange={onChange} />
  </Row>
);

// ---- Forces ---------------------------------------------------------------------------------------------------------

const ArmLine = ({ label, parts, asPlaced, left }) => {
  const total = parts.reduce((sum, [count]) => sum + count, 0);
  if (total === 0 && !asPlaced) return null;
  return (
    <div style={{ ...workspaceMuted, display: "flex", flexWrap: "wrap", gap: 6, alignItems: "baseline" }}>
      <span style={{ minWidth: 74, color: "var(--oh-ui-text, white)" }}>{`${label} ${total}`}</span>
      {parts.filter(([count]) => count > 0).map(([count, text]) => <span key={text}>{`${count} ${text}`}</span>)}
      {asPlaced && <span title="A country that places any unit of an arm begins with exactly what it placed of it, and none is raised" style={{ color: "#2bc1f3", fontWeight: 700 }}>As placed</span>}
      {left > 0 && <span style={{ color: "#fbbf24" }}>{`${left} placed could not be stood anywhere`}</span>}
    </div>
  );
};

export const OpeningForces = ({ value, polityName = (key) => key, colorOf = () => "#777" }) => {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(SHOWN_FIRST);
  const rows = useMemo(() => {
    const words = query.trim().toLowerCase();
    const all = Array.isArray(value?.tallies) ? value.tallies : [];
    return words ? all.filter((row) => matchesCountrySearch(words, polityName(row.owner), row.owner) || `${polityName(row.owner)} ${row.owner}`.toLowerCase().includes(words)) : all;
  }, [value, query, polityName]);
  if (!value) return null;
  const visible = rows.slice(0, shown);
  return (
    <>
      {value.wars && value.wars.land === false && <div style={warn}>This scenario has no land war: its forces are never fought with.</div>}
      {value.wars && value.wars.navies === false && <div style={workspaceMuted}>No navies in this scenario's wars.</div>}
      {value.wars && value.wars.air === false && <div style={workspaceMuted}>No aircraft in this scenario's wars.</div>}
      <WorkspaceSearch value={query} onChange={(text) => { setQuery(text); setShown(SHOWN_FIRST); }} placeholder="Find a country..." />
      <div role="list" aria-label="Opening forces by country" style={{ display: "grid", gap: 5 }}>
        {visible.map((row) => (
          <div role="listitem" key={row.owner} style={{ ...workspaceCard, padding: "7px 9px", display: "grid", gap: 3 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <Swatch color={colorOf(row.owner)} round />
              <span data-no-translate style={{ ...head, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{polityName(row.owner)}</span>
            </div>
            <ArmLine label="Formations" parts={[[row.land.placed, "placed"], [row.land.home, "at home"], [row.land.fronts, "on fronts"]]} asPlaced={row.land.asPlaced} left={row.land.left} />
            <ArmLine label="Fleets" parts={[[row.sea.placed, "placed"], [row.sea.raised, "raised"]]} asPlaced={row.sea.asPlaced} left={row.sea.left} />
            <ArmLine label="Wings" parts={[[row.air.placed, "placed"], [row.air.raised, "raised"]]} asPlaced={row.air.asPlaced} left={row.air.left} />
          </div>
        ))}
      </div>
      {rows.length === 0 && <div style={workspaceMuted}>No country matches.</div>}
      <WorkspaceMore shown={visible.length} total={rows.length} onMore={() => setShown((count) => count + SHOWN_FIRST)} />
    </>
  );
};

// ---- Fronts ---------------------------------------------------------------------------------------------------------

const STANCE_LABELS = { hold: "Hold", "dig in": "Dig in", advance: "Advance" };
// Names, by their polities' names, as one or the other (`type` "disjunction"), or one and the other ("conjunction"), in
// the page's own language (the browser knows its "or" and its "and").
export const namesOf = (names, polityName, type = "disjunction") => {
  const list = names.map(polityName);
  const language = (typeof document !== "undefined" && document.documentElement?.lang) || "en";
  try {
    return new Intl.ListFormat(language, { type }).format(list);
  } catch {
    return new Intl.ListFormat("en", { type }).format(list);
  }
};

export const FrontsList = ({ value, polityName = (key) => key, colorOf = () => "#777", onLocate }) => {
  const fronts = Array.isArray(value?.fronts) ? value.fronts : [];
  if (!value) return null;
  if (fronts.length === 0) return <div style={workspaceMuted}>This scenario begins with no fronts.</div>;
  return (
    <div style={{ display: "grid", gap: 7 }}>
      {fronts.map((front, at) => (
        <div key={at} style={{ ...workspaceCard, display: "grid", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span data-no-translate style={{ ...head, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{front.name || "Unnamed front"}</span>
            <span style={workspaceMuted}>{front.war ? "At war" : "At peace"}</span>
            {onLocate && <button type="button" onClick={() => onLocate(at)} style={{ ...pillButton(false), padding: "3px 8px", fontSize: 11 }}>Locate</button>}
          </div>
          {front.sides.map((members, side) => (
            <div key={side} style={{ display: "grid", gap: 3 }}>
              <div style={workspaceMuted}>{`${side === 0 ? "First side" : "Second side"}: ${STANCE_LABELS[front.stance?.[side]] ?? STANCE_LABELS.hold}`}</div>
              {members.map((member) => (
                <div key={member.owner} style={{ display: "flex", alignItems: "baseline", gap: 7, fontSize: 12 }}>
                  <Swatch color={colorOf(member.owner)} size={10} round />
                  <span data-no-translate style={{ minWidth: 0, overflowWrap: "anywhere" }}>{polityName(member.owner)}</span>
                  {member.border
                    ? <span style={workspaceMuted}>{`${member.km} km of border · ${member.count} formations${member.raised > 0 ? `, ${member.raised} raised on the line` : ""}`}</span>
                    : <span style={workspaceMuted}>No border</span>}
                </div>
              ))}
            </div>
          ))}
          {front.alone.map((entry) => (
            <div key={entry.owner} role="alert" style={warn}>
              {entry.land
                ? `${polityName(entry.owner)} shares no border with ${namesOf(entry.others, polityName)}: it stands nobody on this front.`
                : `${polityName(entry.owner)} holds no land on the map: it stands nobody on this front.`}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
};

// ---- Ground ---------------------------------------------------------------------------------------------------------

const GOING_KEY = [
  [1, "Usual going"],
  [0.75, "Slower"],
  [0.4, "Much slower"],
  [0, "Nobody crosses"],
];
export const GoingKey = ({ value }) => (
  <>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
      {GOING_KEY.map(([pace, label]) => (
        <span key={label} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5 }}>
          <Swatch color={goingFill(pace) ?? "rgba(255,255,255,0.08)"} />
          {label}
        </span>
      ))}
    </div>
    {value && value.terrain === false && <div style={warn}>The terrain switch is off: drawn ground does not count.</div>}
  </>
);

// ---- Climate --------------------------------------------------------------------------------------------------------

const DAYS_ON_SLIDER = 365;
export const WeatherAhead = ({ value, day, onDay, picked, weatherLabels = {} }) => {
  const start = value?.start || "";
  const from = start ? addGameDays(start, day) || start : "";
  return (
    <div style={{ ...workspaceCard, display: "grid", gap: 6 }}>
      <div style={head}>Weather</div>
      {value && value.on === false && <div style={warn}>The weather switch is off: this scenario's wars have no weather.</div>}
      {value?.on !== false && (
        <>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            <span style={{ flex: "0 0 74px" }}>From</span>
            <input type="range" min={0} max={DAYS_ON_SLIDER} step={1} value={day} aria-label="From" onChange={(event) => onDay(Number(event.target.value))} style={{ flex: 1, minWidth: 0, accentColor: "#2bc1f3" }} />
            <span style={{ flex: "0 0 96px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{from}</span>
          </label>
          {!picked && <div style={workspaceMuted}>Pick a region on the map.</div>}
          {picked && value && (
            <>
              <div style={workspaceMuted}>
                <span data-no-translate>{value.region}</span>
                {value.zone ? <> · <span data-no-translate>{value.zone}</span></> : null}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(92px, 1fr))", gap: 4 }}>
                {(value.days ?? []).map((entry) => (
                  <div key={entry.d} style={{ fontSize: 11, padding: "4px 6px", borderRadius: 6, background: "var(--oh-ui-raised, rgba(255,255,255,0.05))" }}>
                    <div style={{ color: "var(--oh-ui-muted, #b4c4d0)", fontVariantNumeric: "tabular-nums" }}>{entry.d}</div>
                    <div style={{ fontWeight: 650 }}>{weatherLabels[entry.w] ?? entry.w}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

// ---- Sea and air ----------------------------------------------------------------------------------------------------

export const SeaAirFound = ({ value }) => {
  if (!value) return null;
  const waters = Math.min(value.waters ?? 0, WATER_TINTS.length);
  return (
    <div style={{ display: "grid", gap: 5 }}>
      <div style={workspaceMuted}>{`${value.harbours?.length ?? 0} harbours on ${value.waters ?? 0} waters · ${value.airfields?.length ?? 0} airfields`}</div>
      {waters > 1 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }} aria-hidden="true">
          {WATER_TINTS.slice(0, waters).map((tint) => <Swatch key={tint} color={tint} size={10} />)}
        </div>
      )}
    </div>
  );
};
