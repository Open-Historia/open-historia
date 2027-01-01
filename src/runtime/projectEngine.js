/*! Open Historia — the projects engine: plans, funding, the daily clock and bounded effects © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "lets rework projects entirely… right now they dont actually effect the world
// actively and dont progress normally. it seems like they just sit doing
// nothing" (the owner, 2026-11-15).
//
// They sat because the model was the clock: an entry moved only when a time
// skip chose to write an op for it, and the prompt said that writing none was
// usually right. Here the ENGINE is the clock, as the front engine is for a war:
//
//   plan        what a project is set to cost and take, written once, when it is
//               planned (the Projects tab's one request, the advisor, or a time
//               skip opening one for a country nobody plays): how many days of
//               work at normal funding, what it costs a month, the checkpoints on
//               the way (each at a share of the work), and what it does to the
//               world when it is done (effects, applied once) or, for a
//               programme that runs on, every month it runs (yields).
//   funding     none, low, normal or high: what the owner pays a month and how
//               fast the work goes, both by FUNDING_RATE.
//   the tick    every day: each owner's project budget (a share of its economy,
//               set by how its treasury stands) pays its projects' daily cost,
//               the best funded first; the work moves by the share paid, times a
//               capacity the owner's economy and stability set (0.5 to 1.5). A
//               project paid next to nothing for a month stalls for want of
//               funds, and takes up again by itself on a day the budget has room.
//
// A time skip runs the period's tick BEFORE its prompt is written (forecast),
// and the prompt tells the model what came of it: these checkpoints reached on
// these days, this project done on that day with these effects, that one
// stalled. The model tells those as events. After the answer the same tick is
// run again on the same board (apply), so what was told is what happens. The
// model's own part is planning, and the setbacks and breakthroughs its events
// cause (adjustments, each bounded), which take hold from the next period, so
// they can never contradict what this period was told.
//
// Pure, deterministic, and loads in plain Node: no Date.now, no random, no
// import that reaches the map.

import { addGameDays, diffGameDays, gameDateDayNumber, normalizeGameDate } from "./gameDates.js";
import { dailyProjectLimit, projectLimit, splitProjectAllowance, SURPLUS_LIMIT } from "./projectAllowance.js";
import { worksCapacity } from "./domesticMarket.js";
import { surplusCalendar } from "./operatingBudget.js";
import { treasuryFactor } from "./militaryFunding.js";
import { militaryReadinessOf, projectMilitaryBaseline, readinessTargetIssue } from "./militaryStats.js";
import { openProjectFinanceClock, projectFinanceSnapshot } from "./projectFinance.js";
import { openTreasuryPaymentClock } from "./nationalTreasurySettlement.js";
import { nameKey, sameName } from "../../server/nameKey.js";
import { NATIONAL_NATIVE_METRICS, normalizeStatSheetDefinition } from "./statIndexDefinitions.js";
import { buildOwnerAliasMap, createOwnerResolver } from "./ownerNames.js";

// ---- the vocabulary ---------------------------------------------------------

export const FUNDING_LEVELS = Object.freeze(["none", "low", "normal", "high"]);
// What a level multiplies, cost and speed alike.
export const FUNDING_RATE = Object.freeze({ none: 0, low: 0.5, normal: 1, high: 1.5 });
// The order the budget pays in: the best funded first.
const PAYING_ORDER = Object.freeze(["high", "normal", "low"]);
// The old priority dial, read as funding when a save from before is opened.
export const FUNDING_FROM_PRIORITY = Object.freeze({ high: "high", normal: "normal", low: "low" });

// The statuses a project can have. planning: opened without a plan yet (the
// advisor named an effort and nobody has planned it); active: being worked;
// stalled: work has stopped for a reason (STALL_REASONS); paused: funding
// none, by the owner's choice; and the three endings.
export const ENGINE_STATUSES = Object.freeze(["planning", "active", "stalled", "paused", "complete", "failed", "cancelled"]);
export const OPEN_ENGINE_STATUSES = Object.freeze(["planning", "active", "stalled", "paused"]);
// funds: paid next to nothing for STALL_AFTER_DAYS (it takes up again by itself);
// site: what it was built around is gone; blocked: the intelligence it rests on
// is in doubt (projects.js spyIntelDoubtOps).
export const STALL_REASONS = Object.freeze(["funds", "site", "blocked"]);

// A country's project budget: this share of its economy a year, more with a
// budget in surplus and less under deficit and debt (militaryFunding.js
// treasuryFactor, the same reading its forces' funding takes).
export const PROJECT_BUDGET_GDP_SHARE = 0.02;
// One project may cost at most this share of its owner's monthly project budget
// at normal funding, so no plan can swallow a country's whole budget.
export const COST_SHARE_OF_BUDGET_MOST = 0.5;
// A project paid less than this share of what it was due on a day is starved;
// STALL_AFTER_DAYS of that in a row stall it, and a stalled one resumes on a
// day the budget has RESUME_SHARE of its due left over after the others.
export const STARVED_SHARE = 0.1;
export const STALL_AFTER_DAYS = 30;
export const RESUME_SHARE = 0.5;
export const CAPACITY_LEAST = 0.5;
export const CAPACITY_MOST = 1.5;
export const DURATION_LEAST = 14;
export const DURATION_MOST = 3650;
export const LEGACY_DURATION_DAYS = 365;
export const DAYS_PER_MONTH = 30;
export const MILESTONES_MOST = 6;
export const EFFECTS_MOST = 8;
export const YIELDS_MOST = 4;
export const STRUCTURES_MOST = 2;
export const TERRITORY_MOST = 6;
// What one event may do to a project: set it back or bring it on by so many
// days of work, or raise its monthly cost by so much (each overrun at most
// OVERRUN_PERCENT_MOST, all of them together at most OVERRUN_TOTAL_MOST).
export const SETBACK_DAYS_MOST = 180;
export const BOOST_DAYS_MOST = 90;
export const OVERRUN_PERCENT_MOST = 50;
export const OVERRUN_TOTAL_MOST = 150;
export const ADJUSTMENTS_KEPT = 8;
// The countries nobody plays may run this many projects each at once, and this
// many between them; a time skip may open this many.
export const AI_OPEN_PER_COUNTRY_MOST = 3;
export const AI_OPEN_TOTAL_MOST = 36;
export const SKIP_CREATES_MOST = 4;

const asArray = (value) => (Array.isArray(value) ? value : []);
const asText = (value, most = 400) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const within = (value, least, most) => Math.min(most, Math.max(least, value));
const finite = (value) => {
  if (value === null || value === undefined || value === "") return NaN;
  const number = Number(typeof value === "string" ? value.replace(/[,_\s]/g, "") : value);
  return Number.isFinite(number) ? number : NaN;
};
const round2 = (value) => Math.round(value * 100) / 100;
// The canonical public payment is a Number encoding whole USD cents. Test
// the encoding's round trip, not the floating-point error of multiplying it
// by 100. At large magnitudes two neighboring cents may encode as the same
// Number; those are not uniquely recoverable and must still be refused.
export const projectCumulativeMinor = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  let cents = Math.round(value * 100);
  // Near the safe-integer boundary the multiplication can round to an
  // adjacent cent. Recover only the candidate that encodes back exactly.
  if (cents / 100 !== value) {
    if ((cents - 1) / 100 === value) cents -= 1;
    else if ((cents + 1) / 100 === value) cents += 1;
  }
  if (!Number.isSafeInteger(cents) || cents < 0 || cents / 100 !== value
    || (cents > 0 && (cents - 1) / 100 === value)
    || (cents + 1) / 100 === value) return null;
  return cents;
};
// Projects pay daily, but their public paid-to-date value is in cents. Rounding
// that value on EVERY day used to discard the fractional cents forever: a
// $1/month project recorded $0.90 after 30 fully paid days. Carry the sub-cent
// remainder as part of the canonical Project, including through save/Undo.
const bookProjectPayment = (project, paid, cash = null, loanMinor = 0, apportioned = false) => {
  // Preserve the old engine's explicit zero-paid value for unassessed owners.
  // Missing cash still authorizes no payment; it must not disappear from the
  // board as an undefined display value.
  if (paid === 0) {
    project.spent = Number(project.spent) || 0;
    return;
  }
  if (!(paid > 0)) throw new RangeError("Project payment amount is invalid.");
  const prior = Number(project.spent) || 0;
  const carry = project.spentRemainder === undefined ? 0 : project.spentRemainder;
  if (typeof carry !== "number" || !Number.isFinite(carry) || Math.abs(carry) > 0.00500001) {
    throw new RangeError("Project payment remainder is invalid.");
  }
  let booked, remainder;
  const cap = dailyCeilingMinor(project.plan);
  if (cash === null && cap === null) {
    // The cents already booked are kept apart from the day's own: added to a
    // programme that has spent tens of billions, a payment's sub-cent part is
    // lost in the sum's own rounding, and the remainder read back from it could
    // pass half a cent. The same day then refused every skip (issue #1114).
    const today = carry + paid;
    booked = round2(round2(prior) + round2(today));
    remainder = today - round2(today);
  } else {
    // In a settled account the restricted loan portion is already an exact
    // receipt. Round only the ordinary payment plus its existing carry, then
    // bound that increment by the actual remaining liquid cents. A loan-only
    // day must not convert a previous fractional carry into a new cash debit.
    const first = projectCumulativeMinor(project.spent === undefined ? 0 : project.spent);
    if (first === null || !Number.isSafeInteger(loanMinor) || loanMinor < 0) {
      throw new RangeError("Treasury: Project payment cannot reconcile to exact cents.");
    }
    const ordinary = Math.max(0, paid - loanMinor / 100);
    // A cent already split between peers is final. Retain any earlier
    // sub-cent balance until this job next receives its full daily rate.
    const accrued = (apportioned ? 0 : carry) + ordinary;
    const rounded = ordinary === 0 ? 0 : Math.max(0, Math.round(accrued * 100));
    if (!Number.isSafeInteger(rounded)) throw new RangeError("Treasury: Project payment exceeds exact cents.");
    if (cap !== null && loanMinor > cap) throw new Error("Project credit exceeds authorized daily expenditure.");
    const available = cash === null ? BigInt(Number.MAX_SAFE_INTEGER) : cash;
    const authorized = cap === null ? available : BigInt(cap - loanMinor);
    const limit = available < authorized ? available : authorized;
    const increment = BigInt(rounded) > limit ? limit : BigInt(rounded);
    const exact = BigInt(first) + BigInt(loanMinor) + increment;
    if (exact > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("Treasury: Project payment exceeds exact cents.");
    booked = Number(exact) / 100;
    if (projectCumulativeMinor(booked) !== Number(exact)) throw new RangeError("Treasury: Project payment cannot represent exact cents.");
    remainder = apportioned ? carry : accrued - Number(increment) / 100;
  }
  // Half a cent, and what floating point adds to it for a payment of this size.
  const noise = Math.max(1e-8, paid * Number.EPSILON * 4);
  if (!Number.isFinite(booked) || booked < 0 || !Number.isFinite(remainder) || Math.abs(remainder) > 0.005 + noise) {
    throw new RangeError("Project payment amount cannot be represented safely.");
  }
  remainder = within(remainder, -0.005, 0.005);
  project.spent = booked;
  project.spentRemainder = Math.abs(remainder) < 1e-10 ? 0 : remainder;
};
// Progress is kept to four places: a ten-year programme moves a few hundredths a
// day, and a tick works unrounded and rounds once, at its end.
export const roundProgress = (value) => Math.round(value * 10000) / 10000;
// A share of the work counts as reached within this much of it, so 30 days of
// 100/30 lands on the thirtieth day and not, by a floating-point hair, the next.
const REACHED = 1e-9;

export const resolveFunding = (value) => {
  const raw = asText(value, 20).toLowerCase();
  return FUNDING_LEVELS.includes(raw) ? raw : "";
};
export const fundingRate = (funding) => FUNDING_RATE[resolveFunding(funding) || "normal"];

// ---- effects ------------------------------------------------------------------
//
// "AI decides freely, within bounds" (the owner's choice, 2026-11-15). An effect
// is a number on one of the game's own systems, and the engine holds its size:
//
//   stat        a figure of a country's sheet (the owner's unless `country`
//               names another): stability, indices.<key>, military.<figure>,
//               economy.<figure>, population.total, customStats.<key>.
//               Points on a 0-100 scale, per cent of the value for GDP and
//               population, percentage points for the economy's rates.
//   relation    the owner's relation with `country`, in points (-100 to 100).
//   structure   a structure on the map, at lng/lat (or the project's focus).
//   unitType    a unit type the owner may field from then on (unitTypes.js),
//               its figures within UNIT_FIGURE_LEAST..UNIT_FIGURE_MOST.
//   territory   a region (by name) that passes to `country`, or that it claims.
//
// The bounds are shares of a scale or of a value, so they hold for a country of
// any size: no single project moves a 0-100 figure by more than 8 points, a
// GDP by more than 3 %, a relation by more than 15.
export const EFFECT_TYPES = Object.freeze(["stat", "relation", "structure", "unitType", "territory"]);
export const UNIT_FIGURE_LEAST = 0.5;
export const UNIT_FIGURE_MOST = 1.6;
const UNIT_BASES = Object.freeze(["infantry", "armor", "air", "naval", "artillery", "garrison"]);
export const READINESS_PROJECT_STAT = "military.readiness";
const MILITARY_FIGURES = Object.freeze(["quality", "technology", "land", "sea", "air", "spending", "readiness"]);
const ECONOMY_RATES = Object.freeze(["gdpGrowth", "inflation", "unemployment", "budgetBalance"]);
const KEY = /^[A-Za-z][A-Za-z0-9]{0,39}$/;

// How a stat is measured, and the most one completion (`once`) or one month of
// a programme's yield (`month`) may move it.
//   points    0-100 scale          percent   share of the value     rate   percentage points
export const STAT_BOUNDS = Object.freeze({
  points: { once: 8, month: 0.5 },
  percentGdp: { once: 3, month: 0.25 },
  percentPopulation: { once: 1, month: 0.05 },
  rate: { once: 2, month: 0.2 },
  debt: { once: 5, month: 0.5 },
  percentCustom: { once: 5, month: 0.5 },
});
export const RELATION_BOUNDS = Object.freeze({ once: 15, month: 1 });

// Version 2 is a new Project-plan contract, not a wider treaty or legacy
// effect normalizer. One old completion unit remains the pricing denominator;
// a large one-off benefit may request up to five such units. Recurring and
// non-stat benefits retain their existing ceilings.
export const PROJECT_BENEFIT_VERSION = 2;
export const PROJECT_COMPLETION_UNITS_MOST = 5;
const completionMultiplier = (version, scale) =>
  version === PROJECT_BENEFIT_VERSION && scale === "once" ? PROJECT_COMPLETION_UNITS_MOST : 1;

// The kind of figure a stat path names, or "" for none the engine can move.
export const statMeasure = (path) => {
  const [head, key, ...rest] = asText(path, 80).split(".");
  if (rest.length) return "";
  if (head === "stability" && key === undefined) return "points";
  if (head === "indices" && KEY.test(key ?? "")) return "points";
  if (head === "military" && MILITARY_FIGURES.includes(key)) return "points";
  if (head === "economy" && key === "gdp") return "percentGdp";
  if (head === "economy" && key === "publicDebt") return "debt";
  if (head === "economy" && ECONOMY_RATES.includes(key)) return "rate";
  if (head === "population" && key === "total") return "percentPopulation";
  if (head === "customStats" && KEY.test(key ?? "")) return "custom";
  return "";
};

// A stat path as written, folded onto the spelling the sheet uses ("Stability"
// is stability, "economy.GDP" is economy.gdp); "" for none.
const canonicalStatPath = (path) => {
  const raw = asText(path, 80).replace(/\s+/g, "");
  const [head = "", key] = raw.split(".");
  const lowerHead = head.toLowerCase();
  const heads = { stability: "stability", indices: "indices", military: "military", economy: "economy", population: "population", customstats: "customStats" };
  const fixedHead = heads[lowerHead] ?? "";
  if (!fixedHead) return "";
  if (fixedHead === "stability") return key === undefined ? "stability" : "";
  if (key === undefined) return "";
  if (fixedHead === "military") return MILITARY_FIGURES.find((figure) => figure.toLowerCase() === key.toLowerCase()) ? `military.${MILITARY_FIGURES.find((figure) => figure.toLowerCase() === key.toLowerCase())}` : "";
  if (fixedHead === "economy") {
    const known = ["gdp", "publicDebt", ...ECONOMY_RATES].find((figure) => figure.toLowerCase() === key.toLowerCase());
    return known ? `economy.${known}` : "";
  }
  if (fixedHead === "population") return key.toLowerCase() === "total" ? "population.total" : "";
  return KEY.test(key) ? `${fixedHead}.${key}` : "";
};

const boundOf = (measure, scale, current = NaN) => {
  if (measure === "custom") {
    // A custom figure on a 0-100 footing is points; anything else a share of its value.
    if (Number.isFinite(current) && current >= 0 && current <= 100) return STAT_BOUNDS.points[scale];
    return Number.isFinite(current) && current !== 0 ? Math.abs(current) * STAT_BOUNDS.percentCustom[scale] / 100 : STAT_BOUNDS.points[scale];
  }
  return STAT_BOUNDS[measure]?.[scale] ?? 0;
};

// The scenario already defines the meaning of independent custom metrics.
// Freeze just the numeric contract used by a newly approved plan, not the
// creator's display settings, current value, or a second writable statistic.
// Old plans without this optional contract keep their original interpretation.
const CUSTOM_METRIC_LIMIT = 1e18;
const CUSTOM_METRIC_KINDS = new Set(["index", "percentage", "number", "currency"]);
const invalidCustomContract = () => { throw new Error("Invalid Project custom metric contract."); };
const roundCustom = (value, decimals) => Number(value.toFixed(decimals));

const normalizeCustomMetricContract = value => {
  if (!isRecord(value) || Object.keys(value).length !== 4
    || !CUSTOM_METRIC_KINDS.has(value.kind)
    || !Number.isInteger(value.decimals) || value.decimals < 0 || value.decimals > 4
    || typeof value.minimum !== "number" || typeof value.maximum !== "number"
    || !Number.isFinite(value.minimum) || !Number.isFinite(value.maximum)
    || value.minimum < -CUSTOM_METRIC_LIMIT || value.maximum > CUSTOM_METRIC_LIMIT
    || value.minimum > value.maximum
    || roundCustom(value.minimum, value.decimals) !== value.minimum
    || roundCustom(value.maximum, value.decimals) !== value.maximum
    || (value.kind === "index" && (value.minimum !== 0 || value.maximum !== 100))) {
    invalidCustomContract();
  }
  return { kind: value.kind, decimals: value.decimals, minimum: value.minimum, maximum: value.maximum };
};

const customContractFromRow = row => {
  const { kind, decimals } = row;
  const rawMin = Math.max(-CUSTOM_METRIC_LIMIT, row.minimum ?? -CUSTOM_METRIC_LIMIT);
  const rawMax = Math.min(CUSTOM_METRIC_LIMIT, row.maximum ?? CUSTOM_METRIC_LIMIT);
  // Bounds must be representable at the author's precision. Round inwards,
  // never create a value outside the author's range merely by rounding.
  let minimum = roundCustom(rawMin, decimals), maximum = roundCustom(rawMax, decimals);
  const quantum = 10 ** -decimals;
  if (minimum < rawMin) minimum = roundCustom(minimum + quantum, decimals);
  if (maximum > rawMax) maximum = roundCustom(maximum - quantum, decimals);
  if (minimum < rawMin || maximum > rawMax) invalidCustomContract();
  return normalizeCustomMetricContract({ kind, decimals, minimum, maximum });
};

const customKeysOf = (effects, yields) => [...new Set([...effects, ...asArray(yields)]
  .filter(effect => effect.type === "stat" && statMeasure(effect.stat) === "custom")
  .map(effect => effect.stat.slice("customStats.".length)))].sort();

const normalizeCustomMetricContracts = (value, keys) => {
  if (!isRecord(value) || !keys.length || Object.keys(value).length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key))) invalidCustomContract();
  return Object.fromEntries(keys.map(key => [key, normalizeCustomMetricContract(value[key])]));
};

export const projectCustomContractOf = (plan, path) => {
  if (statMeasure(path) !== "custom") return null;
  const key = path.slice("customStats.".length);
  return Object.hasOwn(plan?.customMetricContracts ?? {}, key) ? plan.customMetricContracts[key] : null;
};

// The existing anti-exploit limits still govern admission and price. Indices
// and percentages are additive points; stocks use a bounded relative scale
// with the existing small-value allowance as a floor, not a cliff at 100.
const customEffectLimit = (contract, scale, current) => {
  const points = STAT_BOUNDS.points[scale];
  return ["number", "currency"].includes(contract.kind) && Number.isFinite(current)
    ? Math.min(1e15, Math.max(points, Math.abs(current) * STAT_BOUNDS.percentCustom[scale] / 100))
    : points;
};

// Quantize toward zero. A rounded displayed value must not consume more
// entitlement than was approved/paid; tiny fractional yields can accumulate.
export const quantizeProjectCustomAmount = (amount, decimals) => {
  const rounded = roundCustom(amount, decimals);
  const tolerance = Math.max(1e-12, Number.EPSILON * Math.abs(amount) * 2);
  return Math.abs(rounded) <= Math.abs(amount) + tolerance
    ? rounded
    : roundCustom(rounded - Math.sign(amount) * 10 ** -decimals, decimals);
};

// One effect as a plan keeps it, bounded on its own scale; null for one the
// engine cannot carry out. `scale` "once" for a completion's effects, "month"
// for a programme's yields (stat and relation only).
export const normalizeProjectEffect = (value, { scale = "once", benefitVersion, customPrecision = false } = {}) => {
  if (!isRecord(value)) return null;
  const named = asText(value.type || value.system, 20);
  const type = named || (EFFECT_TYPES.includes(asText(value.kind, 20)) ? asText(value.kind, 20) : "");
  const country = asText(value.country || "", 120);
  if (type === "stat") {
    const stat = canonicalStatPath(value.stat || value.path || value.field);
    const measure = statMeasure(stat);
    const rawChange = value.change ?? value.delta ?? value.amount;
    const change = finite(rawChange);
    if (stat === READINESS_PROJECT_STAT && (typeof rawChange !== "number" || (scale === "once" && !Number.isInteger(rawChange)))) return null;
    if (!measure || !Number.isFinite(change) || change === 0) return null;
    // Custom figures are bounded against their value when applied; here only by
    // the widest a plan can say.
    const most = measure === "custom" ? Math.max(STAT_BOUNDS.points[scale], 1e15) : boundOf(measure, scale) * completionMultiplier(benefitVersion, scale);
    const bounded = within(change, -most, most);
    const held = measure === "custom" && customPrecision ? roundCustom(bounded, 4) : round2(bounded);
    if (held === 0) return null;
    return { type, stat, change: held, ...(country ? { country } : {}) };
  }
  if (type === "relation") {
    const change = finite(value.change ?? value.delta ?? value.amount);
    if (!country || !Number.isFinite(change) || change === 0) return null;
    const most = RELATION_BOUNDS[scale];
    const held = round2(within(change, -most, most));
    return held === 0 ? null : { type, country, change: held };
  }
  if (scale !== "once") return null;
  if (type === "structure") {
    const name = asText(value.name, 120);
    if (!name) return null;
    const lng = finite(value.lng ?? value.lon);
    const lat = finite(value.lat);
    const placed = Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90 && !(lng === 0 && lat === 0);
    const kind = asText(named ? value.kind : value.structure, 40).toLowerCase();
    return { type, name, kind: kind || "facility", ...(placed ? { lng: Math.round(lng * 1000) / 1000, lat: Math.round(lat * 1000) / 1000 } : {}) };
  }
  if (type === "unitType") {
    const name = asText(value.name, 60);
    if (!name) return null;
    const base = asText(value.base, 20).toLowerCase();
    const figure = (raw) => {
      const number = finite(raw);
      return Number.isFinite(number) ? round2(within(number, UNIT_FIGURE_LEAST, UNIT_FIGURE_MOST)) : 1;
    };
    return {
      type,
      name,
      base: UNIT_BASES.includes(base) ? base : "infantry",
      attack: figure(value.attack),
      toughness: figure(value.toughness),
      speed: figure(value.speed),
      ...(asText(value.icon, 8) ? { icon: asText(value.icon, 8) } : {}),
      ...(asText(value.note, 240) ? { note: asText(value.note, 240) } : {}),
    };
  }
  if (type === "territory") {
    const region = asText(value.region || value.regionId, 160).replace(/^region:\s*/i, "");
    if (!region || !country) return null;
    return { type, region, country, ...(value.claim === true ? { claim: true } : {}) };
  }
  return null;
};

// ---- what a completion did ------------------------------------------------------
//
// "Project was completed and the listed changes didn't happen" (a player,
// 2026-11-26). A completion's effects were carried out where they could be and
// passed over, without a word, where they could not: a figure the sheet does not
// have, a country whose figures had never been read, a structure with no place.
// Each effect now ends with a result the project keeps and the player is shown:
//   applied   carried out; `change` is what was actually moved (the bound may
//             have held it)
//   waiting   a stat of a country whose figures have not been read yet: carried
//             out as soon as they are (gameState.js applyProjectOutcomesToWorld)
//   refused   not carried out, for `reason`, one of EFFECT_REFUSALS
export const EFFECT_RESULT_STATUSES = Object.freeze(["applied", "waiting", "refused"]);
//   noFigure    the sheet has no such figure to move
//   noSheet     the country has no sheet and is not one the game reads figures for
//   sameCountry a relation of a country with itself
//   noPlace     a structure with no place to stand (no coordinates, no focus)
//   noChange    held to nothing by its bound
//   noCountry   it names a country the world does not have
//   noRegion    land that is not on the map, or not its holder's to give
export const EFFECT_REFUSALS = Object.freeze(["noFigure", "noSheet", "sameCountry", "noPlace", "noChange", "noCountry", "noRegion"]);
export const EFFECT_RESULTS_KEPT = 16;

// One effect's result as a project keeps it; null for none.
export const normalizeEffectResult = (value) => {
  if (!isRecord(value)) return null;
  const status = asText(value.status, 12);
  if (!EFFECT_RESULT_STATUSES.includes(status)) return null;
  const effect = isRecord(value.effect) ? value.effect : null;
  if (!effect || !EFFECT_TYPES.includes(asText(effect.type, 20))) return null;
  const change = finite(value.change);
  const reason = asText(value.reason, 20);
  return {
    status,
    effect,
    ...(status === "applied" && Number.isFinite(change) ? { change: round2(change) } : {}),
    ...(status === "refused" && EFFECT_REFUSALS.includes(reason) ? { reason } : {}),
    ...(normalizeGameDate(value.date) ? { date: normalizeGameDate(value.date) } : {}),
  };
};
export const normalizeEffectResults = (list) => asArray(list).map(normalizeEffectResult).filter(Boolean).slice(-EFFECT_RESULTS_KEPT);

// A list of effects as a plan keeps it: each bounded, a stat or a relation said
// twice summed and bounded again, at most `most` of them, at most
// STRUCTURES_MOST structures, one unit type and TERRITORY_MOST regions.
export const normalizeProjectEffects = (list, { scale = "once", most = scale === "once" ? EFFECTS_MOST : YIELDS_MOST, benefitVersion, customPrecision = false, onCapacityExceeded = null } = {}) => {
  const out = [];
  let structures = 0;
  let unitTypes = 0;
  let territory = 0;
  for (const raw of asArray(list)) {
    const effect = normalizeProjectEffect(raw, { scale, benefitVersion, customPrecision });
    if (!effect) continue;
    if (effect.type === "stat" || effect.type === "relation") {
      const keyOf = (entry) => `${entry.type}|${entry.stat ?? ""}|${nameKey(entry.country ?? "")}`;
      const same = out.find((other) => keyOf(other) === keyOf(effect));
      if (same) {
        const merged = normalizeProjectEffect({ ...same, change: same.change + effect.change }, { scale, benefitVersion, customPrecision });
        out.splice(out.indexOf(same), 1, ...(merged ? [merged] : []));
        continue;
      }
    }
    if (effect.type === "structure" && (structures += 1) > STRUCTURES_MOST) continue;
    if (effect.type === "unitType" && (unitTypes += 1) > 1) continue;
    if (effect.type === "territory" && (territory += 1) > TERRITORY_MOST) continue;
    if (out.length >= most) {
      onCapacityExceeded?.();
      break;
    }
    out.push(effect);
  }
  return out;
};

// Inspect raw non-event Project proposals BEFORE normalization discards a
// distinct effect beyond the native list capacity. Use the same normalizer
// (including legitimate duplicate merging), not a competing counting rule.
// Refuse the whole batch: a cancel and differently named replacement may be
// dependent, and neither should take effect if the replacement loses benefits.
// Saved plans and event normalization keep their existing bounded behavior.
export const assertProjectOpsEffectCapacity = (ops) => {
  for (const raw of asArray(ops)) {
    if (!isRecord(raw)) continue;
    const kind = asText(raw.op || raw.action).toLowerCase();
    const source = kind === "create" ? (isRecord(raw.project) ? raw.project : raw)
      : kind === "update" ? (raw.patch ?? raw.project ?? raw) : null;
    const plan = source?.plan;
    if (!isRecord(plan)) continue;
    const name = asText(source.name || raw.name || source.title || raw.title || raw.projectId || raw.id, 120) || "Unnamed Project";
    const refuse = (label, most) => () => {
      throw new Error(`Project "${name}" has too many ${label} (maximum ${most}). No Project changes in this batch were applied. Revise the plan before replacing existing work.`);
    };
    const benefitVersion = plan.benefitVersion === PROJECT_BENEFIT_VERSION ? PROJECT_BENEFIT_VERSION : undefined;
    normalizeProjectEffects(plan.effects, {
      scale: "once", benefitVersion, customPrecision: true,
      onCapacityExceeded: refuse("completion effects", EFFECTS_MOST),
    });
    if (plan.ongoing === true || plan.ongoing === "true") {
      normalizeProjectEffects(plan.yields, {
        scale: "month", customPrecision: true,
        onCapacityExceeded: refuse("monthly yields", YIELDS_MOST),
      });
    }
  }
};

// ---- the plan -----------------------------------------------------------------

const milestoneId = (index) => `m${index + 1}`;

// Checkpoints as a plan keeps them: a title and the share of the work at which
// it is reached (1-99), in order, each once; `reachedAt` is the day the engine
// reached it, `missed` one the project ended before.
export const normalizePlanMilestones = (list) => {
  const kept = [];
  for (const raw of asArray(list)) {
    const source = typeof raw === "string" ? { title: raw } : raw;
    if (!isRecord(source)) continue;
    const title = asText(source.title || source.name, 120);
    if (!title) continue;
    const at = finite(source.atProgress ?? source.at ?? source.progress);
    kept.push({
      id: asText(source.id, 40),
      title,
      atProgress: Number.isFinite(at) ? Math.round(within(at, 1, 99)) : NaN,
      reachedAt: normalizeGameDate(source.reachedAt) || "",
      ...(source.reached === true || normalizeGameDate(source.reachedAt) ? { reached: true } : {}),
      ...(source.missed === true ? { missed: true } : {}),
    });
  }
  // Any without a share of its own is spread evenly between those around it.
  kept.forEach((entry, index) => {
    if (Number.isFinite(entry.atProgress)) return;
    entry.atProgress = Math.round(((index + 1) / (kept.length + 1)) * 98) + 1;
  });
  const sorted = kept
    .sort((a, b) => a.atProgress - b.atProgress)
    .filter((entry, index, list) => list.findIndex((other) => other.title.toLowerCase() === entry.title.toLowerCase()) === index)
    .slice(0, MILESTONES_MOST);
  return sorted.map((entry, index) => ({ ...entry, id: entry.id || milestoneId(index) }));
};

// A plan as a project keeps it, held to the engine's absolute bounds; null for
// no plan. What is bounded against the owner's own budget is boundPlanForOwner.
// Exact constant-2026 USD cents. Omission is uncapped; zero is a real
// expenditure prohibition. This field is not an AI estimate.
export const normalizeProjectMonthlyCeiling = value => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid Project monthly expenditure ceiling.");
  return value;
};
const dailyCeilingMinor = plan => Object.hasOwn(plan ?? {}, "monthlyCeilingMinor")
  ? Math.floor(normalizeProjectMonthlyCeiling(plan.monthlyCeilingMinor) / DAYS_PER_MONTH)
  : null;

const proposedMonthlyCost = value => finite(value.monthlyCost ?? value.costPerMonth ?? value.cost);

export const normalizeProjectPlan = (value, { proposal = false } = {}) => {
  if (!isRecord(value)) return null;
  const days = finite(value.durationDays ?? value.days ?? value.duration);
  const cost = proposedMonthlyCost(value);
  if (!Number.isFinite(days)) return null;
  const ongoing = value.ongoing === true || value.ongoing === "true";
  if (value.benefitVersion != null && value.benefitVersion !== PROJECT_BENEFIT_VERSION) {
    throw new Error("Unsupported Project benefit contract version.");
  }
  const benefitVersion = value.benefitVersion === PROJECT_BENEFIT_VERSION ? PROJECT_BENEFIT_VERSION : undefined;
  // A proposal may pass through generic op normalization before its scenario
  // is loaded. Preserve four places for proposals and typed saved plans;
  // untyped saved plans retain their original two-place normalization.
  const customPrecision = proposal || Object.hasOwn(value, "customMetricContracts");
  const effects = normalizeProjectEffects(value.effects, { scale: "once", benefitVersion, customPrecision });
  const yields = ongoing ? normalizeProjectEffects(value.yields, { scale: "month", customPrecision }) : undefined;
  const customMetricContracts = Object.hasOwn(value, "customMetricContracts")
    ? normalizeCustomMetricContracts(value.customMetricContracts, customKeysOf(effects, yields))
    : null;
  return {
    ...(benefitVersion ? { benefitVersion } : {}),
    durationDays: Math.round(within(days, DURATION_LEAST, DURATION_MOST)),
    monthlyCost: Number.isFinite(cost) && cost > 0 ? Math.min(cost, 1e15) : 0,
    ...(Object.hasOwn(value, "monthlyCeilingMinor") ? { monthlyCeilingMinor: normalizeProjectMonthlyCeiling(value.monthlyCeilingMinor) } : {}),
    ...(Object.hasOwn(value, "budgetRevision") ? { budgetRevision: normalizeProjectMonthlyCeiling(value.budgetRevision) } : {}),
    ...(ongoing ? { ongoing: true } : {}),
    milestones: normalizePlanMilestones(value.milestones),
    effects,
    ...(ongoing ? { yields } : {}),
    ...(customMetricContracts ? { customMetricContracts } : {}),
    ...(normalizeGameDate(value.plannedAt) ? { plannedAt: normalizeGameDate(value.plannedAt) } : {}),
    ...(value.legacy === true ? { legacy: true } : {}),
  };
};

// ---- an owner's means -------------------------------------------------------

// A country's sheet by its name, case and accents aside; null for none.
// Scenario-level funding BASIS, not a treasury ledger. A non-monetary scenario
// deliberately models projects as time/effort without creating cash or GDP.
// The default is an estimated GDP allowance; no AI can switch the basis.
export const projectFundingMode = (world) =>
  world?.projectFundingMode === "nonmonetary" ? "nonmonetary" : "gdp-proxy";

export const sheetOf = (world, owner) => {
  const sheets = isRecord(world?.countryStats) ? world.countryStats : {};
  if (!asText(owner)) return null;
  if (isRecord(sheets[owner])) return sheets[owner];
  const key = Object.keys(sheets).find((name) => sameName(name, owner));
  return key ? sheets[key] : null;
};

// Read projection for Project admission/settlement. The scenario's recorded
// readiness counts before any live sheet exists; never materialize a default.
const trainingFigures = ["technology", "quality"];
export const militaryProjectStat = stat => stat === READINESS_PROJECT_STAT || trainingFigures.some(key => stat === "military." + key);
export const projectStatSheetOf = (world, owner) => {
  let sheet = sheetOf(world, owner);
  // Only extend existing, standard sheets. Preserve a live zero, a custom
  // contract or an unassessed scenario. Reading does not write a rating.
  if (sheet && !sheet.customStats && !sheet.continuity?.progressionBlocked) {
    const source = projectMilitaryBaseline(world, owner);
    for (const key of trainingFigures) {
      const n = source?.[key];
      if (!Number.isInteger(n) || n < 0 || n > 100 || Object.hasOwn(sheet.military ?? {}, key)) continue;
      sheet = { ...sheet, military: { ...sheet.military, [key]: n } };
    }
  }
  const readiness = militaryReadinessOf(world, owner);
  if (readiness === null || readinessTargetIssue(world, owner)) {
    if (!Object.hasOwn(sheet?.military ?? {}, "readiness")) return sheet;
    const military = { ...sheet.military };
    delete military.readiness;
    return { ...sheet, military };
  }
  if (sheet?.military?.readiness === readiness) return sheet;
  return { ...sheet, military: { ...sheet?.military, readiness } };
};

// What an owner has for its projects per month in the native GDP unit.
// Null means UNASSESSED, never zero GDP or unlimited money: no payment is
// booked against it, and its projects work at their planned pace until its
// economy is read (tickProjects).
export const monthlyProjectBudget = (sheet) => {
  const gdp = finite(sheet?.economy?.gdp);
  if (!(gdp > 0)) return null;
  return (gdp * PROJECT_BUDGET_GDP_SHARE * treasuryFactor(sheet)) / 12;
};

// Expanded plans use the same whole-cent national limit at preview and
// pricing. A fractional cent left by the GDP calculation must not make
// the bounded estimate look more expensive than the final ceiling.
const monthlyLimitFromBudget = (budget, expanded = true) => {
  if (budget === null) return null;
  const limit = budget * COST_SHARE_OF_BUDGET_MOST;
  return expanded ? Math.floor(Math.min(1e15, limit) * 100) / 100 : limit;
};
export const monthlyProjectCostLimitUsd = sheet => monthlyLimitFromBudget(monthlyProjectBudget(sheet));

// How fast an owner can work: 1 for an ordinary state, up to CAPACITY_MOST for
// a stable, growing one with a sound treasury, down to CAPACITY_LEAST for one
// in collapse. A figure the sheet lacks counts as ordinary.
export const capacityOf = (sheet, market) => {
  if (!isRecord(sheet)) return 1;
  let factor = 1;
  const stability = finite(sheet.stability);
  if (Number.isFinite(stability)) factor += ((within(stability, 0, 100) - 50) / 100) * 0.8;
  const growth = finite(sheet.economy?.gdpGrowth);
  if (Number.isFinite(growth)) factor += within(growth, -10, 10) / 40;
  if (finite(sheet.economy?.gdp) > 0) factor += (treasuryFactor(sheet) - 1) * 0.5;
  return round2(within(factor * worksCapacity(market), CAPACITY_LEAST, CAPACITY_MOST));
};

// A figure of a sheet by its stat path; NaN where the sheet has none.
export const statValueOf = (sheet, path) => {
  const [head, key] = asText(path, 80).split(".");
  if (!isRecord(sheet)) return NaN;
  if (head === "stability") return finite(sheet.stability);
  const group = sheet[head];
  if (path === READINESS_PROJECT_STAT) {
    const value = group?.[key];
    return Number.isInteger(value) && value >= 0 && value <= 100 ? value : NaN;
  }
  return isRecord(group) ? finite(group[key]) : NaN;
};

// A stat change held to its bound against the figure it moves: points and rates
// on their scale, a custom figure off the 0-100 footing as a share of its value.
// `scale` "once" or "month".
// The monthly entitlement is bounded before it enters carry. Its release
// may be larger than one month's cap, but only from already earned fractions.
export const boundProjectYield = (path, change, sheet) => {
  const measure = statMeasure(path);
  const current = statValueOf(sheet, path);
  if (!measure || !Number.isFinite(current) || !Number.isFinite(change)) return 0;
  const most = boundOf(measure, "month", current);
  return within(change, -most, most);
};

export const normalizeProjectYieldSettlement = (value, lastYieldAt) => {
  if (!isRecord(value) || value.version !== 1
    || !Number.isSafeInteger(value.generated) || value.generated < 0
    || !Number.isSafeInteger(value.settled) || value.settled < 0 || value.settled > value.generated
    || typeof value.through !== "string" || (value.through && normalizeGameDate(value.through) !== value.through)
    || (lastYieldAt && normalizeGameDate(lastYieldAt) !== lastYieldAt)
    || (value.through && (!lastYieldAt || diffGameDays(value.through, lastYieldAt) < 0))
    || (value.settled > 0 && !value.through)
    || (value.generated > value.settled && !lastYieldAt)
    || (value.generated === value.settled && value.through !== (lastYieldAt || ""))
    || !Array.isArray(value.carry) || value.carry.length > YIELDS_MOST) {
    throw new Error("Project yield settlement is invalid.");
  }
  const seen = new Set();
  const carry = value.carry.map(row => {
    const key = JSON.stringify([nameKey(row?.country), row?.stat]);
    if (!isRecord(row) || typeof row.country !== "string" || !nameKey(row.country)
      || row.country.length > 120 || !(row.stat === "relation" || statMeasure(row.stat))
      || typeof row.amount !== "number" || !Number.isFinite(row.amount) || Math.abs(row.amount) >= 1
      || seen.has(key)) throw new Error("Project yield carry is invalid.");
    seen.add(key);
    return { country: row.country, stat: row.stat, amount: row.amount };
  }).filter(row => row.amount !== 0);
  return { version: 1, generated: value.generated, settled: value.settled, through: value.through, carry };
};

// Only the native clock opens this migration. The old lastYieldAt is a
// historical fence, never a request to recreate previously paid benefits.
// Keep the raw legacy carry on the record, but transfer only unambiguous,
// bounded fractions belonging to one still-approved target.
const beginYieldSettlement = (project, owner) => {
  if (project.yieldSettlement) return project.yieldSettlement;
  const carry = [];
  for (const [stat, amount] of Object.entries(project.yieldCarry ?? {})) {
    const effects = asArray(project.plan?.yields).filter(effect => effect.type === "stat" && effect.stat === stat);
    if (effects.length !== 1 || !Number.isFinite(amount) || !amount || Math.abs(amount) >= 1
      || ["percentGdp", "percentPopulation"].includes(statMeasure(stat))) continue;
    const country = effects[0].country || owner;
    if (nameKey(country)) carry.push({ country, stat, amount });
  }
  return { version: 1, generated: 0, settled: 0, through: normalizeGameDate(project.lastYieldAt) || "", carry };
};

export const boundStatChange = (path, change, sheet, scale = "once", benefitVersion) => {
  const measure = statMeasure(path);
  const number = Number(change);
  if (!measure || !Number.isFinite(number)) return 0;
  const most = boundOf(measure, scale, statValueOf(sheet, path)) * completionMultiplier(benefitVersion, scale);
  return round2(within(number, -most, most));
};

// Project benefits target canonical fields, not display aliases. Do not
// reinterpret an additive legacy custom amount as a native percentage, or a
// monthly growth delta as an annual delta. Existing stored plans remain intact;
// a definition-aware new plan must use the exact independent or native path.
export const projectOpsContainPlan = ops => asArray(ops).some(op => {
  if (!isRecord(op)) return false;
  return isRecord(op.plan) || isRecord(op.project?.plan) || isRecord(op.patch?.plan);
});

const projectNativePath = metric => metric === "militaryReadiness" ? READINESS_PROJECT_STAT : NATIONAL_NATIVE_METRICS[metric]?.path?.join(".");
const readinessEffect = effect => asText(effect?.type || effect?.system || effect?.kind, 20) === "stat"
  && canonicalStatPath(effect?.stat || effect?.path || effect?.field) === READINESS_PROJECT_STAT;
export const projectPlanUsesMilitary = plan => [...asArray(plan?.effects), ...asArray(plan?.yields)].some(effect =>
  asText(effect?.type || effect?.system || effect?.kind, 20) === "stat" &&
  militaryProjectStat(canonicalStatPath(effect?.stat || effect?.path || effect?.field)));
export const projectPlanHasReadiness = plan => [...asArray(plan?.effects), ...asArray(plan?.yields)].some(readinessEffect);

export const projectStatTargetIssue = (plan, definitionInput) => {
  for (const [scale, list] of [["once", plan?.effects], ["month", plan?.yields]]) {
    for (const effect of asArray(list).filter(readinessEffect)) {
      const change = effect.change ?? effect.delta ?? effect.amount;
      if (typeof change !== "number" || !Number.isFinite(change) || change === 0 || (scale === "once" && !Number.isInteger(change))) {
        return "Military readiness Project benefits require whole nonzero completion points or numeric monthly fractions.";
      }
    }
  }
  if (!definitionInput) return "";
  const definition = normalizeStatSheetDefinition(definitionInput, { fallbackStandard: false });
  const rows = definition.custom ? definition.sections.flatMap(section => section.stats) : [];
  const independent = new Set(rows.filter(row => !row.nativeMetric&&row.kind!=="composition").map(row => row.key));
  const compositions=new Set(rows.filter(row=>row.kind==="composition").map(row=>row.key));
  const bound = new Map(rows.filter(row => row.nativeMetric).map(row => [row.key, row.nativeMetric]));
  for (const effect of [...asArray(plan?.effects), ...(plan?.ongoing === true || plan?.ongoing === "true" ? asArray(plan?.yields) : [])]) {
    const type = asText(effect?.type || effect?.system || effect?.kind, 20);
    if (type !== "stat") continue;
    const stat = canonicalStatPath(effect.stat || effect.path || effect.field);
    if (!statMeasure(stat)) return "Unsupported Project statistic: use an existing canonical stat path.";
    if (!definition.custom || !stat.startsWith("customStats.")) continue;
    const key = stat.slice("customStats.".length);
    if(compositions.has(key))return "Project statistic "+key+" is a composition; additive scalar effects cannot change an atomic distribution.";
    if (independent.has(key)) continue;
    const metric = bound.get(key);
    if (metric) {
      const path = projectNativePath(metric);
      if (!path) return `Project statistic ${key} is a read-only native binding; ${metric === "treasuryCash" ? "Treasury cash changes only through native fiscal settlement." : "Use the existing capability system, not a separate custom effect."}`;
      return `Project statistic ${key} is a read-only native binding; use ${path}${metric === "gdpGrowthMonthly" ? " in annual percentage points" : ""} where supported, not a second custom effect.`;
    }
    return `Project statistic ${key} is not an independently authored scenario metric.`;
  }
  return "";
};

// Only relevant current scenario rows, with one writable path per native
// authority. This is context for an existing planning request, not a new task.
export const describeProjectStatTargets = (definitionInput) => {
  const definition = normalizeStatSheetDefinition(definitionInput, { fallbackStandard: false });
  if (!definition.custom) return "";
  return definition.sections.flatMap(section => section.stats).map(row => {
    if(row.kind==="composition")return row.label+": composition; no direct additive Project effect";
    if (!row.nativeMetric) return `customStats.${row.key} = ${row.label} (${row.kind}; additive units)`
      + `, ${row.decimals} decimal places${Number.isFinite(row.minimum) ? `, min ${row.minimum}` : ""}${Number.isFinite(row.maximum) ? `, max ${row.maximum}` : ""}${row.description ? `: ${row.description}` : ""}`;
    const path = projectNativePath(row.nativeMetric);
    return `${row.label}: ${statMeasure(path) ? path + (row.nativeMetric === "gdpGrowthMonthly" ? " (annual percentage points; monthly display only)" : "") : "read-only; no direct Project effect"}`;
  }).join("; ");
};

// A plan held to its owner's means: its monthly cost at most
// COST_SHARE_OF_BUDGET_MOST of the owner's budget, and each custom figure it
// moves bounded against what that figure is now. `sheetFor(country)` gives the
// sheet of a country another effect names (the owner's when it names none).
export const boundPlanForOwner = (plan, sheet, { sheetFor = () => sheet, statDefinition = null, owner = "", resolveOwner = value => value, resolveRelationOwner = resolveOwner } = {}) => {
  const issue = projectStatTargetIssue(plan, statDefinition);
  if (issue) throw new Error(issue);
  const expanded = plan?.benefitVersion === PROJECT_BENEFIT_VERSION;
  const definition = statDefinition ? normalizeStatSheetDefinition(statDefinition, { fallbackStandard: false }) : null;
  const rows = definition?.custom ? definition.sections.flatMap(section => section.stats).filter(row => !row.nativeMetric) : [];
  const rowByKey = new Map(rows.map(row => [row.key, row]));
  // A fresh admission never accepts a client's/AI's asserted metric contract.
  // A reviewed typed draft without its authoritative definition must be replanned.
  if (Object.hasOwn(plan ?? {}, "customMetricContracts") && !definition?.custom) {
    throw new Error("Project custom metric contract requires the current scenario definition.");
  }
  const { customMetricContracts: _proposedContracts, ...rawPlan } = plan ?? {};
  const canonicalEffects = effects => asArray(effects).map(effect => {
    if (!isRecord(effect) || !asText(effect.country)) return effect;
    const type = asText(effect.type || effect.system || effect.kind, 20);
    if (type !== "stat") return effect;
    const target = resolveOwner(effect.country) || effect.country;
    return { ...effect, country: owner && sameName(target, owner) ? "" : target };
  });
  const normalized = normalizeProjectPlan(expanded || definition?.custom ? {
    ...rawPlan, effects: canonicalEffects(rawPlan.effects), yields: canonicalEffects(rawPlan.yields),
  } : rawPlan, { proposal: Boolean(definition?.custom) });
  if (!normalized) return null;
  const targetSheet = effect => effect.country ? sheetFor(effect.country) : sheet;
  if (expanded || projectPlanHasReadiness(normalized)) {
    for (const effect of [...normalized.effects, ...asArray(normalized.yields)]) {
      if (effect.type !== "stat" || (!expanded && effect.stat !== READINESS_PROJECT_STAT)) continue;
      const measure = statMeasure(effect.stat);
      const baseline = statValueOf(targetSheet(effect), effect.stat);
      if (!Number.isFinite(baseline) || (["percentGdp", "percentPopulation"].includes(measure) && baseline <= 0)) {
        throw new Error(`Project benefit ${effect.stat} requires an assessed target baseline.`);
      }
    }
  }
  const contracts = new Map(customKeysOf(normalized.effects, normalized.yields)
    .filter(key => rowByKey.has(key)).map(key => [key, customContractFromRow(rowByKey.get(key))]));
  // A bilateral benefit has no self-target. Drop it before pricing/admission;
  // reviewed plans still reject any omitted benefit through their existing checks.
  // Compare canonical identities even when a legacy plan keeps old sheet lookup.
  const ownRelation = effect => effect.type === "relation" && owner &&
    sameName(resolveRelationOwner(effect.country) || effect.country, resolveRelationOwner(owner) || owner);
  const bound = (effects, scale) => effects.filter(effect => !ownRelation(effect)).map(effect => {
    if (effect.type !== "stat") return effect;
    const contract = statMeasure(effect.stat) === "custom" ? contracts.get(effect.stat.slice("customStats.".length)) : null;
    if (!contract) return { ...effect, change: boundStatChange(effect.stat, effect.change, targetSheet(effect), scale, normalized.benefitVersion) };
    const most = customEffectLimit(contract, scale, statValueOf(targetSheet(effect), effect.stat))
      * completionMultiplier(normalized.benefitVersion, scale);
    // Monthly fractions are legitimate paid entitlement even for a count.
    const change = quantizeProjectCustomAmount(within(effect.change, -most, most), scale === "month" ? 4 : contract.decimals);
    if (!change) throw new Error("Project benefit " + effect.stat + " is smaller than its supported precision.");
    return { ...effect, change };
  }).filter(effect => effect.type !== "stat" || effect.change !== 0);
  const costLimit = monthlyLimitFromBudget(monthlyProjectBudget(sheet), expanded);
  const effects = bound(normalized.effects, "once");
  const yields = normalized.yields ? bound(normalized.yields, "month") : undefined;
  const keys = customKeysOf(effects, yields);
  return {
    ...normalized,
    ...(costLimit === null ? {} : { monthlyCost: Math.min(normalized.monthlyCost, costLimit) }),
    effects,
    ...(yields ? { yields } : {}),
    ...(contracts.size ? { customMetricContracts: normalizeCustomMetricContracts(
      Object.fromEntries(keys.map(key => [key, contracts.get(key)])), keys) } : {}),
  };
};

// ---- what a plan does, paid for --------------------------------------------------
//
// An AI writes a plan's days and cost as what the effort would really take
// (gameplay.js PROJECT_PLAN_RULES), and the bounds above hold the size of each
// effect and the most it may cost. Nothing held what it may cost at LEAST: a
// plan written anywhere else (a player's device in a shared game,
// multiplayer/host/seatProjects.js) could do the most an effect may do, for
// nothing, in the fortnight a plan takes at least, as many times as it liked.
// Here the engine prices what a plan does from its own measures, so that the
// owner's own project budget bounds how much it can do, as it bounds an
// honest plan.
//
// Its worth: each completion effect its change over the most one project may
// move that figure (1 for one at its bound), and a structure, a unit type or a
// region 1 each; a programme's yields the same, over the same once-bound, for
// every month it runs. Its price: PLAN_WORTH_BUDGET_MONTHS of the owner's
// monthly project budget for each unit of worth, over the whole work at normal
// funding, and a programme's yields' worth each month it is paid for. At most
// COST_SHARE_OF_BUDGET_MOST of the budget a month as ever, so a plan that does
// more takes longer: never less than the days that price takes at that most,
// whether or not the owner's economy is on record.
export const PLAN_WORTH_BUDGET_MONTHS = 1;

const effectWorth = (effect, sheet, expanded = false, contract = null) => {
  if (effect?.type === "stat") {
    const most = contract ? customEffectLimit(contract, "once", statValueOf(sheet, effect.stat))
      : boundOf(statMeasure(effect.stat), "once", statValueOf(sheet, effect.stat));
    return most > 0 ? (expanded ? Math.abs(Number(effect.change) || 0) / most : Math.min(1, Math.abs(Number(effect.change) || 0) / most)) : 0;
  }
  if (effect?.type === "relation") return Math.min(1, Math.abs(Number(effect.change) || 0) / RELATION_BOUNDS.once);
  return ["structure", "unitType", "territory"].includes(effect?.type) ? 1 : 0;
};

// { once, monthly }: what a plan's completion and its monthly yields are worth.
export const planWorth = (plan, sheet = null, { sheetFor = () => sheet } = {}) => {
  const expanded = plan?.benefitVersion === PROJECT_BENEFIT_VERSION;
  const sum = effects => asArray(effects).reduce((total, effect) => {
    const contract = projectCustomContractOf(plan, effect.stat);
    return total + effectWorth(effect, (expanded || contract) && effect.country && effect.type === "stat" ? sheetFor(effect.country) : sheet, expanded, contract);
  }, 0);
  // A positive expanded or precision-aware benefit must not round down to free.
  const once = sum(plan?.effects), monthly = sum(plan?.yields);
  return expanded || plan?.customMetricContracts ? { once, monthly } : { once: roundProgress(once), monthly: roundProgress(monthly) };
};

// A plan held to its owner's means (boundPlanForOwner) and priced by what it
// does: its monthly cost raised to its price, as far as the most a project may
// cost a month, and its days lengthened for the rest. null for no plan.
export const pricePlanForOwner = (plan, sheet, options = {}) => {
  const bounded = boundPlanForOwner(plan, sheet, options);
  if (!bounded) return null;
  const worth = planWorth(bounded, sheet, options);
  if (bounded.benefitVersion === PROJECT_BENEFIT_VERSION) {
    // The cost floor is measured at maximum productive capacity, so faster
    // funding/work cannot buy the same completion for less than its base
    // commitment. A legitimate boost is still an event-authorized change.
    const units = worth.once * PLAN_WORTH_BUDGET_MONTHS;
    const minimumDays = Math.ceil(units * CAPACITY_MOST * DAYS_PER_MONTH / COST_SHARE_OF_BUDGET_MOST);
    let days = Math.max(bounded.durationDays, minimumDays);
    if (days > DURATION_MOST) throw new Error("Project benefits exceed the maximum funded duration.");
    if (options.fundingMode === "nonmonetary") {
      if (dailyCeilingMinor(bounded) !== null) throw new Error("A monetary ceiling requires monetary Project funding.");
      return { ...bounded, durationDays: days, monthlyCost: 0 };
    }
    const budget = monthlyProjectBudget(sheet);
    if (budget === null) {
      if (dailyCeilingMinor(bounded) !== null) throw new Error("A capped Project requires an assessed monetary Project allowance.");
      if (units > 0 || worth.monthly > 0) throw new Error("Project benefits require an assessed monetary Project allowance.");
      return { ...bounded, durationDays: days };
    }
    // In an established programme even low funding pays the same monthly
    // yield when fully funded. Price that yield at the lowest active rate.
    const authorized = dailyCeilingMinor(bounded);
    const authorizedMonthly = authorized === null ? Infinity : authorized === 0 ? 0 : bounded.monthlyCeilingMinor / 100;
    const ceiling = Math.min(monthlyLimitFromBudget(budget), authorizedMonthly);
    const whole = units * budget * CAPACITY_MOST;
    const recurring = worth.monthly * PLAN_WORTH_BUDGET_MONTHS * budget / FUNDING_RATE.low;
    if (recurring > ceiling || (whole > 0 && ceiling <= 0)) {
      throw new Error("Project benefits exceed the available monthly Project allowance.");
    }
    if (whole > 0) days = Math.max(days, Math.ceil(whole * DAYS_PER_MONTH / ceiling));
    if (days > DURATION_MOST) throw new Error("Project benefits exceed the maximum funded duration.");
    const required = Math.max(whole * DAYS_PER_MONTH / days, recurring);
    const eps = Math.max(1e-8, Number.EPSILON * required * 100 * 8);
    const minimum = required > 0 ? Math.max(.01, Math.ceil(required * 100 - eps) / 100) : 0;
    // No silent clipping of a proposed cost or a recurring promise against
    // the government's limit. The caller must review a coherent lower plan.
    if (authorized !== null && proposedMonthlyCost(plan) > authorizedMonthly) {
      throw new Error("Proposed Project cost exceeds the authorized monthly ceiling. Revise the scope, cost or duration.");
    }
    if (minimum > ceiling) throw new Error("Project benefits exceed the available monthly Project allowance.");
    return { ...bounded, durationDays: days, monthlyCost: Math.min(ceiling, Math.max(bounded.monthlyCost, minimum)) };
  }
  const share = PLAN_WORTH_BUDGET_MONTHS / COST_SHARE_OF_BUDGET_MOST;
  let days = Math.max(bounded.durationDays, Math.ceil(worth.once * share * DAYS_PER_MONTH));
  let cost = bounded.monthlyCost;
  const budget = monthlyProjectBudget(sheet);
  if (budget !== null) {
    const most = budget * COST_SHARE_OF_BUDGET_MOST;
    const whole = worth.once * PLAN_WORTH_BUDGET_MONTHS * budget;
    const monthly = worth.monthly * PLAN_WORTH_BUDGET_MONTHS * budget;
    cost = Math.min(most, Math.max(cost, (whole * DAYS_PER_MONTH) / days, monthly));
    if (whole > 0 && cost > 0) days = Math.max(days, Math.ceil((whole * DAYS_PER_MONTH) / cost));
  }
  return { ...bounded, durationDays: Math.min(DURATION_MOST, days), monthlyCost: round2(cost) };
};

// Fresh expanded plans use the same native pricing at every canonical door.
// Existing accepted plans are not repriced on load, tick or ordinary updates.
export const acceptProjectPlanForOwner = (plan, sheet, options = {}) =>
  plan?.benefitVersion === PROJECT_BENEFIT_VERSION
    ? pricePlanForOwner(plan, sheet, options)
    : boundPlanForOwner(plan, sheet, options);

// Shared preview and acceptance context. Legacy plans retain their old
// owner lookup; versioned plans resolve every target before pricing.
export const acceptProjectPlanInWorld = (plan, world, owner, statDefinition = null) => {
  const readSheet = projectPlanUsesMilitary(plan) ? projectStatSheetOf : sheetOf;
  const resolveRelationOwner = createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
  const resolveOwner = plan?.benefitVersion === PROJECT_BENEFIT_VERSION || statDefinition || projectPlanHasReadiness(plan)
    ? resolveRelationOwner
    : value => value;
  const canonical = resolveOwner(owner) || owner;
  return acceptProjectPlanForOwner(plan, canonical ? readSheet(world, canonical) : null, {
    owner: canonical, resolveOwner, resolveRelationOwner, sheetFor: country => readSheet(world, resolveOwner(country) || country),
    statDefinition, fundingMode: projectFundingMode(world),
  });
};

// A draft already reviewed by the player cannot silently become a dearer
// or longer commitment when the world changes between Plan and Start.
export const assertReviewedProjectPrice = (proposed, accepted) => {
  if (proposed?.benefitVersion !== PROJECT_BENEFIT_VERSION || !proposed.plannedAt) return;
  const statTerms = plan => JSON.stringify([
    asArray(plan?.effects),
    asArray(plan?.yields),
    Boolean(plan?.ongoing),
    asArray(plan?.milestones),
    plan?.customMetricContracts ?? null,
  ]);
  if (!accepted || accepted.benefitVersion !== proposed.benefitVersion
    || accepted.monthlyCost !== proposed.monthlyCost || accepted.durationDays !== proposed.durationDays
    || accepted.monthlyCeilingMinor !== proposed.monthlyCeilingMinor
    || accepted.budgetRevision !== proposed.budgetRevision
    || statTerms(normalizeProjectPlan(proposed)) !== statTerms(accepted)) {
    throw new Error("Project means changed since planning. Review a new plan before starting.");
  }
};

// ---- a project's place on the clock ----------------------------------------------

export const projectOwnerOf = (project, host = "") => asText(project?.ownerCode, 120) || asText(host, 120);
const isOpen = (project) => OPEN_ENGINE_STATUSES.includes(asText(project?.status) || "active");

// A BELIEF is no country's work: a programme a service was made to believe in
// by material planted on its turned agent. It is that service's knowledge, kept
// on its own board (`belief`; `believedBy` names the service while a time skip
// that opened it carries it home, runtime/seatBoards.js returnBoards). The
// engine never runs one, no cap counts it, and nobody but its believer is shown
// it. A programme opened from planted material used to be the country's real
// work, and ran to completion with its effects.
export const isBelief = (project) => project?.belief === true || Boolean(asText(project?.believedBy, 120));

// Is the engine working on it: open, planned, and not paused, and for a
// programme that runs on, whether it is set up or not. Never a belief.
const ticks = (project) => isOpen(project) && !isBelief(project) && Boolean(project?.plan) && asText(project?.status) !== "planning" && asText(project?.status) !== "paused" && !(asText(project?.status) === "stalled" && asText(project?.stallReason) !== "funds");
// What a project is due a day at its funding, overruns included.
const requiredDailyCostOf = (project) => {
  const cost = Number(project?.plan?.monthlyCost) || 0;
  const overrun = within(Number(project?.costOverrun) || 0, 0, OVERRUN_TOTAL_MOST);
  return (cost * (1 + overrun / 100) * fundingRate(project?.funding)) / DAYS_PER_MONTH;
};
// Conservative daily allotments make the limit independent of turn length,
// reload and restricted credit. Unused daily authority is not banked.
export const dailyCostOf = project => {
  const cap = dailyCeilingMinor(project?.plan);
  const due = requiredDailyCostOf(project);
  return cap === null ? due : Math.min(due, cap / 100);
};
// The share of the whole work one day at full pay moves it, at its funding.
const dailyWork = (project, capacity) => (100 / Math.max(DURATION_LEAST, Number(project?.plan?.durationDays) || LEGACY_DURATION_DAYS)) * fundingRate(project?.funding) * capacity;

// ---- adjustments: the setbacks and breakthroughs the story causes ----------------
//
// A time skip's event may set a project back (days of work lost, a cost
// overrun) or bring it on (days gained). They are recorded with the round they
// were told in and take hold at the start of the NEXT tick, never this one: the
// period they were told in had its outcomes decided before its story was
// written, and the story cannot unsay them.
export const normalizeAdjustment = (value) => {
  if (!isRecord(value)) return null;
  const kind = asText(value.kind || value.op, 20).toLowerCase();
  if (kind !== "setback" && kind !== "boost") return null;
  const days = finite(value.days);
  const overrun = finite(value.overrun ?? value.costOverrun);
  const heldDays = Number.isFinite(days) ? Math.round(within(Math.abs(days), 0, kind === "setback" ? SETBACK_DAYS_MOST : BOOST_DAYS_MOST)) : 0;
  const heldOverrun = kind === "setback" && Number.isFinite(overrun) ? Math.round(within(overrun, 0, OVERRUN_PERCENT_MOST)) : 0;
  if (!heldDays && !heldOverrun) return null;
  return {
    kind,
    days: heldDays,
    ...(heldOverrun ? { overrun: heldOverrun } : {}),
    round: Math.max(0, Math.trunc(Number(value.round) || 0)),
    date: normalizeGameDate(value.date) || "",
    ...(value.applied === true ? { applied: true } : {}),
    ...(asText(value.note, 240) ? { note: asText(value.note, 240) } : {}),
  };
};

// ---- the tick ---------------------------------------------------------------------
//
// tickProjects runs the clock from `fromDate` to `toDate` over every project on
// the board, and returns the board as the days left it and what happened on the
// way, in date order:
//   { type: "milestone", date, project, owner, milestone }
//   { type: "complete", date, project, owner, effects }
//   { type: "established", date, project, owner, effects }   (a programme now running)
//   { type: "stall", date, project, owner, reason }
//   { type: "resume", date, project, owner }
//   { type: "yield", date, project, owner, yields, share, sequence }
// `world` is read for the owners' sheets only (countryStats), as it stood when
// the period began: the forecast and the apply read the same world and so come
// to the same days. `host` is the country a blank owner means (the game's own).
// `round` is the turn this tick belongs to: adjustments told in an earlier one
// take hold first.
//
// Nothing here applies an effect: the caller does that, once, from the
// outcomes (gameState.js applyProjectOutcomesToWorld).
// Finance is an explicit receipt-ledger input, not an unchecked world field.
// The live turn writer must supply an authorized ledger and commit its result
// atomically. Until that authority seam is connected, ordinary turns are unchanged.
export const tickProjects = ({ projects = [], world = {}, fromDate = "", toDate = "", host = "", round = 0, finance, treasury, auditPayments = false, exceptionalTransactions = [], reparationClaims = [],agreementFunding=[] } = {}) => {
  const start = gameDateDayNumber(fromDate);
  const end = gameDateDayNumber(toDate);
  // A copy deep enough to work on: the tick dates checkpoints and appends to
  // adjustments, and the board it was handed (the forecast's, the apply's) must
  // come out of it as it went in.
  const board = asArray(projects).map((project) => (isRecord(project)
    ? {
      ...project,
      ...(isRecord(project.plan) ? { plan: { ...project.plan, milestones: asArray(project.plan.milestones).map((entry) => ({ ...entry })) } } : {}),
      adjustments: asArray(project.adjustments).map((entry) => ({ ...entry })),
    }
    : project));
  const outcomes = [];
  const payments = auditPayments ? [] : null;
  const nonmonetary = projectFundingMode(world) === "nonmonetary";
  const hasFinanceReceipts = Boolean(finance?.receipts?.length);
  if (hasFinanceReceipts && nonmonetary) throw new Error("Project Finance is not available in non-monetary scenarios.");
  const financeClock = finance === undefined || nonmonetary ? null : openProjectFinanceClock(finance, { fromDate, toDate });
  const financeOwners = new Set(financeClock?.borrowers ?? []);
  if (start === null || end === null || end <= start) return { projects: board, outcomes, days: 0, ...(payments ? { payments } : {}), ...(financeClock?{finance:financeClock.finish()}: {}) };
  const days = end - start;
  for (const project of board) {
    if (!project?.yieldSettlement) continue;
    const settlement = normalizeProjectYieldSettlement(project.yieldSettlement, project.lastYieldAt);
    if (settlement.generated !== settlement.settled) throw new Error("Project yields must be settled before advancing time.");
  }
  if (treasury?.settlement && nonmonetary) throw new Error("Treasury: cash settlement requires monetary funding.");
  const cashClock = openTreasuryPaymentClock(treasury, { fromDate, toDate, exceptionalTransactions, reparationClaims,agreementFunding });
  const available = owner => cashClock?.available(owner) ?? null;
  const treasuryBorrowers = financeClock?.treasuryBorrowers ?? [];
  for (const owner of treasuryBorrowers) if (available(owner) === null) throw new Error("Treasury: sovereign debt requires its sourced cash account.");
  const cashLimitedPool = (owner, pool) => {
    const cash = available(owner);
    // The existing Project/Finance numeric envelope is much smaller than
    // Treasury's exact stock domain. Never convert a large stock to Number.
    return cash === null || cash > BigInt(Number.MAX_SAFE_INTEGER) ? pool : Math.min(pool, Number(cash) / 100);
  };

  // The adjustments told before this turn take hold now, in the order told.
  for (const project of board) {
    if (!isRecord(project) || !project.plan) continue;
    const pending = asArray(project.adjustments).filter((entry) => !entry?.applied && (Number(entry?.round) || 0) < round);
    if (!pending.length) continue;
    let progress = Number(project.progress) || 0;
    let overrun = Number(project.costOverrun) || 0;
    const perDay = 100 / Math.max(DURATION_LEAST, Number(project.plan.durationDays) || LEGACY_DURATION_DAYS);
    for (const entry of pending) {
      if (entry.kind === "setback") {
        progress -= perDay * (Number(entry.days) || 0);
        overrun += Number(entry.overrun) || 0;
      } else {
        progress += perDay * (Number(entry.days) || 0);
      }
    }
    // A breakthrough brings the work to the brink, never over it: the finish is
    // a day of the clock's like any other. A setback never undoes a checkpoint
    // already reached.
    const floor = Math.max(0, ...asArray(project.plan.milestones).filter((entry) => entry.reached).map((entry) => entry.atProgress));
    project.progress = roundProgress(within(progress, Math.min(floor, 99.99), 99.99));
    project.costOverrun = within(overrun, 0, OVERRUN_TOTAL_MOST);
    project.adjustments = asArray(project.adjustments).map((entry) => (pending.includes(entry) ? { ...entry, applied: true } : entry)).slice(-ADJUSTMENTS_KEPT);
  }

  // Each owner's projects, in board order, with its means for the period.
  // Explicit non-monetary scenarios never book money; time/capacity govern work.
  const owners = new Map();
  board.forEach((project, index) => {
    if (!isRecord(project) || !ticks(project)) return;
    if (nonmonetary && dailyCeilingMinor(project.plan) !== null) throw new Error("A monetary ceiling requires monetary Project funding.");
    const owner = projectOwnerOf(project, host);
    // Use the same polity identity fold as sheetOf and ownerMeans. Otherwise
    // aliases of one country create multiple independent daily funding pools.
    const key = nameKey(owner);
    if (!owners.has(key)) {
      const sheet = sheetOf(world, owner);
      const monthly = monthlyProjectBudget(sheet);
      owners.set(key, { owner, daily: monthly === null ? null : monthly / DAYS_PER_MONTH, capacity: capacityOf(sheet, world?.modernDayFinance?.byPolity?.[owner]?.market), indexes: [] });
    }
    owners.get(key).indexes.push(index);
  });

  // Debt service is owed even when the borrower has no running project. The
  // finance intake must use the same exact owner token as the board/sheets.
  for (const owner of financeOwners) {
    const key=nameKey(owner);
    if (owners.has(key) && owners.get(key).owner!==owner) throw new Error("Project Finance borrower identity does not match the canonical board.");
    if (!owners.has(key)) {
      const sheet=sheetOf(world,owner), monthly=monthlyProjectBudget(sheet);
      owners.set(key,{owner,daily:monthly===null?null:monthly/DAYS_PER_MONTH,capacity:capacityOf(sheet, world?.modernDayFinance?.byPolity?.[owner]?.market),indexes:[]});
    }
  }
  // A Modern Day limit governs ordinary public project spending alone.
  // Existing signed finance, debt service and per-plan ceilings stay separate.
  for (const row of owners.values()) {
    if (row.daily !== null) row.limit = projectLimit(world, row.owner);
    if (row.limit === SURPLUS_LIMIT) row.surplus = surplusCalendar(world, row.owner, fromDate, toDate);
  }
  const limits = new Map();
  const toMinor = amount => {
    const cents=Math.floor(amount*100);
    if(!Number.isSafeInteger(cents)||cents<0)throw new Error("Project Finance amount exceeds safe minor-unit accounting.");
    return cents;
  };
  const hasFinance = owner => financeClock && financeOwners.has(owner);
  // Only an explicitly opted-in fiscal clock requests native daily receipts.
  // The existing Project path does not gain a second money writer.
  const payAndAudit = (project, paid, loan, owner, date, apportioned = false) => {
    const first = projectCumulativeMinor(project.spent === undefined ? 0 : project.spent);
    const loanMinor = Math.round(loan * 100);
    const cash = available(owner);
    if (cash !== null) paid = loan + cashLimitedPool(owner, Math.max(0, paid - loan));
    const remaining = limits.get(owner);
    if (remaining !== undefined) paid = loan + Math.min(Number(remaining) / 100, Math.max(0, paid - loan));
    bookProjectPayment(project, paid, remaining ?? cash, loanMinor, apportioned);
    const cap = dailyCeilingMinor(project.plan);
    if (cash === null && remaining === undefined && !payments && cap === null) return paid;
    const last = projectCumulativeMinor(project.spent);
    if (first === null || last === null || last < first
      || !Number.isSafeInteger(loanMinor) || loanMinor < 0 || loanMinor > last - first) {
      throw new Error("Treasury: Project daily payment cannot reconcile to exact cents.");
    }
    if (cap !== null && last - first > cap) throw new Error("Project payment exceeds authorized daily expenditure.");
    if (cash !== null) cashClock.spend(owner, last - first - loanMinor);
    if (remaining !== undefined) limits.set(owner, remaining - BigInt(last - first - loanMinor));
    if (payments && last > first) payments.push({
      date, owner, projectId: project.id,
      paidMinor: last - first, loanFundedMinor: loanMinor,
    });
    return cap === null && remaining === undefined ? paid : (last - first) / 100;
  };
  const paidThisPeriod = new Map();
  const dueThisPeriod = new Map();
  const note = (map, index, amount) => map.set(index, (map.get(index) ?? 0) + amount);

  // The projects worked without money changing hands this period: every one in
  // a non-monetary scenario, and those of an owner whose economy is not assessed.
  // Each with the share of its planned pace it worked at (1 unless its own
  // monthly ceiling holds it back).
  const unbooked = new Map();
  const unbookedShare = (due, required) => (required > 0 ? within(due / required, 0, 1) : 1);
  const serviceOwner = (owner, date, allowance, pool) => {
    const cash=available(owner);
    const serviceBudget=cash!==null&&cash<=BigInt(Number.MAX_SAFE_INTEGER)
      &&allowance>=Number(cash)/100?Number(cash):toMinor(pool);
    const service=financeClock.service(owner,date,serviceBudget);
    cashClock?.spendService(owner,service);
    return service/100;
  };
  for (let day = 1; day <= days; day += 1) {
    const date = addGameDays(fromDate, day);
    cashClock?.advanceDay(date);
    // Sovereign coupons and matured principal use available cash, not the
    // separate Project allowance. Existing restricted finance is unchanged.
    for (const owner of treasuryBorrowers) {
      const cash=available(owner);
      const paid=financeClock.service(owner,date,Number(cash>BigInt(Number.MAX_SAFE_INTEGER)?BigInt(Number.MAX_SAFE_INTEGER):cash),"treasury");
      cashClock.spendService(owner,paid);
    }
    const serviced=new Map();
    if(cashClock?.hasBilateral){
      for(const {owner,daily} of owners.values())if(hasFinance(owner)){
        const allowance=daily===null?0:daily;
        serviced.set(owner,serviceOwner(owner,date,allowance,cashLimitedPool(owner,allowance)));
      }
      cashClock.settleReparations();
    }
    for (const { owner, daily, capacity, indexes, limit, surplus } of owners.values()) {
      const allowance = nonmonetary ? Infinity : daily === null ? 0 : daily;
      const financed=hasFinance(owner);
      // An owner whose economy is not assessed yet (no GDP on its sheet, or none
      // that can be read) works its projects at their planned pace and books
      // NOTHING: no payment is invented from an unknown economy and no GDP is made
      // up. Its sheet's next reading gives it a budget, and from then on it pays
      // like everyone else. Held at 0, a country whose figures had never been read
      // had every paid project stall for want of funds, for good (a player's Modern
      // Day 2026 save, 2026-11-26: three projects at 0% for fifteen months).
      // An owner with Project Finance is not free: unknown GDP is not proof of
      // unlimited public funds, so there only its financing pays. Nor is one
      // with a Treasury account (opened only on an assessed economy,
      // nationalTreasuryOpening.js): its work is paid from its cash or not at all.
      const free = nonmonetary || (daily === null && !financed && available(owner) === null);
      let pool = free ? Infinity : cashLimitedPool(owner, allowance);
      // Service consumes only the already-authorized recurring envelope.
      // No loan proceeds or unknown GDP can create a repayment.
      const service = !financed ? 0 : cashClock?.hasBilateral ? serviced.get(owner) ?? 0
        : serviceOwner(owner, date, allowance, pool);
      if (financed) pool = cashClock?.hasBilateral ? cashLimitedPool(owner, Math.max(0, allowance - service))
        : Math.max(0, pool - service);
      if (limit === null) pool = Infinity;
      else if (limit !== undefined) {
        const cents = surplus ? surplus(date, BigInt(Math.round(service * 100))) : dailyProjectLimit(limit, date);
        limits.set(owner, cents);
        pool = Number(cents) / 100;
      }
      // A project waiting for budget belongs in its priority group as soon
      // as money returns. Otherwise incumbents could consume the entire
      // pool forever before the paused work was considered.
      const working = indexes.filter((index) => {
        const project = board[index];
        return isOpen(project) && (asText(project.status) === "active" ||
          (limit !== undefined && project.stallReason === "funds" && fundingRate(project.funding) > 0));
      });
      // The budget pays the best funded first, and shares what is left between
      // projects of one level by what each is due.
      const shareOf = new Map();
      const creditOf = new Map();
      const booked = new Map();
      if(financed)for(const index of working){
        const project=board[index];
        if(projectOwnerOf(project,host)!==owner)throw new Error("Project Finance project owner identity mismatch.");
        creditOf.set(index,financeClock.fund(owner,project.id,date,toMinor(dailyCostOf(project)))/100);
      }
      for (const level of PAYING_ORDER) {
        const tier = working.filter((index) => resolveFunding(board[index].funding) === level || (!resolveFunding(board[index].funding) && level === "normal"));
        const dues = tier.map(index => Math.max(0, dailyCostOf(board[index]) - (creditOf.get(index) ?? 0)));
        const due = dues.reduce((sum, v) => sum + v, 0);
        pool = cashLimitedPool(owner, pool);
        const share = due <= 0 ? 1 : Math.min(1, pool / due);
        const allocations = limits.has(owner) && share < 1 && available(owner) === null
          ? splitProjectAllowance(limits.get(owner), dues, date) : null;
        for (const [position, index] of tier.entries()) {
          shareOf.set(index, share);
          if (available(owner) !== null || limits.has(owner)) {
            const project = board[index], credit = creditOf.get(index) ?? 0;
            const paid = credit + (allocations ? allocations[position] / 100 : dues[position] * share);
            booked.set(index, payAndAudit(project, paid, credit, owner, date, Boolean(allocations)));
          }
        }
        if (due > 0) pool = Math.max(0, pool - due * share);
      }
      for (const index of working) {
        const project = board[index];
        const due = dailyCostOf(project);
        const baseShare = free ? 1 : shareOf.get(index) ?? 1;
        const credit=creditOf.get(index) ?? 0;
        const proposed = free ? 0 : credit + (due-credit)*baseShare;
        const paid = booked.has(index) ? booked.get(index) : payAndAudit(project, proposed, credit, owner, date);
        const required = requiredDailyCostOf(project);
        const capped = dailyCeilingMinor(project.plan) !== null;
        const share = free
          ? unbookedShare(due, required)
          : (financed || available(owner) !== null || capped || limit !== undefined) && required>0 ? within(paid/required,0,1) : baseShare;
        if (project.status === "stalled") {
          if (paid <= 0 && required > 0) continue;
          project.status = "active";
          project.stallReason = "";
          project.starvedDays = 0;
          outcomes.push({ type: "resume", date, projectId: project.id, project: project.name, owner });
        }
        if (free) unbooked.set(index, share);
        note(paidThisPeriod, index, paid);
        note(dueThisPeriod, index, required);
        advanceOne(project, { date, share, capacity, owner, outcomes, due: required, managed: limit !== undefined });
      }
      if (limit !== undefined) continue;
      // What is left over is offered to the projects stalled for want of funds,
      // in board order: one that can have RESUME_SHARE of its due takes up again.
      for (const index of indexes) {
        const project = board[index];
        if (asText(project.status) !== "stalled" || asText(project.stallReason) !== "funds") continue;
        const due = dailyCostOf(project);
        if(financed && projectOwnerOf(project,host)!==owner)throw new Error("Project Finance project owner identity mismatch.");
        pool = cashLimitedPool(owner, pool);
        const restrictedAvailable=financed?Math.min(toMinor(due),financeClock.available(owner,project.id,date))/100:0;
        const required = requiredDailyCostOf(project);
        if (required > 0 && Math.min(due, pool+restrictedAvailable) < required * RESUME_SHARE) continue;
        const credit=financed?financeClock.fund(owner,project.id,date,toMinor(due))/100:0;
        const basePaid = free ? 0 : Math.min(Math.max(0,due-credit), pool);
        const paid=payAndAudit(project, basePaid+credit, credit, owner, date);
        if (free) unbooked.set(index, unbookedShare(due, required));
        pool = Math.max(0, pool - (available(owner) === null ? basePaid : paid - credit));
        project.status = "active";
        project.stallReason = "";
        project.starvedDays = 0;
        outcomes.push({ type: "resume", date, projectId: project.id, project: project.name, owner });
        note(paidThisPeriod, index, paid);
        note(dueThisPeriod, index, required);
        advanceOne(project, { date, share: free ? unbookedShare(due, required) : required > 0 ? within(paid / required,0,1) : 1, capacity, owner, outcomes, due: required });
      }
    }
  }

  cashClock?.finish();

  // Keep the paid fraction below the board's display precision. Otherwise
  // a tight cap could spend money every midnight without ever moving a
  // large project, even though taking the same days as a skip worked.
  for (const [index, project] of board.entries()) {
    if (!isRecord(project) || !Number.isFinite(Number(project.progress))) continue;
    const raw = Number(project.progress);
    project.progress = roundProgress(raw);
    if (dueThisPeriod.has(index) && owners.get(nameKey(projectOwnerOf(project, host)))?.limit !== undefined) {
      project.progressRemainder = raw - project.progress;
    }
  }
  // What each project was paid of what it was due over the period, for the
  // board ("underfunded"), and when it should be done at the rate it ended on.
  for (const [index, due] of dueThisPeriod) {
    const project = board[index];
    const paid = paidThisPeriod.get(index) ?? 0;
    const share = unbooked.has(index) ? unbooked.get(index) : due > 0 ? within(paid / due, 0, 1) : 1;
    const managed = owners.get(nameKey(projectOwnerOf(project, host)))?.limit !== undefined;
    project.paidShare = managed && share > 0 && share < .01 ? share : round2(share);
  }
  for (const { owner, capacity, indexes } of owners.values()) {
    for (const index of indexes) {
      const project = board[index];
      if (!isOpen(project) || project.plan?.ongoing) continue;
      // A temporary credit or cash stock cannot be extrapolated as a recurring
      // flow. A bounded depletion forecast is a separate read projection.
      project.targetDate = hasFinance(owner) || available(owner) !== null ? "" : expectedFinish(project, { from: toDate, capacity, share: Number(project.paidShare ?? 1) }) || "";
    }
  }
  return { projects: board, outcomes, days, ...(payments ? { payments } : {}), ...(financeClock?{finance:financeClock.finish()}: {}),
    ...(cashClock?.hasReparations?{reparationResult:cashClock.reparationResult()}: {}),
    ...(cashClock?.hasAgreementArrears?{agreementResult:cashClock.agreementResult()}: {}) };
};

// One day's work on one project. Mutates the copy tickProjects made.
const advanceOne = (project, { date, share, capacity, owner, outcomes, due, managed = false }) => {
  const plan = project.plan;
  // Starved: paid next to nothing for a month running, it stalls.
  // An intentional partial budget slows the work instead of losing
  // its progress and then demanding a large lump sum to resume.
  if (due > 0 && (managed ? share <= 0 : share < STARVED_SHARE)) {
    project.starvedDays = (Number(project.starvedDays) || 0) + 1;
    if (project.starvedDays >= STALL_AFTER_DAYS) {
      project.status = "stalled";
      project.stallReason = "funds";
      outcomes.push({ type: "stall", date, projectId: project.id, project: project.name, owner, reason: "funds" });
      return;
    }
  } else {
    project.starvedDays = 0;
  }
  if (plan.ongoing && project.established) {
    // A programme that runs on: its yield every month it is paid for.
    project.yieldDays = (Number(project.yieldDays) || 0) + 1;
    project.yieldShare = (Number(project.yieldShare) || 0) + share;
    if (project.yieldDays >= DAYS_PER_MONTH) {
      const monthShare = within(project.yieldShare / project.yieldDays, 0, 1);
      project.yieldDays = 0;
      project.yieldShare = 0;
      if (asArray(plan.yields).length && monthShare > 0) {
        const prior = beginYieldSettlement(project, owner);
        const sequence = prior.generated + 1;
        if (!Number.isSafeInteger(sequence)) throw new Error("Project yield sequence exceeds safe range.");
        project.yieldSettlement = { ...prior, generated: sequence };
        project.lastYieldAt = date;
        outcomes.push({ type: "yield", date, projectId: project.id, project: project.name, owner, yields: plan.yields, share: monthShare, sequence });
      }
    }
    return;
  }
  const before = Number(project.progress) || 0;
  const carry = managed && Math.abs(project.progressRemainder) <= .000050001 ? project.progressRemainder : 0;
  if (carry) project.progressRemainder = 0;
  const after = within(before + carry + dailyWork(project, capacity) * share, 0, 100);
  project.progress = after;
  for (const milestone of asArray(plan.milestones)) {
    if (milestone.reached || milestone.missed || after + REACHED < milestone.atProgress) continue;
    milestone.reachedAt = date;
    milestone.reached = true;
    outcomes.push({ type: "milestone", date, projectId: project.id, project: project.name, owner, milestone: milestone.title });
  }
  if (after + REACHED < 100) return;
  project.progress = 100;
  if (plan.ongoing) {
    project.established = true;
    project.yieldDays = 0;
    project.yieldShare = 0;
    outcomes.push({ type: "established", date, projectId: project.id, project: project.name, owner, effects: asArray(plan.effects) });
    return;
  }
  project.status = "complete";
  project.completedAt = date;
  outcomes.push({ type: "complete", date, projectId: project.id, project: project.name, owner, effects: asArray(plan.effects) });
};

// When a project should be done, from `from`, at the work a day it moves at
// (its funding, the owner's capacity, the share of its cost being paid); "" for
// one that is not moving.
export const expectedFinish = (project, { from = "", capacity = 1, share = 1 } = {}) => {
  if (!project?.plan) return "";
  const rate = dailyWork(project, capacity) * within(Number(share), 0, 1);
  if (!(rate > 0)) return "";
  const left = Math.max(0, 100 - (Number(project.progress) || 0));
  return addGameDays(from, Math.ceil(left / rate));
};

// What one owner's projects cost and have, now: its monthly budget (null where
// unassessed), what its running projects are due a month at their funding, the
// share of that the budget covers, and its capacity. For the board and the
// planner's prompt.
export const ownerMeans = (world, owner, projects = [], host = "", schedule) => {
  const sheet = sheetOf(world, owner);
  const reference = monthlyProjectBudget(sheet);
  const limit = reference === null ? undefined : projectLimit(world, owner);
  const automatic = limit === SURPLUS_LIMIT;
  const start = automatic && world.nationalTreasury.accounts.find(a => a.owner === owner)?.cashAsOfDate;
  const forecast = schedule === undefined && start ? projectCashPlan({ ...world, projects }, owner, start, host) : schedule;
  const budget = limit === undefined ? reference : limit === null ? null : automatic
    ? Number(forecast?.surplus ?? 0n) / 100 : limit / 100;
  const committed = asArray(projects)
    .filter((project) => isRecord(project) && ticks(project) && sameName(projectOwnerOf(project, host), owner))
    .reduce((sum, project) => sum + dailyCostOf(project) * DAYS_PER_MONTH, 0);
  const mode = projectFundingMode(world);
  return {
    mode,
    budget: mode === "nonmonetary" ? null : budget,
    committed: mode === "nonmonetary" ? 0 : committed,
    // Not assessed: its projects work at their planned pace (tickProjects), so
    // all of it is covered, and `assessed` says why.
    covered: mode === "nonmonetary" || committed <= 0 || budget === null ? 1 : within(budget / committed, 0, 1),
    assessed: mode === "nonmonetary" || reference !== null,
    ...(limit !== undefined && { adjustable: true, unlimited: limit === null, reference }),
    ...(automatic && { automatic: true }),
    capacity: capacityOf(sheet, world?.modernDayFinance?.byPolity?.[owner]?.market),
  };
};

const emptyCashPlan = () => ({ day: 0n, month: 0n, financed: 0n, service: 0n, dailyService: 0n, lines: [], finishes: new Map() });

// Preview only. The same funding clock that books the next day handles
// caps, priority, completion, stalls and earmarked credit. Its board and
// finance receipts are discarded. Domestic expansion runs separately.
export function projectCashPlan(world, owner, fromDate, host) {
  const board = (world.projects ?? []).filter(p => p?.plan && sameName(projectOwnerOf(p, host), owner));
  const receipts = world.projectFinance?.receipts ?? [];
  const ownLoans = new Set(receipts.filter(r => r.type === "authorize" && r.borrower === owner).map(r => r.facilityId));
  const result = emptyCashPlan();
  const automatic = projectLimit(world, owner) === SURPLUS_LIMIT;
  if (!board.length && !ownLoans.size && !automatic) return result;
  const tomorrow = addGameDays(fromDate, 1);
  const toDate = addGameDays(fromDate, 30);
  if (!toDate) return null;
  let tick;
  try {
    tick = tickProjects({ projects: board, world, fromDate, toDate, host,
      // All existing adjustments already belong to an accepted turn.
      round: Number.MAX_SAFE_INTEGER, auditPayments: true,
      finance: ownLoans.size ? world.projectFinance : undefined, treasury: world.nationalTreasury });
  } catch {
    // An unreviewable or unsettled ledger must not turn into a forecast
    // of zero cost. The next accepted turn owns the actual payment.
    return null;
  }
  for (const project of tick.projects) {
    if (!ticks(project) && !project.completedAt) continue;
    result.finishes.set(project.id, project.completedAt || (project.status === "active" ? project.targetDate : "") || "");
  }
  const lines = new Map();
  for (const payment of tick.payments) {
    result.financed += BigInt(payment.loanFundedMinor);
    const minor = BigInt(payment.paidMinor) - BigInt(payment.loanFundedMinor);
    if (!minor) continue;
    result.month += minor;
    result.costByDate ??= new Map();
    result.costByDate.set(payment.date, (result.costByDate.get(payment.date) ?? 0n) + minor);
    if (payment.date === tomorrow) {
      result.day += minor;
      lines.set(payment.projectId, (lines.get(payment.projectId) ?? 0n) + minor);
    }
  }
  const service = new Map();
  for (const row of tick.finance?.ledger?.receipts.slice(receipts.length) ?? []) {
    if (row.type !== "service" || !ownLoans.has(row.facilityId)) continue;
    const cost = BigInt(row.interestMinor) + BigInt(row.principalMinor);
    result.service += cost;
    service.set(row.date, (service.get(row.date) ?? 0n) + cost);
    if (row.date === tomorrow) result.dailyService += cost;
  }
  if (service.size) result.serviceByDate = service;
  if (automatic) {
    const surplus = surplusCalendar(world, owner, fromDate, toDate);
    result.surplus = 0n;
    for (let i = 1; i <= 30; i++) {
      const date = addGameDays(fromDate, i);
      const available = surplus(date, service.get(date) ?? 0n);
      if (i === 1) result.dailySurplus = available;
      result.surplus += available;
    }
  }
  result.lines = board.flatMap(p => lines.has(p.id)
    ? [{ id: p.id, name: p.name, minor: String(lines.get(p.id)) }] : []);
  return result;
}

// Read-only next-30-day cost allocation at current planned funding levels.
// The native finance clock is the only rule for which buckets can pay and
// when. This private projection never persists receipts, advances work,
// assumes Treasury cash exists, or counts unallocated proceeds as funding.
// Funds-stalled work is included as a planned commitment if it resumes.
export const projectFundingProjection = (world, owner, projects = [], host = "", date = "") => {
  if(projectFundingMode(world)==="nonmonetary"||normalizeGameDate(date)!==date||gameDateDayNumber(date)===null)return null;
  const horizon=DAYS_PER_MONTH,end=addGameDays(date,horizon);
  if(!end)return null;
  const rows=new Map();
  for(const project of asArray(projects)){
    if(!isRecord(project)||isBelief(project)||!sameName(projectOwnerOf(project,host),owner))continue;
    const daily=ticks(project)?dailyCostOf(project):0;
    rows.set(project.id,{projectId:project.id,daily,allocatedMinor:0n,financedMinor:0n,eligibleFrom:null});
  }
  const ledger=world?.projectFinance;
  const facilities=ledger?.receipts?.length?projectFinanceSnapshot(ledger,date):[];
  for(const facility of facilities){
    if(facility.terms.borrower!==owner)continue;
    for(const bucket of facility.buckets){
      const row=rows.get(bucket.projectId);
      if(!row||!bucket.remainingMinor)continue;
      row.allocatedMinor+=BigInt(bucket.remainingMinor);
      if(!row.eligibleFrom||diffGameDays(bucket.eligibleFrom,row.eligibleFrom)>0)row.eligibleFrom=bucket.eligibleFrom;
    }
  }
  // No need to run an unused clock. Do not write a second funding balance.
  const clock=[...rows.values()].some(row=>row.allocatedMinor>0n&&row.daily>0)?
    openProjectFinanceClock(ledger,{fromDate:date,toDate:end}):null;
  const dailyGovernmentMinor=[];
  for(let day=1;day<=horizon;day++){
    const current=addGameDays(date,day);
    let cash=0n;
    for(const row of rows.values()){
      if(!(row.daily>0))continue;
      const due=Math.floor(row.daily*100);
      const accrued=Math.round(row.daily*day*100),previous=Math.round(row.daily*(day-1)*100);
      if(!Number.isSafeInteger(due)||!Number.isSafeInteger(accrued)||!Number.isSafeInteger(previous))throw new Error("Project funding projection exceeds safe minor-unit accounting.");
      const financed=clock&&row.allocatedMinor>row.financedMinor?BigInt(clock.fund(owner,row.projectId,current,due)):0n;
      row.financedMinor+=financed;
      cash+=BigInt(accrued-previous)-financed;
    }
    dailyGovernmentMinor.push(cash.toString());
  }
  let restricted=0n,remaining=0n;
  const byProject=new Map();
  for(const row of rows.values()){
    const financed=Number(row.financedMinor)/100,gross=row.daily*horizon;
    restricted+=row.financedMinor;
    remaining+=row.allocatedMinor-row.financedMinor;
    byProject.set(row.projectId,{gross,financed,government:Math.max(0,gross-financed),
      allocatedMinor:row.allocatedMinor.toString(),eligibleFrom:row.eligibleFrom});
  }
  const financed=Number(restricted)/100,government=Number(dailyGovernmentMinor.reduce((sum,cost)=>sum+BigInt(cost),0n))/100;
  const plan = projectLimit(world, owner) !== undefined ? projectCashPlan({ ...world, projects }, owner, date, host) : null;
  const means = ownerMeans(world, owner, projects, host, plan);
  const scheduled = plan && { government: Number(plan.month) / 100, financed: Number(plan.financed) / 100, finishes: plan.finishes };
  return {...means,...(scheduled && { scheduled }),financed,government,covered:government<=0||means.unlimited?1:means.budget===null?0:within(means.budget/government,0,1),
    remainingAllocatedMinor:remaining.toString(),dailyGovernmentMinor,byProject};
};

// A project's expected finish as the board shows it between turns: a one-day
// look at its owner's budget from today. "" for a closed one, one not moving,
// or a programme that runs on and is already set up.
export const hasSettledProjectTreasury = (world, owner) =>
  Boolean(world?.nationalTreasury?.settlement && world.nationalTreasury.accounts.some(account => account.owner === owner));

export const estimateProjectFinish = (project, { world = {}, projects = [], host = "", date = "" } = {}) => {
  if (!isRecord(project) || !isOpen(project) || !project.plan || (project.plan.ongoing && project.established)) return "";
  if (!ticks(project) || asText(project.status) === "stalled") return "";
  const owner = projectOwnerOf(project, host);
  if (hasSettledProjectTreasury(world, owner)) return "";
  const next = addGameDays(date, 1);
  const peek = tickProjects({
    projects: asArray(projects).filter((entry) => isRecord(entry) && sameName(projectOwnerOf(entry, host), owner)),
    world,
    fromDate: date,
    toDate: next,
    host,
    round: Number.MAX_SAFE_INTEGER,
  });
  const ticked = peek.projects.find((entry) => entry?.id === project.id) ?? project;
  return expectedFinish(project, { from: date, capacity: capacityOf(sheetOf(world, owner), world?.modernDayFinance?.byPolity?.[owner]?.market), share: Number(ticked.paidShare ?? 1) });
};

// ---- a plan for a project from before -----------------------------------------------
//
// A save written before the engine has entries with no plan. Each is given one,
// deterministically, so it takes up where it stood: as many days as lay between
// its start and its target date (LEGACY_DURATION_DAYS where it had neither),
// nothing a month (it was never costed, and charging for it now would be a
// bill nobody ran up), no effects (its onComplete, where it has one, still
// releases), its progress kept. Its checkpoints already reached stay reached,
// with the dates they had; those still ahead are spread over the work that is
// left, in the order their dates fell, so the first skip after an update does
// not report a flood of checkpoints the old board had simply never ticked off.
export const legacyPlanFor = (entry) => {
  const started = normalizeGameDate(entry?.startedAt);
  const target = normalizeGameDate(entry?.targetDate);
  const span = started && target ? diffGameDays(started, target) : null;
  const durationDays = span && span > 0 ? within(span, DURATION_LEAST, DURATION_MOST) : LEGACY_DURATION_DAYS;
  const progress = within(finite(entry?.progress) || 0, 0, 100);
  const sources = asArray(entry?.milestones)
    .map((milestone) => (typeof milestone === "string" ? { title: milestone } : milestone))
    .filter((source) => isRecord(source) && asText(source.title || source.name));
  const statusOf = (source) => asText(source.status).toLowerCase();
  const ahead = sources
    .filter((source) => statusOf(source) !== "done" && statusOf(source) !== "missed")
    .map((source, index) => ({ source, index, date: normalizeGameDate(source.date || source.due) }))
    .sort((a, b) => (a.date && b.date ? diffGameDays(b.date, a.date) : 0) || a.index - b.index);
  const milestones = sources.map((source) => {
    const status = statusOf(source);
    const date = normalizeGameDate(source.date || source.due);
    if (status === "done") {
      return { title: source.title || source.name, atProgress: Math.round(within(progress, 1, 99)), reached: true, reachedAt: normalizeGameDate(source.lastCompletedAt) || date || "" };
    }
    if (status === "missed") return { title: source.title || source.name, atProgress: Math.round(within(progress, 1, 99)), missed: true };
    const place = ahead.findIndex((entry) => entry.source === source);
    const at = progress + ((100 - progress) * (place + 1)) / (ahead.length + 1);
    return { title: source.title || source.name, atProgress: Math.round(within(Math.max(at, progress + 1), 1, 99)) };
  });
  return normalizeProjectPlan({
    durationDays,
    monthlyCost: 0,
    ongoing: entry?.ongoing === true,
    milestones,
    effects: [],
    yields: [],
    legacy: true,
  });
};

// ---- words for the prompt -------------------------------------------------------------

const signed = (value) => `${value > 0 ? "+" : ""}${value}`;
export const describeEffect = (effect, { owner = "" } = {}) => {
  if (!isRecord(effect)) return "";
  if (effect.type === "stat") {
    const measure = statMeasure(effect.stat);
    const unit = measure === "percentGdp" || measure === "percentPopulation" ? "%" : measure === "rate" || measure === "debt" ? " pts" : "";
    const whose = effect.country && !sameName(effect.country, owner) ? `${effect.country}'s ` : "";
    return `${whose}${effect.stat} ${signed(effect.change)}${unit}`;
  }
  if (effect.type === "relation") return `relations with ${effect.country} ${signed(effect.change)}`;
  if (effect.type === "structure") return `a ${effect.kind || "structure"}: ${effect.name}`;
  if (effect.type === "unitType") return `a unit type: ${effect.name} (${effect.base}, attack ${effect.attack}, toughness ${effect.toughness}, speed ${effect.speed})`;
  if (effect.type === "territory") return effect.claim ? `${effect.country} claims ${effect.region}` : `${effect.region} passes to ${effect.country}`;
  return "";
};

export const describeEffects = (effects, options) => asArray(effects).map((effect) => describeEffect(effect, options)).filter(Boolean).join("; ");

// What the engine decided for a period, as the time skip is told it: one line
// an outcome, in date order. Yields are left out: a month of a programme's
// running is not news.
export const describeOutcomes = (outcomes) => asArray(outcomes)
  .filter((outcome) => outcome?.type !== "yield")
  .map((outcome) => {
    const who = `${outcome.owner} · "${outcome.project}"`;
    if (outcome.type === "milestone") return `- ${outcome.date}: ${who} reaches "${outcome.milestone}".`;
    if (outcome.type === "complete") {
      const effects = describeEffects(outcome.effects, { owner: outcome.owner });
      return `- ${outcome.date}: ${who} is COMPLETED${effects ? `; it takes effect: ${effects}` : ""}.`;
    }
    if (outcome.type === "established") {
      const effects = describeEffects(outcome.effects, { owner: outcome.owner });
      return `- ${outcome.date}: ${who} is set up and running from now on${effects ? `; it takes effect: ${effects}` : ""}.`;
    }
    if (outcome.type === "stall") return `- ${outcome.date}: ${who} STALLS for want of funds.`;
    if (outcome.type === "resume") return `- ${outcome.date}: ${who} has money again and work resumes.`;
    return "";
  })
  .filter(Boolean)
  .join("\n");

// ---- the period's result, laid over the board the turn ended with ---------------------
//
// The tick of a period runs on the board as the period BEGAN (`base`), the
// board its prompt was told about, so what it decides is what was told. The
// turn's own ops (a project opened, set back, called off) were applied to the
// board meanwhile (`current`). This lays the engine's result over that board:
//   - the engine's fields (progress, checkpoints, money, its status changes)
//     come from the tick, for every project the tick ran;
//   - a project the tick completed is complete, even if an event of the same
//     turn called it off (it was told as completed);
//   - a project an event ended otherwise stays ended;
//   - adjustments are the tick's (those it applied marked so) and the turn's
//     new ones after them, which take hold from the next period;
//   - a project the turn opened is as the turn left it: it starts working next
//     period.
const ENGINE_FIELDS = Object.freeze([
  "progress", "progressRemainder", "spent", "spentRemainder", "paidShare", "starvedDays", "costOverrun", "established",
  "yieldDays", "yieldShare", "lastYieldAt", "yieldSettlement", "completedAt", "targetDate",
]);
const adjustmentKey = (entry) => JSON.stringify([entry?.kind, entry?.days, entry?.overrun ?? 0, entry?.round, entry?.date]);

export const mergeTickedBoard = ({ base = [], ticked = [], current = [] } = {}) => {
  const before = new Map(asArray(base).filter(isRecord).map((project) => [project.id, project]));
  const after = new Map(asArray(ticked).filter(isRecord).map((project) => [project.id, project]));
  return asArray(current).map((project) => {
    if (!isRecord(project)) return project;
    const was = before.get(project.id);
    const run = after.get(project.id);
    if (!was || !run) return project;
    const merged = { ...project };
    for (const field of ENGINE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(run, field)) merged[field] = run[field];
    }
    // Its checkpoints as the tick reached them; anything else of the plan as
    // the turn left it.
    if (merged.plan && run.plan) {
      const reached = new Map(asArray(run.plan.milestones).map((entry) => [entry.id, entry]));
      merged.plan = {
        ...merged.plan,
        milestones: asArray(merged.plan.milestones).map((entry) => {
          const done = reached.get(entry.id);
          return done?.reached && !entry.reached ? { ...entry, reached: true, reachedAt: done.reachedAt } : entry;
        }),
      };
    }
    const engineChanged = asText(run.status) !== asText(was.status) || asText(run.stallReason) !== asText(was.stallReason);
    const turnChanged = asText(project.status) !== asText(was.status);
    if (asText(run.status) === "complete") {
      merged.status = "complete";
      merged.stallReason = "";
      // Told as completed: nothing it had was missed after all.
      if (merged.plan) merged.plan = { ...merged.plan, milestones: merged.plan.milestones.map(({ missed: _missed, ...entry }) => entry) };
    } else if (!(turnChanged && !OPEN_ENGINE_STATUSES.includes(asText(project.status))) && engineChanged) {
      merged.status = run.status;
      merged.stallReason = run.stallReason ?? "";
    }
    const known = new Set(asArray(was.adjustments).map(adjustmentKey));
    merged.adjustments = [
      ...asArray(run.adjustments),
      ...asArray(project.adjustments).filter((entry) => !known.has(adjustmentKey(entry))),
    ].slice(-ADJUSTMENTS_KEPT);
    return merged;
  });
};

// ---- what the world may open ---------------------------------------------------------
//
// A time skip (or a scene) opens projects for countries nobody plays: each with
// a plan, at most AI_OPEN_PER_COUNTRY_MOST running for one country,
// AI_OPEN_TOTAL_MOST for all of them, and SKIP_CREATES_MOST in one answer. The
// countries people play open their own, from the Projects tab. A gate over the
// board as it stands and the people who play; each call says whether one more
// create may land ("" when it may, else why not: "theirs", "plan" or "cap"), and
// counts it when it does. A belief (isBelief) is no country's work: it is
// counted among what the answer opens, never as its country's running work,
// and may be of any country, a played one too.
export const worldProjectGate = ({ board = [], players = [] } = {}) => {
  const played = asArray(players).map((name) => asText(name, 120)).filter(Boolean);
  const isPlayed = (owner) => played.some((name) => sameName(name, owner));
  const open = asArray(board).filter((project) => isRecord(project) && isOpen(project) && !isBelief(project) && asText(project.ownerCode));
  const openOf = new Map();
  for (const project of open) {
    if (isPlayed(project.ownerCode)) continue;
    const key = nameKey(project.ownerCode);
    openOf.set(key, (openOf.get(key) ?? 0) + 1);
  }
  let total = [...openOf.values()].reduce((sum, count) => sum + count, 0);
  let opened = 0;
  return (project) => {
    const owner = asText(project?.ownerCode || project?.owner, 120);
    if (owner && isBelief(project)) {
      if (!normalizeProjectPlan(project?.plan)) return "plan";
      if (opened >= SKIP_CREATES_MOST) return "cap";
      opened += 1;
      return "";
    }
    if (!owner || isPlayed(owner)) return "theirs";
    if (!normalizeProjectPlan(project?.plan)) return "plan";
    const key = nameKey(owner);
    if (opened >= SKIP_CREATES_MOST || total >= AI_OPEN_TOTAL_MOST || (openOf.get(key) ?? 0) >= AI_OPEN_PER_COUNTRY_MOST) return "cap";
    opened += 1;
    total += 1;
    openOf.set(key, (openOf.get(key) ?? 0) + 1);
    return "";
  };
};
