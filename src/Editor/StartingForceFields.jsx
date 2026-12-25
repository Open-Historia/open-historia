/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The fields of one placed row of a scenario's starting forces (startingForcesDoc.js), as the War workspace's Forces
// tab and the popup on the map edit them alike:
//
//   every row     its name, owner, type (a kind, or one of the scenario's own types of its arm that its owner may
//                 field: runtime/unitTypes.js) and strength
//   a formation   what it is doing (at ease, holding a base, defending), how deep it is dug in, and its army
//   a fleet       at sea or in port, and on patrol (at sea)
//   a wing        at an airfield, or aboard one of its owner's carriers, by name; and kept on the ground
//
// Each change is handed up as a patch (`onPatch`); the document keeps the references whole (withPlacedPatch).

import { useState } from "react";
import { inputStyle, labelDim, pillButton } from "./editorStyles.js";
import { mayFieldUnitType } from "../runtime/unitTypes.js";
import { DIG_LEVELS, STARTING_LAND_KINDS, ownerKey } from "../runtime/startingForces.js";
import { uiString } from "../runtime/translator.js";

export const KIND_LABELS = { infantry: "Infantry", armor: "Armour", artillery: "Artillery", garrison: "Garrison" };
export const MODE_LABELS = { ease: "At ease", station: "Holding a base", defend: "Defending" };
export const DIG_LABELS = { 0: "Not dug in", 1: "Shallow", 2: "Field works", 3: "A base" };
const ARM_BASES = { formation: STARTING_LAND_KINDS, fleet: ["naval"], wing: ["air"] };
const NAME_PLACEHOLDERS = { formation: "Formation name, e.g. III Corps", fleet: "Fleet name, e.g. Home Fleet", wing: "Wing name, e.g. 1st Fighter Wing" };

const Field = ({ label, children, title }) => (
  <label title={title} style={{ display: "grid", gap: 4, minWidth: 0 }}>
    <span style={labelDim}>{label}</span>
    {children}
  </label>
);
const select = { ...inputStyle, padding: "5px 6px", minWidth: 0 };
const Choices = ({ label, value, options, onChange }) => (
  <div role="group" aria-label={label} style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
    {options.map(([key, text]) => (
      <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} style={{ ...pillButton(value === key), padding: "4px 8px", fontSize: 11 }}>{text}</button>
    ))}
  </div>
);

// Whether a fleet's type carries aircraft (a carrier), where the scenario's types are known.
const carries = (types, fleet) => types.find((type) => type.id === fleet.unitType)?.carries?.what === "aircraft";

// The owner's carriers a wing may be put aboard, by name: its fleets of a type that carries aircraft (all its fleets
// where the Workshop does not hold the scenario's types).
export const carriersFor = (forces, owner, types = []) => {
  const own = (forces?.fleets ?? []).filter((fleet) => owner && ownerKey(fleet.owner) === ownerKey(owner));
  return types.length > 0 ? own.filter((fleet) => carries(types, fleet)) : own;
};

const StartingForceFields = ({ arm, row, forces, polities = [], unitTypes = [], onPatch, onNewArmy, nameRef = null }) => {
  const [typedStrength, setTypedStrength] = useState(null);
  if (!row) return null;
  const owner = row.owner || "";
  const ownerKnown = polities.some((polity) => polity.key === owner);
  const bases = ARM_BASES[arm] ?? STARTING_LAND_KINDS;
  const ownTypes = unitTypes.filter((type) => bases.includes(type.base) && (type.id === row.unitType || mayFieldUnitType(type, owner)));
  const typeValue = row.unitType ? `own:${row.unitType}` : arm === "formation" ? row.kind || "infantry" : "";
  const pickType = (value) => {
    if (value.startsWith("own:")) {
      const type = unitTypes.find((entry) => entry.id === value.slice(4));
      if (type) onPatch(arm === "formation" ? { unitType: type.id, kind: type.base } : { unitType: type.id });
      return;
    }
    onPatch(arm === "formation" ? { unitType: "", kind: value } : { unitType: "" });
  };
  const armies = (forces?.armies ?? []).filter((army) => owner && ownerKey(army.owner) === ownerKey(owner));
  const carriers = carriersFor(forces, owner, unitTypes);
  const strength = typedStrength && typedStrength.id === row.id ? typedStrength.text : row.strength ?? 100;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <input ref={nameRef} value={row.name || ""} onChange={(event) => onPatch({ name: event.target.value })} placeholder={uiString(NAME_PLACEHOLDERS[arm] ?? NAME_PLACEHOLDERS.formation)} aria-label="Name" style={{ ...inputStyle, padding: "6px 8px", fontSize: 13, fontWeight: 600 }} />
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 76px", gap: 6 }}>
        <Field label="Type">
          <select value={typeValue} onChange={(event) => pickType(event.target.value)} style={select} aria-label="Type">
            {arm === "formation" ? STARTING_LAND_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>) : <option value="">Ordinary</option>}
            {row.unitType && !ownTypes.some((type) => type.id === row.unitType) && <option value={`own:${row.unitType}`}>A type this owner cannot field</option>}
            {ownTypes.map((type) => <option key={type.id} value={`own:${type.id}`} data-no-translate="">{type.icon ? `${type.icon} ${type.name}` : type.name}</option>)}
          </select>
        </Field>
        <Field label="Strength">
          <input type="number" min="1" max="100" value={strength} aria-label="Strength percent" style={select}
            onChange={(event) => {
              const text = event.target.value;
              setTypedStrength({ id: row.id, text });
              const n = Number(text);
              if (text.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 100) onPatch({ strength: n });
            }}
            onBlur={() => setTypedStrength(null)} />
        </Field>
      </div>
      <Field label="Owner">
        <select value={ownerKnown ? owner : ""} onChange={(event) => onPatch({ owner: event.target.value })} style={select} aria-label="Owner">
          {!ownerKnown && (owner ? <option value="" data-no-translate="">{owner}</option> : <option value="">Choose a country…</option>)}
          {polities.map((polity) => <option key={polity.key} value={polity.key} data-no-translate="">{polity.name}</option>)}
        </select>
      </Field>
      {arm === "formation" && (
        <>
          <Field label="Doing">
            <Choices label="Doing" value={row.mode || "ease"} onChange={(mode) => onPatch({ mode })} options={Object.entries(MODE_LABELS)} />
          </Field>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 6 }}>
            <Field label="Dug in">
              <select value={String(Math.round(Number(row.works) || 0))} onChange={(event) => onPatch({ works: Number(event.target.value) })} style={select} aria-label="Dug in">
                {DIG_LEVELS.map((level) => <option key={level} value={String(level)}>{DIG_LABELS[level]}</option>)}
              </select>
            </Field>
            <Field label="Army">
              <select value={row.army || ""} disabled={!owner} style={select} aria-label="Army"
                onChange={(event) => (event.target.value === "+" ? onNewArmy?.(row) : onPatch({ army: event.target.value }))}>
                <option value="">In no army</option>
                {armies.map((army) => <option key={army.id} value={army.id} data-no-translate="">{army.name || uiString("Unnamed army")}</option>)}
                {onNewArmy && <option value="+">New army…</option>}
              </select>
            </Field>
          </div>
        </>
      )}
      {arm === "fleet" && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Choices label="Lies" value={row.at === "port" ? "port" : "sea"} onChange={(at) => onPatch({ at })} options={[["sea", "At sea"], ["port", "In port"]]} />
          {row.at !== "port" && (
            <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12 }} title="Patrols the water where it lies from the first day">
              <input type="checkbox" checked={row.patrol === true} onChange={(event) => onPatch({ patrol: event.target.checked })} />
              On patrol
            </label>
          )}
        </div>
      )}
      {arm === "wing" && (
        <>
          <Field label="Based">
            <select value={row.carrier || ""} onChange={(event) => onPatch({ carrier: event.target.value })} style={select} aria-label="Based">
              <option value="">At the nearest airfield</option>
              {carriers.length > 0 && (
                <optgroup label={uiString("Aboard a carrier")}>
                  {carriers.map((fleet) => <option key={fleet.id} value={fleet.id} data-no-translate="">{fleet.name || uiString("Unnamed fleet")}</option>)}
                </optgroup>
              )}
            </select>
          </Field>
          <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12 }}>
            <input type="checkbox" checked={row.grounded === true} onChange={(event) => onPatch({ grounded: event.target.checked })} />
            Kept on the ground
          </label>
        </>
      )}
    </div>
  );
};

export default StartingForceFields;
