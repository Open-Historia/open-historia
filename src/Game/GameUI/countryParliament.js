/*! Read-only player-facing legislature projection; never infer seats from support. */
import { assessPoliticalLegislativeCoverage, seatInteger } from "../../runtime/politicalLegislature.js";
import { buildGovernmentPartyPresentation, getPoliticalLandscapeMeta } from "../../runtime/politicalPresentation.js";
import { politicalSeatDiagram } from "./designerPoliticalSeatDiagram.js";

export function countryParliament(profile) {
  const coverage = assessPoliticalLegislativeCoverage(profile);
  const electoral = getPoliticalLandscapeMeta(profile).representation === "electoral";
  const { capacity } = coverage;
  const parties = Array.isArray(profile?.parties) ? profile.parties : [];
  const governingIds = new Set(buildGovernmentPartyPresentation(profile).ids.map(id => id.toLowerCase()));
  const groupOf = party => {
    if (governingIds.has(String(party.id ?? party.name ?? "").toLowerCase()) ||
        party.ruling === true || party.coalition === true || ["governing", "coalition"].includes(party.role)) return "government";
    if (party.role === "opposition") return "opposition";
    return "unaligned";
  };
  const rows = parties.map(party => ({ ...party, seats: seatInteger(party.seats), alignment: groupOf(party) }));
  const governing = rows.filter(p => p.alignment === "government");
  const sum = entries => entries.reduce((n,p) => n + (p.seats ?? 0), 0);
  const valid = capacity > 0 && coverage.status !== "overallocated";
  const assigned = sum(rows);
  const coalitionSeats = governing.some(p=>p.seats!==null) && valid ? sum(governing) : null;
  const independentSeats = coverage.independentSeats ?? 0, vacantSeats = coverage.vacantSeats ?? 0;
  const unspecified = coverage.unaccounted ?? 0;
  const majority = valid && electoral ? Math.floor(capacity / 2) + 1 : null;
  const opposition = sum(rows.filter(p => p.alignment === "opposition"));
  // A known coalition lower bound can establish a seat majority. A gap or
  // unresolved affiliation can never be silently counted as opposition.
  const possibleAdditional = unspecified + independentSeats + sum(rows.filter(p => p.alignment === "unaligned"));
  const unresolvedGovernment = [...governingIds].some(id=>!rows.some(p=>String(p.id ?? p.name ?? "").toLowerCase()===id));
  const majorityStatus = majority === null || coalitionSeats === null ? "unknown"
    : coalitionSeats >= majority ? "majority"
    : !unresolvedGovernment && coalitionSeats + possibleAdditional < majority ? "below"
    : "unknown";
  const alignmentOrder = {government:0,opposition:1,unaligned:2};
  const seated = rows.filter(p => p.seats > 0).sort((a,b)=>alignmentOrder[a.alignment]-alignmentOrder[b.alignment]);
  const groups = valid ? [
    ...seated.map((party, index) => ({ key: "party-"+(party.id || index), party, seats: party.seats, alignment: party.alignment })),
    ...[["independent",independentSeats],["vacant",vacantSeats],["unspecified",unspecified]].filter(([,n])=>n>0).map(([key,seats])=>({key,seats,alignment:key})),
  ] : [];
  const balance = valid ? ["government","opposition","unaligned","independent","vacant","unspecified"].map(key=>({key,alignment:key,seats:groups.filter(g=>g.alignment===key).reduce((n,g)=>n+g.seats,0)})).filter(g=>g.seats>0) : [];
  const dots = valid ? politicalSeatDiagram(seated, {totalSeats:capacity, assignedSeats:assigned, independentSeats, vacantSeats, unlistedSeats:unspecified}, {expanded:true}) : null;
  return { capacity, valid, electoral, majority, majorityStatus, coalitionSeats, opposition,
    groups, balance, dots, coverage, seated, oppositionPartial: unspecified>0 || rows.some(p=>p.alignment==="unaligned" && p.seats>0), coalitionPartial: unresolvedGovernment || governing.some(p=>p.seats===null) || unspecified>0 || rows.some(p=>p.alignment==="unaligned" && p.seats>0) };
}

export function countrySupportSegments(entries) {
  const segments = (entries || []).filter(p=>Number.isFinite(p.support)&&p.support>0);
  const total = segments.reduce((sum,p)=>sum+p.support,0);
  // Rounding differences up to one tenth of a point may occur in public
  // figures. Never silently normalize a contradictory support distribution.
  return total > 100.100001 ? null : segments.map(p=>({...p,chartPercent:p.support/Math.max(100,total)*100}));
}
