/*! Open Historia - deterministic bilateral reparation cash calculation. AGPL-3.0-or-later. */
// Internal native settlement kernel, not a World mutation or authorization
// surface. The caller supplies already verified obligations and sourced
// account balances AFTER ordinary obligations and debt service, BEFORE
// Projects. The receipt writer/replayer must bind the same opening claims
// and account sources before any result can be published.
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { sha256 } from "@noble/hashes/sha2.js";

const DENOMINATOR = 365n * 10_000n;
const MAX_MINOR = 10n ** 30n - 1n;
const fail = message => { throw new Error("Reparation cash: " + message); };
const identity = value => {
  if (typeof value !== "string" || !value || value !== value.trim()
    || value.length > 240 || [...value].some(ch => ch.charCodeAt(0) < 32)) fail("invalid source or account identity");
  return value;
};
const minor = value => {
  if (typeof value === "bigint") {
    if (value < 0n || value > MAX_MINOR) fail("amount outside exact cash bounds");
    return value;
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^(?:0|[1-9][0-9]{0,29})$/.test(value)) return BigInt(value);
  fail("invalid exact minor-unit amount");
};
const integer = (value, min, max) => {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail("invalid term or carry");
  return value;
};
const compareId = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const exactDate = value => typeof value === "string" && value === value.trim() && isCanonicalGameDate(value);
const claimFields = ["id","payer","receiver","since","days","elapsedDays","shareBps","gdpMinor","arrearsMinor","carry"];
// Immutable contract only: do not hash the current GDP or carried progress.
export const nativeReparationSourceFingerprint = claim => Array.from(sha256(new TextEncoder().encode(JSON.stringify([
  "native-reparation-source-v1",claim.id,claim.sourceWarId,claim.payer,claim.receiver,claim.externalReceiver??null,
  claim.since,claim.days,claim.shareBps,...(claim.externalPayer!==undefined?["modeled-debt-v1",claim.externalPayer]:[]),
]))),b=>b.toString(16).padStart(2,"0")).join("");
// Claim-specific external endpoint, not a source account or a cash balance.
export const externalReparationReceiverId = id => "external-v1:"+Array.from(
  sha256(new TextEncoder().encode(JSON.stringify(["external-reparation-v1",identity(id)]))),
  b=>b.toString(16).padStart(2,"0")).join("");

// An external payer has no cash balance. Only explicit, source-bound
// modeled debt funding may supply an assessed receiving account.
export const externalReparationPayerId = name => "external-payer-v1:"+Array.from(
  sha256(new TextEncoder().encode(JSON.stringify(["external-reparation-payer-v1",identity(name)]))),
  b=>b.toString(16).padStart(2,"0")).join("");
const normalizeClaim = (raw, cash) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)
    || Object.keys(raw).length !== claimFields.length+Number(Object.hasOwn(raw,"externalReceiver"))+Number(Object.hasOwn(raw,"sourceFingerprint"))+Number(Object.hasOwn(raw,"sourceWarId"))+Number(Object.hasOwn(raw,"externalPayer"))+Number(Object.hasOwn(raw,"externalDebtMinor"))
    || claimFields.some(key => !Object.hasOwn(raw, key))) fail("invalid claim fields");
  const id = identity(raw.id), payer = identity(raw.payer), receiver = identity(raw.receiver);
  const externalReceiver=Object.hasOwn(raw,"externalReceiver")?identity(raw.externalReceiver):undefined;
  const externalPayer=Object.hasOwn(raw,"externalPayer")?identity(raw.externalPayer):undefined;
  const modeled=externalPayer!==undefined;
  if(payer===receiver||(modeled?cash.has(payer)||payer!==externalReparationPayerId(externalPayer)||externalReceiver!==undefined:!cash.has(payer))
    ||(externalReceiver===undefined?!cash.has(receiver):cash.has(receiver)||receiver!==externalReparationReceiverId(id))
    ||modeled!==Object.hasOwn(raw,"externalDebtMinor"))
    fail("claim requires distinct sourced accounts or explicit external recipient / modeled payer");
  const hasSource=Object.hasOwn(raw,"sourceFingerprint")||Object.hasOwn(raw,"sourceWarId");
  const {sourceFingerprint,sourceWarId}=raw;
  if(hasSource&&(typeof sourceFingerprint!=="string"||!/^[0-9a-f]{64}$/.test(sourceFingerprint)
    ||typeof sourceWarId!=="string"||!sourceWarId||sourceWarId!==sourceWarId.replace(/\s+/g," ").trim()
    ||/[~|]/.test(sourceWarId)||[...sourceWarId].some(ch=>ch.charCodeAt(0)<32)
    ||sourceFingerprint!==nativeReparationSourceFingerprint(raw)))fail("invalid canonical obligation fingerprint or war reference");
  if (!exactDate(raw.since)) fail("invalid peace date");
  const days = integer(raw.days, 1, Number.MAX_SAFE_INTEGER);
  const elapsedDays = integer(raw.elapsedDays, 0, days);
  // Preserve the existing legacy normalized share bound of 20%. New peace
  // terms retain their separate 10% authoring cap.
  const shareBps = integer(raw.shareBps, 1, 2000);
  const carry = integer(raw.carry, 0, Number(DENOMINATOR - 1n));
  const arrearsMinor = minor(raw.arrearsMinor).toString();
  const gdpMinor = raw.gdpMinor === null ? null : minor(raw.gdpMinor).toString();
  if ((elapsedDays < days || modeled) && (gdpMinor === null || gdpMinor === "0")) fail("known positive GDP is required for accrual");
  const externalDebtMinor=modeled?minor(raw.externalDebtMinor).toString():undefined;
  if(modeled&&(!hasSource||BigInt(externalDebtMinor)>BigInt(gdpMinor)*10n))fail("invalid modeled payer debt basis");
  return {id,payer,receiver,since:raw.since,days,elapsedDays,shareBps,gdpMinor,arrearsMinor,carry,
    ...(externalReceiver!==undefined?{externalReceiver}:{}),...(hasSource?{sourceWarId,sourceFingerprint}:{}),...(modeled?{externalPayer,externalDebtMinor}:{})};
};

// Input cash is a Map keyed by exact canonical account owner. All debits
// reserve against post-service opening cash. Credits are released together
// only AFTER all reservations: an incoming payment cannot finance another
// payment on the same day (including circular obligations). Oldest peace
// first, then immutable source ID; caller array/account order is irrelevant.
// No clipping of arrears or use of debt as a cash source. Returned claim
// state is ephemeral; the accepted native receipt path owns persistence.
export function normalizeReparationCashClaims(claims, cash) {
  if (!Array.isArray(claims)) fail("invalid claims");
  const ordered = claims.map(raw=>normalizeClaim(raw,cash))
    .sort((a,b)=>compareGameDates(a.since,b.since)||compareId(a.id,b.id));
  if (new Set(ordered.map(row=>row.id)).size !== ordered.length) fail("duplicate obligation source");
  return ordered;
}

export function settleReparationCashDay({date,claims,cashByOwner} = {}) {
  if (!exactDate(date) || !Array.isArray(claims) || !(cashByOwner instanceof Map)) fail("invalid daily settlement inputs");
  const cash = new Map();
  for (const [owner,amount] of cashByOwner) cash.set(identity(owner),minor(amount));
  const ordered = normalizeReparationCashClaims(claims,cash);
  const credits = new Map(), rows = [], next = [], externalDebt=new Map();
  for(const claim of ordered)if(claim.externalPayer!==undefined){
    const prior=externalDebt.get(claim.payer),basis={gdp:BigInt(claim.gdpMinor),debt:BigInt(claim.externalDebtMinor)};
    if(prior&&(prior.gdp!==basis.gdp||prior.debt!==basis.debt))fail("inconsistent modeled payer funding basis");
    externalDebt.set(claim.payer,basis);
  }
  for (const claim of ordered) {
    if (compareGameDates(date,claim.since) <= 0) {
      if (claim.elapsedDays || claim.carry || claim.arrearsMinor !== "0") fail("obligation progress predates peace");
      next.push(claim);
      continue;
    }
    const openingArrears = minor(claim.arrearsMinor);
    if (claim.elapsedDays === claim.days && openingArrears === 0n) {
      next.push(claim);
      continue;
    }
    const accrues = claim.elapsedDays < claim.days;
    const numerator = accrues
      ? minor(claim.gdpMinor) * BigInt(claim.shareBps) + BigInt(claim.carry)
      : BigInt(claim.carry);
    const due = accrues ? numerator / DENOMINATOR : 0n;
    const carry = Number(numerator % DENOMINATOR);
    const obligation = openingArrears + due;
    if (obligation > MAX_MINOR) fail("reparation arrears exceed exact accounting capacity");
    const funding=externalDebt.get(claim.payer);
    const available = funding?(funding.gdp*10n<MAX_MINOR?funding.gdp*10n:MAX_MINOR)-funding.debt:cash.get(claim.payer);
    const paid = available < obligation ? available : obligation;
    const arrears = obligation - paid;
    if(funding)funding.debt+=paid;
    else cash.set(claim.payer,available-paid);
    if(claim.externalReceiver===undefined)credits.set(claim.receiver,(credits.get(claim.receiver)??0n)+paid);
    const elapsedDays = claim.elapsedDays + (accrues ? 1 : 0);
    next.push({...claim,elapsedDays,carry,arrearsMinor:arrears.toString()});
    rows.push({id:claim.id,date,payer:claim.payer,receiver:claim.receiver,
      elapsedDays,carry,openingArrearsMinor:openingArrears.toString(),dueMinor:due.toString(),
      paidMinor:paid.toString(),closingArrearsMinor:arrears.toString()});
  }
  for (const [owner,amount] of credits) cash.set(owner,minor(cash.get(owner)+amount));
  return {claims:next.map(c=>c.externalPayer!==undefined?{...c,externalDebtMinor:externalDebt.get(c.payer).debt.toString()}:c),cashByOwner:cash,rows};
}
