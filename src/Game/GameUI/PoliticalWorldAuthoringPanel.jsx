/*! Open Historia - scenario Political World manual authoring */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {useBackToClose} from "../../runtime/backToClose.js";
import DesignerPoliticalProfile from "./DesignerPoliticalProfile.jsx";
import {PoliticsFlag,PoliticsSections,PoliticsMeter,PoliticsFacts,useDesignerScenarioFlags,usePoliticsDomain} from "./DesignerPoliticsPrimitives.jsx";
import { authoringCardStyle, authoringCardRow, authoringCardCopy, authoringTitleStyle, authoringDescriptionStyle, authoringMetaStyle, authoringButtonStyle, authoringInputStyle, authoringOptionStyle, authoringLabelStyle, authoringSectionStyle, authoringShellStyle, authoringHeaderStyle, authoringCloseStyle, authoringEyebrowStyle, authoringHeadingStyle, authoringSubheadingStyle } from "./scenarioAuthoringStyles.js";

import { saveScenario } from "../../runtime/library.js";
import {
  POLITICAL_REGIME_CHARACTERS,
  POLITICAL_REPRESENTATIONS,
} from "../../runtime/politicalActors.js";
import {
  POLITICAL_TRAIT_REGISTRY,
  canonicalPoliticalTraitKey,
  normalizePoliticalTraitValue,
} from "../../runtime/politicalTraitRegistry.js";
import { PARTY_ROLE_LABELS } from "../../runtime/politics.js";
import { collectScenarioPoliticalPolities } from "../../runtime/scenarioPolities.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { removePoliticalActorFromWorld } from "../../../server/polityRename.js";
import {
  applyPoliticalEditorStateToWorld,
  politicalActorToEditorState,
  politicalEditorComposition,
  politicalDebugSnapshotFromWorld,
} from "./countryEditorPolitical.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clone = (value) => {
  if (!value || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

const panelStyle = authoringCardStyle;

const buttonStyle = authoringButtonStyle;

const inputStyle = { ...authoringInputStyle };

const optionStyle = authoringOptionStyle;

const labelStyle = authoringLabelStyle;

const sectionStyle = authoringSectionStyle;

const emptyParty = () => {
  const id = `custom-party-${Date.now().toString(36)}`;
  const editorKey = `party-editor:new:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`;
  return ({
  _editorKey: editorKey,
  _sourceId: "",
  id,
  name: "New political entity",
  shortName: "",
  nameNative: "",
  shortNameNative: "",
  leader: "",
  ideology: "",
  ideologyFamily: "",
  subideology: "",
  politicalPosition: "",
  role: "opposition",
  seats: "",
  founded: "",
  color: "",
  publicDescription: "",
  publicPrioritiesText: "",
  publicForeignPolicyText: "",
  supportPercent: "",
  influencePercent: "",
  influenceLabel: "",
  ruling: false,
  coalition: false,
  priorityField: "publicPriorities",
});
};

const emptyBloc = () => {
  const id = `custom-bloc-${Date.now().toString(36)}`;
  const editorKey = `bloc-editor:new:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`;
  return ({
  _editorKey: editorKey,
  _sourceId: "",
  id,
  name: "New power bloc",
  shortName: "",
  kind: "",
  status: "",
  leader: "",
  ideology: "",
  publicDescription: "",
  publicPrioritiesText: "",
  publicForeignPolicyText: "",
  influencePercent: "",
  influenceLabel: "",
  priorityField: "publicPriorities",
});
};

const actorLabel = (world, polityKey) => clean(world?.polityOverrides?.[polityKey]?.name) || clean(polityKey) || "Unknown polity";

const representationLabel = (value) => clean(value).replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());

export default function PoliticalWorldAuthoringPanel({ details, onDetailsChange, designer=false, parentBusy=false, onDomainState, initialPolity="", onSelectPolity, onOpenDiplomacy, onOpenInstitutions, navigationRef }) {
  const isMobile = useIsMobile();
  const world = useMemo(()=>details?.data?.world||{},[details?.data?.world]);
  const scenarioId = details?.scenario?.id || "";
  const rows = useMemo(() => collectScenarioPoliticalPolities(world).map((entry) => ({
    ...entry,
    label: actorLabel(world, entry.polityKey),
    hasActor: Boolean(world?.politicalActors?.byPolity?.[entry.polityKey]),
  })).sort((a, b) => a.label.localeCompare(b.label)), [world]);

  const actorCount = Object.keys(world?.politicalActors?.byPolity || {}).length;
  const [managerOpen, setManagerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState(initialPolity);
  const [section,setSection]=useState("government"),[profileFilter,setProfileFilter]=useState("all");
  const [draft, setDraft] = useState(() => politicalActorToEditorState(null));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const flagFor=useDesignerScenarioFlags(details,designer);
  usePoliticsDomain(onDomainState,busy,dirty,designer);
  const blocked=busy||parentBusy;
  const [pendingNavigation,setPendingNavigation]=useState(null);
  const navigationDialog=useRef(null);
  useBackToClose(Boolean(designer&&pendingNavigation),()=>{if(blocked)return false;setPendingNavigation(null);});
  useEffect(()=>{
    if(!designer||!dirty)return;
    const preventLoss=e=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",preventLoss);
    return()=>window.removeEventListener("beforeunload",preventLoss);
  },[designer,dirty]);
  const requestNavigation=action=>{
    if(blocked||pendingNavigation)return;
    if(dirty)setPendingNavigation(()=>action);
    else action();
  };
  useLayoutEffect(()=>{
    if(!designer||!navigationRef)return;
    navigationRef.current={request:requestNavigation,save:()=>save()};
    return()=>{navigationRef.current=null;};
  });
  useEffect(()=>{
    const dialog=navigationDialog.current;
    if(!pendingNavigation||!dialog)return;
    dialog.showModal();
    return()=>{if(dialog.open)dialog.close();};
  },[pendingNavigation]);

  useEffect(() => {
    if (!managerOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !dirty) setManagerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [managerOpen, dirty]);

  useEffect(() => {
    if (dirty) return;
    const first = rows.find((row) => row.polityKey === selectedKey) || rows[0] || null;
    const key = first?.polityKey || "";
    if (key !== selectedKey) setSelectedKey(key);
    setDraft(politicalActorToEditorState(key ? world?.politicalActors?.byPolity?.[key] || null : null));
  }, [rows, selectedKey, world, dirty]);

  const filteredRows = useMemo(() => {
    const needle = clean(query).toLocaleLowerCase();
    return rows.filter(row=>(!needle||`${row.label} ${row.polityKey}`.toLocaleLowerCase().includes(needle))&&(!designer||profileFilter==="all"||(profileFilter==="configured")===row.hasActor));
  }, [rows, query,designer,profileFilter]);

  const selectPolity = (key) => {
    if (blocked || key === selectedKey) return;
    if(designer&&dirty){requestNavigation(()=>selectPolityNow(key));return;}
    if (dirty && !window.confirm("Discard unsaved Political World edits for this polity?")) return;
    selectPolityNow(key);
  };
  const selectPolityNow=key=>{
    setSelectedKey(key);
    if(designer)onSelectPolity?.(key);
    setDraft(politicalActorToEditorState(world?.politicalActors?.byPolity?.[key] || null));
    setDirty(false);
    setMessage("");
  };

  const edit = (field, value) => {
    setDirty(true);
    setMessage("");
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const editTrait = (key, value) => {
    setDirty(true);
    setMessage("");
    setDraft((current) => {
      const next = { ...current, traitValues: { ...(current.traitValues || {}), [key]: value } };
      try {
        const raw = JSON.parse(String(current.traitsJson || "{}").trim() || "{}");
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          for (const rawKey of Object.keys(raw)) {
            if (canonicalPoliticalTraitKey(rawKey) === key) delete raw[rawKey];
          }
          const normalized = normalizePoliticalTraitValue(value);
          if (normalized != null) raw[key] = normalized;
          next.traitsJson = JSON.stringify(raw, null, 2);
        }
      } catch {
        // Preserve invalid in-progress JSON; save-time validation explains it.
      }
      return next;
    });
  };

  const editTraitsJson = (value) => {
    setDirty(true);
    setMessage("");
    setDraft((current) => {
      const next = { ...current, traitsJson: value };
      try {
        const parsed = JSON.parse(String(value || "{}").trim() || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return next;
        const traitValues = Object.fromEntries(POLITICAL_TRAIT_REGISTRY.map((definition) => [definition.key, ""]));
        for (const [rawKey, rawValue] of Object.entries(parsed)) {
          const key = canonicalPoliticalTraitKey(rawKey);
          if (!key) continue;
          const normalized = normalizePoliticalTraitValue(rawValue);
          if (normalized != null) traitValues[key] = String(normalized);
        }
        next.traitValues = traitValues;
      } catch {
        // Invalid JSON is allowed while typing and rejected when Save is attempted.
      }
      return next;
    });
  };

  const editParty = (index, field, value) => {
    setDirty(true);
    setMessage("");
    setDraft((current) => ({
      ...current,
      parties: (current.parties || []).map((party, partyIndex) => {
        if (partyIndex !== index) return party;
        if (field === "role") return { ...party, role: value, ruling: value === "governing", coalition: value === "coalition" };
        return { ...party, [field]: value };
      }),
    }));
  };

  const editBloc = (index, field, value) => {
    setDirty(true);
    setMessage("");
    setDraft((current) => ({
      ...current,
      powerBlocs: (current.powerBlocs || []).map((bloc, blocIndex) => blocIndex === index ? { ...bloc, [field]: value } : bloc),
    }));
  };

  const discard = () => {
    setDraft(politicalActorToEditorState(selectedKey ? world?.politicalActors?.byPolity?.[selectedKey] || null : null));
    setDirty(false);
    setMessage("");
  };

  const save = async () => {
    if (!scenarioId || !selectedKey || blocked) return false;
    setBusy(true);
    setMessage("");
    try {
      const nextWorld = clone(world) || {};
      const actor = applyPoliticalEditorStateToWorld(nextWorld, selectedKey, draft);
      const nextDetails = await saveScenario(scenarioId, {
        worldPatch: { politicalActors: nextWorld.politicalActors },
      });
      onDetailsChange?.(nextDetails);
      setDraft(politicalActorToEditorState(actor));
      setDirty(false);
      setMessage("Political World saved.");
      return true;
    } catch (error) {
      setMessage(error?.message || "Could not save Political World.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const finishNavigation=async shouldSave=>{
    if(blocked||!pendingNavigation)return;
    if(shouldSave){if(!await save())return;}
    else discard();
    const action=pendingNavigation;
    setPendingNavigation(null);
    // The parent queues external navigation until the domain's actual clean
    // state is published. Polity changes remain local to this draft owner.
    action();
  };

  const addParty = () => {
    setDirty(true);
    setMessage("");
    const party = emptyParty();
    setDraft((current) => ({ ...current, parties: [...(current.parties || []), party] }));
    return party._editorKey;
  };
  const removeParty = (index) => {
    setDirty(true);
    setMessage("");
    setDraft((current) => ({ ...current, parties: (current.parties || []).filter((_, row) => row !== index) }));
  };
  const addBloc = () => {
    setDirty(true);
    setMessage("");
    const bloc = emptyBloc();
    setDraft((current) => ({ ...current, powerBlocs: [...(current.powerBlocs || []), bloc] }));
    return bloc._editorKey;
  };
  const removeBloc = (index) => {
    setDirty(true);
    setMessage("");
    setDraft((current) => ({ ...current, powerBlocs: (current.powerBlocs || []).filter((_, row) => row !== index) }));
  };

  const closeManager = () => {
    if (dirty && !window.confirm("Discard unsaved Political World edits?")) return;
    setManagerOpen(false);
    setDirty(false);
    setMessage("");
  };

  const renderInput = (label, field, props = {}) => (
    <div style={{ minWidth: 0 }}>
      <label style={labelStyle}>{label}</label>
      <input {...props} style={{ ...inputStyle, ...(props.style || {}) }} value={draft[field] ?? ""} onChange={(event) => edit(field, event.target.value)} />
    </div>
  );

  const renderTextarea = (label, field, placeholder = "") => (
    <div style={{ minWidth: 0 }}>
      <label style={labelStyle}>{label}</label>
      <textarea rows={4} placeholder={placeholder} style={{ ...inputStyle, lineHeight: 1.45, minHeight: "6rem", resize: "vertical" }} value={draft[field] ?? ""} onChange={(event) => edit(field, event.target.value)} />
    </div>
  );

  const selectedActor = selectedKey ? world?.politicalActors?.byPolity?.[selectedKey] || null : null;
  const composition = useMemo(() => {
    try { return { ...politicalEditorComposition(draft, { asRecorded: selectedActor ? politicalActorToEditorState(selectedActor) : null }), error: "" }; }
    catch (error) { return { error: error?.message || "Invalid political landscape." }; }
  }, [draft, selectedActor]);
  const debugSnapshot = selectedKey ? politicalDebugSnapshotFromWorld(world, selectedKey) : null;
  const messageIsSuccess = message === "Political World saved." || message === "Political World profile deleted.";

  const deletePoliticalWorldProfile = async () => {
    if (!scenarioId || !selectedKey || !selectedActor || blocked) return;
    const label = actorLabel(world, selectedKey);
    const unsaved = dirty ? "\n\nAny unsaved edits to this profile will also be discarded." : "";
    if (!window.confirm(`Delete the Political World profile for "${label}"?\n\nThis does not delete the polity or its map territory.${unsaved}`)) return;
    setBusy(true);
    setMessage("");
    try {
      const removed = removePoliticalActorFromWorld(clone(world) || {}, selectedKey);
      if (!removed.removedKey) {
        setMessage("This polity has no Political World profile to delete.");
        return;
      }
      const nextDetails = await saveScenario(scenarioId, {
        worldPatch: { politicalActors: removed.world.politicalActors },
      });
      onDetailsChange?.(nextDetails);
      setDraft(politicalActorToEditorState(null));
      setDirty(false);
      setMessage("Political World profile deleted.");
    } catch (error) {
      setMessage(error?.message || "Could not delete Political World profile.");
    } finally {
      setBusy(false);
    }
  };

  const actions=designer?<div className="oh-pwp-save-actions">
    {dirty&&<strong role="status" className="oh-pwp-dirty-notice">Unsaved changes</strong>}
    <button className="oh-pwp-save-primary" type="button" disabled={!dirty||blocked} onClick={save}>{busy?"Saving...":"Save Political World"}</button>
    <button type="button" disabled={!dirty||blocked} onClick={discard}>Discard</button>
    <button className="oh-pwp-delete-profile" type="button" disabled={!selectedActor||blocked} onClick={deletePoliticalWorldProfile}>Delete Political World profile</button>
  </div>:(                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                    <button disabled={!selectedActor || blocked} onClick={deletePoliticalWorldProfile} style={{ ...buttonStyle, borderColor: "rgba(239,68,68,0.28)", color: "#fca5a5", opacity: !selectedActor || blocked ? 0.45 : 1 }} type="button">Delete Political World profile</button>
                    <button disabled={!dirty || blocked} onClick={discard} style={{ ...buttonStyle, opacity: !dirty || blocked ? 0.45 : 1 }} type="button">Discard</button>
                    <button disabled={!dirty || blocked} onClick={save} style={{ ...buttonStyle, background: "var(--oh-grey-raised)", borderColor: "var(--oh-grey-border-strong)", opacity: !dirty || blocked ? 0.5 : 1 }} type="button">{busy ? "Saving..." : "Save Political World"}</button>
                  </div>);
  const layout=(
        <div className={designer?"oh-politics-workbench":undefined} style={designer?undefined:{ display: "grid", flex: 1, gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(15rem, 0.72fr) minmax(0, 2.28fr)", gridTemplateRows: isMobile ? "minmax(10rem, 15rem) minmax(0, 1fr)" : undefined, minHeight: 0 }}>
          <aside className={designer?"oh-politics-roster":undefined} style={{ borderBottom: isMobile ? "1px solid var(--oh-grey-border)" : undefined, borderRight: isMobile ? undefined : "1px solid var(--oh-grey-border)", display: "flex", flexDirection: "column", minHeight: 0 }}>
            <div style={{ borderBottom: "1px solid var(--oh-grey-border)", padding: "0.72rem" }}>
              {designer&&<header className="oh-politics-pane-header"><strong>Polities</strong><small data-no-translate>{rows.filter(row=>row.hasActor).length}/{rows.length}</small></header>}
              <input aria-label="Search scenario polities" placeholder="Search polity..." style={inputStyle} value={query} onChange={(event) => setQuery(event.target.value)} />
              {designer&&<PoliticsSections sections={[["all","All"],["configured","Political World configured"],["missing","No Political World profile yet"]]} value={profileFilter} onChange={setProfileFilter} disabled={blocked}/>}
            </div>
            <div style={{ flex: 1, overflowY: "auto", padding: "0.45rem" }}>
              {filteredRows.length ? filteredRows.map((row) => {
                const selected = row.polityKey === selectedKey;
                return (
                  <button
                    className="oh-tap-row"
                    key={row.polityKey}
                    onClick={() => selectPolity(row.polityKey)} disabled={blocked} aria-pressed={selected}
                    style={{ alignItems: "center", background: selected ? "var(--oh-ui-active, var(--oh-grey-selected))" : "transparent", border: `1px solid ${selected ? "var(--oh-ui-accent, var(--oh-grey-border-strong))" : "transparent"}`, borderRadius: "10px", color: "var(--oh-grey-text)", cursor: "pointer", display: "flex", gap: "0.55rem", justifyContent: "space-between", marginBottom: "0.22rem", padding: "0.55rem 0.6rem", textAlign: "left", width: "100%" }}
                    type="button"
                  >
                    {designer&&<PoliticsFlag url={flagFor(row.polityKey)}/>}
                    <span style={{ minWidth: 0,flex:1 }}>
                      <span style={{ display: "block", fontSize: "0.76rem", fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.label}</span>
                      <code style={{ color: "var(--oh-grey-muted)", display: "block", fontSize: "0.57rem", marginTop: "0.12rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.polityKey}</code>
                    </span>
                    <span title={row.hasActor ? "Political World configured" : "No Political World profile yet"} style={{ background: row.hasActor ? "rgba(34,197,94,0.15)" : "rgba(245,158,11,0.12)", border: `1px solid ${row.hasActor ? "rgba(34,197,94,0.26)" : "rgba(245,158,11,0.24)"}`, borderRadius: 999, color: row.hasActor ? "#86efac" : "#fbbf24", flex: "0 0 auto", fontSize: "0.55rem", fontWeight: 900, padding: "0.1rem 0.35rem" }}>{row.hasActor ? "SET" : "+"}</span>
                  </button>
                );
              }) : <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.72rem", padding: "1rem 0.5rem", textAlign: "center" }}>No polities match this search.</div>}
            </div>
          </aside>

          <main className={designer?"oh-politics-main":undefined} style={{ minHeight: 0, overflowY: "auto", padding: "0.85rem 1rem 1rem" }}>
            {!selectedKey ? (
              <div style={{ color: "var(--oh-grey-muted)", padding: "3rem 1rem", textAlign: "center" }}>This scenario has no editable polity roster yet.</div>
            ) : (
              <>
                {!designer&&<div style={{ alignItems: "flex-start", background: "var(--oh-grey-bg)", borderBottom: "1px solid var(--oh-grey-border)", display: "flex", flexWrap: "wrap", gap: "0.75rem", justifyContent: "space-between", margin: "-0.85rem -1rem 0.75rem", padding: "0.85rem 1rem 0.72rem", position: "sticky", top: "-0.85rem", zIndex: 3 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
                      {designer&&<PoliticsFlag url={flagFor(selectedKey)} large/>}<div style={{ fontSize: "1.05rem", fontWeight: 850 }}>{actorLabel(world, selectedKey)}</div>
                      <span style={{ background: selectedActor ? "rgba(34,197,94,0.12)" : "rgba(245,158,11,0.12)", border: `1px solid ${selectedActor ? "rgba(34,197,94,0.26)" : "rgba(245,158,11,0.24)"}`, borderRadius: 999, color: selectedActor ? "#86efac" : "#fbbf24", fontSize: "0.56rem", fontWeight: 900, padding: "0.12rem 0.38rem", textTransform: "uppercase" }}>{selectedActor ? "Political World configured" : "Creates Political World profile on save"}</span>
                    </div>
                    <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.63rem", marginTop: "0.18rem" }}>Stable polity key: <code>{selectedKey}</code></div>
                    <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.67rem", lineHeight: 1.45, marginTop: "0.35rem", maxWidth: "52rem" }}>These are the scenario's starting political facts. Blank trait values stay unset rather than becoming 0, and Political World data this editor does not show is preserved.</div>
                  </div>
                  {!designer&&actions}
                </div>}

                {message ? <div style={{ background: messageIsSuccess ? "rgba(34,197,94,0.08)" : "rgba(239,68,68,0.09)", border: `1px solid ${messageIsSuccess ? "rgba(34,197,94,0.2)" : "rgba(239,68,68,0.24)"}`, borderRadius: "10px", color: messageIsSuccess ? "#bbf7d0" : "#fecaca", fontSize: "0.7rem", marginBottom: "0.7rem", padding: "0.5rem 0.65rem" }}>{message}</div> : null}

                {designer?<DesignerPoliticalProfile {...{draft,selectedKey,section,blocked,composition,debugSnapshot,edit,editTrait,editTraitsJson,editParty,editBloc,addParty,removeParty,addBloc,removeBloc}} label={actorLabel(world,selectedKey)} flag={flagFor(selectedKey)} configured={Boolean(selectedActor)} onSection={setSection} {...{world,rows,flagFor,scenarioId}}/>:<fieldset disabled={blocked} className="oh-politics-fields" style={{ display: "grid", gap: "0.7rem",border:0,padding:0,margin:0,minWidth:0 }}>
                  <details style={sectionStyle} data-politics-section={designer?"government":undefined} hidden={designer&&section!=="government"} open>
                    <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Government & political system</summary>
                    <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))", marginTop: "0.7rem" }}>
                      {renderInput("Government form", "governmentForm")}
                      {renderInput("Government ideology", "governmentIdeology")}
                      {renderInput("Head of state", "headOfState")}
                      {renderInput("Head of government", "headOfGovernment")}
                      {renderInput("Operative political leader", "politicalLeader")}
                      {renderInput("Government status", "governmentStatus")}
                      {renderInput("Coalition / cabinet name", "coalitionName")}
                      {renderInput("Legislature", "legislature")}
                      {renderInput("Legislature seats", "legislatureSeats", { type: "number", min: "0", max: "100000", step: "1" })}
                      {renderInput("Next election", "nextElection")}
                      {renderInput("Political system type", "politicalSystemType")}
                      <div style={{ minWidth: 0 }}>
                        <label style={labelStyle}>Representation model</label>
                        <select style={inputStyle} value={draft.politicalRepresentation ?? ""} onChange={(event) => edit("politicalRepresentation", event.target.value)}>
                          <option style={optionStyle} value="">Auto / unspecified</option>
                          {Object.values(POLITICAL_REPRESENTATIONS).map((value) => <option key={value} style={optionStyle} value={value}>{representationLabel(value)}</option>)}
                        </select>
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <label style={labelStyle}>Regime character</label>
                        <select style={inputStyle} value={draft.regimeCharacter ?? ""} onChange={(event) => edit("regimeCharacter", event.target.value)}>
                          <option style={optionStyle} value="">Unspecified</option>
                          {POLITICAL_REGIME_CHARACTERS.map((value) => <option key={value} style={optionStyle} value={value}>{representationLabel(value)}</option>)}
                        </select>
                      </div>
                      {renderInput("Government approval / 100", "approval", { type: "number", min: "0", max: "100", step: "0.1" })}
                      {renderInput("Political stability / 100", "politicalStability", { type: "number", min: "0", max: "100", step: "0.1" })}
                      {renderInput("Public system label", "politicalSystemLabel")}
                    </div>
                    <div style={{ marginTop: "0.55rem" }}>{renderTextarea("Political-system notes", "politicalSystemNotes")}</div>
                  </details>

                  <details style={sectionStyle} data-politics-section={designer?"strategy":undefined} hidden={designer&&section!=="strategy"} open={designer?true:undefined}>
                    <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Strategic outlook</summary>
                    <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.64rem", lineHeight: 1.45, marginTop: "0.35rem" }}>One item per line. These are canonical causal inputs, not flavor text.</div>
                    <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(16rem, 1fr))", marginTop: "0.65rem" }}>
                      {renderTextarea("Goals", "goalsText", "One goal per line")}
                      {renderTextarea("Fears", "fearsText", "One fear per line")}
                      {renderTextarea("Ambitions", "ambitionsText", "One ambition per line")}
                      {renderTextarea("Domestic pressure notes", "domesticPressuresText", "One pressure per line")}
                    </div>
                  </details>

                  <details style={sectionStyle} data-politics-section={designer?"parties":undefined} hidden={designer&&section!=="parties"} open={designer?true:undefined}>
                    <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Parties / political entities ({draft.parties?.length || 0})</summary>
                    <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.63rem", lineHeight: 1.45, marginTop: "0.35rem" }}>Party roles update the government's actual party IDs. Support (%) and legislature seats are separate measures; blank seats mean unknown, while 0 means no seats.</div>
                    <div role={composition.error ? "alert" : "status"} style={{ color: composition.error ? "#fca5a5" : "var(--oh-grey-muted)", fontSize: "0.67rem", lineHeight: 1.5, marginTop: "0.4rem" }}>
                      {composition.error || (
                        <>
                          {composition.totalSeats === null
                            ? "Legislature size not specified."
                            : `Seats assigned: ${composition.assignedSeats} / ${composition.totalSeats}. Unlisted or unassigned: ${composition.unlistedSeats}.`}
                          {" "}
                          {draft.parties?.some((party) => party.supportPercent !== "" && party.supportPercent != null)
                            ? `Named party support: ${composition.mappedSupport}% (remaining ${composition.otherSupport}% not individually mapped).`
                            : "Party support not yet specified."}
                        </>
                      )}
                    </div>
                    <div style={{ display: "grid", gap: "0.5rem", marginTop: "0.6rem" }}>
                      {(draft.parties || []).map((party, index) => (
                        <details key={party._editorKey || `party-row-${index}`} style={{ background: "var(--oh-grey-surface)", border: "1px solid var(--oh-grey-border)", borderRadius: "10px", padding: "0.55rem" }}>
                          <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 800 }}>{party.name || `Political entity ${index + 1}`}{party.ruling ? " · Government" : party.coalition ? " · Coalition" : ""}</summary>
                          <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))", marginTop: "0.6rem" }}>
                            {[["Name", "name"], ["Short name", "shortName"], ["Native name", "nameNative"], ["Native abbreviation", "shortNameNative"], ["Leader", "leader"], ["Ideology", "ideology"], ["Political position", "politicalPosition"], ["Founded", "founded"], ["Party colour (hex)", "color"], ["Influence label", "influenceLabel"]].map(([label, field]) => <div key={field}><label style={labelStyle}>{label}</label><input style={inputStyle} value={party[field] ?? ""} onChange={(event) => editParty(index, field, event.target.value)} /></div>)}
                            <div>
                              <label style={labelStyle}>Party role</label>
                              <select style={inputStyle} value={party.ruling ? "governing" : party.coalition ? "coalition" : party.role || "opposition"} onChange={(event) => editParty(index, "role", event.target.value)}>
                                {Object.entries(PARTY_ROLE_LABELS).map(([role, label]) => <option key={role} style={optionStyle} value={role}>{label}</option>)}
                              </select>
                            </div>
                            <div><label style={labelStyle}>Seats held</label><input type="number" min="0" max="100000" step="1" style={inputStyle} value={party.seats ?? ""} onChange={(event) => editParty(index, "seats", event.target.value)} /></div>
                            <div><label style={labelStyle}>Support (%)</label><input type="number" min="0" max="100" step="0.1" style={inputStyle} value={party.supportPercent ?? ""} onChange={(event) => editParty(index, "supportPercent", event.target.value)} /></div>
                            <div><label style={labelStyle}>Influence (%)</label><input type="number" min="0" max="100" step="0.1" style={inputStyle} value={party.influencePercent ?? ""} onChange={(event) => editParty(index, "influencePercent", event.target.value)} /></div>
                          </div>
                          <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(16rem, 1fr))", marginTop: "0.55rem" }}>
                            <div><label style={labelStyle}>Public description</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={party.publicDescription ?? ""} onChange={(event) => editParty(index, "publicDescription", event.target.value)} /></div>
                            <div><label style={labelStyle}>Public priorities · one per line</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={party.publicPrioritiesText ?? ""} onChange={(event) => editParty(index, "publicPrioritiesText", event.target.value)} /></div>
                            <div><label style={labelStyle}>Foreign-policy outlook · one per line</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={party.publicForeignPolicyText ?? ""} onChange={(event) => editParty(index, "publicForeignPolicyText", event.target.value)} /></div>
                          </div>
                          <details style={{ marginTop: "0.55rem" }}>
                            <summary style={{ color: "var(--oh-grey-muted)", cursor: "pointer", fontSize: "0.65rem", fontWeight: 750 }}>Advanced identity</summary>
                            <div style={{ marginTop: "0.45rem" }}><label style={labelStyle}>Stable party ID</label><input style={inputStyle} value={party.id ?? ""} onChange={(event) => editParty(index, "id", event.target.value)} /></div>
                          </details>
                          <button onClick={() => removeParty(index)} style={{ ...buttonStyle, color: "#fca5a5", marginTop: "0.55rem" }} type="button">Remove political entity</button>
                        </details>
                      ))}
                    </div>
                    <button onClick={addParty} style={{ ...buttonStyle, marginTop: "0.6rem" }} type="button">+ Add political entity</button>
                  </details>

                  <details style={sectionStyle} data-politics-section={designer?"blocs":undefined} hidden={designer&&section!=="blocs"} open={designer?true:undefined}>
                    <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Power blocs / non-party actors ({draft.powerBlocs?.length || 0})</summary>
                    <div style={{ display: "grid", gap: "0.5rem", marginTop: "0.6rem" }}>
                      {(draft.powerBlocs || []).map((bloc, index) => (
                        <details key={bloc._editorKey || `bloc-row-${index}`} style={{ background: "var(--oh-grey-surface)", border: "1px solid var(--oh-grey-border)", borderRadius: "10px", padding: "0.55rem" }}>
                          <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 800 }}>{bloc.name || `Power bloc ${index + 1}`}</summary>
                          <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))", marginTop: "0.6rem" }}>
                            {[["Name", "name"], ["Short name", "shortName"], ["Kind", "kind"], ["Status", "status"], ["Leader", "leader"], ["Ideology", "ideology"], ["Influence label", "influenceLabel"]].map(([label, field]) => <div key={field}><label style={labelStyle}>{label}</label><input style={inputStyle} value={bloc[field] ?? ""} onChange={(event) => editBloc(index, field, event.target.value)} /></div>)}
                            <div><label style={labelStyle}>Influence (%)</label><input type="number" min="0" max="100" step="0.1" style={inputStyle} value={bloc.influencePercent ?? ""} onChange={(event) => editBloc(index, "influencePercent", event.target.value)} /></div>
                          </div>
                          <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(16rem, 1fr))", marginTop: "0.55rem" }}>
                            <div><label style={labelStyle}>Public description</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={bloc.publicDescription ?? ""} onChange={(event) => editBloc(index, "publicDescription", event.target.value)} /></div>
                            <div><label style={labelStyle}>Public priorities · one per line</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={bloc.publicPrioritiesText ?? ""} onChange={(event) => editBloc(index, "publicPrioritiesText", event.target.value)} /></div>
                            <div><label style={labelStyle}>Foreign-policy outlook · one per line</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={bloc.publicForeignPolicyText ?? ""} onChange={(event) => editBloc(index, "publicForeignPolicyText", event.target.value)} /></div>
                          </div>
                          <details style={{ marginTop: "0.55rem" }}>
                            <summary style={{ color: "var(--oh-grey-muted)", cursor: "pointer", fontSize: "0.65rem", fontWeight: 750 }}>Advanced identity</summary>
                            <div style={{ marginTop: "0.45rem" }}><label style={labelStyle}>Stable bloc ID</label><input style={inputStyle} value={bloc.id ?? ""} onChange={(event) => editBloc(index, "id", event.target.value)} /></div>
                          </details>
                          <button onClick={() => removeBloc(index)} style={{ ...buttonStyle, color: "#fca5a5", marginTop: "0.55rem" }} type="button">Remove power bloc</button>
                        </details>
                      ))}
                    </div>
                    <button onClick={addBloc} style={{ ...buttonStyle, marginTop: "0.6rem" }} type="button">+ Add power bloc</button>
                  </details>

                  <details data-political-trait-catalog="true" style={sectionStyle} data-politics-section={designer?"traits":undefined} hidden={designer&&section!=="traits"} open={designer?true:undefined}>
                    <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Political traits · full supported catalog ({POLITICAL_TRAIT_REGISTRY.length})</summary>
                    <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.64rem", lineHeight: 1.45, marginTop: "0.35rem" }}>Every supported trait is shown. Blank means <strong>not specified</strong>, not 0. Values run from 0 to 100.</div>
                    <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(13.5rem, 1fr))", marginTop: "0.65rem" }}>
                      {POLITICAL_TRAIT_REGISTRY.map((trait) => {
                        const rawValue = draft.traitValues?.[trait.key] ?? "";
                        const isSet = rawValue !== "" && rawValue !== null && rawValue !== undefined;
                        return (
                          <div key={trait.key} style={{ background: "var(--oh-grey-surface)", border: "1px solid var(--oh-grey-border)", borderRadius: "10px", padding: "0.55rem" }}>
                            <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                              <label style={{ ...labelStyle, margin: 0 }}>{trait.label}</label>
                              <span style={{ color: isSet ? "#86efac" : "var(--oh-grey-muted)", fontSize: "0.54rem", fontWeight: 900, textTransform: "uppercase" }}>{isSet ? "set" : "unset"}</span>
                            </div>
                            <div style={{ alignItems: "center", display: "grid", gap: "0.45rem", gridTemplateColumns: "minmax(0, 1fr) 4.6rem", marginTop: "0.35rem" }}>
                              <input aria-label={`${trait.label} slider`} max={trait.max} min={trait.min} step="0.1" style={{ accentColor: "var(--oh-ui-accent, var(--oh-grey-text))", width: "100%" }} type="range" value={isSet ? rawValue : trait.min} onChange={(event) => editTrait(trait.key, event.target.value)} />
                              <input aria-label={`${trait.label} value`} max={trait.max} min={trait.min} placeholder="unset" step="0.1" style={inputStyle} type="number" value={rawValue} onChange={(event) => editTrait(trait.key, event.target.value)} />
                            </div>
                            <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.57rem", lineHeight: 1.35, marginTop: "0.32rem" }}>{trait.description}</div>
                            <code style={{ color: "var(--oh-grey-muted)", display: "block", fontSize: "0.54rem", marginTop: "0.28rem" }}>{trait.key}</code>
                          </div>
                        );
                      })}
                    </div>
                  </details>

                  <details data-political-structured-json="true" style={sectionStyle} data-politics-section={designer?"advanced":undefined} hidden={designer&&section!=="advanced"} open={designer?true:undefined}>
                    <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Advanced structured traits & perceptions</summary>
                    <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.64rem", lineHeight: 1.45, marginTop: "0.35rem" }}>Raw JSON remains available for legacy or extension traits and structured perceptions. Registered traits stay synchronized with the controls above while this JSON is valid.</div>
                    <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(20rem, 1fr))", marginTop: "0.65rem" }}>
                      <div><label style={labelStyle}>Traits JSON</label><textarea rows={12} spellCheck={false} style={{ ...inputStyle, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "0.66rem", lineHeight: 1.42, resize: "vertical" }} value={draft.traitsJson ?? "{}"} onChange={(event) => editTraitsJson(event.target.value)} /></div>
                      <div><label style={labelStyle}>Perceptions JSON</label><textarea rows={12} spellCheck={false} style={{ ...inputStyle, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "0.66rem", lineHeight: 1.42, resize: "vertical" }} value={draft.perceptionsJson ?? "{}"} onChange={(event) => edit("perceptionsJson", event.target.value)} /></div>
                    </div>
                  </details>

                  <details data-political-debug="true" style={sectionStyle} data-politics-section={designer?"advanced":undefined} hidden={designer&&section!=="advanced"} open={designer?true:undefined}>
                    <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Advanced saved state · read-only</summary>
                    <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.64rem", lineHeight: 1.45, marginTop: "0.35rem" }}>This shows exactly what the scenario currently stores. Values calculated by the game are read-only here.</div>
                    <div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))", marginTop: "0.65rem" }}>
                      <div><label style={labelStyle}>Decision authority · derived</label><pre style={{ ...inputStyle, maxHeight: "13rem", overflow: "auto", whiteSpace: "pre-wrap" }}>{JSON.stringify(debugSnapshot?.decisionAuthority ?? null, null, 2)}</pre></div>
                      <div><label style={labelStyle}>Behavioral disposition · derived now</label><pre style={{ ...inputStyle, maxHeight: "13rem", overflow: "auto", whiteSpace: "pre-wrap" }}>{JSON.stringify(debugSnapshot?.derivedDisposition ?? null, null, 2)}</pre></div>
                    </div>
                    <div style={{ marginTop: "0.55rem" }}><label style={labelStyle}>Full saved Political World JSON</label><pre style={{ ...inputStyle, maxHeight: "22rem", overflow: "auto", whiteSpace: "pre-wrap" }}>{JSON.stringify(debugSnapshot?.actor ?? null, null, 2)}</pre></div>
                  </details>
                </fieldset>}
              </>
            )}
          </main>
          {designer&&<aside className="oh-politics-inspector">
            <header className="oh-politics-pane-header"><strong>Political World</strong>{dirty&&<small className="oh-pwp-dirty-notice">Unsaved changes</small>}</header>
            {selectedKey&&<><div className="oh-politics-inspector-scroll"><div className="oh-politics-identity"><PoliticsFlag url={flagFor(selectedKey)} large/><strong data-no-translate>{actorLabel(world,selectedKey)}</strong><small data-no-translate>{selectedKey}</small></div>
            <PoliticsMeter label="Government approval / 100" value={draft.approval}/>
            <PoliticsMeter label="Political stability / 100" value={draft.politicalStability}/>
            <section className="oh-politics-block"><strong>Legislature</strong>
              {composition.error?<p role="alert">{composition.error}</p>:<><PoliticsFacts items={[["Legislature seats",composition.totalSeats],["Seats held",composition.assignedSeats]]}/>
              {composition.totalSeats>0&&composition.unlistedSeats>=0&&<div className="oh-politics-seat-bar" aria-hidden="true">{(draft.parties??[]).filter(p=>p.seats!==""&&Number(p.seats)>0).map((p,i)=><i key={i} style={{flex:Number(p.seats),background:/^#[0-9a-f]{6}$/i.test(p.color??"")?p.color:"var(--oh-ui-accent)"}}/>)}{composition.unlistedSeats>0&&<i style={{flex:composition.unlistedSeats,background:"var(--oh-grey-border)"}}/>}</div>}</>}
              <PoliticsFacts items={[["Political parties",draft.parties?.length??0],["Power blocs",draft.powerBlocs?.length??0]]}/>
            </section>
            <section className="oh-politics-block"><button className="oh-ad-back" type="button" disabled={blocked} onClick={()=>onOpenDiplomacy?.(selectedKey)}>Diplomacy <span aria-hidden="true">&#8594;</span></button><button className="oh-ad-back" type="button" disabled={blocked} onClick={onOpenInstitutions}>Institutions <span aria-hidden="true">&#8594;</span></button></section>
            </div><div className="oh-politics-save">{actions}</div></>}
          </aside>}
        </div>
  );
  const manager = !designer && managerOpen && typeof document !== "undefined" ? createPortal(
    <div
      aria-label="Political World authoring manager"
      aria-modal="true"
      role="dialog"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeManager();
      }}
      style={{ alignItems: "center", background: "rgba(6,6,7,0.8)", backdropFilter: "blur(14px)", display: "flex", inset: 0, justifyContent: "center", padding: "clamp(0.5rem, 1.8vw, 1.2rem)", position: "fixed", zIndex: 2147483200 }}
    >
      <div style={{ ...authoringShellStyle }}>
        <header style={authoringHeaderStyle}>
          <div style={{ minWidth: 0 }}>
            <div style={authoringEyebrowStyle}>Scenario authoring</div>
            <div style={authoringHeadingStyle}>Political World</div>
            <div style={authoringSubheadingStyle}>{actorCount} Political World profile{actorCount === 1 ? "" : "s"} · {rows.length} scenario polities</div>
          </div>
          <button aria-label="Close Political World manager" className="oh-tap" onClick={closeManager} style={authoringCloseStyle} type="button">×</button>
        </header>

        {layout}
      </div>
    </div>,
    document.body,
  ) : null;

  if(designer)return <>{layout}{pendingNavigation&&<dialog ref={navigationDialog} className="oh-pwp-navigation-dialog" aria-label="Unsaved changes" onCancel={e=>{e.preventDefault();if(!blocked)setPendingNavigation(null);}} onKeyDown={e=>e.stopPropagation()}>
    <h2>Unsaved changes</h2><strong data-no-translate>{actorLabel(world,selectedKey)}</strong>
    <p>Save your changes before leaving this political profile?</p>
    {message&&!messageIsSuccess&&<p role="alert">{message}</p>}
    <div className="oh-pwp-save-actions"><button type="button" className="oh-pwp-save-primary" disabled={blocked} onClick={()=>finishNavigation(true)}>Save and continue</button><button type="button" className="oh-pwp-delete-profile" disabled={blocked} onClick={()=>finishNavigation(false)}>Discard and continue</button><button type="button" disabled={blocked} autoFocus onClick={()=>setPendingNavigation(null)}>Keep editing</button></div>
  </dialog>}</>;
  return (
    <div style={panelStyle}>
      <div style={authoringCardRow}>
        <div style={authoringCardCopy}>
          <div style={authoringTitleStyle}>Manual Political World authoring</div>
          <div style={authoringDescriptionStyle}>Set each country's starting Political World: government, leaders, parties, blocs, strategy, perceptions and political traits.</div>
          <div style={authoringMetaStyle}>{actorCount} actor{actorCount === 1 ? "" : "s"} configured across {rows.length} scenario polities.</div>
        </div>
        <button onClick={() => setManagerOpen(true)} style={{ ...buttonStyle, background: "var(--oh-grey-raised)", borderColor: "var(--oh-grey-border-strong)", flex: "0 0 auto" }} type="button">Manage Political World</button>
      </div>
      {manager}
    </div>
  );
}
