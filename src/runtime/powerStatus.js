/*! Open Historia Continuum — dynamic native geopolitical power tiers */

import { institutionsForPolity, institutionStrategicPriority } from "./institutions.js";
import { buildPolityIdentityIndex, resolvePolityIdentity } from "./polityIdentity.js";
import { collectActiveScenarioPolityKeys } from "./scenarioPolities.js";
import { lookedUp } from "./worldLookups.js";

export const POWER_STATUS_SCHEMA_VERSION = 1;
export const POWER_TIERS = Object.freeze(["minor-power", "regional-power", "major-power"]);
export const POWER_REGIONAL_SCORE_MIN = 50;
export const POWER_MAJOR_SCORE_MIN = 75;
export const POWER_INSTITUTIONAL_LEVERAGE_MAX = 18;
export const POWER_STRATEGIC_ACTIVITY_MAX = 9;
const POWER_TIER_SET = new Set(POWER_TIERS);

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const array = (value) => Array.isArray(value) ? value : [];
const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
const round1 = (value) => Math.round(Number(value) * 10) / 10;
const clone = (value) => {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

const hasExactPolityKey = (world, token) => Boolean(
  Object.prototype.hasOwnProperty.call(world?.polityOverrides || {}, token)
  || Object.prototype.hasOwnProperty.call(world?.politicalActors?.byPolity || {}, token)
  || Object.prototype.hasOwnProperty.call(world?.countryStats || {}, token)
  || Object.prototype.hasOwnProperty.call(world?.powerStatus?.byPolity || {}, token)
);

const canonicalPolity = (value, world, identityIndex = null) => {
  const token = clean(value);
  if (!token) return "";
  // Persisted geopolitical state is already keyed by canonical polity identity.
  // Avoid rebuilding the save-wide identity index for the overwhelmingly common
  // exact-key read path (Country badges / prompt summaries can do this hundreds
  // of times in one render).
  if (hasExactPolityKey(world || {}, token)) return token;
  const identity = resolvePolityIdentity(token, world || {}, {
    allowUnknown: true,
    requireActive: false,
    allowStockBase: true,
    identityIndex,
  });
  return clean(identity?.resolved || token);
};

// A record's tier is one of the game's three, as the game writes it (tierForScore
// below; the model is never asked for one). Another word for a tier ("great-power",
// "middle-power") is no tier: a synonym table reads English only, and the same
// word in any other language never was one (the owner, 2026-11-13: no keywording).
export const normalizePowerTier = (value) => {
  const text = lower(value).replace(/_/g, "-");
  return POWER_TIER_SET.has(text) ? text : "";
};

export const isFinitePowerScore = (value) => (
  value !== null
  && value !== undefined
  && value !== ""
  && Number.isFinite(Number(value))
);

const normalizePowerRecord = (value, polityKey = "") => {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const tier = normalizePowerTier(source.tier || source.powerTier || source.status);
  if (!tier) return null;
  const score = isFinitePowerScore(source.score) ? round1(clamp(source.score, 0, 100)) : null;
  return {
    polityKey: clean(source.polityKey || polityKey),
    tier,
    // Backwards-compatible continuous STRATEGIC weight. Tiering no longer reads
    // this composite because institutional embeddedness is not sovereign power.
    score,
    strategicWeight: isFinitePowerScore(source.strategicWeight)
      ? round1(clamp(source.strategicWeight, 0, 100))
      : score,
    sovereignCapabilityScore: isFinitePowerScore(source.sovereignCapabilityScore)
      ? round1(clamp(source.sovereignCapabilityScore, 0, 100))
      : null,
    institutionalLeverageScore: isFinitePowerScore(source.institutionalLeverageScore)
      ? round1(clamp(source.institutionalLeverageScore, 0, POWER_INSTITUTIONAL_LEVERAGE_MAX))
      : null,
    strategicActivityScore: isFinitePowerScore(source.strategicActivityScore)
      ? round1(clamp(source.strategicActivityScore, 0, POWER_STRATEGIC_ACTIVITY_MAX))
      : null,
    baselineScore: isFinitePowerScore(source.baselineScore ?? source.startingScore)
      ? round1(clamp(source.baselineScore ?? source.startingScore, 0, 100))
      : null,
    basis: clean(source.basis || "generated-estimate"),
    lastUpdatedDate: clean(source.lastUpdatedDate),
    lastUpdatedRound: Math.max(0, Math.trunc(Number(source.lastUpdatedRound) || 0)),
    candidateTier: normalizePowerTier(source.candidateTier),
    candidateRounds: Math.max(0, Math.trunc(Number(source.candidateRounds) || 0)),
    // Only when set, so a record without saves exactly as before.
    ...(source.baselineOnly === true ? { baselineOnly: true } : {}),
    reasons: array(source.reasons).map(clean).filter(Boolean).slice(0, 12),
  };
};

export const normalizePowerStatus = (input, world = {}, givenIdentityIndex = null) => {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const byPolitySource = source.byPolity && typeof source.byPolity === "object" && !Array.isArray(source.byPolity)
    ? source.byPolity
    : source;
  const entries = Object.entries(byPolitySource).filter(([rawKey]) => rawKey !== "schemaVersion");
  const needsIdentityIndex = !givenIdentityIndex && entries.some(([rawKey]) => !hasExactPolityKey(world || {}, clean(rawKey)));
  const identityIndex = givenIdentityIndex || (needsIdentityIndex ? buildPolityIdentityIndex(world || {}) : null);
  const byPolity = {};
  for (const [rawKey, rawValue] of entries) {
    const polityKey = canonicalPolity(rawKey, world, identityIndex);
    const record = normalizePowerRecord(rawValue, polityKey);
    if (polityKey && record) byPolity[polityKey] = { ...record, polityKey };
  }
  return { schemaVersion: POWER_STATUS_SCHEMA_VERSION, byPolity };
};

const statFor = (world, polity) => world?.countryStats?.[polity] || null;

const activePowerPolities = (world) => collectActiveScenarioPolityKeys(world);

const percentileRank = (value, sorted) => {
  if (!Number.isFinite(value) || !sorted.length) return null;
  if (sorted.length === 1) return 0.5;
  let below = 0;
  let equal = 0;
  for (const candidate of sorted) {
    if (candidate < value) below += 1;
    else if (candidate === value) equal += 1;
  }
  return clamp((below + Math.max(0, equal - 1) / 2) / (sorted.length - 1), 0, 1);
};

export const buildPowerReference = (world) => lookedUp(world, "powerReference", () => {
  const polities = activePowerPolities(world);
  const gdp = [];
  const population = [];
  let totalGdp = 0;
  let totalPopulation = 0;
  for (const polity of polities) {
    const sheet = statFor(world, polity);
    const gdpValue = Number(sheet?.economy?.gdp);
    const populationValue = Number(sheet?.population?.total);
    if (Number.isFinite(gdpValue) && gdpValue > 0) {
      gdp.push(gdpValue);
      totalGdp += gdpValue;
    }
    if (Number.isFinite(populationValue) && populationValue > 0) {
      population.push(populationValue);
      totalPopulation += populationValue;
    }
  }
  return {
    polityCount: polities.length,
    gdp: gdp.sort((a, b) => a - b),
    population: population.sort((a, b) => a - b),
    totalGdp,
    totalPopulation,
  };
});

// A country's tags ("socialist", "nuclear", "superpuissance") are never read for
// its power. They are open vocabulary the model writes in the player's language
// (countryTags.js), so a tier or a capability taken from their words was the
// English game's alone: "superpower" made a major power and "superpuissance" a
// minor one, and "nuclear" was worth 8 points of sovereign capability that
// "nucléaire" never was (the owner, 2026-11-13: no keywording). Power comes from
// the game's own figures: GDP and population against the other active polities,
// the Round-Zero baseline the generator set (baselineScore), or a tier an
// explicit prior record holds.

const institutionPowerContribution = (world, polity, identityIndex = null) => {
  let score = 0;
  const reasons = [];
  for (const { institution, member } of institutionsForPolity(world, polity, { includeSuspended: false, identityIndex })) {
    const priority = institutionStrategicPriority(institution);
    if (member.status !== "member") continue;
    const roleBoost = member.role === "leader" ? 8 : member.role === "leading-member" ? 5 : 0;
    const memberBoost = priority >= 80 ? 1.5 : priority >= 60 ? 0.8 : 0.3;
    score += roleBoost + memberBoost;
    if (roleBoost) reasons.push(`${member.role} of ${institution.name}`);
  }
  return { score: Math.min(POWER_INSTITUTIONAL_LEVERAGE_MAX, score), reasons };
};

const strategicActivityContribution = (world, polity, identityIndex = null) => {
  const key = lower(polity);
  let score = 0;
  const reasons = [];
  const activeWars = array(world?.wars).filter((war) => ["active", "ceasefire"].includes(lower(war?.status)) && [...array(war?.sideA), ...array(war?.sideB)].some((party) => lower(canonicalPolity(party, world, identityIndex)) === key));
  if (activeWars.length) {
    score += Math.min(5, activeWars.length * 2);
    reasons.push(`central to ${activeWars.length} active conflict${activeWars.length === 1 ? "" : "s"}`);
  }
  const activeAgreements = array(world?.agreements).filter((agreement) => lower(agreement?.status) === "active" && array(agreement?.parties).some((party) => lower(canonicalPolity(party, world, identityIndex)) === key));
  if (activeAgreements.length >= 3) score += Math.min(4, activeAgreements.length * 0.6);
  return { score, reasons };
};

const baselinePowerScore = (world, polity) => {
  const source = world?.powerStatus?.byPolity && typeof world.powerStatus.byPolity === "object"
    ? world.powerStatus.byPolity
    : (world?.powerStatus || {});
  const record = source?.[polity];
  const value = record?.baselineScore ?? record?.startingScore;
  return isFinitePowerScore(value) ? round1(clamp(value, 0, 100)) : null;
};

// `identityIndex`: the polity identity index of this same world, when the caller
// scores many polities of it in turn (refreshPowerStatus); otherwise built as needed.
export const estimateNativePowerScore = (world, polityInput, referenceInput = null, identityIndex = null) => {
  const polity = canonicalPolity(polityInput, world, identityIndex);
  if (!polity) {
    return {
      score: null,
      strategicWeight: null,
      sovereignCapabilityScore: null,
      institutionalLeverageScore: 0,
      strategicActivityScore: 0,
      reasons: [],
    };
  }
  const sheet = statFor(world, polity);
  const gdp = Number(sheet?.economy?.gdp);
  const population = Number(sheet?.population?.total);
  const reference = referenceInput || buildPowerReference(world);
  let materialScore = 0;
  let evidence = 0;
  const sovereignReasons = [];
  const generatedBaseline = baselinePowerScore(world, polity);

  // Sovereign/material capability is deliberately ERA-RELATIVE. Currency units
  // and the absolute size of a modern economy are not power thresholds; the
  // polity is measured against the other active actors in this campaign world.
  if (Number.isFinite(gdp) && gdp > 0 && reference.gdp.length >= 3 && reference.totalGdp > 0) {
    const percentile = percentileRank(gdp, reference.gdp);
    const share = clamp(gdp / reference.totalGdp, 0, 1);
    materialScore += (percentile ?? 0) * 42 + Math.min(15, Math.sqrt(share) * 45);
    evidence += 1;
    sovereignReasons.push(`GDP rank ${Math.round((percentile ?? 0) * 100)}th percentile; ${round1(share * 100)}% of observed world output`);
  }
  if (Number.isFinite(population) && population > 0 && reference.population.length >= 3 && reference.totalPopulation > 0) {
    const percentile = percentileRank(population, reference.population);
    const share = clamp(population / reference.totalPopulation, 0, 1);
    materialScore += (percentile ?? 0) * 17 + Math.min(6, Math.sqrt(share) * 20);
    evidence += 1;
    sovereignReasons.push(`population rank ${Math.round((percentile ?? 0) * 100)}th percentile; ${round1(share * 100)}% of observed world population`);
  }

  const sovereignCapability = evidence
    ? materialScore
    : (generatedBaseline != null ? generatedBaseline : 0);
  if (!evidence && generatedBaseline != null) sovereignReasons.unshift(`Round-Zero era-relative baseline ${generatedBaseline}`);

  // These are leverage/relevance, not sovereign capability. They may change how
  // much attention or reach an actor has without changing what it materially IS.
  const institutions = institutionPowerContribution(world, polity, identityIndex);
  const strategic = strategicActivityContribution(world, polity, identityIndex);

  if (!evidence && generatedBaseline == null) {
    const powerSource = world?.powerStatus?.byPolity && typeof world.powerStatus.byPolity === "object"
      ? world.powerStatus.byPolity
      : (world?.powerStatus || {});
    const prior = powerSource?.[polity];
    const priorBasis = lower(prior?.basis);
    // IMPORTANT: never treat a native/campaign fallback tier as new evidence.
    // Only explicit scenario/authored tiers (or old generated-estimate tiers kept
    // for backwards compatibility) may seed sovereign capability when material
    // / generated-baseline evidence is absent. Nothing else does: a country's
    // tags are not read for its power (above).
    const legacy = ["authored", "scenario-derived", "generated-estimate"].includes(priorBasis)
      ? normalizePowerTier(prior?.tier || prior?.powerTier || prior?.status)
      : "";
    const legacyScore = legacy === "major-power" ? 70 : legacy === "regional-power" ? 50 : legacy === "minor-power" ? 30 : null;
    if (legacyScore != null) {
      const sovereignScore = round1(clamp(legacyScore, 0, 100));
      const strategicWeight = round1(clamp(sovereignScore + institutions.score + strategic.score, 0, 100));
      return {
        score: strategicWeight,
        strategicWeight,
        sovereignCapabilityScore: sovereignScore,
        institutionalLeverageScore: round1(institutions.score),
        strategicActivityScore: round1(strategic.score),
        // The score rests on the scenario's or the author's tier alone, with no
        // material evidence: said as a flag, which refreshPowerStatus keeps on
        // the record (its reason below is words for a person to read).
        baselineOnly: true,
        reasons: [
          `${legacy} scenario/authored baseline; insufficient relative material data`,
          ...sovereignReasons,
          ...institutions.reasons,
          ...strategic.reasons,
        ].slice(0, 12),
      };
    }
    return {
      score: null,
      strategicWeight: null,
      sovereignCapabilityScore: null,
      institutionalLeverageScore: round1(institutions.score),
      strategicActivityScore: round1(strategic.score),
      reasons: [...sovereignReasons, ...institutions.reasons, ...strategic.reasons].slice(0, 12),
    };
  }

  const sovereignScore = round1(clamp(sovereignCapability, 0, 100));
  const strategicWeight = round1(clamp(sovereignScore + institutions.score + strategic.score, 0, 100));
  return {
    // Preserve `score` as the old continuous strategic-weight API for PWv2
    // completeness and old saves. Tiering below uses sovereignCapabilityScore.
    score: strategicWeight,
    strategicWeight,
    sovereignCapabilityScore: sovereignScore,
    institutionalLeverageScore: round1(institutions.score),
    strategicActivityScore: round1(strategic.score),
    reasons: [...sovereignReasons, ...institutions.reasons, ...strategic.reasons].slice(0, 12),
  };
};

// A record whose score stood on no evidence of its own: a native fallback, or a
// campaign score that rested on a tier alone (its `baselineOnly` flag, set by
// estimateNativePowerScore). Never read from the words of its reasons: they
// once decided this, by an English phrase the game wrote among them.
const isUnresolvedFallbackRecord = (record) => {
  if (!record || typeof record !== "object" || Array.isArray(record)) return false;
  if (isFinitePowerScore(record.baselineScore ?? record.startingScore)) return false;
  const basis = lower(record.basis);
  if (basis === "native-fallback") return true;
  return basis === "campaign-derived" && record.baselineOnly === true;
};

const tierForScore = (score) => {
  if (!isFinitePowerScore(score)) return "";
  if (score >= POWER_MAJOR_SCORE_MIN) return "major-power";
  if (score >= POWER_REGIONAL_SCORE_MIN) return "regional-power";
  return "minor-power";
};

const desiredTierWithHysteresis = (current, score) => {
  if (!current) return tierForScore(score);
  // Generated/authored Round-Zero tiers are an era-aware prior. Native state
  // needs a genuinely sustained structural change to overturn them, so the
  // demotion thresholds sit well below the promotion thresholds.
  if (current === "major-power") return score < 55 ? (score < 32 ? "minor-power" : "regional-power") : "major-power";
  if (current === "regional-power") {
    if (score >= POWER_MAJOR_SCORE_MIN) return "major-power";
    if (score < 35) return "minor-power";
    return "regional-power";
  }
  if (score >= POWER_MAJOR_SCORE_MIN) return "major-power";
  if (score >= POWER_REGIONAL_SCORE_MIN) return "regional-power";
  return "minor-power";
};

export const seedPowerBaselineScore = (worldLike, polityInput, scoreInput, { basis = "generated-relative-baseline", date = "", round = 0, reasons = [] } = {}) => {
  const world = clone(worldLike || {});
  const polity = canonicalPolity(polityInput, world);
  if (!polity || !isFinitePowerScore(scoreInput)) return world;
  const baselineScore = Number(scoreInput);
  const powerStatus = normalizePowerStatus(world.powerStatus, world);
  const normalizedScore = round1(clamp(baselineScore, 0, 100));
  const tier = tierForScore(normalizedScore);
  powerStatus.byPolity[polity] = {
    polityKey: polity,
    tier,
    score: normalizedScore,
    strategicWeight: normalizedScore,
    sovereignCapabilityScore: normalizedScore,
    institutionalLeverageScore: 0,
    strategicActivityScore: 0,
    baselineScore: normalizedScore,
    basis: clean(basis) || "generated-relative-baseline",
    lastUpdatedDate: clean(date),
    lastUpdatedRound: Math.max(0, Math.trunc(Number(round) || 0)),
    candidateTier: "",
    candidateRounds: 0,
    reasons: array(reasons).map(clean).filter(Boolean).slice(0, 12),
  };
  return { ...world, powerStatus };
};

export const refreshPowerStatus = (worldLike, { date = "", round = 0, immediate = false } = {}) => {
  const world = clone(worldLike || {});
  const powerStatus = normalizePowerStatus(world.powerStatus, world);
  const polities = activePowerPolities(world);
  const reference = buildPowerReference(world);
  // Every polity is scored against this one copy of the world, whose polities and
  // map this loop does not change: one identity index serves them all, where
  // each built its own (221 in one time skip of a big scenario, 2026-10-24).
  const identityIndex = buildPolityIdentityIndex(world);

  for (const rawPolity of polities) {
    const polity = canonicalPolity(rawPolity, world, identityIndex);
    if (!polity) continue;
    const status = lower(world?.polityOverrides?.[polity]?.status);
    if (["dissolved", "inactive"].includes(status)) {
      delete powerStatus.byPolity[polity];
      continue;
    }
    const native = estimateNativePowerScore({ ...world, powerStatus }, polity, reference, identityIndex);
    const prior = powerStatus.byPolity[polity];
    if (!isFinitePowerScore(native.score)) {
      if (!prior) {
        // No figures, no baseline and no prior record: the floor tier, marked
        // as the fallback it is, until the polity's evidence arrives.
        powerStatus.byPolity[polity] = {
          polityKey: polity,
          tier: "minor-power",
          score: null,
          strategicWeight: null,
          sovereignCapabilityScore: null,
          institutionalLeverageScore: native.institutionalLeverageScore,
          strategicActivityScore: native.strategicActivityScore,
          baselineScore: null,
          basis: "native-fallback",
          lastUpdatedDate: clean(date),
          lastUpdatedRound: Math.max(0, Math.trunc(Number(round) || 0)),
          candidateTier: "",
          candidateRounds: 0,
          reasons: native.reasons,
        };
      } else if (isUnresolvedFallbackRecord(prior)) {
        // Migrate records whose finite campaign-derived score rested on a tier
        // alone (baselineOnly). Keeping that finite score would make old
        // checkpoints continue to look complete even after the null-score bug
        // was fixed. Preserve the visible fallback tier but make the missing
        // evidence explicit. (A save from before the flag, whose record says so
        // only in the English words of its reasons, keeps its score until a
        // refresh that finds the tier again writes the flag.)
        const { baselineOnly: _scoreRestedOnTier, ...kept } = prior;
        powerStatus.byPolity[polity] = {
          ...kept,
          score: null,
          strategicWeight: null,
          sovereignCapabilityScore: null,
          institutionalLeverageScore: native.institutionalLeverageScore,
          strategicActivityScore: native.strategicActivityScore,
          baselineScore: null,
          basis: "native-fallback",
          lastUpdatedDate: clean(date) || prior.lastUpdatedDate || "",
          lastUpdatedRound: Math.max(0, Math.trunc(Number(round) || 0)),
          candidateTier: "",
          candidateRounds: 0,
          reasons: native.reasons.length ? native.reasons : ["awaiting era-relative power evidence"],
        };
      }
      continue;
    }

    const sovereignTierScore = isFinitePowerScore(native.sovereignCapabilityScore)
      ? native.sovereignCapabilityScore
      : native.score;
    const currentTier = prior?.tier || tierForScore(sovereignTierScore);
    const desired = desiredTierWithHysteresis(currentTier, sovereignTierScore);
    let tier = currentTier;
    let candidateTier = "";
    let candidateRounds = 0;
    if (desired !== currentTier) {
      if (immediate) {
        tier = desired;
      } else if (prior?.candidateTier === desired) {
        candidateTier = desired;
        // Hysteresis counts campaign progression, not function calls. Several
        // native subsystems can refresh power status during one completed round
        // (event impacts, diplomacy, institution updates, final reconciliation).
        // Re-running in that same round must not promote/demote a polity twice.
        const currentRound = Math.max(0, Math.trunc(Number(round) || 0));
        const priorRound = Math.max(0, Math.trunc(Number(prior?.lastUpdatedRound) || 0));
        candidateRounds = Math.max(1, Number(prior.candidateRounds) || 0);
        if (currentRound > priorRound) candidateRounds += 1;
        if (candidateRounds >= 2) {
          tier = desired;
          candidateTier = "";
          candidateRounds = 0;
        }
      } else {
        candidateTier = desired;
        candidateRounds = 1;
      }
    }
    powerStatus.byPolity[polity] = {
      polityKey: polity,
      tier,
      score: native.score,
      strategicWeight: native.strategicWeight,
      sovereignCapabilityScore: native.sovereignCapabilityScore,
      institutionalLeverageScore: native.institutionalLeverageScore,
      strategicActivityScore: native.strategicActivityScore,
      baselineScore: prior?.baselineScore ?? null,
      basis: prior?.basis === "authored" && tier === prior.tier ? "authored" : (prior?.basis === "generated-relative-baseline" ? "generated-relative-baseline" : "campaign-derived"),
      lastUpdatedDate: clean(date) || prior?.lastUpdatedDate || "",
      lastUpdatedRound: Math.max(0, Math.trunc(Number(round) || 0)),
      candidateTier,
      candidateRounds,
      ...(native.baselineOnly === true ? { baselineOnly: true } : {}),
      reasons: native.reasons,
    };
  }

  return { ...world, powerStatus };
};

// Once per completed turn: tiers follow live GDP and population through the
// two-round hysteresis above, so a country that collapses or wins a great war
// stops carrying its generation tier into every AI leader's and time skip's
// decision context. A world with no power ledger (no Round-Zero generation) is
// left without one. Costs no AI request.
export const refreshPowerStatusForTurn = (world, { date = "", round = 0 } = {}) => {
  const byPolity = world?.powerStatus?.byPolity;
  if (!byPolity || typeof byPolity !== "object" || !Object.keys(byPolity).length) return world;
  return refreshPowerStatus(world, { date, round });
};

export const powerTierForPolity = (world, polityInput) => {
  const polity = canonicalPolity(polityInput, world);
  const source = world?.powerStatus?.byPolity && typeof world.powerStatus.byPolity === "object"
    ? world.powerStatus.byPolity
    : (world?.powerStatus || {});
  // Read the one record we need. Normalizing the entire 202-polity ledger for
  // every Country-tag lookup caused an O(polities² × regions) startup blow-up
  // once the geopolitical baseline had actually been applied.
  const direct = source?.[polity];
  const existing = normalizePowerTier(direct?.tier || direct?.powerTier || direct?.status);
  if (existing) return existing;
  const wanted = lower(polity);
  if (wanted) {
    for (const [rawKey, rawValue] of Object.entries(source || {})) {
      if (rawKey === "schemaVersion" || lower(rawKey) !== wanted) continue;
      const fallback = normalizePowerTier(rawValue?.tier || rawValue?.powerTier || rawValue?.status);
      if (fallback) return fallback;
    }
  }
  // No record: the floor tier, whatever its tags say (above).
  return "minor-power";
};

// Bounded decision-facing profile. Coarse tier remains useful for UI/history, but
// the simulator also needs the continuous difference between two actors in the
// same tier. Membership/leverage is surfaced separately so alliance density can
// affect reach/attention without pretending it is independent material power.
export const powerDecisionProfileForPolity = (world, polityInput) => {
  const polity = canonicalPolity(polityInput, world);
  if (!polity) {
    return {
      tier: "minor-power",
      strategicWeight: null,
      sovereignCapabilityScore: null,
      institutionalLeverageScore: 0,
      strategicActivityScore: 0,
    };
  }
  const native = estimateNativePowerScore(world, polity);
  return {
    tier: powerTierForPolity(world, polity),
    strategicWeight: native.strategicWeight,
    sovereignCapabilityScore: native.sovereignCapabilityScore,
    institutionalLeverageScore: native.institutionalLeverageScore,
    strategicActivityScore: native.strategicActivityScore,
  };
};
