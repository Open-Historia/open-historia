/*! Open Historia - provenance for a player-reviewed opening fiscal estimate. AGPL-3.0-or-later. */
// This is an integrity binding, NOT independent historical verification.
// Legacy scenario/reviewed source identifiers retain their prior semantics.
import { sha256 } from "@noble/hashes/sha2.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";

export const OPENING_SOURCE_PREFIX = "opening-v1:";
export const OPENING_EVIDENCE_LIMIT = 8;
export const OPENING_EVIDENCE_TEXT_LIMIT = 8192;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = message => { throw new Error(`Treasury: ${message}`); };
const exact = (value, required, optional = []) => {
  if (!record(value) || required.some(key => !Object.hasOwn(value,key))
    || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) fail("invalid opening assessment fields");
};
const text = (value, limit) => {
  if (typeof value !== "string" || !value.trim() || value.length > limit) fail("missing or oversized opening assessment text");
  return value.trim();
};

export const normalizeOpeningAssessment = (raw, date) => {
  exact(raw, ["version","method","acceptedOwner","round","basis","uncertainty","macroContext","evidence"]);
  if (raw.version !== 1 || raw.method !== "reviewed-estimate" || !Number.isSafeInteger(raw.round) || raw.round < 0) fail("unsupported opening assessment");
  const acceptedOwner = text(raw.acceptedOwner,240);
  if ([...acceptedOwner].some(ch=>ch.charCodeAt(0)<32)) fail("invalid opening government identity");
  exact(raw.macroContext,["population","gdp"],["budgetBalance","publicDebt"]);
  const { population, gdp, budgetBalance, publicDebt } = raw.macroContext;
  if (!Number.isSafeInteger(population) || population < 1 || typeof gdp !== "number" || !Number.isFinite(gdp) || gdp <= 0) fail("opening assessment requires native population and GDP context");
  const macroContext = { population, gdp };
  for(const [key,value] of [["budgetBalance",budgetBalance],["publicDebt",publicDebt]]) {
    if (Object.hasOwn(raw.macroContext,key)) {
      if (typeof value !== "number" || !Number.isFinite(value)) fail("invalid opening macro context");
      macroContext[key]=value;
    }
  }
  const evidence=normalizeFiscalEvidence(raw.evidence,date);
  return { version:1, method:"reviewed-estimate", acceptedOwner, round:raw.round,
    basis:text(raw.basis,2000), uncertainty:text(raw.uncertainty,1000), macroContext, evidence };
};

// Shared bounded immutable government evidence for reviewed fiscal estimates.
export const normalizeFiscalEvidence = (raw,date) => {
  if (!Array.isArray(raw) || raw.length>OPENING_EVIDENCE_LIMIT) fail("opening evidence capacity exceeded");
  const ids=new Set();
  return raw.map(source=>{
    if(typeof source!=="string"||source.length>OPENING_EVIDENCE_TEXT_LIMIT)fail("invalid opening evidence text");
    let value;
    try { value=JSON.parse(source); } catch { fail("invalid opening evidence record"); }
    if(!Array.isArray(value)||value.length!==4)fail("invalid opening evidence record");
    const [id,when,title,description]=value;
    if(typeof id!=="string"||!id.trim()||id.length>240||ids.has(id)
      ||!isCanonicalGameDate(when)||compareGameDates(when,date)>0
      ||(title!==null&&typeof title!=="string")||typeof description!=="string"||!description.trim()
      ||JSON.stringify(value)!==source)fail("invalid, duplicate or future opening evidence");
    ids.add(id);return source;
  });
};

// Current owner may rekey through native polity identity changes. The accepted
// owner and source snapshot remain immutable and do not resolve against later
// reused names. This is content integrity, not a signature or authentication.
export const openingAssessmentSourceId = (account,assessment) => {
  const data=JSON.stringify(["national-opening-v1",account.cashAsOfDate,account.liquidCashMinor,account.monthlyCashFlows,assessment]);
  const digest=Array.from(sha256(new TextEncoder().encode(data)),byte=>byte.toString(16).padStart(2,"0")).join("");
  return OPENING_SOURCE_PREFIX+digest;
};
