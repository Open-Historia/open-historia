/*!
 * Open Historia Map Editor — the War workspace
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The Workshop's map work for war, a tab each:
//
//   Forces        the forces its author places (StartingForcesPanel.jsx,
//                 shown here as the tab), and what a game made from the map
//                 begins with
//   Fronts        the scenario's starting fronts (FrontsTab.jsx): each side's
//                 members picked on the map, their counts, stances and armies,
//                 as the game stands them up: each stretch of border, who
//                 shares none, and who may cross whose land
//   Lines         walls troops have to break through
//   Ground        ground troops cross more slowly, and the going the engine
//                 reads of every region
//   Climate       zones with their own seasons, weather and dated events, and
//                 the weather ahead at a region
//   Sea and air   the designer's harbours, waters, airfields and named seas,
//                 and the harbours, waters and airfields the engine finds
//   Try it        the scenario's war rehearsed by the engine and the
//                 commander for as many days as asked, played back on the
//                 map a day at a time (TryItPanels.jsx RehearsalPanel)
//
// What the engine reads is worked out by the engine itself in a worker
// (warPreview.js, useWarPreview.js) and only drawn (WarPreviewPanels.jsx,
// warPreviewLayers.js). The shapes are drawn with the Terrain, Fortified line
// and Climate zone tools (OlMap.jsx); this panel lists them and edits
// everything about them but their shape. The water regions that can freeze
// are marked in the region inspector (SelectionInspector.jsx, Can freeze).
//
// Edits here change the document as they are made, like the Groups panel's; a
// shape drawn, reshaped or deleted is a step on the map's undo stack.

import ColorPicker from "../runtime/ColorPicker.jsx";
import { useState } from "react";
import Panel from "./Panel.jsx";
import Icon from "./Icon.jsx";
import { Row, Toggle } from "./fields.jsx";
import { ACCENT, inputStyle, labelDim, pillButton } from "./editorStyles.js";
import { WEATHER_STATES } from "../runtime/fronts/weather.js";
import { SEASON_KINDS, TERRAIN_LEVEL_MOST, WALL_LEVEL_LEAST, WALL_LEVEL_MOST } from "../runtime/warGeography.js";
import { isGameDate, normalizeGameDate } from "../runtime/gameDates.js";
import {
  CLIMATE_PRESETS, DAYS_IN_MONTH, SEA_AIR_KINDS, SEA_AIR_TAB, SEA_AIR_TOOL, monthDayOf, monthDayParts, newClimateEvent, newSeason,
  patchSeaAirRow, seaAirKindOf, seasonsOfClimate,
} from "./warGeographyDoc.js";
import { SEA_MARK_KM_MOST } from "../runtime/warSettings.js";
import { WORLD_CLIMATE_ZONES, WORLD_TERRAIN_AREAS } from "../runtime/worldGeographyDefaults.js";
import { filterWarShapesForWorkspace, pageOf, WORKSPACE_PAGE_SIZE } from "./editorWorkspaceFilters.js";
import { WorkspaceHeading, WorkspaceSearch, WorkspaceSelect, WorkspaceStats, WorkspaceMore, WorkspaceEmpty } from "./EditorWorkspaceControls.jsx";
import { PanelEmbedded } from "./Panel.jsx";
import { FrontsList, GoingKey, OpeningForces, OverlaySwitch, PreviewStatus, SeaAirFound, WeatherAhead } from "./WarPreviewPanels.jsx";

// The tabs, by the ids the tools and the document know them by.
export const FORCES_TAB = "forces";
export const FRONTS_TAB = "fronts";
export const TRY_TAB = "try";
export const WAR_TABS = Object.freeze([
  { id: FORCES_TAB, label: "Forces" },
  { id: FRONTS_TAB, label: "Fronts" },
  { id: "fortification", label: "Lines" },
  { id: "terrain", label: "Ground" },
  { id: "climate", label: "Climate" },
  { id: SEA_AIR_TAB, label: "Sea and air" },
  { id: TRY_TAB, label: "Try it" },
]);

const DRAW_LABELS = {
  terrain: "Draw terrain on the map",
  fortification: "Draw a fortified line on the map",
  climate: "Draw a climate zone on the map",
};
const DRAWING_LABELS = {
  terrain: "Drawing terrain (click to stop)",
  fortification: "Drawing fortified lines (click to stop)",
  climate: "Drawing climate zones (click to stop)",
};
const EMPTY_LABELS = {
  terrain: "No terrain drawn yet.",
  fortification: "No fortified lines drawn yet.",
  climate: "No climate zones drawn yet.",
};
const BACK_LABELS = {
  terrain: "← All terrain",
  fortification: "← All fortified lines",
  climate: "← All climate zones",
};

// Level 0 to 10: how hard the ground is to cross.
const TERRAIN_LEVEL_LABELS = ["Flat", "Easy", "Uneven", "Rough", "Hard going", "Difficult", "Very difficult", "Severe", "Extreme", "Nearly impassable", "Impassable"];
// Level 3 to 10: how hard the wall is to break.
const WALL_LEVEL_LABELS = { 3: "Weak", 4: "Light", 5: "Solid", 6: "Strong", 7: "Very strong", 8: "Formidable", 9: "Nearly unbreakable", 10: "Unbreakable" };

const WEATHER_LABELS = { clear: "Clear skies", rain: "Rain", storm: "Storm", mud: "Mud", snow: "Snow", blizzard: "Blizzard", frost: "Frost", heat: "Heat", fog: "Fog" };
// The world's seasons a designer's season can be tinted as (warGeography.js SEASON_KINDS).
const SEASON_KIND_LABELS = { winter: "Winter", spring: "Spring", summer: "Summer", autumn: "Autumn" };
const CLIMATE_LABELS = { polar: "Polar", continental: "Continental", arid: "Arid", tropical: "Tropical" };
// The months by name, January first, in the page's own language: the browser knows them all.
const monthNames = () => {
  const language = (typeof document !== "undefined" && document.documentElement?.lang) || "en";
  const named = (code) => {
    const format = new Intl.DateTimeFormat(code, { month: "long", timeZone: "UTC" });
    return Array.from({ length: 12 }, (_, index) => format.format(new Date(Date.UTC(2001, index, 1))));
  };
  try {
    return named(language);
  } catch {
    return named("en");
  }
};

// What a season or an event does besides its weather (warGeography.js
// EFFECT_RANGES): `usual` is what the slider shows while the effect is unset.
const EFFECTS = [
  { key: "pace", label: "Pace", min: 0, max: 2, step: 0.05, usual: 1, sign: "×", hint: "How far troops get in a day. 1 is the usual." },
  { key: "attack", label: "Attack", min: 0, max: 2, step: 0.05, usual: 1, sign: "×", hint: "How hard an attack hits. 1 is the usual." },
  { key: "wear", label: "Wear", min: 0, max: 0.2, step: 0.005, usual: 0, sign: "+", hint: "Fatigue a day adds to every troop." },
  { key: "cold", label: "Cold", min: 0, max: 2, step: 0.05, usual: 0, sign: "", hint: "Strength troops short of supply lose to the cold." },
  { key: "heat", label: "Heat", min: 0, max: 2, step: 0.05, usual: 0, sign: "", hint: "Strength troops short of supply lose to the heat." },
  { key: "air", label: "Air", min: 0, max: 1, step: 0.05, usual: 1, sign: "×", hint: "How often aircraft fly. 1 always, 0 never." },
];

const tabButton = (active) => ({
  background: active ? "rgba(0,0,0,0.49)" : "rgba(255,255,255,0.06)",
  border: active ? "1px solid rgba(255,255,255,0.28)" : "1px solid rgba(255,255,255,0.1)",
  borderRadius: 999,
  color: "#fff",
  cursor: "pointer",
  fontSize: 12,
  fontWeight: 700,
  padding: "5px 12px",
});
const hint = { fontSize: 11.5, lineHeight: 1.45, color: "rgba(255,255,255,0.55)" };
const dim = { fontSize: 10.5, color: "rgba(255,255,255,0.5)" };
// (Never shrunk by the panel's column to fit it: the panel scrolls instead.
// A card clips its corners, and a clipped box would otherwise be squashed.)
const card = { border: "1px solid rgba(255,255,255,0.1)", borderRadius: 9, overflow: "hidden", flexShrink: 0 };
const cardHead = {
  display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "7px 9px", cursor: "pointer",
  background: "rgba(255,255,255,0.04)", border: "none", color: "white", textAlign: "left", fontSize: 12.5, fontWeight: 600,
};
const cardBody = { padding: "9px 10px", display: "flex", flexDirection: "column", gap: 7 };
const sliderRow = { display: "flex", alignItems: "center", gap: 8, fontSize: 12 };
const sliderLabel = { flex: "0 0 74px", color: "rgba(255,255,255,0.72)" };
const slider = { flex: 1, minWidth: 0, accentColor: ACCENT, cursor: "pointer" };
const sliderValue = { flex: "0 0 56px", textAlign: "right", fontVariantNumeric: "tabular-nums", color: "rgba(255,255,255,0.85)" };
const iconButton = { background: "transparent", border: "none", color: "rgba(255,255,255,0.7)", cursor: "pointer", padding: 2, display: "flex" };
const smallInput = { ...inputStyle, padding: "5px 7px" };

// A copy of `record` with `fields` over it; a field set to undefined is taken out.
const withFields = (record, fields) => {
  const next = { ...(record || {}), ...fields };
  for (const [key, value] of Object.entries(fields)) if (value === undefined) delete next[key];
  return next;
};

const Swatch = ({ color, size = 14 }) => (
  <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 3, flexShrink: 0, background: color, boxShadow: "0 0 0 1px rgba(0,0,0,0.5)" }} />
);

const Slider = ({ value, min, max, step, onChange, label }) => (
  <input
    type="range"
    min={min}
    max={max}
    step={step}
    value={value}
    aria-label={label}
    onChange={(e) => onChange(Number(e.target.value))}
    style={slider}
  />
);

// A day of the year as two pickers: the month, then its day.
const DayPicker = ({ label, value, onChange }) => {
  const { month, day } = monthDayParts(value);
  return (
    <div style={sliderRow}>
      <span style={sliderLabel}>{label}</span>
      <select value={month} onChange={(e) => onChange(monthDayOf(Number(e.target.value), day))} style={{ ...smallInput, flex: 1, minWidth: 0, cursor: "pointer" }}>
        {monthNames().map((name, index) => (
          <option key={index} value={index + 1} style={{ color: "#000" }}>{name}</option>
        ))}
      </select>
      <select value={day} onChange={(e) => onChange(monthDayOf(month, Number(e.target.value)))} style={{ ...smallInput, width: 62, cursor: "pointer" }}>
        {Array.from({ length: DAYS_IN_MONTH[month - 1] }, (_, index) => index + 1).map((number) => (
          <option key={number} value={number} style={{ color: "#000" }}>{number}</option>
        ))}
      </select>
    </div>
  );
};

// The shares of each weather in a season: a weight each, shown as its share.
const WeatherMix = ({ value, onChange }) => {
  const weights = value || {};
  const total = WEATHER_STATES.reduce((sum, state) => sum + (Number(weights[state]) || 0), 0);
  return (
    <>
      {WEATHER_STATES.map((state) => {
        const weight = Number(weights[state]) || 0;
        return (
          <div key={state} style={sliderRow}>
            <span style={sliderLabel}>{WEATHER_LABELS[state]}</span>
            <Slider value={weight} min={0} max={100} step={1} label={WEATHER_LABELS[state]} onChange={(next) => onChange(withFields(weights, { [state]: next > 0 ? next : undefined }))} />
            <span style={sliderValue}>{`${total > 0 ? Math.round((weight / total) * 100) : 0}%`}</span>
          </div>
        );
      })}
    </>
  );
};

const effectText = (effect, value) => `${effect.sign}${value.toFixed(effect.key === "wear" ? 3 : 2)}`;

// What a season or an event does: a slider each, unset until it is moved.
const EffectsEditor = ({ value, onChange }) => {
  const effects = value || {};
  return (
    <>
      {EFFECTS.map((effect) => {
        const set = effects[effect.key] !== undefined;
        const shown = set ? Number(effects[effect.key]) : effect.usual;
        return (
          <div key={effect.key} style={sliderRow} title={effect.hint}>
            <span style={sliderLabel}>{effect.label}</span>
            <Slider value={shown} min={effect.min} max={effect.max} step={effect.step} label={effect.label} onChange={(next) => onChange(withFields(effects, { [effect.key]: next }))} />
            <span style={{ ...sliderValue, opacity: set ? 1 : 0.4 }}>{effectText(effect, shown)}</span>
            <button
              type="button"
              disabled={!set}
              onClick={() => onChange(withFields(effects, { [effect.key]: undefined }))}
              title="Back to the weather's own"
              style={{ ...iconButton, opacity: set ? 1 : 0.25, cursor: set ? "pointer" : "default" }}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        );
      })}
      <label style={{ ...sliderRow, cursor: "pointer" }}>
        <input type="checkbox" checked={effects.freezes === true} onChange={(e) => onChange(withFields(effects, { freezes: e.target.checked ? true : undefined }))} style={{ accentColor: ACCENT }} />
        <span>Water freezes</span>
      </label>
    </>
  );
};

const SeasonCard = ({ season, zoneColor, open, onToggle, onChange, onRemove }) => (
  <div style={card}>
    <button type="button" onClick={onToggle} style={cardHead}>
      {season.color ? <Swatch color={season.color} size={12} /> : null}
      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{season.name || "Unnamed"}</span>
      <span style={dim}>{`${season.start} → ${season.end}`}</span>
      <Icon name={open ? "close" : "plus"} size={12} />
    </button>
    {open && (
      <div style={cardBody}>
        <div style={labelDim}>Name</div>
        <input value={season.name || ""} maxLength={40} onChange={(e) => onChange({ name: e.target.value })} style={smallInput} />
        <DayPicker label="Season starts" value={season.start} onChange={(start) => onChange({ start })} />
        <DayPicker label="Season ends" value={season.end} onChange={(end) => onChange({ end })} />
        <Row label="Own colour" title="The zone's colour on the game's map in this season">
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Toggle value={Boolean(season.color)} onChange={(on) => onChange({ color: on ? zoneColor : undefined })} />
            {season.color && (
              <ColorPicker value={season.color} onChange={nextColor => onChange({ color: nextColor })} style={{ width: 34, height: 24, padding: 0, border: "none", background: "none", cursor: "pointer" }} />
            )}
          </span>
        </Row>
        {/* Which of the world's seasons this one is, for the map's tint where it
            has no colour of its own (Game/Map/seasonTint.js): its name is never read. */}
        {!season.color && (
          <Row label="Tinted as" title="The season the game's map tints the zone as, without a colour of its own">
            <select value={season.kind || ""} onChange={(e) => onChange({ kind: e.target.value || undefined })} style={{ ...smallInput, cursor: "pointer" }}>
              <option value="" style={{ color: "#000" }}>By its weather</option>
              {SEASON_KINDS.map((kind) => (
                <option key={kind} value={kind} style={{ color: "#000" }}>{SEASON_KIND_LABELS[kind]}</option>
              ))}
            </select>
          </Row>
        )}
        <div style={labelDim}>Weather</div>
        <div style={hint}>How often each weather comes in this season.</div>
        <WeatherMix value={season.weather} onChange={(weather) => onChange({ weather })} />
        <div style={labelDim}>Effects</div>
        <div style={hint}>What the season does besides its weather. An effect left unset is the weather's own.</div>
        <EffectsEditor value={season.effects} onChange={(effects) => onChange({ effects })} />
        <button type="button" onClick={onRemove} style={{ ...pillButton(false), color: "#f87171", alignSelf: "flex-start" }}>
          Remove season
        </button>
      </div>
    )}
  </div>
);

// A dated event's date: written as the game writes dates, BC years included.
const DateInput = ({ value, onChange, label }) => (
  <input
    value={value || ""}
    aria-label={label}
    placeholder="YYYY-MM-DD"
    onChange={(e) => onChange(e.target.value)}
    onBlur={(e) => {
      if (isGameDate(e.target.value)) onChange(normalizeGameDate(e.target.value));
    }}
    style={{ ...smallInput, flex: 1, minWidth: 0 }}
  />
);

const EventCard = ({ event, open, onToggle, onChange, onRemove }) => {
  const datesRead = isGameDate(event.from) && isGameDate(event.to);
  return (
    <div style={card}>
      <button type="button" onClick={onToggle} style={cardHead}>
        <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{event.name || "Unnamed"}</span>
        <span style={dim}>{`${event.from || "…"} → ${event.to || "…"}`}</span>
        <Icon name={open ? "close" : "plus"} size={12} />
      </button>
      {open && (
        <div style={cardBody}>
          <div style={labelDim}>Name</div>
          <input value={event.name || ""} maxLength={80} onChange={(e) => onChange({ name: e.target.value })} style={smallInput} />
          <div style={sliderRow}>
            <span style={sliderLabel}>First day</span>
            <DateInput label="First day" value={event.from} onChange={(from) => onChange({ from })} />
          </div>
          <div style={sliderRow}>
            <span style={sliderLabel}>Last day</span>
            <DateInput label="Last day" value={event.to} onChange={(to) => onChange({ to })} />
          </div>
          {!datesRead && (
            <div style={{ ...hint, color: "#fbbf24" }}>Write each date as YYYY-MM-DD, with a minus before a year BC. An event without both dates is not saved.</div>
          )}
          <div style={sliderRow}>
            <span style={sliderLabel}>Weather</span>
            <select value={event.weather || ""} onChange={(e) => onChange({ weather: e.target.value || undefined })} style={{ ...smallInput, flex: 1, minWidth: 0, cursor: "pointer" }}>
              <option value="" style={{ color: "#000" }}>Weather as usual</option>
              {WEATHER_STATES.map((state) => (
                <option key={state} value={state} style={{ color: "#000" }}>{WEATHER_LABELS[state]}</option>
              ))}
            </select>
          </div>
          <div style={labelDim}>Effects</div>
          <EffectsEditor value={event.effects} onChange={(effects) => onChange({ effects })} />
          <button type="button" onClick={onRemove} style={{ ...pillButton(false), color: "#f87171", alignSelf: "flex-start" }}>
            Remove event
          </button>
        </div>
      )}
    </div>
  );
};

const ShapeActions = ({ onZoom, onRemove }) => (
  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
    <button type="button" onClick={onZoom} style={{ ...pillButton(false), display: "flex", alignItems: "center", gap: 4 }}>
      <Icon name="fit" size={13} /> Zoom to it
    </button>
    <button type="button" onClick={onRemove} style={{ ...pillButton(false), color: "#f87171", display: "flex", alignItems: "center", gap: 4 }}>
      <Icon name="trash" size={13} /> Delete
    </button>
  </div>
);

const TerrainEditor = ({ area, patch }) => (
  <>
    <div style={labelDim}>Name</div>
    <input value={area.name || ""} maxLength={80} onChange={(e) => patch({ name: e.target.value })} style={smallInput} />
    <div style={labelDim}>Level</div>
    <div style={sliderRow}>
      <Slider value={area.level} min={0} max={TERRAIN_LEVEL_MOST} step={1} label="Level" onChange={(level) => patch({ level })} />
      <span style={{ ...sliderValue, flex: "0 0 28px" }}>{area.level}</span>
    </div>
    <div style={{ fontSize: 13, fontWeight: 600 }}>{TERRAIN_LEVEL_LABELS[area.level] || ""}</div>
    <div style={hint}>The higher the level, the slower troops cross it. At 10 nobody can cross.</div>
  </>
);

const WallEditor = ({ wall, patch, owners, groupNames }) => {
  const known = owners.some((row) => row.key === wall.owner) || groupNames.includes(wall.owner);
  return (
    <>
      <div style={labelDim}>Name</div>
      <input value={wall.name || ""} maxLength={80} onChange={(e) => patch({ name: e.target.value })} style={smallInput} />
      <div style={labelDim}>Level</div>
      <div style={sliderRow}>
        <Slider value={wall.level} min={WALL_LEVEL_LEAST} max={WALL_LEVEL_MOST} step={1} label="Level" onChange={(level) => patch({ level })} />
        <span style={{ ...sliderValue, flex: "0 0 28px" }}>{wall.level}</span>
      </div>
      <div style={{ fontSize: 13, fontWeight: 600 }}>{WALL_LEVEL_LABELS[wall.level] || ""}</div>
      <div style={hint}>The higher the level, the longer troops take to break through. At 10 it never breaks.</div>
      <div style={labelDim}>Held by</div>
      <select value={wall.owner || ""} onChange={(e) => patch({ owner: e.target.value })} style={{ ...smallInput, cursor: "pointer" }}>
        <option value="" style={{ color: "#000" }}>No one</option>
        {wall.owner && !known && <option value={wall.owner} style={{ color: "#000" }}>{wall.owner}</option>}
        {owners.length > 0 && (
          <optgroup label="Countries" style={{ color: "#000" }}>
            {owners.map((row) => (
              <option key={row.key} value={row.key} style={{ color: "#000" }}>{row.name}</option>
            ))}
          </optgroup>
        )}
        {groupNames.length > 0 && (
          <optgroup label="Groups" style={{ color: "#000" }}>
            {groupNames.map((name) => (
              <option key={name} value={name} style={{ color: "#000" }}>{name}</option>
            ))}
          </optgroup>
        )}
      </select>
      <div style={hint}>The country or group that built it or holds it.</div>
    </>
  );
};

const ClimateEditor = ({ zone, patch }) => {
  const [openSeason, setOpenSeason] = useState(-1);
  const [openEvent, setOpenEvent] = useState(-1);
  const seasons = Array.isArray(zone.seasons) ? zone.seasons : [];
  const events = Array.isArray(zone.events) ? zone.events : [];
  const patchSeason = (index, fields) => patch({ seasons: seasons.map((season, at) => (at === index ? withFields(season, fields) : season)) });
  const patchEvent = (index, fields) => patch({ events: events.map((event, at) => (at === index ? withFields(event, fields) : event)) });
  return (
    <>
      <div style={labelDim}>Name</div>
      <input value={zone.name || ""} maxLength={80} onChange={(e) => patch({ name: e.target.value })} style={smallInput} />
      <Row label="Colour" title="The zone's colour on the map">
        <ColorPicker value={zone.color || "#7f8c99"} onChange={nextColor => patch({ color: nextColor })} style={{ width: 40, height: 26, padding: 0, border: "1px solid rgba(255,255,255,0.2)", borderRadius: 6, background: "transparent", cursor: "pointer" }} />
      </Row>
      <div style={labelDim}>Blend width</div>
      <div style={sliderRow}>
        <Slider value={zone.blendKm ?? 100} min={0} max={2000} step={10} label="Blend width" onChange={(blendKm) => patch({ blendKm })} />
        <span style={sliderValue}>{`${zone.blendKm ?? 100} km`}</span>
      </div>
      <div style={hint}>How far the zone's edge fades into the zones beside it.</div>
      <div style={labelDim}>Transition</div>
      <div style={sliderRow}>
        <Slider value={zone.transitionDays ?? 14} min={0} max={120} step={1} label="Transition" onChange={(transitionDays) => patch({ transitionDays })} />
        <span style={sliderValue}>{(zone.transitionDays ?? 14) === 1 ? "1 day" : `${zone.transitionDays ?? 14} days`}</span>
      </div>
      <div style={hint}>How many days one season takes to turn into the next.</div>

      <div style={labelDim}>Seasons</div>
      {seasons.length === 0 && <div style={hint}>No seasons: the zone has the game's own weather.</div>}
      {seasons.map((season, index) => (
        <SeasonCard
          key={index}
          season={season}
          zoneColor={zone.color || "#7f8c99"}
          open={openSeason === index}
          onToggle={() => setOpenSeason((current) => (current === index ? -1 : index))}
          onChange={(fields) => patchSeason(index, fields)}
          onRemove={() => {
            patch({ seasons: seasons.filter((_, at) => at !== index) });
            setOpenSeason(-1);
          }}
        />
      ))}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <button
          type="button"
          onClick={() => {
            patch({ seasons: [...seasons, newSeason()] });
            setOpenSeason(seasons.length);
          }}
          disabled={seasons.length >= 12}
          style={{ ...pillButton(false), display: "flex", alignItems: "center", gap: 4 }}
        >
          <Icon name="plus" size={13} /> Add season
        </button>
        <select
          value=""
          onChange={(e) => {
            const climate = e.target.value;
            if (!climate) return;
            if (seasons.length && !window.confirm("Replace this zone's seasons with that climate's?")) return;
            patch({ seasons: seasonsOfClimate(climate) });
            setOpenSeason(-1);
          }}
          style={{ ...smallInput, width: "auto", flex: 1, minWidth: 0, cursor: "pointer" }}
        >
          <option value="" style={{ color: "#000" }}>Seasons of a climate…</option>
          {CLIMATE_PRESETS.map((climate) => (
            <option key={climate} value={climate} style={{ color: "#000" }}>{CLIMATE_LABELS[climate]}</option>
          ))}
        </select>
      </div>

      <div style={labelDim}>Dated events</div>
      {events.length === 0 && <div style={hint}>A drought, a long winter, a monsoon that fails: weather and effects between two dates.</div>}
      {events.map((event, index) => (
        <EventCard
          key={index}
          event={event}
          open={openEvent === index}
          onToggle={() => setOpenEvent((current) => (current === index ? -1 : index))}
          onChange={(fields) => patchEvent(index, fields)}
          onRemove={() => {
            patch({ events: events.filter((_, at) => at !== index) });
            setOpenEvent(-1);
          }}
        />
      ))}
      <button
        type="button"
        onClick={() => {
          patch({ events: [...events, newClimateEvent()] });
          setOpenEvent(events.length);
        }}
        disabled={events.length >= 40}
        style={{ ...pillButton(false), display: "flex", alignItems: "center", gap: 4, alignSelf: "flex-start" }}
      >
        <Icon name="plus" size={13} /> Add event
      </button>
    </>
  );
};

// ---------------------------------------------------------------------------
// Sea and air: harbours and areas of water (warSettings.seaMarks) and
// airfields (warSettings.airfields), placed with the Sea and air tool. A
// mark's size is shown here only, never drawn on the map.

const SEA_AIR_KIND_ORDER = ["harbour", "no-harbour", "water", "not-water", "airfield", "no-airfield", "sea"];
const SEA_AIR_LABELS = {
  sea: "Named sea",
  harbour: "Harbour",
  "no-harbour": "No harbour",
  water: "Navigable water",
  "not-water": "Not water",
  airfield: "Airfield",
  "no-airfield": "No airfield",
};
const SEA_AIR_HINTS = {
  harbour: "Every coast within the mark's size is a harbour: a river port, a canal the map draws as a hairline",
  "no-harbour": "No coast within the mark's size is a harbour",
  water: "Every coast within the mark's size is water a navy can use",
  "not-water": "Nothing within the mark's size is water for a navy: a hole in the map that is no lake",
  airfield: "An airfield here, with no town needed",
  "no-airfield": "Takes away the airfield of every town within 25 km",
  sea: "A sea the story and the war at sea call by its name, where it is",
};
const SEA_AIR_ACCENT = "#2bc1f3";
const SEA_AIR_GREY = "#9a9aa2";

// The mark's glyph as the map draws it (seaAirLayer.js).
const MarkGlyph = ({ kind, size = 14 }) => {
  const yes = SEA_AIR_KINDS[kind]?.yes !== false;
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true" style={{ flexShrink: 0 }}>
      {kind === "sea" ? (
        <circle cx="7" cy="7" r="4.6" fill="none" stroke={SEA_AIR_ACCENT} strokeWidth="2" />
      ) : kind === "water" ? (
        <rect x="2.5" y="2.5" width="9" height="9" fill="none" stroke={SEA_AIR_ACCENT} strokeWidth="2" />
      ) : yes ? (
        <rect x="2" y="2" width="10" height="10" fill={SEA_AIR_ACCENT} stroke="rgba(0,0,0,0.85)" strokeWidth="1" />
      ) : (
        <rect x="2" y="2" width="10" height="10" fill={kind === "not-water" ? "none" : "rgba(20,20,24,0.85)"} stroke={SEA_AIR_GREY} strokeWidth="1.4" />
      )}
      {kind === "airfield" && <path d="M4.5 9.5 9.5 4.5" stroke="rgba(0,0,0,0.85)" strokeWidth="1.8" />}
      {!yes && <path d="M4 4 10 10M10 4 4 10" stroke={SEA_AIR_GREY} strokeWidth="1.5" />}
    </svg>
  );
};

// A size in km, typed: the mark takes it once it is a number, and the box
// shows the mark's own again when it is left.
const KmInput = ({ value, onChange, label, title }) => {
  const [draft, setDraft] = useState(null);
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 6 }} title={title}>
      <input
        type="number"
        min={1}
        max={SEA_MARK_KM_MOST}
        step={1}
        value={draft ?? value}
        aria-label={label}
        onChange={(e) => {
          setDraft(e.target.value);
          const number = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(number) && number >= 1) onChange(Math.min(SEA_MARK_KM_MOST, Math.round(number)));
        }}
        onBlur={() => setDraft(null)}
        style={{ ...smallInput, width: 84 }}
      />
      <span style={dim}>km</span>
    </span>
  );
};

const coordsText = (row) => `${Number(row.lng).toFixed(3)}°, ${Number(row.lat).toFixed(3)}°`;
const markTitle = (list, row) => {
  const kind = seaAirKindOf(list, row);
  return (list === "airfields" || list === "seas") && row.name ? row.name : SEA_AIR_LABELS[kind];
};

const SeaAirDetail = ({ list, row, patch }) => {
  const kind = seaAirKindOf(list, row);
  if (list === "seas") {
    return (
      <>
        <div style={labelDim}>Name</div>
        <input value={row.name || ""} maxLength={80} placeholder={SEA_AIR_LABELS.sea} onChange={(e) => patch({ name: e.target.value })} style={smallInput} />
        {!String(row.name || "").trim() && <div style={{ ...hint, color: "#fbbf24" }}>A sea with no name is not saved.</div>}
      </>
    );
  }
  if (list === "airfields") {
    return (
      <>
        <div style={labelDim}>Name</div>
        <input value={row.name || ""} maxLength={80} placeholder={SEA_AIR_LABELS[kind]} onChange={(e) => patch({ name: e.target.value })} style={smallInput} />
        <Row label="Airfield" title="On: an airfield here. Off: takes away the airfield of every town within 25 km">
          <Toggle value={row.off !== true} onChange={(on) => patch({ off: on ? undefined : true })} />
        </Row>
      </>
    );
  }
  return (
    <>
      <Row label="Water" title="On: every coast within its size is a harbour, water a navy can use. Off: none is">
        <Toggle value={row.water !== false} onChange={(on) => patch({ water: on })} />
      </Row>
      <Row label="Size" title="How far from the mark it reaches. Never drawn on the map">
        <KmInput key={row.id} value={row.km} label="Size" onChange={(km) => patch({ km })} />
      </Row>
    </>
  );
};

const SeaAirTab = ({
  seaMarks, airfields, seas = [], setSeaMarks, setAirfields, setSeas, selection, onPick, onUnpick, onLocate, onRemove,
  kind, onKind, waterKm, onWaterKm, activeTool, setActiveTool, found = null,
}) => {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(WORKSPACE_PAGE_SIZE);
  const placing = activeTool === SEA_AIR_TOOL;
  const rows = [
    ...seaMarks.map((row) => ({ list: "seaMarks", row })),
    ...airfields.map((row) => ({ list: "airfields", row })),
    ...seas.map((row) => ({ list: "seas", row })),
  ];
  const picked = selection ? rows.find((entry) => entry.list === selection.list && entry.row.id === selection.id) : null;
  const words = query.trim().toLowerCase();
  const filtered = words
    ? rows.filter(({ list, row }) => `${SEA_AIR_LABELS[seaAirKindOf(list, row)]} ${row.name || ""}`.toLowerCase().includes(words))
    : rows;
  const visible = pageOf(filtered, shown);
  const setters = { seaMarks: setSeaMarks, airfields: setAirfields, seas: setSeas };
  const patch = (list, id, fields) => setters[list]?.((current) => (current || []).map((row) => (row.id === id ? patchSeaAirRow(row, fields) : row)));

  if (picked) {
    return (
      <>
        <button type="button" onClick={onUnpick} style={{ ...pillButton(false), alignSelf: "flex-start" }}>
          ← All sea and air marks
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600 }}>
          <MarkGlyph kind={seaAirKindOf(picked.list, picked.row)} />
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{markTitle(picked.list, picked.row)}</span>
        </div>
        <div style={dim}>{coordsText(picked.row)}</div>
        <SeaAirDetail list={picked.list} row={picked.row} patch={(fields) => patch(picked.list, picked.row.id, fields)} />
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
          <button type="button" onClick={() => onLocate(picked.row)} style={{ ...pillButton(false), display: "flex", alignItems: "center", gap: 4 }}>
            <Icon name="fit" size={13} /> Locate
          </button>
          <button type="button" onClick={() => onRemove(picked.list, picked.row.id)} style={{ ...pillButton(false), color: "#f87171", display: "flex", alignItems: "center", gap: 4 }}>
            <Icon name="trash" size={13} /> Remove
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      {found}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} role="radiogroup" aria-label="Mark to place">
        {SEA_AIR_KIND_ORDER.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={kind === id}
            title={SEA_AIR_HINTS[id]}
            onClick={() => {
              onKind(id);
              setActiveTool(SEA_AIR_TOOL);
            }}
            style={{ ...pillButton(kind === id), display: "flex", alignItems: "center", gap: 6 }}
          >
            <MarkGlyph kind={id} size={12} />
            {SEA_AIR_LABELS[id]}
          </button>
        ))}
      </div>
      {SEA_AIR_KINDS[kind]?.sized && (
        <Row label="Size" title="How far from the mark it reaches. Never drawn on the map">
          <KmInput value={waterKm} label="Size" onChange={onWaterKm} />
        </Row>
      )}
      <button
        type="button"
        onClick={() => setActiveTool(placing ? "select" : SEA_AIR_TOOL)}
        style={{ ...pillButton(placing), display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}
      >
        <Icon name="pin" size={14} />
        {placing ? "Placing marks (click to stop)" : "Place on the map"}
      </button>
      {rows.length > 0 && (
        <WorkspaceSearch value={query} onChange={(value) => { setQuery(value); setShown(WORKSPACE_PAGE_SIZE); }} placeholder="Find a mark by kind or name..." />
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {rows.length === 0 && <div style={{ ...hint, padding: "4px 2px" }}>No sea or air marks yet.</div>}
        {rows.length > 0 && filtered.length === 0 && <div style={{ ...hint, padding: "4px 2px" }}>No mark matches.</div>}
        {visible.map(({ list, row }) => {
          const markKind = seaAirKindOf(list, row);
          return (
            <div key={`${list}:${row.id}`} style={{ border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.09))", borderRadius: 8, display: "flex", alignItems: "center", gap: 6, padding: "6px 8px" }}>
              <button type="button" onClick={() => onPick({ list, id: row.id })} style={{ background: "transparent", border: "none", color: "var(--oh-ui-text, white)", cursor: "pointer", flex: 1, minWidth: 0, textAlign: "left", padding: 0, display: "flex", alignItems: "center", gap: 8 }}>
                <MarkGlyph kind={markKind} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 13, fontWeight: 600, overflowWrap: "anywhere" }}>{markTitle(list, row)}</span>
                  <span style={{ ...dim, display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {list === "seaMarks" && <span>{`${row.km} km`}</span>}
                    {(list === "airfields" || list === "seas") && row.name && <span>{SEA_AIR_LABELS[markKind]}</span>}
                    <span>{coordsText(row)}</span>
                  </span>
                </span>
              </button>
              <button type="button" onClick={() => onLocate(row)} title="Locate" aria-label="Locate" style={iconButton}>
                <Icon name="fit" size={14} />
              </button>
              <button type="button" onClick={() => onRemove(list, row.id)} title="Remove" aria-label="Remove" style={{ ...iconButton, color: "#f87171" }}>
                <Icon name="trash" size={14} />
              </button>
            </div>
          );
        })}
      </div>
      <WorkspaceMore shown={visible.length} total={filtered.length} onMore={() => setShown((value) => value + WORKSPACE_PAGE_SIZE)}/>
    </>
  );
};

const ShapeDetail = ({ kind, row, patch, owners, groupNames }) => {
  if (kind === "terrain") return <TerrainEditor area={row} patch={patch} />;
  if (kind === "fortification") return <WallEditor wall={row} patch={patch} owners={owners} groupNames={groupNames} />;
  // Keyed by the zone, so another zone opens with its seasons and events closed.
  return <ClimateEditor key={row.id} zone={row} patch={patch} />;
};

const ShapeSummary = ({ kind, row, ownerName }) => {
  if (kind === "climate") {
    const count = Array.isArray(row.seasons) ? row.seasons.length : 0;
    return <div style={dim}>{count === 1 ? "1 season" : `${count} seasons`}</div>;
  }
  const word = kind === "terrain" ? TERRAIN_LEVEL_LABELS[row.level] : WALL_LEVEL_LABELS[row.level];
  return (
    <div style={{ ...dim, display: "flex", flexWrap: "wrap", gap: 5 }}>
      <span>{`Level ${row.level}`}</span>
      {word && <span>{word}</span>}
      {kind === "fortification" && row.owner && <span>{ownerName(row.owner)}</span>}
    </div>
  );
};

// A start from the real world's own (runtime/worldGeographyDefaults.js): the
// climates and the hard ground a scenario on the built-in basemaps is fought
// on where its author painted none, put into this scenario to be changed.
const WorldStart = ({ tab, count, onStart }) => {
  const climate = tab === "climate";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <button
        type="button"
        title={climate
          ? "With no zones of its own, a scenario on the built-in basemaps has the real world's: Siberia's long winter, the monsoon, the Sahara's heat. Painting a zone of its own replaces them all."
          : "With no hard ground of its own, a scenario on the built-in basemaps has the real world's: the great mountain ranges, the marshes, the jungles and the sand seas. The game's map never shows it: it slows troops. Painting an area of its own replaces it all."}
        onClick={() => {
          if (count > 0 && !window.confirm(climate ? "Replace this scenario's climate zones with the real world's?" : "Replace this scenario's terrain with the real world's?")) return;
          onStart();
        }}
        style={{ ...pillButton(false), alignSelf: "flex-start" }}
      >
        {climate ? "Start from the real world's climates" : "Start from the real world's hard ground"}
      </button>
    </div>
  );
};

const WarMapPanel = ({
  tab,
  onTab,
  terrainAreas = [],
  fortifications = [],
  climateZones = [],
  setTerrainAreas,
  setFortifications,
  setClimateZones,
  onReplacePreset,
  selection = null,
  onPick,
  onUnpick,
  onZoom,
  onRemove,
  activeTool,
  setActiveTool,
  owners = [],
  groupNames = [],
  freezingCount = 0,
  // The sea and air marks (warGeographyDoc.js), the one picked ({ list, id }
  // or null), and the kind and size the Sea and air tool places; and the
  // scenario's named seas, which the same tool places.
  seaMarks = [],
  airfields = [],
  seas = [],
  setSeaMarks,
  setAirfields,
  setSeas,
  seaAirSelection = null,
  onSeaAirPick,
  onSeaAirLocate,
  onSeaAirRemove,
  seaAirKind = "harbour",
  onSeaAirKind,
  waterMarkKm = 150,
  onWaterMarkKm,
  // The Forces tab's editing: the starting forces' panel (StartingForcesPanel.jsx); and the Fronts tab's
  // (FrontsTab.jsx), where the list of the fronts the engine reads is shown read only without it.
  forces = null,
  fronts = null,
  // What the engine reads of the map, for the open tab (useWarPreview.js: { value, busy, error }), whether its
  // overlay is on the map, the region picked for the weather and the day it is read from (days after the game's
  // first), and a front to locate on the map (its index).
  preview = null,
  overlayShown = true,
  onOverlayShown,
  weatherPicked = false,
  weatherDay = 0,
  onWeatherDay,
  onLocateFront,
  // The Try it tab: the rehearsal's panel (TryItPanels.jsx RehearsalPanel), made where the rehearsal is held.
  tryIt = null,
  polityName = (key) => key,
  colorOf = () => "#777",
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("*");
  const [shown, setShown] = useState(WORKSPACE_PAGE_SIZE);
  const lists = { terrain: terrainAreas, fortification: fortifications, climate: climateZones };
  const setters = { terrain: setTerrainAreas, fortification: setFortifications, climate: setClimateZones };
  const list = lists[tab] || [];
  const picked = selection?.kind === tab ? list.find((row) => row.id === selection.id) : null;
  const drawing = activeTool === tab;
  const ownerName = (key) => owners.find((row) => row.key === key)?.name || key;
  const filtered = filterWarShapesForWorkspace(list, { query, owner: tab === "fortification" ? ownerFilter : "*", ownerName });
  const visible = pageOf(filtered, shown);
  const presentOwners = [...new Set(fortifications.map((row) => row.owner || "").filter(Boolean))].sort();
  const changeTab = (id) => { setQuery(""); setOwnerFilter("*"); setShown(WORKSPACE_PAGE_SIZE); onTab(id); };
  const patch = (id, fields) => setters[tab]?.((rows) => (rows || []).map((row) => (row.id === id ? withFields(row, fields) : row)));
  const shapeTab = Boolean(lists[tab]);

  return (
    <Panel title="War" icon="mountain" onClose={onClose} width={490}>
      <div role="tablist" aria-label="War" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {WAR_TABS.map((entry) => (
          <button key={entry.id} type="button" role="tab" aria-selected={tab === entry.id} onClick={() => changeTab(entry.id)} style={tabButton(tab === entry.id)}>
            {entry.label}
          </button>
        ))}
      </div>
      {(shapeTab || tab === SEA_AIR_TAB) && (
        <WorkspaceStats items={[
          { label: "Ground areas", value: terrainAreas.length },
          { label: "Lines", value: fortifications.length },
          { label: "Climate zones", value: climateZones.length },
          { label: "Sea and air marks", value: seaMarks.length + airfields.length + seas.length },
        ]}/>
      )}
      {tab !== "fortification" && tab !== TRY_TAB && <PreviewStatus preview={preview} />}

      {tab === FORCES_TAB ? (
        <>
          <PanelEmbedded.Provider value>{forces}</PanelEmbedded.Provider>
          <WorkspaceHeading title="Opening forces" />
          <OverlaySwitch label="On the map" title="The forces a game made from this map begins with, as the game draws them" value={overlayShown} onChange={onOverlayShown} />
          <OpeningForces value={preview?.value} polityName={polityName} colorOf={colorOf} />
        </>
      ) : tab === TRY_TAB ? (
        <>
          <PreviewStatus preview={preview} />
          {tryIt}
        </>
      ) : tab === FRONTS_TAB ? (
        fronts ?? <FrontsList value={preview?.value} polityName={polityName} colorOf={colorOf} onLocate={onLocateFront} />
      ) : tab === SEA_AIR_TAB ? (
        <SeaAirTab
          seaMarks={seaMarks}
          airfields={airfields}
          seas={seas}
          setSeaMarks={setSeaMarks}
          setAirfields={setAirfields}
          setSeas={setSeas}
          selection={seaAirSelection}
          onPick={(choice) => onSeaAirPick?.(choice)}
          onUnpick={() => onSeaAirPick?.(null)}
          onLocate={(row) => onSeaAirLocate?.(row)}
          onRemove={(list, id) => onSeaAirRemove?.(list, id)}
          kind={seaAirKind}
          onKind={(kind) => onSeaAirKind?.(kind)}
          waterKm={waterMarkKm}
          onWaterKm={(km) => onWaterMarkKm?.(km)}
          activeTool={activeTool}
          setActiveTool={setActiveTool}
          found={(
            <>
              <OverlaySwitch label="Found by the engine" title="The harbours the engine finds, each body of water in its own tint, and every country's airfields" value={overlayShown} onChange={onOverlayShown} />
              <SeaAirFound value={preview?.value} />
            </>
          )}
        />
      ) : picked ? (
        <>
          <button type="button" onClick={onUnpick} style={{ ...pillButton(false), alignSelf: "flex-start" }}>
            {BACK_LABELS[tab]}
          </button>
          <ShapeDetail kind={tab} row={picked} patch={(fields) => patch(picked.id, fields)} owners={owners} groupNames={groupNames} />
          <ShapeActions onZoom={() => onZoom(tab, picked.id)} onRemove={() => onRemove(tab, picked.id)} />
        </>
      ) : (
        <>
          {tab === "terrain" && (
            <>
              <OverlaySwitch label="Going" title="How hard each region is to cross, as the engine reads it" value={overlayShown} onChange={onOverlayShown} />
              {overlayShown && <GoingKey value={preview?.value} />}
            </>
          )}
          {tab === "climate" && (
            <WeatherAhead value={preview?.value} day={weatherDay} onDay={(day) => onWeatherDay?.(day)} picked={weatherPicked} weatherLabels={WEATHER_LABELS} />
          )}
          <WorkspaceSearch value={query} onChange={(value) => { setQuery(value); setShown(WORKSPACE_PAGE_SIZE); }} placeholder="Find shape by name, level, owner or scenario note..." />
          {tab === "fortification" && <WorkspaceSelect label="Fortification owner" value={ownerFilter}
            onChange={(value) => { setOwnerFilter(value); setShown(WORKSPACE_PAGE_SIZE); }}
            options={[{ value: "*", label: "All owners" }, ...presentOwners.map((key) => ({ value: key, label: ownerName(key) }))]}/>}
          {!filtered.length && list.length > 0 && <WorkspaceEmpty title="No matching shapes" description="Change the search or owner filter. Existing terrain and war geography are unchanged."/>}
          <button
            type="button"
            onClick={() => setActiveTool(drawing ? "select" : tab)}
            style={{ ...pillButton(drawing), display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}
          >
            <Icon name={tab === "terrain" ? "mountain" : tab === "fortification" ? "wall" : "climate"} size={14} />
            {drawing ? DRAWING_LABELS[tab] : DRAW_LABELS[tab]}
          </button>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {list.length === 0 && <div style={{ ...hint, padding: "4px 2px" }}>{EMPTY_LABELS[tab]}</div>}
            {visible.map((row) => (
              <div key={row.id} style={{ border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.09))", borderRadius: 8, display: "flex", alignItems: "center", gap: 6, padding: "6px 8px" }}>
                <button type="button" onClick={() => onPick(tab, row.id)} style={{ background: "transparent", border: "none", color: "var(--oh-ui-text, white)", cursor: "pointer", flex: 1, minWidth: 0, textAlign: "left", padding: 0, display: "flex", alignItems: "center", gap: 8 }}>
                  {tab === "climate" && <Swatch color={row.color || "#7f8c99"} />}
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 13, fontWeight: 600, overflowWrap: "anywhere" }}>{row.name || "Unnamed"}</span>
                    <ShapeSummary kind={tab} row={row} ownerName={ownerName} />
                  </span>
                </button>
                <button type="button" onClick={() => onZoom(tab, row.id)} title="Zoom to it" style={iconButton}>
                  <Icon name="fit" size={14} />
                </button>
                <button type="button" onClick={() => onRemove(tab, row.id)} title="Delete" style={{ ...iconButton, color: "#f87171" }}>
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
          </div>
          <WorkspaceMore shown={visible.length} total={filtered.length} onMore={() => setShown((value) => value + WORKSPACE_PAGE_SIZE)}/>
          {(tab === "climate" || tab === "terrain") && (
            <WorldStart
              tab={tab}
              count={list.length}
              onStart={() => onReplacePreset?.(tab, JSON.parse(JSON.stringify(tab === "climate" ? WORLD_CLIMATE_ZONES : WORLD_TERRAIN_AREAS)))}
            />
          )}
          {tab === "climate" && (
            <div title="Mark lakes and seas in the region panel (Can freeze). They freeze in a season whose effects say Water freezes." style={{ fontSize: 12, color: "var(--oh-ui-muted, rgba(255,255,255,0.75))" }}>
              {freezingCount === 0 ? "No water region can freeze yet." : freezingCount === 1 ? "1 water region can freeze." : `${freezingCount} water regions can freeze.`}
            </div>
          )}
        </>
      )}
    </Panel>
  );
};

export default WarMapPanel;
