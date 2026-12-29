/*! Open Historia — Country political overview / party landscape */
// The Political World of a country (runtime/politicalActors.js), as the Stats
// pane's Politics view shows it. Its parties and government carry what the
// Politics tab once kept apart: native names, the ten ideologies, roles, seats,
// the legislature and the next election ("add the new politics thing into the
// political world and just make it an enhancement of that", the owner,
// 2026-11-03). A country whose parties lack them can have them filled in on
// the player's asking (onCompile: Game/AI/gameplay.js assessPoliticalLandscape).
import React, { useEffect, useMemo, useState, useRef, useId } from "react";
import { createPortal } from "react-dom";
import { useBackToClose } from "../../runtime/backToClose.js";
import { DomesticEconomy } from "./DomesticEconomy.jsx";
import { countryParliament, countrySupportSegments } from "./countryParliament.js";
import { buildExecutiveOfficePresentation, buildGovernmentPartyPresentation, buildPoliticalLandscapeViews } from "../../runtime/politicalPresentation.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { electionScheduleLabel } from "../../runtime/electionSchedule.js";
import { PARTY_ROLE_LABELS, findIdeology } from "../../runtime/politics.js";
import { partiesCompiled } from "../../runtime/politicalLandscapeFold.js";
import { uiString } from "../../runtime/translator.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value.map(clean).filter(Boolean) : (clean(value) ? [clean(value)] : []));

const sectionLabel = {
  color: "var(--oh-ui-accent, #aac8dc)",
  fontSize: "0.65rem",
  fontWeight: 850,
  letterSpacing: "0.1em",
  textTransform: "uppercase",
};

const card = {
  background: "rgba(255,255,255,0.042)",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "12px",
};

const officeholderName = (value) => {
  if (typeof value === "string") return clean(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  return clean(value.name || value.id);
};

const stableHue = (value) => {
  let hash = 2166136261;
  for (const char of clean(value)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash >>> 0) % 360;
};

const partyColor = (party) => {
  const authored = clean(party?.color);
  if (/^#[0-9a-f]{3,8}$/i.test(authored) || /^rgb(a)?\(/i.test(authored) || /^hsl(a)?\(/i.test(authored)) return authored;
  if (party?.isOther) return "rgba(148,163,184,0.72)";
  return `hsl(${stableHue(party?.id || party?.name)} 68% 58%)`;
};

const formatSupport = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return Number.isInteger(number) ? `${number}%` : `${number.toFixed(1)}%`;
};

const parliamentLabels = { government:"Governing coalition", opposition:"Opposition", unaligned:"Other parties", independent:"Independent seats", vacant:"Vacant seats", unspecified:"Unspecified representation" };
const groupColor = group => group.party ? partyColor(group.party) : group.key === "vacant" ? "var(--oh-ui-bg,#151923)" : group.key === "independent" ? "var(--oh-ui-muted,#a0a9b5)" : "var(--oh-grey-border-strong,#555a68)";
const groupName = group => group.party?.name || parliamentLabels[group.key];
const majorityLabel = value => value === "majority" ? "Seat majority" : value === "below" ? "Below seat majority" : "Parliamentary majority undetermined";

// Alignment is presentation, not party identity. Keep both summary and role labels consistent.
const GOVERNMENT_TONE = "var(--oh-ui-accent,#8acde6)";
const OPPOSITION_TONE = "var(--oh-ui-muted,#a0a9b5)";
const balanceColor = group => group.key === "government" ? GOVERNMENT_TONE : group.key === "opposition" ? OPPOSITION_TONE : groupColor(group);
const LegislativeStrip = ({ chamber, detailed=false }) => (
  <div className="oh-country-seat-track" aria-label="Legislative seats">
    {(detailed||!chamber.electoral?chamber.groups:chamber.balance).map(group => <span key={group.key} data-kind={group.alignment} title={groupName(group)+": "+group.seats} style={{flex:group.seats,backgroundColor:detailed||!chamber.electoral?groupColor(group):balanceColor(group)}}/>)}
    {chamber.majority !== null && <i title={uiString("Majority: {{count}} seats",{count:chamber.majority})} style={{left:(chamber.majority/chamber.capacity*100)+"%"}}/>}
  </div>
);

const ParliamentDetail = ({ chamber, legislature, onClose }) => {
  const ref = useRef(null);
  const titleId = useId();
  const [selected, setSelected] = useState("");
  const [hovered, setHovered] = useState("");
  const close = () => { if(ref.current?.open)ref.current.close();onClose(); };
  useBackToClose(true,close);
  useEffect(()=>{const dialog=ref.current;dialog.showModal();return()=>{if(dialog.open)dialog.close();};},[]);
  const active = hovered || selected;
  const activeGroup = chamber.groups.find(group=>group.key===active);
  const selectedGroup = chamber.groups.find(group=>group.key===selected);
  const dotGroup = dot => dot.partyIndex!==null ? chamber.groups[dot.partyIndex] : chamber.groups.find(g=>g.key===(dot.seatKind||"unspecified"));
  const toggle = key => setSelected(value=>value===key?"":key);
  const radius = Math.min(4.5, 50/Math.sqrt(chamber.capacity));
  return createPortal(<dialog data-oh-part="country.parliamentWindow" ref={ref} className="oh-country-parliament-dialog" aria-labelledby={titleId} onCancel={e=>{e.preventDefault();e.stopPropagation();close();}} onKeyDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
    <header data-oh-part="country.parliamentHeader" className="oh-country-parliament-heading"><div><div className="oh-country-politics-kicker">Legislature</div><h2 id={titleId}>{legislature || uiString("Parliament")}</h2><p>{uiString("{{count}} seats",{count:chamber.capacity})}</p></div><button data-oh-part="country.parliamentClose" autoFocus type="button" className="oh-country-politics-button" onClick={close} aria-label={uiString("Close")}>Close</button></header>
    <div className="oh-country-parliament-scroll">
      <div className="oh-country-parliament-summary">
        {chamber.electoral && <><div><small>Governing coalition</small><strong data-no-translate>{chamber.coalitionSeats==null?"\u2014":(chamber.coalitionPartial?"\u2265 ":"")+chamber.coalitionSeats}</strong></div><div><small>Opposition</small><strong data-no-translate>{chamber.oppositionPartial?(chamber.opposition>0?"\u2265 "+chamber.opposition:"\u2014"):chamber.opposition}</strong></div><div><small>Majority threshold</small><strong data-no-translate>{chamber.majority}</strong></div></>}
        {!chamber.electoral && <div><small>Legislative seats</small><strong data-no-translate>{chamber.capacity}</strong></div>}
      </div>
      {chamber.dots ? <svg className="oh-country-hemicycle" role="img" aria-label={uiString("Parliamentary seating diagram")} viewBox="0 0 320 166">
        {chamber.dots.map((dot,index)=>{const group=dotGroup(dot);return <circle key={index} cx={dot.x} cy={dot.y} r={radius} fill={groupColor(group)} stroke={group.key==="vacant"||group.key==="unspecified"?"var(--oh-ui-muted,#a0a9b5)":"none"} strokeWidth=".55" opacity={active&&active!==group.key?0.25:1} onClick={()=>toggle(group.key)} onMouseEnter={()=>setHovered(group.key)} onMouseLeave={()=>setHovered("")}><title>{groupName(group)}</title></circle>;})}
        <text x="160" y="146" textAnchor="middle" fill="var(--oh-ui-text,#fff)" fontSize="18" fontWeight="800" data-no-translate>{activeGroup?.seats??chamber.capacity}</text>
        <text x="160" y="159" textAnchor="middle" fill="var(--oh-ui-muted,#aaa)" fontSize="8">{uiString("Seats")}</text>
      </svg> : <LegislativeStrip chamber={chamber} detailed/>}
      {chamber.electoral && <div className="oh-country-majority-note" data-majority={chamber.majorityStatus}>{majorityLabel(chamber.majorityStatus)}</div>}
      <div className="oh-country-parliament-table">
        <div className="oh-country-parliament-row oh-country-parliament-table-head"><span>Political group</span><span>Seats</span></div>
        {chamber.groups.map(group=><button data-oh-part="country.parliamentGroup" type="button" key={group.key} aria-pressed={selected===group.key} onClick={()=>toggle(group.key)} onMouseEnter={()=>setHovered(group.key)} onMouseLeave={()=>setHovered("")} className="oh-country-parliament-row"><span><i style={{backgroundColor:groupColor(group)}} data-kind={group.alignment}/><span><strong>{groupName(group)}</strong>{group.party && chamber.electoral && <small style={{color:group.alignment==="government"?GOVERNMENT_TONE:group.alignment==="opposition"?OPPOSITION_TONE:undefined}}>{parliamentLabels[group.alignment]}</small>}</span></span><strong data-no-translate>{group.seats}</strong></button>)}
      </div>
      {selectedGroup?.party && <div className="oh-country-parliament-party-detail"><h3 data-no-translate>{selectedGroup.party.name}</h3><PartyMore party={selectedGroup.party}/></div>}
    </div>
  </dialog>,document.body);
};

// A small seating plan on the main page uses the very same public seats
// and colours as the detailed chamber. One path per group bounds DOM cost.
const ChamberPreview = ({ chamber }) => {
  const paths = useMemo(() => {
    const groups = new Map();
    for (const dot of chamber.dots) {
      const group = dot.partyIndex === null
        ? chamber.groups.find(row => row.key === (dot.seatKind || "unspecified")) : chamber.groups[dot.partyIndex];
      if (group) groups.set(group, (groups.get(group) || "") + "M" + dot.x + " " + dot.y + "h.01");
    }
    return [...groups];
  }, [chamber]);
  return <svg className="oh-chamber-preview" role="img" aria-label={uiString("Parliamentary seating diagram")} viewBox="0 0 320 166"
    strokeLinecap="round" strokeWidth={Math.min(10, 112 / Math.sqrt(chamber.capacity))}>
    {paths.map(([group, d]) => <path key={group.key} d={d} stroke={groupColor(group)}><title>{groupName(group)} · {group.seats}</title></path>)}
  </svg>;
};

const LegislatureOverview = ({ profile }) => {
  const chamber = useMemo(()=>countryParliament(profile),[profile]);
  const [open,setOpen]=useState(false);
  const legislature=clean(profile?.government?.legislature);
  if(!legislature && !chamber.capacity)return null;
  return <section data-oh-part="country.legislature" className="oh-country-legislature">
    <div className="oh-country-politics-section-head"><span className="oh-country-politics-kicker">Legislature</span><span>{legislature}{chamber.capacity? " \u00b7 "+uiString("{{count}} seats",{count:chamber.capacity}):""}</span></div>
    <div className="oh-country-legislature-body">
      {chamber.valid ? <>
        <div className="oh-country-legislature-top">
          {chamber.dots && <ChamberPreview chamber={chamber} />}
          <div><small>{chamber.electoral?"Governing coalition":"Legislative seats"}</small><div className="oh-country-legislature-value"><strong data-no-translate>{chamber.electoral?(chamber.coalitionSeats==null?"\u2014":(chamber.coalitionPartial?"\u2265 ":"")+chamber.coalitionSeats):chamber.capacity}</strong>{chamber.electoral&&<span data-no-translate>/ {chamber.capacity}</span>}</div></div>
          {chamber.electoral&&<div className="oh-country-legislature-threshold"><strong>{uiString("Majority: {{count}} seats",{count:chamber.majority})}</strong><small data-majority={chamber.majorityStatus}>{majorityLabel(chamber.majorityStatus)}</small></div>}
        </div>
        <LegislativeStrip chamber={chamber}/>
        <div className="oh-country-legislature-footer">
          {chamber.electoral&&<div><span>Opposition</span> <strong data-no-translate>{chamber.oppositionPartial?(chamber.opposition>0?"\u2265 "+chamber.opposition:"\u2014"):chamber.opposition}</strong></div>}
          <button data-oh-part="country.viewParliament" type="button" className="oh-country-politics-button" onClick={()=>setOpen(true)}>View parliament <span aria-hidden="true">{"\u203a"}</span></button>
        </div>
        {open&&<ParliamentDetail chamber={chamber} legislature={legislature} onClose={()=>setOpen(false)}/>}
      </>:<p>Parliamentary composition unavailable.</p>}
    </div>
  </section>;
};

const PopularSupportBar = ({ entries, selectedId, hoveredId, onSelect, onHover }) => {
  const segments = countrySupportSegments(entries);
  if(!segments)return <div className="oh-country-support-unavailable">Support estimates are inconsistent.</div>;
  const active = segments.find(p=>p.id===(hoveredId||selectedId));
  return <div data-oh-part="country.supportChart" className="oh-country-support-chart">
    <div className="oh-country-support-heading"><span>Popular support</span>{active&&<strong data-no-translate>{active.shortName||active.name} {"\u00b7"} {formatSupport(active.support)}</strong>}</div>
    <div className="oh-country-support-track" role="group" aria-label="Political party support">
      {segments.map(party=><button data-oh-part="country.supportParty" type="button" key={party.id} aria-label={party.name+", "+formatSupport(party.support)} aria-pressed={selectedId===party.id} title={party.name+": "+formatSupport(party.support)} onMouseEnter={()=>onHover(party.id)} onMouseLeave={()=>onHover("")} onClick={()=>onSelect(party.id)} style={{flex:"0 0 "+party.chartPercent+"%",backgroundColor:partyColor(party)}}/>)}
    </div>
  </div>;
};

const Badge = ({ children, tone = "rgba(255,255,255,0.06)", border = "var(--oh-grey-border)", color = "var(--oh-grey-text)" }) => (
  <span style={{ background: tone, border: `1px solid ${border}`, borderRadius: "999px", color, fontSize: "0.58rem", fontWeight: 750, padding: "0.12rem 0.38rem" }}>
    {children}
  </span>
);

const DetailList = ({ title, values }) => {
  const items = list(values);
  if (!items.length) return null;
  return (
    <div style={{ marginTop: "0.65rem" }}>
      <div style={{ ...sectionLabel, fontSize: "0.56rem" }}>{title}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.28rem", marginTop: "0.32rem" }}>
        {items.map((item) => (
          <div key={item} style={{ color: "rgba(255,255,255,0.68)", fontSize: "0.68rem", lineHeight: 1.4 }}>• {item}</div>
        ))}
      </div>
    </div>
  );
};

// Government and opposition share their balance-strip tones; other statuses retain their meaning.
const ROLE_TONES = {
  governing: GOVERNMENT_TONE,
  coalition: GOVERNMENT_TONE,
  opposition: OPPOSITION_TONE,
  extraParliamentary: "#94a3b8",
  underground: "#9aa1ab",
  exile: "#9aa1ab",
  banned: "#f87171",
};
// Its role: governing references take precedence; absent affiliation is not opposition.
const roleOf = (party) => (party?.ruling ? "governing" : party?.coalition ? "coalition" : PARTY_ROLE_LABELS[party?.role] ? party.role : "");

// What a party row opens onto: what the row does not already say (its description, the words of its outlook, its
// priorities and foreign policy), from the Political World.
const PartyMore = ({ party }) => {
  if (party.isOther) {
    return (
      <div style={{ padding: "0 0.65rem 0.6rem" }}>
        {party.members?.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.38rem" }}>
            {party.members.map((member) => (
              <div key={member.id} style={{ alignItems: "center", display: "flex", gap: "0.45rem", justifyContent: "space-between" }}>
                <span style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.68rem" }}>{member.name}</span>
                <span style={{ color: "rgba(255,255,255,0.48)", fontSize: "0.65rem", fontWeight: 800 }}>{formatSupport(member.support)}</span>
              </div>
            ))}
          </div>
        )}
        {party.unlistedSupport > 0.05 && (
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.62rem", lineHeight: 1.42, marginTop: "0.58rem" }}>
            {formatSupport(party.unlistedSupport)} is not individually represented in the current public political profile.
          </div>
        )}
      </div>
    );
  }
  const family = findIdeology(party.ideologyFamily);
  // (The ten ideologies' own name and the subideology stand for the free text where it only repeats them.)
  const ideology = list(party.ideology).filter((item) => item.toLowerCase() !== String(family?.name ?? "").toLowerCase() && item.toLowerCase() !== String(party.subideology ?? "").toLowerCase());
  const ideologyText = list(party.ideology).join(", ") || clean(party.subideology) || family?.name || "";
  const politicalPosition = clean(party.politicalPosition) || (family && ideologyText.toLowerCase() !== family.name.toLowerCase() ? family.name : "");
  const leader = officeholderName(party.leader);
  const hasDetail = ideologyText || politicalPosition || leader || party.founded || ideology.length || party.publicDescription || party.goals?.length || party.publicPriorities?.length || party.publicForeignPolicy?.length;
  return (
    <div style={{ padding: "0 0.65rem 0.62rem" }}>
      {(ideologyText||politicalPosition||leader||party.founded)&&<div className="oh-country-party-extra">
        {(ideologyText||politicalPosition)&&<div data-no-translate>{[ideologyText,politicalPosition].filter(Boolean).join(" \u00b7 ")}</div>}
        {leader&&<div>Leader: <span data-no-translate>{leader}</span></div>}
        {clean(party.founded)&&<div>Founded {party.founded}</div>}
      </div>}
      {party.publicDescription && <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.67rem", lineHeight: 1.46 }}>{party.publicDescription}</div>}
      {ideology.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.28rem", marginTop: "0.45rem" }}>
          {ideology.map((item) => <Badge key={item}>{item}</Badge>)}
        </div>
      )}
      <DetailList title="Public priorities" values={party.publicPriorities?.length ? party.publicPriorities : party.goals} />
      <DetailList title="Foreign-policy outlook" values={party.publicForeignPolicy} />
      {!hasDetail && (
        <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.64rem", lineHeight: 1.42 }}>
          No additional public party information is currently available.
        </div>
      )}
    </div>
  );
};

// Compact political roster; expanded details retain ideology, leadership, founding and public outlook.
const PartyRow = ({ party, open, onToggle, onHover = () => {} }) => {
  const abbreviations = [...new Set([party.shortNameNative, party.shortName].map(clean).filter(Boolean))].join(" · ");
  const role = roleOf(party);
  const seats = Number.isFinite(party.seats) ? party.seats : null;
  return (
    <div data-oh-part="country.partyRow" className="oh-country-party-row" style={{ borderLeft: `3px solid ${partyColor(party)}` }}>
      <button data-oh-part="country.partyToggle"
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        onMouseEnter={() => onHover(party.id)}
        onMouseLeave={() => onHover("")}
        style={{ background: open ? "rgba(255,255,255,0.04)" : "transparent", border: 0, color: "inherit", cursor: "pointer", display: "block", padding: "0.55rem 0.65rem", textAlign: "left", width: "100%" }}
      >
        <div style={{ alignItems: "flex-start", display: "flex", gap: "0.6rem", justifyContent: "space-between" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: "rgba(255,255,255,0.9)", fontSize: "0.74rem", fontWeight: 800 }}>
              {party.isOther
                ? <span>Other political support</span>
                : <span data-no-translate>{party.name}{abbreviations && <span style={{ color: "rgba(255,255,255,0.45)", fontWeight: 700 }}> ({abbreviations})</span>}</span>}
            </div>
            {!party.isOther && <div className="oh-country-party-subline">{role&&<span className="oh-country-party-role" style={{color:ROLE_TONES[role]}}>{PARTY_ROLE_LABELS[role]}</span>}{clean(party.nameNative)&&clean(party.nameNative)!==clean(party.name)&&<span data-no-translate className="oh-country-party-native">{party.nameNative}</span>}{party.supportApproximate&&<span className="oh-country-party-estimate">Approximate</span>}</div>}
          </div>
          <span className="oh-country-party-values"><span data-no-translate>{party.isOther?"":seats??"—"}</span><span data-no-translate>{formatSupport(party.support)}</span></span>
        </div>
      </button>
      {open && <PartyMore party={party} />}
    </div>
  );
};

const PowerBlocDetail = ({ bloc, onClose }) => {
  if (!bloc) return null;
  const ideology = list(bloc.ideology);
  const hasDetail = bloc.leader || bloc.kind || bloc.status || ideology.length || bloc.publicDescription || bloc.goals?.length || bloc.publicPriorities?.length || bloc.publicForeignPolicy?.length;
  return (
    <div data-oh-part="country.blocDetail" style={{ ...card, marginTop: "0.7rem", padding: "0.76rem 0.8rem" }}>
      <div style={{ alignItems: "flex-start", display: "flex", gap: "0.55rem", justifyContent: "space-between" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
            <span style={{ color: "rgba(255,255,255,0.95)", fontSize: "0.8rem", fontWeight: 850 }}>{bloc.name}</span>
            {bloc.kind && <Badge>{bloc.kind}</Badge>}
            {bloc.status && <Badge tone="rgba(245,158,11,0.12)" border="rgba(245,158,11,0.25)" color="#fde68a">{bloc.status}</Badge>}
          </div>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.66rem", fontWeight: 800, marginTop: "0.15rem" }}>
            {bloc.displayValue || "Influence not quantified"}{bloc.displayValue ? " influence" : ""}
            {bloc.influenceApproximate && <span style={{ color: "rgba(253,230,138,0.62)", fontSize: "0.56rem", marginLeft: "0.35rem", textTransform: "uppercase" }}>Approximate</span>}
          </div>
        </div>
        <button data-oh-part="country.blocClose" type="button" onClick={onClose} aria-label="Close power bloc details" style={{ background: "none", border: 0, color: "rgba(255,255,255,0.42)", cursor: "pointer", fontSize: "0.9rem", padding: 0 }}>×</button>
      </div>

      {bloc.publicDescription && <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.67rem", lineHeight: 1.46, marginTop: "0.55rem" }}>{bloc.publicDescription}</div>}
      {bloc.leader && (
        <div style={{ display: "grid", gap: "0.2rem", gridTemplateColumns: "5.6rem minmax(0,1fr)", marginTop: "0.58rem" }}>
          <span style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.62rem", fontWeight: 750 }}>Leading figure</span>
          <span style={{ color: "rgba(255,255,255,0.76)", fontSize: "0.66rem", fontWeight: 700 }}>{bloc.leader}</span>
        </div>
      )}
      {ideology.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.28rem", marginTop: "0.58rem" }}>
          {ideology.map((item) => <Badge key={item}>{item}</Badge>)}
        </div>
      )}
      <DetailList title="Public priorities" values={bloc.publicPriorities?.length ? bloc.publicPriorities : bloc.goals} />
      <DetailList title="Foreign-policy outlook" values={bloc.publicForeignPolicy} />
      {!hasDetail && (
        <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.64rem", lineHeight: 1.42, marginTop: "0.58rem" }}>
          No additional public information about this power bloc is currently available.
        </div>
      )}
    </div>
  );
};

const PowerBlocLedger = ({ entries, selectedId, onSelect, onHover }) => (
  <div className="oh-country-bloc-ledger" role="list" aria-label="Recorded political influence">
    {entries.map((bloc) => {
      const quantified = Number.isFinite(bloc.influence);
      return (
        <div key={bloc.id} className="oh-country-bloc-entry" role="listitem" data-expanded={selectedId === bloc.id ? "true" : undefined}>
          <button data-oh-part="country.bloc"
            type="button"
            className="oh-country-bloc-button"
            aria-expanded={selectedId === bloc.id}
            onClick={() => onSelect(bloc.id)}
            onMouseEnter={() => onHover(bloc.id)}
            onMouseLeave={() => onHover("")}
          >
            <div className="oh-country-bloc-heading">
              <span data-no-translate className="oh-country-bloc-name">{bloc.name}</span>
              <span data-no-translate className="oh-country-bloc-value">{bloc.displayValue || "Not quantified"}</span>
            </div>
            {quantified ? (
              <div className="oh-country-bloc-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={bloc.influence} aria-label={`${bloc.name}: ${bloc.displayValue} influence`}>
                <div className="oh-country-bloc-fill" style={{ backgroundColor: partyColor(bloc), width: `${bloc.influence}%` }} />
              </div>
            ) : (
              <div className="oh-country-bloc-qualitative">
                {bloc.influenceLabel ? "Qualitative influence assessment" : "No numeric influence recorded"}
              </div>
            )}
            {(bloc.kind || bloc.leader || bloc.status) && (
              <div className="oh-country-bloc-meta">
                {bloc.kind && <span data-no-translate>{bloc.kind.replaceAll("_", " ")}</span>}
                {bloc.leader && <span data-no-translate>{bloc.leader}</span>}
                {bloc.status && <span data-no-translate>{bloc.status}</span>}
              </div>
            )}
            {bloc.influenceApproximate && <div className="oh-country-bloc-approximate">Approximate</div>}
          </button>
          {selectedId === bloc.id && <PowerBlocDetail bloc={bloc} onClose={() => onSelect(bloc.id)} />}
        </div>
      );
    })}
  </div>
);

const GovernmentOverview = ({ profile, fallbackGovernment, fallbackLeader }) => {
  const government = profile?.government || {};
  const form = clean(government.form || fallbackGovernment);
  const {headOfState,headOfGovernment,leader} = buildExecutiveOfficePresentation(profile,fallbackLeader);
  const governmentParties = buildGovernmentPartyPresentation(profile);
  const nextElection = electionScheduleLabel(government.nextElection);
  if(!form&&!headOfState&&!headOfGovernment&&!leader&&!governmentParties.names.length&&!nextElection)return null;
  return <section data-oh-part="country.government" className="oh-country-executive">
    <div className="oh-country-politics-section-head"><span className="oh-country-politics-kicker">Government</span><span>{form}</span></div>
    <div className="oh-country-executive-body">
      <div className="oh-country-executive-offices">
        {headOfState&&<div><small>Head of state</small><strong data-no-translate>{headOfState}</strong></div>}
        {headOfGovernment&&<div><small>Head of government</small><strong data-no-translate>{headOfGovernment}</strong></div>}
        {leader&&<div><small>Leader</small><strong data-no-translate>{leader}</strong></div>}
      </div>
      {(governmentParties.names.length>0||nextElection)&&<div className="oh-country-executive-bottom">
        {governmentParties.names.length>0&&<div><small>{governmentParties.names.length>1?"Governing coalition":"Government"}</small><div className="oh-country-coalition-names">{governmentParties.names.map((name,i)=>{const party=profile?.parties?.find(p=>p.id===governmentParties.ids[i]);return <span key={governmentParties.ids[i]} data-no-translate>{party&&<i style={{backgroundColor:partyColor(party)}}/>}{name}</span>;})}</div></div>}
        {nextElection&&<div><small>Next election</small><strong>{nextElection}</strong></div>}
      </div>}
    </div>
  </section>;
};

// Fill in a country's parties (their seats, roles and ideologies, the legislature and the next election), or read
// them afresh: one AI request, on the player's asking (onCompile).
// `once`: a shared game, where parties filled in stand for everyone, as a stat sheet does: there is nothing to read
// again.
const PartiesCompile = ({ profile, onCompile, compiling = false, error = "", once = false }) => {
  if (typeof onCompile !== "function") return null;
  const detailed = partiesCompiled(profile);
  if (detailed && once) return null;
  return (
    <div className="oh-country-politics-secondary" style={{ ...card, marginTop: "0.65rem", padding: "0.6rem 0.78rem" }}>
      {compiling && <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.68rem" }}>Compiling the government and parties…</div>}
      {!compiling && !detailed && (
        <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.68rem", lineHeight: 1.4 }}>
          Its parties' seats, roles and ideologies have not been filled in yet. Filling them in asks the AI once.
        </div>
      )}
      {!compiling && (
        <button data-oh-part="country.partiesCompile"
          type="button"
          className="oh-tap-row"
          onClick={onCompile}
          style={{ background: "none", border: "none", color: "#93c5fd", cursor: "pointer", fontSize: "0.72rem", fontWeight: 700, marginTop: detailed ? 0 : "0.4rem", padding: 0 }}
        >{detailed ? "Compile the government and parties again" : "Compile parties"}</button>
      )}
      {error && !compiling && <div role="alert" style={{ color: "#fca5a5", fontSize: "0.68rem", marginTop: "0.35rem" }}>{error}</div>}
    </div>
  );
};

// A long list shows its first rows and a toggle for the rest, so a badge
// counting fourteen never sits over ten rows with no way to the others.
const moreToggleStyle = {
  alignSelf: "flex-start",
  background: "transparent",
  border: 0,
  color: "rgba(255,255,255,0.55)",
  cursor: "pointer",
  fontSize: "0.6rem",
  fontWeight: 760,
  marginTop: "0.1rem",
  padding: "0.15rem 0",
};

const INSTITUTIONS_SHOWN = 3;
const FINDINGS_SHOWN = 4;

const InstitutionPortfolio = ({ rows = [] }) => {
  const [showAll, setShowAll] = useState(false);
  const items = Array.isArray(rows) ? rows : [];
  if (!items.length) return null;
  const lifecycleLabel = (entry) => {
    const current = entry?.member;
    if (current) return `${current.status || "member"}${current.role && current.role !== "member" ? ` / ${current.role}` : ""}`;
    const last = [...(entry?.history || [])].reverse().find(Boolean);
    if (!last) return "historical";
    if (["left", "withdrawn", "expelled"].includes(last.action)) return `former member · ${last.action}`;
    return last.action || "historical";
  };
  return (
    <section data-oh-part="country.institutionLedger" className="oh-country-institution-ledger">
      <div className="oh-country-institution-heading">
        <div style={{ minWidth: 0 }}>
          <div style={sectionLabel}>Institutions</div>
          <div style={{ color: "rgba(255,255,255,0.39)", fontSize: "0.61rem", marginTop: "0.2rem" }}>Memberships and institutional history</div>
        </div>
        <span data-no-translate className="oh-country-institution-count">{items.length}</span>
      </div>
      <div className="oh-country-institution-list">
        {(showAll ? items : items.slice(0, INSTITUTIONS_SHOWN)).map((entry) => {
          const institution = entry?.institution || {};
          const pending = (entry?.cases || []).filter((item) => ["pending", "negotiating", "pending-approval"].includes(String(item?.status || "").toLowerCase()));
          const recent = [...(entry?.history || [])].reverse()[0];
          return (
            <div key={institution.id || institution.name} className="oh-country-institution-row" data-active={entry?.member ? "true" : "false"}>
              <span className="oh-country-institution-dot" aria-hidden="true" />
              <div className="oh-country-institution-main">
                <div className="oh-country-institution-name">{institution.name || institution.id}</div>
                <div className="oh-country-institution-meta">
                  {[entry?.member?.sinceDate ? `since ${(formatGameDateReadable(entry.member.sinceDate) || entry.member.sinceDate)}` : "", pending.length ? `${pending.length} pending lifecycle matter${pending.length === 1 ? "" : "s"}` : "", recent?.date && !entry?.member ? `last change ${(formatGameDateReadable(recent.date) || recent.date)}` : ""].filter(Boolean).join(" · ") || (institution.kind || "institution")}
                </div>
                {pending.slice(0, 2).map((item) => (
                  <div key={item.id} className="oh-country-institution-pending">• {item.kind} · {item.status}{item.requestedStatus ? ` · ${item.requestedStatus}` : ""}</div>
                ))}
              </div>
              <span className="oh-country-institution-status">{lifecycleLabel(entry)}</span>
            </div>
          );
        })}
      </div>
      {items.length > INSTITUTIONS_SHOWN && (
        <button data-oh-part="country.institutionsMore" onClick={() => setShowAll((open) => !open)} className="oh-country-institution-more" type="button">
          {showAll ? "Show fewer" : `Show all (${items.length})`}
        </button>
      )}
    </section>
  );
};

const IntelligenceAssessment = ({ intelligence }) => {
  const [showAllFindings, setShowAllFindings] = useState(false);
  if (!intelligence) return null;
  const allFindings = Array.isArray(intelligence.findings) ? intelligence.findings : [];
  const findings = showAllFindings ? allFindings : allFindings.slice(0, FINDINGS_SHOWN);
  return (
    <div data-oh-part="country.intelligenceReport" className="oh-country-politics-secondary" style={{ ...card, background: "rgba(255,255,255,0.025)", borderColor: "var(--oh-grey-border)", marginTop: "0.85rem", padding: "0.72rem 0.78rem" }}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.35rem", justifyContent: "space-between" }}>
        <div style={{ ...sectionLabel, color: "var(--oh-grey-text)" }}>🕵 Intelligence assessment</div>
        {intelligence.confidence && <Badge>{intelligence.confidence} confidence</Badge>}
      </div>
      {intelligence.summary && <div style={{ color: "rgba(255,255,255,0.72)", fontSize: "0.69rem", lineHeight: 1.48, marginTop: "0.48rem" }}>{intelligence.summary}</div>}
      {findings.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.46rem", marginTop: "0.58rem" }}>
          {findings.map((finding, index) => (
            <div key={`${finding.topic || "finding"}-${index}`} style={{ borderLeft: "2px solid rgba(255,255,255,0.22)", paddingLeft: "0.55rem" }}>
              {finding.topic && <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.58rem", fontWeight: 800 }}>{finding.topic}</div>}
              <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.65rem", lineHeight: 1.43, marginTop: finding.topic ? "0.12rem" : 0 }}>{finding.text}</div>
            </div>
          ))}
          {allFindings.length > FINDINGS_SHOWN && (
            <button data-oh-part="country.findingsMore" onClick={() => setShowAllFindings((open) => !open)} style={moreToggleStyle} type="button">
              {showAllFindings ? "Show fewer" : `Show all findings (${allFindings.length})`}
            </button>
          )}
        </div>
      )}
      {(intelligence.source || intelligence.gatheredAt || intelligence.stale) && (
        <div style={{ color: intelligence.stale ? "#fbbf24" : "rgba(255,255,255,0.34)", fontSize: "0.57rem", lineHeight: 1.38, marginTop: "0.58rem" }}>
          {[intelligence.source, intelligence.gatheredAt ? `Report ${intelligence.gatheredAt}` : "", intelligence.stale ? "Stale" : ""].filter(Boolean).join(" · ")}
        </div>
      )}
    </div>
  );
};

export default function PoliticalOverview({ profile, economy, onOpenAdvisor, fallbackGovernment = "", fallbackLeader = "", intelligence = null, institutions = [], onCompile = null, compiling = false, compileError = "", compileOnce = false }) {
  const views = useMemo(() => buildPoliticalLandscapeViews(profile), [profile]);
  const polityKey = clean(profile?.polityKey || profile?.name);
  const [viewChoice, setViewChoice] = useState({ polityKey: "", value: "" });
  const activeView = views.canSwitch && viewChoice.polityKey === polityKey && views[viewChoice.value]
    ? viewChoice.value : views.defaultView;
  const landscape = views[activeView] || null;
  const [selectedId, setSelectedId] = useState("");
  const [hoveredId, setHoveredId] = useState("");
  const chooseView = (value) => {
    if (value === activeView || !views[value]) return;
    setViewChoice({ polityKey, value });
    setSelectedId("");
    setHoveredId("");
  };

  useEffect(() => {
    setSelectedId("");
    setHoveredId("");
  }, [profile?.polityKey]);

  const goals = list(profile?.goals).slice(0, 5);

  return (
    <div className="oh-country-politics-page" style={{ marginTop: "0.85rem" }}>
      <GovernmentOverview profile={profile} fallbackGovernment={fallbackGovernment} fallbackLeader={fallbackLeader} />
      <LegislatureOverview key={polityKey} profile={profile}/>
      {economy && <DomesticEconomy economy={economy} onOpenAdvisor={onOpenAdvisor} />}
      <PartiesCompile profile={profile} onCompile={onCompile} compiling={compiling} error={compileError} once={compileOnce} />

      {landscape?.entries.length > 0 && (
        <section data-oh-part="country.landscape" className="oh-country-landscape" style={{ ...card, marginTop: "1.05rem", padding: "0.72rem 0.78rem" }}>
          <div style={{ alignItems: "center", display: "flex", gap: "0.45rem", justifyContent: "space-between" }}>
            <div>
              <div style={sectionLabel}>{landscape.title}</div>
              <div style={{ color: "rgba(255,255,255,0.34)", fontSize: "0.59rem", marginTop: "0.15rem" }}>{landscape.subtitle}</div>
            </div>
            <div style={{ color: "rgba(255,255,255,0.36)", fontSize: "0.59rem", fontWeight: 750, textAlign: "right" }}>
              {landscape.hasQuantitativeValues && landscape.isApproximate && (
                <div style={{ color: "rgba(253,230,138,0.68)", fontSize: "0.54rem", fontWeight: 800, letterSpacing: "0.04em", marginTop: "0.12rem", textTransform: "uppercase" }}>
                  Approximate
                </div>
              )}
            </div>
          </div>

          {activeView === "parties" && landscape.slices.length > 0 && (
            <div className="oh-country-landscape-overview">
              <PopularSupportBar entries={landscape.entries} selectedId={selectedId} hoveredId={hoveredId} onHover={setHoveredId} onSelect={id=>setSelectedId(current=>current===id?"":id)}/>
            </div>
          )}

          {activeView === "blocs" && <PowerBlocLedger
            entries={landscape.entries}
            selectedId={selectedId}
            onSelect={(id) => setSelectedId((current) => current === id ? "" : id)}
            onHover={setHoveredId}
          />}

          {views.canSwitch && (
            <div className="oh-country-landscape-switch" role="group" aria-label="Political structure view">
              <button data-oh-part="country.landscapeView" type="button" aria-pressed={activeView === "parties"} onClick={() => chooseView("parties")}>Political parties</button>
              <button data-oh-part="country.landscapeView" type="button" aria-pressed={activeView === "blocs"} onClick={() => chooseView("blocs")}>Power blocs</button>
            </div>
          )}

          {activeView === "parties" && (
            <div className="oh-country-landscape-party-list" style={{ border: 0, borderRadius: 0, marginTop: "0.4rem", overflow: "hidden" }}>
              <div className="oh-country-party-table-heading"><span>Political parties</span><span>Seats</span><span>Support</span></div>
              {landscape.entries.map((party) => (
                <PartyRow
                  key={party.id}
                  party={party}
                  open={party.id === selectedId}
                  onToggle={() => setSelectedId((current) => current === party.id ? "" : party.id)}
                  onHover={setHoveredId}
                />
              ))}
            </div>
          )}

        </section>
      )}

      {goals.length > 0 && (
        <div className="oh-country-politics-secondary" style={{ ...card, marginTop: "0.85rem", padding: "0.72rem 0.78rem" }}>
          <div style={sectionLabel}>National priorities</div>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.34rem", marginTop: "0.48rem" }}>
            {goals.map((goal) => (
              <div key={goal} style={{ color: "rgba(255,255,255,0.65)", fontSize: "0.67rem", lineHeight: 1.4 }}>• {goal}</div>
            ))}
          </div>
        </div>
      )}

      <InstitutionPortfolio rows={institutions} />
      <IntelligenceAssessment intelligence={intelligence} />
    </div>
  );
}
