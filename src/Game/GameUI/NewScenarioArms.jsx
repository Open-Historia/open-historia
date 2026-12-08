/*! Open Historia — a new scenario's ships and aircraft, chosen as it is made © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "dont do the 'eras' thing ... that stuff should be left to the scenario designer" (the owner, 2026-12-07). A new
// scenario has no navy and no air force until its designer says what it has: as it is made, the designer picks a set
// to start from (runtime/unitTypeSets.js), or none, and edits it afterwards as any unit types (ScenarioUnitTypes.jsx).

import React from "react";
import { UNIT_TYPE_SETS } from "../../runtime/unitTypeSets.js";

const cardStyle = {
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.03))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.24))",
  borderRadius: "12px",
  color: "inherit",
  cursor: "pointer",
  display: "flex",
  flexDirection: "column",
  fontFamily: "inherit",
  gap: "0.2rem",
  padding: "0.7rem 0.8rem",
  textAlign: "left",
};

//   onPick(id)   a set's id, or "none"; onCancel()
const NewScenarioArms = ({ busy = false, onPick, onCancel }) => (
  <div role="dialog" aria-modal="true" aria-label="Ships and aircraft" data-oh-new-scenario-arms="" style={{ alignItems: "center", background: "rgba(0,0,0,0.6)", display: "flex", inset: 0, justifyContent: "center", padding: "1rem", position: "fixed", zIndex: 1200 }}>
    <div style={{ background: "var(--oh-ui-surface, #18181b)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.2))", borderRadius: "16px", boxSizing: "border-box", color: "#f4f4f5", display: "flex", flexDirection: "column", gap: "0.7rem", maxHeight: "calc(100vh - 2rem)", maxWidth: "34rem", overflowY: "auto", padding: "1.1rem", width: "100%" }}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <div style={{ flex: 1, fontSize: "1.05rem", fontWeight: 800 }}>Ships and aircraft</div>
        <button type="button" onClick={onCancel} style={{ background: "none", border: "none", color: "#2bc1f3", cursor: "pointer", fontFamily: "inherit", fontWeight: 700 }}>Cancel</button>
      </div>
      <div style={{ display: "grid", gap: "0.45rem", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 14rem), 1fr))" }}>
        {UNIT_TYPE_SETS.map((set) => (
          <button key={set.id} type="button" disabled={busy} data-oh-new-scenario-set={set.id} onClick={() => onPick(set.id)} title={set.note} style={cardStyle}>
            <span style={{ fontSize: "0.9rem", fontWeight: 750 }}>{set.name}</span>
            <span style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.74rem", lineHeight: 1.35 }}>{set.note}</span>
          </button>
        ))}
        <button type="button" disabled={busy} data-oh-new-scenario-set="none" onClick={() => onPick("none")} title="Its wars are fought by armies alone, until you add ships or aircraft" style={cardStyle}>
          <span style={{ fontSize: "0.9rem", fontWeight: 750 }}>No navy or air force</span>
        </button>
      </div>
    </div>
  </div>
);

export default NewScenarioArms;
