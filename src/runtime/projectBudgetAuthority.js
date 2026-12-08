/*! Prospective, reviewed Project financial amendments; no AI write authority. */
import { actorStamp, assertActorStamp } from "../../server/runtimeActorTransition.js";
import { canonicalMinorFromModeledMoney, validEconomicDisplayCurrency, economicDisplayMinorValue } from "../../server/economicDisplayCurrency.js";
import { canPlayerDirect, isBelief } from "./projects.js";
import { acceptProjectPlanInWorld, dailyCostOf, normalizeProjectPlan, normalizeProjectMonthlyCeiling, projectFundingMode, PROJECT_BENEFIT_VERSION, DURATION_LEAST, DURATION_MOST, DAYS_PER_MONTH } from "./projectEngine.js";

const own = (value, key) => Object.hasOwn(value ?? {}, key);
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])) : item);
const equal = (a,b) => canonical(a) === canonical(b);
export const parseProjectBudgetInput = (text, currency = "USD") => {
  const value = String(text ?? "").trim();
  if (!value) return undefined;
  if (value.length > 24 || !validEconomicDisplayCurrency(currency) || !/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error("Enter a nonnegative amount with at most two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2,"0"));
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Project budget exceeds safe accounting.");
  const result = canonicalMinorFromModeledMoney(Number(minor), 2, currency);
  if (result === null) throw new Error("Project budget exceeds safe accounting.");
  return normalizeProjectMonthlyCeiling(result);
};
export const projectBudgetInputValue = (minor, currency) => {
  if (minor === undefined) return "";
  const cents = economicDisplayMinorValue(normalizeProjectMonthlyCeiling(minor), currency).toString().padStart(3,"0");
  return cents.slice(0,-2)+"."+cents.slice(-2);
};

// The financial snapshot is deliberately exact. Any intervening changes in
// progress, financing terms, milestones, effects or partial-yield state
// require a fresh review rather than silently accepting a stale amendment.
const snapshot = project => canonical(project);
const targetOf = (world, country, projectId) => {
  const rows = (world?.projects ?? []).filter(row => row.id === projectId);
  if (typeof projectId !== "string" || !projectId || rows.length !== 1 || !rows[0].plan
    || !canPlayerDirect(rows[0], country) || isBelief(rows[0]) || rows[0].status === "planning") {
    throw new Error("Select an exact existing open Project owned by your government.");
  }
  return rows[0];
};
const termsWithoutPrice = plan => {
  const { monthlyCost: _cost, durationDays: _days, monthlyCeilingMinor: _ceiling, budgetRevision: _revision, ...rest } = plan;
  return rest;
};

export const prepareProjectBudgetAmendment = ({ world, game, proposal, statDefinition } = {}) => {
  const scope = actorStamp(game);
  if (projectFundingMode(world) !== "gdp-proxy") throw new Error("A monetary ceiling requires monetary Project funding.");
  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal) || Object.keys(proposal).some(key => !["projectId","monthlyCeilingMinor","monthlyCost","durationDays"].includes(key))) throw new Error("Only financial Project terms may be amended.");
  const target = targetOf(world, scope.country, proposal.projectId);
  const old = target.plan;
  let plan = { ...old };
  if (own(proposal,"monthlyCeilingMinor")) {
    if (proposal.monthlyCeilingMinor === null) delete plan.monthlyCeilingMinor;
    else plan.monthlyCeilingMinor = normalizeProjectMonthlyCeiling(proposal.monthlyCeilingMinor);
  }
  // An existing legacy plan may receive a ceiling, but not silently change its
  // benefit/pricing contract. Repricing an expanded plan retains all effects,
  // milestones (including reached dates), and its historical plannedAt.
  if (own(proposal,"monthlyCost") || own(proposal,"durationDays")) {
    if (old.benefitVersion !== PROJECT_BENEFIT_VERSION) throw new Error("Legacy Projects support ceiling changes, not automatic repricing.");
    if (own(proposal,"monthlyCost")) {
      if (typeof proposal.monthlyCost !== "number" || !Number.isFinite(proposal.monthlyCost) || proposal.monthlyCost < 0 || proposal.monthlyCost > 1e15) throw new Error("Invalid proposed monthly Project cost.");
      plan.monthlyCost = proposal.monthlyCost;
    }
    if (own(proposal,"durationDays")) {
      if (!Number.isInteger(proposal.durationDays) || proposal.durationDays < DURATION_LEAST || proposal.durationDays > DURATION_MOST) throw new Error("Invalid proposed Project duration.");
      if (target.established && proposal.durationDays !== old.durationDays) throw new Error("Established programmes cannot revise completed setup work.");
      plan.durationDays = proposal.durationDays;
    }
    const accepted = acceptProjectPlanInWorld(plan, world, scope.country, statDefinition);
    if (!accepted || !equal(termsWithoutPrice(accepted), termsWithoutPrice(old))) throw new Error("Repricing would change existing Project benefits or checkpoints. Amend only the ceiling instead.");
    if (accepted.monthlyCost !== plan.monthlyCost || accepted.durationDays !== plan.durationDays) {
      throw new Error("Native minimum requires monthly cost " + accepted.monthlyCost + " USD and " + accepted.durationDays + " days of work. Revise the financial proposal or amend only the ceiling.");
    }
  }
  if (equal(plan,old)) throw new Error("The Project's financial terms have not changed.");
  plan.budgetRevision = normalizeProjectMonthlyCeiling((old.budgetRevision ?? 0) + 1);
  plan = normalizeProjectPlan(plan);
  if (!plan || !equal(termsWithoutPrice(plan), termsWithoutPrice(old))) {
    throw new Error("Amendment cannot change prior work or benefits.");
  }
  return {
    amendment: true, projectId: target.id, name: target.name, summary: target.summary,
    secrecy: target.secrecy, scope, proposal: { ...proposal }, before: snapshot(target), plan,
    previousPlan: old, previousCommitment: dailyCostOf(target)*DAYS_PER_MONTH,
    proposedCommitment: dailyCostOf({...target,plan})*DAYS_PER_MONTH,
    progress: target.progress, spent: target.spent,
  };
};

// Caller supplies a persisted reviewed draft (Advisor) or the exact manual
// preview after explicit confirmation, inside the latest-world write queue.
export const applyProjectBudgetAmendment = ({ world, game, draft, statDefinition }) => {
  assertActorStamp(draft?.scope,game);
  const current = targetOf(world, game.country, draft?.projectId);
  if (snapshot(current) !== draft.before) throw new Error("Project changed since budget review. Review again.");
  const prepared = prepareProjectBudgetAmendment({world,game,proposal:draft.proposal,statDefinition});
  if (!equal(prepared,draft)) throw new Error("Project budget terms changed since review.");
  return {...world,projects:world.projects.map(row=>row.id === current.id ? {...row,plan:prepared.plan} : row)};
};
