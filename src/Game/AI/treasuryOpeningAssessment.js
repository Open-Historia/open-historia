/*! Open Historia - bounded, non-authoritative Treasury assessment. AGPL-3.0-or-later. */
import { treasuryOpeningContext, previewTreasuryOpening } from "../../runtime/nationalTreasuryOpening.js";
import { extractJsonPayload, unwrapMimickedToolCall } from "./jsonSalvage.js";
import { governmentSourceText, findExactGovernmentSource } from "../../runtime/recordedGovernmentSource.js";
import { OPENING_EVIDENCE_LIMIT, OPENING_EVIDENCE_TEXT_LIMIT } from "../../runtime/nationalTreasuryOpeningProvenance.js";
import { compareGameDates } from "../../runtime/gameDates.js";
import { STATS_CORE_DOCTRINE } from "../../runtime/statsDoctrine.js";
import { eventHasAnyTag, STATS_ECONOMIC_TAGS } from "./statsEventEvidence.js";

const fail = message => { throw new Error(`Treasury: ${message}`); };
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys, path) => {
  if (!record(value)) fail(`invalid assessment response fields at ${path}: expected object`);
  const missing = keys.filter(key => !Object.hasOwn(value,key));
  const extra = Object.keys(value).filter(key => !keys.includes(key)).length;
  if (missing.length || extra) fail(`invalid assessment response fields at ${path}: ${[
    missing.length ? "missing " + missing.join(", ") : "",
    extra ? "unexpected field(s): " + extra : "",
  ].filter(Boolean).join("; ")}`);
};
const text = (value, limit) => {
  if (typeof value !== "string" || !value.trim() || value.length > limit) fail("missing or oversized assessment text");
  return value.trim();
};
// The model estimates dollar amounts at a human-readable scale. Only the
// engine converts to the canonical minor-unit integer; never ask the model
// to count the zeros in a cent-denominated billion-dollar figure.
const UNIT_CENT_PLACES = Object.freeze({ dollars: 2, thousand: 5, million: 8, billion: 11, trillion: 14 });
const minor = value => {
  exact(value,["amount","unit"],"amount");
  const places = typeof value.unit === "string" && Object.hasOwn(UNIT_CENT_PLACES,value.unit) ? UNIT_CENT_PLACES[value.unit] : null;
  if (typeof value.unit !== "string" || places === null || typeof value.amount !== "string"
    || !/^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,14})?$/.test(value.amount)) fail("invalid exact assessment amount");
  const [whole,fraction=""] = value.amount.split(".");
  if (fraction.length > places) fail("invalid exact assessment amount: fractional cent");
  const cents = BigInt(whole + fraction.padEnd(places,"0")).toString();
  if (cents.length > 30) fail("invalid exact assessment amount: exceeds native amount capacity");
  return cents;
};
const amountSchema = {type:"object",additionalProperties:false,required:["amount","unit"],properties:{
  amount:{type:"string",description:"Exact nonnegative decimal USD amount in the selected unit, without separators or exponent."},
  unit:{type:"string",enum:["dollars","thousand","million","billion","trillion"]},
}};
export const TREASURY_OPENING_ASSESSMENT_TOOL = {
  name:"submit_treasury_opening_assessment",
  description:"Propose an explicitly uncertain opening estimate or report insufficient evidence. No state changes.",
  schema:{
    type:"object",additionalProperties:false,required:["status","reason"],
    properties:{
      status:{type:"string",enum:["estimate","insufficient"]},
      reason:{type:"string",maxLength:1000},
      estimate:{type:"object",additionalProperties:false,required:["liquidCash","monthlyCashFlows","basis","uncertainty","sourceIds"],
        properties:{
          liquidCash:amountSchema,
          monthlyCashFlows:{type:"object",additionalProperties:false,required:["revenue","ordinaryExpenditure"],properties:{revenue:amountSchema,ordinaryExpenditure:amountSchema}},
          basis:{type:"string",maxLength:2000},
          uncertainty:{type:"string",maxLength:1000},
          sourceIds:{type:"array",maxItems:OPENING_EVIDENCE_LIMIT,items:{type:"string"}},
        },
      },
    },
  },
};

export const treasuryOpeningAssessmentRequest = capture => {
  const {actor,resolve,macroContext} = treasuryOpeningContext(capture);
  const {world,game} = capture;
  const events = Array.isArray(capture.events) ? capture.events : [];
  const counts = new Map();
  for (const event of events) counts.set(event?.id,(counts.get(event?.id)??0)+1);
  const sources = events.filter(event => counts.get(event?.id)===1
    && typeof event?.id==="string" && event.id.length<=240
    && governmentSourceText(event).length<=OPENING_EVIDENCE_TEXT_LIMIT
    && findExactGovernmentSource({events:[event],sourceId:event.id,expectedSource:governmentSourceText(event),currentDate:game.gameDate,actor,resolve}))
    .sort((a,b)=>Number(eventHasAnyTag(b,STATS_ECONOMIC_TAGS))-Number(eventHasAnyTag(a,STATS_ECONOMIC_TAGS)) || compareGameDates(b.date,a.date))
    .slice(0,OPENING_EVIDENCE_LIMIT)
    .map(event=>({id:event.id,expectedSource:governmentSourceText(event)}));
  const projects = (world.projects??[]).filter(row=>resolve(row.ownerCode||actor)===actor)
    .slice(0,12).map(row=>({name:row.name,status:row.status,monthlyCost:row.plan?.monthlyCost}));
  return {
    tool:TREASURY_OPENING_ASSESSMENT_TOOL,sources,
    systemPrompt:[
      "You assess one government's proposed opening Treasury in a strategy simulation. This is a draft, never a mutation or authorization.",
      STATS_CORE_DOCTRINE,
      "Estimate unrestricted liquid government cash as of the supplied date and ordinary recurring revenue/expenditure per 30 game days. All amounts are constant 2026 USD, given as {amount: decimal string, unit: dollars|thousand|million|billion|trillion}. For $17.5 billion return {amount:\"17.5\",unit:\"billion\"}; the engine converts to cents. Match the amounts and units stated in your rationale. Do not derive a cash stock from GDP, debt or a budget ratio. GDP is an annual output flow, not government cash.",
      "The scenario author's starting briefing is pre-start canon. No briefing does not prove that real-world history is canonical. Prefer evidence of actual government accounts and fiscal arrangements consistent with this timeline. Do not treat central-bank reserves, sovereign wealth, private assets, credit limits or restricted loans as unrestricted cash. Ordinary expenditure excludes separately booked Project payments and loan service. Never count their costs twice.",
      "This draft establishes an unresolved simulation baseline, not an audited historical reconstruction or a Stats patch. A recorded cash ledger or a dated event with exact fiscal figures is not a prerequisite. When direct accounts are absent, use defensible era- and polity-appropriate fiscal knowledge consistent with the shared-history frontier and explicit assumptions about ordinary receipts, expenditures and the unrestricted operating liquidity buffer. Estimate the cash stock independently of annual GDP, debt and budget ratios; a plausible operating buffer is a modeling assumption, not an observed balance. State the assumptions and uncertainty plainly; cite [] when no supplied event supports the estimate. Prefer a usable uncertain proposal for player review when defensible, not a refusal merely because exact accounts are unavailable. Do not claim audited or sourced exact amounts. If even a defensible model estimate is impossible, return status insufficient and a reason, with no estimate field. Never use zero as a missing-value fallback.",
      "Return status estimate, reason, and estimate with liquidCash, monthlyCashFlows {revenue, ordinaryExpenditure}, basis, uncertainty and sourceIds. Cite only the exact supplied event IDs, or [] if none support the estimate. Put the basis only inside estimate. No owner, date, ledger, Stats patch or extra fields.",
    ].join("\n"),
    userMessage:JSON.stringify({
      government:actor,date:game.gameDate,scenarioStart:game.startDate??null,macroContext,
      scenarioRules:String(world.simulationRules??"").slice(0,4000),
      authorStartingBriefing:String(world.startingTimelineText??"").slice(0,5000),
      prehistorySummary:String(world.prehistory?.summary??"").slice(0,2000),
      ownProjectContext:projects,
      recordedEvidence:sources.map(source=>JSON.parse(source.expectedSource)),
    }),
  };
};

// Some providers repeat the explanatory basis at the root as well as
// inside the proposal. Decode only this observed transport variant. Keep
// both texts if they differ, within the existing native provenance limit.
// No other extra field is stripped; no amount or evidence is repaired.
const decodeOpeningBasisTransport = value => {
  if (!record(value) || value.status !== "estimate" || !Object.hasOwn(value,"basis") || !record(value.estimate)) return value;
  exact(value,["status","reason","estimate","basis"],"response");
  exact(value.estimate,["liquidCash","monthlyCashFlows","basis","uncertainty","sourceIds"],"estimate");
  const nested=text(value.estimate.basis,2000), outer=text(value.basis,2000);
  const basis=text(nested===outer?nested:nested+"\n\n"+outer,2000);
  return {status:value.status,reason:value.reason,estimate:{...value.estimate,basis}};
};

export const readTreasuryOpeningAssessment = (rawValue,request) => {
  const value=decodeOpeningBasisTransport(rawValue);
  if (!record(value)) fail("invalid assessment response");
  const reason=text(value.reason,1000);
  if (value.status==="insufficient") {
    exact(value,["status","reason"],"response");
    return {status:"insufficient",reason};
  }
  exact(value,["status","reason","estimate"],"response");
  if (value.status!=="estimate") fail("unknown assessment result");
  const {estimate}=value;
  exact(estimate,["liquidCash","monthlyCashFlows","basis","uncertainty","sourceIds"],"estimate");
  exact(estimate.monthlyCashFlows,["revenue","ordinaryExpenditure"],"estimate.monthlyCashFlows");
  if (!Array.isArray(estimate.sourceIds) || estimate.sourceIds.length>OPENING_EVIDENCE_LIMIT
    || new Set(estimate.sourceIds).size!==estimate.sourceIds.length) fail("invalid assessment source IDs");
  const sources=estimate.sourceIds.map(id=>{
    const source=request.sources.find(row=>row.id===id);
    if (!source) fail("assessment cited an unavailable source");
    return {sourceId:source.id,expectedSource:source.expectedSource};
  });
  return {status:"estimate",reason,command:{
    liquidCashMinor:minor(estimate.liquidCash),
    monthlyCashFlows:{revenueMinor:minor(estimate.monthlyCashFlows.revenue),ordinaryExpenditureMinor:minor(estimate.monthlyCashFlows.ordinaryExpenditure)},
    basis:text(estimate.basis,2000),uncertainty:text(estimate.uncertainty,1000),sources,
  }};
};

// One assessment plus at most one corrective request for malformed output.
// No fallback invents or books a fiscal baseline.
// The fresh capture and native preview must describe exactly the same
// authoritative input before a candidate can reach a review screen.
export const requestTreasuryOpeningAssessment = async ({
  capture, ask, expectedOwner, expectedScope, signal,
}) => {
  signal?.throwIfAborted();
  const first = await capture();
  signal?.throwIfAborted();
  if ((expectedOwner && first.actor !== expectedOwner)
    || (expectedScope && (first.campaignId !== expectedScope.campaignId || first.gameUrl !== expectedScope.gameUrl))) {
    fail("selected government or campaign changed before assessment");
  }
  const context = treasuryOpeningContext(first);
  const request = treasuryOpeningAssessmentRequest(first);
  const checkCapture = async () => {
    const latest = await capture();
    signal?.throwIfAborted();
    const latestContext = treasuryOpeningContext(latest);
    const latestRequest = treasuryOpeningAssessmentRequest(latest);
    if (first.campaignId !== latest.campaignId || first.gameUrl !== latest.gameUrl
      || JSON.stringify(context.stamp) !== JSON.stringify(latestContext.stamp)
      || request.userMessage !== latestRequest.userMessage) fail("campaign changed during assessment; request a fresh estimate");
    return latest;
  };
  const decode = response => {
    const raw = typeof response === "string" ? response : response?.rawText;
    const value = response?.toolInput ?? unwrapMimickedToolCall(extractJsonPayload(raw), request.tool.name);
    return readTreasuryOpeningAssessment(value, request);
  };
  const response = await ask(request, signal);
  signal?.throwIfAborted();
  let proposal;
  try {
    proposal = decode(response);
  } catch (failure) {
    // Never send the rejected answer back as instructions. The validator's
    // message contains only fixed field names, counts and contract errors.
    const error = String(failure?.message ?? "");
    if (!error.startsWith("Treasury: ")) throw failure;
    await checkCapture();
    const correction = { ...request, systemPrompt: request.systemPrompt + "\nThe previous draft was rejected: " + error
      + ". Return one complete response matching the tool contract. Do not include extra fields or invent sources or amounts." };
    const retry = await ask(correction, signal);
    signal?.throwIfAborted();
    proposal = decode(retry);
  }
  const latest = await checkCapture();
  if (proposal.status === "insufficient") return proposal;
  const review = previewTreasuryOpening({...latest,command:proposal.command});
  return {status:"estimate",reason:proposal.reason,
    ticket:{campaignId:latest.campaignId,gameUrl:latest.gameUrl,review}};
};
