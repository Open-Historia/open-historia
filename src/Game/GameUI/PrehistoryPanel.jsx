/*! Open Historia — the Workshop's Pre-history tab © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// A scenario's events before round one (runtime/scenarioPrehistory.js), kept
// with the scenario so a new game opens with them and asks no model: written
// here by hand — a date, a title, a description, and what else an event can
// carry — or generated from a prompt (AI/gameplay.js
// generateScenarioPrehistory) and then edited like any other. A generation also
// writes the Day-one facts, the wars, relations and agreements already true on
// the start date, listed below the events. Saved on its own, like the
// institutions (InstitutionAuthoringPanel.jsx), with its own Save.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { startingHistoryDraftState } from "./designerWorldContext.js";
import { normalizeFeatureSettings } from "../../runtime/gameFeatures.js";
import { confirmDialog } from "../../runtime/uiDialog.js";

import { downloadScenarioJsonAsset, saveScenario } from "../../runtime/library.js";
import { useTouchPrimary } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { EVENT_TAG_ENUM } from "../../runtime/eventTags.js";
import {
  emptyScenarioPrehistory,
  countPrehistoryUpdates,
  newPrehistoryEventId,
  normalizeScenarioPrehistory,
  PREHISTORY_IMPORTANCE,
  PREHISTORY_KINDS,
  MAX_PREHISTORY_EVENTS,
  prehistoryProblems,
  prehistoryUpdateRows,
  withoutPrehistoryUpdate,
} from "../../runtime/scenarioPrehistory.js";
import { generateScenarioPrehistory } from "../AI/gameplayLazy.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { collectScenarioPoliticalPolities } from "../../runtime/scenarioPolities.js";
import {
  AUTHORABLE_DAY_ONE_KINDS,
  MAX_SEMANTIC_DAY_ONE_FACTS,
  changeManualAccessReciprocal,
  changeManualAgreementType,
  dayOneEditorProblems,
  resolveDayOneRelationConflict,
  insertManualDayOneFact,
  updateDayOneFact,
} from "../../runtime/scenarioPrehistoryDayOne.js";
import DayOneFactEditor from "./DayOneFactEditor.jsx";
import {sortTimelineRows,groupTimelineRows} from "./worldTimeline.js";
import {filterHistoryRecords} from "./historyRecordFilters.js";
import {hasPendingScenarioDiplomacy,reviewScenarioDiplomacy,reviewScenarioDiplomacyDraft} from "../../runtime/scenarioDiplomacyReview.js";
import {buildPolityIdentityIndex} from "../../runtime/polityIdentity.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {
  scenarioCanonicalAgreements, sameScenarioCanonicalAgreements,
  editScenarioCanonicalAgreement, changeScenarioCanonicalAgreementType,
  changeScenarioCanonicalAccessReciprocal, removeScenarioCanonicalAgreement,
  validateScenarioCanonicalAgreementEdits,
} from "../../runtime/scenarioCanonicalAgreements.js";

const buttonStyle = {
  alignItems: "center",
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "9px",
  color: "rgba(246,246,248,0.92)",
  cursor: "pointer",
  display: "inline-flex",
  fontSize: "0.76rem",
  fontWeight: 700,
  gap: "0.35rem",
  justifyContent: "center",
  minHeight: "2rem",
  padding: "0 0.8rem",
};
const primaryButtonStyle = { ...buttonStyle, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.4)", color: "#e0f6fe" };
const inputStyle = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: "10px",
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
const sectionStyle = { background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 14, marginTop: "0.8rem", padding: "0.75rem" };
const sectionTitleStyle = { color: "rgba(255,255,255,0.78)", fontSize: "0.66rem", fontWeight: 800, letterSpacing: "0.06em", marginBottom: "0.5rem", textTransform: "uppercase" };
const choiceStyle = (active) => ({
  ...buttonStyle,
  background: active ? "rgba(0,0,0,0.42)" : "rgba(255,255,255,0.04)",
  borderColor: active ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.08)",
  color: active ? "#f4f4f5" : "rgba(255,255,255,0.7)",
  fontSize: "0.7rem",
  minHeight: "1.8rem",
  padding: "0 0.6rem",
});

// On a touch screen .oh-tap / .oh-tap-row (styles.css) make a control a
// finger's 44 px, which an inline minHeight would beat.
const touchFit = (style, touch) => (touch ? { ...style, minHeight: undefined } : style);

// Drawn, not typed: an arrow character comes out as a coloured emoji on some
// systems.
const Chevron = ({ up }) => (
  <svg aria-hidden="true" height="12" viewBox="0 0 12 12" width="12">
    <path d={up ? "M2 8 L6 4 L10 8" : "M2 4 L6 8 L10 4"} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
  </svg>
);

const startDateOf = (details) => String(details?.data?.game?.startDate || details?.data?.game?.gameDate || "").trim();
const recordOf = (details) => normalizeScenarioPrehistory(details?.data?.world?.prehistory, { draft: true });
const sameRecord = (a, b) => JSON.stringify(normalizeScenarioPrehistory(a, { draft: true })) === JSON.stringify(normalizeScenarioPrehistory(b, { draft: true }));

const ProblemLine = ({ problem, startDate }) => {
  const text = problem === "title"
    ? "Give this event a title."
    : problem === "date"
      ? "Give this event a date as YYYY-MM-DD; a negative year is BC."
      : `This event must come before the start date, ${(formatGameDateReadable(startDate) || startDate)}.`;
  return <div style={{ color: "#fca5a5", fontSize: "0.68rem", lineHeight: 1.45 }}>{text}</div>;
};

const DayOneRow = ({ row, onRemove, touch }) => {
  const sideA = row.sideA.join(", ");
  const sideB = row.sideB.join(", ");
  const title = row.title;
  const score = row.detail;
  // A lifecycle record is worded by its family; a semantic fact, whose family
  // is the one list they all share, by its own kind.
  const shape = row.family === "canonicalUpdates"
    ? ({ war: "warUpdates", relation: "relationUpdates", agreement: "agreementUpdates", puppet: "puppetUpdates" }[row.kind] ?? "storylineUpdates")
    : row.family;
  const line = shape === "warUpdates"
    ? `War: ${sideA} against ${sideB}`
    : shape === "relationUpdates"
      ? `Relations between ${sideA} and ${sideB}: ${score}`
      : shape === "agreementUpdates"
        ? `Agreement: ${title} (${sideA})`
        : shape === "puppetUpdates"
          ? `Subordination: ${sideA} over ${sideB}`
          : `Ongoing storyline: ${title}`;
  return (
    <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between", padding: "0.3rem 0" }}>
      <div style={{ color: "rgba(255,255,255,0.82)", fontSize: "0.74rem", lineHeight: 1.45, minWidth: 0, overflowWrap: "anywhere" }}>{line}</div>
      <button className="oh-tap" onClick={onRemove} style={touchFit({ ...buttonStyle, flex: "0 0 auto", fontSize: "0.68rem", minHeight: "1.7rem" }, touch)} type="button">Remove</button>
    </div>
  );
};

const EventCard = ({ designer=false, event, index, count, problems, startDate, onChange, onMove, onRemove, isMobile, touch }) => {
  const edit = (field, value) => onChange({ ...event, [field]: value });
  const editQuote = (field, value) => onChange({ ...event, quote: { ...(event.quote ?? {}), [field]: value } });
  const toggleTag = (tag) => {
    const tags = event.tags.includes(tag) ? event.tags.filter((entry) => entry !== tag) : [...event.tags, tag].slice(0, 3);
    onChange({ ...event, tags });
  };
  return (
    <div style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${problems.length ? "rgba(248,113,113,0.35)" : "rgba(255,255,255,0.08)"}`, borderRadius: 12, display: "grid", gap: "0.55rem", padding: "0.65rem" }}>
      {/* Side by side while there is room for both, stacked when there is not. */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem" }}>
        <div style={{ flex: "1 1 8.5rem", maxWidth: isMobile ? "none" : "12rem" }}>
          <label style={labelStyle}>Date</label>
          <input onChange={(e) => edit("date", e.target.value)} placeholder="YYYY-MM-DD" style={inputStyle} value={event.date} />
        </div>
        <div style={{ flex: "3 1 14rem", minWidth: 0 }}>
          <label style={labelStyle}>Title</label>
          <input onChange={(e) => edit("title", e.target.value)} placeholder="Exact event title" style={inputStyle} value={event.title} />
        </div>
      </div>
      <div>
        <label style={labelStyle}>Description</label>
        <textarea onChange={(e) => edit("description", e.target.value)} placeholder="What canonically happened?" rows={designer?10:3} style={{ ...inputStyle, lineHeight: 1.45, resize: "vertical" }} value={event.description} />
      </div>
      <details>
        <summary className="oh-tap-row" style={{ color: "rgba(255,255,255,0.72)", cursor: "pointer", fontSize: "0.7rem", fontWeight: 750 }}>Advanced event metadata</summary>
        <div style={{ display: "grid", gap: "0.55rem", marginTop: "0.5rem" }}>
          <div>
            <span style={labelStyle}>Importance</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
              {PREHISTORY_IMPORTANCE.map((value) => (
                <button className="oh-tap" key={value} onClick={() => edit("importance", value)} style={touchFit(choiceStyle(event.importance === value), touch)} type="button">{value}</button>
              ))}
            </div>
          </div>
          <div>
            <span style={labelStyle}>Kind</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
              {PREHISTORY_KINDS.map((value) => (
                <button className="oh-tap" key={value} onClick={() => edit("kind", value)} style={touchFit(choiceStyle(event.kind === value), touch)} type="button">{value}</button>
              ))}
            </div>
          </div>
          <div>
            <span style={labelStyle}>Categories</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
              {EVENT_TAG_ENUM.map((tag) => (
                <button className="oh-tap" key={tag} onClick={() => toggleTag(tag)} style={touchFit(choiceStyle(event.tags.includes(tag)), touch)} type="button">{tag}</button>
              ))}
            </div>
          </div>
          <label className="oh-tap-row" style={{ alignItems: "center", cursor: "pointer", display: "flex", fontSize: "0.72rem", gap: "0.4rem" }}>
            <input checked={Boolean(event.notable)} onChange={(e) => edit("notable", e.target.checked)} type="checkbox" />
            Notable
          </label>
          <div>
            <label style={labelStyle}>Quote text</label>
            <textarea onChange={(e) => editQuote("text", e.target.value)} placeholder="Quotation text without surrounding quotation marks" rows={2} style={{ ...inputStyle, lineHeight: 1.45, resize: "vertical" }} value={event.quote?.text ?? ""} />
          </div>
          <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "1fr 1fr" }}>
            <div>
              <label style={labelStyle}>Speaker</label>
              <input onChange={(e) => editQuote("speaker", e.target.value)} placeholder="Optional attribution" style={inputStyle} value={event.quote?.speaker ?? ""} />
            </div>
            <div>
              <label style={labelStyle}>Role / title</label>
              <input onChange={(e) => editQuote("role", e.target.value)} placeholder="Optional office or role" style={inputStyle} value={event.quote?.role ?? ""} />
            </div>
          </div>
        </div>
      </details>
      {problems.map((problem) => <ProblemLine key={problem} problem={problem} startDate={startDate} />)}
      {!designer&&<div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", justifyContent: "flex-end" }}>
        <button aria-label="Move up" className="oh-tap" disabled={index === 0} onClick={() => onMove(-1)} style={touchFit({ ...buttonStyle, opacity: index === 0 ? 0.4 : 1 }, touch)} type="button"><Chevron up /></button>
        <button aria-label="Move down" className="oh-tap" disabled={index === count - 1} onClick={() => onMove(1)} style={touchFit({ ...buttonStyle, opacity: index === count - 1 ? 0.4 : 1 }, touch)} type="button"><Chevron /></button>
        <button className="oh-tap" onClick={onRemove} style={touchFit(buttonStyle, touch)} type="button">Remove</button>
      </div>}
    </div>
  );
};

const PrehistoryPanel = ({ details, onDetailsChange, onDomainState, parentBusy = false, designer = false, agreementsOnly=false }) => {
  const isMobile = useIsMobile();
  const touch = useTouchPrimary();
  const scenarioId = details?.scenario?.id ?? "";
  const startDate = startDateOf(details);
  const saved = useMemo(() => recordOf(details), [details]);
  const [draft, setDraft] = useState(() => saved ?? emptyScenarioPrehistory());
  const [canonicalDraft, setCanonicalDraft] = useState(() => scenarioCanonicalAgreements(details?.data?.world));
  const [verifiedWorldProblems,setVerifiedWorldProblems]=useState(null);
  const [historyView,setHistoryView]=useState(agreementsOnly?"agreements":"events");
  const [selectedEventId,setSelectedEventId]=useState("");
  const [selectedFactKey,setSelectedFactKey]=useState("");
  const [search,setSearch]=useState("");
  const [factFilter,setFactFilter]=useState("all");
  const [recordSearch,setRecordSearch]=useState("");
  const recordsCentreRef=useRef(null);
  useLayoutEffect(()=>{
    if(designer&&(historyView==="facts"||historyView==="agreements")&&recordsCentreRef.current)recordsCentreRef.current.scrollTop=0;
  },[designer,historyView,factFilter,recordSearch]);
  useLayoutEffect(()=>{
    if(!designer||!selectedFactKey||(historyView!=="facts"&&historyView!=="agreements"))return;
    const list=recordsCentreRef.current,item=list?.querySelector('.oh-history-record-group button[aria-pressed="true"]');
    if(!item||list.scrollHeight<=list.clientHeight)return;
    const view=list.getBoundingClientRect(),row=item.getBoundingClientRect();
    if(row.top<view.top||row.bottom>view.bottom)list.scrollTop+=row.top-view.top-(view.height-row.height)/2;
  },[designer,historyView,selectedFactKey]);
  const eventListRef=useRef(null);
  useLayoutEffect(()=>{
    if(!designer||historyView!=="events")return;
    const list=eventListRef.current,item=list?.querySelector('button[aria-pressed="true"]');
    if(!item)return;
    const view=list.getBoundingClientRect(),row=item.getBoundingClientRect();
    if(row.top<view.top||row.bottom>view.bottom)list.scrollTop+=row.top-view.top-(view.height-row.height)/2;
  },[designer,historyView,selectedEventId,draft.events,search]);
  const [flagAsset,setFlagAsset]=useState({id:null,flags:{}});
  useEffect(()=>{
    if(!designer||!scenarioId)return;
    let live=true;
    downloadScenarioJsonAsset(scenarioId,"flags").then(flags=>{if(live)setFlagAsset({id:scenarioId,flags:flags??{}});}).catch(()=>{if(live)setFlagAsset({id:scenarioId,flags:{}});});
    return()=>{live=false;};
  },[designer,scenarioId]);
  const [prompt, setPrompt] = useState(() => saved?.prompt ?? "");
  const [busy, setBusy] = useState(false);
  const blocked=busy||parentBusy;
  const [generating, setGenerating] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [diplomacyReview,setDiplomacyReview]=useState(null);
  const abortRef = useRef(null);
  const operationRef = useRef(null);
  // A late save or generation result must not adopt details into a different
  // scenario or an unmounted editor. A running save itself is not cancellable.
  useEffect(()=>()=>{operationRef.current=null;abortRef.current?.abort();},[scenarioId]);

  // Another scenario opened in the drawer: start from its record.
  useEffect(() => {
    setDraft(recordOf(details) ?? emptyScenarioPrehistory());
    setCanonicalDraft(scenarioCanonicalAgreements(details?.data?.world));
    setPrompt(recordOf(details)?.prompt ?? "");
    setMessage("");
    setError("");
    setBusy(false);
    setGenerating(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenarioId]);

  const briefing = String(details?.data?.world?.startingTimelineText ?? "").trim();
  const automaticHistory=normalizeFeatureSettings(details?.scenario?.features).pregameHistory.enabled;
  // A scenario with no record yet but a briefing may save an empty one on
  // purpose: its games then open with no backstory rather than asking for one.
  const changed = !sameRecord({ ...draft, prompt }, saved ?? emptyScenarioPrehistory());
  const problems = useMemo(() => prehistoryProblems(draft, { startDate }), [draft, startDate]);
  const problemsById = useMemo(() => {
    const map = new Map();
    for (const entry of problems) map.set(entry.id, [...(map.get(entry.id) ?? []), entry.problem]);
    return map;
  }, [problems]);
  const dayOne = useMemo(() => prehistoryUpdateRows(draft), [draft]);
  const world = useMemo(() => details?.data?.world || {}, [details?.data?.world]);
  const identityIndex=useMemo(()=>buildPolityIdentityIndex(world),[world]);
  const savedCanonical = useMemo(() => scenarioCanonicalAgreements(world), [world]);
  const canonicalDirty = !sameScenarioCanonicalAgreements(canonicalDraft, savedCanonical);
  const canonicalValidation = useMemo(() => validateScenarioCanonicalAgreementEdits({
    original: savedCanonical, draft: canonicalDraft, world, prehistory: draft, startDate,
  }), [savedCanonical, canonicalDraft, world, draft, startDate]);
  const canonicalProblems = canonicalDirty ? canonicalValidation.errors : [];
  const domainState = startingHistoryDraftState({changed,canonicalDirty,saved,briefing:agreementsOnly?"":briefing,busy});
  const dirty = domainState.canSave;
  const pendingDiplomacy=hasPendingScenarioDiplomacy(world.prehistory);
  const stagedDiplomacy=hasPendingScenarioDiplomacy(draft);
  const activeReview=diplomacyReview?.details===details&&diplomacyReview.draft===draft&&
    diplomacyReview.canonicalDraft===canonicalDraft&&diplomacyReview.prompt===prompt?diplomacyReview:null;
  useLayoutEffect(()=>{onDomainState?.({busy,dirty:domainState.dirty});},[onDomainState,busy,domainState.dirty]);
  useLayoutEffect(()=>()=>onDomainState?.({busy:false,dirty:false}),[onDomainState]);
  const polities = useMemo(() => collectScenarioPoliticalPolities(world)
    .map((entry) => entry.polityKey), [world]);
  const dayOneProblems = useMemo(() => dayOneEditorProblems(draft, { startDate }), [draft, startDate]);
  const activeWorldProblems=verifiedWorldProblems?.draft===draft && verifiedWorldProblems.world===world && verifiedWorldProblems.canonicalDraft===canonicalDraft ? verifiedWorldProblems.problems : null;
  const dayOneProblemsByKey = useMemo(() => {
    const map = new Map();
    for (const entry of [...dayOneProblems,...(activeWorldProblems||[])]) {
      const key = String(entry.family) + ":" + String(entry.index);
      map.set(key, [...(map.get(key) || []), entry.problem]);
    }
    return map;
  }, [dayOneProblems,activeWorldProblems]);
  const eventCount = draft.events.length;

  const setEvents = (events) => setDraft((current) => ({ ...current, events }));
  const addEvent = () => {
    const event={ id: newPrehistoryEventId(), date: "", title: "", description: "", importance: "minor", kind: "world", tags: [] };
    setEvents([...draft.events,event]);
    if(designer){setSelectedEventId(event.id);setHistoryView("events");setSearch("");}
  };
  const changeEvent = (index, next) => setEvents(draft.events.map((event, at) => (at === index ? next : event)));
  const moveEvent = (index, step) => {
    const target = index + step;
    if (target < 0 || target >= draft.events.length) return;
    const events = [...draft.events];
    [events[index], events[target]] = [events[target], events[index]];
    setEvents(events);
  };
  const removeEvent = (index) => setEvents(draft.events.filter((_, at) => at !== index));
  const addDayOne = (kind) => {
    try {
      setDraft((current) => insertManualDayOneFact(current, kind));
      setError("");
      setMessage("");
    } catch (nextError) {
      setError(nextError?.message || String(nextError));
    }
  };
  const editDayOne = (family, index, patch) => {
    if(designer)setSelectedFactKey([family,index].join(":"));
    setDraft((current) => updateDayOneFact(current, family, index, patch));
    setError("");
    setMessage("");
  };
  const changeAgreementType = (index, type) => {
    if(designer)setSelectedFactKey(["canonicalUpdates",index].join(":"));
    setDraft((current) => changeManualAgreementType(current, index, type));
    setError("");
  };
  const changeAccessReciprocal = (index, reciprocal) => {
    if(designer)setSelectedFactKey(["canonicalUpdates",index].join(":"));
    setDraft((current) => changeManualAccessReciprocal(current, index, reciprocal));
    setError("");
  };
  const removeDayOne = (family, index) => {
    setDraft((current) => withoutPrehistoryUpdate(current, family, index));
    setSelectedFactKey("");
    setError("");
    setMessage("");
  };
  const applyCanonicalEdit = (edit) => {
    try {
      setCanonicalDraft(edit(canonicalDraft));
      setError("");
      setMessage("");
    } catch (nextError) {
      setError(nextError?.message || String(nextError));
    }
  };
  const removeCanonical = async (agreement) => {
    if (!(await confirmDialog("Remove this existing agreement from the scenario? Existing campaigns will not change."))) return;
    applyCanonicalEdit((current) => removeScenarioCanonicalAgreement(current, agreement.id));
    setSelectedFactKey("");
  };

  const generate = async () => {
    if (!scenarioId || blocked || operationRef.current || !startDate) return;
    if ((draft.events.length || countPrehistoryUpdates(draft)) && !(await confirmDialog("Replace the events and Day-one facts below with a newly generated pre-history? You can still discard the result before saving."))) return;
    setError("");
    setMessage("");
    const controller = new AbortController();
    operationRef.current=controller;
    onDomainState?.({busy:true,dirty:domainState.dirty});
    setBusy(true);
    setGenerating(true);
    abortRef.current = controller;
    try {
      const [regionsGeojson, citiesGeojson, tags] = await Promise.all(["regionsGeojson", "citiesGeojson", "tags"]
        .map((key) => downloadScenarioJsonAsset(scenarioId, key).catch(() => null)));
      const generated = await generateScenarioPrehistory({
        details,
        prompt,
        assets: { regionsGeojson, citiesGeojson, tags },
        signal: controller.signal,
      });
      if (operationRef.current!==controller || controller.signal.aborted) return;
      setDraft(normalizeScenarioPrehistory({...generated, ...(world.prehistory?.materializedDiplomacy?{materializedDiplomacy:world.prehistory.materializedDiplomacy}:{})}, { draft: true }));
      setMessage("Generated. Edit anything below, then save the pre-history.");
    } catch (nextError) {
      if (operationRef.current===controller && !controller.signal.aborted) setError(nextError?.message || String(nextError));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if(operationRef.current===controller){
        operationRef.current=null;
        setBusy(false);
        setGenerating(false);
      }
    }
  };
  const cancelGeneration = () => {
    abortRef.current?.abort();
    setMessage("Generation cancelled.");
  };

  const save = async (applyReview=false) => {
    if (!scenarioId || blocked || operationRef.current || (!dirty&&!activeReview) || problems.length || dayOneProblems.length || canonicalProblems.length) return;
    if(applyReview===true&&!activeReview?.result.token)return;
    const stagedWorld = canonicalDirty ? { ...world, agreements: canonicalValidation.agreements } : world;
    const verified = dayOneEditorProblems(draft, { startDate, world: stagedWorld, verifyWorld: true });
    if (verified.length) {
      setVerifiedWorldProblems({draft,world,canonicalDraft,problems:verified});
      setError("Day-one facts could not be saved: " + verified.map((entry) => entry.problem).join(" "));
      return;
    }
    setVerifiedWorldProblems(null);
    const record = normalizeScenarioPrehistory({ ...draft, prompt });
    const worldPatch = {
      ...(changed || (!agreementsOnly&&!saved && Boolean(briefing)) ? { prehistory: record } : {}),
      ...(canonicalDirty ? { agreements: canonicalValidation.agreements } : {}),
    };
    if(applyReview!==true&&stagedDiplomacy){
      const result=reviewScenarioDiplomacyDraft(scenarioId,world,details.data.game,worldPatch);
      setDiplomacyReview({result,details,draft,canonicalDraft,prompt,edits:worldPatch});
      setError("");setMessage("");
      return;
    }
    const token={};
    operationRef.current=token;
    onDomainState?.({busy:true,dirty:domainState.dirty});
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const nextDetails = applyReview===true
        ? await saveScenario(scenarioId,{reconcileStartingDiplomacy:activeReview.edits
          ? {token:activeReview.result.token,edits:activeReview.edits}:activeReview.result.token})
        : await saveScenario(scenarioId, { worldPatch });
      if(operationRef.current!==token)return;
      onDetailsChange?.(nextDetails);
      setDiplomacyReview(null);
      const accepted=recordOf(nextDetails)??emptyScenarioPrehistory();
      setDraft(accepted);
      setPrompt(accepted.prompt??"");
      setCanonicalDraft(scenarioCanonicalAgreements(nextDetails?.data?.world));
      if(agreementsOnly){setHistoryView("agreements");setSelectedFactKey("");}
      setMessage("Starting history saved. New games from this scenario use the updated agreements and Day-one facts.");
    } catch (nextError) {
      if(operationRef.current===token)setError(nextError?.message || String(nextError));
    } finally {
      if(operationRef.current===token){
        operationRef.current=null;
        setBusy(false);
      }
    }
  };
  const reviewSavedDiplomacy=()=>{
    if(blocked||domainState.dirty||operationRef.current)return;
    const result=reviewScenarioDiplomacy(scenarioId,world,details.data.game);
    setDiplomacyReview({result,details,draft,canonicalDraft,prompt,edits:null});
    setError("");setMessage("");
  };
  const discard = () => {
    setDiplomacyReview(null);
    setDraft(saved ?? emptyScenarioPrehistory());
    setCanonicalDraft(savedCanonical);
    setPrompt(saved?.prompt ?? "");
    setMessage("");
    setError("");
  };

  const renderFact = (row) => {
            const fact = draft.updates?.[row.family]?.[row.index];
            const kind = row.family === "canonicalUpdates" ? fact?.kind :
              ({ relationUpdates: "relation", agreementUpdates: "agreement", storylineUpdates: "storyline" }[row.family]);
            const editable = AUTHORABLE_DAY_ONE_KINDS.includes(kind);
            const key = row.family + ":" + (fact?.ref || fact?.id || row.index);
            const problemText = dayOneProblemsByKey.get(row.family + ":" + row.index) || [];
            return editable ? (
              <DayOneFactEditor expanded={designer} disabled={blocked} fact={fact} key={key}
                onChange={(patch) => editDayOne(row.family, row.index, patch)}
                onChangeType={(type) => changeAgreementType(row.index, type)}
                onReciprocalChange={(reciprocal) => changeAccessReciprocal(row.index, reciprocal)}
                onRemove={() => removeDayOne(row.family, row.index)}
                problems={problemText} row={row} />
            ) : (
              <DayOneRow key={key} onRemove={() => removeDayOne(row.family, row.index)} row={row} touch={touch} />
            );

  };
  const renderAgreement = (agreement,index) => {
                const id = String(agreement?.id ?? "").trim();
                const validId = id && canonicalDraft.filter((row) => String(row?.id ?? "").trim() === id).length === 1;
                const editSelectedAgreement=edit=>{if(designer)setSelectedFactKey(["agreement",index].join(":"));applyCanonicalEdit(edit);};
                const rowProblems = canonicalProblems.filter((problem) => problem.id === id).map((problem) => problem.problem);
                return (
                  <div key={index}>
                    <DayOneFactEditor expanded={designer} row={{ family: "worldAgreements" }} fact={agreement}
                      disabled={blocked || !validId}
                      problems={rowProblems}
                      onChange={(patch) => editSelectedAgreement((current) => editScenarioCanonicalAgreement(current, id, patch))}
                      onChangeType={(type) => editSelectedAgreement((current) => changeScenarioCanonicalAgreementType(current, id, type))}
                      onReciprocalChange={(reciprocal) => editSelectedAgreement((current) => changeScenarioCanonicalAccessReciprocal(current, id, reciprocal))}
                      onRemove={() => removeCanonical(agreement)} />
                    {!validId ? <div style={{ ...hintStyle, color: "#fca5a5" }}>This older agreement has no unique canonical ID and cannot safely be edited here.</div> : null}
                  </div>
                );

  };
  const generateSection = (<section className={designer?["oh-ad-card","oh-ad-history-generate"].join(" "):undefined} style={designer?undefined:sectionStyle}>
        <div style={sectionTitleStyle}>Generate</div>
        <label style={labelStyle}>Prompt</label>
        <textarea
          onChange={(event) => setPrompt(event.target.value)}
          disabled={blocked}
          placeholder="What should the backstory cover? For example: the decade of crises that led to the war, seen from the great powers."
          rows={3}
          style={{ ...inputStyle, lineHeight: 1.45, resize: "vertical" }}
          value={prompt}
        />
        <div style={{ ...hintStyle, marginTop: "0.4rem" }}>The AI also reads the scenario's map, start date, World Before Round One and Simulation Rules. It writes the events and the Day-one facts, and replaces the events below.</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.55rem" }}>
          <button className="oh-tap" disabled={blocked || !startDate} onClick={generate} style={touchFit({ ...primaryButtonStyle, opacity: busy || !startDate ? 0.55 : 1 }, touch)} type="button">
            {generating ? "Generating…" : "Generate pre-history"}
          </button>
          {generating ? <button className="oh-tap" onClick={cancelGeneration} style={touchFit(buttonStyle, touch)} type="button">Cancel</button> : null}
        </div>
        {!startDate ? <div style={{ ...hintStyle, color: "#fde68a", marginTop: "0.4rem" }}>Set and save the scenario's game date first.</div> : null}
      </section>);
  const summarySection = (<section className={designer?["oh-ad-card","oh-ad-history-summary"].join(" "):undefined} style={designer?undefined:sectionStyle}>
        <div style={sectionTitleStyle}>Summary</div>
        <textarea
          onChange={(event) => setDraft((current) => ({ ...current, summary: event.target.value }))}
          placeholder="One paragraph on the era leading into the start date (optional)."
          rows={2}
          style={{ ...inputStyle, lineHeight: 1.45, resize: "vertical" }}
          value={draft.summary}
        />
      </section>);
  const diplomacyReviewSection=(pendingDiplomacy||activeReview)?<section className={designer?"oh-world-tools":undefined} style={designer?undefined:sectionStyle}>
    <strong>Starting diplomatic relations</strong>
    {!activeReview&&<button type="button" className="oh-tap" style={buttonStyle} disabled={blocked||domainState.dirty} onClick={reviewSavedDiplomacy}>Review</button>}
    {activeReview&&<div style={{display:"grid",gap:".4rem"}}>
      {activeReview.result.ok&&activeReview.result.patch?<>
        <div style={hintStyle}><span>Relationship</span>{" "}<span data-no-translate>{world.relations?.length??0} {"\u2192"} {activeReview.result.patch.relations.length}</span></div>
        <div style={hintStyle}><span>Agreements</span>{" "}<span data-no-translate>{world.agreements?.length??0} {"\u2192"} {activeReview.result.patch.agreements.length}</span></div>
        <details style={{fontSize:".75rem"}}>
          <summary>Review</summary>
          <div style={{display:"grid",gap:".5rem",maxHeight:"15rem",overflow:"auto",overflowWrap:"anywhere"}}>
            {activeReview.result.receipt.map((item,index)=>{
              const relation=item.kind==="relation";
              const row=(relation?activeReview.result.patch.relations:activeReview.result.patch.agreements).find(entry=>entry.id===item.canonicalId);
              return row?<div key={item.kind+"-"+item.ref+"-"+index} data-no-translate><strong>{relation?[row.a,row.b].join(" / ")+" ("+row.score+")":row.title}</strong>{item.operation&&<small>{item.operation} {"\u2192"} {item.operationStatus}{item.operationScore!==undefined?" ("+item.operationScore+")":""}</small>}<div>{relation?row.summary:row.terms}</div></div>:null;
            })}
          </div>
        </details>
        <div style={hintStyle}>Existing campaign saves are unaffected.</div>
        <button type="button" className="oh-tap" style={primaryButtonStyle} disabled={blocked} onClick={()=>save(true)}>Apply to Scenario</button>
      </>:<div role="alert" style={{...hintStyle,color:"#fca5a5",overflowWrap:"anywhere"}}>{activeReview.result.reason||"Nothing to change."}</div>}
      <button type="button" className="oh-tap" style={buttonStyle} disabled={blocked} onClick={()=>setDiplomacyReview(null)}>Cancel</button>
    </div>}
  </section>:null;
  const resolveConflict=(entry,choice)=>{
    const stagedWorld=canonicalDirty?{...world,agreements:canonicalValidation.agreements}:world;
    try {
      const next=resolveDayOneRelationConflict(draft,{world:stagedWorld,startDate,index:entry.index,conflict:entry.relationConflict,choice});
      setDraft(current=>current===draft?next:current);
      setVerifiedWorldProblems(null);setError("");setMessage("Relationship conflict resolved in the draft. Review and save the remaining changes.");
      setSelectedFactKey("");
    } catch (nextError) { setError(nextError?.message||String(nextError)); }
  };
  const actionsSection = (<div className={designer?"oh-ad-history-actions":undefined}>
      {(activeWorldProblems||[]).filter(entry=>entry.relationConflict).map(entry=>{
        const c=entry.relationConflict;
        return <section key={c.factRef} role="alert" style={{...sectionStyle,marginTop:"0.6rem",overflowWrap:"anywhere"}}>
          <strong>Conflicting Day-one relationship</strong>
          <div data-no-translate>{c.a} / {c.b} ({c.id}; {c.factRef})</div>
          <div>{c.origin==="native-baseline"?"Existing scenario score:":"Earlier Day-one fact score:"} <strong data-no-translate>{c.existingScore}</strong></div>
          <div>Draft score: <strong data-no-translate>{c.incomingScore}</strong></div>
          {c.existingSummary&&<div data-no-translate>{c.existingSummary}</div>}
          {c.incomingSummary&&c.incomingSummary!==c.existingSummary&&<div data-no-translate>{c.incomingSummary}</div>}
          <div style={hintStyle}>Resolve the conflicting scores before saving. Other draft changes will be preserved.</div>
          <div style={{display:"flex",gap:"0.4rem",flexWrap:"wrap",marginTop:"0.4rem"}}>
            {c.origin==="native-baseline"&&<button type="button" disabled={blocked} className="oh-tap" style={buttonStyle} onClick={()=>resolveConflict(entry,"keep-baseline")}>Use existing score and wording</button>}
            <button type="button" disabled={blocked} className="oh-tap" style={buttonStyle} onClick={async ()=>{if(await confirmDialog("Remove only this conflicting Day-one fact from the draft?"))resolveConflict(entry,"remove");}}>Remove conflicting fact</button>
            {designer&&!agreementsOnly&&<button type="button" disabled={blocked} className="oh-tap" style={buttonStyle} onClick={()=>{setHistoryView("facts");setFactFilter("relation");setRecordSearch("");setSelectedFactKey(["canonicalUpdates",entry.index].join(":"));}}>Review relationship</button>}
          </div>
          <div style={hintStyle}>To change the native scenario relationship itself, remove the conflicting fact and edit the relationship in the Map Editor.</div>
        </section>;
      })}
      {error ? <div style={{ color: "#fca5a5", fontSize: "0.72rem", lineHeight: 1.5, marginTop: "0.7rem", overflowWrap: "anywhere" }}>{error}</div> : null}
      {message ? <div style={{ color: "rgba(255,255,255,0.72)", fontSize: "0.72rem", lineHeight: 1.5, marginTop: "0.7rem" }}>{message}</div> : null}
      {problems.length ? <div style={{ color: "#fca5a5", fontSize: "0.72rem", lineHeight: 1.5, marginTop: "0.7rem" }}>Fix the events marked above before saving.</div> : null}
      {dayOneProblems.length ? <div style={{ color: "#fca5a5", fontSize: "0.72rem", marginTop: "0.35rem" }}><span>Fix the Day-one facts marked above before saving.</span>{designer&&dayOneProblemsByKey.get("canonicalUpdates:-1")?.map((problem,index)=><div key={index}>{problem}</div>)}</div> : null}
      {canonicalProblems.length ? <div style={{ color: "#fca5a5", fontSize: "0.72rem", marginTop: "0.35rem" }}>
        Fix the existing agreement problems before saving.
        {canonicalProblems.filter((problem) => !canonicalDraft.some((entry) => entry?.id === problem.id)).map((problem, index) => (
          <div key={index}>{problem.problem}</div>
        ))}
      </div> : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.75rem" }}>
        <button className="oh-tap" disabled={blocked || !dirty || problems.length > 0 || dayOneProblems.length > 0 || canonicalProblems.length > 0} onClick={()=>save()} style={touchFit({ ...primaryButtonStyle, opacity: busy || !dirty || problems.length || dayOneProblems.length || canonicalProblems.length ? 0.55 : 1 }, touch)} type="button">{stagedDiplomacy?"Review":agreementsOnly?"Save":"Save starting history"}</button>
        <button className="oh-tap" disabled={blocked || !dirty} onClick={discard} style={touchFit({ ...buttonStyle, opacity: busy || !dirty ? 0.55 : 1 }, touch)} type="button">Discard changes</button>
      </div>
      </div>);
  const legacyFacts = !designer&&(<section className={designer?["oh-ad-card","oh-ad-history-facts"].join(" "):undefined} style={designer?undefined:sectionStyle}>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem", justifyContent: "space-between", marginBottom: "0.55rem" }}>
          <div style={{ ...sectionTitleStyle, marginBottom: 0 }}>Day-one facts</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
            {AUTHORABLE_DAY_ONE_KINDS.map((kind) => (
              <button className="oh-tap" disabled={busy || draft.updates.canonicalUpdates.length >= MAX_SEMANTIC_DAY_ONE_FACTS}
                key={kind} onClick={() => addDayOne(kind)} style={touchFit(buttonStyle, touch)} type="button">
                {kind === "relation" ? "+ Relationship" : kind === "agreement" ? "+ Agreement" : "+ Storyline"}
              </button>
            ))}
          </div>
        </div>
        <div style={{ ...hintStyle, marginBottom: "0.5rem" }}>
          Add or edit the diplomatic relationships, treaties and ongoing processes that already exist on the start date.
          They become canonical game records when a new campaign opens. Use the exact scenario country names.
          {" "}{draft.updates.canonicalUpdates.length} / {MAX_SEMANTIC_DAY_ONE_FACTS} semantic facts.
          Existing wars and subordinations remain removable; the native war and puppet authoring contracts are unchanged.
        </div>
        {polities.length ? <datalist id="oh-prehistory-polities">{polities.map((name) => <option key={name} value={name} />)}</datalist> : null}
        {!dayOne.length && !canonicalDraft.length ? <div style={hintStyle}>No Day-one facts yet. You can add one without generating pre-history.</div> : null}
        <div style={{ display: "grid", gap: "0.45rem" }}>
          {dayOne.map(renderFact)}
        </div>
        {canonicalDraft.length ? (
          <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", marginTop: "0.65rem", paddingTop: "0.65rem" }}>
            <div style={sectionTitleStyle}>Existing scenario agreements</div>
            <div style={{ ...hintStyle, marginBottom: "0.5rem" }}>
              These are already in the scenario's formal agreements ledger (including Political World generated treaties), not generated Pre-history facts.
              Edit or remove them here to change the starting state of NEW campaigns. Existing campaign saves are unaffected.
            </div>
            <div style={{ display: "grid", gap: "0.45rem" }}>
              {canonicalDraft.map(renderAgreement)}
            </div>
          </div>
        ) : null}
        {dayOneProblemsByKey.get("canonicalUpdates:-1")?.map((problem, index) => (
          <div key={index} style={{ color: "#fca5a5", fontSize: "0.69rem", marginTop: "0.45rem" }}>{problem}</div>
        ))}
      </section>);
  if(designer){
    const ordered=sortTimelineRows(draft.events.map((event,index)=>({event,index})),row=>row.event.date);
    const query=search.trim().toLowerCase();
    const visible=ordered.filter(({event})=>!query||[event.date,event.title,event.description].some(v=>String(v??"").toLowerCase().includes(query)));
    const selected=ordered.find(row=>row.event.id===selectedEventId)??visible[0]??ordered[0];
    const factKind=row=>row.family==="canonicalUpdates"?row.kind:({warUpdates:"war",relationUpdates:"relation",agreementUpdates:"agreement",puppetUpdates:"puppet",storylineUpdates:"storyline"}[row.family]);
    const factRows=dayOne.filter(row=>!agreementsOnly||factKind(row)==="agreement").map(row=>({row,key:row.family+":"+row.index,kind:factKind(row),names:[...row.sideA,...row.sideB],title:row.title||[row.sideA.join(", "),row.sideB.join(", ")].filter(Boolean).join(" / ")||"Day-one facts",detail:row.detail,invalid:dayOneProblemsByKey.has(row.family+":"+row.index)}));
    const agreementRows=canonicalDraft.map((agreement,index)=>({agreement,index,key:["agreement",index].join(":"),kind:"agreement",title:agreement.title||agreement.id||"Existing scenario agreements",names:[...new Set([...(Array.isArray(agreement.parties)?agreement.parties:[]),agreement.guarantor,agreement.beneficiary,agreement.grantor,agreement.grantee].filter(Boolean))],detail:agreement.type,invalid:canonicalProblems.some(p=>p.id===agreement.id)}));
    const records=historyView==="agreements"?agreementRows:factRows;
    const matchingRecords=filterHistoryRecords(records,historyView==="facts"?factFilter:"all",recordSearch);
    // Explicit filter changes clear the selection. Editing a selected record
    // must not retarget the inspector mid-typing if its name stops matching.
    const selectedFact=records.find(row=>row.key===selectedFactKey)??matchingRecords[0];
    const pinnedFact=selectedFact&&!matchingRecords.includes(selectedFact)?selectedFact:null;
    const clearRecordFilters=()=>{setFactFilter("all");setRecordSearch("");setSelectedFactKey("");};
    const flagFor=name=>resolvePolityFlag({polity:name,world,flags:flagAsset.id===scenarioId?flagAsset.flags:{},identityIndex}).imageUrl;
    const parties=names=><span className="oh-history-parties">{names.map((name,index)=>{const url=flagFor(name);return <span key={name+":"+index}>{url&&<img src={bundledFlagUrl(url)} alt="" loading="lazy" onError={e=>{e.currentTarget.hidden=true;}}/>}<span>{name}</span></span>;})}</span>;
    const views=agreementsOnly?[["agreements","Existing scenario agreements",canonicalDraft.length],["facts","Day-one facts",factRows.length]]:[["events","Historical events",eventCount],["summary","Historical summary",null],["facts","Day-one facts",dayOne.length],["agreements","Existing scenario agreements",canonicalDraft.length],["generate","Generate",null]];
    const kinds=[["relation","Relationship"],["agreement","Agreement"],["storyline","Ongoing storyline"],["war","War"],["puppet","Subordination"]];
    const recordCard=r=><button type="button" key={r.key} aria-pressed={selectedFact?.key===r.key} onClick={()=>setSelectedFactKey(r.key)}><strong>{r.title}</strong>{parties(r.names)}<small>{r.detail}{r.invalid&&<span className="oh-history-invalid" aria-label="Invalid value"> !</span>}</small></button>;
    const selectedProblems=selected?problemsById.get(selected.event.id)??[]:[];
    return <div className="oh-ad-history oh-world-timeline oh-history-workbench">
      <aside className="oh-world-timeline-list oh-ad-event-list" data-record-filters={historyView==="facts"||historyView==="agreements"||undefined}>
        <header><h2>{agreementsOnly?"Agreements":"Starting history"}</h2></header>
        <nav className="oh-history-views">{views.map(([key,label,total])=><button type="button" key={key} aria-pressed={historyView===key} disabled={blocked&&key!==historyView} onClick={()=>{setHistoryView(key);setSelectedFactKey("");setRecordSearch("");setFactFilter("all");}}><span>{label}</span>{total!==null&&<small aria-hidden="true">{total}</small>}</button>)}</nav>
        {historyView==="events"&&<><input aria-label="Search historical events" placeholder="Search historical events" value={search} onChange={e=>setSearch(e.target.value)}/><div ref={eventListRef} className="oh-ad-event-rows">{groupTimelineRows(visible,row=>row.event.date).map((group,i)=><div className="oh-world-month" key={group.label+":"+i}><h3>{group.label}</h3>{group.rows.map(({event})=><button key={event.id} type="button" aria-pressed={selected?.event.id===event.id} onClick={()=>setSelectedEventId(event.id)}><small><span>{event.date||"No date"}</span>{problemsById.has(event.id)&&<span aria-hidden="true"> !</span>}</small><strong>{event.title||"New event"}</strong><small>{event.kind} {"\u00b7"} {event.importance}</small></button>)}</div>)}</div><button type="button" className="oh-ad-primary" disabled={blocked||eventCount>=MAX_PREHISTORY_EVENTS} onClick={addEvent}>+ Add event</button></>}
        {(historyView==="facts"||historyView==="agreements")&&<>
          <input aria-label={"Search the record\u2026"} placeholder={"Search the record\u2026"} value={recordSearch} onChange={e=>{setRecordSearch(e.target.value);setSelectedFactKey("");}}/>
          {historyView==="facts"&&<nav className="oh-history-views oh-history-counts" aria-label="Filters">{[["all","All"],...kinds.filter(([kind])=>!agreementsOnly||kind==="agreement")].map(([key,label])=><button type="button" key={key} aria-pressed={factFilter===key} onClick={()=>{setFactFilter(key);setSelectedFactKey("");}}><span>{label}</span><small aria-hidden="true">{key==="all"?factRows.length:factRows.filter(r=>r.kind===key).length}</small></button>)}</nav>}
          <footer><small data-no-translate>{matchingRecords.length}/{records.length}</small>{(recordSearch||(historyView==="facts"&&factFilter!=="all"))&&<button type="button" className="oh-history-clear-filter" onClick={clearRecordFilters}>Clear filters</button>}</footer>
        </>}
      </aside>
      <section ref={recordsCentreRef} className="oh-world-event-centre oh-history-centre">
        {historyView==="events"&&<><header><h2>{selected?.event.title||"Historical events"}</h2><p>{startDate?formatGameDateReadable(startDate)||startDate:"No date"}</p></header><fieldset disabled={blocked} onFocusCapture={()=>{if(selected)setSelectedEventId(selected.event.id);}}>{selected?<EventCard designer count={eventCount} event={selected.event} index={selected.index} isMobile={isMobile} key={selected.event.id} onChange={next=>changeEvent(selected.index,next)} onMove={step=>moveEvent(selected.index,step)} onRemove={()=>removeEvent(selected.index)} problems={selectedProblems} startDate={startDate} touch={touch}/>:<p>No pre-history events yet.</p>}</fieldset></>}
        {historyView==="summary"&&<fieldset disabled={blocked}>{summarySection}</fieldset>}
        {historyView==="generate"&&generateSection}
        {(historyView==="facts"||historyView==="agreements")&&<><header><h2>{historyView==="facts"?"Day-one facts":"Existing scenario agreements"}</h2><p>{historyView==="facts"?"Use the exact scenario country names.":"Existing scenario agreements"}</p></header>
          {historyView==="facts"&&<div className="oh-history-add-facts">{AUTHORABLE_DAY_ONE_KINDS.filter(kind=>!agreementsOnly||kind==="agreement").map(kind=><button key={kind} type="button" className="oh-ad-back" disabled={blocked||draft.updates.canonicalUpdates.length>=MAX_SEMANTIC_DAY_ONE_FACTS} onClick={()=>{setFactFilter(kind);setRecordSearch("");setSelectedFactKey(["canonicalUpdates",draft.updates.canonicalUpdates.length].join(":"));addDayOne(kind);}}>{kind==="relation"?"+ Relationship":kind==="agreement"?"+ Agreement":"+ Storyline"}</button>)}</div>}
          {agreementsOnly&&historyView==="agreements"&&<div className="oh-history-add-facts"><button type="button" className="oh-ad-back" disabled={blocked||draft.updates.canonicalUpdates.length>=MAX_SEMANTIC_DAY_ONE_FACTS} onClick={()=>{setHistoryView("facts");setFactFilter("agreement");setRecordSearch("");setSelectedFactKey(["canonicalUpdates",draft.updates.canonicalUpdates.length].join(":"));addDayOne("agreement");}}>+ Agreement</button></div>}
          {pinnedFact&&<section className="oh-history-record-group" data-pinned-record><h3>Selected</h3>{recordCard(pinnedFact)}</section>}
          {kinds.filter(([kind])=>matchingRecords.some(r=>r.kind===kind)).map(([kind,label])=><section className="oh-history-record-group" key={kind}><h3>{label}</h3>{matchingRecords.filter(r=>r.kind===kind).map(recordCard)}</section>)}
          {records.length>0&&!matchingRecords.length&&<p>Nothing matches those filters.</p>}
          {!records.length&&<p>{historyView==="facts"?"No Day-one facts yet. You can add one without generating pre-history.":"No existing agreements."}</p>}
        </>}
      </section>
      <aside className="oh-world-event-details oh-history-inspector">
        <div className="oh-history-inspector-scroll"><header><strong>{historyView==="facts"||historyView==="agreements"?"Fact inspector":"Starting-state inspector"}</strong></header>
        <div className="oh-world-chance-summary"><small>Start date</small><strong>{formatGameDateReadable(startDate)||startDate||"No date"}</strong><small>Saved scenario context</small></div>
        {!saved&&briefing&&<p className="oh-history-hint">{automaticHistory?"Until a pre-history is saved here, a new game from this scenario asks your AI to write one from World Before Round One when it first opens.":"Automatic pre-game history is off in the saved scenario. New games will not infer history from the briefing. A record authored and saved here still applies."}</p>}
        {historyView==="events"&&selected&&<section className="oh-world-tools"><strong>Event tools</strong><button type="button" disabled={blocked||selected.index===0||draft.events[selected.index-1]?.date!==selected.event.date} onClick={()=>moveEvent(selected.index,-1)}>Move up</button><button type="button" disabled={blocked||selected.index===eventCount-1||draft.events[selected.index+1]?.date!==selected.event.date} onClick={()=>moveEvent(selected.index,1)}>Move down</button><button type="button" className="oh-ad-danger" disabled={blocked} onClick={()=>removeEvent(selected.index)}>Remove event</button></section>}
        {(historyView==="facts"||historyView==="agreements")&&selectedFact&&<fieldset disabled={blocked} key={selectedFact.key} onFocusCapture={()=>setSelectedFactKey(selectedFact.key)}>{selectedFact.row?renderFact(selectedFact.row):renderAgreement(selectedFact.agreement,selectedFact.index)}</fieldset>}
        {polities.length?<datalist id="oh-prehistory-polities">{polities.map(name=><option key={name} value={name}/>)}</datalist>:null}
        {diplomacyReviewSection}
        {!agreementsOnly&&<section className="oh-world-tools"><strong>Authoring tools</strong><p>Starting history uses the saved scenario and has its own Save starting history button. Other scenario edits are not saved by that button.</p><button type="button" disabled={blocked} onClick={()=>setHistoryView("generate")}>Generate pre-history</button></section>}
        </div>
        {actionsSection}
      </aside>
    </div>;
  }
  return (
    <div className={designer?"oh-ad-history":undefined} style={designer?undefined:{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "18px", marginBottom: "0.95rem", padding: "0.9rem" }}>
      <div className={designer?"oh-ad-history-intro":undefined}>
      <div style={{ color: "rgba(255,255,255,0.94)", fontSize: "0.95rem", fontWeight: 800 }}>Pre-game history</div>
      <div style={{ ...hintStyle, marginTop: "0.2rem" }}>The events before round one. A new game from this scenario starts with them on its timeline, without asking your AI for them.</div>
      <div style={{ ...hintStyle, marginTop: "0.2rem" }}>Write them below, or generate them from a prompt and edit the result.</div>
      {!saved && briefing ? (
        <div style={{ ...hintStyle, color: "#fde68a", marginTop: "0.45rem" }}>{automaticHistory?"Until a pre-history is saved here, a new game from this scenario asks your AI to write one from World Before Round One when it first opens.":"Automatic pre-game history is off in the saved scenario. New games will not infer history from the briefing. A record authored and saved here still applies."}</div>
      ) : null}
      </div>

      {generateSection}
      <fieldset disabled={blocked} className={designer?"oh-ad-history-fields":undefined} style={{border:0,padding:0,margin:0,minWidth:0}}>
      <section className={designer?["oh-ad-card","oh-ad-history-events"].join(" "):undefined} style={designer?undefined:sectionStyle}>
        <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between", marginBottom: "0.5rem" }}>
          <div style={{ ...sectionTitleStyle, marginBottom: 0 }}>{eventCount === 1 ? "1 event" : `${eventCount} events`}</div>
          <button className="oh-tap" disabled={eventCount >= MAX_PREHISTORY_EVENTS} onClick={addEvent} style={touchFit(buttonStyle, touch)} type="button">+ Add event</button>
        </div>
        {startDate ? <div style={{ ...hintStyle, marginBottom: "0.55rem" }}>{`Every event is dated before the start date, ${(formatGameDateReadable(startDate) || startDate)}, and they are kept oldest first.`}</div> : null}
        {!eventCount ? <div style={hintStyle}>No pre-history events yet.</div> : null}
        <div style={{ display: "grid", gap: "0.6rem" }}>
          {draft.events.map((event, index) => (
            <EventCard
              count={eventCount}
              event={event}
              index={index}
              isMobile={isMobile}
              key={event.id}
              onChange={(next) => changeEvent(index, next)}
              onMove={(step) => moveEvent(index, step)}
              onRemove={() => removeEvent(index)}
              problems={problemsById.get(event.id) ?? []}
              startDate={startDate}
              touch={touch}
            />
          ))}
        </div>
      </section>

      {summarySection}
      {legacyFacts}
      </fieldset>
      {diplomacyReviewSection}
      {actionsSection}
    </div>
  );
};

export default PrehistoryPanel;
