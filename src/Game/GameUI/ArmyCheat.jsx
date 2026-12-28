/*! Open Historia — division editor. AGPL-3.0-or-later. */
import React, { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { uiString as t } from "../../runtime/translator.js";
import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import { getLibraryState } from "../../runtime/library.js";
import { playerWriteOptions } from "../../runtime/playerControlActions.js";
import { unseenEvents } from "../../runtime/unseenEvents.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { inSharedGame, isSharedMultiplayerSession, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import { MODES, normalizeForces } from "../../runtime/forces/state.js";
import { CHANGED, SOLO, TURN, armyFields, armyTypes, reviewArmyChange, applyArmyChange, personnel } from "../../runtime/forces/armyCheat.js";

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

export default function ArmyCheat({ inputStyle, buttonStyle, mutate, busy, runBusy, setStatus }) {
  const world = useRuntimeState("world");
  const game = useRuntimeState("game");
  const multiplayer = useSyncExternalStore(subscribeSharedGameRole, shared);
  const saving = useRef(false);
  const [countryQuery, setCountryQuery] = useState("");
  const [country, setCountry] = useState("");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(null);
  const [fields, setFields] = useState({});
  const [op, setOp] = useState("edit");
  const forces = useMemo(() => normalizeForces(world?.forces), [world?.forces]);
  const owners = useMemo(() => [...new Set(forces.formations.map(row => row.owner))]
    .map(name => ({ name, label: t(name) })).sort((a,b) => a.label.localeCompare(b.label)), [forces]);
  const options = owners.filter(({name,label}) => !countryQuery || matchesCountrySearch(countryQuery, name)
    || label.toLowerCase().includes(countryQuery.toLowerCase()));
  const owner = country || (options.find(item => item.name === game?.country) || options[0])?.name || "";
  const rows = forces.formations.filter(row => row.owner === owner);
  const before = selection?.before;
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
      if (blocked(world)) throw new Error(TURN);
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
    <div style={grid}>
      <label style={stack}>{t("Find country")}<input type="search" style={inputStyle} value={countryQuery}
        onChange={e => { setCountryQuery(e.target.value); setCountry(""); setQuery(""); choose(""); }} /></label>
      <label style={stack}>{t("Country")}<select style={inputStyle} value={owner} data-oh-part="cheats.armyCountry"
        onChange={e => { setCountry(e.target.value); setQuery(""); choose(""); }}>
        {!options.length && <option value="">{t("No matches")}</option>}
        {options.map(item => <option key={item.name} value={item.name}>{item.label}</option>)}
      </select></label>
    </div>
    <div style={grid}>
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
  </fieldset>;
}
