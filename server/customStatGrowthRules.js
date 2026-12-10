/*! Open Historia - bounded, scenario-authored national custom-stat growth. */

// A finite rule, not a formula interpreter. The existing native GDP and
// population ledgers remain the only owners of native macro progression.
const MAX_RULES = 60;
const LIMIT = 1e18;
const keyPattern = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const own = (o,k) => Object.hasOwn(o ?? {},k);
const finite = n => typeof n === "number" && Number.isFinite(n);
const object = n => n !== null && typeof n === "object" && !Array.isArray(n);
const fail = reason => { throw new Error("Custom Stats growth: " + reason); };
const rounded = (n,digits) => Number(n.toFixed(digits));
const validKey = key => typeof key === "string" && keyPattern.test(key);

export const normalizeCompoundGrowth = raw => {
  if (!object(raw) || Object.keys(raw).some(k => !["rateKey","period"].includes(k))
      || !validKey(raw.rateKey) || !["month","year"].includes(raw.period)) {
    fail("expected a stable rateKey and month or year period.");
  }
  return { rateKey: raw.rateKey, period: raw.period };
};

export const normalizeFrozenCustomGrowthRules = raw => {
  if (!Array.isArray(raw) || raw.length > MAX_RULES) fail("invalid frozen rule list.");
  const targets = new Set();
  const result = raw.map(rule => {
    if (!object(rule) || Object.keys(rule).length !== 8 || Object.keys(rule).some(key => !["targetKey","rateKey","period","decimals","minimum","maximum","rateMinimum","rateMaximum"].includes(key))) fail("invalid frozen rule fields.");
    const {targetKey,rateKey,period,decimals,minimum,maximum,rateMinimum,rateMaximum} = rule;
    normalizeCompoundGrowth({rateKey,period});
    if (!validKey(targetKey) || targetKey === rateKey || targets.has(targetKey.toLowerCase())) fail("each stock requires exactly one distinct growth source.");
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 4
        || !finite(minimum) || !finite(maximum) || minimum < 0 || maximum > LIMIT || minimum > maximum
        || rounded(minimum,decimals) !== minimum || rounded(maximum,decimals) !== maximum) fail("invalid stock bounds or precision.");
    if (!finite(rateMinimum) || !finite(rateMaximum) || rateMinimum <= -100 || rateMaximum > 100 || rateMinimum > rateMaximum) fail("rate bounds must be finite, above -100 and at most 100 percent per selected period.");
    targets.add(targetKey.toLowerCase());
    return {targetKey,rateKey,period,decimals,minimum,maximum,rateMinimum,rateMaximum};
  });
  if (result.some(rule => targets.has(rule.rateKey.toLowerCase()))) fail("chained or cyclic growth rules are not supported.");
  return result;
};

export const compileGrowthRulesFromRows = rows => {
  const byKey = new Map(rows.map(row => [row.key,row]));
  const rules = [];
  for (const target of rows) {
    if (target.compoundGrowth === undefined) continue;
    const {rateKey,period} = normalizeCompoundGrowth(target.compoundGrowth);
    const rate = byKey.get(rateKey);
    if (target.nativeMetric || !["number","currency"].includes(target.kind)) fail("target " + target.key + " must be an independent numeric stock.");
    if (!rate || rate.nativeMetric || rate.kind !== "percentage") fail("source " + rateKey + " must be an existing independent percentage.");
    rules.push({targetKey:target.key,rateKey,period,decimals:target.decimals,
      minimum:target.minimum ?? 0,maximum:target.maximum ?? LIMIT,
      rateMinimum:rate.minimum,rateMaximum:rate.maximum});
  }
  return normalizeFrozenCustomGrowthRules(rules);
};

// Seeds freeze mechanics at game creation. Existing campaigns, imported
// continuations and game-to-game clones never adopt a new scenario graph.
export const seedGrowthWorld = (world,rules) => {
  const normalized = normalizeFrozenCustomGrowthRules(rules);
  let next = world;
  if (normalized.length || own(world,"customStatGrowthRules")) {
    next = {...world};
    if (normalized.length) next.customStatGrowthRules = normalized;
    else delete next.customStatGrowthRules;
  }
  // A scenario can be authored from a saved game: its former elapsed-time
  // cursors do not belong to the new campaign.
  for (const [country,sheet] of Object.entries(world?.countryStats ?? {})) {
    if (!own(sheet?.continuity,"customGrowthAnchors")) continue;
    if (next === world) next = {...world};
    if (next.countryStats === world.countryStats) next.countryStats = {...world.countryStats};
    const continuity = {...sheet.continuity};
    delete continuity.customGrowthAnchors;
    next.countryStats[country] = {...sheet,continuity};
  }
  return next;
};
