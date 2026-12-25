/*!
 * Open Historia Map Editor - the War workspace's Forces tab.
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The forces a scenario's author places for its first day (doc.startingForces: runtime/startingForces.js,
// startingForcesDoc.js): formations, fleets and wings placed on the map with the Unit tool, each of the arm picked here,
// and the armies its formations are put in, each under a general. Exactly as placed: a country with any placed unit of
// an arm begins with only what was placed for that arm (the place button's tooltip says it; the opening below shows it).
//
// Shown as the tab, in the War panel's own column (Panel.jsx PanelEmbedded).

import { useMemo, useRef, useState } from "react";
import Panel from "./Panel.jsx";
import { inputStyle, pillButton } from "./editorStyles.js";
import { pageOf, WORKSPACE_PAGE_SIZE } from "./editorWorkspaceFilters.js";
import { WorkspaceActions, WorkspaceEmpty, WorkspaceHeading, WorkspaceMore, WorkspaceSearch, WorkspaceSelect, workspaceCard, workspaceMuted, workspaceRow } from "./EditorWorkspaceControls.jsx";
import StartingForceFields, { DIG_LABELS, KIND_LABELS, MODE_LABELS } from "./StartingForceFields.jsx";
import { STARTING_ARMS, armOfList } from "./startingForcesDoc.js";
import { ownerKey } from "../runtime/startingForces.js";
import { confirmDialog } from "../runtime/uiDialog.js";
import { uiString } from "../runtime/translator.js";

const ARM_TITLES = { formation: "Formations", fleet: "Fleets", wing: "Wings" };
const PLACE_LABELS = { formation: "Place formations on the map", fleet: "Place fleets on the map", wing: "Place wings on the map" };
const PLACING_LABELS = { formation: "Click the map to place a formation; click here to stop", fleet: "Click the water to place a fleet; click here to stop", wing: "Click the map to place a wing; click here to stop" };
const RULE = "Exactly as placed: a country with any placed unit of an arm begins with only what was placed for that arm.";

// One placed row's line under its name: its type, owner, strength and what it is doing.
const rowLine = (arm, row, { polityName, typeName, armyName, fleetName }) => {
  const parts = [typeName(row) || (arm === "formation" ? uiString(KIND_LABELS[row.kind] ?? "Infantry") : arm === "fleet" ? uiString("Fleet") : uiString("Wing")), row.owner ? polityName(row.owner) : uiString("No owner yet"), `${row.strength ?? 100}%`];
  if (arm === "formation") {
    if (row.mode && row.mode !== "ease") parts.push(uiString(MODE_LABELS[row.mode]));
    if (Number(row.works) > 0) parts.push(uiString(DIG_LABELS[Math.round(Number(row.works))] ?? "Field works"));
    if (row.army) parts.push(armyName(row.army));
  }
  if (arm === "fleet") parts.push(uiString(row.at === "port" ? "In port" : row.patrol ? "On patrol" : "At sea"));
  if (arm === "wing") parts.push(row.carrier ? fleetName(row.carrier) : uiString("At the nearest airfield"));
  return parts.join(" · ");
};

const StartingForcesPanel = ({
  forces, polities = [], unitTypes = [], polityName = (key) => key,
  arm = "formation", onArm, placing = false, onPlace,
  movingId = "", moveError = "", onCancelMove,
  onLocate, onPatch, onMove, onRemove, onRemoveAll,
  onNewArmy, onArmyPatch, onArmyRemove,
  initialFocused = "", onClose,
}) => {
  const [query, setQuery] = useState("");
  const [owner, setOwner] = useState("*");
  const [shown, setShown] = useState(WORKSPACE_PAGE_SIZE);
  const [focused, setFocused] = useState(initialFocused);
  const confirming = useRef(false);
  const list = arm === "fleet" ? forces.fleets : arm === "wing" ? forces.wings : forces.formations;
  const all = [...forces.formations, ...forces.fleets, ...forces.wings];
  const owners = useMemo(() => [...new Set([...all, ...forces.armies].map((row) => row.owner || ""))].filter(Boolean).sort((one, other) => polityName(one).localeCompare(polityName(other))), [forces, polityName]); // eslint-disable-line react-hooks/exhaustive-deps
  const typeName = (row) => unitTypes.find((type) => type.id === row.unitType)?.name ?? "";
  const armyName = (id) => forces.armies.find((army) => army.id === id)?.name || uiString("Unnamed army");
  const fleetName = (id) => forces.fleets.find((fleet) => fleet.id === id)?.name || uiString("Unnamed fleet");
  const words = query.trim().toLowerCase();
  const matching = list.filter((row) => (owner === "*" || ownerKey(row.owner) === ownerKey(owner))
    && (!words || [row.name, typeName(row), polityName(row.owner)].some((text) => String(text || "").toLowerCase().includes(words))));
  const visible = pageOf(matching, shown);
  const focusedRow = all.find((row) => row.id === focused) ?? null;
  const focusedArm = focusedRow ? armOfList(forces.formations.includes(focusedRow) ? "formations" : forces.fleets.includes(focusedRow) ? "fleets" : "wings") : arm;
  const armies = forces.armies.filter((army) => owner === "*" || ownerKey(army.owner) === ownerKey(owner));
  const inArmy = (id) => forces.formations.filter((row) => row.army === id).length;
  const remove = async (row) => {
    if (confirming.current || movingId) return;
    confirming.current = true;
    try {
      if (await confirmDialog(uiString("Delete \"{{name}}\" from this scenario's starting forces?", { name: row.name || uiString("Unnamed") }), { danger: true, confirmLabel: "Delete" })) {
        onRemove?.(row.id);
        setFocused("");
      }
    } finally {
      confirming.current = false;
    }
  };

  return (
    <Panel
      title="Starting forces"
      icon="unit"
      width={490}
      onClose={onClose}
      footer={(
        <WorkspaceActions>
          <span style={{ ...workspaceMuted, flex: 1 }}>{uiString("{{formations}} formations · {{fleets}} fleets · {{wings}} wings", { formations: forces.formations.length, fleets: forces.fleets.length, wings: forces.wings.length })}</span>
          {all.length > 0 && <button type="button" style={{ ...pillButton(false), color: "#f87171" }} disabled={Boolean(movingId)} onClick={() => onRemoveAll?.()}>Delete all…</button>}
        </WorkspaceActions>
      )}
    >
      <div role="tablist" aria-label="Arm" style={{ display: "flex", gap: 6 }}>
        {STARTING_ARMS.map((entry) => (
          <button key={entry.id} type="button" role="tab" aria-selected={arm === entry.id} onClick={() => { onArm?.(entry.id); setShown(WORKSPACE_PAGE_SIZE); }} style={{ ...pillButton(arm === entry.id), flex: 1 }}>
            {`${uiString(ARM_TITLES[entry.id])} ${(entry.id === "fleet" ? forces.fleets : entry.id === "wing" ? forces.wings : forces.formations).length}`}
          </button>
        ))}
      </div>
      <button type="button" title={uiString(RULE)} onClick={() => (movingId ? onCancelMove?.() : onPlace?.())} style={{ ...pillButton(placing), padding: 10, textAlign: "left" }}>
        {movingId ? "Cancel moving" : placing ? PLACING_LABELS[arm] : PLACE_LABELS[arm]}
      </button>
      {movingId && (
        <section style={{ ...workspaceCard, display: "grid", gap: 6 }}>
          <span style={workspaceMuted}>Click the map where it is to stand. Undo puts it back.</span>
          {moveError && <span role="alert" style={{ color: "#f87171" }}>{uiString(moveError)}</span>}
        </section>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
        <WorkspaceSelect label="Country" value={owner} onChange={(value) => { setOwner(value); setShown(WORKSPACE_PAGE_SIZE); }}
          options={[{ value: "*", label: uiString("All countries") }, ...owners.map((key) => ({ value: key, label: polityName(key) }))]} />
      </div>
      {arm === "formation" && (
        <section aria-label="Armies" style={{ display: "grid", gap: 5 }}>
          <WorkspaceHeading title="Armies">
            <button type="button" disabled={owner === "*"} title={owner === "*" ? uiString("Pick a country first") : undefined} onClick={() => onNewArmy?.(owner)} style={{ ...pillButton(false), padding: "4px 9px", fontSize: 11 }}>New army</button>
          </WorkspaceHeading>
          {armies.map((army) => (
            <div key={army.id} style={{ ...workspaceRow(false), display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) auto auto", gap: 6, alignItems: "center" }}>
              <input aria-label="Army name" value={army.name} placeholder={uiString("Army name")} onChange={(event) => onArmyPatch?.(army.id, { name: event.target.value })} style={{ ...inputStyle, padding: "5px 7px", minWidth: 0 }} />
              <input aria-label="General" value={army.general} placeholder={uiString("General")} onChange={(event) => onArmyPatch?.(army.id, { general: event.target.value })} style={{ ...inputStyle, padding: "5px 7px", minWidth: 0 }} />
              <span style={workspaceMuted} title={polityName(army.owner)}>{`${inArmy(army.id)}`}</span>
              <button type="button" aria-label="Delete army" onClick={() => onArmyRemove?.(army.id)} style={{ ...pillButton(false), padding: "3px 7px", color: "#f87171" }}>×</button>
            </div>
          ))}
        </section>
      )}
      {list.length === 0 ? (
        <WorkspaceEmpty title={arm === "fleet" ? "No fleets placed" : arm === "wing" ? "No wings placed" : "No formations placed"} description={uiString("Every country raises its own when the game begins.")} />
      ) : (
        <>
          <WorkspaceSearch value={query} onChange={(value) => { setQuery(value); setShown(WORKSPACE_PAGE_SIZE); }} placeholder={uiString("Find by name, country or type…")} />
          <div role="list" aria-label={uiString(ARM_TITLES[arm])} style={{ display: "grid", gap: 5 }}>
            {visible.map((row) => (
              <div role="listitem" key={row.id}>
                <button type="button" disabled={Boolean(movingId)} onClick={() => { setFocused(row.id); onLocate?.(row); }}
                  style={{ ...workspaceRow(focused === row.id), width: "100%", cursor: "pointer", color: "var(--oh-ui-text, white)", textAlign: "left", display: "grid", gap: 3 }}>
                  <strong data-no-translate style={{ fontSize: 12.5 }}>{row.name || uiString("Unnamed")}</strong>
                  <span data-no-translate style={workspaceMuted}>{rowLine(arm, row, { polityName, typeName, armyName, fleetName })}</span>
                </button>
              </div>
            ))}
            {matching.length === 0 && <div style={workspaceMuted}>Nothing matches.</div>}
          </div>
          <WorkspaceMore shown={visible.length} total={matching.length} onMore={() => setShown((count) => count + WORKSPACE_PAGE_SIZE)} />
        </>
      )}
      {focusedRow && (
        <section aria-label="Placed" style={{ ...workspaceCard, display: "grid", gap: 8 }}>
          <StartingForceFields arm={focusedArm} row={focusedRow} forces={forces} polities={polities} unitTypes={unitTypes} onPatch={(patch) => onPatch?.(focusedRow.id, patch)} onNewArmy={(row) => onNewArmy?.(row.owner, row.id)} />
          <WorkspaceActions>
            <button type="button" style={pillButton(false)} disabled={Boolean(movingId)} onClick={() => onLocate?.(focusedRow)}>Locate</button>
            <button type="button" style={pillButton(false)} disabled={Boolean(movingId)} onClick={() => onMove?.(focusedRow.id)}>Move on the map</button>
            <button type="button" style={{ ...pillButton(false), color: "#f87171", marginLeft: "auto" }} onClick={() => remove(focusedRow)}>Delete</button>
          </WorkspaceActions>
        </section>
      )}
    </Panel>
  );
};

export default StartingForcesPanel;
