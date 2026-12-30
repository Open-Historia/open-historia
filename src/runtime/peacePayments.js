/*! Open Historia — peace payments from the Modern Day national accounts. AGPL-3.0-or-later. */
import { openingName } from "./modernDayNames.js";
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { normalizeReparations } from "./peaceTerms.js";
import { managedPublicAccount, openingAccountId } from "./projectAllowance.js";
import { nativeReparationSourceFingerprint, settleReparationCashDay } from "./reparationCash.js";
import { treasuryReparationAccountId } from "./treasuryReparationPeriod.js";
import { settleNativeReparationWorld } from "./nativeReparationTurn.js";

// Authored Treasury settlement already has its own payment clock. The
// ordinary 2016 accounts use the same bilateral cash calculation, but are
// posted by the operating budget at the end of the accepted interval.
const sources = world => {
  if (!world?.reparations?.length || world.builtInMap !== "modern-day-world-2026-10-v1" ||
      world.projectFundingMode === "nonmonetary" || world.nationalTreasury?.settlement ||
      world.startingStatBaselines || world.customStatGrowthRules?.length) return [];
  const accounts = new Map((world.nationalTreasury?.accounts ?? []).map(a => [a.owner, a]));
  const managed = name => {
    const account = accounts.get(name);
    return managedPublicAccount(account) && account.source.id === openingAccountId + openingName(world, name) &&
      !world.countryStats?.[name]?.customStats;
  };
  return normalizeReparations(world.reparations).filter(r => managed(r.payer) && managed(r.receiver) &&
    isCanonicalGameDate(r.since) && r.warId && !/[~|]/.test(r.warId) && r.share > 0);
};

export const modernReparationIds = world => sources(world).map(row => row.id);
export const emptyPayment = () => ({ received: 0n, paid: 0n, arrears: 0n });

// Show only a government's own recognized arrears, never another
// counterparty's spending, total cash or other obligations.
export function peaceObligations(world, country) {
  const prior = world.modernDayFinance?.peacePayments?.claims;
  if (!prior?.length) return [];
  const accounts = new Map(world.nationalTreasury.accounts.map(a => [a.owner, a]));
  const rows = [];
  for (const entry of sources(world)) {
    const payable = entry.payer === country;
    if (!payable && entry.receiver !== country) continue;
    const c = prior.find(r => r.id === entry.id);
    if (!c || BigInt(c.arrearsMinor) <= 0n || c.elapsedDays !== entry.paidDays ||
        c.sourceWarId !== entry.warId || c.days !== entry.days || c.since !== entry.since ||
        c.shareBps !== Math.round(entry.share * 10000) || nativeReparationSourceFingerprint(c) !== c.sourceFingerprint ||
        c.payer !== treasuryReparationAccountId(accounts.get(entry.payer)) ||
        c.receiver !== treasuryReparationAccountId(accounts.get(entry.receiver))) continue;
    rows.push({ id: entry.id, direction: payable ? "payable" : "receivable",
      counterparty: payable ? entry.receiver : entry.payer, since: c.since,
      days: c.days, elapsedDays: c.elapsedDays, shareBps: c.shareBps, arrearsMinor: c.arrearsMinor });
  }
  return rows;
}

// Arrears and the fractional cent follow the obligation, not the country
// that currently holds the budget window. Never reuse them under new terms.
function claimFor(entry, payer, receiver, gdp, last) {
  const basis = {
    id: entry.id, sourceWarId: entry.warId, payer, receiver,
    since: entry.since, days: entry.days, shareBps: Math.round(entry.share * 10000),
  };
  const sourceFingerprint = nativeReparationSourceFingerprint(basis);
  if (last && (last.sourceFingerprint !== sourceFingerprint || last.elapsedDays !== entry.paidDays)) {
    throw new Error("Treasury: the terms of a recorded peace payment changed.");
  }
  if (entry.cashOutstanding && !last) throw new Error("Treasury: missing outstanding peace payment.");
  return { ...basis, sourceFingerprint, gdpMinor: String(BigInt(gdp) * 100n),
    elapsedDays: entry.paidDays, carry: last?.carry ?? 0, arrearsMinor: last?.arrearsMinor ?? "0" };
}

export function peaceCalendar(world, from, { flowFor, eligible = () => true, focus } = {}) {
  const entries = sources(world);
  if (!entries.length || (focus && !entries.some(r => r.payer === focus || r.receiver === focus))) return null;
  const last = world.modernDayFinance?.peacePayments;
  const accounts = new Map((world.nationalTreasury.accounts ?? []).map(a => [a.owner, a]));
  const balances = new Map(), owners = new Map(), flows = new Map(), opening = [];
  const active = name => {
    const account = accounts.get(name);
    const sheet = world.countryStats?.[name];
    return eligible(name) && !sheet?.continuity?.progressionBlocked && sheet?.economy?.gdp > 0 &&
      Number.isSafeInteger(sheet.economy.gdp) && (world.polityOverrides?.[name]?.status ?? "active") === "active" &&
      compareGameDates(account.cashAsOfDate, from) <= 0;
  };
  const prepare = name => {
    const a = accounts.get(name);
    const id = treasuryReparationAccountId(a);
    if (!owners.has(id)) {
      owners.set(id, name);
      balances.set(id, BigInt(a.liquidCashMinor));
      flows.set(id, flowFor(name));
    }
    return id;
  };
  for (const entry of entries) {
    if (!active(entry.payer) || !active(entry.receiver) || compareGameDates(entry.since, from) > 0) continue;
    const previous = last?.claims?.find(c => c.id === entry.id);
    if (previous && compareGameDates(last.date, from) > 0) continue;
    opening.push(claimFor(entry, prepare(entry.payer), prepare(entry.receiver),
      world.countryStats[entry.payer].economy.gdp, previous));
  }
  if (!opening.length) return null;
  let claims = opening, cash = balances, date = from;
  const totals = new Map(), receipts = new Map();
  const accountFor = (index, name) => {
    if (!index.has(name)) index.set(name, emptyPayment());
    return index.get(name);
  };
  return {
    totals,
    step(day, service) {
      if (diffGameDays(date, day) !== 1) throw new Error("Treasury: nonconsecutive peace payment.");
      date = day;
      for (const [id, flow] of flows) {
        const name = owners.get(id);
        const available = cash.get(id) + flow(date) - (service?.get(name) ?? 0n);
        cash.set(id, available > 0n ? available : 0n);
      }
      const result = settleReparationCashDay({ date, claims, cashByOwner: cash });
      const daily = new Map();
      for (const v of totals.values()) v.arrears = 0n;
      for (const row of result.rows) {
        const amount = BigInt(row.paidMinor);
        for (const index of [daily, totals]) {
          const payer = accountFor(index, owners.get(row.payer));
          payer.paid += amount;
          payer.arrears += BigInt(row.closingArrearsMinor);
          accountFor(index, owners.get(row.receiver)).received += amount;
        }
        // A long skip needs just one compact receipt per obligation.
        const paid = BigInt(receipts.get(row.id)?.paidMinor ?? 0) + amount;
        receipts.set(row.id, { id: row.id, paidMinor: String(paid) });
      }
      cash = result.cashByOwner;
      claims = result.claims;
      return daily;
    },
    close(after) {
      const rows = [...receipts.values()];
      const next = settleNativeReparationWorld(world, after, opening, { claims, rows });
      const activeIds = new Set(next.reparations.map(r => r.id));
      const saved = new Map((last?.claims ?? []).map(c => [c.id, c]));
      for (const c of claims) saved.set(c.id, c);
      const pending = [...saved.values()].filter(c => activeIds.has(c.id));
      const peacePayments = { from, date, claims: pending, rows };
      return { ...next, modernDayFinance: { ...next.modernDayFinance, peacePayments } };
    },
  };
}
