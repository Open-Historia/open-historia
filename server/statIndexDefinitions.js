/*! Open Historia — scenario-defined national Stats sheet definitions © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { isLatinName } from "./nameId.js";
import { validateStatsLayout } from "./statWidgetLayout.js";
export * from "./statWidgetLayout.js";
export * from "./statComposition.js";
export * from "./statColorBands.js";
import { normalizeStatColorBands } from "./statColorBands.js";
import { normalizeCompositionDefinition, readCompositionValue, compositionCategoryBudget, compositionContractDescription, COMPOSITION_NATIVE_TOTALS, MAX_SHEET_COMPOSITION_CATEGORIES } from "./statComposition.js";
import { normalizeCompoundGrowth, compileGrowthRulesFromRows, seedGrowthWorld } from "./customStatGrowthRules.js";

export const STAT_SHEET_VERSION = 2;
export const MAX_STAT_INDICES = 12;
export const MAX_STAT_SECTIONS = 12;
export const MAX_STATS_PER_SECTION = 20;
export const MAX_CUSTOM_STATS = 60;
export const MAX_STAT_DESCRIPTION_CHARS = 450;
export const MAX_STAT_INFLUENCE_CHARS = 450;
export const STAT_INDEX_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
export const STAT_KINDS = Object.freeze(["index", "number", "percentage", "currency", "composition"]);
export const eligibleCompositionTotal=row=>Boolean(row&&!row.nativeMetric&&["number","currency"].includes(row.kind)&&!(row.minimum<0)&&!(row.maximum<0));
export function compositionDenominatorStat(config,rows=[]){
  if(config?.totalStatKey)return rows.find(row=>row.key===config.totalStatKey&&eligibleCompositionTotal(row))??null;
  if(config?.totalMetric==="totalPopulation")return {key:"totalPopulation",nativeMetric:"totalPopulation",kind:"number",label:"Total population",suffix:"people",decimals:0,compact:false};
  if(config?.totalMetric==="gdp")return {key:"gdp",nativeMetric:"gdp",kind:"currency",label:"GDP",prefix:"$",decimals:2,compact:true};
  return null;
}

// An opt-in presentation source, never a second writer of the native value.
// GDP/population are read from their existing territorial/national authority.
// Current economy.gdpGrowth is an ANNUAL rate; publicDebt/budgetBalance are %GDP.
export const NATIONAL_NATIVE_METRICS = Object.freeze({
  treasuryCash: Object.freeze({ label: "National Treasury (liquid cash)", kind: "currency", minimum: 0, presentationOnly: true }),
  gdp: Object.freeze({ path: Object.freeze(["economy", "gdp"]), kind: "currency", minimum: 0 }),
  gdpPerCapita: Object.freeze({ path: Object.freeze(["economy", "gdpPerCapita"]), kind: "currency", minimum: 0 }),
  totalPopulation: Object.freeze({ path: Object.freeze(["population", "total"]), historyKey: "population", kind: "number", minimum: 0 }),
  annualPopulationGrowth: Object.freeze({
    path: Object.freeze(["population", "annualGrowthRate"]),
    historyKey: "annualPopulationGrowth",
    label: "Annual population growth (%/year)",
    kind: "percentage", minimum: -20, maximum: 20,
  }),
  gdpGrowth: Object.freeze({ path: Object.freeze(["economy", "gdpGrowth"]), label: "Annual GDP growth (%/year)", kind: "percentage", minimum: -100, maximum: 100 }),
  gdpGrowthMonthly: Object.freeze({ path: Object.freeze(["economy", "gdpGrowth"]), ownerMetric: "gdpGrowth", label: "Effective monthly GDP growth (%/month)", kind: "percentage", minimum: -100, maximum: 5.94630943593 }),
  inflation: Object.freeze({ path: Object.freeze(["economy", "inflation"]), kind: "percentage", minimum: -100, maximum: 1000 }),
  unemployment: Object.freeze({ path: Object.freeze(["economy", "unemployment"]), kind: "percentage", minimum: 0, maximum: 100 }),
  publicDebt: Object.freeze({ path: Object.freeze(["economy", "publicDebt"]), kind: "percentage", minimum: 0, maximum: 1000 }),
  budgetBalance: Object.freeze({ path: Object.freeze(["economy", "budgetBalance"]), kind: "percentage", minimum: -1000, maximum: 1000 }),
  militaryReadiness: Object.freeze({ label: "Military readiness", kind: "index", minimum: 0, maximum: 100, presentationOnly: true }),
  militaryPower: Object.freeze({ label: "Military power", kind: "number", minimum: 0, presentationOnly: true }),
  intelligenceService: Object.freeze({ label: "Intelligence service", kind: "index", minimum: 0, maximum: 100, presentationOnly: true }),
  nationalStability: Object.freeze({ path: Object.freeze(["stability"]), kind: "index", minimum: 0, maximum: 100 }),
  sovereignty: Object.freeze({ path: Object.freeze(["indices", "sovereignty"]), kind: "index", minimum: 0, maximum: 100 }),
  foodAutonomy: Object.freeze({ path: Object.freeze(["indices", "foodAutonomy"]), kind: "index", minimum: 0, maximum: 100 }),
  energyAutonomy: Object.freeze({ path: Object.freeze(["indices", "energyAutonomy"]), kind: "index", minimum: 0, maximum: 100 }),
  economicIndependence: Object.freeze({ path: Object.freeze(["indices", "economicIndependence"]), kind: "index", minimum: 0, maximum: 100 }),
  internalSecurity: Object.freeze({ path: Object.freeze(["indices", "internalSecurity"]), kind: "index", minimum: 0, maximum: 100 }),
});

// A display projection never becomes a new canonical assessment key.
export const nativeStatOwnerMetric = id => Object.hasOwn(NATIONAL_NATIVE_METRICS, id)
  ? (NATIONAL_NATIVE_METRICS[id].presentationOnly ? null : NATIONAL_NATIVE_METRICS[id].ownerMetric ?? id) : null;

export const projectNativeStatValue = (id, value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (id !== "gdpGrowthMonthly") return value;
  const owner = NATIONAL_NATIVE_METRICS.gdpGrowth;
  if (value < owner.minimum || value > owner.maximum) return null;
  return Math.expm1(Math.log1p(value / 100) / 12) * 100;
};

// Optional native readings requested only by explicit presentation bindings.
// GDP/population/fiscal ratios retain their existing backend authority.
export const CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS = Object.freeze(
  Object.keys(NATIONAL_NATIVE_METRICS).filter(key => nativeStatOwnerMetric(key) === key && !["gdp", "gdpPerCapita", "totalPopulation", "publicDebt", "budgetBalance"].includes(key)),
);
export const CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS = Object.freeze([...CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS, "publicDebt", "budgetBalance"]);
export const DEFAULT_STAT_INDEX_ROWS = Object.freeze([
  Object.freeze({ key: "sovereignty", label: "Sovereignty", kind: "index", icon: "⚑", color: "#f97316", description: "Practical political sovereignty and freedom of action." }),
  Object.freeze({ key: "foodAutonomy", label: "Food autonomy", kind: "index", icon: "🌾", color: "#22c55e", description: "Ability to meet food needs without vulnerable external supply." }),
  Object.freeze({ key: "energyAutonomy", label: "Energy autonomy", kind: "index", icon: "⚡", color: "#eab308", description: "Ability to meet energy needs without vulnerable external supply." }),
  Object.freeze({ key: "economicIndependence", label: "Economic independence", kind: "index", icon: "🏦", color: "#06b6d4", description: "Economic resilience and freedom from external dependency." }),
  Object.freeze({ key: "internalSecurity", label: "Internal security", kind: "index", icon: "🛡", color: "#f43f5e", description: "Domestic security, institutional control, and resistance to internal disruption." }),
  Object.freeze({ key: "internationalReputation", label: "International reputation", kind: "index", icon: "🤝", color: "#3b82f6", description: "International trust, legitimacy, and standing." }),
]);

export const DEFAULT_STAT_INDEX_KEYS = Object.freeze(DEFAULT_STAT_INDEX_ROWS.map((row) => row.key));

// A custom sheet deliberately converts the current modern layout into generic,
// scenario-owned values. The untouched standard sheet still uses the audited
// native population/economy pipeline; once an author customizes the sheet these
// rows become ordinary era-agnostic stats and may be deleted/replaced freely.
export const DEFAULT_CUSTOM_STAT_SECTIONS = Object.freeze([
  Object.freeze({
    key: "national",
    label: "National",
    icon: "◈",
    stats: Object.freeze([
      Object.freeze({ key: "nationalStability", label: "National stability", kind: "index", icon: "⚖", color: "#22c55e", description: "Overall political and social stability." }),
      Object.freeze({ key: "intelligenceService", label: "Intelligence service", kind: "index", icon: "♟", color: "#38bdf8", description: "Capability of the polity's intelligence and counter-intelligence apparatus." }),
    ]),
  }),
  Object.freeze({ key: "strategic", label: "Strategic indices", icon: "⚑", stats: DEFAULT_STAT_INDEX_ROWS }),
  Object.freeze({
    key: "population",
    label: "Population",
    icon: "♟",
    stats: Object.freeze([
      Object.freeze({ key: "totalPopulation", label: "Total population", kind: "number", icon: "♟", color: "#94a3b8", unit: "people", compact: true, decimals: 0, minimum: 0, description: "Population represented by this polity in the scenario's own accounting terms." }),
    ]),
  }),
  Object.freeze({
    key: "economy",
    label: "Economy",
    icon: "📈",
    stats: Object.freeze([
      Object.freeze({ key: "gdp", label: "GDP", kind: "currency", icon: "💵", color: "#34d399", prefix: "$", compact: true, decimals: 1, minimum: 0, description: "Scenario-appropriate total economic output. Change the label/unit for eras where GDP is not meaningful." }),
      Object.freeze({ key: "gdpPerCapita", label: "GDP/capita", kind: "currency", icon: "◫", color: "#e5e7eb", prefix: "$", compact: true, decimals: 0, minimum: 0, description: "Scenario-appropriate output or income per person. Delete or repurpose when not meaningful." }),
      Object.freeze({ key: "inflation", label: "Inflation", kind: "percentage", icon: "↗", color: "#34d399", suffix: "%", decimals: 1, minimum: 0, maximum: 1000, description: "Price inflation in percent." }),
      Object.freeze({ key: "unemployment", label: "Unemployment", kind: "percentage", icon: "♟", color: "#34d399", suffix: "%", decimals: 1, minimum: 0, maximum: 100, description: "Unemployment in percent." }),
      Object.freeze({ key: "publicDebt", label: "Public debt", kind: "percentage", icon: "▥", color: "#34d399", suffix: "%", decimals: 1, minimum: 0, maximum: 1000, description: "Public debt in the scenario's chosen percentage basis." }),
      Object.freeze({ key: "budgetBalance", label: "Budget balance", kind: "percentage", icon: "±", color: "#34d399", suffix: "%", decimals: 1, minimum: -1000, maximum: 1000, description: "Budget balance in percent; negative values represent deficits." }),
      Object.freeze({ key: "agricultureShare", label: "Agriculture", kind: "percentage", icon: "🌾", color: "#22c55e", suffix: "%", decimals: 0, minimum: 0, maximum: 100, description: "Agriculture share of output." }),
      Object.freeze({ key: "industryShare", label: "Industry", kind: "percentage", icon: "🏭", color: "#3b82f6", suffix: "%", decimals: 0, minimum: 0, maximum: 100, description: "Industry share of output." }),
      Object.freeze({ key: "servicesShare", label: "Services", kind: "percentage", icon: "◆", color: "#f59e0b", suffix: "%", decimals: 0, minimum: 0, maximum: 100, description: "Services share of output." }),
    ]),
  }),
]);

const clean = (value) => String(value ?? "").trim();
const DEFAULT_COLOR = "#a1a1aa";
const validColor = (value) => /^#[0-9a-f]{6}$/i.test(clean(value));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// A short, stable ASCII digest of a label (FNV-1a over its letters and digits in
// any script, case and accents folded away), for a key the label's own words
// cannot make.
const labelDigest = (value) => {
  const text = clean(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
  if (!text) return "";
  let hash = 2166136261;
  for (const char of text) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

// A stat's key, made from its label. Keys are ASCII (STAT_INDEX_KEY_PATTERN),
// so a label written wholly in a-z and 0-9, case and accents aside, keeps the
// camelCase key it always had, and any other label gets a key from its digest,
// by the game's one rule for an id made from a name (server/nameId.js). One
// written wholly in another script ("\u0421\u0442\u0430\u0431\u0438\u043b\u044c\u043d\u043e\u0441\u0442\u044c", "\u519b\u529b") was given no key,
// and the stat was dropped; one mixing scripts was cut down to its Latin words
// or digits, so "\u0421\u0438\u043b\u0430 2" and "\u041c\u043e\u0449\u044c 2" were both "stat2".
export const toStatIndexKey = (value) => {
  if (!isLatinName(value)) {
    const digest = labelDigest(value);
    return digest ? `stat${digest}` : "";
  }
  const words = clean(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) {
    const digest = labelDigest(value);
    return digest ? `stat${digest}` : "";
  }
  let key = words
    .map((word, index) => {
      const lower = word.toLowerCase();
      return index === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("")
    .slice(0, 40);
  if (!/^[A-Za-z]/.test(key)) key = `stat${key}`.slice(0, 40);
  return STAT_INDEX_KEY_PATTERN.test(key) ? key : "";
};

const uniqueKey = (base, used) => {
  const seed = STAT_INDEX_KEY_PATTERN.test(base) ? base : "stat";
  let candidate = seed;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tail = String(suffix);
    candidate = `${seed.slice(0, Math.max(1, 40 - tail.length))}${tail}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
};

const normalizeBound = (value) => {
  if (value === "" || value === null || value === undefined) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

// Optional scenario-authored guidance, distinct from the numeric assessment
// description. Keep it when a card is connected, but never activate it for
// a native binding (the card then only presents another system's value).
const normalizeStatInfluence = value => {
  if (value === undefined) return "";
  if (typeof value !== "string") throw new Error("Statistic simulation influence must be text.");
  if (value.length > MAX_STAT_INFLUENCE_CHARS) throw new Error("Statistic simulation influence exceeds its text limit.");
  return value.trim();
};

export const normalizeStatDefinition = (item, { used = new Set(), fallbackKind = "index" } = {}) => {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const label = clean(item.label ?? item.name).slice(0, 60);
  if (!label) return null;
  let key = clean(item.key);
  if (!STAT_INDEX_KEY_PATTERN.test(key)) key = toStatIndexKey(label);
  if (!key) return null;
  key = uniqueKey(key, used);
  const requestedKind = clean(item.kind).toLowerCase();
  const kind = STAT_KINDS.includes(requestedKind) ? requestedKind : fallbackKind;
  // Explicit stable-ID bindings are the ONLY way a custom card may read native
  // state. A label such as "GDP" never grants native ownership.
  const simulationInfluence = normalizeStatInfluence(item.simulationInfluence);
  const requestedNative = item.nativeMetric;
  const nativeMetric = requestedNative === undefined || requestedNative === null || requestedNative === ""
    ? null : requestedNative;
  if (nativeMetric !== null && (typeof nativeMetric !== "string" || !Object.hasOwn(NATIONAL_NATIVE_METRICS, nativeMetric))) {
    throw new Error(`Unsupported national Statistics native metric binding: ${String(nativeMetric).slice(0, 80)}.`);
  }
  const native = nativeMetric === null ? null : NATIONAL_NATIVE_METRICS[nativeMetric];
  if (native && native.kind !== kind) {
    throw new Error(`Native statistic ${nativeMetric} requires the ${native.kind} display type, not ${kind}.`);
  }
  const colorBands = normalizeStatColorBands(item.colorBands,{key,kind,nativeMetric});
  if (kind === "composition") {
    if(key==="intelligenceService")throw new Error("The native Intelligence Service key cannot be a composition.");
    if (nativeMetric || item.compoundGrowth !== undefined || item.minimum !== undefined || item.maximum !== undefined || item.min !== undefined || item.max !== undefined) throw new Error("Composition cannot use scalar bindings, growth or bounds.");
    return {key,label,kind,composition:normalizeCompositionDefinition(item.composition),
      icon:clean(item.icon).slice(0,8)||"\u25c6",color:validColor(item.color)?clean(item.color).toLowerCase():DEFAULT_COLOR,
      description:clean(item.description).slice(0,MAX_STAT_DESCRIPTION_CHARS),...(simulationInfluence?{simulationInfluence}:{}),prefix:"",suffix:"",decimals:2,compact:false};
  }
  if(item.composition!==undefined)throw new Error("Composition definition requires the composition statistic type.");
  const decimals = clamp(Math.trunc(Number(item.decimals) || 0), 0, 4);
  let minimum = normalizeBound(item.minimum ?? item.min);
  let maximum = normalizeBound(item.maximum ?? item.max);
  if (kind === "index") {
    minimum = 0;
    maximum = 100;
  } else if (kind === "percentage") {
    if (minimum === undefined) minimum = native?.minimum ?? 0;
    if (maximum === undefined) maximum = native?.maximum ?? 100;
  }
  if (native && minimum === undefined) minimum = native.minimum;
  if (native && maximum === undefined) maximum = native.maximum;
  if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
    [minimum, maximum] = [maximum, minimum];
  }
  // A native alias does not get to redefine the canonical value's numeric range.
  if (native && (minimum !== native.minimum || maximum !== native.maximum)) {
    throw new Error(`Native statistic ${nativeMetric} has fixed value bounds.`);
  }
  return {
    key,
    label,
    kind,
    ...(nativeMetric ? { nativeMetric } : {}),
    ...(item.compoundGrowth === undefined ? {} : { compoundGrowth: normalizeCompoundGrowth(item.compoundGrowth) }),
    icon: clean(item.icon).slice(0, 8) || "◆",
    color: validColor(item.color) ? clean(item.color).toLowerCase() : DEFAULT_COLOR,
    ...(colorBands ? { colorBands } : {}),
    description: clean(item.description).slice(0, MAX_STAT_DESCRIPTION_CHARS),
    ...(simulationInfluence ? { simulationInfluence } : {}),
    prefix: clean(item.prefix).slice(0, 12),
    suffix: clean(item.suffix ?? item.unit).slice(0, 24),
    decimals,
    compact: Boolean(item.compact),
    ...(minimum === undefined ? {} : { minimum }),
    ...(maximum === undefined ? {} : { maximum }),
  };
};

export const normalizeStatIndexRows = (value, { fallback = true } = {}) => {
  const input = Array.isArray(value)
    ? value
    : Array.isArray(value?.indices)
      ? value.indices
      : [];
  if (input.some(item => item?.compoundGrowth !== undefined)) {
    throw new Error("Custom Stats growth requires a numeric stock in a section-based definition.");
  }
  const rows = [];
  const used = new Set();
  for (const item of input) {
    const row = normalizeStatDefinition({ ...item, kind: "index" }, { used, fallbackKind: "index" });
    if (!row) continue;
    rows.push(row);
    if (rows.length >= MAX_STAT_INDICES) break;
  }
  if (rows.filter(row=>row.colorBands).length!==input.filter(row=>row?.colorBands!==undefined).length) throw new Error("Statistic colour bands are outside the saved Stats definition.");
  if (rows.length) return rows;
  return fallback ? DEFAULT_STAT_INDEX_ROWS.map((row) => ({ ...row })) : [];
};

const cloneDefaultSections = () => DEFAULT_CUSTOM_STAT_SECTIONS.map((section) => ({
  ...section,
  stats: section.stats.map((stat) => ({ ...stat })),
}));

export const normalizeStatSheetSections = (value, { fallback = false } = {}) => {
  const rawSections = Array.isArray(value)
    ? value
    : Array.isArray(value?.sections)
      ? value.sections
      : [];
  const rawRows = rawSections.flatMap(section => Array.isArray(section?.stats) ? section.stats : []);
  const rawRules = rawRows.filter(row => row?.compoundGrowth !== undefined);
  const rawCompositions=rawRows.filter(row=>row?.kind==="composition"||row?.composition!==undefined);
  if(rawCompositions.length){
    const keys=rawRows.map(row=>row?.key);
    if(keys.some(key=>typeof key!=="string"||!STAT_INDEX_KEY_PATTERN.test(key))||new Set(keys.map(key=>key.toLowerCase())).size!==keys.length)throw new Error("Composition requires unique, stable statistic keys.");
  }
  if (rawRules.length) {
    const keys = rawRows.map(row => row?.key);
    if (keys.some(key => typeof key !== "string" || !STAT_INDEX_KEY_PATTERN.test(key)) || new Set(keys.map(key => key.toLowerCase())).size !== keys.length) {
      throw new Error("Custom Stats growth requires unique, stable statistic keys.");
    }
  }
  const sectionKeys = new Set();
  const statKeys = new Set();
  const sections = [];
  let statCount = 0;

  for (const rawSection of rawSections) {
    if (!rawSection || typeof rawSection !== "object" || Array.isArray(rawSection)) continue;
    const label = clean(rawSection.label ?? rawSection.name).slice(0, 60);
    if (!label) continue;
    let key = clean(rawSection.key);
    if (!STAT_INDEX_KEY_PATTERN.test(key)) key = toStatIndexKey(label);
    if (!key) continue;
    key = uniqueKey(key, sectionKeys);
    const stats = [];
    for (const rawStat of Array.isArray(rawSection.stats) ? rawSection.stats : []) {
      if (statCount >= MAX_CUSTOM_STATS || stats.length >= MAX_STATS_PER_SECTION) break;
      const stat = normalizeStatDefinition(rawStat, { used: statKeys, fallbackKind: "index" });
      if (!stat) continue;
      stats.push(stat);
      statCount += 1;
    }
    if (!stats.length) continue;
    sections.push({
      key,
      label,
      icon: clean(rawSection.icon).slice(0, 8) || "◆",
      stats,
    });
    if (sections.length >= MAX_STAT_SECTIONS || statCount >= MAX_CUSTOM_STATS) break;
  }

  const allRows=sections.flatMap(section=>section.stats);
  if(allRows.filter(row=>row.colorBands).length!==rawRows.filter(row=>row?.colorBands!==undefined).length)throw new Error("Statistic colour bands are outside the saved Stats definition.");
  const compositions=allRows.filter(row=>row.kind==="composition");
  for(const row of compositions){
    const config=row.composition;
    if(config.totalStatKey&&!compositionDenominatorStat(config,allRows))throw new Error("Composition "+row.key+" requires an existing nonnegative number or currency denominator: "+config.totalStatKey+". Disconnect it before deleting, changing type, or connecting its source.");
    if(config.totalMetric&&!COMPOSITION_NATIVE_TOTALS.includes(config.totalMetric))throw new Error("Unsupported composition denominator.");
  }
  if(compositions.length!==rawCompositions.length)throw new Error("Composition is outside the saved Stats definition.");
  if(compositions.reduce((sum,row)=>sum+compositionCategoryBudget(row.composition),0)>MAX_SHEET_COMPOSITION_CATEGORIES)throw new Error("Composition category budget exceeded.");
  const rules = compileGrowthRulesFromRows(sections.flatMap(section => section.stats));
  if (rules.length !== rawRules.length) throw new Error("Custom Stats growth references a row outside the saved definition.");
  if (sections.length) return sections;
  return fallback ? cloneDefaultSections() : [];
};

export const normalizeStatSheetDefinition = (value, { fallbackStandard = true } = {}) => {
  // V1 compatibility: yesterday's experimental stats.json was {indices:[...]};
  // migrate it into a real section rather than losing the author's work.
  const legacyIndices = normalizeStatIndexRows(value, { fallback: false });
  if (value?.layout !== undefined && !Array.isArray(value?.sections)) throw new Error("Stats layout requires a custom section definition.");
  if (!Array.isArray(value?.sections) && legacyIndices.length) {
    return {
      custom: true,
      version: STAT_SHEET_VERSION,
      sections: [{ key: "strategic", label: "Strategic indices", icon: "⚑", stats: legacyIndices }],
    };
  }

  const sections = normalizeStatSheetSections(value, { fallback: false });
  if (sections.length) return { custom: true, version: STAT_SHEET_VERSION, sections, ...(value?.layout === undefined ? {} : { layout: validateStatsLayout(value.layout, sections) }) };
  if (value?.layout !== undefined) throw new Error("Stats layout requires a valid custom section definition.");
  return fallbackStandard
    ? { custom: false, version: STAT_SHEET_VERSION, sections: cloneDefaultSections() }
    : { custom: false, version: STAT_SHEET_VERSION, sections: [] };
};

export const compileCustomStatGrowthRules = (input) => compileGrowthRulesFromRows(normalizeStatSheetDefinition(input, { fallbackStandard: false }).sections.flatMap(section => section.stats));

const hasCustomGrowthRules = raw => (Array.isArray(raw?.sections) && raw.sections.some(section => Array.isArray(section?.stats) && section.stats.some(row => row?.compoundGrowth !== undefined)))
  || (Array.isArray(raw?.indices) && raw.indices.some(row => row?.compoundGrowth !== undefined))
  || (Array.isArray(raw) && raw.some(row => row?.compoundGrowth !== undefined || (Array.isArray(row?.stats) && row.stats.some(stat => stat?.compoundGrowth !== undefined))));

export const seedCustomStatGrowth = (world, definition) => seedGrowthWorld(world, hasCustomGrowthRules(definition) ? compileCustomStatGrowthRules(definition) : []);

// Optional JSON assets are byte-faithful. Validate newly supported explicit
// contracts without rewriting unrelated legacy definitions.
export const assertCustomStatsAsset = (raw) => {
  const rows = Array.isArray(raw?.sections)
    ? raw.sections.flatMap(section => Array.isArray(section?.stats) ? section.stats : [])
    : Array.isArray(raw?.indices) ? raw.indices : Array.isArray(raw) ? raw : [];
  const influenceRows = Array.isArray(raw) && raw.some(row => Array.isArray(row?.stats))
    ? raw.flatMap(section => Array.isArray(section?.stats) ? section.stats : [])
    : rows;
  let normalizedCache = null;
  const getNormalized = () => (normalizedCache ??= normalizeStatSheetDefinition(raw, { fallbackStandard: false }));
  if (raw?.layout !== undefined || influenceRows.some(row => row?.kind === "composition" || row?.composition !== undefined || row?.nativeMetric !== undefined)) {
    getNormalized();
  }
  if (hasCustomGrowthRules(raw)) compileGrowthRulesFromRows(getNormalized().sections.flatMap(section => section.stats));
  const colorRows=influenceRows.filter(row=>row?.colorBands!==undefined);
  if(colorRows.length){
    const normalized=getNormalized();
    if(normalized.sections.flatMap(section=>section.stats).filter(row=>row.colorBands).length!==colorRows.length)
      throw new Error("Statistic colour bands are outside the saved Stats definition.");
  }
  const authoredInfluences = influenceRows.filter(row => normalizeStatInfluence(row?.simulationInfluence));
  if (authoredInfluences.length) {
    const normalized = getNormalized();
    if (normalized.sections.flatMap(section => section.stats).filter(row => row.simulationInfluence).length !== authoredInfluences.length) {
      throw new Error("Statistic simulation influence is outside the saved Stats definition.");
    }
  }
  for (const metric of ["gdpGrowthMonthly", "treasuryCash"]) {
    const count = influenceRows.filter(row => row?.nativeMetric === metric).length;
    if (!count) continue;
    const normalized = getNormalized();
    if (normalized.sections.flatMap(section => section.stats).filter(row => row.nativeMetric === metric).length !== count) {
      throw new Error(metric === "gdpGrowthMonthly"
        ? "Monthly GDP growth projection is outside the saved Stats definition."
        : "Treasury cash binding is outside the saved Stats definition.");
    }
  }
};

export const defaultCustomStatSheetDefinition = () => ({
  custom: true,
  version: STAT_SHEET_VERSION,
  sections: cloneDefaultSections(),
});

export const serializeStatSheet = (value) => {
  const definition = Array.isArray(value)
    ? { custom: true, version: STAT_SHEET_VERSION, sections: [{ key: "strategic", label: "Strategic indices", icon: "⚑", stats: value }] }
    : normalizeStatSheetDefinition(value, { fallbackStandard: false });
  return {
    version: STAT_SHEET_VERSION,
    sections: definition.sections,
    ...(definition.layout === undefined ? {} : { layout: definition.layout }),
  };
};

export const flattenStatSheetRows = (definitionInput) => {
  const definition = normalizeStatSheetDefinition(definitionInput);
  return definition.sections.flatMap((section) => section.stats.map((stat) => ({ ...stat, sectionKey: section.key, sectionLabel: section.label })));
};

// An explicit native card is only a view; the AI and customStats ledger never
// independently author its value. Existing unbound/legacy cards are unchanged.
export const statSheetKeys = (definitionInput) => flattenStatSheetRows(definitionInput)
  .filter((stat) => !stat.nativeMetric).map((stat) => stat.key);

// Custom values are numbers, never JavaScript truthiness/coercion defaults.
// Missing values stay omitted; zero is a recorded observation.
export const readCustomStatNumber = (value) => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

// Display can use a partial saved sheet; generation/tracking still require completeness.
export const hasRecordedCustomStatValues = (values, definition) =>
  flattenStatSheetRows(definition).some((stat) => !stat.nativeMetric && (stat.kind==="composition"?readCompositionValue(values?.[stat.key],stat.composition)!==null:readCustomStatNumber(values?.[stat.key])!==null));

export const normalizeCustomStatValues = (value, definitionInput, { partial = false } = {}) => {
  const definition = normalizeStatSheetDefinition(definitionInput);
  if (!definition.custom) return {};
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {};
  for (const stat of flattenStatSheetRows(definition)) {
    if (stat.nativeMetric) continue; // Native aliases never become AI-authored customStats.
    if (!Object.prototype.hasOwnProperty.call(source, stat.key)) {
      if (!partial) continue;
      continue;
    }
    if(stat.kind==="composition"){
      const reading=readCompositionValue(source[stat.key],stat.composition);
      if(reading)out[stat.key]=reading;
      continue;
    }
    const numeric = readCustomStatNumber(source[stat.key]);
    if (numeric === null) continue;
    let next = numeric;
    if (Number.isFinite(stat.minimum)) next = Math.max(stat.minimum, next);
    if (Number.isFinite(stat.maximum)) next = Math.min(stat.maximum, next);
    out[stat.key] = Number(next.toFixed(stat.decimals));
  }
  return out;
};

export const describeStatIndexRows = (rows) => normalizeStatIndexRows(rows)
  .map((row) => `${row.key} = ${row.label}${row.description ? ` — ${row.description}` : ""}`)
  .join("; ");

export const describeStatSheetDefinition = (definitionInput) => {
  const definition = normalizeStatSheetDefinition(definitionInput);
  return definition.sections.map((section) => {
    const stats = section.stats.map((stat) => {
      if(stat.kind==="composition")return stat.key+" = "+stat.label+" ["+compositionContractDescription(stat.composition)+"]"+(stat.description?" - "+stat.description:"");
      const range = Number.isFinite(stat.minimum) || Number.isFinite(stat.maximum)
        ? ` range ${Number.isFinite(stat.minimum) ? stat.minimum : "unbounded"}..${Number.isFinite(stat.maximum) ? stat.maximum : "unbounded"}`
        : "";
      const display = [stat.prefix, stat.suffix].filter(Boolean).join(" / ");
      return `${stat.key} = ${stat.label} [${stat.kind}${range}${display ? `; display ${display}` : ""}]${stat.nativeMetric ? ` READ-ONLY native:${stat.nativeMetric}${stat.nativeMetric === "gdpGrowthMonthly" ? " (effective monthly projection of annual nativeReadings.gdpGrowth; never submit monthly rate as a writable reading)" : stat.nativeMetric === "treasuryCash" ? " (private native fiscal ledger; no writable Stats reading)" : stat.nativeMetric === "intelligenceService" ? " (live espionage capability; no writable Stats reading)" : stat.nativeMetric === "militaryPower" ? " (calculated native military strength; no writable Stats reading)" : stat.nativeMetric === "militaryReadiness" ? " (native assessed preparedness; no writable Stats reading)" : ""}; do NOT author customStats.${stat.key}` : ""}${stat.description ? ` — ${stat.description}` : ""}`;
    }).join("; ");
    return `${section.label}: ${stats}`;
  }).join("\n");
};
