/*! Open Historia — the Scenario Editor's unit types © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "add custom units types that have their own custom stats for scenarios so like a dragon troop that is an air troop
// and super strong and very tough" (the owner, 2026-11-13).
//
// The scenario's own unit types (runtime/unitTypes.js, world.unitTypes), in the Features tab under Wars, after how its
// wars are fought: each a name, the kind of unit it is, how hard it hits, how little it loses and how fast it moves
// against an ordinary unit of that kind, a mark of its own, a line on what it is, and the countries that may field it.
// A type of a land kind (a troop type of the war engine: runtime/forces/troopTypes.js) says too how broad the ground it
// takes is ("make it so they have customizable area of land they can take", the owner, 2026-11-29), in plain words or
// as a figure, and how much of the armies of the countries that may field it are raised as it.
// A type is of the land, the sea or the air ("dont do the 'eras' thing, because some scenarios might want f-22's in
// medival europe or whatever. that stuff should be left to the scenario designer", the owner, 2026-12-07): one of the
// sea or the air says its role, how fast and how far it goes, its weapons, what it finds and how hard it is to find,
// where it is based, what it carries and how long one takes to build, and one of the land may have weapons too (a
// coastal battery, flak). A set of types to start from (runtime/unitTypeSets.js) is added with one key, and is then
// the scenario's own to change.
// Part of the editor's form, as the war settings are: the drawer's Save writes them (libraryBar.jsx handleSave), and
// the Workshop is handed them as they stand, saved or not, so a unit placed there can be of one (Editor/UnitPopup.jsx).

import React, { useEffect, useRef, useState } from "react";

import { useTouchPrimary } from "../../runtime/mobileUi.js";
import { BUILD_DAYS_MOST, CARRY_KINDS, CARRY_MOST, FIGURE_MOST, ICON_MOST, LAND_UNIT_TYPES, NAME_MOST, NOTE_MOST, PACE_KM_MOST, RANGE_KM_MOST, REACH_KM_MOST, SEEN_AS, SEES_KM_MOST, SENSOR_KINDS, SPEED_MOST, TARGET_KINDS, UNIT_TYPES, UNIT_TYPES_MOST, domainOf, unitTypeGround, unitTypeShare } from "../../runtime/unitTypes.js";
import { UNIT_TYPE_SETS } from "../../runtime/unitTypeSets.js";
import {
  DOMAINS, GROUND_CHOICES, basingKept, domainBasings, domainHas, domainRoles, freeTargetKinds, mayAddWeapon, shareShown, typedAmount, typedCount,
  typedUnitTypeFigure, typedUnitTypeGround, typedUnitTypeShare, typedWeaponPower, weaponsKept, withCarried, withNewUnitType, withNewWeapon, withSight,
  withUnitType, withUnitTypeDomain, withUnitTypeOwner, withUnitTypeSet, withWeapon, withoutUnitType, withoutUnitTypeOwner, withoutWeapon,
} from "./scenarioUnitTypes.js";

export const BASE_LABELS = Object.freeze({
  infantry: "Infantry",
  armor: "Armor",
  air: "Air",
  naval: "Naval",
  artillery: "Artillery",
  garrison: "Garrison",
});
export const BASE_GLYPHS = Object.freeze({ infantry: "🛡", armor: "⚙", air: "✈", naval: "⚓", artillery: "💥", garrison: "🏰" });
const FIGURE_HINTS = Object.freeze({
  attack: "How hard it hits against an ordinary unit of its kind: 2 is twice as hard.",
  toughness: "How little it loses against an ordinary unit of its kind: 2 loses half as much.",
  speed: "How fast it moves on the map against an ordinary unit of its kind: 2 is twice as fast.",
  ground: "How broad a strip of ground it takes as it advances, against an ordinary unit of its kind: 2 is twice as broad, 0.5 half as broad, 0 takes no ground at all.",
  share: "How much of the army of each country that may field it is raised as this type, when an army is raised or called up without naming a type. 0 raises it only when it is asked for by name.",
});
// The ground a type takes, in plain words (scenarioUnitTypes.js GROUND_CHOICES).
const GROUND_LABELS = Object.freeze({ none: "None", narrow: "Narrow", normal: "Normal", wide: "Wide", "very wide": "Very wide" });
// The three arms a type may be of, and what a type of the sea or the air says of itself (runtime/unitTypes.js).
const DOMAIN_LABELS = Object.freeze({ land: "Land", sea: "Sea", air: "Air" });
const ROLE_LABELS = Object.freeze({
  capital: "Capital ship",
  escort: "Escort",
  submarine: "Submarine",
  carrier: "Carrier",
  transport: "Transport",
  minelayer: "Minelayer",
  fighter: "Fighter",
  bomber: "Bomber",
  strike: "Strike",
  patrol: "Patrol",
  scout: "Scout",
});
const TARGET_LABELS = Object.freeze({ ships: "Ships", submarines: "Submarines", aircraft: "Aircraft", troops: "Troops", bases: "Bases" });
const SEES_LABELS = Object.freeze({ ships: "Finds ships from (km)", submarines: "Finds submarines from (km)", aircraft: "Finds aircraft from (km)" });
const SEEN_LABELS = Object.freeze({ normal: "Normal", low: "Low", hidden: "Hidden until hunted" });
const BASING_LABELS = Object.freeze({ harbour: "Harbour", airfield: "Airfield", deck: "A carrier's deck", anywhere: "Anywhere on own ground" });
const CARRY_LABELS = Object.freeze({ troops: "Troops", aircraft: "Aircraft" });
const ARM_HINTS = Object.freeze({
  set: "Adds the set's ships, aircraft and shore defences to the unit types. A type of a name the scenario already has is left as it is.",
  role: "What it is for: a hint to the staff that commands it, and nothing more.",
  pace: "How many km it sails in a day.",
  rangeSea: "How far from a friendly harbour it may go, in km. 0 is anywhere.",
  rangeAir: "How far from its base it acts, in km.",
  weapons: "What it hits, how hard (1 is an ordinary warship's guns) and from how many km. It hurts only what one of its weapons hits, within that weapon's reach. An aircraft's weapon acts wherever it flies.",
  sees: "From how many km it finds each. What is not found cannot be aimed at. 0 finds none.",
  seen: "Low is found from half as far. Hidden is found only by one that finds submarines.",
  basing: "Where it lies when it is not out.",
  carries: "The land formations or the wings one of it carries.",
  days: "The days one takes to build.",
  navyShare: "How much of the navy of each country that may field it is raised as this type. 0 raises it only when it is asked for by name.",
});

const inputStyle = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: "10px",
  boxSizing: "border-box",
  color: "#f8fafc",
  fontFamily: "inherit",
  fontSize: "0.78rem",
  outline: "none",
  padding: "0.6rem 0.66rem",
  width: "100%",
};
const labelStyle = {
  color: "rgba(255,255,255,0.58)",
  display: "block",
  fontSize: "0.63rem",
  fontWeight: 700,
  letterSpacing: "0.05em",
  marginBottom: "0.3rem",
  textTransform: "uppercase",
};
const hintStyle = { color: "rgba(255,255,255,0.5)", fontSize: "0.7rem", lineHeight: 1.5 };
const pillStyle = (on) => ({
  alignItems: "center",
  background: on ? "rgba(43,193,243,0.16)" : "rgba(255,255,255,0.04)",
  border: `1px solid ${on ? "rgba(43,193,243,0.4)" : "rgba(255,255,255,0.08)"}`,
  borderRadius: "999px",
  color: on ? "#e0f6fe" : "rgba(255,255,255,0.7)",
  cursor: "pointer",
  display: "inline-flex",
  fontSize: "0.7rem",
  fontWeight: 700,
  gap: "0.35rem",
  minHeight: "1.8rem",
  padding: "0 0.65rem",
});
// On a touch screen .oh-tap (styles.css) makes a control a finger's 44 px, which an inline minHeight would beat.
const touchFit = (style, touch) => (touch ? { ...style, minHeight: undefined } : style);

// A figure's field: kept a keystroke at a time while it reads as a figure, and shown what was kept when it is left.
//   read   (text) => { value, ok }: what the text is as a figure (a multiplier, held to `most`, where none is given)
//   show   (value) => the text the field shows for a figure
const FigureField = ({ value, most, label, hint, onValue, read = (text) => typedUnitTypeFigure(text, most), show = (figure) => String(figure ?? 1) }) => {
  const ref = useRef(null);
  const shown = show(value);
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.value = shown;
  }, [shown]);
  const typed = (input, leaving) => {
    const { value: next, ok } = read(input.value);
    if (ok && next !== value) onValue(next);
    if (leaving) input.value = ok ? show(next) : shown;
  };
  return (
    <div title={hint}>
      <label style={labelStyle}>{label}</label>
      <input
        ref={ref}
        aria-label={label}
        defaultValue={shown}
        inputMode="decimal"
        onBlur={(event) => typed(event.target, true)}
        onChange={(event) => typed(event.target, false)}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        style={inputStyle}
      />
    </div>
  );
};

// An amount's text as its field shows it: 0 where none is said.
const list = (value) => (Array.isArray(value) ? value : []);
const amountShown = (amount) => String(amount ?? 0);

// One of a few choices, as a select.
//   options  [[value, label]]
const Choice = ({ label, hint, value, options, onValue }) => (
  <div title={hint}>
    <label style={labelStyle}>{label}</label>
    <select aria-label={label} onChange={(event) => onValue(event.target.value)} style={{ ...inputStyle, appearance: "auto" }} value={value}>
      {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </div>
);

// A type's weapons: a row each (what it hits, how hard, from how far, its Remove), and a key to add another while it
// may have one more.
const Weapons = ({ weapons, onChange, touch }) => (
  <div data-oh-unit-type-weapons="" title={ARM_HINTS.weapons}>
    <label style={labelStyle}>Weapons</label>
    <div style={{ display: "grid", gap: "0.5rem" }}>
      {weapons.map((weapon, index) => (
        <div key={index} style={{ alignItems: "flex-end", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <div style={{ flex: "1 1 7rem", minWidth: 0 }}>
            <Choice
              label="Hits"
              onValue={(hits) => onChange(withWeapon(weapons, index, { hits }))}
              options={TARGET_KINDS.filter((kind) => kind === weapon.hits || freeTargetKinds(weapons).includes(kind)).map((kind) => [kind, TARGET_LABELS[kind]])}
              value={weapon.hits}
            />
          </div>
          <div style={{ flex: "1 1 5rem", minWidth: 0 }}>
            <FigureField label="How hard" onValue={(power) => onChange(withWeapon(weapons, index, { power }))} read={typedWeaponPower} value={weapon.power} />
          </div>
          <div style={{ flex: "1 1 5rem", minWidth: 0 }}>
            <FigureField label="Reach (km)" onValue={(reach) => onChange(withWeapon(weapons, index, { reach }))} read={(text) => typedAmount(text, REACH_KM_MOST)} show={amountShown} value={weapon.reach ?? 0} />
          </div>
          <button
            aria-label="Remove weapon"
            className="oh-tap"
            onClick={() => onChange(withoutWeapon(weapons, index))}
            style={touchFit({ ...pillStyle(false), marginBottom: "0.25rem" }, touch)}
            type="button"
          >
            ×
          </button>
        </div>
      ))}
      {mayAddWeapon(weapons) ? (
        <div>
          <button className="oh-tap" onClick={() => onChange(withNewWeapon(weapons))} style={touchFit(pillStyle(true), touch)} type="button">Add weapon</button>
        </div>
      ) : null}
    </div>
  </div>
);

// What a type of the sea or the air says of itself, and the weapons of any type: the fields the drawer's rows and
// the Advanced Designer's unit library (DesignerUnitTypes.jsx) both show.
//   type     the type as the author is writing it
//   onPatch  (patch): the type's fields changed
export const UnitTypeArms = ({ type, onPatch, touch = false }) => {
  const base = UNIT_TYPES.includes(type?.base) ? type.base : "infantry";
  const domain = domainOf({ base });
  const weapons = Array.isArray(type?.weapons) ? type.weapons : [];
  return (
    <div data-oh-unit-type-arms="" style={{ display: "grid", gap: "0.8rem" }}>
      {domain !== "land" ? (
        <div data-oh-unit-type-arm="" style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: "repeat(auto-fit, minmax(7rem, 1fr))" }}>
          <Choice
            hint={ARM_HINTS.role}
            label="Role"
            onValue={(role) => onPatch({ role: role || undefined })}
            options={[["", "None"], ...domainRoles(domain).map((role) => [role, ROLE_LABELS[role]])]}
            value={domainRoles(domain).includes(type.role) ? type.role : ""}
          />
          {domainHas(domain, "pace") ? (
            <FigureField hint={ARM_HINTS.pace} label="Sailing speed (km a day)" onValue={(next) => onPatch({ pace: next || undefined })} read={(text) => typedAmount(text, PACE_KM_MOST, 1)} show={amountShown} value={type.pace ?? 0} />
          ) : null}
          <FigureField hint={domain === "sea" ? ARM_HINTS.rangeSea : ARM_HINTS.rangeAir} label="Range (km)" onValue={(next) => onPatch({ range: next || undefined })} read={(text) => typedAmount(text, RANGE_KM_MOST)} show={amountShown} value={type.range ?? 0} />
          <Choice
            hint={ARM_HINTS.basing}
            label="Basing"
            onValue={(basing) => onPatch({ basing: basingKept(domain, basing) })}
            options={domainBasings(domain).map((basing) => [basing, BASING_LABELS[basing]])}
            value={basingKept(domain, type.basing) ?? domainBasings(domain)[0]}
          />
          <FigureField hint={ARM_HINTS.days} label="Days to build" onValue={(next) => onPatch({ days: next || undefined })} read={(text) => typedAmount(text, BUILD_DAYS_MOST)} show={amountShown} value={type.days ?? 0} />
          {domainHas(domain, "share") ? (
            <FigureField hint={ARM_HINTS.navyShare} label="Share of its navies (%)" onValue={(next) => onPatch({ share: next })} read={typedUnitTypeShare} show={shareShown} value={unitTypeShare(type.share)} />
          ) : null}
        </div>
      ) : null}
      <Weapons onChange={(next) => onPatch({ weapons: weaponsKept(next) })} touch={touch} weapons={weapons} />
      {domain !== "land" ? (
        <div data-oh-unit-type-detection="" style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: "repeat(auto-fit, minmax(7rem, 1fr))" }}>
          {SENSOR_KINDS.map((kind) => (
            <FigureField hint={ARM_HINTS.sees} key={kind} label={SEES_LABELS[kind]} onValue={(next) => onPatch({ sees: withSight(type.sees, kind, next) })} read={(text) => typedAmount(text, SEES_KM_MOST)} show={amountShown} value={type.sees?.[kind] ?? 0} />
          ))}
          <Choice
            hint={ARM_HINTS.seen}
            label="How hard to find"
            onValue={(seen) => onPatch({ seen: seen === "low" || seen === "hidden" ? seen : undefined })}
            options={SEEN_AS.map((seen) => [seen, SEEN_LABELS[seen]])}
            value={type.seen === "low" || type.seen === "hidden" ? type.seen : "normal"}
          />
        </div>
      ) : null}
      {domain !== "land" ? (
        <div data-oh-unit-type-carrying="" style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: "repeat(auto-fit, minmax(7rem, 1fr))" }}>
          <Choice
            hint={ARM_HINTS.carries}
            label="Carries"
            onValue={(what) => onPatch({ carries: withCarried(type.carries, { what }) })}
            options={[["", "Nothing"], ...CARRY_KINDS.map((what) => [what, CARRY_LABELS[what]])]}
            value={CARRY_KINDS.includes(type.carries?.what) ? type.carries.what : ""}
          />
          {CARRY_KINDS.includes(type.carries?.what) ? (
            <FigureField hint={ARM_HINTS.carries} label="How many" onValue={(count) => onPatch({ carries: withCarried(type.carries, { count }) })} read={(text) => typedCount(text, CARRY_MOST)} show={amountShown} value={type.carries.count ?? 1} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

// A set of types to start from (runtime/unitTypeSets.js), added with one key: its types join the scenario's, and
// onSet(setId, set) is told, for the scenario to record where its ships and aircraft came from and the set's shipping.
export const UnitTypeSetPicker = ({ types, onChange, onSet = null, disabled = false, touch = false }) => {
  const [setId, setSetId] = useState(UNIT_TYPE_SETS[0]?.id ?? "");
  const full = disabled || list(types).length >= UNIT_TYPES_MOST;
  const addSet = () => {
    const { types: next, set } = withUnitTypeSet(list(types), setId);
    if (!set) return;
    onChange(next);
    if (typeof onSet === "function") onSet(set.id, set);
  };
  return (
    <div data-oh-unit-type-sets="" title={ARM_HINTS.set}>
      <label style={labelStyle}>Start from a set</label>
      <div style={{ display: "grid", gap: "0.4rem", gridTemplateColumns: "minmax(0, 1fr) auto" }}>
        <select aria-label="Start from a set" onChange={(event) => setSetId(event.target.value)} style={{ ...inputStyle, appearance: "auto" }} value={setId}>
          {UNIT_TYPE_SETS.map((set) => <option key={set.id} title={set.note} value={set.id}>{set.name}</option>)}
        </select>
        <button className="oh-tap" disabled={full} onClick={addSet} style={touchFit({ ...pillStyle(!full), opacity: full ? 0.5 : 1 }, touch)} type="button">Add its types</button>
      </div>
    </div>
  );
};

// The countries that may field a type: each a chip with its Remove, and a field to add another; none is any.
const Owners = ({ type, countries, listId, onAdd, onRemove, touch }) => {
  const [draft, setDraft] = useState("");
  const add = () => {
    if (!draft.trim()) return;
    onAdd(draft.trim());
    setDraft("");
  };
  return (
    <div>
      <label style={labelStyle}>Who may field it</label>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.35rem", marginBottom: "0.4rem" }}>
        {type.owners.length === 0 ? <span style={hintStyle}>Any country</span> : null}
        {type.owners.map((name) => (
          <span key={name} style={{ ...pillStyle(false), cursor: "default", paddingRight: "0.3rem" }}>
            <span data-no-translate="">{name}</span>
            <button
              aria-label={`Remove ${name}`}
              className="oh-tap"
              onClick={() => onRemove(name)}
              style={{ background: "transparent", border: "none", color: "rgba(255,255,255,0.6)", cursor: "pointer", fontSize: "0.8rem", padding: "0 0.25rem" }}
              type="button"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div style={{ display: "grid", gap: "0.4rem", gridTemplateColumns: "minmax(0, 1fr) auto" }}>
        <input
          aria-label="Add a country"
          list={listId}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") add(); }}
          placeholder="Add a country"
          style={inputStyle}
          value={draft}
        />
        <button className="oh-tap" disabled={!draft.trim()} onClick={add} style={touchFit({ ...pillStyle(Boolean(draft.trim())), opacity: draft.trim() ? 1 : 0.5 }, touch)} type="button">Add</button>
      </div>
      <datalist id={listId}>
        {countries.map((name) => <option key={name} value={name} />)}
      </datalist>
    </div>
  );
};

//   value      the form's unit types, as the author is writing them (scenarioUnitTypes.js)
//   countries  the names of the scenario's countries, offered as owners
//   onChange   (next): the form's unit types
//   onSet      (setId, set): a set of types (runtime/unitTypeSets.js) was added, for the scenario to record where its
//              ships and aircraft came from, and the set's merchant shipping
const ScenarioUnitTypes = ({ value, countries = [], onChange, onSet = null }) => {
  const touch = useTouchPrimary();
  const types = Array.isArray(value) ? value : [];
  const [draftName, setDraftName] = useState("");
  const [open, setOpen] = useState(() => new Set());
  const full = types.length >= UNIT_TYPES_MOST;
  const add = () => {
    const next = withNewUnitType(types, draftName);
    if (next.length === types.length) return;
    const made = next[next.length - 1];
    onChange(next);
    setOpen((was) => new Set([...was, made.id]));
    setDraftName("");
  };
  const toggle = (id) => setOpen((was) => {
    const next = new Set(was);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const change = (id, patch) => onChange(withUnitType(types, id, patch));

  return (
    <div data-oh-scenario-unit-types="" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "18px", marginBottom: "0.95rem", padding: "0.9rem" }}>
      <div style={{ color: "rgba(255,255,255,0.94)", fontSize: "0.95rem", fontWeight: 800 }}>Unit types</div>

      <div style={{ marginTop: "0.8rem" }}>
        <UnitTypeSetPicker onChange={onChange} onSet={onSet} touch={touch} types={types} />
      </div>

      <div style={{ display: "grid", gap: "0.4rem", gridTemplateColumns: "minmax(0, 1fr) auto", marginTop: "0.8rem" }}>
        <input
          aria-label="New unit type name (e.g. Dragon)"
          maxLength={NAME_MOST}
          onChange={(event) => setDraftName(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") add(); }}
          placeholder="New unit type name (e.g. Dragon)"
          style={inputStyle}
          value={draftName}
        />
        <button className="oh-tap" disabled={!draftName.trim() || full} onClick={add} style={touchFit({ ...pillStyle(Boolean(draftName.trim()) && !full), opacity: !draftName.trim() || full ? 0.5 : 1 }, touch)} type="button">Add</button>
      </div>

      {types.length === 0 ? <div style={{ ...hintStyle, marginTop: "0.6rem" }}>No unit types yet.</div> : null}

      <div style={{ display: "grid", gap: "0.5rem", marginTop: "0.7rem" }}>
        {types.map((type) => {
          const expanded = open.has(type.id);
          const base = UNIT_TYPES.includes(type.base) ? type.base : "infantry";
          const domain = domainOf({ base });
          return (
            <div key={type.id} style={{ border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", overflow: "hidden" }}>
              <button
                aria-expanded={expanded}
                className="oh-tap-row"
                onClick={() => toggle(type.id)}
                style={{ alignItems: "center", background: "rgba(255,255,255,0.04)", border: "none", color: "#f8fafc", cursor: "pointer", display: "flex", gap: "0.55rem", padding: "0.55rem 0.7rem", textAlign: "left", width: "100%" }}
                type="button"
              >
                <span aria-hidden="true" style={{ fontSize: "1rem", lineHeight: 1, minWidth: "1.2rem", textAlign: "center" }}>{type.icon || BASE_GLYPHS[base]}</span>
                <span data-no-translate="" style={{ flex: 1, fontSize: "0.82rem", fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{type.name}</span>
                <span style={{ ...hintStyle, whiteSpace: "nowrap" }}>{BASE_LABELS[base]}</span>
                <span aria-hidden="true" data-no-translate="" style={{ ...hintStyle, whiteSpace: "nowrap" }}>{`×${type.attack ?? 1} · ×${type.toughness ?? 1} · ×${type.speed ?? 1}`}</span>
                <span aria-hidden="true" style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.7rem" }}>{expanded ? "▴" : "▾"}</span>
              </button>
              {expanded ? (
                <div style={{ display: "grid", gap: "0.8rem", padding: "0.8rem 0.75rem" }}>
                  <div style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}>
                    <div>
                      <label style={labelStyle}>Name</label>
                      <input aria-label="Name" maxLength={NAME_MOST} onChange={(event) => change(type.id, { name: event.target.value })} style={inputStyle} value={type.name ?? ""} />
                    </div>
                    <div>
                      <label style={labelStyle}>Domain</label>
                      <div aria-label="Domain" role="radiogroup" style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                        {DOMAINS.map((arm) => (
                          <button
                            aria-checked={domain === arm}
                            className="oh-tap"
                            key={arm}
                            onClick={() => onChange(withUnitTypeDomain(types, type.id, arm))}
                            role="radio"
                            style={touchFit(pillStyle(domain === arm), touch)}
                            type="button"
                          >
                            {DOMAIN_LABELS[arm]}
                          </button>
                        ))}
                      </div>
                    </div>
                    {domain === "land" ? (
                      <div>
                        <label style={labelStyle}>Kind</label>
                        <select aria-label="Kind" onChange={(event) => change(type.id, { base: event.target.value })} style={{ ...inputStyle, appearance: "auto" }} value={base}>
                          {LAND_UNIT_TYPES.map((kind) => <option key={kind} value={kind}>{BASE_LABELS[kind]}</option>)}
                        </select>
                      </div>
                    ) : null}
                    <div>
                      <label style={labelStyle}>Icon</label>
                      <input aria-label="Icon" maxLength={ICON_MOST * 8} onChange={(event) => change(type.id, { icon: event.target.value })} placeholder={BASE_GLYPHS[base]} style={inputStyle} value={type.icon ?? ""} />
                    </div>
                  </div>
                  <div style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: "repeat(auto-fit, minmax(7rem, 1fr))" }}>
                    <FigureField hint={FIGURE_HINTS.attack} label="Attack" most={FIGURE_MOST} onValue={(next) => change(type.id, { attack: next })} value={type.attack} />
                    <FigureField hint={FIGURE_HINTS.toughness} label="Toughness" most={FIGURE_MOST} onValue={(next) => change(type.id, { toughness: next })} value={type.toughness} />
                    <FigureField hint={FIGURE_HINTS.speed} label="Speed" most={SPEED_MOST} onValue={(next) => change(type.id, { speed: next })} value={type.speed} />
                  </div>
                  {LAND_UNIT_TYPES.includes(base) ? (
                    <div data-oh-unit-type-ground="" style={{ display: "grid", gap: "0.8rem", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}>
                      <div title={FIGURE_HINTS.ground}>
                        <label style={labelStyle}>Ground it takes</label>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginBottom: "0.4rem" }}>
                          {GROUND_CHOICES.map((choice) => (
                            <button
                              aria-pressed={unitTypeGround(type.ground) === choice.value}
                              className="oh-tap"
                              key={choice.word}
                              onClick={() => change(type.id, { ground: choice.value })}
                              style={touchFit(pillStyle(unitTypeGround(type.ground) === choice.value), touch)}
                              type="button"
                            >
                              {GROUND_LABELS[choice.word]}
                            </button>
                          ))}
                        </div>
                        <FigureField hint={FIGURE_HINTS.ground} label="Breadth against an ordinary unit" onValue={(next) => change(type.id, { ground: next })} read={typedUnitTypeGround} show={(figure) => String(unitTypeGround(figure))} value={unitTypeGround(type.ground)} />
                      </div>
                      <FigureField hint={FIGURE_HINTS.share} label="Share of its armies (%)" onValue={(next) => change(type.id, { share: next })} read={typedUnitTypeShare} show={shareShown} value={unitTypeShare(type.share)} />
                    </div>
                  ) : null}
                  <UnitTypeArms onPatch={(patch) => change(type.id, patch)} touch={touch} type={type} />
                  <div>
                    <label style={labelStyle}>Note</label>
                    <input aria-label="Note" maxLength={NOTE_MOST} onChange={(event) => change(type.id, { note: event.target.value })} style={inputStyle} value={type.note ?? ""} />
                  </div>
                  <Owners
                    countries={countries}
                    listId={`oh-unit-type-owners-${type.id}`}
                    onAdd={(owner) => onChange(withUnitTypeOwner(types, type.id, owner))}
                    onRemove={(owner) => onChange(withoutUnitTypeOwner(types, type.id, owner))}
                    touch={touch}
                    type={{ ...type, owners: Array.isArray(type.owners) ? type.owners : [] }}
                  />
                  <div>
                    <button className="oh-tap" onClick={() => onChange(withoutUnitType(types, type.id))} style={touchFit({ ...pillStyle(false), color: "#f87171" }, touch)} type="button">Delete type</button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default ScenarioUnitTypes;
