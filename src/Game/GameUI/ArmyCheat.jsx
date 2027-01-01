/*! Open Historia — division and army editor. AGPL-3.0-or-later. */
import React, { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { uiString as t } from "../../runtime/translator.js";
import CheatCountryPicker from "./CheatCountryPicker.jsx";
import { useTurnRunning } from "./useTurnRunning.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import { getLibraryState } from "../../runtime/library.js";
import { playerWriteOptions } from "../../runtime/playerControlActions.js";
import { unseenEvents } from "../../runtime/unseenEvents.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { inSharedGame, isSharedMultiplayerSession, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import { MODES, normalizeForces } from "../../runtime/forces/state.js";
import { CHANGED, SOLO, TURN, armyFields, armyTypes, reviewArmyChange, applyArmyChange, personnel } from "../../runtime/forces/armyCheat.js";
import { ARMY_TURN, ARMY_CHANGED, armyRosterDraft, reviewArmyRoster, applyArmyRoster } from "../../runtime/forces/armyCheat.js";

const grid = { display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,170px),1fr))" };
const stack = { display: "grid", gap: 5, minWidth: 0 };
const labels = {
  name: "Division name", type: "Division type", mode: "Division mode",
  strength: "Strength (%)", stock: "Supply (days)", fatigue: "Fatigue (%)", works: "Fortifications",
};
const ranges = { strength: "0.01–100", stock: "0–60", fatigue: "0–100", works: "0–3" };
const words = { infantry:"Infantry", armor:"Armor", garrison:"Garrison", artillery:"Artillery",
  ease:"At ease", station:"Station", defend:"Defend", attack:"Attack", conquer:"Conquer" };
const operations = { edit:"Save division", copy:"Copy division", remove:"Remove division" };
const shared = () => isSharedMultiplayerSession() || inSharedGame();
const blocked = world => isSimulationBusy() || unseenEvents.unseenFor(world).size > 0;
const part = key => "cheats.army" + key[0].toUpperCase() + key.slice(1);
const title = id => t(words[id] || id);

export default function ArmyCheat({ polities = [], inputStyle, buttonStyle, mutate, busy, runBusy, setStatus }) {
  const world = useRuntimeState("world");
  const game = useRuntimeState("game");
  const multiplayer = useSyncExternalStore(subscribeSharedGameRole, shared);
  const running = useTurnRunning();
  const unseen = useUnseenEventIds();
  const [grouping, setGrouping] = useState(false);
  const saving = useRef(false);
  const [country, setCountry] = useState("");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(null);
  const [fields, setFields] = useState({});
  const [op, setOp] = useState("edit");
  const forces = useMemo(() => normalizeForces(world?.forces), [world?.forces]);
  const owners = useMemo(() => {
    const byKey = new Map(polities.map(row => [row.code, row]));
    return [...new Set(forces.formations.map(row => row.owner))]
      .map(code => byKey.get(code) || { code, name: code })
      .sort((a,b) => t(a.name).localeCompare(t(b.name)));
  }, [forces, polities]);
  const owner = (owners.find(row => row.code === country)
    || owners.find(row => row.code === game?.country) || owners[0])?.code || "";
  const rows = forces.formations.filter(row => row.owner === owner);
  const before = selection?.before.owner === owner ? selection.before : null;
  const types = armyTypes(world, game, owner);
  const typeName = type => t(types.find(item => item.id === type)?.name || words[type] || type);
  const describe = row => [row.id, row.name, typeName(armyFields(row).type), row.strength + "%"].filter(Boolean).join(" · ");
  const visible = rows.filter(row => !query || (describe(row) + " " + row.kind + " " + row.army).toLowerCase().includes(query.trim().toLowerCase()));
  const choose = id => {
    const row = rows.find(item => item.id === id);
    setSelection(row ? { before: { ...row }, campaign: getLibraryState()?.activeGameId, actor: game.country } : null);
    setFields(row ? armyFields(row) : {});
    setOp("edit");
    setStatus("");
  };
  if (multiplayer || game?.humanCountries?.length) return <p>{t(SOLO)}</p>;
  if (!game?.country || !owners.length) return <p>{t("No land divisions in this game.")}</p>;
  const request = { before, fields, op };
  let preview, error;
  if (before) {
    try {
      if (running || unseen.size || blocked(world)) throw new Error(TURN);
      if (selection.actor !== game.country || selection.campaign !== getLibraryState()?.activeGameId) throw new Error(CHANGED);
      preview = reviewArmyChange(world, game, request);
    } catch (reason) { error = t(reason.message); }
  }
  const save = async () => {
    if (!preview || busy || saving.current) return;
    if (op !== "edit" && !window.confirm(t(op === "copy" ? "Create a copy at the same location?" : "Remove this division permanently?") + "\n" + describe(before))) return;
    saving.current = true;
    try {
      await runBusy(async () => {
        const check = current => {
          if (shared()) throw new Error(t(SOLO));
          if (blocked(current)) throw new Error(t(TURN));
          if (getLibraryState()?.activeGameId !== selection.campaign) throw new Error(t(CHANGED));
        };
        check(world);
        await mutate(current => {
          check(current);
          try { return applyArmyChange(current, game, { ...request, expectedCount: preview.count }, true); }
          catch (reason) { throw new Error(t(reason.message)); }
        }, playerWriteOptions(game, selection.campaign));
        choose("");
        setQuery("");
        return t("Division changes saved.");
      });
    } finally { saving.current = false; }
  };
  const display = (key, value) => key === "type" ? typeName(value) : key === "mode" ? title(value) : value || "—";
  const old = before && armyFields(before);
  const next = preview?.after && armyFields(preview.after);
  const strength = rows.reduce((sum,row) => sum + row.strength, 0);
  const men = value => "≈ " + personnel(world,game,value).toLocaleString();
  const total = strength + (preview?.after?.strength || 0) - (op === "copy" ? 0 : before?.strength || 0);
  const field = key => {
    const props = { style: inputStyle, value: fields[key], "data-oh-part":part(key),
      onChange: e => setFields({ ...fields, [key]:e.target.value }) };
    return <label style={stack} key={key}>
      <span>{t(labels[key])} {ranges[key]}</span>
      {key === "mode" ? <select {...props}>{MODES.map(id => <option key={id} value={id}>{title(id)}</option>)}</select>
        : key === "type" ? <select {...props}>
          {!types.some(item => item.id === old.type) && <option value={old.type}>{old.type}</option>}
          {types.map(({id}) => <option key={id} value={id}>{typeName(id)}</option>)}
        </select> : <input {...props} inputMode={key === "name" ? "text" : "decimal"} maxLength={key === "name" ? 80 : 6} />}
    </label>;
  };
  return <fieldset disabled={busy} data-no-translate="" data-oh-part="cheats.army"
    style={{ ...stack, gap:12, border:0, padding:0, margin:0, fontSize:"0.8rem" }}>
    <div style={stack} data-oh-part="cheats.armyCountry">
      <span>{t("Country")}</span>
      <CheatCountryPicker polities={owners} value={owner} disabled={busy} clearable={false}
        onChange={code => { setCountry(code); setQuery(""); choose(""); }} />
    </div>
    <div className="oh-cheats-country-tabs" role="group" aria-label={t("Division and army editor")} style={{ margin: 0 }}>
      <button type="button" aria-pressed={!grouping} data-oh-part="cheats.armyDivisions"
        onClick={() => { setGrouping(false); setStatus(""); }}>{t("Divisions")} · {rows.length}</button>
      <button type="button" aria-pressed={grouping} data-oh-part="cheats.armyArmies"
        onClick={() => { setGrouping(true); setStatus(""); }}>{t("Armies")} · {forces.armies.filter(a => a.owner === owner).length}</button>
    </div>
    <ArmyRosterEditor key={JSON.stringify([getLibraryState()?.activeGameId, game.country, game.playerControl?.revision, owner])}
      {...{ owner, world, game, forces, rows, describe, inputStyle, buttonStyle, mutate, busy, runBusy, setStatus }}
      visible={grouping} locked={running || !!unseen.size} />
    {!grouping && <>
    <div style={{ ...grid, gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))" }}>
      <label style={stack}>{t("Find division by name, type or ID")}<input type="search" style={inputStyle} value={query}
        onChange={e => { setQuery(e.target.value); choose(""); }} /></label>
      <label style={stack}>{t("Division")}<select style={inputStyle} value={before?.id || ""} data-oh-part="cheats.armyDivision"
        onChange={e => choose(e.target.value)}>
        <option value="">{t(visible.length ? "Choose a division" : "No matches")} ({visible.length})</option>
        {visible.map(row => <option key={row.id} value={row.id}>{describe(row)}</option>)}
      </select></label>
    </div>
    <div className="oh-cheats-info" data-oh-part="cheats.armyPreview">
      <strong>{t("Divisions")} · {rows.length}{preview && op !== "edit" && " → " + preview.nextCount}</strong>
      <div>{t("Estimated personnel")} · {men(strength)}{preview && men(total) !== men(strength) && " → " + men(total)}</div>
      {before && <div>{describe(before)} · {before.lat}°, {before.lng}°</div>}
      {before && <div>{t("Army")} · {before.army ? armyName(forces.armies.find(a => a.id === before.army)) : t("Unassigned")}</div>}
      {next && Object.keys(labels).filter(key => old[key] !== next[key]).map(key =>
        <div key={key}>{t(labels[key])} · {display(key,old[key])} → {display(key,next[key])}</div>)}
    </div>
    {before && <>
      <select style={inputStyle} value={op} data-oh-part="cheats.armyOperation" aria-label={t("Action")} onChange={e => setOp(e.target.value)}>
        {Object.keys(operations).map(id => <option key={id} value={id}>{t(operations[id])}</option>)}
      </select>
      {op !== "remove" && <div style={grid}>{Object.keys(labels).map(field)}</div>}
      <div aria-live="polite" style={{color:"var(--oh-ui-muted)"}}>{error || t("Saving cheats disables achievements for this game.")}</div>
      <div style={grid}>
        <button type="button" style={buttonStyle} onClick={() => choose("")}>{t("Cancel")}</button>
        <button type="button" disabled={!preview || busy} style={{ ...buttonStyle, opacity:preview ? 1 : 0.5 }}
          data-oh-part="cheats.armySave" onClick={save}>{t(operations[op])}</button>
      </div>
    </>}
    </>}
  </fieldset>;
}

const armyName = army => army?.name ? army.name + " · " + army.id : army?.id || "—";
const rowStyle = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, minWidth: 0 };
const muted = { color: "var(--oh-ui-muted,#b3b3ba)", fontSize: ".74rem", lineHeight: 1.4 };
const checks = { margin: 0, width: 17, height: 17, flex: "0 0 auto", accentColor: "var(--oh-ui-accent,#78c4e6)" };
const pageSize = 50;

function ArmyCondition({ rows, chosen, values = {}, update, inputStyle, action }) {
  const members = rows.filter(f => chosen.has(f.id)).map(armyFields);
  if (!members.length) return null;
  const span = key => {
    const values = members.map(f => Number(f[key]));
    const low = Math.min(...values), high = Math.max(...values);
    return low === high ? String(low) : [low, high].join("–");
  };
  return <section className="oh-cheats-info" style={{ ...stack, gap: 8 }} data-oh-part="cheats.armyCondition">
    <div style={{ ...rowStyle, justifyContent: "space-between" }}>
      <b>{t("Division readiness")} · {members.length}</b>
      <button type="button" style={action(false)} data-oh-part="cheats.armyRestore"
        onClick={() => update({ ...values, strength: "100", stock: "60", fatigue: "0" })}>
        {t("Restore strength and supplies")}
      </button>
    </div>
    <div style={muted}>{t("Applies to all checked divisions, including those hidden by search. Leave a field blank to keep its value.")}</div>
    <div style={{ ...grid, gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,max(170px,45%)),1fr))" }}>
      {Object.keys(ranges).map(key => <label key={key} style={stack}>
        <span>{t(labels[key])} · <bdi>{span(key)}</bdi></span>
        <input style={inputStyle} type="text" inputMode="decimal" maxLength={8}
          value={values[key] ?? ""} placeholder={t("Unchanged") + " · " + ranges[key]}
          data-oh-part={part("group" + key[0].toUpperCase() + key.slice(1))}
          onChange={e => update({ ...values, [key]: e.target.value })} />
      </label>)}
    </div>
  </section>;
}

function ArmyRosterEditor({ visible, owner, world, game, forces, rows, describe, inputStyle, buttonStyle,
  mutate, busy, runBusy, setStatus, locked }) {
  const armies = forces.armies.filter(a => a.owner === owner);
  const [id, setId] = useState(null);
  const [pending, setPending] = useState(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const saving = useRef(false);
  if (!visible) return null;

  const byId = new Map(armies.map(a => [a.id, a]));
  const army = id === "" ? "" : byId.has(id) ? id : armies[0]?.id || "";
  const draft = pending || armyRosterDraft(forces, owner, army);
  const campaign = getLibraryState()?.activeGameId;
  const update = change => { setStatus(""); setPending({ ...draft, ...change }); };
  const choose = next => {
    setPending(null); setId(next); setQuery(""); setFilter(""); setOffset(0); setStatus("");
  };
  const chosen = new Set(draft.units);
  const counts = new Map();
  for (const f of rows) counts.set(f.army, (counts.get(f.army) || 0) + 1);
  const needle = query.trim().toLocaleLowerCase();
  // i18n-ignore: internal prefix for a filter value.
  const rosterFilter = id => "army:" + id;
  const matches = rows.filter(f => (!filter || (filter === "free" ? !f.army : filter === rosterFilter(f.army)))
    && (!needle || describe(f).toLocaleLowerCase().includes(needle)));
  const toggle = (members, add) => {
    const units = new Set(chosen);
    for (const f of members) {
      if (add) units.add(f.id);
      else units.delete(f.id);
    }
    update({ units: [...units] });
  };
  const first = offset < matches.length ? offset : 0;
  const shown = matches.slice(first, first + pageSize);
  const allMatched = matches.length > 0 && matches.every(f => chosen.has(f.id));
  const editing = byId.get(draft.army);
  const disabled = busy || locked || blocked(world) || !!world.activeInteractive;
  let preview, error = "";
  try { preview = reviewArmyRoster(world, game, draft); }
  catch (reason) { error = reason.message; }
  const save = async disband => {
    if (disabled || saving.current || (!disband && !preview)) return;
    const request = { ...draft, disband };
    const closing = disband ? [editing] : preview.closing;
    if (closing.length && !window.confirm(t("Disband these armies? Their divisions stay on the map and keep their orders.")
      + "\n" + closing.map(armyName).join("\n"))) return;
    saving.current = true;
    try {
      await runBusy(async () => {
        let destination = draft.army;
        await mutate(current => {
          if (shared()) throw new Error(t(SOLO));
          if (blocked(current)) throw new Error(t(ARMY_TURN));
          if (getLibraryState()?.activeGameId !== campaign) throw new Error(t(ARMY_CHANGED));
          try {
            const next = applyArmyRoster(current, game, request, closing.length > 0);
            if (!destination) destination = next.forces.formations.find(f => f.id === draft.units[0])?.army;
            return next;
          } catch (reason) { throw new Error(t(reason.message)); }
        }, playerWriteOptions(game, campaign));
        choose(disband ? null : destination);
        return t(disband ? "Army disbanded. The divisions kept their orders." : "Army changes saved.");
      });
    } finally { saving.current = false; }
  };
  const action = (inactive, primary = false) => ({ ...buttonStyle, opacity: inactive ? .5 : 1,
    ...(primary ? {} : { background: "transparent" }), overflowWrap: "anywhere", minWidth: 0 });

  return <section data-oh-part="cheats.armyRoster" style={{ ...stack, gap: 10, overflowWrap: "anywhere" }}>
    <div style={rowStyle}>
      <select aria-label={t("Army")} data-oh-part="cheats.armyGroup" value={draft.army}
        style={{ ...inputStyle, minWidth: 0, flex: "1 1 11rem" }} onChange={e => choose(e.target.value)}>
        {!editing && <option value="">{t("New army")}</option>}
        {armies.map(a => <option value={a.id} key={a.id}>{armyName(a)} ({counts.get(a.id)})</option>)}
      </select>
      <button type="button" data-oh-part="cheats.armyNew" style={action(!editing)} disabled={!editing}
        onClick={() => choose("")}>＋ {t("New army")}</button>
    </div>
    <div style={grid}>
      <label style={stack}>{t("Army name")}
        <input style={inputStyle} value={draft.name} maxLength={80} data-oh-part="cheats.armyGroupName"
          onChange={e => update({ name: e.target.value })} />
      </label>
      <label style={stack}>{t("Commander")}
        <input style={inputStyle} value={draft.general} maxLength={80} data-oh-part="cheats.armyCommander"
          onChange={e => update({ general: e.target.value })} />
      </label>
    </div>
    <label style={{ ...rowStyle, cursor: "pointer" }}>
      <input type="checkbox" checked={draft.reinforce} style={checks} data-oh-part="cheats.armyReinforce"
        onChange={e => update({ reinforce: e.target.checked })} />
      <b>{t("Auto-reinforce")}</b>
      <span style={muted}>{t("New divisions join this army and follow its current order.")}</span>
    </label>
    <ArmyCondition {...{ rows, chosen, inputStyle, action }} values={draft.condition} update={condition => update({ condition })} />
    <div style={muted}>{t("Check the divisions to include in this army. Uncheck members to detach them. Existing orders stay in effect.")}</div>
    <div style={grid}>
      <input type="search" data-oh-part="cheats.armyRosterSearch" style={inputStyle} value={query}
        placeholder={t("Find division by name, type or ID")} aria-label={t("Find division by name, type or ID")}
        onChange={e => { setQuery(e.target.value); setOffset(0); }} />
      <select data-oh-part="cheats.armyRosterFilter" value={filter} style={inputStyle} aria-label={t("Divisions")}
        onChange={e => { setFilter(e.target.value); setOffset(0); }}>
        <option value="">{t("All divisions")} ({rows.length})</option>
        <option value="free">{t("Unassigned")} ({counts.get("") || 0})</option>
        {armies.map(a => <option value={rosterFilter(a.id)} key={a.id}>{armyName(a)} ({counts.get(a.id)})</option>)}
      </select>
    </div>
    <div style={{ ...rowStyle, justifyContent: "space-between" }}>
      <b>{t("Selected")} · {chosen.size} / {rows.length}</b>
      <button type="button" data-oh-part="cheats.armyToggleMatches" disabled={!matches.length} style={action(!matches.length)}
        onClick={() => toggle(matches, !allMatched)}>{t(allMatched ? "Clear matches" : "Select matches")} ({matches.length})</button>
    </div>
    <div className="oh-cheats-info" key={JSON.stringify([filter, first])}
      style={{ maxHeight: "min(26vh,15rem)", overflowY: "auto", padding: 3, scrollbarWidth: "thin" }}>
      {!shown.length && <div style={{ padding: 8 }}>{t("No matches")}</div>}
      {shown.map(f => <label key={f.id} style={{ ...rowStyle, flexWrap: "nowrap", padding: "8px 7px", cursor: "pointer",
        borderRadius: 5, background: chosen.has(f.id) ? "var(--oh-ui-active,rgba(255,255,255,.1))" : undefined }}>
        <input type="checkbox" value={f.id} checked={chosen.has(f.id)} style={checks}
          data-oh-part="cheats.armyMember" onChange={e => toggle([f], e.target.checked)} />
        <span style={{ flex: 1, minWidth: 0, color: "var(--oh-ui-text,#fff)" }}>{describe(f)}</span>
        <span style={{ maxWidth: "38%", textAlign: "end" }}>{f.army ? armyName(byId.get(f.army)) : t("Unassigned")}</span>
      </label>)}
    </div>
    {matches.length > pageSize && <div style={{ ...rowStyle, justifyContent: "space-between" }}>
      <button type="button" style={action(!first)} disabled={!first} onClick={() => setOffset(first - pageSize)}>{t("Previous")}</button>
      <span>{first + 1}–{first + shown.length} / {matches.length}</span>
      <button type="button" style={action(first + pageSize >= matches.length)} disabled={first + pageSize >= matches.length}
        onClick={() => setOffset(first + pageSize)}>{t("Next")}</button>
    </div>}
    <div data-oh-part="cheats.armyRosterPreview" style={muted} aria-live="polite">
      {preview && <div style={rowStyle}><span>{t("Divisions joining")} · {preview.joining}</span>
        <span>{t("Divisions leaving")} · {preview.leaving}</span>
        {preview.adjusted > 0 && <strong data-oh-part="cheats.armyAdjusted">{t("Divisions to update")} · {preview.adjusted}</strong>}
      </div>}
      {preview?.previous && <div>{t("Reinforcements will switch from")} · {armyName(preview.previous)}</div>}
      {preview?.closing.length > 0 && <div>{t("Armies that will disband")} · {preview.closing.map(armyName).join(", ")}</div>}
      {t(disabled && !busy ? ARMY_TURN : error || "Saving cheats disables achievements for this game.")}
    </div>
    <div style={{ ...rowStyle, justifyContent: "flex-end" }}>
      {editing && <button type="button" style={{ ...action(disabled || error === ARMY_CHANGED), marginInlineEnd: "auto" }}
        data-oh-part="cheats.armyDisband" disabled={disabled || error === ARMY_CHANGED}
        onClick={() => save(true)}>{t("Disband army")}</button>}
      <button type="button" style={action(false)} data-oh-part="cheats.armyReset" onClick={() => choose(army)}>{t("Reset")}</button>
      <button type="button" data-oh-part="cheats.armyGroupSave" style={action(disabled || !preview, true)}
        disabled={disabled || !preview} onClick={() => save(false)}>{t(editing ? "Save army" : "Create army")}</button>
    </div>
  </section>;
}
