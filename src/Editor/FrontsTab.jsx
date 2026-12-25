/*!
 * Open Historia Map Editor - the War workspace's Fronts tab.
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The fronts a scenario begins with (doc.scenarioFronts: frontsDoc.js), edited where they stand:
//
//   each side's members   picked by clicking a country (or a group's area) on the map, or from a list; each with the
//                         stretch of border the engine finds it (the preview's reading: warPreview.js frontsOverlayOf)
//                         and how many formations it stands there, its own count or a share of its side's
//   each side's orders    its count of formations, its stance, and its armies: each a general, and the army's name
//   what the engine finds a member that shares no border with the other side (it stands nobody there), and who may
//                         cross whose land by the world's agreements
//
// Edits change the document as they are made, like the Groups panel's.

import { useState } from "react";
import { inputStyle, pillButton } from "./editorStyles.js";
import { WorkspaceEmpty, WorkspaceHeading, workspaceCard, workspaceMuted, workspaceRow } from "./EditorWorkspaceControls.jsx";
import {
  commandsOf, frontDraftOf, memberCountOf, memberRefusal, readingIndexes, withCommands, withFront, withMember, withMemberCount,
  withNewFront, withWar, withoutFront, withoutMember,
} from "./frontsDoc.js";
import { MAX_SCENARIO_FRONTS } from "../runtime/fronts/scenarioFronts.js";
import { MAX_COMMANDS, MAX_TROOPS_PER_SIDE } from "../runtime/fronts/constants.js";
import { namesOf } from "./WarPreviewPanels.jsx";
import { uiString } from "../runtime/translator.js";

const warn = { fontSize: 11.5, lineHeight: 1.45, color: "#fbbf24" };
const SIDE_TITLES = ["First side", "Second side"];
const STANCES = [["hold", "Hold"], ["dig in", "Dig in"], ["advance", "Advance"]];
const small = { ...inputStyle, padding: "4px 6px", minWidth: 0 };
// Why a member could not be put on a side (frontsDoc.js memberRefusal), in words.
const refusalText = (code) => (code === "taken" ? uiString("Already on this front.")
  : code === "full" ? uiString("This side is full.")
    : code === "border" ? uiString("A fortified border has one country a side.")
      : code ? uiString("Pick a country or a group.") : "");

const Swatch = ({ color }) => <span aria-hidden="true" style={{ width: 10, height: 10, flexShrink: 0, borderRadius: "50%", background: color, boxShadow: "0 0 0 1px rgba(0,0,0,0.5)" }} />;

// A whole number typed into a box, taken once it is one (0 or empty: none).
const CountBox = ({ value, onChange, label, placeholder }) => {
  const [typed, setTyped] = useState(null);
  return (
    <input type="number" min="0" max={MAX_TROOPS_PER_SIDE} aria-label={label} placeholder={placeholder} value={typed ?? (value > 0 ? String(value) : "")} style={{ ...small, width: 74 }}
      onChange={(event) => {
        const text = event.target.value;
        setTyped(text);
        const n = Number(text);
        if (text.trim() === "") onChange(0);
        else if (Number.isInteger(n) && n >= 0 && n <= MAX_TROOPS_PER_SIDE) onChange(n);
      }}
      onBlur={() => setTyped(null)} />
  );
};

const Side = ({ front, side, reading, picking, onPicking, onEdit, choices, polityName, colorOf }) => {
  const members = front.sides[side];
  const [refusal, setRefusal] = useState("");
  const add = (name) => {
    const why = memberRefusal(front, side, name);
    setRefusal(why);
    if (!why) onEdit((draft) => withMember(draft, side, name));
  };
  const read = (member) => reading?.sides?.[side]?.find((entry) => entry.owner.toLowerCase() === member.toLowerCase()) ?? null;
  const commands = commandsOf(front, side);
  const setCommands = (rows) => onEdit((draft) => withCommands(draft, side, rows));
  const free = choices.filter((choice) => !front.sides.flat().some((member) => member.toLowerCase() === choice.key.toLowerCase()));
  return (
    <section aria-label={uiString(SIDE_TITLES[side])} style={{ ...workspaceCard, display: "grid", gap: 7 }}>
      <WorkspaceHeading title={SIDE_TITLES[side]}>
        <button type="button" aria-pressed={picking} title={uiString("Click a country on the map to put it on this side")} onClick={() => onPicking(picking ? null : side)} style={{ ...pillButton(picking), padding: "4px 9px", fontSize: 11 }}>
          {picking ? "Picking on the map" : "Pick on the map"}
        </button>
      </WorkspaceHeading>
      {members.map((member) => {
        const entry = read(member);
        return (
          <div key={member} style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto auto", gap: 7, alignItems: "center", fontSize: 12 }}>
            <Swatch color={colorOf(member)} />
            <span style={{ display: "grid", minWidth: 0 }}>
              <span data-no-translate style={{ overflowWrap: "anywhere" }}>{polityName(member)}</span>
              {entry && <span style={workspaceMuted}>{entry.border ? uiString("{{km}} km of border · {{count}} formations", { km: entry.km, count: entry.count }) : uiString("No border")}</span>}
            </span>
            <CountBox label={uiString("Formations of {{name}}", { name: polityName(member) })} placeholder={uiString("Shared")} value={memberCountOf(front, side, member)} onChange={(n) => onEdit((draft) => withMemberCount(draft, side, member, n))} />
            <button type="button" aria-label={uiString("Take {{name}} off this side", { name: polityName(member) })} onClick={() => onEdit((draft) => withoutMember(draft, side, member))} style={{ ...pillButton(false), padding: "2px 7px", color: "#f87171" }}>×</button>
          </div>
        );
      })}
      {free.length > 0 && (
        <select value="" aria-label="Add a country or a group" onChange={(event) => event.target.value && add(event.target.value)} style={small}>
          <option value="">{members.length ? "Add an ally…" : "Add a country or a group…"}</option>
          {free.map((choice) => <option key={choice.key} value={choice.key} data-no-translate="">{choice.name}</option>)}
        </select>
      )}
      {refusal && <div role="alert" style={warn}>{refusalText(refusal)}</div>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontSize: 12 }}>
        <span>Formations</span>
        <CountBox label={uiString("{{side}} formations", { side: uiString(SIDE_TITLES[side]) })} placeholder={uiString("Automatic")} value={front.troops[side]} onChange={(n) => onEdit((draft) => ({ ...draft, troops: draft.troops.map((count, at) => (at === side ? n : count)) }))} />
      </div>
      <div role="group" aria-label="Stance" style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {STANCES.filter(([word]) => front.war || word !== "advance").map(([word, label]) => (
          <button key={word} type="button" aria-pressed={front.stance[side] === word} onClick={() => onEdit((draft) => ({ ...draft, stance: draft.stance.map((other, at) => (at === side ? word : other)) }))} style={{ ...pillButton(front.stance[side] === word), padding: "4px 8px", fontSize: 11 }}>{label}</button>
        ))}
      </div>
      <div style={{ display: "grid", gap: 5 }}>
        <WorkspaceHeading title="Armies" />
        {commands.map((command, at) => (
          <div key={at} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) auto auto auto", gap: 4, alignItems: "center" }}>
            <input aria-label={uiString("General {{number}}", { number: at + 1 })} value={command.general} placeholder={uiString("General")} onChange={(event) => setCommands(commands.map((row, other) => (other === at ? { ...row, general: event.target.value } : row)))} style={small} />
            <input aria-label={uiString("Army {{number}}", { number: at + 1 })} value={command.army} placeholder={front.name || uiString("Army name")} onChange={(event) => setCommands(commands.map((row, other) => (other === at ? { ...row, army: event.target.value } : row)))} style={small} />
            <button type="button" aria-label="Move up" disabled={at === 0} onClick={() => { const next = commands.slice(); [next[at - 1], next[at]] = [next[at], next[at - 1]]; setCommands(next); }} style={{ ...pillButton(false), padding: "2px 6px" }}>↑</button>
            <button type="button" aria-label="Move down" disabled={at === commands.length - 1} onClick={() => { const next = commands.slice(); [next[at + 1], next[at]] = [next[at], next[at + 1]]; setCommands(next); }} style={{ ...pillButton(false), padding: "2px 6px" }}>↓</button>
            <button type="button" aria-label="Delete army" onClick={() => setCommands(commands.filter((_, other) => other !== at))} style={{ ...pillButton(false), padding: "2px 6px", color: "#f87171" }}>×</button>
          </div>
        ))}
        {commands.length < MAX_COMMANDS && (
          <button type="button" title={uiString("The side's formations on the front, taken from its northern or western end, are shared out among its armies in this order")} onClick={() => setCommands([...commands, { general: "", army: "" }])} style={{ ...pillButton(false), padding: "4px 9px", fontSize: 11, justifySelf: "start" }}>Add an army</button>
        )}
      </div>
    </section>
  );
};

const FrontsTab = ({ fronts = [], setFronts, reading = null, picking = null, onPicking, choices = [], polityName = (key) => key, colorOf = () => "#777", onLocate }) => {
  const [picked, setPicked] = useState(0);
  const [refusal, setRefusal] = useState("");
  const index = Math.max(0, Math.min(picked, fronts.length - 1));
  const front = fronts[index] ? frontDraftOf(fronts[index]) : null;
  const readingAt = readingIndexes(fronts)[index] ?? -1;
  const read = readingAt >= 0 ? reading?.fronts?.[readingAt] ?? null : null;
  const edit = (change) => setFronts((rows) => withFront(rows, index, change));
  const pick = (at) => {
    setPicked(at);
    setRefusal("");
    onPicking?.(null);
  };
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {fronts.map((row, at) => (
          <button key={at} type="button" aria-pressed={at === index} onClick={() => pick(at)} style={{ ...workspaceRow(at === index), cursor: "pointer", color: "var(--oh-ui-text, white)", padding: "5px 9px", fontSize: 12 }}>
            <span data-no-translate>{frontDraftOf(row).name || uiString("Unnamed front")}</span>
          </button>
        ))}
        <button type="button" disabled={fronts.length >= MAX_SCENARIO_FRONTS} onClick={() => { setFronts((rows) => withNewFront(rows)); pick(fronts.length); }} style={{ ...pillButton(false), padding: "5px 9px", fontSize: 12 }}>New front</button>
      </div>
      {!front ? (
        <WorkspaceEmpty title="This scenario begins with no fronts." />
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", gap: 6, alignItems: "center" }}>
            <input aria-label="Front name" value={front.name} placeholder={uiString("Front name, e.g. The Western Front")} onChange={(event) => edit((draft) => ({ ...draft, name: event.target.value }))} style={{ ...inputStyle, padding: "6px 8px", fontWeight: 600, minWidth: 0 }} />
            {onLocate && <button type="button" disabled={readingAt < 0} onClick={() => onLocate(readingAt)} style={{ ...pillButton(false), padding: "5px 9px", fontSize: 11 }}>Locate</button>}
            <button type="button" onClick={() => { setFronts((rows) => withoutFront(rows, index)); pick(Math.max(0, index - 1)); }} style={{ ...pillButton(false), padding: "5px 9px", fontSize: 11, color: "#f87171" }}>Delete</button>
          </div>
          <div role="group" aria-label="Status" style={{ display: "flex", gap: 4 }}>
            {[[true, "At war"], [false, "Fortified border"]].map(([war, label]) => (
              <button key={label} type="button" aria-pressed={front.war === war} onClick={() => {
                const next = withWar(front, war);
                if (!next) {
                  setRefusal("Take the allies off first: a fortified border has one country a side.");
                  return;
                }
                setRefusal("");
                edit(() => next);
              }} style={{ ...pillButton(front.war === war), padding: "5px 10px", fontSize: 12 }}>{label}</button>
            ))}
          </div>
          {refusal && <div role="alert" style={warn}>{uiString(refusal)}</div>}
          {[0, 1].map((side) => (
            <Side key={`${index}:${side}`} front={front} side={side} reading={read} picking={picking?.front === index && picking?.side === side}
              onPicking={(next) => onPicking?.(next === null ? null : { front: index, side: next })} onEdit={edit} choices={choices} polityName={polityName} colorOf={colorOf} />
          ))}
          {(read?.alone ?? []).map((entry) => (
            <div key={entry.owner} role="alert" style={warn}>
              {entry.land
                ? uiString("{{polityName}} shares no border with {{namesOf}}: it stands nobody on this front.", { polityName: polityName(entry.owner), namesOf: namesOf(entry.others, polityName) })
                : uiString("{{polityName}} holds no land on the map: it stands nobody on this front.", { polityName: polityName(entry.owner) })}
            </div>
          ))}
          {(read?.passage ?? []).length > 0 && (
            <section aria-label="Allied passage" style={{ ...workspaceCard, display: "grid", gap: 4 }}>
              <WorkspaceHeading title="Allied passage" />
              {read.passage.map((entry) => (
                <div key={entry.owner} style={workspaceMuted}>{uiString("{{name}} may cross the land of {{hosts}}", { name: polityName(entry.owner), hosts: namesOf(entry.hosts, polityName, "conjunction") })}</div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default FrontsTab;
