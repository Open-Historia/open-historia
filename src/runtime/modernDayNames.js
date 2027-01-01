/*! Open Historia — continuity of the 2016 public accounts. AGPL-3.0-or-later. */
import { inheritTradeRules } from "./tradeRules.js";
import { inheritInvestments } from "./investmentBook.js";
import { managedPublicAccount, openingAccountId } from "./projectAllowance.js";
import { renamePolityInWorld, samePolityName } from "../../server/polityRename.js";

// The opening figures belong to the original account. Only the issuer
// recorded in the Treasury and a matching former name can establish a
// rename. A free-text alias by itself never creates a second market.
const namesByAccount = new WeakMap();
function formerNames(accounts) {
  if (!Array.isArray(accounts)) return null;
  let names = namesByAccount.get(accounts);
  if (!names) {
    names = new Map();
    for (const account of accounts) {
      if (!managedPublicAccount(account)) continue;
      const name = account.source.id.slice(openingAccountId.length);
      if (name && name !== account.owner) names.set(account.owner, name);
    }
    namesByAccount.set(accounts, names);
  }
  return names;
}

function previous(world, country, name) {
  if (!name || Object.hasOwn(world.countryStats ?? {}, name) ||
      Object.hasOwn(world.polityOverrides ?? {}, name)) return false;
  const aliases = world.polityOverrides?.[country]?.aliases;
  return samePolityName(country, name) || (Array.isArray(aliases) && aliases.includes(name));
}

export function openingName(world, country) {
  const name = formerNames(world?.nationalTreasury?.accounts)?.get(country);
  return name && previous(world, country, name) ? name : country;
}

// A union keeps the original census and output bases of its members.
// Only the current account key is renamed. Historical names are immutable.
export function priorEconomies(world, country) {
  const prior = world?.modernDayFinance?.unions?.[country]?.members;
  return Array.isArray(prior) ? prior : [];
}

const fiscalKeys = ["byPolity", "unions", "banks", "hiring", "staffing", "policy", "policyEffects", "repayments", "projectLimits", "reference"];
const tradeKeys = ["routes", "ventures", "industry", "projects", "completed", "queues", "reserves", "capacity", "effects", "revision", "reconstruction"];
const rows = (items, fields, from, to) => {
  if (!Array.isArray(items)) return items;
  let copy = items;
  for (const [i, row] of items.entries()) {
    for (const field of fields) if (row?.[field] === from) {
      if (copy === items) copy = [...items];
      copy[i] = { ...copy[i], [field]: to };
    }
  }
  return copy;
};

// Only active owners and counterparties move. Receipt ids, signatures,
// historical offers and the original source of funds remain unchanged.
export function renamedGovernment(world, from, to, { recovering = false } = {}) {
  if (!from || !to || from === to) return world;
  const move = record => {
    if (!record || !Object.hasOwn(record, from) || Array.isArray(record)) return record;
    const { [from]: former, ...other } = record;
    return recovering && Object.hasOwn(other, to) ? other : { ...other, [to]: former };
  };
  const ledger = (old, keys) => {
    let next = old;
    for (const key of keys) {
      const field = move(old?.[key]);
      if (field !== old?.[key]) next = { ...next, [key]: field };
    }
    return next;
  };
  const finance = ledger(world.modernDayFinance, fiscalKeys);
  let trade = inheritTradeRules(inheritInvestments(ledger(world.modernDayTrade, tradeKeys), from, to), from, to);
  for (const [owner, state] of Object.entries(trade?.industry ?? {})) {
    const builds = rows(state?.builds, ["host"], from, to);
    let bills = state?.bills;
    if (Array.isArray(bills) && bills.some(b => Array.isArray(b?.recipients) && b.recipients.includes(from))) {
      bills = bills.map(b => Array.isArray(b?.recipients) && b.recipients.includes(from)
        ? { ...b, recipients: b.recipients.map(name => name === from ? to : name) } : b);
    }
    if (builds !== state?.builds || bills !== state?.bills) {
      trade = { ...trade, industry: { ...trade.industry, [owner]: { ...state, builds, bills } } };
    }
  }
  if (Array.isArray(trade?.responses)) {
    const responses = rows(trade.responses, ["target", "opponent"], from, to).map(record => {
      const decisions = rows(record?.decisions, ["from"], from, to);
      return decisions === record?.decisions ? record : { ...record, decisions };
    });
    if (responses.some((value, i) => value !== trade.responses[i])) trade = { ...trade, responses };
  }
  const sanctions = rows(trade?.sanctions, ["from", "target", "opponent"], from, to);
  if (sanctions !== trade?.sanctions) trade = { ...trade, sanctions };
  const closed = move(trade?.reportedClosures);
  if (closed && (closed !== trade.reportedClosures || Object.values(closed).some(list => list?.includes?.(from)))) {
    trade = { ...trade, reportedClosures: Object.fromEntries(Object.entries(closed).map(([country, others]) =>
      [country, Array.isArray(others) ? others.map(n => n === from ? to : n).sort() : others])) };
  }
  const watch = rows(world.borderWatch, ["actor", "neighbor"], from, to);
  const treasury = world.nationalTreasury;
  const accounts = recovering || treasury?.settlement ? treasury?.accounts : rows(treasury?.accounts, ["owner"], from, to);
  if (finance === world.modernDayFinance && trade === world.modernDayTrade &&
      watch === world.borderWatch && accounts === treasury?.accounts) return world;
  return { ...world, ...(accounts !== treasury?.accounts && { nationalTreasury: { ...treasury, accounts } }),
    ...(finance && { modernDayFinance: finance }), ...(trade && { modernDayTrade: trade }),
    ...(watch && { borderWatch: watch }) };
}

// Older saves already resolved Treasury aliases during normalization,
// but left the country's daily budgets and trade book at the old key.
export function restoreGovernmentNames(world) {
  const names = formerNames(world.nationalTreasury?.accounts);
  if (!names?.size || world.nationalTreasury.settlement) return world;
  let next = world;
  for (const [owner, name] of names) {
    if (previous(world, owner, name)) next = renamedGovernment(next, name, owner, { recovering: true });
  }
  return next;
}

// A skip may rename a government before posting its bills. The opening
// day, the government at close and both sets of receipts must agree about
// the owner without replacing the opening balances with today's figures.
export function governmentPeriod(before, renames, { projectSpending, dailyProjects } = {}) {
  for (const { from, to } of renames) {
    if (!from || !to || from === to || !Object.hasOwn(before.countryStats ?? {}, from)) continue;
    const renamed = renamePolityInWorld(before, from, to);
    before = renamedGovernment(renamed.world, renamed.from, renamed.to);
    if (projectSpending) projectSpending = { ...projectSpending,
      projectCosts: rows(projectSpending.projectCosts, ["owner"], from, to),
      debtService: rows(projectSpending.debtService, ["owner"], from, to) };
    dailyProjects = rows(dailyProjects, ["owner"], from, to);
  }
  return { before, projectSpending, dailyProjects };
}
