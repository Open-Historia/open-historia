/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// Inline editor for a unit placed in the Workshop, anchored where the map was
// clicked — the units a scenario starts with (world.units, source "scenario").
// Mirrors CityPopup: Escape/Enter closes, Delete removes.
//
// Its kind, and then which of the scenario's own unit types (runtime/unitTypes.js,
// set in the Scenario Editor under Wars) it is, if any: those of that kind (a
// type's base) its owner may field. A naval unit is one of the sea types, an
// air unit one of the air types. An air unit of a type that flies from a deck
// may be put on one of its owner's ships (deck: that naval unit's id), and goes
// aboard the carrier nearest it at the game's start; otherwise it is at the
// airfield nearest it.

import { useEffect, useRef, useState } from "react";
import { panelSurface, inputStyle, pillButton } from "./editorStyles.js";
import { UNIT_TYPES } from "../runtime/gameState.js";
import { mayFieldUnitType } from "../runtime/unitTypes.js";
import { uiString } from "../runtime/translator.js";
import { startingUnitEdit,startingUnitStrength } from "../runtime/startingUnitAuthoring.js";

const TYPE_LABELS = {
  infantry: "Infantry",
  armor: "Armour",
  air: "Air",
  naval: "Naval",
  artillery: "Artillery",
  garrison: "Garrison",
};
const DECK_GROUP_LABEL = "On a ship's deck";

const UnitPopup = ({ unit, x, y, isNew, polities = [], unitTypes = [], units = [], onChange, onDelete, onClose }) => {
  const nameRef = useRef(null);
  // The strength as typed, for the unit it was typed for. Clamping each
  // keystroke made an emptied box read 1 at once, so 75 could not be typed
  // over 100; the unit takes a value only once it is a whole 1..100, and the
  // box shows the unit's own strength again when it is left.
  const [typedStrength, setTypedStrength] = useState(null);
  const [editError,setEditError]=useState("");
  const strengthDraft = typedStrength && typedStrength.id === unit?.id ? typedStrength.text : null;

  useEffect(() => {
    if (!nameRef.current) return;
    nameRef.current.focus();
    if (isNew) nameRef.current.select();
  }, [isNew]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" || e.key === "Enter") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!unit) return null;
  const left = Math.max(8, Math.min(x - 20, (window.innerWidth || 1200) - 300));
  const top = Math.max(8, Math.min(y + 14, (window.innerHeight || 800) - 330));
  const ownerKnown = polities.some((p) => p.key === unit.ownerCode);
  const kind = unit.type || "infantry";
  // The scenario's own unit types this unit may be: those of its kind its owner may field, and the one it is.
  const ownType = unitTypes.find((type) => type.id === unit.unitType) ?? null;
  const ownTypes = unitTypes.filter((type) => type === ownType || (type.base === kind && mayFieldUnitType(type, unit.ownerCode)));
  // A kind changed leaves the type and the deck behind; a type changed, the deck.
  const tryPatch=patch=>{
    const checked=startingUnitEdit(unit,patch,unitTypes,polities.map(p=>({code:p.key})));
    if(checked.error){setEditError(checked.error);return;}
    setEditError("");onChange(patch);
  };
  const pickKind = (value) => tryPatch({ type: value, unitType: "", deck: "" });
  const pickOwnType = (id) => {
    const picked = unitTypes.find((type) => type.id === id);
    tryPatch(picked ? { type: picked.base, unitType: picked.id, deck: "" } : { unitType: "", deck: "" });
  };
  // An air unit of a type that flies from a deck: its owner's ships it may be put on, carriers first.
  const onDeck = kind === "air" && ownType?.basing === "deck";
  const carries = (ship) => unitTypes.find((type) => type.id === ship.unitType)?.carries?.what === "aircraft";
  const ships = onDeck
    ? units
      .filter((other) => other?.id !== unit.id && other?.type === "naval" && String(other.ownerCode || "") === String(unit.ownerCode || ""))
      .sort((a, b) => Number(carries(b)) - Number(carries(a)))
    : [];
  const deck = String(unit.deck || "");

  return (
    <div
      style={{
        ...panelSurface,
        position: "fixed",
        left,
        top,
        zIndex: 45,
        width: 282,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        fontSize: 12,
      }}
    >
      <input
        ref={nameRef}
        value={unit.name || ""}
        onChange={(e) => onChange({ name: e.target.value })}
        placeholder="Unit name, e.g. 3rd Army"
        style={{ ...inputStyle, padding: "6px 8px", fontSize: 13, fontWeight: 600 }}
      />

      <div style={{ display: "flex", gap: 6 }}>
        <select value={kind} onChange={(e) => pickKind(e.target.value)} style={{ ...inputStyle, padding: "5px 6px", flex: 1, minWidth: 0 }} aria-label="Unit type">
          {UNIT_TYPES.map((type) => (
            <option key={type} value={type}>{TYPE_LABELS[type] || type}</option>
          ))}
        </select>
        <label style={{ display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap", color: "rgba(255,255,255,0.7)" }}>
          <span style={{ fontSize: 10.5, fontWeight: 700 }}>Strength</span>
          <input
            type="number"
            min="1"
            max="100"
            value={strengthDraft ?? unit.strength ?? 100}
            onChange={(e) => {
              const text = e.target.value;
              setTypedStrength({ id: unit.id, text });
              const n = startingUnitStrength(text);
              if(n!==null)tryPatch({strength:n});
            }}
            onBlur={() => setTypedStrength(null)}
            style={{ ...inputStyle, padding: "5px 6px", width: 62 }}
            aria-label="Unit strength percent"
          />
        </label>
      </div>

      {ownTypes.length > 0 && (
        <select
          value={ownType ? ownType.id : ""}
          onChange={(e) => pickOwnType(e.target.value)}
          style={{ ...inputStyle, padding: "5px 6px" }}
          aria-label="Scenario unit type"
          title="One of the scenario's own unit types of this kind"
        >
          <option value="">Ordinary</option>
          {ownTypes.map((type) => (
            <option key={type.id} value={type.id} data-no-translate="">{type.icon ? `${type.icon} ${type.name}` : type.name}</option>
          ))}
        </select>
      )}

      {onDeck && (
        <label style={{ display: "grid", gap: 4, color: "rgba(255,255,255,0.7)" }} title="Put on a ship's deck, it goes aboard its owner's carrier nearest that ship at the start">
          <span style={{ fontSize: 10.5, fontWeight: 700 }}>Based</span>
          <select value={deck} onChange={(e) => tryPatch({ deck: e.target.value })} style={{ ...inputStyle, padding: "5px 6px" }} aria-label="Where the unit is based">
            <option value="">At an airfield</option>
            {(ships.length > 0 || deck) && (
              <optgroup label={uiString(DECK_GROUP_LABEL)}>
                {deck && !ships.some((ship) => ship.id === deck) && <option value={deck}>A ship not on this map</option>}
                {ships.map((ship) => (
                  <option key={ship.id} value={ship.id} data-no-translate="">{ship.name || ship.id}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
      )}

      <label style={{ display: "grid", gap: 4, color: "rgba(255,255,255,0.7)" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700 }}>Owner</span>
        <select value={ownerKnown ? unit.ownerCode : ""} onChange={(e) => tryPatch({ ownerCode: e.target.value, ...(deck ? { deck: "" } : {}) })} style={{ ...inputStyle, padding: "5px 6px" }} aria-label="Unit owner">
          {!ownerKnown && <option value="">{unit.ownerCode ? `${unit.ownerCode} (not on this map)` : "Choose a country…"}</option>}
          {polities.map((p) => (
            <option key={p.key} value={p.key}>{p.name}</option>
          ))}
        </select>
      </label>

      <label style={{ display: "grid", gap: 4, color: "rgba(255,255,255,0.7)" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700 }}>Composition</span>
        <input
          value={unit.composition || ""}
          onChange={(e) => onChange({ composition: e.target.value })}
          placeholder="e.g. 3 tank regiments, 1 mechanised brigade"
          style={{ ...inputStyle, padding: "5px 7px" }}
        />
      </label>

      <label style={{ display: "grid", gap: 4, color: "rgba(255,255,255,0.7)" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700 }}>What it is doing</span>
        <input
          value={unit.note || ""}
          onChange={(e) => onChange({ note: e.target.value })}
          placeholder="One sentence, e.g. Holding the northern border"
          style={{ ...inputStyle, padding: "5px 7px" }}
        />
      </label>

      {editError&&<div role="alert" style={{color:"#f87171",fontSize:11}}>{uiString(editError)}</div>}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <button onClick={onDelete} style={{ ...pillButton(false), color: "#f87171" }}>Delete</button>
        <button onClick={onClose} style={{ ...pillButton(true) }}>Done</button>
      </div>
    </div>
  );
};

export default UnitPopup;
