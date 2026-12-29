/*! Open Historia - review boundary for the player-requested Project planner. */
import { acceptProjectPlanInWorld, normalizeProjectEffect, normalizeProjectPlan, PROJECT_BENEFIT_VERSION } from "../../runtime/projectEngine.js";

const clean = (value, max) => String(value ?? "").trim().slice(0, max);
const list = value => Array.isArray(value) ? value : [];

export const buildProjectPlanRequest = ({ name, goal, previousDraft, revision, monthlyCeilingMinor } = {}) => {
  const wanted = clean(name, 120);
  if (!wanted) throw new Error("Give the project a name.");
  const budget = monthlyCeilingMinor === undefined ? "" : `\nNative maximum expenditure: ${monthlyCeilingMinor} constant-2026 USD cents per 30 days. Return a viable lower or equal price; reduce scope or extend time rather than exceed it.`;
  const original = `Name: ${wanted}\nWhat it is for: ${clean(goal, 600) || "as its name says"}${budget}`;
  if (!previousDraft) return `Plan this project.\n${original}`;
  const change = clean(revision, 600);
  if (!change) throw new Error("Describe what should change.");
  const plan = normalizeProjectPlan(previousDraft.plan);
  if (!plan) throw new Error("The previous draft has no usable plan.");
  // This is a reviewed preview, not canonical state or a command to the model.
  const previous = {
    name: clean(previousDraft.name, 120), summary: clean(previousDraft.summary, 1200),
    kind: clean(previousDraft.kind, 20), secrecy: clean(previousDraft.secrecy, 20),
    tags: list(previousDraft.tags).slice(0, 6).map(tag => clean(tag, 60)),
    ...(Number.isFinite(previousDraft.focus?.lng) && Number.isFinite(previousDraft.focus?.lat) ? { focus: { lng: previousDraft.focus.lng, lat: previousDraft.focus.lat } } : {}),
    durationDays: plan.durationDays, monthlyCost: plan.monthlyCost, ongoing: Boolean(plan.ongoing),
    milestones: plan.milestones.map(({ title, atProgress }) => ({ title, atProgress })),
    effects: plan.effects, yields: plan.yields ?? [],
  };
  return `Revise this uncommitted Project draft; it has not started. Return a complete replacement proposal for review.\n${original}\nPrevious preview (context only): ${JSON.stringify(previous)}\nPlayer's requested change (takes precedence over conflicting earlier details): ${change}`;
};

const sameAmount = (a, b) => typeof a === "number" && Number.isFinite(a)
  && Math.abs(a - b) <= Math.max(1e-12, Number.EPSILON * Math.abs(a) * 2);

// The planner may propose a cost/time estimate, which the native price adjusts
// before review. A promised effect is different: silently clipping or dropping
// it would make the proposal's own claims misleading. Use the existing native
// engine as the authority and reject mismatched proposals via its normal retry.
export const reviewProjectPlanCandidate = (candidate, { world, owner, statDefinition, monthlyCeilingMinor } = {}) => {
  // Budget authority comes from the caller, never the generated candidate.
  const { monthlyCeilingMinor: _untrustedCeiling, budgetRevision: _untrustedRevision, ...proposal } = candidate;
  if (monthlyCeilingMinor !== undefined && Number(candidate.monthlyCost) > monthlyCeilingMinor / 100) {
    throw new Error(`Proposed Project cost exceeds the authorized monthly ceiling. Proposed USD ${candidate.monthlyCost} per 30 days, maximum USD ${(monthlyCeilingMinor / 100).toFixed(2)} (${monthlyCeilingMinor} cents). Reduce the monthly cost, scale back the work or extend the duration.`);
  }
  const plan = acceptProjectPlanInWorld({ ...proposal, benefitVersion: PROJECT_BENEFIT_VERSION,
    ...(monthlyCeilingMinor !== undefined ? { monthlyCeilingMinor } : {}),
  }, world, owner, statDefinition);
  if (!plan) throw new Error("durationDays and monthlyCost are required.");
  if (!plan.ongoing && list(candidate.yields).length) throw new Error("Monthly benefits require an ongoing programme.");
  const check = (raw, accepted, scale) => {
    if (list(raw).length !== list(accepted).length) {
      throw new Error("Each proposed benefit must survive native validation once; remove unsupported, duplicate or zero effects.");
    }
    list(raw).forEach((effect, index) => {
      const normalized = normalizeProjectEffect(effect, { scale, benefitVersion: PROJECT_BENEFIT_VERSION, customPrecision: true });
      const kept = accepted[index];
      if (!normalized || normalized.type !== kept.type || normalized.stat !== kept.stat) {
        throw new Error("Use one supported canonical target for each proposed benefit.");
      }
      if ((kept.type === "stat" || kept.type === "relation") && !sameAmount(effect.change, kept.change)) {
        throw new Error(`Proposed benefit ${kept.stat || kept.country}: native limits or precision accept change ${kept.change}, not ${effect.change}. Return a coherent proposal using the supported amount.`);
      }
    });
  };
  check(candidate.effects, plan.effects, "once");
  check(candidate.yields, plan.yields, "month");
  return plan;
};
