// Known axes are documentation and editor affordances, not an exhaustive allow-list.
// Scenarios may define additional sparse issue keys. Positive/negative describe the
// direction encoded by `lean`; salience/strain are independent magnitudes.
export const POLITICAL_PRESSURE_AXES = Object.freeze({
  immigration: Object.freeze({ negative: "more open", positive: "more restrictive" }),
  sovereignty: Object.freeze({ negative: "deeper integration", positive: "greater national sovereignty" }),
  security: Object.freeze({ negative: "restraint/de-escalation", positive: "hardline/security-first" }),
  national_identity: Object.freeze({ negative: "cosmopolitan/pluralist", positive: "nationalist/identity-first" }),
  social_order: Object.freeze({ negative: "social liberalisation", positive: "traditional/order-first" }),
  economic_intervention: Object.freeze({ negative: "market-oriented", positive: "state intervention/redistribution" }),
  inequality: Object.freeze({ negative: "accept existing distribution", positive: "redistribution/economic equality" }),
  corruption: Object.freeze({ negative: "status quo tolerance", positive: "anti-corruption/reform demand" }),
  institutional_trust: Object.freeze({ negative: "institutional confidence", positive: "institutional distrust" }),
  regionalism: Object.freeze({ negative: "centralisation", positive: "regional autonomy/devolution" }),
  religion: Object.freeze({ negative: "secularisation", positive: "greater religious/traditional role" }),
  environment: Object.freeze({ negative: "growth/resource priority", positive: "environmental protection" }),
  authoritarianism: Object.freeze({ negative: "liberal checks/pluralism", positive: "strong executive/order" }),
  reform: Object.freeze({ negative: "institutional continuity", positive: "institutional reform/change" }),
  war_weariness: Object.freeze({ negative: "continued mobilisation/escalation", positive: "peace/de-escalation demand" }),
  economic_stress: Object.freeze({ negative: "economic confidence", positive: "economic anxiety/distress" }),
  cost_of_living: Object.freeze({ negative: "price stability", positive: "cost-of-living pressure" }),
  unemployment: Object.freeze({ negative: "labour-market confidence", positive: "employment insecurity" }),
});

const ISSUE_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Keep legacy/custom spellings on read. Only registered separator variants
// are aliases; no speculative translation of custom political meanings.
export const normalizePoliticalIssueKey = (value) => {
  const key = String(value ?? "").trim().toLowerCase().replace(/[\s.]+/g, "_");
  return ISSUE_KEY_PATTERN.test(key) ? key : "";
};

export const canonicalPoliticalIssueKey = (value) => {
  const key = normalizePoliticalIssueKey(value);
  const candidate = key.replace(/-/g, "_");
  return Object.hasOwn(POLITICAL_PRESSURE_AXES, candidate) ? candidate : key;
};

// Exact canonical spelling wins if a legacy record contains both forms.
// An axis is evaluated once, never twice; unrelated custom keys stay distinct.
export const politicalIssueEntries = (record) => {
  const selected = new Map();
  for (const [raw, value] of Object.entries(record || {})) {
    const key = canonicalPoliticalIssueKey(raw);
    if (!key) continue;
    if (!selected.has(key) || raw === key) selected.set(key, value);
  }
  return [...selected.entries()];
};

export const politicalIssueValue = (record, key) =>
  new Map(politicalIssueEntries(record)).get(canonicalPoliticalIssueKey(key));

export const politicalIssuePrompt = () => Object.entries(POLITICAL_PRESSURE_AXES)
  .map(([key, axis]) => `${key}: negative=${axis.negative}; positive=${axis.positive}`)
  .join(" | ");
