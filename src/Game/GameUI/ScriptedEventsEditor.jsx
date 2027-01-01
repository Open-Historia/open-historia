/*! Open Historia — structured scenario scripted-event authoring © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { compileImpactRows } from "../../../server/scriptedImpacts.js";
import ScriptedImpactsEditor from "./ScriptedImpactsEditor.jsx";
import { eventToProgram, programTriggerOf, simpleTriggerOf } from "../../runtime/language/eventPrograms.js";
import { loadScenarioRegionNames } from "./scenarioNames.js";
import { INSTITUTION_MEMBER_STATUSES } from "../../runtime/institutions.js";
import { PUPPET_KINDS, puppetKindLabel } from "../../runtime/puppets.js";
import { troopTypesOf } from "../../runtime/forces/troopTypes.js";
import {
  insertAtCursor,
  regionNameList,
  scriptedEventInstitutionOptions,
  scriptedEventPickerLabel,
  scriptedEventPickerValue,
  scriptedEventPolityOptions,
} from "./scriptedEventAuthoring.js";

import {groupTimelineRows,sortTimelineRows,timelineDateRange} from "./worldTimeline.js";

const EventSection=({inline,title,count,children})=>inline?<details className="oh-world-fold"><summary>{title} <small>{count}</small></summary>{children}</details>:children;
const ScriptedRegionPicker = lazy(() => import("./ScriptedRegionPicker.jsx"));
// An event decided by its program: blocks or text, with Describe it (Editor/language/ProgramEditor.jsx).
const ProgramEditor = lazy(() => import("../../Editor/language/ProgramEditor.jsx"));

const clean = (value) => String(value ?? "").trim();
const array = (value) => Array.isArray(value) ? value : [];

const CONDITION_DEFINITIONS = [
  { type: "polity_exists", label: "Polity exists", fields: ["polityId"] },
  { type: "polity_not_exists", label: "Polity does not exist", fields: ["polityId"] },
  { type: "polity_player_controlled", label: "Polity is player-controlled", fields: ["polityId"] },
  { type: "polity_not_player_controlled", label: "Polity is not player-controlled", fields: ["polityId"] },
  { type: "political_actor_exists", label: "Polity has Political World data", fields: ["polityId"] },
  { type: "political_actor_not_exists", label: "Polity has no Political World data", fields: ["polityId"] },
  { type: "institution_exists", label: "Institution exists", fields: ["institutionId"] },
  { type: "institution_not_exists", label: "Institution does not exist", fields: ["institutionId"] },
  { type: "institution_has_polity", label: "Polity is in institution", fields: ["institutionId", "polityId"] },
  { type: "institution_lacks_polity", label: "Polity is not in institution", fields: ["institutionId", "polityId"] },
  { type: "institution_member_status", label: "Polity has institution status", fields: ["institutionId", "polityId", "status"] },
  { type: "polity_subordinate_to", label: "Polity is subordinate to polity", fields: ["polityId", "overlordId", "kind"] },
  { type: "polity_not_subordinate_to", label: "Polity is not subordinate to polity", fields: ["polityId", "overlordId", "kind"] },
  { type: "polity_controls_region", label: "Polity controls region", fields: ["polityId", "regionId", "baseOwner"] },
  { type: "polity_not_controls_region", label: "Polity does not control region", fields: ["polityId", "regionId", "baseOwner"] },
  { type: "scripted_event_fired", label: "Earlier scripted event happened", fields: ["eventId"] },
  { type: "scripted_event_skipped", label: "Earlier scripted event was skipped", fields: ["eventId"] },
  { type: "scripted_outcome_selected", label: "Earlier event selected an outcome", fields: ["eventId", "outcomeId"] },
  { type: "scripted_outcome_not_selected", label: "Earlier event did not select an outcome", fields: ["eventId", "outcomeId"] },
];

const CONDITION_BY_TYPE = Object.fromEntries(CONDITION_DEFINITIONS.map((entry) => [entry.type, entry]));

const makeId = () => `scripted-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const makeEvent = () => ({
  id: makeId(),
  date: "",
  text: "",
  textMode: "generated",
  trigger: { mode: "rules", operator: "all", conditions: [], percent: 100 },
});
const makeCondition = () => ({ type: "polity_exists", polityId: "" });
const makeOutcome = () => ({ id: `outcome-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, text: "", weight: 1 });

const buttonStyle = (styles, extra = {}) => ({
  ...styles.actionButtonStyle,
  minHeight: "2rem",
  padding: "0 0.65rem",
  ...extra,
});

const selectStyle = (styles, extra = {}) => ({
  ...styles.inputStyle,
  boxSizing: "border-box",
  colorScheme: "dark",
  cursor: "pointer",
  minWidth: 0,
  ...extra,
});

const optionStyle = {
  backgroundColor: "#1a1b1f",
  color: "#f8fafc",
};

const flexibleInputStyle = (styles, extra = {}) => ({
  ...styles.inputStyle,
  boxSizing: "border-box",
  flex: "1 1 11rem",
  minWidth: 0,
  ...extra,
});

const titleCase = (value) => clean(value).replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());

const rulesFromTrigger = (triggerInput) => {
  const trigger = triggerInput && typeof triggerInput === "object" && !Array.isArray(triggerInput) ? triggerInput : {};
  const mode = clean(trigger.mode).toLowerCase() || "always";
  // An event decided by its program keeps its conditions for the program to read (rulesHold()).
  if (mode === "program") {
    return {
      mode: "program",
      operator: ["all", "any", "at_least"].includes(trigger.operator) ? trigger.operator : "all",
      requiredCount: Number.isFinite(Number(trigger.requiredCount)) ? Math.trunc(Number(trigger.requiredCount)) : 1,
      conditions: array(trigger.conditions),
      percent: 100,
    };
  }
  if (mode === "rules") {
    return {
      mode: "rules",
      operator: ["all", "any", "at_least"].includes(trigger.operator) ? trigger.operator : "all",
      requiredCount: Number.isFinite(Number(trigger.requiredCount)) ? Math.trunc(Number(trigger.requiredCount)) : 1,
      conditions: array(trigger.conditions),
      percent: Number.isFinite(Number(trigger.percent)) ? Math.max(0, Math.min(100, Number(trigger.percent))) : 100,
    };
  }
  if (mode === "chance") return { mode: "rules", operator: "all", requiredCount: 0, conditions: [], percent: Number.isFinite(Number(trigger.percent)) ? Math.max(0, Math.min(100, Number(trigger.percent))) : 50 };
  if (mode === "conditional") return { mode: "rules", operator: trigger.operator === "any" ? "any" : "all", requiredCount: 1, conditions: array(trigger.conditions), percent: 100 };
  return { mode: "rules", operator: "all", requiredCount: 0, conditions: [], percent: 100 };
};

const EntityField = ({ ariaLabel, id, options, placeholder, styles, value, onChange }) => {
  const shown = scriptedEventPickerLabel(value, options);
  const unresolved = Boolean(clean(value)) && !options.some((option) => option.id === value);
  return (
    <div style={{ flex: "1 1 10rem", minWidth: 0 }}>
      <input
        aria-label={ariaLabel}
        list={id}
        placeholder={placeholder}
        style={{ ...flexibleInputStyle(styles), width: "100%" }}
        title="Type to search by name. An exact canonical ID may also be entered for an advanced/future reference."
        value={shown}
        onChange={(event) => onChange(scriptedEventPickerValue(event.target.value, options))}
      />
      <datalist id={id}>
        {options.map((option) => <option key={option.id} label={option.id} value={option.label} />)}
      </datalist>
      {unresolved && (
        <div style={{ color: "rgba(251,191,36,0.78)", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.18rem" }}>
          Custom/unresolved canonical ID: {value}
        </div>
      )}
    </div>
  );
};

const eventKey = (event, index) => clean(event?.id) || `scripted-row-${index}`;
const textModeOf = (event) => clean(event?.textMode).toLowerCase() === "exact" ? "exact" : "generated";

const eventTitle = (event) => {
  const text = clean(event?.text);
  if (!text) return "Untitled scripted event";
  const firstLine = text.split(/\r?\n/)[0].trim();
  return firstLine.length > 92 ? `${firstLine.slice(0, 89)}...` : firstLine;
};

const eventRuleSummary = (event) => {
  const rules = rulesFromTrigger(event?.trigger);
  const conditions = array(rules.conditions);
  const percent = Math.max(0, Math.min(100, Number(rules.percent) || 0));
  const wording = textModeOf(event) === "exact" ? " · EXACT WORDING" : "";
  if (rules.mode === "program") return conditions.length ? `PROGRAM · ${conditions.length} CONDITION${conditions.length === 1 ? "" : "S"}${wording}` : `PROGRAM${wording}`;
  if (!conditions.length) return `NO CONDITIONS · ${percent}%${wording}`;
  if (rules.operator === "any") return `ANY · ${conditions.length} CONDITION${conditions.length === 1 ? "" : "S"} · ${percent}%${wording}`;
  if (rules.operator === "at_least") {
    const required = Math.max(1, Math.min(conditions.length, Number(rules.requiredCount) || 1));
    return `AT LEAST ${required}/${conditions.length} · ${percent}%${wording}`;
  }
  return `ALL · ${conditions.length} CONDITION${conditions.length === 1 ? "" : "S"} · ${percent}%${wording}`;
};

const outcomeWeight = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
};

const outcomeChanceText = (outcomesInput, index) => {
  const outcomes = array(outcomesInput);
  const total = outcomes.reduce((sum, outcome) => sum + outcomeWeight(outcome?.weight), 0);
  const weight = outcomeWeight(outcomes[index]?.weight);
  if (!(total > 0) || !(weight > 0)) return "0%";
  const percent = (weight / total) * 100;
  const rounded = percent >= 10 ? percent.toFixed(0) : percent.toFixed(1);
  return `${rounded}%`;
};

const priorScriptedEvents = (eventsInput, currentIndex) => {
  const events = array(eventsInput);
  const current = events[currentIndex];
  const currentDate = clean(current?.date);
  return events
    .map((event, index) => ({ event, index }))
    .filter(({ event, index }) => {
      if (index === currentIndex) return false;
      const date = clean(event?.date);
      if (!currentDate || !date) return index < currentIndex;
      if (date < currentDate) return true;
      return date === currentDate && index < currentIndex;
    });
};

const cloneScriptedEvent = (event) => ({
  ...event,
  id: makeId(),
  trigger: {
    ...rulesFromTrigger(event?.trigger),
    conditions: array(rulesFromTrigger(event?.trigger).conditions).map((condition) => ({ ...condition })),
  },
  outcomes: array(event?.outcomes).map((outcome) => ({ ...outcome, id: `${clean(outcome?.id) || "outcome"}-${Math.random().toString(36).slice(2, 6)}` })),
});

const ScriptedEventsEditor = ({
  value,
  scenarioValue = [],
  isGame = false,
  overridden = true,
  world = {},
  scenarioId = "",
  onChange,
  onUseScenarioDefault,
  onStartOverride,
  styles,
  onManagerOpenChange,
  inline = false,
  worldDirectionEnabled = true,
  onWorldDirectionChange,
}) => {
  const events = array(value);
  const polityOptions = useMemo(() => scriptedEventPolityOptions(world), [world]);
  // The scenario's own troop types, by name: what a raise may be of (runtime/forces/troopTypes.js).
  const unitTypeOptions = useMemo(() => troopTypesOf(world?.unitTypes).map((type) => type.name), [world]);
  const institutionOptions = useMemo(() => scriptedEventInstitutionOptions(world), [world]);
  const [managerOpen, setManagerOpen] = useState(false);
  useEffect(()=>()=>onManagerOpenChange?.(false),[onManagerOpenChange]);
  const [expandedKey, setExpandedKey] = useState("");
  const [query, setQuery] = useState("");
  const [sortDirection, setSortDirection] = useState("asc");
  const [filterMode, setFilterMode] = useState("all");
  const [regionPicker, setRegionPicker] = useState(null);
  const [regionNames, setRegionNames] = useState([]);
  useEffect(() => {
    let live = true;
    // Open as a window, or laid into the designer (inline), where it is always shown.
    if (!managerOpen && !inline) return undefined;
    loadScenarioRegionNames(scenarioId, world).then((names) => { if (live) setRegionNames(names); }).catch(() => {});
    return () => { live = false; };
  }, [managerOpen, inline, scenarioId, world]);
  // The names a program offers (never ids): the scenario's countries, regions and events.
  const programNames = useMemo(() => ({
    countries: polityOptions.map((option) => option.label || option.id).filter(Boolean),
    regions: regionNames,
    groups: Object.keys(world?.groups && typeof world.groups === "object" ? world.groups : {}),
    scriptedEvents: events.map((event) => clean(event?.title)).filter(Boolean),
  }), [polityOptions, regionNames, world, events]);
  useEffect(()=>{onManagerOpenChange?.(inline?Boolean(regionPicker):managerOpen);},[inline,regionPicker,managerOpen,onManagerOpenChange]);
  const [textAreas] = useState(() => new Map());
  const rememberArea = (key) => (node) => {
    if (node) textAreas.set(key, node);
    else textAreas.delete(key);
  };
  const authoringPane = useRef(null);
  const timelineList = useRef(null);
  useEffect(()=>{
    if(!inline)return;
    const list=timelineList.current;
    const item=list?.querySelector('button[aria-pressed="true"]');
    if(!item)return;
    const view=list.getBoundingClientRect(),row=item.getBoundingClientRect();
    if(row.top<view.top||row.bottom>view.bottom)list.scrollTop+=row.top-view.top-(view.height-row.height)/2;
  },[inline,expandedKey,value,query,sortDirection,filterMode]);
  const pickerSource = useMemo(() => ({
    scenarioId: clean(scenarioId),
    customRegions: Boolean(world?.customRegions),
    ownerOverrides: world?.regionOwnershipOverrides && typeof world.regionOwnershipOverrides === "object" ? world.regionOwnershipOverrides : null,
  }), [scenarioId, world]);

  useEffect(() => {
    if (!managerOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setManagerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [managerOpen]);

  if (isGame && !overridden) {
    return (
      <div data-no-translate style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "10px", padding: "0.65rem" }}>
        <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.76rem" }}>
          Following the scenario ({array(scenarioValue).length} scripted event{array(scenarioValue).length === 1 ? "" : "s"}).
        </div>
        <button type="button" className="oh-tap-row" style={{ ...buttonStyle(styles), marginTop: "0.45rem" }} onClick={onStartOverride}>
          Override for this game
        </button>
      </div>
    );
  }

  const replaceAt = (index, next) => {
    const copy = [...events];
    copy[index] = next;
    onChange(copy);
  };
  const patchEvent = (index, patch) => replaceAt(index, { ...events[index], ...patch });
  const patchRules = (index, patch) => {
    const rules = rulesFromTrigger(events[index]?.trigger);
    // An event decided by its program stays one: its conditions are edited here, its chance is its program's.
    if (rules.mode === "program") {
      const { percent: _percent, ...kept } = { ...rules, ...patch };
      patchEvent(index, { trigger: { ...kept, mode: "program" } });
      return;
    }
    patchEvent(index, { trigger: { ...rules, ...patch, mode: "rules" } });
  };
  // Opened as blocks: the program its simple form is (runtime/language/eventPrograms.js).
  const openAsProgram = (index) => {
    const event = events[index];
    const program = eventToProgram(event);
    if (!program) return;
    patchEvent(index, { trigger: programTriggerOf(rulesFromTrigger(event?.trigger)), program });
  };
  // Back to the simple form: the program is dropped, the conditions kept.
  const backToSimple = (index) => {
    if (!window.confirm("Go back to the simple form? This event's program is removed; its date, conditions, chance and outcomes decide it again.")) return;
    const { program: _program, ...event } = events[index] ?? {};
    replaceAt(index, { ...event, trigger: simpleTriggerOf(event.trigger) });
  };
  const patchCondition = (eventIndex, conditionIndex, patch) => {
    const rules = rulesFromTrigger(events[eventIndex]?.trigger);
    const conditions = [...array(rules.conditions)];
    conditions[conditionIndex] = { ...(conditions[conditionIndex] || {}), ...patch };
    patchRules(eventIndex, { conditions });
  };
  const setConditionType = (eventIndex, conditionIndex, type) => {
    const rules = rulesFromTrigger(events[eventIndex]?.trigger);
    const current = array(rules.conditions)[conditionIndex] || {};
    const definition = CONDITION_BY_TYPE[type] || CONDITION_BY_TYPE.polity_exists;
    const next = { type };
    for (const field of definition.fields) {
      if (field === "regionId" && clean(current.regionName)) next.regionName = clean(current.regionName);
      if (field === "status") next.status = clean(current.status) || "member";
      else if (field === "kind") next.kind = clean(current.kind);
      else next[field] = clean(current[field]);
    }
    const conditions = [...array(rules.conditions)];
    conditions[conditionIndex] = next;
    patchRules(eventIndex, { conditions });
  };
  const addEvent = () => {
    const next = makeEvent();
    setQuery("");
    setFilterMode("all");
    setSortDirection("asc");
    onChange([...events, next]);
    setExpandedKey(next.id);
  };
  const duplicateEvent = (index) => {
    const next = cloneScriptedEvent(events[index]);
    const copy = [...events];
    copy.splice(index + 1, 0, next);
    onChange(copy);
    setExpandedKey(next.id);
  };
  const removeEvent = (index) => {
    const key = eventKey(events[index], index);
    onChange(events.filter((_, row) => row !== index));
    if (expandedKey === key) setExpandedKey("");
  };
  const patchOutcome = (eventIndex, outcomeIndex, patch) => {
    const rows = [...array(events[eventIndex]?.outcomes)];
    rows[outcomeIndex] = { ...rows[outcomeIndex], ...patch };
    patchEvent(eventIndex, { outcomes: rows });
  };
  const impactPatch = (rows) => ({ impactRows: rows, impacts: compileImpactRows(rows) });
  const impactHolder = (eventIndex, outcomeIndex) => (outcomeIndex === null ? events[eventIndex] : array(events[eventIndex]?.outcomes)[outcomeIndex]);
  const openTextPicker = (eventIndex, outcomeIndex = null) => {
    const key = outcomeIndex === null ? `event-${eventIndex}` : `outcome-${eventIndex}-${outcomeIndex}`;
    const area = textAreas.get(key);
    setRegionPicker({ kind: "text", eventIndex, outcomeIndex, key, start: area?.selectionStart ?? null, end: area?.selectionEnd ?? null });
  };
  const finishRegionPicker = (regions) => {
    const picker = regionPicker;
    setRegionPicker(null);
    if (!picker || !regions.length) return;
    if (picker.kind === "condition") {
      const [region] = regions;
      const condition = array(rulesFromTrigger(events[picker.eventIndex]?.trigger).conditions)[picker.conditionIndex] || {};
      patchCondition(picker.eventIndex, picker.conditionIndex, {
        regionId: region.id,
        regionName: region.name,
        ...(clean(condition.baseOwner) || !region.baseOwner ? {} : { baseOwner: region.baseOwner }),
      });
      return;
    }
    const holder = impactHolder(picker.eventIndex, picker.outcomeIndex);
    if (picker.kind === "impact") {
      const rows = array(holder?.impactRows).map((row, at) => (at === picker.rowIndex ? { ...row, regions: regions.map(({ id, name }) => ({ id, name })) } : row));
      if (picker.outcomeIndex === null) patchEvent(picker.eventIndex, impactPatch(rows));
      else patchOutcome(picker.eventIndex, picker.outcomeIndex, impactPatch(rows));
      return;
    }
    const next = insertAtCursor(holder?.text || "", regionNameList(regions), picker.start, picker.end);
    if (picker.outcomeIndex === null) patchEvent(picker.eventIndex, { text: next.value });
    else patchOutcome(picker.eventIndex, picker.outcomeIndex, { text: next.value });
    const area = textAreas.get(picker.key);
    if (area) {
      window.requestAnimationFrame(() => {
        if (textAreas.get(picker.key) !== area) return;
        area.focus();
        area.setSelectionRange(next.cursor, next.cursor);
      });
    }
  };
  const pickerInitial = (() => {
    if (!regionPicker) return [];
    if (regionPicker.kind === "condition") {
      const condition = array(rulesFromTrigger(events[regionPicker.eventIndex]?.trigger).conditions)[regionPicker.conditionIndex] || {};
      return clean(condition.regionId) ? [{ id: clean(condition.regionId), name: clean(condition.regionName) || clean(condition.regionId) }] : [];
    }
    if (regionPicker.kind === "impact") {
      return array(array(impactHolder(regionPicker.eventIndex, regionPicker.outcomeIndex)?.impactRows)[regionPicker.rowIndex]?.regions);
    }
    return [];
  })();
  const pickRegionsButton = (onClick) => (
    <button type="button" className="oh-tap-row" title="Pick regions on a map of this scenario and insert their names, spelled as the map spells them, where the cursor is" style={buttonStyle(styles, { minHeight: "1.7rem", padding: "0 0.55rem" })} onClick={onClick}>
      Pick regions
    </button>
  );

  const datedEvents = events.map((event, index) => ({ event, index, key: eventKey(event, index) }));
  const sortedEvents = inline?sortTimelineRows(datedEvents,row=>row.event?.date,sortDirection==="desc"):[...datedEvents].sort((a, b) => {
    const aDate = clean(a.event?.date);
    const bDate = clean(b.event?.date);
    const comparison = aDate.localeCompare(bDate) || a.index - b.index;
    return sortDirection === "desc" ? -comparison : comparison;
  });
  const normalizedQuery = clean(query).toLocaleLowerCase();
  const visibleEvents = sortedEvents.filter(({ event }) => {
    const rules = rulesFromTrigger(event?.trigger);
    const conditions = array(rules.conditions);
    if (filterMode === "unconditional" && conditions.length) return false;
    if (filterMode === "conditional" && !conditions.length) return false;
    if (filterMode === "chance" && Number(rules.percent) >= 100) return false;
    if (!normalizedQuery) return true;
    return `${event?.date || ""} ${event?.text || ""} ${eventRuleSummary(event)}`.toLocaleLowerCase().includes(normalizedQuery);
  });

  const validDates = inline?timelineDateRange(events,event=>clean(event?.date)):events.map((event) => clean(event?.date)).filter(Boolean).sort();
  const rangeText = validDates.length === 0
    ? "No dates set"
    : validDates.length === 1
      ? validDates[0]
      : `${validDates[0]} → ${validDates[validDates.length - 1]}`;

  const renderChance = (event,index) => {
    const rules=rulesFromTrigger(event?.trigger);
    return (
        <section className={inline?"oh-world-chance":undefined} style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "12px", marginTop: "0.65rem", padding: "0.65rem" }}>
          <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
            <div>
              {!inline&&<div style={{ color: "rgba(255,255,255,0.66)", fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>Chance after conditions pass</div>}
              <div style={{ color: "rgba(255,255,255,0.42)", fontSize: "0.66rem", marginTop: "0.16rem" }}>Rolled once when due, then persisted. No save/reload rerolls.</div>
            </div>
            <div style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}>
              <input
                aria-label="Event chance percent"
                type="number"
                min="0"
                max="100"
                step="1"
                style={{ ...styles.inputStyle, boxSizing: "border-box", minWidth: 0, textAlign: "right", width: "5.5rem" }}
                value={rules.percent}
                onChange={(e) => patchRules(index, { percent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
              />
              <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.76rem" }}>%</span>
            </div>
          </div>
          <input
            aria-label="Event chance slider"
            type="range"
            min="0"
            max="100"
            step="1"
            style={{ accentColor: "#a1a1aa", cursor: "pointer", marginTop: "0.65rem", width: "100%" }}
            value={rules.percent}
            onChange={(e) => patchRules(index, { percent: Number(e.target.value) })}
          />
        </section>
    );
  };

  const renderImpacts = (event,index) => (
        <section data-scripted-event-impacts="true" style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "12px", marginTop: "0.65rem", minWidth: 0, padding: "0.65rem" }}>
          <div style={{ color: "rgba(255,255,255,0.66)", fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>Impacts</div>
          <ScriptedImpactsEditor
            idPrefix={`scripted-${event?.id || index}`}
            rows={event?.impactRows}
            polityOptions={polityOptions}
            world={world}
            unitTypeOptions={unitTypeOptions}
            citySource={{scenarioId,customCities:Boolean(world?.customCities),renames:world?.cityRenames}}
            styles={styles}
            onChange={(rows) => patchEvent(index, impactPatch(rows))}
            onPickRegions={(rowIndex) => setRegionPicker({ kind: "impact", eventIndex: index, outcomeIndex: null, rowIndex })}
          />
        </section>
  );

  const renderEventEditor = (event, index) => {
    const rules = rulesFromTrigger(event?.trigger);
    const conditions = array(rules.conditions);
    const requiredCount = conditions.length
      ? Math.max(1, Math.min(conditions.length, Number.isFinite(Number(rules.requiredCount)) ? Math.trunc(Number(rules.requiredCount)) : 1))
      : 0;
    const conditionMode = conditions.length ? rules.operator : "none";

    return (
      <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", padding: "0.8rem" }}>
        <div style={{ alignItems: "stretch", display: "flex", flexWrap: "wrap", gap: "0.45rem", minWidth: 0 }}>
          <div style={{ flex: "0 1 15rem", minWidth: "10rem" }}>
            <label style={styles.fieldLabelStyle}>Date</label>
            <input
              aria-label="Event date"
              placeholder="YYYY-MM-DD"
              style={{ ...flexibleInputStyle(styles), width: "100%" }}
              value={event?.date || ""}
              onChange={(e) => patchEvent(index, { date: e.target.value })}
            />
          </div>
          {!inline&&<div style={{ display: "flex", flex: "1 1 auto", flexWrap: "wrap", gap: "0.4rem", justifyContent: "flex-end", marginLeft: "auto" }}>
            <button type="button" className="oh-tap-row" style={buttonStyle(styles)} onClick={() => duplicateEvent(index)}>
              Duplicate
            </button>
            <button type="button" className="oh-tap-row" style={buttonStyle(styles, { color: "#fecaca" })} onClick={() => removeEvent(index)}>
              Remove
            </button>
          </div>}
        </div>

        <div style={{ marginTop: "0.55rem" }}>
          <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
            <label style={styles.fieldLabelStyle}>Event instruction</label>
            {pickRegionsButton(() => openTextPicker(index))}
          </div>
          <textarea
            ref={rememberArea(`event-${index}`)}
            data-no-translate
            aria-label="Scripted event text"
            rows={4}
            maxLength={4000}
            placeholder="What happens on this date?"
            style={{ ...styles.inputStyle, boxSizing: "border-box", fontFamily: "inherit", lineHeight: 1.45, minHeight: "5.5rem", minWidth: 0, resize: "vertical", width: "100%" }}
            value={event?.text || ""}
            onChange={(e) => patchEvent(index, { text: e.target.value })}
          />
        </div>

        <section style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "12px", marginTop: "0.65rem", minWidth: 0, padding: "0.65rem" }}>
          <div style={{ color: "rgba(255,255,255,0.66)", fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>Event wording</div>
          <select
            aria-label="Event wording mode"
            style={{ ...selectStyle(styles), marginTop: "0.45rem", width: "min(100%, 24rem)" }}
            value={textModeOf(event)}
            onChange={(e) => patchEvent(index, { textMode: e.target.value })}
          >
            <option style={optionStyle} value="generated">Let the AI write it</option>
            <option style={optionStyle} value="exact">Use my exact wording</option>
          </select>
          <div style={{ color: "rgba(255,255,255,0.43)", fontSize: "0.7rem", lineHeight: 1.45, marginTop: "0.4rem" }}>
            {textModeOf(event) === "exact"
              ? "The timeline body uses these exact words. The AI can still supply canonical consequences such as Political World, map, institution, unit or Stats changes."
              : "This text tells the simulation what must happen. The AI writes the final timeline event in the campaign's context."}
          </div>
        </section>



        {!inline&&renderImpacts(event,index)}
        <section style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "12px", marginTop: "0.65rem", minWidth: 0, padding: "0.65rem" }}>
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem", minWidth: 0 }}>
            <span style={{ color: "rgba(255,255,255,0.64)", fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>Conditions</span>
            <select
              aria-label="Condition match rule"
              style={selectStyle(styles, { flex: "0 1 auto", minWidth: "10rem", width: "auto" })}
              value={conditionMode}
              onChange={(e) => {
                const mode = e.target.value;
                if (mode === "none") {
                  patchRules(index, { operator: "all", requiredCount: 0, conditions: [] });
                  return;
                }
                patchRules(index, {
                  operator: mode,
                  requiredCount: mode === "at_least" ? 1 : rules.requiredCount,
                  conditions: conditions.length ? conditions : [makeCondition()],
                });
              }}
            >
              <option style={optionStyle} value="none">No conditions</option>
              <option style={optionStyle} value="all">All conditions</option>
              <option style={optionStyle} value="any">Any condition</option>
              <option style={optionStyle} value="at_least">At least</option>
            </select>
            {conditionMode === "at_least" && conditions.length > 0 && (
              <>
                <input
                  aria-label="Required condition count"
                  type="number"
                  min="1"
                  max={conditions.length}
                  step="1"
                  style={{ ...styles.inputStyle, boxSizing: "border-box", minWidth: 0, width: "4.5rem" }}
                  value={requiredCount}
                  onChange={(e) => patchRules(index, { requiredCount: Math.max(1, Math.min(conditions.length, Number(e.target.value) || 1)) })}
                />
                <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.72rem" }}>of {conditions.length}</span>
              </>
            )}
            {conditionMode !== "none" && (
              <button type="button" className="oh-tap-row" style={buttonStyle(styles)} onClick={() => patchRules(index, { conditions: [...conditions, makeCondition()] })}>
                + Add condition
              </button>
            )}
          </div>

          <div style={{ color: "rgba(255,255,255,0.43)", fontSize: "0.72rem", lineHeight: 1.45, marginTop: "0.45rem" }}>
            Conditions are checked once when this date is reached. If they do not match, this event is skipped permanently rather than waiting for them to become true later.
          </div>

          {conditionMode === "none" ? (
            <div style={{ color: "rgba(255,255,255,0.43)", fontSize: "0.72rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
              No conditions - this event becomes eligible as soon as its date is reached. Chance is still rolled once below.
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.42rem", marginTop: "0.5rem", minWidth: 0 }}>
              {conditions.map((condition, conditionIndex) => {
                const type = clean(condition?.type) || "polity_exists";
                const definition = CONDITION_BY_TYPE[type] || CONDITION_BY_TYPE.polity_exists;
                const prefix = `scripted-${event?.id || index}-${conditionIndex}`;
                return (
                  <div key={`${event?.id || index}-condition-${conditionIndex}`} style={{ background: "rgba(0,0,0,0.14)", border: "1px solid rgba(255,255,255,0.055)", borderRadius: "9px", minWidth: 0, padding: "0.48rem" }}>
                    <div style={{ alignItems: "stretch", display: "flex", flexWrap: "wrap", gap: "0.38rem", minWidth: 0 }}>
                      <select aria-label="Condition type" style={selectStyle(styles, { flex: "1.2 1 13rem", width: "auto" })} value={definition.type} onChange={(e) => setConditionType(index, conditionIndex, e.target.value)}>
                        {CONDITION_DEFINITIONS.map((entry) => <option key={entry.type} style={optionStyle} value={entry.type}>{entry.label}</option>)}
                      </select>

                      {definition.fields.includes("institutionId") && (
                        <EntityField ariaLabel="Institution" id={`${prefix}-institution`} options={institutionOptions} placeholder="Search institution" styles={styles} value={condition?.institutionId || ""} onChange={(institutionId) => patchCondition(index, conditionIndex, { institutionId })} />
                      )}
                      {definition.fields.includes("polityId") && (
                        <EntityField ariaLabel={definition.type.includes("subordinate") ? "Subordinate polity" : "Polity"} id={`${prefix}-polity`} options={polityOptions} placeholder={definition.type.includes("subordinate") ? "Search subordinate polity" : "Search polity"} styles={styles} value={condition?.polityId || ""} onChange={(polityId) => patchCondition(index, conditionIndex, { polityId })} />
                      )}
                      {definition.fields.includes("overlordId") && (
                        <EntityField ariaLabel="Overlord polity" id={`${prefix}-overlord`} options={polityOptions} placeholder="Search overlord" styles={styles} value={condition?.overlordId || ""} onChange={(overlordId) => patchCondition(index, conditionIndex, { overlordId })} />
                      )}
                      {definition.fields.includes("regionId") && (
                        <div style={{ flex: "1 1 13rem", minWidth: 0 }}>
                          <div style={{ display: "flex", gap: "0.3rem", minWidth: 0 }}>
                            <input aria-label="Region id" placeholder="Stable region ID" style={flexibleInputStyle(styles)} value={condition?.regionId || ""} onChange={(e) => patchCondition(index, conditionIndex, { regionId: e.target.value, regionName: "" })} />
                            <button type="button" className="oh-tap-row" title="Pick the region on a map of this scenario" style={buttonStyle(styles, { flex: "0 0 auto" })} onClick={() => setRegionPicker({ kind: "condition", eventIndex: index, conditionIndex })}>
                              Pick on map
                            </button>
                          </div>
                          {clean(condition?.regionName) && (
                            <div data-no-translate style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.66rem", lineHeight: 1.35, marginTop: "0.18rem" }}>{condition.regionName}</div>
                          )}
                        </div>
                      )}
                      {definition.fields.includes("baseOwner") && <EntityField ariaLabel="Base region owner" id={`${prefix}-base-owner`} options={polityOptions} placeholder="Base owner" styles={styles} value={condition?.baseOwner || ""} onChange={(baseOwner) => patchCondition(index, conditionIndex, { baseOwner })} />}
                      {definition.fields.includes("eventId") && (() => {
                        const prior = priorScriptedEvents(events, index);
                        const referenced = events.find((candidate) => candidate.id === condition?.eventId);
                        const isFutureReference = Boolean(referenced) && !prior.some(({ event: candidate }) => candidate.id === referenced.id);
                        return (
                          <div style={{ flex: "1 1 14rem", minWidth: 0 }}>
                            <select aria-label="Referenced scripted event" style={selectStyle(styles,{width:"100%"})} value={condition?.eventId || ""} onChange={(e) => patchCondition(index, conditionIndex, { eventId: e.target.value, outcomeId: "" })}>
                              <option style={optionStyle} value="">Select earlier event</option>
                              {isFutureReference && <option style={optionStyle} value={referenced.id}>⚠ {eventTitle(referenced)} (not earlier)</option>}
                              {prior.map(({ event: candidate }) => <option key={candidate.id} style={optionStyle} value={candidate.id}>{eventTitle(candidate)}</option>)}
                            </select>
                            {isFutureReference && <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.2rem" }}>This dependency points to an event that has not resolved yet. Choose an earlier event or this condition will fail when checked.</div>}
                          </div>
                        );
                      })()}
                      {definition.fields.includes("outcomeId") && (() => {
                        const referenced = events.find((candidate) => candidate.id === condition?.eventId);
                        const outcomes = array(referenced?.outcomes);
                        const missingOutcome = Boolean(clean(condition?.outcomeId)) && !outcomes.some((outcome) => outcome.id === condition.outcomeId);
                        return (
                          <div style={{ flex: "1 1 14rem", minWidth: 0 }}>
                            <select aria-label="Referenced scripted outcome" style={selectStyle(styles,{width:"100%"})} value={condition?.outcomeId || ""} onChange={(e) => patchCondition(index, conditionIndex, { outcomeId: e.target.value })}>
                              <option style={optionStyle} value="">Select outcome</option>
                              {missingOutcome && <option style={optionStyle} value={condition.outcomeId}>⚠ Missing outcome: {condition.outcomeId}</option>}
                              {outcomes.map((outcome) => <option key={outcome.id} style={optionStyle} value={outcome.id}>{clean(outcome.title || outcome.text || outcome.id)}</option>)}
                            </select>
                            {missingOutcome && <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.2rem" }}>The referenced outcome no longer exists. Pick another outcome before saving.</div>}
                          </div>
                        );
                      })()}
                      {definition.fields.includes("status") && (
                        <select aria-label="Institution membership status" style={selectStyle(styles, { flex: "0.8 1 9rem", width: "auto" })} value={clean(condition?.status) || "member"} onChange={(e) => patchCondition(index, conditionIndex, { status: e.target.value })}>
                          {INSTITUTION_MEMBER_STATUSES.map((status) => <option key={status} style={optionStyle} value={status}>{titleCase(status)}</option>)}
                        </select>
                      )}
                      {definition.fields.includes("kind") && (
                        <select aria-label="Subordination kind" style={selectStyle(styles, { flex: "0.8 1 9rem", width: "auto" })} value={clean(condition?.kind)} onChange={(e) => patchCondition(index, conditionIndex, { kind: e.target.value })}>
                          <option style={optionStyle} value="">Any relationship</option>
                          {PUPPET_KINDS.map((kind) => <option key={kind} style={optionStyle} value={kind}>{titleCase(puppetKindLabel(kind))}</option>)}
                        </select>
                      )}
                      <button type="button" className="oh-tap-row" style={buttonStyle(styles, { color: "#fecaca", flex: "0 0 auto" })} onClick={() => patchRules(index, { conditions: conditions.filter((_, row) => row !== conditionIndex) })}>
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {inline&&<details className="oh-world-fold"><summary>Impacts <small>{array(event?.impactRows).length}</small></summary>{renderImpacts(event,index)}</details>}
        <EventSection inline={inline} title="Possible outcomes - choose one" count={array(event?.outcomes).length}><section data-scripted-event-outcomes="true" style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "12px", marginTop: "0.65rem", padding: "0.65rem" }}>
          <div style={{ alignItems: "flex-start", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "space-between" }}>
            <div style={{ maxWidth: "48rem" }}>
              <div style={{ color: "rgba(255,255,255,0.66)", fontSize: "0.72rem", fontWeight: 800, textTransform: "uppercase" }}>Possible outcomes - choose one</div>
              <div style={{ color: "rgba(255,255,255,0.42)", fontSize: "0.66rem", lineHeight: 1.45, marginTop: "0.16rem" }}>
                Optional. If this event fires, the game picks exactly one outcome and remembers it permanently. Outcomes inherit the event wording mode above. <strong>Weight is relative, not a percentage:</strong> 3 / 1 / 1 means 60% / 20% / 20%.
              </div>
            </div>
            <button type="button" className="oh-tap-row" style={buttonStyle(styles)} onClick={() => patchEvent(index, { outcomes: [...array(event?.outcomes), makeOutcome()] })}>+ Add outcome</button>
          </div>
          {array(event?.outcomes).length ? <div style={{ display: "grid", gap: "0.55rem", marginTop: "0.55rem" }}>
            {!array(event.outcomes).some((outcome) => outcomeWeight(outcome?.weight) > 0) && (
              <div style={{ color: "#fbbf24", fontSize: "0.64rem", lineHeight: 1.4 }}>At least one outcome needs a weight above 0. If every weight is 0, this event will be skipped.</div>
            )}
            {array(event.outcomes).map((outcome, outcomeIndex) => {
              const chance = outcomeChanceText(event.outcomes, outcomeIndex);
              const hasText = Boolean(clean(outcome?.text));
              return (
                <div key={outcome.id || outcomeIndex} style={{ border: "1px solid rgba(255,255,255,0.06)", borderRadius: "9px", padding: "0.55rem" }}>
                  <div style={{ display: "grid", gap: "0.45rem", gridTemplateColumns: "minmax(10rem, 1fr) minmax(7rem, 0.45fr) auto", alignItems: "end" }}>
                    <div>
                      <label style={styles.fieldLabelStyle}>Outcome ID <span style={{ color: "rgba(255,255,255,0.35)", fontWeight: 500 }}>(advanced)</span></label>
                      <input aria-label="Outcome id" style={styles.inputStyle} value={outcome.id || ""} onChange={(e) => { const rows=[...array(event.outcomes)]; rows[outcomeIndex]={...outcome,id:e.target.value}; patchEvent(index,{outcomes:rows}); }} placeholder="outcome-id" />
                    </div>
                    <div>
                      <label style={styles.fieldLabelStyle}>Weight <span style={{ color: "rgba(255,255,255,0.35)", fontWeight: 500 }}>({chance} chance)</span></label>
                      <input aria-label="Outcome weight" title="Relative chance compared with the other outcomes. 0 means this outcome can never be selected." type="number" min="0" step="0.1" style={styles.inputStyle} value={outcome.weight ?? 1} onChange={(e) => { const rows=[...array(event.outcomes)]; rows[outcomeIndex]={...outcome,weight:Number(e.target.value)}; patchEvent(index,{outcomes:rows}); }} />
                    </div>
                    <button type="button" className="oh-tap-row" style={buttonStyle(styles,{color:"#fecaca"})} onClick={() => patchEvent(index,{outcomes:array(event.outcomes).filter((_,row)=>row!==outcomeIndex)})}>Remove</button>
                  </div>
                  <div style={{ marginTop: "0.45rem" }}>
                    <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                      <label style={styles.fieldLabelStyle}>What happens</label>
                      {pickRegionsButton(() => openTextPicker(index, outcomeIndex))}
                    </div>
                    <textarea ref={rememberArea(`outcome-${index}-${outcomeIndex}`)} aria-label="Outcome text" rows={3} style={{...styles.inputStyle,resize:"vertical",width:"100%"}} value={outcome.text || ""} onChange={(e) => { const rows=[...array(event.outcomes)]; rows[outcomeIndex]={...outcome,text:e.target.value}; patchEvent(index,{outcomes:rows}); }} placeholder="What happens if this outcome is selected?" />
                  </div>
                  {!hasText && <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.25rem" }}>Add outcome text before saving. Blank outcomes are discarded.</div>}
                  <div style={{ marginTop: "0.45rem" }}>
                    <label style={styles.fieldLabelStyle}>Impacts of this outcome</label>
                    <ScriptedImpactsEditor
                      idPrefix={`scripted-${event?.id || index}-${outcome.id || outcomeIndex}`}
                      rows={outcome?.impactRows}
                      polityOptions={polityOptions}
                      world={world}
                      unitTypeOptions={unitTypeOptions}
                      citySource={{scenarioId,customCities:Boolean(world?.customCities),renames:world?.cityRenames}}
                      styles={styles}
                      onChange={(rows) => patchOutcome(index, outcomeIndex, impactPatch(rows))}
                      onPickRegions={(rowIndex) => setRegionPicker({ kind: "impact", eventIndex: index, outcomeIndex, rowIndex })}
                    />
                  </div>
                </div>
              );
            })}
          </div> : null}
        </section>

        </EventSection>

        <section data-scripted-event-program="true" style={{ background: "rgba(255,255,255,0.025)", border: `1px solid ${rules.mode === "program" ? "rgba(43,193,243,0.35)" : "rgba(255,255,255,0.07)"}`, borderRadius: "12px", marginTop: "0.65rem", padding: "0.65rem" }}>
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "space-between" }}>
            <div>
              <div style={{ color: "rgba(255,255,255,0.66)", fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>{rules.mode === "program" ? "Its program" : "Blocks and text"}</div>
              <div style={{ color: "rgba(255,255,255,0.42)", fontSize: "0.66rem", marginTop: "0.16rem", lineHeight: 1.45 }}>
                {rules.mode === "program"
                  ? "The program decides when this event happens and what it does. Its conditions above are read by \"this event's conditions hold\". It happens once the time skip has landed, and the next one is told."
                  : "Decide when it happens and what it does with blocks or text: waits, chance, questions to the player, other events, and changes to the world."}
              </div>
            </div>
            {rules.mode === "program" ? (
              <button type="button" className="oh-tap-row" style={buttonStyle(styles)} onClick={() => backToSimple(index)}>Back to the simple form</button>
            ) : (
              <button type="button" className="oh-tap-row" style={buttonStyle(styles)} onClick={() => openAsProgram(index)}>Open as blocks</button>
            )}
          </div>
          {rules.mode === "program" && event?.program ? (
            <div style={{ marginTop: "0.6rem" }}>
              <Suspense fallback={<div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.72rem" }}>Opening the editor…</div>}>
                <ProgramEditor
                  height="26rem"
                  key={clean(event?.id) || index}
                  kind="event"
                  names={{ ...programNames, outcomes: array(event?.outcomes).map((outcome) => clean(outcome?.title)).filter(Boolean) }}
                  onChange={(report) => patchEvent(index, { program: report.program })}
                  program={event.program}
                />
              </Suspense>
            </div>
          ) : null}
        </section>
        {rules.mode !== "program" && !inline && renderChance(event,index)}
      </div>
    );
  };

  const picker = regionPicker && (
    <Suspense fallback={null}>
      <ScriptedRegionPicker mapSource={pickerSource} initialSelected={pickerInitial}
        single={regionPicker.kind === "condition"} onDone={finishRegionPicker} onClose={()=>setRegionPicker(null)}/>
    </Suspense>
  );
  if(inline){
    const selected=datedEvents.find(row=>row.key===expandedKey)??visibleEvents[0];
    const rules=selected?rulesFromTrigger(selected.event?.trigger):null;
    const choose=key=>{setExpandedKey(key);if(authoringPane.current)authoringPane.current.scrollTop=0;};
    const hidden=selected&&!visibleEvents.some(row=>row.key===selected.key);
    return <div className="oh-ad-scripted oh-world-timeline" data-no-translate>
      <aside className="oh-ad-event-list oh-world-timeline-list">
        <header><div><h2>Event timeline</h2><small>{events.length} scripted events</small></div><button type="button" className="oh-ad-primary" onClick={()=>{addEvent();if(authoringPane.current)authoringPane.current.scrollTop=0;}}>+ Add event</button></header>
        <div className="oh-ad-event-filters">
          <input aria-label="Search scripted events" placeholder="Search date or event text..." value={query} onChange={e=>setQuery(e.target.value)}/>
          <select aria-label="Filter scripted events" value={filterMode} onChange={e=>setFilterMode(e.target.value)}>
            <option style={optionStyle} value="all">All events</option><option style={optionStyle} value="unconditional">No conditions</option><option style={optionStyle} value="conditional">Has conditions</option><option style={optionStyle} value="chance">Chance below 100%</option>
          </select>
          <select aria-label="Sort scripted events" value={sortDirection} onChange={e=>setSortDirection(e.target.value)}>
            <option style={optionStyle} value="asc">Date ascending</option><option style={optionStyle} value="desc">Date descending</option>
          </select>
        </div>
        <div ref={timelineList} className="oh-ad-event-rows">
          {groupTimelineRows(visibleEvents,row=>row.event?.date).map((group,i)=><div className="oh-world-month" key={group.label+":"+i}><h3>{group.label}</h3>{group.rows.map(({event,key})=><button type="button" key={key} aria-pressed={selected?.key===key} onClick={()=>choose(key)}><small>{clean(event.date)||"No date"}</small><strong>{eventTitle(event)}</strong><span>{eventRuleSummary(event)}</span></button>)}</div>)}
          {!visibleEvents.length&&<p>{events.length?"No scripted events match this view.":"No scripted events yet."}</p>}
        </div>
        <footer><small>{rangeText}</small><small>{visibleEvents.length}/{events.length}</small></footer>
      </aside>
      <section ref={authoringPane} className="oh-ad-event-inspector oh-world-event-centre">
        {selected?<React.Fragment key={selected.key}><header><div><h2>{eventTitle(selected.event)}</h2><p>{eventRuleSummary(selected.event)}</p>{hidden&&<p role="status">Selected event is outside the current filter.</p>}</div></header>{renderEventEditor(selected.event,selected.index)}</React.Fragment>:<div className="oh-ad-event-empty"><h2>Scripted events</h2><p>Select an event or add a new one.</p></div>}
      </section>
      <aside className="oh-world-event-details">
        <header><strong>Event details</strong></header>
        {selected&&<>{/* An event decided by its program has no chance of its own: the program rolls it. */}
          {rules.mode!=="program"&&<><div className="oh-world-chance-summary"><small>Chance after conditions pass</small><strong>{rules.percent}%</strong><span className="oh-ad-meter"><i style={{width:rules.percent+"%",background:"var(--oh-ui-accent)"}}/></span></div>{renderChance(selected.event,selected.index)}</>}
          <dl><dt>Conditions</dt><dd>{array(rules.conditions).length?rules.operator==="at_least"?`At least ${Math.max(1,Math.min(array(rules.conditions).length,rules.requiredCount))}/${array(rules.conditions).length}`:`${rules.operator==="any"?"Any":"All"} of ${array(rules.conditions).length}`:"No conditions"}</dd><dt>Possible outcomes</dt><dd>{array(selected.event.outcomes).length}</dd><dt>Impacts</dt><dd>{array(selected.event.impactRows).length}</dd></dl></>}
        <section className="oh-world-tools"><strong>World direction</strong><p>World direction must be enabled for scripted events to run.</p><div className="oh-ad-world-toggle"><button type="button" aria-pressed={worldDirectionEnabled} onClick={()=>onWorldDirectionChange?.(true)}>On</button><button type="button" aria-pressed={!worldDirectionEnabled} onClick={()=>onWorldDirectionChange?.(false)}>Off</button></div></section>
        {selected&&<section className="oh-world-tools"><strong>Event tools</strong>{pickRegionsButton(()=>openTextPicker(selected.index))}<button type="button" className="oh-ad-back" onClick={()=>{duplicateEvent(selected.index);if(authoringPane.current)authoringPane.current.scrollTop=0;}}>Duplicate</button><button type="button" className="oh-ad-back oh-ad-danger" onClick={()=>removeEvent(selected.index)}>Remove</button></section>}
      </aside>
      {picker}
    </div>;
  }
  const manager = managerOpen && typeof document !== "undefined" ? createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scripted Events manager"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setManagerOpen(false);
      }}
      style={{ alignItems: "center", background: "rgba(6,6,7,0.78)", backdropFilter: "blur(14px)", display: "flex", inset: 0, justifyContent: "center", padding: "clamp(0.55rem, 2vw, 1.25rem)", position: "fixed", zIndex: 2147483200 }}
    >
      <div style={{ background: "rgba(24,24,27,0.98)", border: "1px solid rgba(255,255,255,0.11)", borderRadius: "20px", boxShadow: "0 24px 70px rgba(0,0,0,0.5)", color: "#fff", display: "flex", flexDirection: "column", fontFamily: "sans-serif", maxHeight: "calc(100vh - 1.5rem)", minHeight: "min(42rem, calc(100vh - 1.5rem))", overflow: "hidden", width: "min(76rem, calc(100vw - 1.1rem))" }}>
        <header style={{ alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.08)", display: "flex", gap: "0.8rem", justifyContent: "space-between", padding: "0.9rem 1rem" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: "rgba(255,255,255,0.48)", fontSize: "0.65rem", fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase" }}>Scenario authoring</div>
            <div style={{ fontSize: "1.15rem", fontWeight: 850, letterSpacing: "-0.025em", marginTop: "0.12rem" }}>Scripted Events</div>
            <div style={{ color: "rgba(255,255,255,0.48)", fontSize: "0.7rem", marginTop: "0.16rem" }}>{events.length} event{events.length === 1 ? "" : "s"} · {rangeText}</div>
          </div>
          <button aria-label="Close scripted events manager" type="button" className="oh-tap" style={buttonStyle(styles, { background: "rgba(255,255,255,0.04)", fontSize: "1rem", minWidth: "2.35rem", padding: 0 })} onClick={() => setManagerOpen(false)}>×</button>
        </header>

        <div style={{ alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.07)", display: "flex", flexWrap: "wrap", gap: "0.5rem", padding: "0.7rem 1rem" }}>
          <input aria-label="Search scripted events" placeholder="Search date or event text..." style={{ ...styles.inputStyle, boxSizing: "border-box", flex: "2 1 18rem", minWidth: "12rem" }} value={query} onChange={(event) => setQuery(event.target.value)} />
          <select aria-label="Filter scripted events" style={selectStyle(styles, { flex: "0 1 11rem", width: "auto" })} value={filterMode} onChange={(event) => setFilterMode(event.target.value)}>
            <option style={optionStyle} value="all">All events</option>
            <option style={optionStyle} value="unconditional">No conditions</option>
            <option style={optionStyle} value="conditional">Has conditions</option>
            <option style={optionStyle} value="chance">Chance below 100%</option>
          </select>
          <select aria-label="Sort scripted events" style={selectStyle(styles, { flex: "0 1 11rem", width: "auto" })} value={sortDirection} onChange={(event) => setSortDirection(event.target.value)}>
            <option style={optionStyle} value="asc">Date ↑</option>
            <option style={optionStyle} value="desc">Date ↓</option>
          </select>
          <button type="button" className="oh-tap-row" style={buttonStyle(styles, { background: "rgba(255,255,255,0.09)" })} onClick={addEvent}>+ Add event</button>
        </div>

        <div style={{ flex: 1, overflowY: "auto", padding: "0.75rem 1rem 1rem" }}>
          <div style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "12px", color: "rgba(255,255,255,0.52)", fontSize: "0.7rem", lineHeight: 1.45, marginBottom: "0.65rem", padding: "0.55rem 0.65rem" }}>
            Conditions are checked once when an event becomes due. If they pass, chance is rolled once and persisted. No conditions + 100% is the old Always behavior.
          </div>

          {visibleEvents.length === 0 ? (
            <div style={{ color: "rgba(255,255,255,0.42)", fontSize: "0.78rem", padding: "2rem 0", textAlign: "center" }}>
              {events.length ? "No scripted events match this view." : "No scripted events yet."}
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.5rem" }}>
              {visibleEvents.map(({ event, index, key }) => {
                const expanded = expandedKey === key;
                return (
                  <article key={key} style={{ background: expanded ? "rgba(255,255,255,0.045)" : "rgba(255,255,255,0.025)", border: `1px solid ${expanded ? "rgba(255,255,255,0.15)" : "rgba(255,255,255,0.075)"}`, borderRadius: "13px", overflow: "hidden" }}>
                    <button
                      type="button"
                      className="oh-tap-row"
                      aria-expanded={expanded}
                      onClick={() => setExpandedKey(expanded ? "" : key)}
                      style={{ alignItems: "center", background: "transparent", border: 0, color: "#fff", cursor: "pointer", display: "grid", gap: "0.65rem", gridTemplateColumns: "auto minmax(0, 1fr) auto", padding: "0.7rem 0.8rem", textAlign: "left", width: "100%" }}
                    >
                      <span aria-hidden="true" style={{ color: "rgba(255,255,255,0.46)", fontSize: "0.75rem", transform: expanded ? "rotate(90deg)" : "none", transition: "transform 120ms ease" }}>▶</span>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ alignItems: "baseline", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
                          <span style={{ color: "rgba(255,255,255,0.78)", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "0.68rem", fontWeight: 800 }}>{clean(event?.date) || "No date"}</span>
                          <span style={{ fontSize: "0.79rem", fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{eventTitle(event)}</span>
                        </span>
                        <span style={{ color: "rgba(255,255,255,0.42)", display: "block", fontSize: "0.61rem", fontWeight: 800, letterSpacing: "0.045em", marginTop: "0.22rem" }}>{eventRuleSummary(event)}</span>
                      </span>
                      <span style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.66rem", fontWeight: 700 }}>{expanded ? "Collapse" : "Edit"}</span>
                    </button>
                    {expanded && renderEventEditor(event, index)}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {picker}
    </div>,
    document.body,
  ) : null;

  return (
    <div data-no-translate style={{ minWidth: 0 }}>
      <div style={{ alignItems: "center", background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "12px", display: "flex", flexWrap: "wrap", gap: "0.7rem", justifyContent: "space-between", padding: "0.72rem 0.75rem" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ color: "rgba(255,255,255,0.9)", fontSize: "0.82rem", fontWeight: 800 }}>{events.length} scripted event{events.length === 1 ? "" : "s"}</div>
          <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.68rem", marginTop: "0.18rem" }}>{rangeText}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          {isGame && overridden && (
            <button type="button" className="oh-tap-row" style={buttonStyle(styles)} onClick={onUseScenarioDefault}>Use scenario default</button>
          )}
          <button type="button" className="oh-tap-row" style={buttonStyle(styles, { background: "rgba(255,255,255,0.09)" })} onClick={() => setManagerOpen(true)}>Manage scripted events</button>
        </div>
      </div>
      {manager}
    </div>
  );
};

export default ScriptedEventsEditor;
