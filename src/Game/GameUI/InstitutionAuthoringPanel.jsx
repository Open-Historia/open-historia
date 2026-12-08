import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import DesignerInstitutionProfile from "./DesignerInstitutionProfile.jsx";
import {useDesignerDraftNavigation,DesignerDraftNavigationDialog} from "./useDesignerDraftNavigation.jsx";
import {PoliticsFlag,PoliticsFacts,useDesignerScenarioFlags,usePoliticsDomain} from "./DesignerPoliticsPrimitives.jsx";
import { authoringCardStyle, authoringCardRow, authoringCardCopy, authoringTitleStyle, authoringDescriptionStyle, authoringMetaStyle, authoringButtonStyle, authoringInputStyle, authoringOptionStyle, authoringLabelStyle, authoringSectionStyle, authoringShellStyle, authoringHeaderStyle, authoringCloseStyle, authoringEyebrowStyle, authoringHeadingStyle, authoringSubheadingStyle } from "./scenarioAuthoringStyles.js";

import {
  downloadScenarioJsonAsset,
  saveScenario,
  uploadScenarioAsset,
} from "../../runtime/library.js";
import {
  institutionAuthoringDraft,
  institutionAuthoringRows,
  institutionMemberNames,
  institutionMemberRoster,
  removeScenarioInstitution,
  unmatchedInstitutionMembers,
  upsertScenarioInstitution,
} from "../../runtime/institutionAuthoring.js";
import { PolityMultiPicker } from "./InstitutionsWorkspace.jsx";
import { INSTITUTION_KINDS } from "../../runtime/institutions.js";
import {
  BUILTIN_INSTITUTION_LOGOS,
  institutionLogoUrl,
} from "../../runtime/institutionLogos.js";
import { collectScenarioPoliticalPolities } from "../../runtime/scenarioPolities.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";

const actionButtonStyle = authoringButtonStyle;

const inputStyle = { ...authoringInputStyle };

const optionStyle = authoringOptionStyle;

const labelStyle = authoringLabelStyle;

const sectionStyle = authoringSectionStyle;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const kindLabel = (value) => String(value || "other")
  .replace(/_/g, " ")
  .replace(/\b\w/g, (char) => char.toUpperCase());

const readSmallRasterAsDataUrl = (file) => new Promise((resolve, reject) => {
  const allowed = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
  if (!allowed.has(file?.type)) {
    reject(new Error("Upload a PNG, JPEG, WebP or GIF. SVG logos should use a normal scenario/public asset path rather than inline SVG."));
    return;
  }
  if (Number(file?.size || 0) > 256 * 1024) {
    reject(new Error("Embedded institution logos are limited to 256 KB. Use a scenario/public asset path or web URL for larger artwork."));
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => reject(new Error("Could not read the selected logo file."));
  reader.onload = () => resolve(String(reader.result || ""));
  reader.readAsDataURL(file);
});

const InstitutionLogoPreview = ({ draft, previewUrl = "", size = "4.2rem" }) => {
  const [failed, setFailed] = useState(false);
  const resolved = previewUrl || institutionLogoUrl(draft || {});
  useEffect(() => setFailed(false), [resolved]);
  const initials = String(draft?.shortName || draft?.name || draft?.id || "ORG")
    .trim()
    .split(/\s+/g)
    .slice(0, 3)
    .map((entry) => entry[0])
    .join("")
    .toUpperCase()
    .slice(0, 4) || "ORG";

  return (
    <div style={{ alignItems: "center", background: "var(--oh-grey-raised)", border: "1px solid var(--oh-grey-border)", borderRadius: "14px", display: "flex", flex: "0 0 auto", height: size, justifyContent: "center", overflow: "hidden", width: size }}>
      {resolved && !failed
        ? <img alt="" aria-hidden="true" onError={() => setFailed(true)} src={resolved} style={{ maxHeight: `calc(${size} - 0.7rem)`, maxWidth: `calc(${size} - 0.7rem)`, objectFit: "contain" }} />
        : <span style={{ color: "var(--oh-grey-text)", fontSize: "0.78rem", fontWeight: 900, letterSpacing: "0.05em" }}>{initials}</span>}
    </div>
  );
};

const EMPTY_DRAFT = institutionAuthoringDraft(null);

export default function InstitutionAuthoringPanel({ details, onDetailsChange, designer=false,parentBusy=false,onDomainState,navigationRef }) {
  const isMobile = useIsMobile();
  const world = useMemo(() => details?.data?.world || {}, [details?.data?.world]);
  const rows = useMemo(() => institutionAuthoringRows(world), [world]);
  const [managerOpen, setManagerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [section,setSection]=useState("identity");
  const flagFor=useDesignerScenarioFlags(details,designer);
  usePoliticsDomain(onDomainState,busy,dirty,designer);
  const blocked=busy||parentBusy;
  const navigation=useDesignerDraftNavigation({designer,dirty,blocked,navigationRef,save:()=>save(),discard:()=>discard()});
  // Whether the note under the buttons is good news: said where it is written, never read from its words.
  const [messageOk, setMessageOk] = useState(false);
  const say = (text, ok = false) => {
    setMessage(text);
    setMessageOk(ok);
  };
  const [pendingLogoDataUrl, setPendingLogoDataUrl] = useState("");
  const fileRef = useRef(null);

  useEffect(() => {
    if (dirty) return;
    const selected = rows.find((entry) => entry.id === selectedId) || rows[0] || null;
    setSelectedId(selected?.id || "");
    setDraft(institutionAuthoringDraft(selected));
  }, [rows, selectedId, dirty]);

  useEffect(() => {
    if (!managerOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      if (dirty && !window.confirm("Discard unsaved institution edits?")) return;
      setManagerOpen(false);
      setMessage("");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [managerOpen, dirty]);

  const filteredRows = useMemo(() => {
    const needle = clean(query).toLocaleLowerCase();
    if (!needle) return rows;
    return rows.filter((institution) => `${institution.name || ""} ${institution.shortName || ""} ${institution.kind || ""} ${institution.id || ""}`.toLocaleLowerCase().includes(needle));
  }, [query, rows]);

  const totalMembers = useMemo(() => rows.reduce((total, institution) => total + (Array.isArray(institution.members) ? institution.members.length : 0), 0), [rows]);

  const polityOptions = useMemo(() => collectScenarioPoliticalPolities(world)
    .filter((entry) => entry.active !== false)
    .map((entry) => {
      const override = world?.polityOverrides?.[entry.polityKey] || {};
      const label = clean(override?.name) || clean(entry.polityKey);
      const aliases = [entry.polityKey, label, ...(Array.isArray(override?.aliases) ? override.aliases : [])]
        .map((value) => clean(value))
        .filter(Boolean);
      return { polityKey: entry.polityKey, label, aliases };
    })
    .sort((left, right) => left.label.localeCompare(right.label)), [world]);

  const polityLookup = useMemo(() => {
    const map = new Map();
    for (const option of polityOptions) {
      for (const alias of option.aliases) map.set(alias.toLocaleLowerCase(), option);
    }
    return map;
  }, [polityOptions]);

  const edit = (field, value) => {
    setDirty(true);
    setMessage("");
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const chooseInstitution = (institution) => {
    if (blocked || (institution?.id === selectedId && draft.id)) return;
    if(designer){navigation.requestNavigation(()=>chooseInstitutionNow(institution));return;}
    if (dirty && !window.confirm("Discard unsaved institution edits?")) return;
    chooseInstitutionNow(institution);
  };
  const chooseInstitutionNow=institution=>{
    setSelectedId(institution?.id || "");
    setDraft(institutionAuthoringDraft(institution));
    setPendingLogoDataUrl("");
    setDirty(false);
    setMessage("");
  };

  const createNew = () => {
    if(blocked)return;
    if(designer){navigation.requestNavigation(createNewNow);return;}
    if (dirty && !window.confirm("Discard unsaved institution edits?")) return;
    createNewNow();
  };
  const createNewNow=()=>{
    setSelectedId("");
    setDraft(institutionAuthoringDraft(null));
    setPendingLogoDataUrl("");
    setDirty(true);
    setMessage("");
  };

  const discard = () => {
    const selected = rows.find((entry) => entry.id === selectedId) || null;
    setDraft(institutionAuthoringDraft(selected));
    setPendingLogoDataUrl("");
    setDirty(false);
    setMessage("");
  };

  const closeManager = () => {
    if (dirty && !window.confirm("Discard unsaved institution edits?")) return;
    if (dirty) discard();
    setManagerOpen(false);
    setMessage("");
  };

  const save = async () => {
    if (!details?.scenario?.id || blocked) return false;
    setBusy(true);
    setMessage("");
    try {
      const result = upsertScenarioInstitution(world, draft);
      if (result.error) throw new Error(result.error);

      const institutionId = result.institution.id;
      const storedLogos = await downloadScenarioJsonAsset(details.scenario.id, "institutionLogos") || {};
      const nextStoredLogos = storedLogos && typeof storedLogos === "object" && !Array.isArray(storedLogos)
        ? { ...storedLogos }
        : {};
      if (pendingLogoDataUrl) nextStoredLogos[institutionId] = pendingLogoDataUrl;
      else if (result.institution.logoAsset !== true) delete nextStoredLogos[institutionId];

      if (pendingLogoDataUrl || Object.hasOwn(storedLogos || {}, institutionId)) {
        await uploadScenarioAsset(
          details.scenario.id,
          "institutionLogos",
          new Blob([JSON.stringify(nextStoredLogos)], { type: "application/json" }),
        );
      }

      const nextDetails = await saveScenario(details.scenario.id, {
        worldPatch: { institutions: result.world.institutions },
      });
      onDetailsChange?.(nextDetails);
      setSelectedId(result.institution.id);
      setDraft(institutionAuthoringDraft(result.institution));
      setPendingLogoDataUrl("");
      setDirty(false);
      say("Institution saved to scenario canon.", true);
      return true;
    } catch (error) {
      say(error?.message || "Could not save institution.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const selectedInstitution = rows.find((entry) => entry.id === selectedId) || null;

  const deleteInstitution = async () => {
    if (!details?.scenario?.id || blocked || !selectedInstitution) return;
    const label = selectedInstitution.name || selectedInstitution.id;
    if (!window.confirm(`Delete ${label} from this scenario? Its members, history and logo go with it.`)) return;
    setBusy(true);
    setMessage("");
    try {
      const result = removeScenarioInstitution(world, selectedInstitution.id);
      if (result.error) throw new Error(result.error);

      const storedLogos = await downloadScenarioJsonAsset(details.scenario.id, "institutionLogos") || {};
      if (storedLogos && typeof storedLogos === "object" && !Array.isArray(storedLogos) && Object.hasOwn(storedLogos, selectedInstitution.id)) {
        const nextStoredLogos = { ...storedLogos };
        delete nextStoredLogos[selectedInstitution.id];
        await uploadScenarioAsset(
          details.scenario.id,
          "institutionLogos",
          new Blob([JSON.stringify(nextStoredLogos)], { type: "application/json" }),
        );
      }

      const nextDetails = await saveScenario(details.scenario.id, {
        worldPatch: { institutions: result.world.institutions },
      });
      onDetailsChange?.(nextDetails);
      setSelectedId("");
      setPendingLogoDataUrl("");
      setDirty(false);
      say(`${label} deleted from the scenario.`, true);
    } catch (error) {
      say(error?.message || "Could not delete the institution.");
    } finally {
      setBusy(false);
    }
  };

  const uploadLogo = async (event) => {
    const [file] = Array.from(event.target.files || []);
    event.target.value = "";
    if (!file) return;
    setMessage("");
    try {
      const dataUrl = await readSmallRasterAsDataUrl(file);
      setPendingLogoDataUrl(dataUrl);
      setDirty(true);
      setDraft((current) => ({ ...current, logoUrl: "", logoAsset: true }));
    } catch (error) {
      say(error?.message || "Could not load logo.");
    }
  };

  const setLogo=patch=>{setPendingLogoDataUrl("");setDirty(true);setMessage("");setDraft(current=>({...current,...patch}));};
  const storedLogoPreview = draft.logoAsset === true && draft.id && details?.scenario?.id
    ? `/api/scenarios/${encodeURIComponent(details.scenario.id)}/institution-logo/${encodeURIComponent(draft.id)}`
    : "";
  const previewUrl = pendingLogoDataUrl || storedLogoPreview;

  const memberNames = useMemo(() => institutionMemberNames(draft.membersText), [draft.membersText]);

  const setMemberNames = (names) => edit("membersText", names.join("\n"));

  const addMember = (name) => {
    const next = String(name ?? "").trim();
    if (!next) return;
    const exists = memberNames.some((entry) => entry.toLocaleLowerCase() === next.toLocaleLowerCase());
    if (!exists) setMemberNames([...memberNames, next]);
  };

  // The scenario's polities to pick from, and the members that name none of
  // them, which are kept but flagged before Save.
  const roster = useMemo(() => institutionMemberRoster(world), [world]);
  const pickable = useMemo(() => {
    const taken = new Set(memberNames.map((entry) => entry.toLocaleLowerCase()));
    return roster.filter((polity) => !taken.has(polity.toLocaleLowerCase()));
  }, [roster, memberNames]);
  const unmatched = useMemo(() => new Set(unmatchedInstitutionMembers(memberNames, world)), [memberNames, world]);

  // A member the scenario knows reads by its polity's name on its chip, with
  // the key it is saved under in the tooltip.
  const resolvePolityOption = (value) => polityLookup.get(clean(value).toLocaleLowerCase()) || null;

  const removeMember = (name) => {
    setMemberNames(memberNames.filter((entry) => entry.toLocaleLowerCase() !== name.toLocaleLowerCase()));
  };

  const selectedIsNew = !draft.id && dirty;
  const displayName = clean(draft.name) || "New institution";
  const displaySubtitle = clean(draft.shortName) || (selectedIsNew ? "Unsaved institution" : "Choose an institution to edit");

  const actions=designer?<div className="oh-pwp-save-actions">{dirty&&<strong role="status" className="oh-pwp-dirty-notice">Unsaved changes</strong>}<button className="oh-pwp-save-primary" type="button" disabled={!dirty||blocked} onClick={save}>{busy?"Saving...":"Save institution"}</button><button type="button" disabled={!dirty||blocked} onClick={discard}>Discard</button>{selectedInstitution&&<button type="button" className="oh-pwp-delete-profile" disabled={blocked} onClick={deleteInstitution}>Delete institution</button>}</div>:(              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                {selectedInstitution && (
                  <button disabled={blocked} onClick={deleteInstitution} style={{ ...actionButtonStyle, background: "rgba(248,113,113,0.08)", borderColor: "rgba(248,113,113,0.3)", color: "#fecaca" }} type="button">
                    Delete institution
                  </button>
                )}
                <button disabled={!dirty || blocked} onClick={discard} style={{ ...actionButtonStyle, opacity: !dirty || blocked ? 0.45 : 1 }} type="button">Discard</button>
                <button disabled={!dirty || blocked} onClick={save} style={{ ...actionButtonStyle, background: "var(--oh-grey-raised)", borderColor: "var(--oh-grey-border-strong)", opacity: !dirty || blocked ? 0.5 : 1 }} type="button">{busy ? "Saving..." : "Save institution"}</button>
              </div>);
  const layout=(
        <div className={designer?"oh-politics-workbench":undefined} style={designer?undefined:{ display: "grid", flex: 1, gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(16rem, 0.78fr) minmax(0, 2.22fr)", gridTemplateRows: isMobile ? "minmax(11rem, 16rem) minmax(0, 1fr)" : undefined, minHeight: 0 }}>
          <aside className={designer?"oh-politics-roster":undefined} style={{ borderBottom: isMobile ? "1px solid var(--oh-grey-border)" : undefined, borderRight: isMobile ? undefined : "1px solid var(--oh-grey-border)", display: "flex", flexDirection: "column", minHeight: 0 }}>
            <div style={{ borderBottom: "1px solid var(--oh-grey-border)", display: "grid", gap: "0.45rem", padding: "0.72rem" }}>
              {designer&&<header className="oh-politics-pane-header"><strong>Institutions</strong><small>{rows.length}</small></header>}<input aria-label="Search institutions" onChange={(event) => setQuery(event.target.value)} placeholder="Search institutions..." style={inputStyle} value={query} />
              <button disabled={blocked} onClick={createNew} style={{ ...actionButtonStyle, background: "var(--oh-grey-raised)", borderColor: "var(--oh-grey-border-strong)", width: "100%" }} type="button">+ Create institution</button>
            </div>
            <div style={{ flex: 1, overflowY: "auto", padding: "0.45rem" }}>
              {selectedIsNew && (
                <button className="oh-tap-row" style={{ alignItems: "center", background: "var(--oh-grey-selected)", border: "1px solid var(--oh-grey-border-strong)", borderRadius: "10px", color: "var(--oh-grey-text)", cursor: "pointer", display: "flex", gap: "0.55rem", justifyContent: "space-between", marginBottom: "0.3rem", padding: "0.55rem 0.6rem", textAlign: "left", width: "100%" }} type="button">
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: "0.76rem", fontWeight: 800 }}>New institution</span>
                    <span style={{ color: "var(--oh-grey-muted)", display: "block", fontSize: "0.59rem", marginTop: "0.12rem" }}>Unsaved draft</span>
                  </span>
                  <span style={{ background: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.24)", borderRadius: 999, color: "#fbbf24", flex: "0 0 auto", fontSize: "0.55rem", fontWeight: 900, padding: "0.1rem 0.35rem" }}>NEW</span>
                </button>
              )}
              {filteredRows.length ? filteredRows.map((institution) => {
                const selected = institution.id === selectedId && !selectedIsNew;
                const memberCount = Array.isArray(institution.members) ? institution.members.length : 0;
                return (
                  <button
                    className="oh-tap-row"
                    key={institution.id}
                    onClick={() => chooseInstitution(institution)} disabled={blocked} aria-pressed={selected}
                    style={{ alignItems: "center", background: selected ? "var(--oh-ui-active, var(--oh-grey-selected))" : "transparent", border: `1px solid ${selected ? "var(--oh-ui-accent, var(--oh-grey-border-strong))" : "transparent"}`, borderRadius: "10px", color: "var(--oh-grey-text)", cursor: "pointer", display: "flex", gap: "0.55rem", justifyContent: "space-between", marginBottom: "0.22rem", padding: "0.55rem 0.6rem", textAlign: "left", width: "100%" }}
                    type="button"
                  >
                    {designer&&<InstitutionLogoPreview draft={institution} previewUrl={institution.logoAsset===true&&details?.scenario?.id?`/api/scenarios/${encodeURIComponent(details.scenario.id)}/institution-logo/${encodeURIComponent(institution.id)}`:""} size="2.1rem"/>}<span style={{ minWidth: 0,flex:1 }}>
                      <span style={{ display: "block", fontSize: "0.76rem", fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{institution.shortName || institution.name}</span>
                      <span style={{ color: "var(--oh-grey-muted)", display: "block", fontSize: "0.59rem", marginTop: "0.12rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{institution.name}</span>
                    </span>
                    <span style={{ color: "var(--oh-grey-muted)", flex: "0 0 auto", fontSize: "0.56rem", fontWeight: 800 }}>{memberCount}</span>
                  </button>
                );
              }) : <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.72rem", padding: "1rem 0.5rem", textAlign: "center" }}>{rows.length ? "No institutions match this search." : "No authored institutions yet."}</div>}
            </div>
          </aside>

          <main className={designer?"oh-politics-main":undefined} style={{ minHeight: 0, overflowY: "auto", padding: "0.85rem 1rem 1rem" }}>
            {!designer&&<div style={{ alignItems: "flex-start", background: "var(--oh-grey-bg)", borderBottom: "1px solid var(--oh-grey-border)", display: "flex", flexWrap: "wrap", gap: "0.75rem", justifyContent: "space-between", margin: "-0.85rem -1rem 0.75rem", padding: "0.85rem 1rem 0.72rem", position: "sticky", top: "-0.85rem", zIndex: 3 }}>
              <div style={{ alignItems: "center", display: "flex", gap: "0.7rem", minWidth: 0 }}>
                <InstitutionLogoPreview draft={draft} previewUrl={previewUrl} size="3.4rem" />
                <div style={{ minWidth: 0 }}>
                  <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.42rem" }}>
                    <div style={{ fontSize: "1.05rem", fontWeight: 850, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{displayName}</div>
                    <span style={{ background: selectedIsNew ? "rgba(245,158,11,0.12)" : "rgba(34,197,94,0.12)", border: `1px solid ${selectedIsNew ? "rgba(245,158,11,0.24)" : "rgba(34,197,94,0.24)"}`, borderRadius: 999, color: selectedIsNew ? "#fbbf24" : "#86efac", fontSize: "0.55rem", fontWeight: 900, padding: "0.11rem 0.36rem", textTransform: "uppercase" }}>{selectedIsNew ? "New draft" : "Scenario canon"}</span>
                  </div>
                  <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.63rem", marginTop: "0.16rem" }}>{displaySubtitle}{draft.id ? ` · ${draft.id}` : ""}</div>
                  <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem", lineHeight: 1.4, marginTop: "0.3rem", maxWidth: "48rem" }}>Create institutions that already exist when the scenario begins. Political World may enrich them later while preserving the authored canonical identity, membership and visual assets.</div>
                </div>
              </div>
              {actions}
            </div>}

            {message && (
              <div style={{ background: messageOk ? "rgba(34,197,94,0.08)" : "rgba(248,113,113,0.08)", border: `1px solid ${messageOk ? "rgba(34,197,94,0.2)" : "rgba(248,113,113,0.22)"}`, borderRadius: "10px", color: messageOk ? "#bbf7d0" : "#fecaca", fontSize: "0.68rem", lineHeight: 1.45, marginBottom: "0.7rem", padding: "0.55rem 0.65rem" }}>
                {message}
              </div>
            )}

            {designer?<DesignerInstitutionProfile {...{draft,edit,section,setSection,blocked,previewUrl,selectedIsNew,displayName,memberNames,pickable,unmatched,resolvePolityOption,flagFor,addMember,removeMember,selectedInstitution,setLogo,fileRef,uploadLogo}} Logo={InstitutionLogoPreview}/>:<fieldset disabled={blocked} className="oh-politics-fields" style={{ display: "grid", gap: "0.7rem",border:0,padding:0,margin:0,minWidth:0 }}>
              <details style={sectionStyle} data-politics-section={designer?"identity":undefined} hidden={designer&&section!=="identity"} open={true}>
                <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Identity & lifecycle</summary>
                <div style={{ display: "grid", gap: "0.62rem", gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))", marginTop: "0.7rem" }}>
                  <div style={{ gridColumn: "1 / -1" }}>
                    <label style={labelStyle}>Name</label>
                    <input onChange={(event) => edit("name", event.target.value)} placeholder="e.g. Northern League" style={inputStyle} value={draft.name} />
                  </div>
                  <div>
                    <label style={labelStyle}>Short name</label>
                    <input onChange={(event) => edit("shortName", event.target.value)} placeholder="NL" style={inputStyle} value={draft.shortName} />
                  </div>
                  <div>
                    <label style={labelStyle}>Type</label>
                    <select onChange={(event) => edit("kind", event.target.value)} style={inputStyle} value={draft.kind}>
                      {INSTITUTION_KINDS.map((kind) => <option key={kind} style={optionStyle} value={kind}>{kindLabel(kind)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>Founded</label>
                    <input onChange={(event) => edit("foundedDate", event.target.value)} placeholder="YYYY-MM-DD" style={inputStyle} value={draft.foundedDate} />
                  </div>
                  <div>
                    <label style={labelStyle}>Dissolved</label>
                    <input onChange={(event) => edit("dissolvedDate", event.target.value)} placeholder="Leave blank if active" style={inputStyle} value={draft.dissolvedDate} />
                  </div>
                </div>
              </details>

              <details style={sectionStyle} data-politics-section={designer?"members":undefined} hidden={designer&&section!=="members"} open={true}>
                <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Starting membership ({memberNames.length})</summary>
                <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.64rem", lineHeight: 1.45, marginTop: "0.35rem" }}>Add the polities that belong to this institution when the scenario begins. Existing member roles and statuses are preserved for members that remain in the list.</div>
                <div style={{ marginTop: "0.6rem" }}>
                  <PolityMultiPicker allowUnlisted label="Type a polity name" multiple={false} onChange={addMember} polities={pickable} value="" />
                </div>
                {memberNames.length > 0 ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.6rem" }}>
                    {memberNames.map((name) => {
                      // A member that names no polity keeps its warning and
                      // reads exactly as written; a known one reads by name.
                      const flagged = unmatched.has(name);
                      const option = flagged ? null : resolvePolityOption(name);
                      const label = option?.label || name;
                      return (
                        <span key={name.toLocaleLowerCase()} title={flagged ? "Not a polity in this scenario" : option?.polityKey || name} style={{ alignItems: "center", background: flagged ? "rgba(245,158,11,0.1)" : "rgba(255,255,255,0.05)", border: `1px solid ${flagged ? "rgba(245,158,11,0.38)" : "var(--oh-grey-border)"}`, borderRadius: "999px", color: flagged ? "#fde68a" : undefined, display: "inline-flex", fontSize: "0.66rem", gap: "0.35rem", padding: "0.3rem 0.35rem 0.3rem 0.55rem" }}>
                          {designer&&option&&<PoliticsFlag url={flagFor(option.polityKey)}/>}
                          {flagged && <span aria-hidden="true">⚠</span>}
                          {label}
                          <button aria-label={`Remove ${label}`} onClick={() => removeMember(name)} style={{ background: "transparent", border: 0, color: "var(--oh-grey-muted)", cursor: "pointer", fontSize: "0.8rem", lineHeight: 1, padding: "0 0.15rem" }} type="button">×</button>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <div style={{ background: "var(--oh-grey-surface)", border: "1px dashed var(--oh-grey-border)", borderRadius: "10px", color: "var(--oh-grey-muted)", fontSize: "0.66rem", marginTop: "0.6rem", padding: "0.75rem", textAlign: "center" }}>No starting members added.</div>
                )}
                <details style={{ marginTop: "0.65rem" }}>
                  <summary style={{ color: "var(--oh-grey-muted)", cursor: "pointer", fontSize: "0.65rem", fontWeight: 750 }}>Advanced bulk edit member list</summary>
                  <textarea onChange={(event) => edit("membersText", event.target.value)} placeholder="One polity name per line" style={{ ...inputStyle, minHeight: "6rem", marginTop: "0.45rem", resize: "vertical" }} value={draft.membersText} />
                </details>
                {unmatched.size > 0 && (
                  <div data-institution-unmatched-members="true" style={{ background: "rgba(245,158,11,0.07)", border: "1px solid rgba(245,158,11,0.24)", borderRadius: 10, color: "#fde68a", fontSize: "0.64rem", lineHeight: 1.45, marginTop: "0.55rem", padding: "0.5rem 0.6rem" }}>
                    {unmatched.size === 1
                      ? `${[...unmatched][0]} is not a polity in this scenario. Check the spelling: it is kept as written, and it will vote and count toward quorum as a member.`
                      : `${unmatched.size} members, marked ⚠, are not polities in this scenario. Check the spelling: they are kept as written, and they will vote and count toward quorum as members.`}
                  </div>
                )}
              </details>

              <details style={sectionStyle} data-politics-section={designer?"visual":undefined} hidden={designer&&section!=="visual"} open={designer?true:undefined}>
                <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Visual identity</summary>
                <div style={{ alignItems: "flex-start", display: "grid", gap: "0.8rem", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "auto minmax(0, 1fr)", marginTop: "0.7rem" }}>
                  <InstitutionLogoPreview draft={draft} previewUrl={previewUrl} size="5rem" />
                  <div style={{ display: "grid", gap: "0.55rem", minWidth: 0 }}>
                    <div>
                      <label style={labelStyle}>Historical emblem</label>
                      <select
                        onChange={(event) => {
                          const badgeKey = event.target.value;
                          setPendingLogoDataUrl("");
                          setDirty(true);
                          setDraft((current) => ({ ...current, badgeKey, logoUrl: "", logoAsset: false }));
                        }}
                        style={inputStyle}
                        value={draft.logoUrl || draft.logoAsset ? "" : draft.badgeKey}
                      >
                        <option style={optionStyle} value="">None / custom logo</option>
                        {Object.keys(BUILTIN_INSTITUTION_LOGOS).map((badgeKey) => <option key={badgeKey} style={optionStyle} value={badgeKey}>{badgeKey.toUpperCase()}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={labelStyle}>Custom logo URL or asset path</label>
                      <input onChange={(event) => { setPendingLogoDataUrl(""); setDirty(true); setMessage(""); setDraft((current) => ({ ...current, badgeKey: "", logoUrl: event.target.value, logoAsset: false })); }} placeholder="logos/my-alliance.svg or https://..." style={inputStyle} value={draft.logoUrl} />
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                      <button onClick={() => fileRef.current?.click()} style={actionButtonStyle} type="button">Upload small logo</button>
                      <button onClick={() => { setPendingLogoDataUrl(""); setDirty(true); setDraft((current) => ({ ...current, badgeKey: "", logoUrl: "", logoAsset: false })); }} style={actionButtonStyle} type="button">Clear logo</button>
                      <input accept=".gif,.jpeg,.jpg,.png,.webp" onChange={uploadLogo} ref={fileRef} style={{ display: "none" }} type="file" />
                    </div>
                    <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.61rem", lineHeight: 1.45 }}>PNG, JPEG, WebP and GIF uploads up to 256 KB can travel with the scenario. Use an asset path or URL for SVG or larger artwork.</div>
                  </div>
                </div>
              </details>

              <details style={sectionStyle} data-politics-section={designer?"advanced":undefined} hidden={designer&&section!=="advanced"} open={designer?true:undefined}>
                <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 850 }}>Advanced details</summary>
                <div style={{ display: "grid", gap: "0.55rem", marginTop: "0.65rem" }}>
                  <div>
                    <label style={labelStyle}>Aliases</label>
                    <input onChange={(event) => edit("aliasesText", event.target.value)} placeholder="Comma-separated alternate names" style={inputStyle} value={draft.aliasesText} />
                  </div>
                  <div>
                    <label style={labelStyle}>Author note</label>
                    <textarea onChange={(event) => edit("note", event.target.value)} placeholder="Optional note for scenario authors" style={{ ...inputStyle, minHeight: "5rem", resize: "vertical" }} value={draft.note} />
                  </div>
                  {draft.id && <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.61rem" }}>Canonical id: <code>{draft.id}</code></div>}
                </div>
              </details>
            </fieldset>}
          </main>
          {designer&&<aside className="oh-politics-inspector">
            <header className="oh-politics-pane-header"><strong>Institutions</strong>{dirty&&<small className="oh-pwp-dirty-notice">Unsaved changes</small>}</header>
            <div className="oh-politics-inspector-scroll"><div className="oh-politics-identity"><InstitutionLogoPreview draft={draft} previewUrl={previewUrl} size="4.2rem"/><strong data-no-translate>{displayName}</strong><small data-no-translate>{draft.id}</small></div>
            <PoliticsFacts items={[["Type",kindLabel(draft.kind)],["Institution status",kindLabel(draft.status)],["Founded",draft.foundedDate],["Dissolved",draft.dissolvedDate],["Members",memberNames.length],["Decision rule",kindLabel(draft.charter.votingRule.type.replace(/-/g," "))]]}/>
            <section className="oh-politics-block"><strong>Members</strong><div className="oh-politics-member-preview">{memberNames.slice(0,8).map(name=>{const option=unmatched.has(name)?null:resolvePolityOption(name);return <div key={name}>{option&&<PoliticsFlag url={flagFor(option.polityKey)}/>}<span data-no-translate>{option?.label||name}</span></div>;})}{memberNames.length>8&&<small data-no-translate>+{memberNames.length-8}</small>}</div><button className="oh-ad-back" type="button" onClick={()=>setSection("members")} disabled={blocked}>Members <span aria-hidden="true">&#8594;</span></button></section>
            </div><div className="oh-politics-save">{actions}</div>
          </aside>}
        </div>
  );
  const manager = !designer && managerOpen && typeof document !== "undefined" ? createPortal(
    <div
      aria-label="Institution authoring manager"
      aria-modal="true"
      role="dialog"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeManager();
      }}
      style={{ alignItems: "center", background: "rgba(6,6,7,0.8)", backdropFilter: "blur(14px)", display: "flex", inset: 0, justifyContent: "center", padding: "clamp(0.5rem, 1.8vw, 1.2rem)", position: "fixed", zIndex: 2147483200 }}
    >
      <div data-institution-authoring-manager="true" style={{ ...authoringShellStyle }}>
        <header style={authoringHeaderStyle}>
          <div style={{ minWidth: 0 }}>
            <div style={authoringEyebrowStyle}>Scenario authoring</div>
            <div style={authoringHeadingStyle}>Institutions</div>
            <div style={authoringSubheadingStyle}>{rows.length} institution{rows.length === 1 ? "" : "s"} · {totalMembers} starting membership record{totalMembers === 1 ? "" : "s"}</div>
          </div>
          <button aria-label="Close Institutions manager" className="oh-tap" onClick={closeManager} style={authoringCloseStyle} type="button">×</button>
        </header>

        {layout}
      </div>
    </div>,
    document.body,
  ) : null;

  if(designer)return <div className="oh-politics-host" data-institution-authoring-manager="true">{layout}<DesignerDraftNavigationDialog navigation={navigation} blocked={blocked} name={displayName} message={message} messageOk={messageOk}/></div>;
  return (
    <div style={authoringCardStyle}>
      <div style={authoringCardRow}>
        <div style={authoringCardCopy}>
          <div style={authoringTitleStyle}>Institutions</div>
          <div style={authoringDescriptionStyle}>Create institutions that already exist when the scenario begins. Political World generation may enrich membership and governance later, but it will preserve the identity and artwork you author here.</div>
          <div style={authoringMetaStyle}>{rows.length} institution{rows.length === 1 ? "" : "s"} configured · {totalMembers} starting member{totalMembers === 1 ? "" : "s"}.</div>
        </div>
        <button onClick={() => setManagerOpen(true)} style={{ ...actionButtonStyle, background: "var(--oh-grey-raised)", borderColor: "var(--oh-grey-border-strong)", flex: "0 0 auto" }} type="button">Manage institutions</button>
      </div>
      {!rows.length && (
        <div style={{ background: "var(--oh-grey-surface)", border: "1px solid var(--oh-grey-border)", borderRadius: 12, color: "var(--oh-grey-muted)", fontSize: "0.7rem", lineHeight: 1.5, marginTop: "0.75rem", padding: "0.65rem 0.7rem" }}><strong>No institutions created yet.</strong> Open the manager to author one manually, or leave this empty and let Political World generation establish relevant institutions later.</div>
      )}
      {manager}
    </div>
  );
}
