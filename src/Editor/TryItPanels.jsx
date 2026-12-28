/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// "Try it", as the Workshop's War workspace and the designer's Military page
// both show it (WarMapPanel.jsx, Game/GameUI/DesignerTryIt.jsx):
//
//   RehearsalPanel   the scenario's war rehearsed for as many days as asked
//                    (rehearsal.js, useTryIt.js useRehearsal): the wars it
//                    begins with, pairs pretended at war for it alone, the run
//                    as it goes and its calling off, then a day slider and
//                    each country's ground gained and lost, formations lost,
//                    battles and pockets closed by that day
//   TestFightPanel   two kinds of troops against each other (testFight.js,
//                    useTryIt.js useTestFight): each side's strength day by
//                    day, and the ground the attackers took
//
// Read only: nothing here changes the scenario.

import { matchesCountrySearch } from "../runtime/countrySearch.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { inputStyle, pillButton } from "./editorStyles.js";
import { WorkspaceMore, WorkspaceSearch, workspaceCard, workspaceMuted } from "./EditorWorkspaceControls.jsx";
import { FIGHT_DAYS_MOST, FIGHT_FORMATIONS_MOST, FIGHT_WORKS } from "./testFightChoices.js";
import { isWaterType } from "../runtime/regionTypes.js";

const ACCENT = "#2bc1f3";
const OTHER = "#ff8a4c";
const SHOWN_FIRST = 12;
const NAMES_SHOWN = 6;
const head = { fontSize: 12.5, fontWeight: 700 };
const warn = { fontSize: 11.5, lineHeight: 1.45, color: "#fbbf24" };
const row = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const field = { ...inputStyle, padding: "6px 8px", minWidth: 0 };
const smallButton = (active = false, disabled = false) => ({ ...pillButton(active), padding: "5px 11px", fontSize: 12, opacity: disabled ? 0.5 : 1, cursor: disabled ? "default" : "pointer" });
const Swatch = ({ color, size = 11 }) => (
  <span aria-hidden="true" style={{ width: size, height: size, flexShrink: 0, borderRadius: "50%", background: color, boxShadow: "0 0 0 1px rgba(0,0,0,0.5)" }} />
);

// Names in the page's own language, as one list ("A, B and C").
const listOf = (names) => {
  const language = (typeof document !== "undefined" && document.documentElement?.lang) || "en";
  try {
    return new Intl.ListFormat(language, { type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
};

// ---- the rehearsal --------------------------------------------------------------------------------------------------

const WarLine = ({ war, polityName }) => (
  <div style={{ ...row, fontSize: 12 }}>
    <span data-no-translate style={{ minWidth: 0, overflowWrap: "anywhere" }}>{listOf(war.sideA.map(polityName))}</span>
    <span style={workspaceMuted}>against</span>
    <span data-no-translate style={{ minWidth: 0, overflowWrap: "anywhere" }}>{listOf(war.sideB.map(polityName))}</span>
    {war.pretend && <span style={{ color: ACCENT, fontWeight: 700, fontSize: 11 }}>Pretend</span>}
  </div>
);

// A list of region names, the first few and how many more.
const Regions = ({ label, names, tone }) => {
  if (names.length === 0) return null;
  const more = names.length - NAMES_SHOWN;
  return (
    <div style={{ fontSize: 11.5, lineHeight: 1.45 }}>
      <span style={{ color: tone, fontWeight: 700 }}>{`${label} ${names.length}`}</span>
      {" "}
      <span data-no-translate style={workspaceMuted}>{names.slice(0, NAMES_SHOWN).join(", ")}</span>
      {more > 0 && <span style={workspaceMuted}>{` and ${more} more`}</span>}
    </div>
  );
};

export const RehearsalSummary = ({ rows, polityName = (key) => key, colorOf = () => "#777" }) => {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(SHOWN_FIRST);
  const found = useMemo(() => {
    const words = query.trim().toLowerCase();
    const all = Array.isArray(rows) ? rows : [];
    return words ? all.filter((entry) => matchesCountrySearch(words, polityName(entry.owner), entry.owner) || `${polityName(entry.owner)} ${entry.owner}`.toLowerCase().includes(words)) : all;
  }, [rows, query, polityName]);
  if (!Array.isArray(rows)) return null;
  if (rows.length === 0) return <div style={workspaceMuted}>Nobody fought by this day.</div>;
  const visible = found.slice(0, shown);
  return (
    <>
      {rows.length > SHOWN_FIRST && <WorkspaceSearch value={query} onChange={(text) => { setQuery(text); setShown(SHOWN_FIRST); }} placeholder="Find a country..." />}
      <div role="list" aria-label="What the rehearsal came to, by country" style={{ display: "grid", gap: 5 }}>
        {visible.map((entry) => (
          <div role="listitem" key={entry.owner} style={{ ...workspaceCard, padding: "7px 9px", display: "grid", gap: 3 }}>
            <div style={{ ...row, gap: 7 }}>
              <Swatch color={colorOf(entry.owner)} />
              <span data-no-translate style={{ ...head, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{polityName(entry.owner)}</span>
            </div>
            <Regions label="Gained" names={entry.gained} tone="#3ddc84" />
            <Regions label="Lost" names={entry.lost} tone="#ff6b6b" />
            <div style={{ ...workspaceMuted, display: "flex", flexWrap: "wrap", gap: 10 }}>
              <span>{`${entry.formationsLost} formations lost`}</span>
              <span>{`${entry.battles} battles`}</span>
              <span>{`${entry.pocketsClosed} pockets closed`}</span>
              {entry.pocketsLost > 0 && <span>{`${entry.pocketsLost} pockets lost`}</span>}
            </div>
          </div>
        ))}
      </div>
      {found.length === 0 && <div style={workspaceMuted}>No country matches.</div>}
      <WorkspaceMore shown={visible.length} total={found.length} onMore={() => setShown((count) => count + SHOWN_FIRST)} />
    </>
  );
};

// The rehearsal: what it begins with, the days asked, the pairs pretended at war, and what came of it.
//   info        what the worker found it begins with ({ countries, wars, land }: warPreviewWorkerCore.js "try")
//   rehearsal   useTryIt.js useRehearsal's
//   initial     { days, pretend } to begin with, and `start` to rehearse at once with them (a rehearsal asked for elsewhere)
//   onMap       where the days can be shown on a map somewhere else: shown as a button beside the summary
export const RehearsalPanel = ({ info, rehearsal, polityName = (key) => key, colorOf = () => "#777", initial = null, onMap = null, busy = false }) => {
  const [days, setDays] = useState(() => String(Math.max(1, Math.round(Number(initial?.days) || 30))));
  const [pretend, setPretend] = useState(() => (Array.isArray(initial?.pretend) ? initial.pretend : []));
  const [one, setOne] = useState("");
  const [other, setOther] = useState("");
  const { state, view, rehearse, cancel, showDay } = rehearsal;
  const [day, setDay] = useState(() => (state.status === "done" ? state.days : 0));
  const running = state.status === "running";
  const done = state.status === "done";
  const countries = Array.isArray(info?.countries) ? info.countries : [];
  const asked = Math.max(1, Math.round(Number(days) || 0));
  const start = () => rehearse({ days: asked, pretend });
  // A rehearsal asked for elsewhere (the designer's "On the map"): begun once the map is read.
  const begun = useRef(false);
  useEffect(() => {
    if (!initial?.start || begun.current || !info || running) return;
    begun.current = true;
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial, info]);
  // A finished rehearsal is shown from its last day.
  useEffect(() => {
    if (done) setDay(state.days);
  }, [done, state.days]);
  const addPair = () => {
    if (!one || !other || one === other) return;
    const key = [one, other].sort().join("|");
    if (pretend.some((pair) => [...pair].sort().join("|") === key)) return;
    setPretend([...pretend, [one, other]]);
    setOther("");
  };
  const wars = Array.isArray(state.wars) && running ? state.wars : Array.isArray(info?.wars) ? info.wars : [];
  // (The day asked for, once it is in; till then the last one shown, or the whole rehearsal's.)
  const summary = view?.summary ?? state.summary;
  const share = state.days > 0 ? Math.min(1, state.day / state.days) : 0;
  const seconds = Math.max(1, Math.round((Number(state.ms) || 0) / 1000));

  return (
    <div style={{ display: "grid", gap: 8 }}>
      {info && info.land === false && <div style={warn}>This scenario has no land war: there is nothing to rehearse.</div>}
      <div style={{ ...workspaceCard, display: "grid", gap: 7 }}>
        <div style={head}>Begins at war</div>
        {wars.length === 0 && pretend.length === 0 && <div style={workspaceMuted}>No country begins at war.</div>}
        {wars.map((war, at) => <WarLine key={at} war={war} polityName={polityName} />)}
        {!running && pretend.map((pair, at) => (
          <div key={pair.join("|")} style={row}>
            <WarLine war={{ sideA: [pair[0]], sideB: [pair[1]], pretend: true }} polityName={polityName} />
            <button type="button" onClick={() => setPretend(pretend.filter((_, index) => index !== at))} style={smallButton()} title="Take this pair out of the rehearsal">Remove</button>
          </div>
        ))}
        {!running && (
          <div style={row} title="For this rehearsal only: never saved in the scenario">
            <select aria-label="One country" value={one} onChange={(event) => setOne(event.target.value)} style={{ ...field, flex: "1 1 120px" }}>
              <option value="">Pretend at war…</option>
              {countries.map((name) => <option key={name} value={name} data-no-translate>{polityName(name)}</option>)}
            </select>
            <select aria-label="The other country" value={other} onChange={(event) => setOther(event.target.value)} style={{ ...field, flex: "1 1 120px" }}>
              <option value="">with…</option>
              {countries.filter((name) => name !== one).map((name) => <option key={name} value={name} data-no-translate>{polityName(name)}</option>)}
            </select>
            <button type="button" disabled={!one || !other} onClick={addPair} style={smallButton(false, !one || !other)}>Add</button>
          </div>
        )}
      </div>
      <div style={row}>
        <label style={{ ...row, fontSize: 12 }}>
          <span>Days</span>
          <input type="number" min={1} step={1} value={days} disabled={running} onChange={(event) => setDays(event.target.value)} style={{ ...field, width: 90 }} />
        </label>
        {running
          ? <button type="button" onClick={cancel} style={smallButton(false)}>Cancel</button>
          : <button type="button" disabled={busy || !info} onClick={start} style={smallButton(true, busy || !info)}>Rehearse</button>}
      </div>
      {running && (
        <div style={{ display: "grid", gap: 4 }} role="status">
          <div style={{ height: 6, borderRadius: 3, background: "var(--oh-ui-line, rgba(255,255,255,0.12))", overflow: "hidden" }}>
            <div style={{ width: `${Math.round(share * 1000) / 10}%`, height: "100%", background: ACCENT }} />
          </div>
          <div style={workspaceMuted}>{`Day ${state.day} of ${state.days}`}</div>
        </div>
      )}
      {state.status === "cancelled" && <div style={workspaceMuted} role="status">Called off.</div>}
      {state.status === "failed" && <div style={warn} role="alert">The rehearsal could not be finished.</div>}
      {done && (
        <>
          <div style={workspaceMuted} role="status">{`${state.days} days rehearsed in ${seconds} s`}</div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            <span style={{ flex: "0 0 auto" }}>Day</span>
            <input
              type="range"
              min={0}
              max={state.days}
              step={1}
              value={day}
              aria-label="Day"
              onChange={(event) => {
                const next = Number(event.target.value);
                setDay(next);
                showDay(next);
              }}
              style={{ flex: 1, minWidth: 0, accentColor: ACCENT }}
            />
            <span style={{ flex: "0 0 auto", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{view?.day === day ? view.date : ""}</span>
          </label>
          {onMap && <button type="button" onClick={() => onMap({ days: state.days, pretend })} style={{ ...smallButton(false), justifySelf: "start" }}>Replay on the map</button>}
          <RehearsalSummary rows={summary} polityName={polityName} colorOf={colorOf} />
        </>
      )}
    </div>
  );
};

// ---- the test fight -------------------------------------------------------------------------------------------------

const KIND_LABELS = { infantry: "Infantry", armor: "Armour", artillery: "Artillery", garrison: "Garrison" };
const WORKS_LABELS = { 0: "Not dug in", 1: "A scrape", 2: "Field works", 3: "A base's works" };
// Level 0 to 10: how hard the ground is to cross (the Workshop's Ground tab says the same).
const TERRAIN_LEVEL_LABELS = ["Flat", "Easy", "Uneven", "Rough", "Hard going", "Difficult", "Very difficult", "Severe", "Extreme", "Nearly impassable", "Impassable"];

const troopKey = (troop) => (troop.type ? `type:${troop.type}` : `kind:${troop.kind}`);
const troopOfKey = (key) => (key.startsWith("type:") ? { type: key.slice(5) } : { kind: key.slice(5) });

// Each side's strength day by day, drawn.
const StrengthChart = ({ strength }) => {
  const width = 300;
  const height = 120;
  const most = Math.max(1, ...strength[0], ...strength[1]);
  const days = Math.max(1, strength[0].length - 1);
  const line = (series) => series.map((value, day) => `${day === 0 ? "M" : "L"}${((day / days) * width).toFixed(1)},${(height - (value / most) * height).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Each side's strength, day by day" style={{ width: "100%", height: "auto", background: "var(--oh-ui-raised, rgba(255,255,255,0.04))", borderRadius: 6 }}>
      <path d={line(strength[0])} fill="none" stroke={ACCENT} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      <path d={line(strength[1])} fill="none" stroke={OTHER} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
};

//   troops       testFight.js fightTroopsOf's: the scenario's land types and the ordinary kinds
//   unitTypes, regionTypes, zones   the scenario's own (its climate zones as the engine reads them)
//   date, era    the scenario's
//   fight        useTryIt.js useTestFight's
export const TestFightPanel = ({ troops = [], unitTypes = [], regionTypes = [], zones = [], date = "", era = 2, fight }) => {
  const nameOf = (troop) => troop.name || KIND_LABELS[troop.kind] || troop.kind;
  const first = troops[0] ? troopKey(troops[0]) : "kind:infantry";
  const [sides, setSides] = useState([{ troop: first, count: "4" }, { troop: first, count: "4" }]);
  const [regionType, setRegionType] = useState("");
  const [terrain, setTerrain] = useState(0);
  const [zoneId, setZoneId] = useState("");
  const [season, setSeason] = useState("");
  const [works, setWorks] = useState(0);
  const [days, setDays] = useState("30");
  const zone = zones.find((entry) => entry.id === zoneId) ?? null;
  const land = regionTypes.filter((type) => type?.id && !isWaterType(type));
  const setSide = (at, fields) => setSides(sides.map((side, index) => (index === at ? { ...side, ...fields } : side)));
  const go = () => fight.fight({
    attackers: { ...troopOfKey(sides[0].troop), count: Number(sides[0].count) },
    defenders: { ...troopOfKey(sides[1].troop), count: Number(sides[1].count) },
    unitTypes,
    regionTypes,
    regionType,
    terrain,
    zone,
    season: zone ? season || zone.seasons?.[0]?.name || "" : "",
    date,
    works,
    era,
    days: Number(days),
  });
  const result = fight.result;
  const held = result?.held.regions ?? 0;
  const theirs = result?.held.of ?? 0;
  const percent = Math.round((result?.held.share ?? 0) * 100);
  const labelOf = (at) => nameOf(troops.find((troop) => troopKey(troop) === sides[at].troop) ?? troopOfKey(sides[at].troop));
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
        {[["Attackers", "Attackers' troops"], ["Defenders", "Defenders' troops"]].map(([title, troopsLabel], at) => (
          <div key={title} style={{ ...workspaceCard, display: "grid", gap: 6 }}>
            <div style={{ ...row, gap: 6 }}><Swatch color={at === 0 ? ACCENT : OTHER} /><span style={head}>{title}</span></div>
            <select aria-label={troopsLabel} value={sides[at].troop} onChange={(event) => setSide(at, { troop: event.target.value })} style={field}>
              {troops.map((troop) => <option key={troopKey(troop)} value={troopKey(troop)} {...(troop.name ? { "data-no-translate": true } : {})}>{nameOf(troop)}</option>)}
            </select>
            <label style={{ ...row, fontSize: 12 }}>
              <span>Formations</span>
              <input type="number" min={1} max={FIGHT_FORMATIONS_MOST} value={sides[at].count} onChange={(event) => setSide(at, { count: event.target.value })} style={{ ...field, width: 70 }} />
            </label>
            {at === 1 && (
              <select aria-label="Dug in" value={works} onChange={(event) => setWorks(Number(event.target.value))} style={field}>
                {FIGHT_WORKS.map((level) => <option key={level} value={level}>{WORKS_LABELS[level]}</option>)}
              </select>
            )}
          </div>
        ))}
      </div>
      <div style={{ ...workspaceCard, display: "grid", gap: 6 }}>
        <div style={row}>
          <span style={{ fontSize: 12, flex: "0 0 70px" }}>Ground</span>
          <select aria-label="Ground" value={regionType} onChange={(event) => setRegionType(event.target.value)} style={{ ...field, flex: "1 1 120px" }}>
            <option value="">Usual ground</option>
            {land.map((type) => <option key={type.id} value={type.id} data-no-translate>{type.name || type.id}</option>)}
          </select>
        </div>
        <div style={row}>
          <span style={{ fontSize: 12, flex: "0 0 70px" }}>Terrain</span>
          <input type="range" min={0} max={10} step={1} value={terrain} aria-label="Terrain" onChange={(event) => setTerrain(Number(event.target.value))} style={{ flex: 1, minWidth: 0, accentColor: ACCENT }} />
          <span style={{ fontSize: 12, flex: "0 0 110px", textAlign: "right" }}>{TERRAIN_LEVEL_LABELS[terrain]}</span>
        </div>
        <div style={row}>
          <span style={{ fontSize: 12, flex: "0 0 70px" }}>Weather</span>
          <select aria-label="Climate zone" value={zoneId} onChange={(event) => { setZoneId(event.target.value); setSeason(""); }} style={{ ...field, flex: "1 1 120px" }}>
            <option value="">No weather</option>
            {zones.map((entry) => <option key={entry.id} value={entry.id} data-no-translate>{entry.name || entry.id}</option>)}
          </select>
          {zone && (
            <select aria-label="Season" value={season || zone.seasons?.[0]?.name || ""} onChange={(event) => setSeason(event.target.value)} style={{ ...field, flex: "1 1 100px" }}>
              {(zone.seasons ?? []).map((entry) => <option key={entry.name} value={entry.name} data-no-translate>{entry.name}</option>)}
            </select>
          )}
        </div>
      </div>
      <div style={row}>
        <label style={{ ...row, fontSize: 12 }}>
          <span>Days</span>
          <input type="number" min={1} max={FIGHT_DAYS_MOST} value={days} onChange={(event) => setDays(event.target.value)} style={{ ...field, width: 80 }} />
        </label>
        <button type="button" disabled={fight.busy} onClick={go} style={smallButton(true, fight.busy)}>Fight</button>
      </div>
      {fight.error && <div style={warn} role="alert">The test fight could not be fought.</div>}
      {result && (
        <div style={{ ...workspaceCard, display: "grid", gap: 6 }}>
          <StrengthChart strength={result.strength} />
          {[0, 1].map((at) => {
            const left = result.left[at];
            const fielded = result.formations[at][0];
            const strength = Math.round(result.strength[at][result.days]);
            const began = Math.round(result.strength[at][0]);
            return (
              <div key={at} style={{ ...row, gap: 7, fontSize: 12 }}>
                <Swatch color={at === 0 ? ACCENT : OTHER} />
                <span data-no-translate style={{ fontWeight: 700 }}>{labelOf(at)}</span>
                <span style={workspaceMuted}>{`${left} of ${fielded} formations left · strength ${strength} of ${began}`}</span>
              </div>
            );
          })}
          <div style={{ fontSize: 12 }}>{`The attackers hold ${held} of ${theirs} of the defenders' regions, ${percent}% of their ground, after ${result.days} days.`}</div>
        </div>
      )}
    </div>
  );
};
