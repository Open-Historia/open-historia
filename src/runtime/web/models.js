/*! Open Historia — web-mode store models © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Faithful browser mirror of the constants + pure helpers in
// server/libraryStore.js (meta defaults/readers, country canonicalization, seed
// builders, snapshot detection, asset-key sets). Web build only.

// The committed client copy of server/country-names.json (scripts/
// generate-country-tables.mjs), the same table the map editor reads.
import COUNTRY_NAME_REGISTRY from "../generated/countryNames.js";
import { normalizeFeatureOverrides, normalizeFeatureSettings } from "../../../server/gameFeatures.js";
import {
  fetchableHubOrigin,
  hubLinksAfterWrite,
  hubOriginForUpdate,
  normalizeHubOrigin,
  normalizeHubPublished,
  normalizeHubReviews,
  normalizeHubUnlinked,
  normalizeMissingBasemap,
  pickScenarioBookkeeping,
} from "../../../server/hubProvenance.js";
import { scenarioMusicField } from "../../../server/scenarioMusic.js";
import { nameId } from "../../../server/nameId.js";
import { blankScenarioWorld } from "../../../server/blankScenarioWorld.js";
import { needsMigration as needsOwnerMigration } from "../../../server/ownerMigration.js";
import { scenarioLanguagesField } from "../../../server/scenarioLanguages.js";
import {
  BUILT_IN_SCENARIO_DEFAULT_DATE,
  DEFAULT_GAME_META,
  DEFAULT_SCENARIO_ID,
  DEFAULT_SCENARIO_META,
  SUPPORTED_IMAGE_CONTENT_TYPES,
  TEMPLATE_WORLD_OVERRIDE_KEYS,
  accentOrDefault,
} from "./storeConstants.js";
import { cloneJson } from "./util.js";

// The constants themselves live in storeConstants.js; see there.
export * from "./storeConstants.js";

// --- Country reference resolution (mirrors server/libraryStore.js) ---
// Migrated worlds use the polityOverrides KEY as stable lineage identity. The
// visible/current name may change without re-keying ownership or presentation maps.
// Legacy codes and aliases still resolve back onto one unambiguous stable key.
export { COUNTRY_NAME_REGISTRY };

export const resolveOwnerRef = (value, world) => {
  const raw = String(value ?? "").trim();
  if (!raw) return raw;

  const lower = raw.toLowerCase();
  const overrides =
    world?.polityOverrides && typeof world.polityOverrides === "object"
      ? world.polityOverrides
      : null;
  const legacyOwnerShape = Number(world?.ownerSchema ?? 1) < 4;

  // Web mode can encounter an un-migrated imported bundle before its store has
  // normalized it. Preserve the old code -> authored/stock NAME interpretation
  // for that shape; stable-lineage semantics begin at ownerSchema 4.
  if (legacyOwnerShape) {
    const verbatimPolity = overrides?.[raw];
    if (verbatimPolity?.verbatim) {
      return String(verbatimPolity.name ?? raw).trim() || raw;
    }
    if (overrides) {
      for (const [key, polity] of Object.entries(overrides)) {
        const name = String(polity?.name ?? key).trim();
        if (name === raw) continue;
        if (name.toLowerCase() === lower) return name;
        if (
          Array.isArray(polity?.aliases) &&
          polity.aliases.some(
            (alias) => String(alias ?? "").trim().toLowerCase() === lower,
          )
        ) {
          return name;
        }
        if (key === raw) return name;
      }
    }
    return COUNTRY_NAME_REGISTRY[raw.toUpperCase()] || raw;
  }

  if (overrides) {
    // Mirrors server/libraryStore.js: polityOverrides keys are stable campaign
    // lineage IDs. record.name is presentation state and may change mid-game.
    if (Object.prototype.hasOwnProperty.call(overrides, raw)) return raw;

    const exactMatches = [];
    for (const [key, polity] of Object.entries(overrides)) {
      const tokens = [
        key,
        polity?.code,
        polity?.name,
        ...(Array.isArray(polity?.aliases) ? polity.aliases : []),
      ]
        .map((entry) => String(entry ?? "").trim().toLowerCase())
        .filter(Boolean);
      if (tokens.includes(lower)) exactMatches.push(key);
    }
    if (exactMatches.length === 1) return exactMatches[0];
    if (exactMatches.length > 1) return raw;

    const rawUpper = raw.toUpperCase();
    const stockCodes = new Set();
    if (COUNTRY_NAME_REGISTRY[rawUpper]) stockCodes.add(rawUpper);
    for (const [code, name] of Object.entries(COUNTRY_NAME_REGISTRY)) {
      if (String(name ?? "").trim().toLowerCase() === lower) {
        stockCodes.add(code.toUpperCase());
      }
    }

    if (stockCodes.size > 0) {
      const mapRefMatches = [];
      for (const [key, polity] of Object.entries(overrides)) {
        const refs = Array.isArray(polity?.mapRefs?.gadm0)
          ? polity.mapRefs.gadm0
              .map((entry) => String(entry ?? "").trim().toUpperCase())
              .filter(Boolean)
          : [];
        if (refs.some((code) => stockCodes.has(code))) mapRefMatches.push(key);
      }
      if (mapRefMatches.length === 1) return mapRefMatches[0];
      if (mapRefMatches.length > 1) return raw;
    }
  }

  const known = COUNTRY_NAME_REGISTRY[raw.toUpperCase()];
  if (known) return known;
  return raw;
};

export const canonicalizeWorldCountryRefs = (world) => {
  if (!world || typeof world !== "object" || Array.isArray(world)) return world;
  if (needsOwnerMigration(world)) return world;
  const next = { ...world };

  const canonicalizeClaimants = (raw) => {
    const source = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object"
        ? Object.keys(raw).filter((key) => raw[key])
        : [];
    return [...new Set(source.map((entry) => resolveOwnerRef(entry, world)).filter(Boolean))];
  };

  if (next.regionOwnershipOverrides && typeof next.regionOwnershipOverrides === "object") {
    next.regionOwnershipOverrides = Object.fromEntries(
      Object.entries(next.regionOwnershipOverrides).map(([regionId, owner]) => [regionId, resolveOwnerRef(owner, world)]),
    );
  }
  if (next.regionSovereigntyOverrides && typeof next.regionSovereigntyOverrides === "object") {
    next.regionSovereigntyOverrides = Object.fromEntries(
      Object.entries(next.regionSovereigntyOverrides).map(([regionId, owner]) => [regionId, resolveOwnerRef(owner, world)]),
    );
  }
  if (next.regionClaimants && typeof next.regionClaimants === "object") {
    next.regionClaimants = Object.fromEntries(
      Object.entries(next.regionClaimants)
        .map(([regionId, claimants]) => [regionId, canonicalizeClaimants(claimants)])
        .filter(([, claimants]) => claimants.length > 0),
    );
  }
  if (Array.isArray(next.ownerCodes)) {
    next.ownerCodes = [...new Set(next.ownerCodes.map((entry) => resolveOwnerRef(entry, world)))];
  }
  if (next.polityOverrides && typeof next.polityOverrides === "object") {
    // Keep the stable lineage key even when the visible/current name changes.
    next.polityOverrides = Object.fromEntries(
      Object.entries(next.polityOverrides).map(([key, polity]) => {
        const stableKey = resolveOwnerRef(key, world) || String(key ?? "").trim();
        if (!polity || typeof polity !== "object") return [stableKey, polity];
        const { code, ...rest } = polity;
        const displayName = String(polity.name ?? stableKey).trim() || stableKey;
        return [stableKey, { ...rest, name: displayName }];
      }),
    );
  }
  if (Array.isArray(next.units)) {
    next.units = next.units.map((unit) =>
      unit && typeof unit === "object" && unit.ownerCode
        ? { ...unit, ownerCode: resolveOwnerRef(unit.ownerCode, world) }
        : unit,
    );
  }
  if (next.countryTags && typeof next.countryTags === "object" && !Array.isArray(next.countryTags)) {
    next.countryTags = Object.fromEntries(
      Object.entries(next.countryTags).map(([key, value]) => [resolveOwnerRef(key, world), value]),
    );
  }
  if (next.internationalReputation && typeof next.internationalReputation === "object" && !Array.isArray(next.internationalReputation)) {
    next.internationalReputation = Object.fromEntries(
      Object.entries(next.internationalReputation).map(([key, value]) => [resolveOwnerRef(key, world), value]),
    );
  }
  return next;
};

export const canonicalizeColorKeys = (colors, world) => {
  if (!colors || typeof colors !== "object" || Array.isArray(colors)) return colors;
  return Object.fromEntries(Object.entries(colors).map(([key, value]) => [resolveOwnerRef(key, world), value]));
};

// `world` is REQUIRED so aliases/current names/legacy codes resolve back to the
// stable player polity key.
export const canonicalizeGameCountry = (game, world) => {
  if (!game || typeof game !== "object" || Array.isArray(game) || !game.country) return game;
  return { ...game, country: resolveOwnerRef(game.country, world) };
};

// --- Meta readers (server/libraryStore.js:451-519), applied to a stored raw meta ---
export const readStoredImageContentType = (value) =>
  typeof value === "string" && SUPPORTED_IMAGE_CONTENT_TYPES.has(value.trim().toLowerCase())
    ? value.trim().toLowerCase()
    : null;

// Hub provenance: the post a scenario was downloaded from (the exact bundle URL
// imported, and whether it was edited since), the player's own post, what the
// player unlinked the scenario from for good, and the suggestions reviewed.
// Shared with the desktop store, so the two never differ.
export {
  fetchableHubOrigin,
  hubLinksAfterWrite,
  hubOriginForUpdate,
  normalizeHubOrigin,
  normalizeHubPublished,
  normalizeHubReviews,
  normalizeHubUnlinked,
  pickScenarioBookkeeping,
};

export const normalizePlayCount = (raw) => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
};

export const readScenarioMeta = (scenarioId, raw = {}) => {
  const name = String(raw?.name ?? "").trim() || DEFAULT_SCENARIO_META.name;
  const subtitle = String(raw?.subtitle ?? "").trim() || DEFAULT_SCENARIO_META.subtitle;
  const description = String(raw?.description ?? "").trim() || subtitle || DEFAULT_SCENARIO_META.description;
  return {
    accentColor: accentOrDefault(raw?.accentColor, DEFAULT_SCENARIO_META.accentColor),
    coverImageContentType: readStoredImageContentType(raw?.coverImageContentType),
    countryNameOverrides: raw?.countryNameOverrides && typeof raw.countryNameOverrides === "object" ? raw.countryNameOverrides : {},
    createdAt: raw?.createdAt ?? nowIso(),
    description,
    eyebrow: String(raw?.eyebrow ?? "").trim() || DEFAULT_SCENARIO_META.eyebrow,
    features: normalizeFeatureSettings(raw?.features),
    heroSubtitle: String(raw?.heroSubtitle ?? "").trim() || description,
    heroTitle: String(raw?.heroTitle ?? "").trim() || name,
    hubOrigin: normalizeHubOrigin(raw?.hubOrigin),
    hubPublished: normalizeHubPublished(raw?.hubPublished),
    hubReviews: normalizeHubReviews(raw?.hubReviews),
    // Server twin: put away by the player. Only there while it is.
    ...(raw?.archived === true ? { archived: true } : {}),
    hubUnlinked: normalizeHubUnlinked(raw?.hubUnlinked),
    id: scenarioId,
    ...missingBasemapField(raw?.missingBasemap),
    // Server twin: the hub tracks the scenario plays, by situation
    // (server/scenarioMusic.js). Only there while it names one.
    ...scenarioMusicField(raw?.music),
    // Server twin: its own text in other languages (server/scenarioLanguages.js),
    // never in a listing.
    ...scenarioLanguagesField(raw?.languages),
    name,
    playCount: normalizePlayCount(raw?.playCount),
    subtitle,
    updatedAt: raw?.updatedAt ?? nowIso(),
  };
};

// Only there while a community basemap is missing (server/hubProvenance.js);
// mirrors server/libraryStore.js.
export const missingBasemapField = (raw) => {
  const missingBasemap = normalizeMissingBasemap(raw);
  return missingBasemap ? { missingBasemap } : {};
};

// A scenario's music as its details and its bundle carry it, shared with the
// desktop store so the two never differ.
export { scenarioMusicField };
// And its language packs.
export { scenarioLanguagesField };

export const readGameMeta = (gameId, raw = {}) => {
  const name = String(raw?.name ?? "").trim() || DEFAULT_GAME_META.name;
  const subtitle = String(raw?.subtitle ?? "").trim() || DEFAULT_GAME_META.subtitle;
  const description = String(raw?.description ?? "").trim() || subtitle || DEFAULT_GAME_META.description;
  return {
    accentColor: accentOrDefault(raw?.accentColor, DEFAULT_GAME_META.accentColor),
    // Server twin: hidden from the library, intact in storage. Read here or the
    // catalog never shows it, and every later meta write (which starts from
    // this) would unarchive the game.
    archived: raw?.archived === true,
    coverImageContentType: readStoredImageContentType(raw?.coverImageContentType),
    createdAt: raw?.createdAt ?? nowIso(),
    description,
    eyebrow: String(raw?.eyebrow ?? "").trim() || DEFAULT_GAME_META.eyebrow,
    features: normalizeFeatureOverrides(raw?.features),
    heroSubtitle: String(raw?.heroSubtitle ?? "").trim() || description,
    heroTitle: String(raw?.heroTitle ?? "").trim() || name,
    id: gameId,
    // Server twin: server/libraryStore.js readGameMeta. What the sender called
    // the scenario, and where they believed it could still be fetched — read
    // when this browser opens a game whose map it does not hold.
    importedScenarioName: String(raw?.importedScenarioName ?? "").trim() || null,
    importedScenarioOrigin: normalizeHubOrigin(raw?.importedScenarioOrigin),
    // Server twin: when this game arrived, used by the Last Played row.
    importedAt: String(raw?.importedAt ?? "").trim() || null,
    lastPlayedAt: String(raw?.lastPlayedAt ?? "").trim() || null,
    name,
    playCount: normalizePlayCount(raw?.playCount),
    scenarioId: String(raw?.scenarioId ?? "").trim() || DEFAULT_SCENARIO_ID,
    subtitle,
    updatedAt: raw?.updatedAt ?? nowIso(),
  };
};

// --- Seed builders + snapshot detection (server/libraryStore.js:597-673) ---
const normStr = (value) => (typeof value === "string" ? value.trim() : value ? String(value).trim() : "");

export const scenarioLooksLikeRuntimeSnapshot = ({ actions, chat, world }) => {
  const hasResolvedActions = Array.isArray(actions)
    ? actions.some((entry) => normStr(entry?.status).toLowerCase() === "resolved") : false;
  const hasChatTranscript = Array.isArray(chat)
    ? chat.some((entry) => Array.isArray(entry?.messages) && entry.messages.length > 0) : false;
  const hasTimelineProgress =
    Boolean(normStr(world?.lastJumpMode)) || Boolean(normStr(world?.lastJumpSummary)) ||
    Boolean(normStr(world?.lastJumpTargetDate)) || (Array.isArray(world?.simulationHistory) && world.simulationHistory.length > 0);
  return hasResolvedActions || hasChatTranscript || hasTimelineProgress;
};

export const buildFreshGameSeedFromScenario = ({ baseGame, scenarioGame }) => {
  const baseStartDate = normStr(baseGame?.startDate);
  const baseGameDate = normStr(baseGame?.gameDate);
  const scenarioStartDate = normStr(scenarioGame?.startDate);
  const scenarioGameDate = normStr(scenarioGame?.gameDate);
  const hasCustomStartDate = Boolean(scenarioStartDate) && scenarioStartDate !== baseStartDate;
  const hasCustomGameDate = Boolean(scenarioGameDate) && scenarioGameDate !== baseGameDate;
  const nextStartDate = (hasCustomStartDate ? scenarioStartDate : "") || (hasCustomGameDate ? scenarioGameDate : "")
    || scenarioStartDate || baseStartDate || BUILT_IN_SCENARIO_DEFAULT_DATE;
  const nextGameDate = (hasCustomGameDate ? scenarioGameDate : "") || (hasCustomStartDate ? scenarioStartDate : "")
    || baseGameDate || nextStartDate || BUILT_IN_SCENARIO_DEFAULT_DATE;
  return {
    ...cloneJson(baseGame ?? {}),
    ...(normStr(scenarioGame?.country) ? { country: normStr(scenarioGame.country) } : {}),
    ...(normStr(scenarioGame?.difficulty) ? { difficulty: normStr(scenarioGame.difficulty) } : {}),
    ...(normStr(scenarioGame?.language) ? { language: normStr(scenarioGame.language) } : {}),
    ...(nextStartDate ? { startDate: nextStartDate } : {}),
    ...(nextGameDate ? { gameDate: nextGameDate } : {}),
    round: 1,
  };
};

export const buildFreshWorldSeedFromScenario = ({ baseWorld, scenarioWorld }) => {
  const nextWorld = cloneJson(blankScenarioWorld(baseWorld));
  // A fallback map may be reused; another scenario's opening cash may not.
  if (!Object.hasOwn(scenarioWorld ?? {}, "nationalTreasury")) delete nextWorld.nationalTreasury;
  if (!Object.hasOwn(scenarioWorld ?? {}, "startingStatBaselines")) delete nextWorld.startingStatBaselines;
  for (const key of TEMPLATE_WORLD_OVERRIDE_KEYS) {
    if (!(key in (scenarioWorld ?? {}))) continue;
    nextWorld[key] = cloneJson(scenarioWorld[key]);
  }
  return nextWorld;
};

// Served world always carries customRegions:true (server normalizeRuntimeWorld:1786).
export const normalizeRuntimeWorld = (assetKey, data, scenarioCustomGeometry) => {
  if (assetKey !== "world" || !data || typeof data !== "object" || Array.isArray(data)) return data;
  const normalized = data.customRegions ? data : { ...data, customRegions: true };
  return normalized.customGeometry == null && scenarioCustomGeometry != null
    ? { ...normalized, customGeometry: Boolean(scenarioCustomGeometry) }
    : normalized;
};

// server normalizeId (:316) — no length cap for scenario/game ids, and the game's
// one rule for an id made from a name (server/nameId.js).
export const normalizeId = (rawValue, prefix) => {
  const value = nameId(rawValue, (name) => String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""));
  return value || `${prefix}-${Date.now().toString(36)}`;
};

export const nowIso = () => new Date().toISOString();

// resolveOrderedIds (server :919): keep manifest order for ids that exist, append
// existing ids not in the manifest, unshift defaultId if it exists.
export const resolveOrderedIds = (manifestOrder, existingIds, defaultId) => {
  const existing = existingIds instanceof Set ? existingIds : new Set(existingIds);
  const known = new Set(manifestOrder ?? []);
  const ordered = [];
  for (const entry of manifestOrder ?? []) {
    if (existing.has(entry)) ordered.push(entry);
  }
  for (const entry of existing) {
    if (!known.has(entry)) ordered.push(entry);
  }
  if (existing.has(defaultId) && !ordered.includes(defaultId)) ordered.unshift(defaultId);
  return ordered;
};
