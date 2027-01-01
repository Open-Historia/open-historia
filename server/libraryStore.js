/*! Open Historia — portions (regions.geojson scenario asset + custom-map seeding) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import fs from "fs";
import { writeFileAtomic } from "./fsAtomic.js";
import { scenarioFilesFingerprint } from "./scenarioFingerprint.js";
import { normalizeFeatureOverrides, normalizeFeatureSettings } from "./gameFeatures.js";
import { assertEconomicDisplayCurrencyChoice } from "./economicDisplayCurrency.js";
import { applyReviewedScenarioDiplomacy, assertScenarioDiplomaticHistoryPatch } from "./scenarioDiplomacyReview.js";
import { assertFreshScenarioTreasurySeed } from "./scenarioTreasurySeed.js";
import { blankScenarioWorld, hasEarlierScenarioDiplomacy } from "./blankScenarioWorld.js";
import { assertCustomStatsAsset, seedCustomStatGrowth } from "./statIndexDefinitions.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import {assertScenarioBaselineDefinition,assertScenarioBundleBaselines,bundleStatsDefinition} from "./scenarioStatBaselines.js";
import { assertTreasuryIntakeReview } from "./treasuryIntakeReview.js";
import { assertExpectedRuntimeWorldGame } from "./runtimeWorldWriteGuard.js";
import { actorTransitionSidecars, assertActorTransitionRequest, assertRuntimeActorWrite, assertControlSession, assertUnchangedControl, assertTransitionBase, TRANSITION_BASE_KEYS } from "./runtimeActorTransition.js";
import { createHash } from "node:crypto";
import { applyFlagChoice, flagChoiceJournal, isFlagChoice } from "./runtimeFlagChoice.js";
import { applyUnitOrderCommit, isUnitOrderCommit, validateUnitOrderJournal } from "./runtimeUnitOrder.js";
import { standInOf } from "./sharedGameStandIn.js";
import { layOutScenarioBundle } from "./mapProjection.js";
import path from "path";
import url from "url";
import { resolveChildPath as resolveWithinDirectory } from "./security.js";
import {
  inheritedMapRefsOf,
  migrateOwnerRecord,
  needsMigration as needsOwnerMigration,
} from "./ownerMigration.js";
import { commonNameRenames, migrateToCommonNames, needsCommonNames, scenarioPredatesCommonNames } from "./commonNames.js";
import { needsShippedFigures, shippedFiguresOf, takeShippedFigures } from "./shippedFigures.js";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");
const DIST_DIR = path.join(PROJECT_ROOT, "dist");
const PUBLIC_DIR = path.join(PROJECT_ROOT, "public");
import { DATA_DIR as SERVER_DATA_DIR } from "./dataDir.js";
import { coarsenFeatureCollection } from "./coarseGeometry.js";
import { nameId } from "./nameId.js";
import {
  createTiledBasemap,
  findBasemapMetaByHash,
  getBasemapPayload,
  incomingArchivePath,
  setTiledBasemapFallback,
} from "./basemapStore.js";
import {
  fetchableHubOrigin,
  hubLinksAfterWrite,
  hubOriginForUpdate,
  importedGameScenarioId,
  missingBasemapOfBundle,
  normalizeHubOrigin,
  normalizeHubPublished,
  normalizeHubReviews,
  normalizeHubUnlinked,
  normalizeMissingBasemap,
  pickScenarioBookkeeping,
} from "./hubProvenance.js";
import { StoreError } from "./storeError.js";
import {
  planRestorePointChange, planRestorePointSlots, publicRestorePointIndex, readRestorePointChange, restorePointEntryIsOld, restorePointIndexEntry,
} from "./restorePoints.js";
import { scenarioMusicField } from "./scenarioMusic.js";
import { scenarioLanguagePack, scenarioLanguagesField, withoutScenarioLanguages } from "./scenarioLanguages.js";
import { musicTracksDropped, usedMusicTrackIds } from "./keptMusic.js";
import { musicLibraryUsage, sweepMusicLibrary } from "./musicLibrary.js";
const SCENARIOS_DIR = path.join(SERVER_DATA_DIR, "scenarios");
const GAMES_DIR = path.join(SERVER_DATA_DIR, "games");
const SCENARIO_MANIFEST_PATH = path.join(SERVER_DATA_DIR, "scenario-manifest.json");
const GAME_MANIFEST_PATH = path.join(SERVER_DATA_DIR, "game-manifest.json");

// Stock map archives normally sit in the checkout's public/assets. A PACKAGED
// desktop build ships them nowhere — they are ~200MB and are downloaded after
// install into a writable folder — so OH_ASSETS_DIR points here instead. Same
// reasoning as OH_DATA_DIR in dataDir.js: the app bundle itself is read-only.
const PMTILES_ASSETS_DIR = process.env.OH_ASSETS_DIR
  ? path.resolve(process.env.OH_ASSETS_DIR)
  : path.join(PUBLIC_DIR, "assets");
// The same folder, for server.js to serve at /assets: the world's cities and the
// editor's seed world are in it, and on a packaged build nowhere else.
export const MAP_ASSETS_DIR = PMTILES_ASSETS_DIR;

const DEFAULT_SCENARIO_ID = "default";
const DEFAULT_GAME_ID = "default";

// ---------------------------------------------------------------------------
// The built-in scenario ("Modern Day") ships INSIDE the app as a seed directory
// and is copied into the writable data dir: on a true first run, and again
// whenever the packaged seed carries a newer map than the install has (the
// world.json `builtInMap` stamp). server/data is runtime state only.
//
// Its map is a hand-drawn world with its own cities, not the stock GADM world.
// The GADM world lives on as the STOCK geometry that every scenario without a
// map of its own renders on — the hub's re-ownership presets key their
// ownership by GADM ids — downloaded by scripts/fetch-map-assets.mjs to
// server/data/stock/regions.geojson.
// ---------------------------------------------------------------------------
const BUILT_IN_SEED_DIR = process.env.OH_BUILT_IN_SEED_DIR ? path.resolve(process.env.OH_BUILT_IN_SEED_DIR) : path.join(PROJECT_ROOT, "server", "seed", "default");
const STOCK_DIR = path.join(SERVER_DATA_DIR, "stock");
const STOCK_REGIONS_PATH = path.join(STOCK_DIR, "regions.geojson");
const MAP_ASSETS_MANIFEST = path.join(PROJECT_ROOT, "scripts", "map-assets.json");
// Everything the seed contributes to the install's copy of the scenario.
// prompts.json is deliberately NOT here: a packaged install never had one and
// runs on the code's current defaults, which is what a new game should get.
const BUILT_IN_SEED_FILES = [
  "scenario.json",
  "world.json",
  "game.json",
  "colors.json",
  "cover-image.bin",
  "regions.geojson",
  "cities.geojson",
  "storage/actions.json",
  "storage/advisor.json",
  "storage/chat.json",
  "storage/events.json",
];
// Files an older copy of the scenario can carry that the seed does not. They
// go when the scenario is reset to the seed, or the old map would bleed through.
const BUILT_IN_RESET_STALE_FILES = [
  "flags.json",
  "tags.json",
  "stats.json",
  "background.json",
  "regions.coarse.geojson",
  "regions.coarse.geojson.stamp",
];
// Where a built-in the player edited is kept when the seed's content changes
// on the same map (see refreshBuiltInContent).
const EDITED_BUILT_IN_SCENARIO_ID = "modern-day-edited";
// Where the campaigns started on an older built-in map are moved to.
const CLASSIC_SCENARIO_ID = "modern-day-classic";

// ---------------------------------------------------------------------------
// Owner references use a STABLE polity lineage key once a record is migrated.
// The visible polity name may change mid-campaign; that display change must not
// re-key ownership, colors, flags, chats, or the played country.
//
// Legacy GADM codes and historical/current aliases still resolve, but only onto
// one unambiguous stable key. Stock names remain the fallback for ordinary worlds
// with no declared polity bridge.
// ---------------------------------------------------------------------------
const COUNTRY_NAMES_PATH = path.join(__dirname, "country-names.json");

const loadCountryNameRegistry = () => {
  try {
    const parsed = JSON.parse(fs.readFileSync(COUNTRY_NAMES_PATH, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

const COUNTRY_NAME_REGISTRY = loadCountryNameRegistry(); // code -> name

// Resolve one author-supplied country reference — a name, a polity alias, or a
// legacy GADM code — to the canonical NAME. `world` extends the lookup with the
// scenario's own polities.
const resolveOwnerRef = (value, world) => {
  const raw = String(value ?? "").trim();
  if (!raw) return raw;

  const lower = raw.toLowerCase();
  const overrides =
    world?.polityOverrides && typeof world.polityOverrides === "object"
      ? world.polityOverrides
      : null;

  // Legacy/code-keyed records still need the old code -> authored/stock NAME
  // interpretation until ownerMigration gets its one shot. Do not treat their raw
  // polity keys as stable lineages yet or ROM/SOV/etc. would get pinned as codes.
  if (needsOwnerMigration(world)) {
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
    // Phase 5 identity rule: the polityOverrides KEY is the stable campaign
    // lineage. A rename changes record.name; it must never silently re-key every
    // owner reference at the persistence boundary.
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
    if (exactMatches.length > 1) return raw; // ambiguity is not permission to guess

    // Stock GADM/ISO identity is provenance, not political identity. An explicit
    // mapRefs bridge may still tell us which stable polity owns that stock token.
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
  if (known) return known; // ordinary stock polity with no declared lineage bridge

  return raw; // custom polity/name already is its own identifier
};

// Resolve every country reference inside a world payload, in place-safe copies.
// Region ids are untouched; only OWNER references translate.
//
// A LEGACY world is returned untouched. This looks like a hole and is the opposite:
// canonicalizing a code-keyed world rekeys polityOverrides from {"ROM": {...}} to
// {"Roman Empire": {...}} — which destroys the migration's rule 1, the one that
// exists to catch exactly ROM -> "Roman Empire". Every invented polity then falls
// through to feature consensus and gets named after whatever modern country it
// happens to sit on (Xiongnu -> "Mongolia", Olmec -> "Mexico"), and the
// degenerate-polity guard eats the rest because canonicalization made them
// self-named. Measured on the six published bundles: roman-117 lost 8 of 13
// polities, medieval-1200 lost 26, mongol-1300 lost 32.
//
// The migration IS the canonicaliser for that shape, and it has strictly more
// context — the scenario's countryNameOverrides and its regions. Leave the world
// alone and let it run.
const canonicalizeWorldCountryRefs = (world) => {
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
      Object.entries(next.regionOwnershipOverrides).map(([regionId, owner]) => [
        regionId,
        resolveOwnerRef(owner, world),
      ]),
    );
  }

  if (next.regionSovereigntyOverrides && typeof next.regionSovereigntyOverrides === "object") {
    next.regionSovereigntyOverrides = Object.fromEntries(
      Object.entries(next.regionSovereigntyOverrides).map(([regionId, owner]) => [
        regionId,
        resolveOwnerRef(owner, world),
      ]),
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
    // Stable key != display name. The owner migration established these keys once;
    // runtime writes must preserve them forever after. Re-keying this object by
    // polity.name is exactly how "Austrian Empire" became a brand-new
    // "Austria-Hungary" lineage and detached its chats/flag.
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

// Owner-keyed presentation maps (colors, etc.) resolve onto the stable lineage.
const canonicalizeColorKeys = (colors, world) => {
  if (!colors || typeof colors !== "object" || Array.isArray(colors)) return colors;
  return Object.fromEntries(
    Object.entries(colors).map(([key, value]) => [resolveOwnerRef(key, world), value]),
  );
};

// The played country is stable lineage identity too. `world` is REQUIRED so an
// alias/current display name or legacy code resolves back to that key.
const canonicalizeGameCountry = (game, world) => {
  if (!game || typeof game !== "object" || Array.isArray(game) || !game.country) return game;
  return { ...game, country: resolveOwnerRef(game.country, world) };
};
const BUILT_IN_SCENARIO_DEFAULT_DATE = "2016-01-01";
// Bundles are files strangers swap, so the schema string is a compatibility gate
// and the ONLY one: `version` below is written and read by nobody, on either side.
//
// It changes with the owner rename because a name-keyed bundle is not safely
// readable by an older build. An old build validates the schema string, sees a
// familiar one, accepts the file, and then runs its own canonicaliser, which
// resolves names DOWN to codes — "Roman Empire" is not a code it knows, so it
// becomes its own identifier, matches no colour and no region, and the player owns
// nothing. Rejecting on an unfamiliar schema turns that into "Unsupported scenario
// bundle", which is a sentence someone can act on.
//
// The name every export is written with. Files written before 2026-09-29 carry
// the project's earlier name in the same place; this build reads them too, so
// nothing anyone already holds stops importing, and whatever it exports again
// says this name. A build from before then knows only the earlier name and
// refuses a file written now: its player updates to open it.
const SCENARIO_BUNDLE_SCHEMA = "open-historia-scenario-bundle/2";
// Every schema this build can READ: format 2 (owner names) and the unversioned
// format 1 (codes — the bundles on the community release and everything shared
// before the owner rename: they arrive unmarked and the migration names them on
// first read), under this name or an earlier one. Nothing newer: a format this
// build does not know is refused rather than misread.
const SCENARIO_BUNDLE_SCHEMA_PATTERN = /^[a-z][a-z0-9-]*-scenario-bundle(?:\/2)?$/;
const isScenarioBundleSchema = (schema) => typeof schema === "string" && SCENARIO_BUNDLE_SCHEMA_PATTERN.test(schema);
const SCENARIO_BUNDLE_VERSION = 2;

// The accent a scenario or game wears in the library. The app's old default was
// a purple; it is retired, and anything still carrying it reads as the new one
// (accentOrDefault below), so an install made before the change does not keep a
// colour the app no longer uses anywhere.
export const RETIRED_ACCENT_COLOR = "#7c3aed";
const accentOrDefault = (raw, fallback) => {
  const value = String(raw ?? "").trim();
  return !value || value.toLowerCase() === RETIRED_ACCENT_COLOR ? fallback : value;
};

const DEFAULT_SCENARIO_META = {
  accentColor: "#2bc1f3",
  description: "Server-backed base scenario",
  eyebrow: "Scenario",
  heroSubtitle: "Editable server-backed scenario template.",
  heroTitle: "Modern Day",
  name: "Modern Day",
  subtitle: "Base template",
};

const DEFAULT_GAME_META = {
  accentColor: "#2bc1f3",
  description: "Active playable game",
  eyebrow: "Game",
  heroSubtitle: "Playable campaign session",
  heroTitle: "Modern Day",
  name: "Modern Day Session",
  scenarioId: DEFAULT_SCENARIO_ID,
  subtitle: "Current campaign",
};

const STORAGE_JSON_ASSET_FILES = {
  actions: "storage/actions.json",
  advisor: "storage/advisor.json",
  chat: "storage/chat.json",
  events: "storage/events.json",
};

const CORE_JSON_ASSET_FILES = {
  game: "game.json",
  prompts: "prompts.json",
  world: "world.json",
};

const JSON_ASSET_FILES = {
  ...STORAGE_JSON_ASSET_FILES,
  ...CORE_JSON_ASSET_FILES,
};

const OPTIONAL_JSON_ASSET_FILES = {
  colors: "colors.json",
  // Scenario-authored institution emblems live outside world.json so image
  // payloads do not ride the frequently-read canonical world document.
  institutionLogos: "institution-logos.json",
  // Author-set country flags: owner code -> PNG data URL, written by the map editor.
  // A JSON asset rather than a field on world.json, deliberately: world is re-read
  // every 5s by the running game, and a few hundred flags is megabytes that would
  // ride every poll. Like colors, this is fetched only when the scenario changes.
  flags: "flags.json",
  // Author-set country tags: owner code -> string[] ("socialist", "anti-nato"…).
  // A JSON asset for the same reason as flags: static author data that world.json's
  // 5s poll has no business carrying. These are the starting tags — the AI's own
  // changes accumulate in world.countryTags and are merged over these on read.
  tags: "tags.json",
  // Scenario-defined National Stats sheet used by the persistent Stats system.
  stats: "stats.json",
};

// Roll-back restore points, captured client-side each turn (see the "Roll back
// turn" cheat). A per-game runtime asset kept deliberately OUT of JSON_ASSET_FILES
// so it is never copied into new games, embedded in scenario exports, or dragged
// into the polled details bundle — a snapshot list holds full prior state and can
// be large. Read/written only through the /api/runtime/json/snapshots endpoint.
// Kept one file each under RESTORE_POINT_DIR (see storeRestorePoints); the
// single snapshots.json is where an older install kept them all, read and moved
// on first use.
const RUNTIME_ONLY_JSON_ASSET_FILES = {
  snapshots: "storage/snapshots.json",
  // The restore points' order and id/round/dates, no state. The undo counter
  // polled the real archive per turn, parsing 8+ MB for a length.
  snapshotsIndex: "storage/snapshots-index.json",
  // What the player's spies have intercepted, keyed by target polity. Its own
  // file on purpose: it is refreshed AFTER a jump's world write lands, and a
  // second writer on world.json would race it.
  intercepts: "storage/intercepts.json",
  // A shared game's session (src/multiplayer/host/sessionRecord.js): who plays
  // which country, on which device, and the round, so the game can be shared
  // again another day. Written by the host's engine window only; never part of
  // an export, and a copy of the game is a new campaign it does not apply to.
  shared: "storage/shared.json",
  // What the game's achievements have seen and are waiting for (src/runtime/achievements/
  // runtime.js): each program's variables, progress and waiting scripts, and the mark of a
  // game whose world was changed by the cheats. Its own file so no turn writer can
  // overwrite it from an older copy, and kept out of the restore points: undoing a turn
  // never takes back what the achievements saw, nor the mark.
  achievements: "storage/achievements.json",
};
const RESTORE_POINT_DIR = "storage/snapshots";

const TURN_COMMIT_ASSET_KEYS = ["actions", "chat", "events", "game", "colors", "world"];
const TURN_COMMIT_JOURNAL_FILE = "storage/turn-commit-journal.json";


const PMTILES_ASSET_FILES = {
  cities: "cities.pmtiles",
  countries: "countries.pmtiles",
  regions: "regions.pmtiles",
  // The first cut of scenario relief shipped its tiles here, inside the scenario.
  // Kept only so such a scenario can still be imported: migrateEmbeddedTerrain
  // moves the archive into the Basemap library at once, and nothing exports or
  // serves it from here (docs/adr/0005-tiled-basemaps-stream-to-disk.md).
  terrain: "terrain.pmtiles",
};

// Custom geometry authored in the map editor. Stored per-scenario (static map
// data, like the pmtiles), served to the runtime as JSON, and rendered by the
// game as a GeoJSON region layer when world.customRegions is set. Scenarios
// without it fall back to the stock pmtiles rendering (full backward-compat).
const SCENARIO_GEOJSON_ASSET_FILES = {
  regionsGeojson: "regions.geojson",
  // Era-accurate custom cities (points). When world.customCities is set the game
  // renders these instead of the modern cities.pmtiles labels.
  citiesGeojson: "cities.geojson",
  // A custom map background uploaded in the editor (an image placed by extent, or
  // a vector overlay). Small descriptor lives in world.background; this holds the
  // heavy payload ({ dataUrl } for images, { geojson } for vector) so world.json
  // stays light for the 5s poll. Loaded once by the game when world.background is set.
  backgroundData: "background.json",
  // The scenario's other basemaps of its own (world.ownBasemaps), which players
  // may switch to: { [id]: { dataUrl } | { geojson } }. Apart from
  // backgroundData so a hub reference or a zip that lifts out the main basemap
  // leaves them as they are.
  ownBasemapsData: "own-basemaps.json",
};

const EMPTY_FEATURE_COLLECTION = { type: "FeatureCollection", features: [] };

const COVER_IMAGE_ASSET_KEY = "cover";

const SCENARIO_IMAGE_ASSET_FILES = {
  [COVER_IMAGE_ASSET_KEY]: "cover-image.bin",
};

const GAME_IMAGE_ASSET_FILES = {
  [COVER_IMAGE_ASSET_KEY]: "cover-image.bin",
};

const UPLOADABLE_SCENARIO_ASSET_FILES = {
  ...SCENARIO_IMAGE_ASSET_FILES,
  ...OPTIONAL_JSON_ASSET_FILES,
  ...PMTILES_ASSET_FILES,
  ...SCENARIO_GEOJSON_ASSET_FILES,
};

const UPLOADABLE_GAME_ASSET_FILES = {
  ...GAME_IMAGE_ASSET_FILES,
};

const JSON_ASSET_DEFAULTS = {
  actions: [],
  advisor: [],
  chat: [],
  colors: {},
  institutionLogos: {},
  events: [],
  game: {},
  prompts: {},
  stats: {},
  world: {},
  snapshots: [],
  snapshotsIndex: { entries: [] },
  intercepts: {},
  shared: {},
  achievements: {},
};

// The world keys a fresh game inherits from its scenario. MIRRORED in
// src/runtime/web/storeConstants.js — the two stores cannot share code (Node with a
// filesystem vs a browser with an object store), so gameBundleParity.test.js holds
// them to the same list. A key on one side only is silent: the game simply stops
// carrying that piece of its scenario on one platform.
const TEMPLATE_WORLD_OVERRIDE_KEYS = [
  "allowedUnitTypes",
  "author",
  "background",
  "basemap",
  // The maps players may switch to (runtime/basemapPick.js).
  "allowedBasemaps",
  "ownBasemaps",
  "canonModelVersion",
  "canonContext",
  // Explicit scenario Projects funding basis. Non-monetary scenarios need no
  // modern GDP metric and do not invent a cash ledger.
  "projectFundingMode",
  // Explicit cash opening is inherited only with the fresh-game guard below.
  "nationalTreasury",
  "customCities",
  "customGeometry",
  "customRegions",
  "difficulty",
  "language",
  "mapCredit",
  "ownerCodes",
  "polityOverrides",
  "politicalActors",
  "institutions",
  "powerStatus",
  "relations",
  "agreements",
  "units",
  // What the Workshop authors besides the map: structures (markers), puppet
  // states, and groups with the areas they control.
  "markers",
  "puppets",
  "groups",
  "groupAreas",
  // The map's region types (runtime/regionTypes.js), which the game draws.
  "regionTypes",
  "regionClaimants",
  "regionOwnershipOverrides",
  "regionSovereigntyOverrides",
  // A scenario map's own named seas, for placing fleets (placement.js declaredSeas).
  "seas",
  "simulationRules",
  "startingTimelineText",
  "startingStatBaselines",
  // The scenario's pre-history (src/runtime/scenarioPrehistory.js): applied by
  // the game the first time it is opened, then dropped from its world.
  "prehistory",
  // The fronts the scenario begins with (src/runtime/fronts/scenarioFronts.js):
  // built into battlefields the first time the game is opened, then dropped.
  "scenarioFronts",
  // The forces its author placed (src/runtime/startingForces.js): made the
  // forces engine's own the first time the game finds its forces, then dropped.
  "startingForces",
  // How the scenario's wars are fought (src/runtime/warSettings.js).
  "warSettings",
  // Its own unit types (src/runtime/unitTypes.js).
  "unitTypes",
  // Its own achievements (src/runtime/achievements/definitions.js).
  "achievements",
  // What the scenario draws on its map for war (src/runtime/warGeography.js).
  "terrainAreas",
  "fortifications",
  "climateZones",
  "freezingRegions",
];

const COLORS_ASSET_CANDIDATES = [
  path.join(DIST_DIR, "assets", "colors.json"),
  path.join(PUBLIC_DIR, "assets", "colors.json"),
];

const SUPPORTED_IMAGE_CONTENT_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const ensureDirectory = (targetPath) => {
  fs.mkdirSync(targetPath, { recursive: true });
};

const cloneJson = (value) => JSON.parse(JSON.stringify(value));

const normalizeContentType = (value) =>
String(value ?? "")
.split(";")[0]
.trim()
.toLowerCase();

const readStoredImageContentType = (value) => {
  const normalized = normalizeContentType(value);
  return SUPPORTED_IMAGE_CONTENT_TYPES.has(normalized) ? normalized : null;
};

const normalizeImageContentType = (value) => {
  const normalized = normalizeContentType(value);
  if (!SUPPORTED_IMAGE_CONTENT_TYPES.has(normalized)) {
    throw new Error("Unsupported image type. Use PNG, JPEG, WEBP, GIF, or AVIF.");
  }

  return normalized;
};

const readJsonFile = (targetPath, fallback = null) => {
  if (!fs.existsSync(targetPath)) {
    return fallback;
  }

  try {
    return JSON.parse(fs.readFileSync(targetPath, "utf-8"));
  } catch (error) {
    console.error(`Failed to parse JSON file: ${targetPath}`, error);
    return fallback;
  }
};

// Only the small files a person might open and edit by hand are indented. The
// rest — worlds, events, chat, restore points (8-21 MB on a long game), the
// turn journal — are written compact: indenting deeply nested state added a
// large share of whitespace to every write, fsync and parse.
const INDENTED_JSON_FILES = new Set([
  "scenario.json",
  "game-instance.json",
  "scenario-manifest.json",
  "game-manifest.json",
]);

const serializeJsonFile = (targetPath, value) =>
  (INDENTED_JSON_FILES.has(path.basename(targetPath)) ? JSON.stringify(value, null, 2) : JSON.stringify(value));

// Ordinary writes (meta, manifests, edits) replace the file by rename, so a
// crash leaves the old or the new file, never half of one. They are not
// fsynced: some 40 call sites go through here, and a file plus directory sync
// on each stalls the server on slow or scanned disks. Turn commits, which must
// survive power loss, use writeJsonFileAtomic below.
const writeJsonFile = (targetPath, value) => {
  writeFileAtomic(targetPath, serializeJsonFile(targetPath, value), { encoding: "utf-8", fsync: false });
  invalidateCatalogs(targetPath);
};

// Turn commits need crash-safe individual file replacement. A temporary file in
// the same directory followed by rename means each resource is either wholly old
// or wholly new; the transaction journal below makes the six-file generation
// recoverable as one unit if the process dies between renames.
const writeJsonFileAtomic = (targetPath, value) => {
  writeFileAtomic(targetPath, serializeJsonFile(targetPath, value), { encoding: "utf-8", fsync: true });
  invalidateCatalogs(targetPath);
};

// ---- Catalog cache ---------------------------------------------------------
// getGameCatalog/getScenarioCatalog walk EVERY game and scenario directory and
// parse each meta file. Nothing needs that per request, but everything paid for
// it: resolving one runtime asset (the 5s poll for world.json) cost 139 sync
// file ops and ~43ms of blocked event loop, just to learn which game is active.
//
// Cache both, and drop BOTH on any write: a stale catalog is a bug that surfaces
// as "my save vanished". Correctness first — the win is in the reads.
//
// Writes are not rare during play, though — every chat line, order and turn
// commit is one — so a rebuild has to be cheap. The expensive part was each
// game's figures (country, date, round, event and pending-order counts), which
// parse its game.json, actions.json and events.json: every campaign in the
// library, after every write. Those are kept per game (readGameFigures), stamped
// on the three files' size and mtime and forgotten when the store writes into
// that game, so a rebuild re-reads only the game that changed.
let gameCatalogCache = null;
let scenarioCatalogCache = null;
// Degraded summaries for scenarios a game names but the catalog lacks
// (getGameScenarioSummary), rebuilt on the catalogs' schedule.
let missingScenarioSummaryCache = new Map();
const gameFiguresCache = new Map(); // game id -> { stamp, figures }

// `writtenPath`, when a write names one, also forgets the figures of the game
// it lies in.
const invalidateCatalogs = (writtenPath = null) => {
  gameCatalogCache = null;
  scenarioCatalogCache = null;
  missingScenarioSummaryCache = new Map();
  if (writtenPath) {
    const relative = path.relative(GAMES_DIR, writtenPath);
    if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
      gameFiguresCache.delete(relative.split(path.sep)[0]);
    }
  }
};

// A scenario's or a game's id, from what it was asked to be called, by the
// game's one rule for an id made from a name (nameId.js): a Latin name keeps its
// slug, a name in another script is its own hash instead of the hour it was made.
const normalizeId = (rawValue, prefix) => {
  const value = nameId(rawValue, (name) => String(name ?? "")
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, ""));

  return value || `${prefix}-${Date.now().toString(36)}`;
};

const normalizeScenarioId = (rawValue) => normalizeId(rawValue, "scenario");
const normalizeGameId = (rawValue) => normalizeId(rawValue, "game");

const resolveColorsAssetFile = () => {
  for (const candidate of COLORS_ASSET_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
};

const copyFileIfPresent = (sourcePath, targetPath) => {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return false;
  }

  ensureDirectory(path.dirname(targetPath));
  fs.copyFileSync(sourcePath, targetPath);
  return true;
};

const copyJsonFile = (sourcePath, targetPath, fallback) => {
  if (copyFileIfPresent(sourcePath, targetPath)) {
    return;
  }

  writeJsonFile(targetPath, cloneJson(fallback));
};

const removeFileIfPresent = (targetPath) => {
  if (fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { force: true });
  }
};

const getScenarioDirectory = (scenarioId) =>
  resolveWithinDirectory(SCENARIOS_DIR, scenarioId, "scenario id");
const getScenarioMetaPath = (scenarioId) => path.join(getScenarioDirectory(scenarioId), "scenario.json");
const getScenarioJsonPath = (scenarioId, assetKey) =>
path.join(
  getScenarioDirectory(scenarioId),
          JSON_ASSET_FILES[assetKey] ?? OPTIONAL_JSON_ASSET_FILES[assetKey],
);
const getScenarioUploadPath = (scenarioId, assetKey) =>
path.join(getScenarioDirectory(scenarioId), UPLOADABLE_SCENARIO_ASSET_FILES[assetKey]);

const getGameDirectory = (gameId) => resolveWithinDirectory(GAMES_DIR, gameId, "game id");
const getGameMetaPath = (gameId) => path.join(getGameDirectory(gameId), "game-instance.json");
const getGameJsonPath = (gameId, assetKey) =>
path.join(
  getGameDirectory(gameId),
          JSON_ASSET_FILES[assetKey] ?? OPTIONAL_JSON_ASSET_FILES[assetKey] ?? RUNTIME_ONLY_JSON_ASSET_FILES[assetKey],
);
const getGameUploadPath = (gameId, assetKey) =>
path.join(getGameDirectory(gameId), UPLOADABLE_GAME_ASSET_FILES[assetKey]);

const buildScenarioAssetUrl = (scenarioId, assetKey, cacheToken) =>
`/api/scenarios/${encodeURIComponent(scenarioId)}/assets/${encodeURIComponent(assetKey)}?v=${encodeURIComponent(
  cacheToken ?? "",
)}`;

const buildGameAssetUrl = (gameId, assetKey, cacheToken) =>
`/api/games/${encodeURIComponent(gameId)}/assets/${encodeURIComponent(assetKey)}?v=${encodeURIComponent(
  cacheToken ?? "",
)}`;

const getScenarioManifest = () => {
  const manifest = readJsonFile(SCENARIO_MANIFEST_PATH, null);

  if (manifest && Array.isArray(manifest.order)) {
    return {
      order: manifest.order,
      selectedScenarioId:
      String(manifest.selectedScenarioId ?? manifest.activeScenarioId ?? "").trim() ||
      DEFAULT_SCENARIO_ID,
      version: 2,
    };
  }

  return {
    order: [DEFAULT_SCENARIO_ID],
    selectedScenarioId: DEFAULT_SCENARIO_ID,
    version: 2,
  };
};

const saveScenarioManifest = (manifest) => {
  writeJsonFile(SCENARIO_MANIFEST_PATH, {
    activeScenarioId: manifest.selectedScenarioId,
    order: Array.from(new Set(manifest.order ?? [DEFAULT_SCENARIO_ID])),
                selectedScenarioId: manifest.selectedScenarioId,
                version: 2,
  });
};

const getGameManifest = () => {
  const manifest = readJsonFile(GAME_MANIFEST_PATH, null);

  if (manifest && Array.isArray(manifest.order)) {
    return {
      activeGameId: String(manifest.activeGameId ?? "").trim(),
      order: manifest.order,
      version: 2,
    };
  }

  // No games yet — nothing is created implicitly; the player starts their
  // first game from a scenario.
  return {
    activeGameId: "",
    order: [],
    version: 2,
  };
};

const saveGameManifest = (manifest) => {
  writeJsonFile(GAME_MANIFEST_PATH, {
    activeGameId: manifest.activeGameId ?? "",
    order: Array.from(new Set(manifest.order ?? [])),
                version: 2,
  });
};

// Provenance for scenarios imported straight from the community hub (which post,
// which exact bundle file, when, and whether it has been edited since), the post
// the player made of their own scenario, what they unlinked it from for good,
// and the suggestions they reviewed: server/hubProvenance.js, shared with the
// web store.

const normalizePlayCount = (raw) => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
};

// Only there while a basemap is missing (hubProvenance.js), so every other
// scenario's record reads as it always has.
const missingBasemapField = (raw) => {
  const missingBasemap = normalizeMissingBasemap(raw);
  return missingBasemap ? { missingBasemap } : {};
};

const readScenarioMeta = (scenarioId) => {
  const raw = readJsonFile(getScenarioMetaPath(scenarioId), {});
  const name = String(raw?.name ?? "").trim() || DEFAULT_SCENARIO_META.name;
  const subtitle = String(raw?.subtitle ?? "").trim() || DEFAULT_SCENARIO_META.subtitle;
  const description = String(raw?.description ?? "").trim() || subtitle || DEFAULT_SCENARIO_META.description;

  return {
    accentColor: accentOrDefault(raw?.accentColor, DEFAULT_SCENARIO_META.accentColor),
    coverImageContentType: readStoredImageContentType(raw?.coverImageContentType),
    countryNameOverrides:
    raw?.countryNameOverrides && typeof raw.countryNameOverrides === "object"
    ? raw.countryNameOverrides
    : {},
    createdAt: raw?.createdAt ?? new Date().toISOString(),
    description,
    eyebrow: String(raw?.eyebrow ?? "").trim() || DEFAULT_SCENARIO_META.eyebrow,
    features: normalizeFeatureSettings(raw?.features),
    heroSubtitle: String(raw?.heroSubtitle ?? "").trim() || description,
    heroTitle: String(raw?.heroTitle ?? "").trim() || name,
    hubOrigin: normalizeHubOrigin(raw?.hubOrigin),
    hubPublished: normalizeHubPublished(raw?.hubPublished),
    hubReviews: normalizeHubReviews(raw?.hubReviews),
    // Put away by the player (pickScenarioBookkeeping). Only there while it is.
    ...(raw?.archived === true ? { archived: true } : {}),
    hubUnlinked: normalizeHubUnlinked(raw?.hubUnlinked),
    id: scenarioId,
    ...missingBasemapField(raw?.missingBasemap),
    // The hub tracks the scenario plays, by situation (scenarioMusic.js). Only
    // there while it names one.
    ...scenarioMusicField(raw?.music),
    // Its own text in other languages (scenarioLanguages.js). Only there while
    // it has a pack; never in a listing (buildScenarioCatalogEntry).
    ...scenarioLanguagesField(raw?.languages),
    name,
    playCount: normalizePlayCount(raw?.playCount),
    subtitle,
    updatedAt: raw?.updatedAt ?? new Date().toISOString(),
  };
};

// The music kept on this machine follows the scenarios that use it
// (musicLibrary.js, keptMusic.js): once a scenario is deleted, or stops naming
// a track (its music saved with tracks taken out, a hub Update that replaced
// it), every kept file that was a game's and that no scenario left in the
// library names any more is deleted; a track another scenario still names
// stays. Left in the library means not in the trash: a scenario moved to
// Recently deleted is one the player deleted, so a song it alone used goes
// then, and a restored scenario simply downloads its music again the first
// time it is played. Games have no say of their own: a game carries no music
// (it plays its scenario's, read from the library when it is open), and a
// scenario a game still uses cannot be deleted.
const sweepKeptMusic = () => {
  try {
    if (!musicLibraryUsage().tracks) return;
    const scenarioIds = resolveOrderedIds(getScenarioManifest().order, SCENARIOS_DIR, DEFAULT_SCENARIO_ID);
    sweepMusicLibrary(usedMusicTrackIds(scenarioIds.map((id) => readScenarioMeta(id).music)));
  } catch (error) {
    // Kept music is a convenience: a sweep that fails must not fail the delete or the save.
    console.warn(`[music] could not sweep the kept music: ${error.message}`);
  }
};

// `touch: false` is for bookkeeping that is not an edit of the scenario — the
// hub post it was found under, a suggestion reviewed — so it neither moves the
// scenario up "Last Updated" nor marks a downloaded copy as changed.
const writeScenarioMeta = (scenarioId, updates, { touch = true } = {}) => {
  const current = readScenarioMeta(scenarioId);
  const next = {
    ...current,
    ...updates,
    coverImageContentType:
    updates?.coverImageContentType === null
    ? null
    : typeof updates?.coverImageContentType === "string"
    ? readStoredImageContentType(updates.coverImageContentType)
    : current.coverImageContentType,
    countryNameOverrides:
    updates?.countryNameOverrides && typeof updates.countryNameOverrides === "object"
    ? updates.countryNameOverrides
    : current.countryNameOverrides,
    // A write that carries hubOrigin sets it (the import/update paths stamp it
    // last) or clears it (Unlink). Every other meta write is a local
    // modification — a rename, an editor apply, a cover change — which keeps the
    // link but marks it edited: an edited copy must stop offering hub updates
    // that would overwrite the player's work, and must still know its original
    // so the player can suggest their changes back. A write that carries
    // hubPublished replaces the record of the player's own posts, or clears it
    // (Unlink). Either Unlink is for good: what it unlinked goes into
    // hubUnlinked, and no later write puts it back (hubProvenance.js
    // hubLinksAfterWrite, the one rule for this store and the web store).
    ...hubLinksAfterWrite(current, updates ?? {}, { touch }),
    hubReviews: Object.prototype.hasOwnProperty.call(updates ?? {}, "hubReviews")
      ? normalizeHubReviews(updates.hubReviews)
      : current.hubReviews,
    id: scenarioId,
    updatedAt: touch ? new Date().toISOString() : current.updatedAt,
  };
  // null clears it (the basemap arrived); anything else is normalised.
  delete next.missingBasemap;
  Object.assign(next, missingBasemapField(
    Object.prototype.hasOwnProperty.call(updates ?? {}, "missingBasemap") ? updates.missingBasemap : current.missingBasemap,
  ));
  // A write that carries the music replaces it, read as strictly as a bundle's
  // (null, or four empty lists, takes it away); any other write keeps it.
  delete next.music;
  Object.assign(next, scenarioMusicField(updates?.music !== undefined ? updates.music : current.music));
  // The language packs the same way: a write that carries them replaces them
  // (null takes them away), any other write keeps them.
  delete next.languages;
  delete next.languageCodes;
  Object.assign(next, scenarioLanguagesField(updates?.languages !== undefined ? updates.languages : current.languages));

  writeJsonFile(getScenarioMetaPath(scenarioId), next);
  // A track this scenario named and no longer does may be nobody's now.
  if (musicTracksDropped(current.music, next.music)) sweepKeptMusic();
  return next;
};

const readGameMeta = (gameId) => {
  const raw = readJsonFile(getGameMetaPath(gameId), {});
  const name = String(raw?.name ?? "").trim() || DEFAULT_GAME_META.name;
  const subtitle = String(raw?.subtitle ?? "").trim() || DEFAULT_GAME_META.subtitle;
  const description = String(raw?.description ?? "").trim() || subtitle || DEFAULT_GAME_META.description;

  return {
    accentColor: accentOrDefault(raw?.accentColor, DEFAULT_GAME_META.accentColor),
    // Hidden from the library but fully intact on disk — the "I want it out of
    // the way, not gone" case that delete cannot serve.
    archived: raw?.archived === true,
    coverImageContentType: readStoredImageContentType(raw?.coverImageContentType),
    createdAt: raw?.createdAt ?? new Date().toISOString(),
    description,
    eyebrow: String(raw?.eyebrow ?? "").trim() || DEFAULT_GAME_META.eyebrow,
    features: normalizeFeatureOverrides(raw?.features),
    heroSubtitle: String(raw?.heroSubtitle ?? "").trim() || description,
    heroTitle: String(raw?.heroTitle ?? "").trim() || name,
    id: gameId,
    // What the SENDER called this game's scenario, and where they believed it
    // could still be fetched from. Written only by importGameBundle, and read
    // only when the player opens a game whose scenario this install lacks: the
    // scenario is then shown by its id, which is not a name anyone can go and
    // ask for. Normalised here because writeGameMeta round-trips through this
    // function, and a field it does not name is a field the next meta write
    // silently drops.
    importedScenarioName: String(raw?.importedScenarioName ?? "").trim() || null,
    importedScenarioOrigin: normalizeHubOrigin(raw?.importedScenarioOrigin),
    // When this game arrived from a .zip. The library's Last Played row treats it
    // like a play: an import the player made a moment ago belongs next to the
    // game they are in, not behind every campaign they have ever opened.
    // Deliberately NOT createdAt, which readGameMeta mints fresh on every read
    // when a game has none on disk — plenty of real saves do not — so a game
    // missing it reads as newer than anything, forever.
    importedAt: String(raw?.importedAt ?? "").trim() || null,
    lastPlayedAt: String(raw?.lastPlayedAt ?? "").trim() || null,
    name,
    playCount: normalizePlayCount(raw?.playCount),
    scenarioId: String(raw?.scenarioId ?? "").trim() || DEFAULT_SCENARIO_ID,
    subtitle,
    updatedAt: raw?.updatedAt ?? new Date().toISOString(),
  };
};

const writeGameMeta = (gameId, updates) => {
  const current = readGameMeta(gameId);
  const next = {
    ...current,
    ...updates,
    coverImageContentType:
    updates?.coverImageContentType === null
    ? null
    : typeof updates?.coverImageContentType === "string"
    ? readStoredImageContentType(updates.coverImageContentType)
    : current.coverImageContentType,
    id: gameId,
    scenarioId: String(updates?.scenarioId ?? current.scenarioId).trim() || current.scenarioId,
    updatedAt: new Date().toISOString(),
  };

  writeJsonFile(getGameMetaPath(gameId), next);
  return next;
};

const copyScenarioOptionalAssets = (targetScenarioId, sourceScenarioId) => {
  for (const [assetKey] of Object.entries(UPLOADABLE_SCENARIO_ASSET_FILES)) {
    const sourcePath = getScenarioUploadPath(sourceScenarioId, assetKey);
    const targetPath = getScenarioUploadPath(targetScenarioId, assetKey);

    if (fs.existsSync(sourcePath)) {
      copyFileIfPresent(sourcePath, targetPath);
    } else {
      removeFileIfPresent(targetPath);
    }
  }
};

const copyGameOptionalAssets = (targetGameId, sourceGameId) => {
  for (const [assetKey] of Object.entries(UPLOADABLE_GAME_ASSET_FILES)) {
    const sourcePath = getGameUploadPath(sourceGameId, assetKey);
    const targetPath = getGameUploadPath(targetGameId, assetKey);

    if (fs.existsSync(sourcePath)) {
      copyFileIfPresent(sourcePath, targetPath);
    } else {
      removeFileIfPresent(targetPath);
    }
  }
};

// Optional JSON such as flags/colors/tags is STARTING scenario state but becomes
// mutable campaign state the moment a game begins. Give every new game its own
// copy so a mid-game flag change never mutates the scenario and never shadows
// the scenario with a one-entry partial file.
const copyScenarioOptionalJsonAssetsToGame = (gameId, scenarioId) => {
  for (const [assetKey] of Object.entries(OPTIONAL_JSON_ASSET_FILES)) {
    const sourcePath = getScenarioJsonPath(scenarioId, assetKey);
    const targetPath = getGameJsonPath(gameId, assetKey);

    // stats.json is a scenario-authored DEFINITION, not an ordinary mutable
    // campaign map like colors/flags/tags. Do not manufacture an empty {} copy
    // when a scenario does not define one: that empty game file would shadow a
    // sheet added to the scenario later and make /api/runtime/json/stats look as
    // though the campaign explicitly chose the standard sheet.
    if (assetKey === "stats") {
      if (fs.existsSync(sourcePath)) copyFileIfPresent(sourcePath, targetPath);
      else removeFileIfPresent(targetPath);
      continue;
    }

    copyJsonFile(sourcePath, targetPath, {});
  }
};

const copyGameOptionalJsonAssets = (targetGameId, sourceGameId) => {
  for (const [assetKey] of Object.entries(OPTIONAL_JSON_ASSET_FILES)) {
    const sourcePath = getGameJsonPath(sourceGameId, assetKey);
    const targetPath = getGameJsonPath(targetGameId, assetKey);
    if (fs.existsSync(sourcePath)) {
      copyFileIfPresent(sourcePath, targetPath);
    } else {
      removeFileIfPresent(targetPath);
    }
  }
};

const normalizeBaseSaveSeedAsset = (assetKey, value) => {
  if (Object.hasOwn(STORAGE_JSON_ASSET_FILES, assetKey)) {
    return Array.isArray(value) ? value : cloneJson(JSON_ASSET_DEFAULTS[assetKey]);
  }

  if (Object.hasOwn(CORE_JSON_ASSET_FILES, assetKey) || Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey)) {
    return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : cloneJson(JSON_ASSET_DEFAULTS[assetKey]);
  }

  return cloneJson(JSON_ASSET_DEFAULTS[assetKey]);
};

// Reads a "clean" seed asset from the default scenario — used when resetting a
// dirty (runtime-snapshot) scenario/game back to a fresh state.
const readDefaultScenarioJsonAsset = (assetKey) =>
normalizeBaseSaveSeedAsset(
  assetKey,
  readJsonFile(
    getScenarioJsonPath(DEFAULT_SCENARIO_ID, assetKey),
               cloneJson(JSON_ASSET_DEFAULTS[assetKey]),
  ),
);

const normalizeSnapshotString = (value) => String(value ?? "").trim();

const normalizeRecordValue = (value) =>
value && typeof value === "object" && !Array.isArray(value) ? value : {};

const shouldBackfillSeedDatePair = ({
  baseGameDate,
  baseStartDate,
  currentGameDate,
  currentStartDate,
}) =>
(!currentStartDate || currentStartDate === baseStartDate) &&
(!currentGameDate || currentGameDate === baseGameDate || currentGameDate === currentStartDate);

const scenarioLooksLikeRuntimeSnapshot = ({ actions, chat, game, world }) => {
  const hasResolvedActions = Array.isArray(actions)
  ? actions.some((entry) => normalizeSnapshotString(entry?.status).toLowerCase() === "resolved")
  : false;
  const hasChatTranscript = Array.isArray(chat)
  ? chat.some((entry) => Array.isArray(entry?.messages) && entry.messages.length > 0)
  : false;
  const hasTimelineProgress =
  Boolean(normalizeSnapshotString(world?.lastJumpMode)) ||
  Boolean(normalizeSnapshotString(world?.lastJumpSummary)) ||
  Boolean(normalizeSnapshotString(world?.lastJumpTargetDate)) ||
  (Array.isArray(world?.simulationHistory) && world.simulationHistory.length > 0);

  return hasResolvedActions || hasChatTranscript || hasTimelineProgress;
};

const buildFreshGameSeedFromScenario = ({ baseGame, scenarioGame }) => {
  const baseStartDate = normalizeSnapshotString(baseGame?.startDate);
  const baseGameDate = normalizeSnapshotString(baseGame?.gameDate);
  const scenarioStartDate = normalizeSnapshotString(scenarioGame?.startDate);
  const scenarioGameDate = normalizeSnapshotString(scenarioGame?.gameDate);
  const hasCustomStartDate = Boolean(scenarioStartDate) && scenarioStartDate !== baseStartDate;
  const hasCustomGameDate = Boolean(scenarioGameDate) && scenarioGameDate !== baseGameDate;
  const nextStartDate =
  (hasCustomStartDate ? scenarioStartDate : "") ||
  (hasCustomGameDate ? scenarioGameDate : "") ||
  scenarioStartDate ||
  baseStartDate ||
  BUILT_IN_SCENARIO_DEFAULT_DATE;
  const nextGameDate =
  (hasCustomGameDate ? scenarioGameDate : "") ||
  (hasCustomStartDate ? scenarioStartDate : "") ||
  baseGameDate ||
  nextStartDate ||
  BUILT_IN_SCENARIO_DEFAULT_DATE;

  return {
    ...cloneJson(baseGame ?? {}),
    ...(normalizeSnapshotString(scenarioGame?.country)
    ? { country: normalizeSnapshotString(scenarioGame.country) }
    : {}),
    ...(normalizeSnapshotString(scenarioGame?.difficulty)
    ? { difficulty: normalizeSnapshotString(scenarioGame.difficulty) }
    : {}),
    ...(normalizeSnapshotString(scenarioGame?.language)
    ? { language: normalizeSnapshotString(scenarioGame.language) }
    : {}),
    ...(nextStartDate ? { startDate: nextStartDate } : {}),
    ...(nextGameDate ? { gameDate: nextGameDate } : {}),
    round: 1,
  };
};

const buildFreshWorldSeedFromScenario = ({ baseWorld, scenarioWorld }) => {
  const nextWorld = cloneJson(blankScenarioWorld(baseWorld));
  // The default scenario is only a map/structure fallback. Its cash cannot
  // become another scenario's authored opening when that source has no ledger.
  if (!Object.hasOwn(scenarioWorld ?? {}, "nationalTreasury")) delete nextWorld.nationalTreasury;
  if (!Object.hasOwn(scenarioWorld ?? {}, "startingStatBaselines")) delete nextWorld.startingStatBaselines;

  for (const key of TEMPLATE_WORLD_OVERRIDE_KEYS) {
    if (!(key in (scenarioWorld ?? {}))) {
      continue;
    }

    nextWorld[key] = cloneJson(scenarioWorld[key]);
  }

  return nextWorld;
};

const syncBuiltInScenarioSeedDate = () => {
  const targetPath = getScenarioJsonPath(DEFAULT_SCENARIO_ID, "game");
  const baseGame = normalizeRecordValue(readDefaultScenarioJsonAsset("game"));
  const currentGame = normalizeRecordValue(readJsonFile(targetPath, {}));
  const currentStartDate = normalizeSnapshotString(currentGame?.startDate);
  const currentGameDate = normalizeSnapshotString(currentGame?.gameDate);

  if (
    !shouldBackfillSeedDatePair({
      baseGameDate: normalizeSnapshotString(baseGame?.gameDate),
                                baseStartDate: normalizeSnapshotString(baseGame?.startDate),
                                currentGameDate,
                                currentStartDate,
    })
  ) {
    return;
  }

  // Already at the target: the backfill has nothing to do. Without this the
  // write below re-arms its own guard forever — it sets gameDate and startDate
  // to the SAME value, and shouldBackfillSeedDatePair treats
  // `currentGameDate === currentStartDate` as "needs backfilling". So every
  // caller rewrote an identical game.json, and since ensure* runs on the read
  // path, each 5s poll wrote this file 4 times. Idle, forever, onto the disk.
  if (
    currentGameDate === BUILT_IN_SCENARIO_DEFAULT_DATE &&
    currentStartDate === BUILT_IN_SCENARIO_DEFAULT_DATE
  ) {
    return;
  }

  writeJsonFile(targetPath, {
    ...cloneJson(currentGame),
                gameDate: BUILT_IN_SCENARIO_DEFAULT_DATE,
                startDate: BUILT_IN_SCENARIO_DEFAULT_DATE,
  });
};

const seedScenarioJsonFilesFromScenario = (scenarioId, sourceScenarioId) => {
  const scenarioSnapshot = {
    actions: readJsonFile(getScenarioJsonPath(sourceScenarioId, "actions"), []),
    advisor: readJsonFile(getScenarioJsonPath(sourceScenarioId, "advisor"), []),
    chat: readJsonFile(getScenarioJsonPath(sourceScenarioId, "chat"), []),
    events: readJsonFile(getScenarioJsonPath(sourceScenarioId, "events"), []),
    game: readJsonFile(getScenarioJsonPath(sourceScenarioId, "game"), {}),
    prompts: readJsonFile(getScenarioJsonPath(sourceScenarioId, "prompts"), {}),
    world: readJsonFile(getScenarioJsonPath(sourceScenarioId, "world"), {}),
  };

  if (!scenarioLooksLikeRuntimeSnapshot(scenarioSnapshot)) {
    for (const [assetKey] of Object.entries(JSON_ASSET_FILES)) {
      copyJsonFile(
        getScenarioJsonPath(sourceScenarioId, assetKey),
                   getScenarioJsonPath(scenarioId, assetKey),
                   JSON_ASSET_DEFAULTS[assetKey],
      );
    }

    copyScenarioOptionalAssets(scenarioId, sourceScenarioId);
    return;
  }

  // Source scenario has runtime state — seed from the default scenario's clean data instead
  const baseSnapshot = {
    actions: readDefaultScenarioJsonAsset("actions"),
    advisor: readDefaultScenarioJsonAsset("advisor"),
    chat: readDefaultScenarioJsonAsset("chat"),
    events: readDefaultScenarioJsonAsset("events"),
    game: readDefaultScenarioJsonAsset("game"),
    prompts: readDefaultScenarioJsonAsset("prompts"),
    world: readDefaultScenarioJsonAsset("world"),
  };

  writeJsonFile(getScenarioJsonPath(scenarioId, "actions"), cloneJson(baseSnapshot.actions));
  writeJsonFile(getScenarioJsonPath(scenarioId, "advisor"), cloneJson(baseSnapshot.advisor));
  writeJsonFile(getScenarioJsonPath(scenarioId, "chat"), cloneJson(baseSnapshot.chat));
  writeJsonFile(getScenarioJsonPath(scenarioId, "events"), cloneJson(baseSnapshot.events));
  writeJsonFile(
    getScenarioJsonPath(scenarioId, "game"),
                buildFreshGameSeedFromScenario({
                  baseGame: baseSnapshot.game,
                  scenarioGame: scenarioSnapshot.game,
                }),
  );
  writeJsonFile(
    getScenarioJsonPath(scenarioId, "prompts"),
                cloneJson(
                  scenarioSnapshot.prompts && typeof scenarioSnapshot.prompts === "object"
                  ? scenarioSnapshot.prompts
                  : baseSnapshot.prompts,
                ),
  );
  writeJsonFile(
    getScenarioJsonPath(scenarioId, "world"),
                buildFreshWorldSeedFromScenario({
                  baseWorld: baseSnapshot.world,
                  scenarioWorld: scenarioSnapshot.world,
                }),
  );

  copyScenarioOptionalAssets(scenarioId, sourceScenarioId);
};

const seedGameJsonFilesFromScenario = (gameId, scenarioId) => {
  const scenarioSnapshot = {
    actions: readJsonFile(getScenarioJsonPath(scenarioId, "actions"), []),
    advisor: readJsonFile(getScenarioJsonPath(scenarioId, "advisor"), []),
    chat: readJsonFile(getScenarioJsonPath(scenarioId, "chat"), []),
    events: readJsonFile(getScenarioJsonPath(scenarioId, "events"), []),
    game: readJsonFile(getScenarioJsonPath(scenarioId, "game"), {}),
    prompts: readJsonFile(getScenarioJsonPath(scenarioId, "prompts"), {}),
    world: readJsonFile(getScenarioJsonPath(scenarioId, "world"), {}),
  };

  if (!scenarioLooksLikeRuntimeSnapshot(scenarioSnapshot)) {
    for (const [assetKey] of Object.entries(JSON_ASSET_FILES)) {
      copyJsonFile(
        getScenarioJsonPath(scenarioId, assetKey),
                   getGameJsonPath(gameId, assetKey),
                   JSON_ASSET_DEFAULTS[assetKey],
      );
    }
    copyScenarioOptionalJsonAssetsToGame(gameId, scenarioId);
    return;
  }

  // Scenario has runtime state — seed game from the default scenario's clean data instead
  const baseSnapshot = {
    actions: readDefaultScenarioJsonAsset("actions"),
    advisor: readDefaultScenarioJsonAsset("advisor"),
    chat: readDefaultScenarioJsonAsset("chat"),
    events: readDefaultScenarioJsonAsset("events"),
    game: readDefaultScenarioJsonAsset("game"),
    prompts: readDefaultScenarioJsonAsset("prompts"),
    world: readDefaultScenarioJsonAsset("world"),
  };

  writeJsonFile(getGameJsonPath(gameId, "actions"), cloneJson(baseSnapshot.actions));
  writeJsonFile(getGameJsonPath(gameId, "advisor"), cloneJson(baseSnapshot.advisor));
  writeJsonFile(getGameJsonPath(gameId, "chat"), cloneJson(baseSnapshot.chat));
  writeJsonFile(getGameJsonPath(gameId, "events"), cloneJson(baseSnapshot.events));
  writeJsonFile(
    getGameJsonPath(gameId, "game"),
                buildFreshGameSeedFromScenario({
                  baseGame: baseSnapshot.game,
                  scenarioGame: scenarioSnapshot.game,
                }),
  );
  writeJsonFile(
    getGameJsonPath(gameId, "prompts"),
                cloneJson(
                  scenarioSnapshot.prompts && typeof scenarioSnapshot.prompts === "object"
                  ? scenarioSnapshot.prompts
                  : baseSnapshot.prompts,
                ),
  );
  writeJsonFile(
    getGameJsonPath(gameId, "world"),
                buildFreshWorldSeedFromScenario({
                  baseWorld: baseSnapshot.world,
                  scenarioWorld: scenarioSnapshot.world,
                }),
  );
  copyScenarioOptionalJsonAssetsToGame(gameId, scenarioId);
};

const seedGameJsonFilesFromGame = (gameId, sourceGameId) => {
  for (const [assetKey] of Object.entries(JSON_ASSET_FILES)) {
    copyJsonFile(
      getGameJsonPath(sourceGameId, assetKey),
                 getGameJsonPath(gameId, assetKey),
                 JSON_ASSET_DEFAULTS[assetKey],
    );
  }

  copyGameOptionalJsonAssets(gameId, sourceGameId);
  copyGameOptionalAssets(gameId, sourceGameId);
};

const readBuiltInSeedStamp = () => {
  const world = readJsonFile(path.join(BUILT_IN_SEED_DIR, "world.json"), null);
  return String(world?.builtInMap ?? "").trim() || null;
};

const readInstalledBuiltInStamp = () => {
  const world = readJsonFile(getScenarioJsonPath(DEFAULT_SCENARIO_ID, "world"), null);
  return String(world?.builtInMap ?? "").trim() || null;
};

// Which edition of the built-in's content — its countries' names, colours,
// claims — a world carries on its map (builtInMap). A new map is a new stamp; the
// same map with new content is a new revision. 1 when unstamped: the content the
// map first shipped with. 2 renamed the countries to their common names. 3 is
// the same 4,848 regions under the same ids with their borders deep-cleaned
// (the Workshop's own save-time cleanup at 1.5 km: 106 cracks filled and 59
// slivers trimmed across 152 regions, none moved by more than 0.6% of its area).
const builtInRevisionOf = (world) => {
  const value = Number(world?.builtInRevision);
  return Number.isInteger(value) && value > 0 ? value : 1;
};
const readBuiltInSeedRevision = () => builtInRevisionOf(readJsonFile(path.join(BUILT_IN_SEED_DIR, "world.json"), null));
const readInstalledBuiltInRevision = () => builtInRevisionOf(readJsonFile(getScenarioJsonPath(DEFAULT_SCENARIO_ID, "world"), null));

// The manifest's byte sizes for the stock world: how an older install's built-in
// regions.geojson is recognised as that world (the fetcher wrote it there before
// the stock map had a home of its own). The current edition's size, and those
// of the editions before it (`earlierBytes`): such an install holds the stock
// world as it was when it was installed, which since the world was
// deep-cleaned is no longer the file the manifest pins.
const readStockRegionsSizes = () => {
  const manifest = readJsonFile(MAP_ASSETS_MANIFEST, null);
  const entry = (manifest?.assets ?? []).find(
    (asset) => asset?.path === "server/data/stock/regions.geojson",
  );
  return [entry?.bytes, ...(Array.isArray(entry?.earlierBytes) ? entry.earlierBytes : [])]
    .map(Number)
    .filter((bytes) => bytes > 0);
};

// Where a scenario without a map of its own gets its geometry. An install that
// predates the stock map's own home still keeps it as the built-in scenario's
// regions.geojson, until the seed sync below moves it.
const resolveStockRegionsPath = () => {
  if (fs.existsSync(STOCK_REGIONS_PATH)) return STOCK_REGIONS_PATH;
  const legacy = getScenarioUploadPath(DEFAULT_SCENARIO_ID, "regionsGeojson");
  if (fs.existsSync(legacy) && !readInstalledBuiltInStamp()) return legacy;
  return null;
};

const copySeedFile = (relative, targetDir) => {
  const source = path.join(BUILT_IN_SEED_DIR, relative);
  if (!fs.existsSync(source)) return false;
  const target = path.join(targetDir, relative);
  ensureDirectory(path.dirname(target));
  // read + write rather than copyFile: the seed may sit inside the app archive.
  fs.writeFileSync(target, fs.readFileSync(source));
  return true;
};

const seedBuiltInScenarioFiles = (stamp) => {
  const dir = getScenarioDirectory(DEFAULT_SCENARIO_ID);
  ensureDirectory(dir);
  ensureDirectory(path.join(dir, "storage"));
  for (const relative of BUILT_IN_SEED_FILES) copySeedFile(relative, dir);
  for (const relative of BUILT_IN_RESET_STALE_FILES) removeFileIfPresent(path.join(dir, relative));
  const worldPath = getScenarioJsonPath(DEFAULT_SCENARIO_ID, "world");
  const world = readJsonFile(worldPath, {});
  if (world.builtInMap !== stamp) writeJsonFile(worldPath, { ...world, builtInMap: stamp });
};

const listGameIdsOnDisk = () => {
  if (!fs.existsSync(GAMES_DIR)) return [];
  return fs
    .readdirSync(GAMES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .filter((gameId) => fs.existsSync(getGameMetaPath(gameId)));
};

// An older install's built-in regions.geojson is either the stock world — moved
// to its new home, which saves the download — or a map the player uploaded into
// the built-in scenario themselves, which a fork keeps. Returns the path a fork
// should carry as its own map, or null when it needs none.
const retireLegacyBuiltInRegions = () => {
  const legacy = getScenarioUploadPath(DEFAULT_SCENARIO_ID, "regionsGeojson");
  if (!fs.existsSync(legacy)) return null;
  const isStock = readStockRegionsSizes().includes(fs.statSync(legacy).size);
  if (!isStock) return legacy;
  if (fs.existsSync(STOCK_REGIONS_PATH)) {
    removeFileIfPresent(legacy);
  } else {
    ensureDirectory(STOCK_DIR);
    fs.renameSync(legacy, STOCK_REGIONS_PATH);
  }
  return null;
};

// Fork the install's current built-in scenario so the campaigns started on it
// keep their map, then point those campaigns at the fork. `edited`: the map is
// the same and the fork keeps the player's own edits to it (refreshBuiltInContent).
const forkBuiltInScenarioForExistingGames = (gameIds, ownRegionsPath, { edited = false } = {}) => {
  const sourceDir = getScenarioDirectory(DEFAULT_SCENARIO_ID);
  const forkId = ensureUniqueId(edited ? EDITED_BUILT_IN_SCENARIO_ID : CLASSIC_SCENARIO_ID, "scenario");
  const forkDir = getScenarioDirectory(forkId);
  ensureDirectory(forkDir);
  const skip = new Set(["regions.geojson", "regions.coarse.geojson", "regions.coarse.geojson.stamp"]);
  fs.cpSync(sourceDir, forkDir, { recursive: true, filter: (source) => !skip.has(path.basename(source)) });
  if (ownRegionsPath) fs.renameSync(ownRegionsPath, path.join(forkDir, "regions.geojson"));

  const meta = readScenarioMeta(DEFAULT_SCENARIO_ID);
  const now = new Date().toISOString();
  const suffix = edited ? "(your edited copy)" : "(classic map)";
  const blurb = edited
    ? `Your edited copy of ${meta.name}, kept with the campaigns started on it when the built-in scenario was updated.`
    : `The world map ${meta.name} used before it was redrawn. Kept for the campaigns that were started on it.`;
  writeJsonFile(getScenarioMetaPath(forkId), {
    ...meta,
    id: forkId,
    name: `${meta.name} ${suffix}`,
    heroTitle: `${meta.heroTitle || meta.name} ${suffix}`,
    subtitle: edited ? "Your edits to the built-in scenario" : "The map before the built-in scenario was redrawn",
    description: blurb,
    heroSubtitle: blurb,
    hubOrigin: null,
    createdAt: now,
    updatedAt: now,
  });
  for (const gameId of gameIds) writeGameMeta(gameId, { scenarioId: forkId });

  const manifest = getScenarioManifest();
  manifest.order = resolveOrderedIds(manifest.order, SCENARIOS_DIR, DEFAULT_SCENARIO_ID).filter(
    (entry) => entry !== forkId,
  );
  const at = manifest.order.indexOf(DEFAULT_SCENARIO_ID);
  manifest.order.splice(at >= 0 ? at + 1 : manifest.order.length, 0, forkId);
  saveScenarioManifest(manifest);
  return forkId;
};

// A campaign reads its scenario's colours, flags, tags and stats sheet only when
// it has no copy of its own (readRuntimeJsonAsset) — a game made before every new
// game was given copies. Before the scenario's content changes under it, such a
// campaign is given copies of what it has been reading.
const keepScenarioJsonForGame = (gameId, scenarioId) => {
  for (const assetKey of Object.keys(OPTIONAL_JSON_ASSET_FILES)) {
    const own = getGameJsonPath(gameId, assetKey);
    if (!fs.existsSync(own)) copyFileIfPresent(getScenarioJsonPath(scenarioId, assetKey), own);
  }
};

// The seed carries newer content on the same map — its countries renamed, say.
// Every campaign keeps its own world, colours, flags and tags and reads only the
// geometry from here. A revision keeps every region and its id, which is all a
// campaign's world is keyed on, so the built-in is simply brought up to date
// and its campaigns stay on it; the regions' outlines may be tidied (revision 3
// closed the cracks between them), never redrawn. A copy the player edited is
// kept, with the campaigns started on it, before the built-in is reseeded.
const refreshBuiltInContent = (stamp) => {
  const gamesOnBuiltIn = listGameIdsOnDisk().filter(
    (gameId) => readGameMeta(gameId).scenarioId === DEFAULT_SCENARIO_ID,
  );
  const meta = readScenarioMeta(DEFAULT_SCENARIO_ID);
  const priorWorld = readJsonFile(getScenarioJsonPath(DEFAULT_SCENARIO_ID, "world"), null);
  if (meta.updatedAt !== meta.createdAt || hasEarlierScenarioDiplomacy(priorWorld)) {
    const regionsPath = getScenarioUploadPath(DEFAULT_SCENARIO_ID, "regionsGeojson");
    const forkId = forkBuiltInScenarioForExistingGames(gamesOnBuiltIn, fs.existsSync(regionsPath) ? regionsPath : null, { edited: true });
    console.warn(`[built-in scenario] kept the player's edited Modern Day as "${forkId}" for ${gamesOnBuiltIn.length} campaign(s)`);
  } else {
    for (const gameId of gamesOnBuiltIn) keepScenarioJsonForGame(gameId, DEFAULT_SCENARIO_ID);
  }
  seedBuiltInScenarioFiles(stamp);
  console.warn(`[built-in scenario] Modern Day content updated to revision ${readInstalledBuiltInRevision()} (${stamp})`);
};

const seedRegionsBytes = () => {
  try {
    return fs.statSync(path.join(BUILT_IN_SEED_DIR, "regions.geojson")).size;
  } catch {
    return null;
  }
};
// The size the seed's map had in its earlier editions on this stamp: before
// revision 3 cleaned its borders. An install's copy of one of these is this
// map, where a size is all there is to tell it by (its record lost beside it).
const BUILT_IN_EARLIER_REGIONS_BYTES = [];

// The built-in's map as it ships, whatever this install's Modern Day has become:
// the world a new map starts on in the map editor.
export const resolveBuiltInMap = () => {
  const sourcePath = path.join(BUILT_IN_SEED_DIR, "regions.geojson");
  if (!fs.existsSync(sourcePath)) throw new Error("There is no built-in map.");
  return sourcePath;
};

// Once per process while the copy stays whole: the packaged seed cannot change
// while the server runs, and ensure* runs on the read path (every poll), so the
// stamp is compared once. A copy that loses its world.json underneath a running
// server — a source checkout's `git pull` deleting the files that used to be
// tracked under server/data — is completed again rather than served empty.
let builtInScenarioSynced = false;

// A built-in stamped with the seed's map whose regions.geojson is the stock
// world, byte for byte: an older build, run against this data directory, wrote
// it back. The stamp alone said all was well, so a new campaign's owners named
// regions its map did not have — no colours, and nothing could be placed. The
// seed's map goes back, and the coarse copy made from the old one goes. A map
// the player drew is never the stock world's exact size, so it is never touched.
const restoreSeedMapOverStockWorld = (stamp) => {
  const regionsPath = getScenarioUploadPath(DEFAULT_SCENARIO_ID, "regionsGeojson");
  if (!fs.existsSync(regionsPath)) return;
  const bytes = fs.statSync(regionsPath).size;
  // Any edition of the stock world: an older install holds the one it came with.
  if (!readStockRegionsSizes().includes(bytes) || bytes === seedRegionsBytes()) return;
  const dir = getScenarioDirectory(DEFAULT_SCENARIO_ID);
  copySeedFile("regions.geojson", dir);
  for (const coarse of ["regions.coarse.geojson", "regions.coarse.geojson.stamp"]) removeFileIfPresent(path.join(dir, coarse));
  console.warn(`[built-in scenario] Modern Day (${stamp}) held the stock world as its map; the seed's map is restored`);
};
const syncBuiltInScenarioFromSeed = () => {
  const worldPath = getScenarioJsonPath(DEFAULT_SCENARIO_ID, "world");
  if (builtInScenarioSynced && fs.existsSync(worldPath)) return;
  const stamp = readBuiltInSeedStamp();
  if (!stamp) {
    builtInScenarioSynced = true; // a tree without the seed: nothing to sync
    return;
  }
  const scenarioDir = getScenarioDirectory(DEFAULT_SCENARIO_ID);
  if (readInstalledBuiltInStamp() === stamp) {
    restoreSeedMapOverStockWorld(stamp);
    if (readInstalledBuiltInRevision() < readBuiltInSeedRevision()) refreshBuiltInContent(stamp);
    builtInScenarioSynced = true;
    return;
  }

  // What the install's built-in holds as its map decides the path. Nothing, or
  // the seed's own file: seed (or complete) the copy in place. Anything else is
  // an older map — the stock world, or one the player uploaded — which the
  // campaigns started on it keep in a fork before the built-in is reseeded.
  const regionsPath = getScenarioUploadPath(DEFAULT_SCENARIO_ID, "regionsGeojson");
  const regionsBytes = fs.existsSync(regionsPath) ? fs.statSync(regionsPath).size : null;
  const holdsSeedMap = regionsBytes !== null
    && (regionsBytes === seedRegionsBytes() || BUILT_IN_EARLIER_REGIONS_BYTES.includes(regionsBytes));
  const hasRecord = fs.existsSync(worldPath) || fs.existsSync(getScenarioMetaPath(DEFAULT_SCENARIO_ID));
  const firstRun = !hasRecord && regionsBytes === null;
  const completing = holdsSeedMap && !fs.existsSync(worldPath);
  if (firstRun || completing) {
    seedBuiltInScenarioFiles(stamp);
    builtInScenarioSynced = true;
    console.warn(
      completing
        ? `[built-in scenario] completed Modern Day (${stamp}): its record was missing beside the map`
        : `[built-in scenario] seeded Modern Day (${stamp}) into ${scenarioDir}`,
    );
    return;
  }

  // The install's copy is an older map. The campaigns started on it — and a copy
  // the player edited — keep that map in a fork; then the built-in becomes the seed.
  const gamesOnBuiltIn = listGameIdsOnDisk().filter(
    (gameId) => readGameMeta(gameId).scenarioId === DEFAULT_SCENARIO_ID,
  );
  const meta = readScenarioMeta(DEFAULT_SCENARIO_ID);
  const touched = meta.updatedAt !== meta.createdAt;
  const ownRegions = retireLegacyBuiltInRegions();
  if (gamesOnBuiltIn.length || touched) {
    const forkId = forkBuiltInScenarioForExistingGames(gamesOnBuiltIn, ownRegions);
    console.warn(
      `[built-in scenario] kept the previous Modern Day as "${forkId}" for ${gamesOnBuiltIn.length} campaign(s)${touched ? " and the player's edits" : ""}`,
    );
  } else if (ownRegions) {
    removeFileIfPresent(ownRegions);
  }
  seedBuiltInScenarioFiles(stamp);
  builtInScenarioSynced = true;
  console.warn(`[built-in scenario] Modern Day updated to ${stamp}`);
};

const ensureDefaultScenario = () => {
  ensureDirectory(SCENARIOS_DIR);
  const scenarioDir = getScenarioDirectory(DEFAULT_SCENARIO_ID);

  // The built-in scenario is deletable (like the built-in game before it) — a
  // deliberately deleted one must stay deleted across restarts. It is only
  // (re)seeded on a true first run, i.e. before any scenario manifest exists.
  if (fs.existsSync(SCENARIO_MANIFEST_PATH) && !fs.existsSync(scenarioDir)) {
    return;
  }

  syncBuiltInScenarioFromSeed();

  ensureDirectory(scenarioDir);
  ensureDirectory(path.join(scenarioDir, "storage"));

  if (!fs.existsSync(getScenarioMetaPath(DEFAULT_SCENARIO_ID))) {
    writeJsonFile(getScenarioMetaPath(DEFAULT_SCENARIO_ID), {
      ...DEFAULT_SCENARIO_META,
      countryNameOverrides: {},
      createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
    });
  }

  syncBuiltInScenarioSeedDate();

  const manifest = getScenarioManifest();
  let changed = false;
  if (!manifest.order.includes(DEFAULT_SCENARIO_ID)) {
    manifest.order.unshift(DEFAULT_SCENARIO_ID);
    changed = true;
  }
  if (!manifest.selectedScenarioId) {
    manifest.selectedScenarioId = DEFAULT_SCENARIO_ID;
    changed = true;
  }
  // Save when a guard above changed something, OR on a true first run when no
  // manifest file exists yet. That second case is not optional: getScenarioManifest
  // synthesizes a default that ALREADY lists the built-in scenario, so both guards
  // are no-ops on first run and `changed` stays false — the old unconditional save
  // was what committed that default to disk. Dropping it silently shipped an empty
  // library on a fresh install (caught only by testing a fresh install).
  //
  // Otherwise skip: ensure* runs on the read path, so an unconditional save had
  // every 5s poll rewriting an unchanged manifest 4 times, forever.
  if (changed || !fs.existsSync(SCENARIO_MANIFEST_PATH)) saveScenarioManifest(manifest);
};

const ensureScenarioStore = () => {
  ensureDirectory(SERVER_DATA_DIR);
  ensureDirectory(SCENARIOS_DIR);
  ensureDefaultScenario();
};

const ensureGameStore = () => {
  ensureScenarioStore();
  ensureDirectory(GAMES_DIR);
};

const getScenarioAssetStatus = (scenarioId) => {
  const status = {};

  for (const [assetKey] of Object.entries(UPLOADABLE_SCENARIO_ASSET_FILES)) {
    status[assetKey] = fs.existsSync(getScenarioUploadPath(scenarioId, assetKey));
  }

  return status;
};

const getGameAssetStatus = (gameId) => {
  const status = {};

  for (const [assetKey] of Object.entries(UPLOADABLE_GAME_ASSET_FILES)) {
    status[assetKey] = fs.existsSync(getGameUploadPath(gameId, assetKey));
  }

  return status;
};

const ensureUniqueId = (requestedId, kind) => {
  const normalize = kind === "game" ? normalizeGameId : normalizeScenarioId;
  const getDirectory = kind === "game" ? getGameDirectory : getScenarioDirectory;
  const baseId = normalize(requestedId);
  let nextId = baseId;
  let suffix = 2;

  while (fs.existsSync(getDirectory(nextId))) {
    nextId = `${baseId}-${suffix}`;
    suffix += 1;
  }

  return nextId;
};

const resolveOrderedIds = (manifestOrder, rootDir, defaultId) => {
  const dirs = fs.existsSync(rootDir)
  ? fs.readdirSync(rootDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  : [];

  const known = new Set(manifestOrder ?? []);
  const ordered = [];

  for (const entry of manifestOrder ?? []) {
    if (dirs.includes(entry)) {
      ordered.push(entry);
    }
  }

  for (const entry of dirs) {
    if (!known.has(entry)) {
      ordered.push(entry);
    }
  }

  if (dirs.includes(defaultId) && !ordered.includes(defaultId)) {
    ordered.unshift(defaultId);
  }

  return ordered;
};

const getScenarioUsageCountMap = () => {
  ensureGameStore();
  const counts = new Map();
  const gameOrder = resolveOrderedIds(getGameManifest().order, GAMES_DIR, DEFAULT_GAME_ID);

  for (const gameId of gameOrder) {
    const metaPath = getGameMetaPath(gameId);
    if (!fs.existsSync(metaPath)) {
      continue;
    }

    const gameMeta = readGameMeta(gameId);
    counts.set(gameMeta.scenarioId, (counts.get(gameMeta.scenarioId) ?? 0) + 1);
  }

  return counts;
};

const getScenarioCatalog = () => {
  if (!scenarioCatalogCache) scenarioCatalogCache = buildScenarioCatalog();
  return scenarioCatalogCache;
};

const buildScenarioCatalog = () => {
  ensureScenarioStore();
  const usageCounts = getScenarioUsageCountMap();
  const manifest = getScenarioManifest();
  const orderedScenarioIds = resolveOrderedIds(manifest.order, SCENARIOS_DIR, DEFAULT_SCENARIO_ID);

  const scenarios = orderedScenarioIds
  .map((scenarioId) => {
    const metaPath = getScenarioMetaPath(scenarioId);
    if (!fs.existsSync(metaPath)) {
      return null;
    }

    // Every scenario is deletable, the built-in one included (usage by
    // existing games still blocks deletion in deleteScenario).
    return buildScenarioCatalogEntry(scenarioId, { gameCount: usageCounts.get(scenarioId) ?? 0 });
  })
  .filter(Boolean);

  // Fall back to the first scenario that actually exists — the built-in one
  // may have been deleted.
  const selectedScenarioId = scenarios.some((scenario) => scenario.id === manifest.selectedScenarioId)
  ? manifest.selectedScenarioId
  : (scenarios[0]?.id ?? "");

  if (selectedScenarioId !== manifest.selectedScenarioId) {
    saveScenarioManifest({
      ...manifest,
      order: orderedScenarioIds,
      selectedScenarioId,
    });
  }

  return {
    activeScenarioId: selectedScenarioId,
    scenarios,
    selectedScenarioId,
  };
};

const getGameCatalog = () => {
  if (!gameCatalogCache) gameCatalogCache = buildGameCatalog();
  return gameCatalogCache;
};

const fileStamp = (targetPath) => {
  try {
    const stat = fs.statSync(targetPath);
    return `${stat.size}:${stat.mtimeMs}`;
  } catch {
    return "-";
  }
};

// What the library shows of a game's play: parsed only when one of its three
// files changed since the last read (see the catalog cache above).
const readGameFigures = (gameId) => {
  const gamePath = getGameJsonPath(gameId, "game");
  const actionsPath = getGameJsonPath(gameId, "actions");
  const eventsPath = getGameJsonPath(gameId, "events");
  const stamp = [gamePath, actionsPath, eventsPath].map(fileStamp).join("|");
  const cached = gameFiguresCache.get(gameId);
  if (cached?.stamp === stamp) return cached.figures;

  const gameData = readJsonFile(gamePath, {});
  const actions = readJsonFile(actionsPath, []);
  const events = readJsonFile(eventsPath, []);
  const figures = {
    country: String(gameData?.country ?? "").trim(),
    controlRevision: gameData?.playerControl?.revision??0,
    currentDate: String(gameData?.gameDate ?? "").trim(),
    eventCount: Array.isArray(events) ? events.length : 0,
    pendingActions: Array.isArray(actions)
      ? actions.filter((entry) => String(entry?.status ?? "").trim() !== "resolved").length
      : 0,
    round:
      Number.isFinite(Number(gameData?.round)) && Number(gameData.round) > 0
        ? Math.trunc(Number(gameData.round))
        : 1,
    // A shared game's frame on this device, which the library never lists
    // (server/sharedGameStandIn.js).
    standIn: standInOf(gameData),
  };
  gameFiguresCache.set(gameId, { stamp, figures });
  return figures;
};

const buildGameCatalog = () => {
  ensureGameStore();
  const scenarioCatalog = getScenarioCatalog();
  const scenarioLookup = new Map(scenarioCatalog.scenarios.map((scenario) => [scenario.id, scenario]));
  const manifest = getGameManifest();
  const orderedGameIds = resolveOrderedIds(manifest.order, GAMES_DIR, DEFAULT_GAME_ID);

  const games = orderedGameIds
  .map((gameId) => {
    // A save is its game.json, not its metadata. Requiring game-instance.json
    // made one missing cosmetic file (an interrupted write, a locked or
    // half-synced file) delete a game FROM THE LIBRARY: it vanished from the
    // list while its world, events and chat sat intact on disk, and — because
    // the active id then failed the check below — the manifest was repointed at
    // an unrelated game and every runtime write started landing in THAT game's
    // files, overwriting a second save with the first one's state. readGameMeta
    // already fills every field from defaults when the file is absent, so a
    // directory holding a real game.json is listed with a default name rather
    // than dropped.
    if (!fs.existsSync(getGameMetaPath(gameId)) && !fs.existsSync(getGameJsonPath(gameId, "game"))) {
      return null;
    }

    // A process may have died after publishing only part of a journaled turn.
    // The save picker is also a canonical read surface, so recover before it
    // derives date/action/event counts from potentially mixed files.
    try {
      recoverPendingTurnCommit(gameId);
    } catch (error) {
      console.warn(`[library] failed to recover turn-commit journal for ${gameId}:`, error?.message || error);
    }

    const meta = readGameMeta(gameId);
    const assetStatus = getGameAssetStatus(gameId);
    const figures = readGameFigures(gameId);
    // The same shape as a catalog entry when the scenario is gone, so the
    // library never hands out two spellings of "a scenario".
    const scenario = scenarioLookup.get(meta.scenarioId)
      ?? buildScenarioCatalogEntry(meta.scenarioId, { canDelete: false, missing: true });
    const cacheToken = `${gameId}-${meta.updatedAt}`;
    const ownCoverImageUrl = assetStatus.cover
    ? buildGameAssetUrl(gameId, COVER_IMAGE_ASSET_KEY, cacheToken)
    : null;

    return {
      ...meta,
      assetStatus,
      cacheToken,
      canDelete: true,
      country: figures.country,
      controlRevision: figures.controlRevision,
       coverImageUrl: ownCoverImageUrl ?? scenario?.coverImageUrl ?? null,
       currentDate: figures.currentDate,
       eventCount: figures.eventCount,
       ownCoverImageUrl,
       pendingActions: figures.pendingActions,
       round: figures.round,
       ...(figures.standIn ? { standIn: figures.standIn } : {}),
       scenarioAccentColor: scenario?.accentColor ?? meta.accentColor,
       // The first client reader of `missing`: pressing Play on a game whose map
       // is not here has to offer to go and get it rather than open a blank world.
       scenarioMissing: Boolean(scenario?.missing),
       // A scenario that is gone is named by its id, which on a card reads as a
       // typo rather than a map. A game imported without its map knows what the
       // sender called it — show that instead.
       scenarioName: scenario?.missing
       ? meta.importedScenarioName || scenario?.name || meta.scenarioId
       : scenario?.name ?? meta.scenarioId,
    };
  })
  .filter(Boolean);

  const activeGameId = games.some((game) => game.id === manifest.activeGameId)
  ? manifest.activeGameId
  : games[0]?.id ?? "";

  if (activeGameId !== manifest.activeGameId) {
    // Reached when the recorded active game is genuinely gone (deleted outside
    // the app, say) — handing off to another game is right, but doing it in
    // silence is not: from here on every runtime write goes to a DIFFERENT save
    // than the one the player last had open, and the first sign of that used to
    // be another game's data overwritten. Say so where it can be found.
    if (manifest.activeGameId) {
      console.warn(
        `[games] active game "${manifest.activeGameId}" is not in the library`
        + ` — handing off to "${activeGameId || "(none)"}". Game writes now go to that save.`,
      );
    }
    saveGameManifest({
      ...manifest,
      activeGameId,
      order: orderedGameIds,
    });
  }

  return {
    activeGameId,
    games,
  };
};

const getLibraryCatalog = () => {
  const scenarioCatalog = getScenarioCatalog();
  const gameCatalog = getGameCatalog();
  const selectedScenario =
  scenarioCatalog.scenarios.find((scenario) => scenario.id === scenarioCatalog.selectedScenarioId) ??
  scenarioCatalog.scenarios[0] ??
  null;
  const activeGame =
  gameCatalog.games.find((game) => game.id === gameCatalog.activeGameId) ?? gameCatalog.games[0] ?? null;
  const runtimeScenario =
  activeGame && activeGame.scenarioId
  ? scenarioCatalog.scenarios.find((scenario) => scenario.id === activeGame.scenarioId) ?? null
  : null;

  return {
    activeGame,
    activeGameId: gameCatalog.activeGameId,
    activeScenarioId: scenarioCatalog.selectedScenarioId,
    countryNames: { ...COUNTRY_NAME_REGISTRY },
    games: gameCatalog.games,
    runtimeScenario,
    scenarios: scenarioCatalog.scenarios,
    selectedScenario,
    selectedScenarioId: scenarioCatalog.selectedScenarioId,
    token:
    activeGame && runtimeScenario
    ? `${activeGame.cacheToken}-${runtimeScenario.updatedAt || runtimeScenario.cacheToken || ""}`
    : activeGame?.cacheToken ?? "",
  };
};

const getScenarioSummary = (scenarioId) => {
  const catalog = getScenarioCatalog();
  const scenario = catalog.scenarios.find((entry) => entry.id === scenarioId);

  if (!scenario) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }

  return scenario;
};

// A scenario as the library describes it, whether it is in the catalog
// (buildScenarioCatalog) or only named by a game (getGameScenarioSummary,
// buildGameCatalog): one shape, built here and nowhere else.
const buildScenarioCatalogEntry = (scenarioId, { gameCount = 0, canDelete = true, missing = false } = {}) => {
  // Without its language packs, which can be large: a listing says only which
  // languages it has (`languageCodes`), and the packs are read where they are
  // used (getScenarioDetails, readScenarioLanguagePack).
  const meta = withoutScenarioLanguages(readScenarioMeta(scenarioId));
  const assetStatus = getScenarioAssetStatus(scenarioId);
  // A scenario that is not there has no updatedAt of its own — readScenarioMeta
  // mints one per read — so its token is fixed, or it would differ on every call.
  const cacheToken = missing ? `${scenarioId}-missing` : `${scenarioId}-${meta.updatedAt}`;
  return {
    ...meta,
    assetStatus,
    cacheToken,
    canDelete,
    coverImageUrl: assetStatus.cover
      ? buildScenarioAssetUrl(scenarioId, COVER_IMAGE_ASSET_KEY, cacheToken)
      : null,
    gameCount,
    // A scenario that is gone is named by its id, not by the "Modern Day" the
    // defaults would fill in: the editor header and new-game names read
    // scenario.name, and nothing in the client reads `missing`.
    ...(missing ? {
      missing: true,
      name: scenarioId,
      heroTitle: scenarioId,
      subtitle: "No longer in the library",
      heroSubtitle: "No longer in the library",
      description: "This game's scenario is no longer in the library.",
    } : {}),
  };
};

// A save is its game.json, not its scenario. getScenarioSummary throws when the
// scenario a game names is gone - a ported save, a scenario deleted after the
// games made from it - and on the game routes that turned a playable save into
// a 404: the Edit button loaded nothing and reported nothing, because
// openGameEditor swallows the failure into editorError. buildGameCatalog is
// already tolerant here, which is why such a game still LISTS and still PLAYS;
// only the detail read and the update path threw.
//
// Degrade the same way it does: the scenario's own metadata read defensively,
// in the shape a catalog entry has, marked `missing` so a caller can tell. The
// scenario routes keep getScenarioSummary and keep throwing - asking for a
// scenario that is not there is a genuine miss - and so does every runtime
// WRITE (writeRuntimeJsonAsset): a read can borrow a placeholder, a write to
// it would create the scenario directory from nothing.
//
// Cached on the catalogs' schedule: every runtime asset read for such a game
// resolves its scenario, and each resolution stats every uploadable asset.
const getGameScenarioSummary = (scenarioId) => {
  const catalog = getScenarioCatalog();
  const scenario = catalog.scenarios.find((entry) => entry.id === scenarioId);
  if (scenario) return scenario;
  let summary = missingScenarioSummaryCache.get(scenarioId);
  if (!summary) {
    summary = buildScenarioCatalogEntry(scenarioId, { canDelete: false, missing: true });
    missingScenarioSummaryCache.set(scenarioId, summary);
  }
  return summary;
};

const getGameSummary = (gameId) => {
  const catalog = getGameCatalog();
  const game = catalog.games.find((entry) => entry.id === gameId);

  if (!game) {
    throw new Error(`Game not found: ${gameId}`);
  }

  return game;
};

const getScenarioDetails = (scenarioId) => {
  const summary = getScenarioSummary(scenarioId);

  return {
    assetStatus: summary.assetStatus,
    data: {
      actions: readJsonFile(getScenarioJsonPath(scenarioId, "actions"), []),
      advisor: readJsonFile(getScenarioJsonPath(scenarioId, "advisor"), []),
      chat: readJsonFile(getScenarioJsonPath(scenarioId, "chat"), []),
      events: readJsonFile(getScenarioJsonPath(scenarioId, "events"), []),
      game: readJsonFile(getScenarioJsonPath(scenarioId, "game"), {}),
      prompts: readJsonFile(getScenarioJsonPath(scenarioId, "prompts"), {}),
      world: readJsonFile(getScenarioJsonPath(scenarioId, "world"), {}),
    },
    // With its language packs, which the listing leaves out: the editor's
    // Languages tab edits them.
    scenario: { ...summary, ...scenarioLanguagesField(readScenarioMeta(scenarioId).languages) },
  };
};

// One language's pack of a scenario (source -> translation), for a game in
// that language (GET /api/scenarios/:id/languages/:code). Empty when it has
// none.
const readScenarioLanguagePack = (scenarioId, code) => {
  ensureScenarioStore();
  if (!fs.existsSync(getScenarioDirectory(scenarioId))) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }
  return scenarioLanguagePack(readScenarioMeta(scenarioId).languages, code);
};

const getGameDetails = (gameId) => {
  const summary = getGameSummary(gameId);

  return {
    assetStatus: summary.assetStatus,
    data: {
      actions: readJsonFile(getGameJsonPath(gameId, "actions"), []),
      advisor: readJsonFile(getGameJsonPath(gameId, "advisor"), []),
      chat: readJsonFile(getGameJsonPath(gameId, "chat"), []),
      events: readJsonFile(getGameJsonPath(gameId, "events"), []),
      game: readJsonFile(getGameJsonPath(gameId, "game"), {}),
      prompts: readJsonFile(getGameJsonPath(gameId, "prompts"), {}),
      world: readJsonFile(getGameJsonPath(gameId, "world"), {}),
    },
    game: summary,
    scenario: getGameScenarioSummary(summary.scenarioId),
  };
};

const setSelectedScenario = (scenarioId) => {
  ensureScenarioStore();

  if (!fs.existsSync(getScenarioDirectory(scenarioId))) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }

  const manifest = getScenarioManifest();
  manifest.selectedScenarioId = scenarioId;
  manifest.order = resolveOrderedIds(manifest.order, SCENARIOS_DIR, DEFAULT_SCENARIO_ID).filter(
    (entry) => entry !== scenarioId,
  );
  manifest.order.unshift(scenarioId);
  saveScenarioManifest(manifest);
  return getLibraryCatalog();
};

// Play stamps power the main menu's "Last Played"/"Most Played" rows. They
// bypass writeGameMeta/writeScenarioMeta on purpose: those stamp updatedAt
// (which would turn "Last Updated" into "Last Played") and writeScenarioMeta
// marks a hub copy edited on any write it isn't explicitly handed (which would
// take a hub scenario off update tracking just for playing it).
const recordGamePlayed = (gameId) => {
  try {
    const metaPath = getGameMetaPath(gameId);
    const current = readJsonFile(metaPath, {});
    writeJsonFile(metaPath, {
      ...current,
      lastPlayedAt: new Date().toISOString(),
      playCount: normalizePlayCount(current?.playCount) + 1,
    });

    const scenarioId = String(current?.scenarioId ?? "").trim();
    if (scenarioId && fs.existsSync(getScenarioDirectory(scenarioId))) {
      const scenarioMetaPath = getScenarioMetaPath(scenarioId);
      const scenarioMeta = readJsonFile(scenarioMetaPath, {});
      writeJsonFile(scenarioMetaPath, {
        ...scenarioMeta,
        playCount: normalizePlayCount(scenarioMeta?.playCount) + 1,
      });
    }
  } catch {
    // Stamping is best-effort — never block activating a game over it.
  }
};

// While this computer hosts a shared game, the game it hosts stays the open
// one. The host's engine window (src/multiplayer/host/engineMain.js) runs the
// campaign that was open when the hosting began and stamps every turn with its
// id. Every page this server serves shares the one open game, so a second
// window on the same computer joining the host's own lobby (it makes a
// stand-in game and opens it) switched the game under the engine, and from
// then on each save the host made was refused: "Turn commit belongs to game A,
// but B is active". The orders, the seats and the round itself were lost.
//
// server.js gives the check (it knows whether the engine window is open); it
// returns the reason the open game may not change, or "".
let activeGameHold = () => "";
const setActiveGameHold = (check) => {
  activeGameHold = typeof check === "function" ? check : () => "";
};
// Throws when `nextGameId` would take the place of a game that is held open.
// Nothing is held when no game is open, or when the open game is the one named.
const assertActiveGameMayChange = (nextGameId) => {
  const reason = String(activeGameHold() || "");
  if (!reason) return;
  const openGameId = getGameManifest().activeGameId;
  if (!openGameId || openGameId === nextGameId) return;
  throw new Error(reason);
};

const setActiveGame = (gameId) => {
  ensureGameStore();

  if (!fs.existsSync(getGameDirectory(gameId))) {
    throw new Error(`Game not found: ${gameId}`);
  }
  assertActiveGameMayChange(gameId);

  const manifest = getGameManifest();
  manifest.activeGameId = gameId;
  manifest.order = resolveOrderedIds(manifest.order, GAMES_DIR, DEFAULT_GAME_ID).filter(
    (entry) => entry !== gameId,
  );
  manifest.order.unshift(gameId);
  saveGameManifest(manifest);
  recordGamePlayed(gameId);
  return getLibraryCatalog();
};

const mergeJsonAsset = (targetPath, patch, fallback) => {
  const current = readJsonFile(targetPath, fallback);
  const next =
  patch && typeof patch === "object" && !Array.isArray(patch)
  ? { ...current, ...patch }
  : cloneJson(patch);

  writeJsonFile(targetPath, next);
  return next;
};

const createScenario = ({
  accentColor,
  countryNameOverrides,
  description,
  eyebrow,
  features,
  heroSubtitle,
  heroTitle,
  id,
  languages,
  music,
  name,
  seedScenarioId,
  setActive,
  subtitle,
} = {}) => {
  ensureScenarioStore();

  const scenarioId = ensureUniqueId(id || name || "scenario", "scenario");
  const scenarioDir = getScenarioDirectory(scenarioId);
  const sourceScenario =
  seedScenarioId && fs.existsSync(getScenarioDirectory(seedScenarioId))
  ? getScenarioSummary(seedScenarioId)
  : null;

  if (sourceScenario) {
    const sourceWorld = readJsonFile(getScenarioJsonPath(seedScenarioId, "world"), {});
    const sourceGame = readJsonFile(getScenarioJsonPath(seedScenarioId, "game"), {});
    const sourceSnapshot = {
      actions: readJsonFile(getScenarioJsonPath(seedScenarioId, "actions"), []),
      chat: readJsonFile(getScenarioJsonPath(seedScenarioId, "chat"), []),
      world: sourceWorld,
    };
    const seededGame = scenarioLooksLikeRuntimeSnapshot(sourceSnapshot)
      ? buildFreshGameSeedFromScenario({ baseGame: readDefaultScenarioJsonAsset("game"), scenarioGame: sourceGame })
      : sourceGame;
    assertFreshScenarioTreasurySeed(sourceWorld, seededGame?.gameDate);
  }

  ensureDirectory(scenarioDir);
  ensureDirectory(path.join(scenarioDir, "storage"));

  if (sourceScenario) {
    seedScenarioJsonFilesFromScenario(scenarioId, seedScenarioId);
  } else {
    // Seed from the built-in scenario's files: its world and game state...
    for (const [assetKey] of Object.entries(JSON_ASSET_FILES)) {
      if (assetKey === "world") {
        const baseWorld = readJsonFile(getScenarioJsonPath(DEFAULT_SCENARIO_ID, assetKey), JSON_ASSET_DEFAULTS.world);
        writeJsonFile(getScenarioJsonPath(scenarioId, assetKey), blankScenarioWorld(baseWorld));
        continue;
      }
      copyJsonFile(
        getScenarioJsonPath(DEFAULT_SCENARIO_ID, assetKey),
                   getScenarioJsonPath(scenarioId, assetKey),
                   JSON_ASSET_DEFAULTS[assetKey],
      );
    }
    // ...and its map. A scenario made from scratch starts as the built-in world
    // — its regions, its cities, its colours, its flags — not the stock GADM
    // world, so the Workshop opens on the same map the game shows.
    for (const [assetKey] of Object.entries(OPTIONAL_JSON_ASSET_FILES)) {
      copyFileIfPresent(
        getScenarioJsonPath(DEFAULT_SCENARIO_ID, assetKey),
        getScenarioJsonPath(scenarioId, assetKey),
      );
    }
    for (const [assetKey] of Object.entries(SCENARIO_GEOJSON_ASSET_FILES)) {
      copyFileIfPresent(
        getScenarioUploadPath(DEFAULT_SCENARIO_ID, assetKey),
        getScenarioUploadPath(scenarioId, assetKey),
      );
    }
  }

  const createdAt = new Date().toISOString();
  writeJsonFile(getScenarioMetaPath(scenarioId), {
    accentColor: accentOrDefault(accentColor, DEFAULT_SCENARIO_META.accentColor),
                coverImageContentType: sourceScenario?.coverImageContentType ?? null,
                features: normalizeFeatureSettings(features ?? sourceScenario?.features),
                countryNameOverrides:
                countryNameOverrides && typeof countryNameOverrides === "object"
                ? countryNameOverrides
                : {},
                createdAt,
                description:
                String(description ?? "").trim() ||
                String(subtitle ?? "").trim() ||
                String(name ?? "").trim() ||
                DEFAULT_SCENARIO_META.description,
                eyebrow: String(eyebrow ?? "").trim() || DEFAULT_SCENARIO_META.eyebrow,
                heroSubtitle:
                String(heroSubtitle ?? "").trim() ||
                String(description ?? "").trim() ||
                String(subtitle ?? "").trim() ||
                sourceScenario?.heroSubtitle ||
                DEFAULT_SCENARIO_META.heroSubtitle,
                heroTitle:
                String(heroTitle ?? "").trim() ||
                String(name ?? "").trim() ||
                sourceScenario?.heroTitle ||
                DEFAULT_SCENARIO_META.heroTitle,
                // A bundle's music, or the music of the scenario this one is a copy of.
                ...scenarioMusicField(music !== undefined ? music : sourceScenario?.music),
                // A bundle's language packs, or those of the scenario this one
                // is a copy of (which its listing leaves out).
                ...scenarioLanguagesField(languages !== undefined ? languages
                  : sourceScenario ? readScenarioMeta(seedScenarioId).languages : null),
                name: String(name ?? "").trim() || "Custom Scenario",
                subtitle:
                String(subtitle ?? "").trim() ||
                String(description ?? "").trim() ||
                sourceScenario?.subtitle ||
                DEFAULT_SCENARIO_META.subtitle,
                updatedAt: createdAt,
  });

  const manifest = getScenarioManifest();
  manifest.order = resolveOrderedIds(manifest.order, SCENARIOS_DIR, DEFAULT_SCENARIO_ID).filter(
    (entry) => entry !== scenarioId,
  );
  manifest.order.unshift(scenarioId);
  if (setActive) {
    manifest.selectedScenarioId = scenarioId;
  }
  saveScenarioManifest(manifest);

  return getScenarioDetails(scenarioId);
};

const createGame = ({
  accentColor,
  description,
  eyebrow,
  features,
  gamePatch,
  heroSubtitle,
  heroTitle,
  id,
  name,
  scenarioId,
  seedGameId,
  setActive,
  subtitle,
  treasuryReview,
} = {}) => {
  ensureGameStore();

  assertEconomicDisplayCurrencyChoice(gamePatch);
  const resolvedGameId = ensureUniqueId(id || name || "game", "game");
  const gameDir = getGameDirectory(resolvedGameId);
  // Refused before anything is on disk: a game made to be opened at once.
  if (setActive) assertActiveGameMayChange(resolvedGameId);

  // Everything that can refuse the request is resolved before anything is on
  // disk. A clone used to copy the source's files — game.json included — and
  // only then look its scenario up, which throws when the scenario is gone; the
  // half-made directory then listed as a "Modern Day Session" holding a copy
  // of that campaign. A copy's scenario is looked up the way its source is
  // (getGameScenarioSummary): a save whose map is missing still clones.
  let sourceScenario = null;
  let sourceGame = null;
  const requestedSeedGameId = String(seedGameId ?? "").trim();
  const cloning = Boolean(requestedSeedGameId);
  if (cloning && !fs.existsSync(getGameDirectory(requestedSeedGameId))) {
    throw new Error(`Game not found: ${requestedSeedGameId}`);
  }
  const nextScenarioId = String(scenarioId ?? DEFAULT_SCENARIO_ID).trim() || DEFAULT_SCENARIO_ID;

  if (cloning) {
    sourceGame = getGameSummary(requestedSeedGameId);
  } else {
    sourceScenario = getScenarioSummary(nextScenarioId);
  }
  const scenarioSummary = sourceScenario ?? getGameScenarioSummary(sourceGame.scenarioId);
  const seedName = sourceGame?.name ?? scenarioSummary.name;

  try {
  ensureDirectory(gameDir);
  ensureDirectory(path.join(gameDir, "storage"));

  if (cloning) {
    seedGameJsonFilesFromGame(resolvedGameId, requestedSeedGameId);
  } else {
    seedGameJsonFilesFromScenario(resolvedGameId, nextScenarioId);
  }

  // The starting country and difficulty the player picked, written before the
  // game can become the active one. They used to follow in a second request,
  // after `setActive` had already switched to the game — so the opening cover
  // and the HUD named the scenario's default country (Modern Day's United
  // States) until the patch landed. Same merge and canonicalisation as
  // updateGame's gamePatch.
  if (gamePatch && typeof gamePatch === "object") {
    mergeJsonAsset(
      getGameJsonPath(resolvedGameId, "game"),
      canonicalizeGameCountry(gamePatch, readJsonFile(getGameJsonPath(resolvedGameId, "world"), JSON_ASSET_DEFAULTS.world)),
      JSON_ASSET_DEFAULTS.game,
    );
  }

  // Seed copies (not deliberate game-to-game clones) cannot import a prior
  // fiscal settlement or start an activated ledger on a different date.
  if (!cloning) {
    const freshWorld = readJsonFile(getGameJsonPath(resolvedGameId, "world"), JSON_ASSET_DEFAULTS.world);
    const freshGame = readJsonFile(getGameJsonPath(resolvedGameId, "game"), JSON_ASSET_DEFAULTS.game);
    const freshDate = freshGame?.gameDate;
    assertFreshScenarioTreasurySeed(freshWorld, freshDate);
    const statsDefinition = readJsonFile(getGameJsonPath(resolvedGameId, "stats"), null);
    const sourceWorld = readJsonFile(getScenarioJsonPath(nextScenarioId, "world"), JSON_ASSET_DEFAULTS.world);
    const openingWorld = seedOpeningEconomy(freshWorld, sourceWorld, statsDefinition, freshGame, nextScenarioId);
    const growthSeed = seedCustomStatGrowth(openingWorld, statsDefinition);
    if (growthSeed !== freshWorld) writeJsonFile(getGameJsonPath(resolvedGameId, "world"), growthSeed);
    // The scenario's claim alone is not consent to run a cash-settling game.
    // Check the new-game request against its CURRENT authored source.
    assertTreasuryIntakeReview(
      sourceWorld, nextScenarioId, freshDate, treasuryReview,
    );
  }

  const createdAt = new Date().toISOString();

  writeJsonFile(getGameMetaPath(resolvedGameId), {
    features: normalizeFeatureOverrides(features ?? sourceGame?.features),
    accentColor:
    String(accentColor ?? "").trim() ||
    sourceGame?.accentColor ||
    scenarioSummary.accentColor ||
    DEFAULT_GAME_META.accentColor,
    createdAt,
    description:
    String(description ?? "").trim() ||
    sourceGame?.description ||
    scenarioSummary.description ||
    DEFAULT_GAME_META.description,
    eyebrow:
    String(eyebrow ?? "").trim() ||
    sourceGame?.eyebrow ||
    DEFAULT_GAME_META.eyebrow,
    heroSubtitle:
    String(heroSubtitle ?? "").trim() ||
    sourceGame?.heroSubtitle ||
    scenarioSummary.heroSubtitle ||
    DEFAULT_GAME_META.heroSubtitle,
    heroTitle:
    String(heroTitle ?? "").trim() ||
    sourceGame?.heroTitle ||
    scenarioSummary.heroTitle ||
    DEFAULT_GAME_META.heroTitle,
    name: String(name ?? "").trim() || `${seedName} Session`,
                scenarioId: scenarioSummary.id,
                coverImageContentType: sourceGame?.coverImageContentType ?? null,
                // What the source's sender called its scenario: the copy of a
                // game imported without its map is named by it the same way.
                importedScenarioName: sourceGame?.importedScenarioName ?? null,
                importedScenarioOrigin: sourceGame?.importedScenarioOrigin ?? null,
                subtitle:
                String(subtitle ?? "").trim() ||
                sourceGame?.subtitle ||
                scenarioSummary.subtitle ||
                DEFAULT_GAME_META.subtitle,
                updatedAt: createdAt,
  });
  } catch (error) {
    // A game directory with a game.json lists as a game, meta or not.
    fs.rmSync(gameDir, { recursive: true, force: true });
    invalidateCatalogs();
    throw error;
  }

  const manifest = getGameManifest();
  manifest.order = resolveOrderedIds(manifest.order, GAMES_DIR, DEFAULT_GAME_ID).filter(
    (entry) => entry !== resolvedGameId,
  );
  manifest.order.unshift(resolvedGameId);
  if (setActive) {
    manifest.activeGameId = resolvedGameId;
  }
  saveGameManifest(manifest);
  if (setActive) {
    recordGamePlayed(resolvedGameId);
  }

  return getGameDetails(resolvedGameId);
};

// The hub bookkeeping a scenario write may carry is picked by
// server/hubProvenance.js (pickHubProvenance), for this store and the web
// store alike: hubOrigin only as null, which unlinks the scenario from the post
// it was downloaded from (a write that tries to link one is refused),
// hubPublished (the player's own posts) and hubReviews (suggestions reviewed).
const updateScenario = (scenarioId, body = {}, { bundleReplacement = false } = {}) => {
  const {
    accentColor,
    countryNameOverrides,
    description,
    eyebrow,
    features,
    game,
    gamePatch,
    heroSubtitle,
    heroTitle,
    languages,
    music,
    name,
    prompts,
    promptsPatch,
    setActive,
    storage,
    statsDefinition,
    subtitle,
    world,
    worldPatch,
  } = body ?? {};
  assertEconomicDisplayCurrencyChoice(game);
  assertEconomicDisplayCurrencyChoice(gamePatch);
  ensureScenarioStore();

  if (!fs.existsSync(getScenarioDirectory(scenarioId))) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }

  if (Object.hasOwn(body, "reconcileStartingDiplomacy")) {
    const worldPath = getScenarioJsonPath(scenarioId, "world");
    const savedWorld = readJsonFile(worldPath, JSON_ASSET_DEFAULTS.world);
    const savedGame = readJsonFile(getScenarioJsonPath(scenarioId, "game"), JSON_ASSET_DEFAULTS.game);
    const nextWorld = applyReviewedScenarioDiplomacy(scenarioId, savedWorld, savedGame, body);
    // The ledgers and removal of the old seeds share one atomic file replacement.
    // No unrelated scenario asset is rewritten by this transaction.
    writeJsonFileAtomic(worldPath, nextWorld);
    invalidateOwnerSchemaCache("scenario", scenarioId);
    writeScenarioMeta(scenarioId, {});
    return getScenarioDetails(scenarioId);
  }

  // A write that only records hub bookkeeping is not an edit: it must not stamp
  // updatedAt, and must not mark a downloaded copy as changed.
  const provenance = pickScenarioBookkeeping(body);
  const edits = [accentColor, countryNameOverrides, description, eyebrow, features, game, gamePatch, heroSubtitle,
    heroTitle, languages, music, name, prompts, promptsPatch, storage, statsDefinition, subtitle, world, worldPatch].some((value) => value !== undefined);
  if (Object.keys(provenance).length && !edits) {
    writeScenarioMeta(scenarioId, provenance, { touch: false });
    if (setActive) setSelectedScenario(scenarioId);
    return getScenarioDetails(scenarioId);
  }

  if (!bundleReplacement && (world || worldPatch || game || gamePatch)) {
    assertScenarioDiplomaticHistoryPatch(readJsonFile(getScenarioJsonPath(scenarioId,"world"),JSON_ASSET_DEFAULTS.world),
      readJsonFile(getScenarioJsonPath(scenarioId,"game"),JSON_ASSET_DEFAULTS.game),body);
  }
  if (statsDefinition !== undefined && statsDefinition !== null) assertCustomStatsAsset(statsDefinition);
  if (world || worldPatch || statsDefinition !== undefined) {
    const savedWorld=readJsonFile(getScenarioJsonPath(scenarioId,"world"),JSON_ASSET_DEFAULTS.world);
    const nextWorld=canonicalizeWorldCountryRefs(world??{...savedWorld,...worldPatch});
    if(nextWorld.startingStatBaselines!==undefined)assertScenarioBaselineDefinition(nextWorld,statsDefinition===undefined?readJsonFile(getScenarioJsonPath(scenarioId,"stats"),null):statsDefinition);
  }
  const currentMeta = readScenarioMeta(scenarioId);
  writeScenarioMeta(scenarioId, {
    accentColor: String(accentColor ?? currentMeta.accentColor).trim() || currentMeta.accentColor,
                    countryNameOverrides:
                    countryNameOverrides && typeof countryNameOverrides === "object"
                    ? countryNameOverrides
                    : currentMeta.countryNameOverrides,
                    features: features !== undefined ? normalizeFeatureSettings(features) : currentMeta.features,
                    description: String(description ?? currentMeta.description).trim() || currentMeta.description,
                    eyebrow: String(eyebrow ?? currentMeta.eyebrow).trim() || currentMeta.eyebrow,
                    heroSubtitle:
                    String(heroSubtitle ?? currentMeta.heroSubtitle).trim() || currentMeta.heroSubtitle,
                    heroTitle: String(heroTitle ?? currentMeta.heroTitle).trim() || currentMeta.heroTitle,
                    // null takes the music away; a save that does not mention it keeps it.
                    ...(music !== undefined ? { music } : {}),
                    // The same for its language packs.
                    ...(languages !== undefined ? { languages } : {}),
                    name: String(name ?? currentMeta.name).trim() || currentMeta.name,
                    subtitle: String(subtitle ?? currentMeta.subtitle).trim() || currentMeta.subtitle,
  });

  // The world this update's country references resolve against: the one being
  // written in the same call if there is one, else what is already on disk. It is
  // needed even for the game write — game.country is an owner reference, and a
  // preset's "ROM" reaches "Roman Empire" only through its polityOverrides.
  // A worldPatch is merged into the stored world, so that world is the context:
  // the patch alone carries no polities and no ownerSchema.
  const scenarioWorldContext = () =>
    (world && typeof world === "object" ? world
      : worldPatch && typeof worldPatch === "object"
        ? { ...readJsonFile(getScenarioJsonPath(scenarioId, "world"), JSON_ASSET_DEFAULTS.world), ...worldPatch }
        : readJsonFile(getScenarioJsonPath(scenarioId, "world"), JSON_ASSET_DEFAULTS.world));

  if (game && typeof game === "object") {
    writeJsonFile(getScenarioJsonPath(scenarioId, "game"), canonicalizeGameCountry(game, scenarioWorldContext()));
  } else if (gamePatch && typeof gamePatch === "object") {
    mergeJsonAsset(
      getScenarioJsonPath(scenarioId, "game"),
      canonicalizeGameCountry(gamePatch, scenarioWorldContext()),
      JSON_ASSET_DEFAULTS.game,
    );
  }

  if (prompts && typeof prompts === "object") {
    writeJsonFile(getScenarioJsonPath(scenarioId, "prompts"), prompts);
  } else if (promptsPatch && typeof promptsPatch === "object") {
    mergeJsonAsset(
      getScenarioJsonPath(scenarioId, "prompts"),
                   promptsPatch,
                   JSON_ASSET_DEFAULTS.prompts,
    );
  }

  if (world && typeof world === "object") {
    writeJsonFile(getScenarioJsonPath(scenarioId, "world"), canonicalizeWorldCountryRefs(world));
    invalidateOwnerSchemaCache("scenario", scenarioId);
  } else if (worldPatch && typeof worldPatch === "object") {
    const worldPath = getScenarioJsonPath(scenarioId, "world");
    const currentWorld = readJsonFile(worldPath, JSON_ASSET_DEFAULTS.world);
    const mergedWorld = !Array.isArray(worldPatch) ? { ...currentWorld, ...worldPatch } : cloneJson(worldPatch);
    writeJsonFile(worldPath, canonicalizeWorldCountryRefs(mergedWorld));
    invalidateOwnerSchemaCache("scenario", scenarioId);
  }

  if (storage && typeof storage === "object") {
    for (const [assetKey, value] of Object.entries(storage)) {
      if (Object.hasOwn(STORAGE_JSON_ASSET_FILES, assetKey)) {
        writeJsonFile(getScenarioJsonPath(scenarioId, assetKey), value);
      }
    }
  }

  // Baselines and their definition are prevalidated together above. Keep the
  // existing scenario save boundary; desktop multi-file crash atomicity is
  // handled by the separate persistence workstream.
  if(statsDefinition!==undefined){
    const statsPath=getScenarioJsonPath(scenarioId,"stats");
    if(statsDefinition===null)removeFileIfPresent(statsPath);
    else writeJsonFile(statsPath,statsDefinition);
  }

  // Bookkeeping riding along with an edit lands after it, as written.
  if (Object.keys(provenance).length) writeScenarioMeta(scenarioId, provenance, { touch: false });

  if (setActive) {
    setSelectedScenario(scenarioId);
  }

  return getScenarioDetails(scenarioId);
};

const updateGame = (
  gameId,
  {
    accentColor,
    archived,
    description,
    eyebrow,
    features,
    game,
    gamePatch,
    heroSubtitle,
    heroTitle,
    name,
    prompts,
    promptsPatch,
    scenarioId,
    setActive,
    storage,
    subtitle,
    world,
    worldPatch,
  } = {},
  { controlSession } = {},
) => {
  assertEconomicDisplayCurrencyChoice(game);
  assertEconomicDisplayCurrencyChoice(gamePatch);
  ensureGameStore();

  if (!fs.existsSync(getGameDirectory(gameId))) {
    throw new Error(`Game not found: ${gameId}`);
  }
  // Refused before anything is written: an edit that also opens the game.
  if (setActive) assertActiveGameMayChange(gameId);
  recoverPendingTurnCommit(gameId);
  if (game || gamePatch || world || worldPatch || storage) {
    const current = readJsonFile(getGameJsonPath(gameId, "game"), {});
    // The page epoch fences the open campaign. A closed save edited from the
    // library has no page bound to it; a session, when one is offered, is checked.
    if (controlSession !== undefined || getActiveGameSummary()?.id === gameId) {
      assertControlSession(controlSession, gameId, current);
    }
    if (game || gamePatch) {
      assertUnchangedControl(current, game ?? { ...current, ...gamePatch });
    }
  }

  // Re-pointing a game at another scenario: "Import & play" on a game whose map
  // this library lacked, once the map is here. Only ever at a scenario this
  // library holds, checked before anything is written. The imported map may
  // have been given a different id; dropped until now, so the game went on
  // naming the id that is not here.
  const nextScenarioId = scenarioId === undefined ? "" : String(scenarioId ?? "").trim();
  if (scenarioId !== undefined && (!nextScenarioId || !fs.existsSync(getScenarioMetaPath(nextScenarioId)))) {
    throw new Error(`Scenario not found: ${nextScenarioId}`);
  }

  const currentMeta = readGameMeta(gameId);
  writeGameMeta(gameId, {
    ...(nextScenarioId ? { scenarioId: nextScenarioId } : {}),
    accentColor: String(accentColor ?? currentMeta.accentColor).trim() || currentMeta.accentColor,
                archived: typeof archived === "boolean" ? archived : currentMeta.archived,
                features: features !== undefined ? normalizeFeatureOverrides(features) : currentMeta.features,
                description: String(description ?? currentMeta.description).trim() || currentMeta.description,
                eyebrow: String(eyebrow ?? currentMeta.eyebrow).trim() || currentMeta.eyebrow,
                heroSubtitle:
                String(heroSubtitle ?? currentMeta.heroSubtitle).trim() || currentMeta.heroSubtitle,
                heroTitle: String(heroTitle ?? currentMeta.heroTitle).trim() || currentMeta.heroTitle,
                name: String(name ?? currentMeta.name).trim() || currentMeta.name,
                subtitle: String(subtitle ?? currentMeta.subtitle).trim() || currentMeta.subtitle,
  });

  // Archiving the game you are currently IN would hide it from the library while
  // leaving it active: the player is dropped into a session they can no longer
  // see, or switch away from, because switching happens from the list it just
  // left. Hand the active slot to the most recently played game that is still
  // visible. Enforced here rather than in the UI so a direct API call cannot
  // skip it, and only on the archive transition so unarchiving stays inert.
  if (archived === true && !currentMeta.archived) {
    const manifest = getGameManifest();
    if (manifest.activeGameId === gameId) {
      const fallback = resolveOrderedIds(manifest.order, GAMES_DIR, DEFAULT_GAME_ID)
        .filter((id) => id !== gameId && fs.existsSync(getGameMetaPath(id)))
        .map((id) => readGameMeta(id))
        .filter((meta) => !meta.archived)
        .sort((left, right) => String(right.lastPlayedAt ?? "").localeCompare(String(left.lastPlayedAt ?? "")))[0];
      // Only reassign when there is somewhere to go. Archiving the LAST visible
      // game leaves it active on purpose: you have to be in some game, and it is
      // still reachable and marked Current on the Archived shelf. Blanking the id
      // instead would just make buildGameCatalog re-elect games[0] anyway, which
      // is the same outcome reached by accident.
      if (fallback) saveGameManifest({ ...manifest, activeGameId: fallback.id });
    }
  }

  // See the note in updateScenario: game.country is an owner reference and needs
  // the world to resolve a preset's polity.
  // A worldPatch is merged into the stored world, so that world is the context:
  // the patch alone carries no polities and no ownerSchema.
  const gameWorldContext = () =>
    (world && typeof world === "object" ? world
      : worldPatch && typeof worldPatch === "object"
        ? { ...readJsonFile(getGameJsonPath(gameId, "world"), JSON_ASSET_DEFAULTS.world), ...worldPatch }
        : readJsonFile(getGameJsonPath(gameId, "world"), JSON_ASSET_DEFAULTS.world));

  if (game && typeof game === "object") {
    writeJsonFile(getGameJsonPath(gameId, "game"), canonicalizeGameCountry(game, gameWorldContext()));
  } else if (gamePatch && typeof gamePatch === "object") {
    mergeJsonAsset(
      getGameJsonPath(gameId, "game"),
      canonicalizeGameCountry(gamePatch, gameWorldContext()),
      JSON_ASSET_DEFAULTS.game,
    );
  }

  if (prompts && typeof prompts === "object") {
    writeJsonFile(getGameJsonPath(gameId, "prompts"), prompts);
  } else if (promptsPatch && typeof promptsPatch === "object") {
    mergeJsonAsset(getGameJsonPath(gameId, "prompts"), promptsPatch, JSON_ASSET_DEFAULTS.prompts);
  }

  if (world && typeof world === "object") {
    writeJsonFile(getGameJsonPath(gameId, "world"), canonicalizeWorldCountryRefs(world));
    invalidateOwnerSchemaCache("game", gameId);
  } else if (worldPatch && typeof worldPatch === "object") {
    const worldPath = getGameJsonPath(gameId, "world");
    const currentWorld = readJsonFile(worldPath, JSON_ASSET_DEFAULTS.world);
    const mergedWorld = !Array.isArray(worldPatch) ? { ...currentWorld, ...worldPatch } : cloneJson(worldPatch);
    writeJsonFile(worldPath, canonicalizeWorldCountryRefs(mergedWorld));
    invalidateOwnerSchemaCache("game", gameId);
  }

  if (storage && typeof storage === "object") {
    for (const [assetKey, value] of Object.entries(storage)) {
      if (Object.hasOwn(STORAGE_JSON_ASSET_FILES, assetKey)) {
        writeJsonFile(getGameJsonPath(gameId, assetKey), value);
      }
    }
  }

  if (setActive) {
    setActiveGame(gameId);
  }

  return getGameDetails(gameId);
};

// Soft-delete: move a scenario/game directory into <data dir>/.trash instead
// of unlinking it, so an accidental delete (or, before the traversal fix, a
// malicious one) is recoverable. On desktop the data dir is
// <userData>/server/data (OH_DATA_DIR), so .trash sits there. listTrash,
// restoreFromTrash and emptyTrash below are how it is listed, restored and
// emptied; before them only someone who knew the folder layout could.
const TRASH_DIR = path.join(SERVER_DATA_DIR, ".trash");

// Synchronous pause for the retry loops below — the delete handler is sync
// end to end, and a rare delete briefly blocking the event loop is fine.
const sleepMsSync = (ms) => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // SharedArrayBuffer unavailable — skip the pause and just retry sooner.
  }
};

const moveDirectoryToTrash = (sourceDir, kind, id) => {
  ensureDirectory(TRASH_DIR);
  const safeId = String(id).replace(/[^a-z0-9_-]+/gi, "_").slice(0, 60) || "item";
  let dest = path.join(TRASH_DIR, `${kind}-${safeId}`);
  let n = 2;
  while (fs.existsSync(dest)) dest = path.join(TRASH_DIR, `${kind}-${safeId}-${n++}`);

  // Windows refuses to rename a directory while ANY process holds ANY file
  // inside it open — a client poll reading world.json mid-request, the search
  // indexer, OneDrive (the game often lives under Downloads). Those handles
  // are usually gone in milliseconds, so retry the atomic rename briefly...
  let renameError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      fs.renameSync(sourceDir, dest);
      markTrashEntry(dest, kind, id);
      return;
    } catch (error) {
      if (!["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"].includes(error?.code)) throw error;
      renameError = error;
      if (attempt < 3) sleepMsSync(150);
    }
  }

  // ...and when a handle outlives the retries, fall back to copy + per-file
  // delete. Unlike the directory rename, deleting individual files succeeds
  // alongside delete-sharing handles, and rmSync's own retries ride out the
  // stragglers. The copy lands in .trash first, so the soft-delete contract
  // (recoverable by hand) holds on this path too.
  let copied = false;
  try {
    fs.cpSync(sourceDir, dest, { recursive: true });
    copied = true;
    fs.rmSync(sourceDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    markTrashEntry(dest, kind, id);
  } catch (error) {
    // A copy that did not finish is not a trash entry (the original is still
    // whole), and left there it would list, and restore, as half a save.
    if (!copied) {
      try {
        fs.rmSync(dest, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
      } catch {
        // Leave it; the original is intact either way.
      }
    }
    throw new Error(
      `Windows is blocking the delete of "${id}" — another program holds its files open ` +
        `(an indexing/sync tool, or a request in flight). Close it or restart the server, ` +
        `then delete again. (${error?.code || renameError?.code || "EPERM"})`,
    );
  }
};

// What was deleted and when, beside it in its trash entry: the entry's own name
// is a sanitised id with a collision suffix, and a directory's mtime is not the
// time it was moved.
const TRASH_MARKER_FILE = ".deleted.json";
const TRASH_KINDS = new Set(["scenario", "game"]);
// How long a deleted game or scenario can be restored before the server
// deletes it for good at startup (purgeOldTrash). The delete confirmation and
// the Recently deleted shelf say so.
const TRASH_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const markTrashEntry = (dest, kind, id, at = new Date()) => {
  try {
    fs.writeFileSync(
      path.join(dest, TRASH_MARKER_FILE),
      JSON.stringify({ deletedAt: at.toISOString(), id: String(id), kind }),
      "utf-8",
    );
  } catch {
    // Best effort: an unmarked entry is still listed, from its name and mtime.
  }
};

const directoryBytes = (dir) => {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) total += directoryBytes(target);
    else if (entry.isFile()) total += fs.statSync(target).size;
  }
  return total;
};

const describeTrashEntry = (entry) => {
  const dir = path.join(TRASH_DIR, entry);
  const marker = readJsonFile(path.join(dir, TRASH_MARKER_FILE), null);
  const kind = TRASH_KINDS.has(marker?.kind) ? marker.kind : entry.split("-")[0];
  if (!TRASH_KINDS.has(kind)) return null;
  const id = String(marker?.id ?? "").trim() || entry.slice(kind.length + 1);
  const meta = readJsonFile(path.join(dir, kind === "game" ? "game-instance.json" : "scenario.json"), {});
  return {
    bytes: directoryBytes(dir),
    deletedAt: String(marker?.deletedAt ?? "").trim() || fs.statSync(dir).mtime.toISOString(),
    entry,
    id,
    kind,
    name: String(meta?.name ?? "").trim() || id,
    ...(kind === "game" ? { scenarioId: String(meta?.scenarioId ?? "").trim() || DEFAULT_SCENARIO_ID } : {}),
  };
};

// One entry that cannot be read is left out, not a failed list.
const describeTrashEntrySafely = (entry) => {
  try {
    return describeTrashEntry(entry);
  } catch (error) {
    console.warn(`[trash] ${entry}: ${error.message}`);
    return null;
  }
};

// Everything in .trash, most recently deleted first.
const listTrash = () => {
  if (!fs.existsSync(TRASH_DIR)) return [];
  return fs
    .readdirSync(TRASH_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => describeTrashEntrySafely(entry.name))
    .filter(Boolean)
    .sort((left, right) => right.deletedAt.localeCompare(left.deletedAt));
};

// Puts one entry back under its old id, or the next free one if that id has
// been taken since. A restored game whose scenario is gone lists and plays the
// way any such game does.
const restoreFromTrash = (entry) => {
  const source = resolveWithinDirectory(TRASH_DIR, String(entry ?? ""), "trash entry");
  const described = fs.existsSync(source) ? describeTrashEntry(path.basename(source)) : null;
  if (!described) throw new Error(`Not in the trash: ${entry}`);

  const { kind } = described;
  if (kind === "game") ensureGameStore();
  else ensureScenarioStore();
  const id = ensureUniqueId(described.id, kind);
  const target = kind === "game" ? getGameDirectory(id) : getScenarioDirectory(id);

  // The same short retry moveDirectoryToTrash makes for a handle held open.
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(source, target);
      break;
    } catch (error) {
      if (attempt >= 3 || !["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"].includes(error?.code)) throw error;
      sleepMsSync(150);
    }
  }
  removeFileIfPresent(path.join(target, TRASH_MARKER_FILE));

  if (kind === "game") {
    invalidateOwnerSchemaCache("game", id);
    gameFiguresCache.delete(id);
    const manifest = getGameManifest();
    manifest.order = [id, ...resolveOrderedIds(manifest.order, GAMES_DIR, DEFAULT_GAME_ID).filter((other) => other !== id)];
    saveGameManifest(manifest);
  } else {
    invalidateOwnerSchemaCache("scenario", id);
    const manifest = getScenarioManifest();
    manifest.order = [id, ...resolveOrderedIds(manifest.order, SCENARIOS_DIR, DEFAULT_SCENARIO_ID).filter((other) => other !== id)];
    saveScenarioManifest(manifest);
  }
  invalidateCatalogs();
  return { id, kind, library: getLibraryCatalog() };
};

// Deletes everything in .trash for good, or only the games or the scenarios
// (each shelf empties its own kind).
const emptyTrash = ({ kind = "" } = {}) => {
  const entries = listTrash().filter((described) => !kind || described.kind === kind);
  let bytes = 0;
  for (const described of entries) {
    fs.rmSync(path.join(TRASH_DIR, described.entry), { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    bytes += described.bytes;
  }
  return { bytes, removed: entries.length };
};

// Run at startup: deletes for good what was deleted more than TRASH_KEEP_DAYS
// ago. An entry from before deletes were dated has no marker, and its
// directory's mtime is when its files last changed, not when it was deleted,
// so it is dated now instead: its days start today rather than it vanishing
// on the first start of this version.
const purgeOldTrash = ({ now = Date.now() } = {}) => {
  if (!fs.existsSync(TRASH_DIR)) return { bytes: 0, removed: 0 };
  const cutoff = now - TRASH_KEEP_DAYS * DAY_MS;
  let bytes = 0;
  let removed = 0;
  for (const entry of fs.readdirSync(TRASH_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(TRASH_DIR, entry.name);
    try {
      const deletedAt = Date.parse(String(readJsonFile(path.join(dir, TRASH_MARKER_FILE), null)?.deletedAt ?? ""));
      if (!Number.isFinite(deletedAt)) {
        const described = describeTrashEntry(entry.name);
        if (described) markTrashEntry(dir, described.kind, described.id, new Date(now));
        continue;
      }
      if (deletedAt >= cutoff) continue;
      const size = directoryBytes(dir);
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
      bytes += size;
      removed += 1;
    } catch (error) {
      console.warn(`[trash] could not purge ${entry.name}: ${error.message}`);
    }
  }
  return { bytes, removed };
};

const deleteScenario = (scenarioId) => {
  ensureScenarioStore();

  const usageCount = getScenarioUsageCountMap().get(scenarioId) ?? 0;
  if (usageCount > 0) {
    throw new Error("This scenario is still used by one or more games.");
  }

  const scenarioDir = getScenarioDirectory(scenarioId);
  const resolved = path.resolve(scenarioDir);
  const resolvedRoot = path.resolve(SCENARIOS_DIR);

  if (!resolved.startsWith(resolvedRoot) || !fs.existsSync(resolved)) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }

  moveDirectoryToTrash(resolved, "scenario", scenarioId);
  invalidateOwnerSchemaCache("scenario", scenarioId);

  const manifest = getScenarioManifest();
  const nextOrder = resolveOrderedIds(manifest.order, SCENARIOS_DIR, DEFAULT_SCENARIO_ID).filter(
    (entry) => entry !== scenarioId,
  );
  // Select the first remaining scenario (the deleted one may have been the
  // built-in default — nothing resurrects it).
  const nextSelectedScenarioId =
  manifest.selectedScenarioId === scenarioId ? (nextOrder[0] ?? "") : manifest.selectedScenarioId;

  saveScenarioManifest({
    order: nextOrder,
    selectedScenarioId: nextSelectedScenarioId,
  });
  // Its songs go with it, unless another scenario plays them too.
  sweepKeptMusic();

  return getLibraryCatalog();
};

const deleteGame = (gameId) => {
  ensureGameStore();

  const gameDir = getGameDirectory(gameId);
  const resolved = path.resolve(gameDir);
  const resolvedRoot = path.resolve(GAMES_DIR);

  if (!resolved.startsWith(resolvedRoot) || !fs.existsSync(resolved)) {
    throw new Error(`Game not found: ${gameId}`);
  }
  // Deleting the open game opens the next one: not under a game being hosted.
  if (getGameManifest().activeGameId === gameId) assertActiveGameMayChange("");

  // A shared game's stand-in held nothing of the player's (its documents were
  // the host's view): gone for good, and never a "Recently deleted" entry
  // among the player's own (server/sharedGameStandIn.js). Tried again a few
  // times, as the trash's own move is, while a handle on Windows lets go.
  if (standInOf(readJsonFile(getGameJsonPath(gameId, "game"), {}))) fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  else moveDirectoryToTrash(resolved, "game", gameId);
  invalidateOwnerSchemaCache("game", gameId);
  gameFiguresCache.delete(gameId);

  const manifest = getGameManifest();
  const nextOrder = resolveOrderedIds(manifest.order, GAMES_DIR, DEFAULT_GAME_ID).filter(
    (entry) => entry !== gameId,
  );
  // Deleting the active game hands off to the next one; deleting the LAST
  // game is fine too — the runtime falls back to the selected scenario's data.
  const nextActiveGameId =
  manifest.activeGameId === gameId ? nextOrder[0] ?? "" : manifest.activeGameId;

  saveGameManifest({
    activeGameId: nextActiveGameId,
    order: nextOrder,
  });

  return getLibraryCatalog();
};

// A basemap the player sets or clears themselves (the Workshop, the editor)
// replaces one the import could not download: that download is no longer
// wanted, and landing later it would overwrite their choice.
const BASEMAP_CHOSEN = { missingBasemap: null };

const uploadScenarioAsset = (scenarioId, assetKey, dataBuffer, contentType = "") => {
  ensureScenarioStore();

  if (!(Object.hasOwn(UPLOADABLE_SCENARIO_ASSET_FILES, assetKey))) {
    throw new Error(`Unsupported asset key: ${assetKey}`);
  }

  if (!fs.existsSync(getScenarioDirectory(scenarioId))) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }

  if (assetKey === "stats") {
    const definition=JSON.parse(dataBuffer.toString("utf8"));
    assertCustomStatsAsset(definition);
    assertScenarioBaselineDefinition(readJsonFile(getScenarioJsonPath(scenarioId,"world"),{}),definition);
  }
  const normalizedCoverType = assetKey === COVER_IMAGE_ASSET_KEY ? normalizeImageContentType(contentType) : null;
  const targetPath = getScenarioUploadPath(scenarioId, assetKey);
  ensureDirectory(path.dirname(targetPath));
  fs.writeFileSync(targetPath, dataBuffer);
  if (assetKey === "regionsGeojson") prebuildCoarseRegions(targetPath);
  writeScenarioMeta(
    scenarioId,
    assetKey === COVER_IMAGE_ASSET_KEY
    ? { coverImageContentType: normalizedCoverType }
    : assetKey === "backgroundData" ? BASEMAP_CHOSEN : {},
  );
  return getScenarioDetails(scenarioId);
};

const removeScenarioAsset = (scenarioId, assetKey) => {
  ensureScenarioStore();

  if (!(Object.hasOwn(UPLOADABLE_SCENARIO_ASSET_FILES, assetKey))) {
    throw new Error(`Unsupported asset key: ${assetKey}`);
  }

  if (!fs.existsSync(getScenarioDirectory(scenarioId))) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }

  if(assetKey==="stats")assertScenarioBaselineDefinition(readJsonFile(getScenarioJsonPath(scenarioId,"world"),{}),null);
  removeFileIfPresent(getScenarioUploadPath(scenarioId, assetKey));
  writeScenarioMeta(
    scenarioId,
    assetKey === COVER_IMAGE_ASSET_KEY ? { coverImageContentType: null } : assetKey === "backgroundData" ? BASEMAP_CHOSEN : {},
  );
  return getScenarioDetails(scenarioId);
};

const uploadGameAsset = (gameId, assetKey, dataBuffer, contentType = "") => {
  ensureGameStore();

  if (!(Object.hasOwn(UPLOADABLE_GAME_ASSET_FILES, assetKey))) {
    throw new Error(`Unsupported asset key: ${assetKey}`);
  }

  if (!fs.existsSync(getGameDirectory(gameId))) {
    throw new Error(`Game not found: ${gameId}`);
  }

  const normalizedCoverType = assetKey === COVER_IMAGE_ASSET_KEY ? normalizeImageContentType(contentType) : null;
  const targetPath = getGameUploadPath(gameId, assetKey);
  ensureDirectory(path.dirname(targetPath));
  fs.writeFileSync(targetPath, dataBuffer);
  writeGameMeta(
    gameId,
    assetKey === COVER_IMAGE_ASSET_KEY
    ? { coverImageContentType: normalizedCoverType }
    : {},
  );
  return getGameDetails(gameId);
};

const removeGameAsset = (gameId, assetKey) => {
  ensureGameStore();

  if (!(Object.hasOwn(UPLOADABLE_GAME_ASSET_FILES, assetKey))) {
    throw new Error(`Unsupported asset key: ${assetKey}`);
  }

  if (!fs.existsSync(getGameDirectory(gameId))) {
    throw new Error(`Game not found: ${gameId}`);
  }

  removeFileIfPresent(getGameUploadPath(gameId, assetKey));
  writeGameMeta(
    gameId,
    assetKey === COVER_IMAGE_ASSET_KEY ? { coverImageContentType: null } : {},
  );
  return getGameDetails(gameId);
};

// A coarse copy of the scenario's regions.geojson for anything that only shows
// the map zoomed out — the country picker draws it at zoom 8 at most. The full
// file is the stock world's 221 MB (2.6M vertices); the country picker used to
// download and parse all of it, plus the 55 MB seed, for a map the size of a
// card. Built with the far tier's own coarsening and kept beside the upload as
// regions.coarse.geojson (a few MB), stamped on the regions file's size+mtime.
// Never exported or cloned: the bundle and the clone copy only the named asset
// files.
//
// Built where the regions are written — a Workshop save or an upload
// (uploadScenarioAsset), a scenario import or hub Update
// (applyScenarioBundleAsset) — rather than inside the first ?coarse=1 request:
// Apply & Play asks for the coarse copy right after saving, and building it
// there parsed tens of MB on the event loop while the picker waited. The stamp
// check stays as the fallback for regions written any other way (the built-in
// seed, an in-play geometry edit, a file changed by hand).
const COARSE_REGIONS_FILE = "regions.coarse.geojson";
const coarseRegionsPathsFor = (sourcePath) => {
  const coarsePath = path.join(path.dirname(sourcePath), COARSE_REGIONS_FILE);
  return { coarsePath, stampPath: `${coarsePath}.stamp` };
};
const regionsFileStamp = (sourcePath) => {
  const stat = fs.statSync(sourcePath);
  return `${stat.size}:${Math.round(stat.mtimeMs)}`;
};

// `data` is the parsed collection when the caller already holds it.
const writeCoarseRegions = (sourcePath, data = null) => {
  const { coarsePath, stampPath } = coarseRegionsPathsFor(sourcePath);
  const stamp = regionsFileStamp(sourcePath);
  const collection = data ?? JSON.parse(fs.readFileSync(sourcePath, "utf-8"));
  writeFileAtomic(coarsePath, JSON.stringify(coarsenFeatureCollection(collection)), "utf-8");
  writeFileAtomic(stampPath, stamp, "utf-8");
};

// Best effort at write time: a failure leaves the request-time build to try.
const prebuildCoarseRegions = (sourcePath, data = null) => {
  try {
    writeCoarseRegions(sourcePath, data);
  } catch (error) {
    console.warn(`[coarse regions] not built for ${sourcePath}: ${error.message}`);
  }
};

const resolveScenarioCoarseRegionsAsset = (scenarioId) => {
  const source = resolveScenarioUploadAsset(scenarioId, "regionsGeojson");
  const { coarsePath, stampPath } = coarseRegionsPathsFor(source.sourcePath);
  const fresh = fs.existsSync(coarsePath) && fs.existsSync(stampPath)
    && fs.readFileSync(stampPath, "utf-8") === regionsFileStamp(source.sourcePath);
  if (!fresh) writeCoarseRegions(source.sourcePath);
  return { sourcePath: coarsePath, contentType: source.contentType };
};

const resolveScenarioUploadAsset = (scenarioId, assetKey) => {
  ensureScenarioStore();

  if (!(Object.hasOwn(UPLOADABLE_SCENARIO_ASSET_FILES, assetKey))) {
    throw new Error(`Unsupported asset key: ${assetKey}`);
  }

  if (!fs.existsSync(getScenarioDirectory(scenarioId))) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }

  const sourcePath = getScenarioUploadPath(scenarioId, assetKey);
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Asset not found: ${assetKey}`);
  }

  // JSON assets (colors, region/city geojson) download as JSON so the map
  // editor can open a scenario's own map; everything else streams as binary.
  const contentType =
    assetKey === COVER_IMAGE_ASSET_KEY
      ? readScenarioMeta(scenarioId).coverImageContentType || "application/octet-stream"
      : Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey) || Object.hasOwn(SCENARIO_GEOJSON_ASSET_FILES, assetKey)
        ? "application/json; charset=utf-8"
        : "application/octet-stream";
  return { contentType, sourcePath };
};

const resolveGameUploadAsset = (gameId, assetKey) => {
  ensureGameStore();

  if (!(Object.hasOwn(UPLOADABLE_GAME_ASSET_FILES, assetKey))) {
    throw new Error(`Unsupported asset key: ${assetKey}`);
  }

  if (!fs.existsSync(getGameDirectory(gameId))) {
    throw new Error(`Game not found: ${gameId}`);
  }

  const sourcePath = getGameUploadPath(gameId, assetKey);
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Asset not found: ${assetKey}`);
  }

  return {
    contentType:
    assetKey === COVER_IMAGE_ASSET_KEY
    ? readGameMeta(gameId).coverImageContentType || "application/octet-stream"
    : "application/octet-stream",
    sourcePath,
  };
};

const getSelectedScenarioSummary = () => {
  const catalog = getScenarioCatalog();
  return (
    catalog.scenarios.find((scenario) => scenario.id === catalog.selectedScenarioId) ??
    catalog.scenarios[0]
  );
};

const getActiveGameSummary = () => {
  const catalog = getGameCatalog();
  return catalog.games.find((game) => game.id === catalog.activeGameId) ?? catalog.games[0];
};

const getActiveGameId = () => getGameCatalog().activeGameId;

const getActiveRuntimeScenarioSummary = () => {
  const activeGame = getActiveGameSummary();
  if (!activeGame) {
    return getGameScenarioSummary(DEFAULT_SCENARIO_ID);
  }

  // Same reason as getGameScenarioSummary: the active game's scenario being
  // gone must not take the whole library listing with it.
  return getGameScenarioSummary(activeGame.scenarioId);
};

// Every scenario renders the custom map style: worlds that never set the flag
// (fresh scenarios, old imported bundles) get it injected in the SERVED payload
// — their geometry is the Modern Day fallback in readRuntimeJsonAsset, and
// their ownership overrides recolor it. Nothing is written to disk.
const normalizeRuntimeWorld = (assetKey, data) => {
  if (assetKey !== "world" || !data || typeof data !== "object" || Array.isArray(data)) {
    return data;
  }
  return data.customRegions ? data : { ...data, customRegions: true };
};

// ---------------------------------------------------------------------------
// Owner schema migration: rewrite a record whose owners are GADM codes into one
// whose owners are country names. Once per record, eagerly, on disk.
//
// Eager rather than read-time for one decisive reason: `owner` physically lives
// in regions.geojson, and that branch of readRuntimeJsonAsset returns before any
// read-side hook could touch it. A read transform would also have to re-walk a
// 55MB FeatureCollection on every poll.
//
// Detection is the MARKER, never the values. Sniffing is undecidable: "ROM" may
// be a legacy code or a polity legitimately named ROM, and "Russia" may be a name
// or a custom polity that happens to read like one.
// ---------------------------------------------------------------------------
const ownerSchemaChecked = new Set();

// A check describes the world that was on disk when it ran. Anything that
// replaces a record's world (a bundle import or hub Update, a whole-world save)
// or removes the record (whose id a later import may reuse) has to forget it:
// otherwise a legacy code-keyed world written afterwards is never migrated
// until the app restarts, and the player owns nothing on the map. The web
// store clears its migratedRecords for the same case.
const invalidateOwnerSchemaCache = (kind, id) => {
  ownerSchemaChecked.delete(`${kind}:${id}`);
};

const migrateOwnerRecordAtPaths = (label, paths) => {
  const world = readJsonFile(paths.world, null);
  if (!world || !needsOwnerMigration(world)) return false;

  const game = paths.game ? readJsonFile(paths.game, null) : null;
  const meta = paths.meta ? readJsonFile(paths.meta, null) : null;
  const colors = paths.colors && fs.existsSync(paths.colors) ? readJsonFile(paths.colors, null) : null;
  const flags = paths.flags && fs.existsSync(paths.flags) ? readJsonFile(paths.flags, null) : null;
  const tags = paths.tags && fs.existsSync(paths.tags) ? readJsonFile(paths.tags, null) : null;
  const regions = paths.regions && fs.existsSync(paths.regions) ? readJsonFile(paths.regions, null) : null;
  const events = paths.events && fs.existsSync(paths.events) ? readJsonFile(paths.events, null) : null;
  const chat = paths.chat && fs.existsSync(paths.chat) ? readJsonFile(paths.chat, null) : null;

  const warn = (message) => console.warn(`[owner-migration] ${label}: ${message}`);
  // The same resolution the web store runs (server/ownerMigration.js). regionsReadOnly:
  // a game borrows its scenario's regions purely as resolver context. Writing them
  // back from here would rewrite another record's map using this record's renames —
  // the scenario migrates its own map, with its own.
  const migrated = migrateOwnerRecord({
    world, game, meta, colors, flags, tags, regions, events, chat,
    regionsReadOnly: Boolean(paths.regionsReadOnly),
    registry: COUNTRY_NAME_REGISTRY,
    inheritedMapRefs: paths.inheritedMapRefs,
    deriveMapRefsFromFeatures: paths.deriveMapRefsFromFeatures,
  }, { warn });
  const { renames } = migrated;

  if (migrated.colors) writeJsonFile(paths.colors, migrated.colors);
  if (migrated.flags) writeJsonFile(paths.flags, migrated.flags);
  if (migrated.tags) writeJsonFile(paths.tags, migrated.tags);
  if (migrated.regions) writeJsonFile(paths.regions, migrated.regions);
  if (migrated.events) writeJsonFile(paths.events, migrated.events);
  if (migrated.chat) writeJsonFile(paths.chat, migrated.chat);
  if (migrated.game) writeJsonFile(paths.game, migrated.game);

  // Roll-back points hold a full nested copy of world+game+colors+chat+events and
  // are blind-written back over live state on restore, with no marker of their own
  // to catch. Rather than migrate that surface, drop them: a stale restore point
  // would re-inject every code-keyed structure at once, silently.
  if (paths.discardSnapshots) {
    try {
      if (paths.discardSnapshots()) warn("discarded roll-back snapshots — they predate the owner rename");
    } catch { /* best effort */ }
  }

  // World last: it carries the marker, so a crash mid-migration leaves the record
  // unmarked and the next read simply redoes it.
  writeJsonFile(paths.world, migrated.world);
  console.log(`[owner-migration] ${label}: ${renames.size} owner(s) -> ${new Set(renames.values()).size} name(s)`);
  return true;
};

// ---------------------------------------------------------------------------
// Common country names (server/commonNames.js): a world that took the built-in's
// old formal names ("Kingdom of Spain") is re-keyed to the common ones ("Spain")
// once, on disk, in the same once-per-record pass as the owner migration, after
// it. The table is the packaged seed's formerNames, read once.
// ---------------------------------------------------------------------------
let commonNameRenameTable = null;
const readCommonNameRenames = () => {
  if (!commonNameRenameTable) commonNameRenameTable = commonNameRenames(readJsonFile(path.join(BUILT_IN_SEED_DIR, "world.json"), null));
  return commonNameRenameTable;
};

const migrateCommonNamesAtPaths = (label, paths, { scenarioId = "", parentPredates = false } = {}) => {
  const world = readJsonFile(paths.world, null);
  if (!needsCommonNames(world, { scenarioId, parentPredates })) return false;
  const own = (file) => (file && fs.existsSync(file) ? readJsonFile(file, null) : undefined);
  const migrated = migrateToCommonNames({
    world,
    game: own(paths.game),
    colors: own(paths.colors),
    flags: own(paths.flags),
    tags: own(paths.tags),
    chat: own(paths.chat),
    actions: own(paths.actions),
  }, readCommonNameRenames());
  if (!migrated) return false;
  for (const part of ["game", "colors", "flags", "tags", "chat", "actions"]) {
    if (migrated[part] !== undefined) writeJsonFile(paths[part], migrated[part]);
  }
  // World last: it carries the marker, so a failure part-way is redone next time.
  writeJsonFile(paths.world, migrated.world);
  console.log(`[common-names] ${label}: ${migrated.renamed.length} countr${migrated.renamed.length === 1 ? "y" : "ies"} renamed to their common names`);
  return true;
};

// ---------------------------------------------------------------------------
// The built-in's countries' people and military figures (server/shippedFigures.js):
// a world made from the built-in before it shipped them is given them once, in
// the same once-per-record pass, after the common names. The table is the
// packaged seed's, read once.
// ---------------------------------------------------------------------------
let shippedFiguresTable = null;
const readShippedFigures = () => {
  if (!shippedFiguresTable) shippedFiguresTable = shippedFiguresOf(readJsonFile(path.join(BUILT_IN_SEED_DIR, "world.json"), null));
  return shippedFiguresTable;
};

const migrateShippedFiguresAtPaths = (label, worldPath, { scenarioId = "" } = {}) => {
  const world = readJsonFile(worldPath, null);
  const table = readShippedFigures();
  if (!needsShippedFigures(world, { scenarioId, table })) return false;
  writeJsonFile(worldPath, takeShippedFigures(world, table));
  console.log(`[shipped-figures] ${label}: the built-in's people and military figures given where it had none`);
  return true;
};

const ensureScenarioOwnerSchema = (scenarioId) => {
  const key = `scenario:${scenarioId}`;
  if (ownerSchemaChecked.has(key)) return;
  ownerSchemaChecked.add(key);
  try {
    // Match the runtime's geometry fallback while deriving identity provenance.
    // A historical scenario often recolours/re-owns the built-in GADM regions
    // without shipping a private regions.geojson. In that case the missing GID_0
    // bridge is still recoverable from the built-in geometry + THIS scenario's
    // regionOwnershipOverrides. Borrow the default geometry as READ-ONLY context;
    // never rewrite another scenario's map during migration.
    const ownRegionsPath = getScenarioUploadPath(scenarioId, "regionsGeojson");
    const stockRegionsPath = resolveStockRegionsPath();
    const borrowDefaultRegions =
      scenarioId !== DEFAULT_SCENARIO_ID &&
      !fs.existsSync(ownRegionsPath) &&
      Boolean(stockRegionsPath);

    migrateOwnerRecordAtPaths(key, {
      world: getScenarioJsonPath(scenarioId, "world"),
      game: getScenarioJsonPath(scenarioId, "game"),
      meta: getScenarioMetaPath(scenarioId),
      colors: getScenarioJsonPath(scenarioId, "colors"),
      flags: getScenarioJsonPath(scenarioId, "flags"),
      tags: getScenarioJsonPath(scenarioId, "tags"),
      regions: borrowDefaultRegions ? stockRegionsPath : ownRegionsPath,
      regionsReadOnly: borrowDefaultRegions,
    });
  } catch (error) {
    ownerSchemaChecked.delete(key); // let the next read retry rather than pin a half state
    console.warn(`[owner-migration] ${key} failed: ${error.message}`);
    return;
  }
  try {
    migrateCommonNamesAtPaths(key, {
      world: getScenarioJsonPath(scenarioId, "world"),
      game: getScenarioJsonPath(scenarioId, "game"),
      colors: getScenarioJsonPath(scenarioId, "colors"),
      flags: getScenarioJsonPath(scenarioId, "flags"),
      tags: getScenarioJsonPath(scenarioId, "tags"),
      chat: getScenarioJsonPath(scenarioId, "chat"),
      actions: getScenarioJsonPath(scenarioId, "actions"),
    }, { scenarioId });
  } catch (error) {
    ownerSchemaChecked.delete(key);
    console.warn(`[common-names] ${key} failed: ${error.message}`);
  }
  try {
    migrateShippedFiguresAtPaths(key, getScenarioJsonPath(scenarioId, "world"), { scenarioId });
  } catch (error) {
    console.warn(`[shipped-figures] ${key} failed: ${error.message}`);
  }
};

const ensureGameOwnerSchema = (gameId) => {
  const key = `game:${gameId}`;
  if (ownerSchemaChecked.has(key)) return;
  ownerSchemaChecked.add(key);
  try {
    // A game MUST resolve owners with its scenario's context, not its own.
    //
    // countryNameOverrides lives on scenario meta and regions.geojson lives in the
    // scenario directory, so a game that resolves alone can reach neither rule 2
    // (the legacy label) nor rule 4 (feature consensus). It is not academic: a game
    // reads world.json from its own directory but regions.geojson and colors.json
    // from the scenario, so the two would be resolved by different rules and served
    // to one running game. wwii-1939's THA becomes "Thailand" in the save while the
    // map underneath it says "Siam" — the player's country owns nothing and 77
    // regions belong to a country no list contains. CZE splits the same way
    // ("Czechia" vs "Germany"), so this is a missing-context bug, not a Siam quirk.
    const parentId = getGameSummary(gameId)?.scenarioId || DEFAULT_SCENARIO_ID;
    // Migrate the scenario first: it is the record that owns the map, and doing it
    // here means a game can never be resolved against an unmigrated parent.
    ensureScenarioOwnerSchema(parentId);

    // Phase 5B.1: a running game must inherit the scenario's frozen map-reference
    // provenance rather than re-derive it from live campaign territory. Otherwise a
    // later conquest could teach the identity resolver that the conquered country's
    // modern GADM code now "means" the conqueror. The scenario migration above has
    // already derived/persisted these refs from the starting political map.
    const inheritedMapRefs = inheritedMapRefsOf(readJsonFile(getScenarioJsonPath(parentId, "world"), {}));

    migrateOwnerRecordAtPaths(key, {
      world: getGameJsonPath(gameId, "world"),
      game: getGameJsonPath(gameId, "game"),
      colors: getGameJsonPath(gameId, "colors"),
      flags: getGameJsonPath(gameId, "flags"),
      tags: getGameJsonPath(gameId, "tags"),
      events: path.join(getGameDirectory(gameId), "storage", "events.json"),
      chat: path.join(getGameDirectory(gameId), "storage", "chat.json"),
      discardSnapshots: () => discardRestorePoints(gameId),
      // From the SCENARIO — the same two inputs the scenario resolved against, so
      // one token cannot mean two things inside one game.
      meta: getScenarioMetaPath(parentId),
      regions: getScenarioUploadPath(parentId, "regionsGeojson"),
      // The scenario's regions are read for context only; the scenario's own
      // migration already rewrote that file, and rewriting it from here would
      // resolve the map against the wrong record.
      regionsReadOnly: true,
      inheritedMapRefs,
      // Never infer identity from a campaign's current front lines. The parent
      // scenario is the provenance authority; live control/sovereignty can change.
      deriveMapRefsFromFeatures: false,
    });
  } catch (error) {
    ownerSchemaChecked.delete(key);
    console.warn(`[owner-migration] ${key} failed: ${error.message}`);
    return;
  }
  try {
    // The game's own world, chats, actions, colours, flags and tags; the
    // scenario's colours it reads when it has none are the scenario's to move
    // (ensureScenarioOwnerSchema above already did).
    const parentId = getGameSummary(gameId)?.scenarioId || DEFAULT_SCENARIO_ID;
    migrateCommonNamesAtPaths(key, {
      world: getGameJsonPath(gameId, "world"),
      game: getGameJsonPath(gameId, "game"),
      colors: getGameJsonPath(gameId, "colors"),
      flags: getGameJsonPath(gameId, "flags"),
      tags: getGameJsonPath(gameId, "tags"),
      chat: getGameJsonPath(gameId, "chat"),
      actions: getGameJsonPath(gameId, "actions"),
    }, {
      parentPredates: scenarioPredatesCommonNames(parentId, readJsonFile(getScenarioJsonPath(parentId, "world"), null)),
    });
  } catch (error) {
    ownerSchemaChecked.delete(key);
    console.warn(`[common-names] ${key} failed: ${error.message}`);
  }
  try {
    migrateShippedFiguresAtPaths(key, getGameJsonPath(gameId, "world"), { scenarioId: getGameSummary(gameId)?.scenarioId || DEFAULT_SCENARIO_ID });
  } catch (error) {
    console.warn(`[shipped-figures] ${key} failed: ${error.message}`);
  }
};

// Resolves the source file WITHOUT reading it, so the GET route can stream it.
// Null for every other key, which is what keeps `world` on normalizeRuntimeWorld.
const resolveRuntimeGeojsonAsset = (assetKey) => {
  // Custom region/city geometry is scenario-scoped (static map data). Resolve it
  // from the active game's scenario, mirroring how pmtiles overrides resolve.
  if (!Object.hasOwn(SCENARIO_GEOJSON_ASSET_FILES, assetKey)) return null;

  ensureGameStore();
  // Before the scenario resolution: this branch serves the file `owner` lives in.
  const activeGame = getActiveGameSummary();
  if (activeGame?.id) ensureGameOwnerSchema(activeGame.id);

  const scenario = getActiveRuntimeScenarioSummary();
  ensureScenarioOwnerSchema(scenario.id);
  let sourcePath = getScenarioUploadPath(scenario.id, assetKey);
  if (!fs.existsSync(sourcePath)) {
    sourcePath = null;
    // Scenarios without a map of their own render on the STOCK world (the
    // hub's re-ownership presets key their ownership by its GADM ids), so
    // EVERY scenario renders with the custom map style (the scenario's
    // ownership overrides still recolor it). Not the built-in scenario's own
    // map: since Modern Day was redrawn that is a different world, and a
    // scenario CREATED from it carries its own copy (createScenario). Cities
    // stay absent unless the scenario ships its own set.
    if (assetKey === "regionsGeojson" && scenario.id !== DEFAULT_SCENARIO_ID) {
      const stockPath = resolveStockRegionsPath();
      if (stockPath) {
        // An install that still keeps the stock world as the built-in's file
        // migrates it as DEFAULT'S record, not this scenario's: the file's
        // owners live in default's owner-space, so resolving them against this
        // scenario's polities would name Russia after whatever this world
        // calls that token. The stock map's own home needs no migration.
        if (stockPath !== STOCK_REGIONS_PATH) ensureScenarioOwnerSchema(DEFAULT_SCENARIO_ID);
        sourcePath = stockPath;
      }
    }
  }
  return { contentType: "application/json; charset=utf-8", sourcePath };
};

// A scenario's map as one checksum (scenarioFingerprint.js), which a shared
// game's host states in its lobby and each guest checks its own copy against:
// the files the runtime draws the map from (resolveRuntimeGeojsonAsset: the
// scenario's own, or the stock world's regions where it has none), each first
// brought to the owners' schema the runtime serves it in, so two copies of one
// map agree wherever they were first opened; and the scenario's own tiles, by
// size.
const scenarioMapFingerprint = (scenarioId) => {
  ensureScenarioStore();
  const id = String(scenarioId ?? "").trim();
  if (!id || !fs.existsSync(getScenarioMetaPath(id))) throw new Error(`The scenario "${id}" is not in this library.`);
  ensureScenarioOwnerSchema(id);
  const servedPath = (assetKey) => {
    const own = getScenarioUploadPath(id, assetKey);
    if (fs.existsSync(own)) return own;
    // The stock world's regions, for a scenario with none of its own, exactly as
    // resolveRuntimeGeojsonAsset serves it: never for the built-in scenario.
    if (assetKey !== "regionsGeojson" || id === DEFAULT_SCENARIO_ID) return null;
    const stockPath = resolveStockRegionsPath();
    if (stockPath && stockPath !== STOCK_REGIONS_PATH) ensureScenarioOwnerSchema(DEFAULT_SCENARIO_ID);
    return stockPath || null;
  };
  const tilePath = (assetKey) => {
    const own = getScenarioUploadPath(id, assetKey);
    return fs.existsSync(own) ? own : null;
  };
  return scenarioFilesFingerprint({
    files: {
      regions: servedPath("regionsGeojson"),
      cities: servedPath("citiesGeojson"),
      background: servedPath("backgroundData"),
      ownBasemaps: servedPath("ownBasemapsData"),
    },
    tiles: { cities: tilePath("cities"), countries: tilePath("countries"), regions: tilePath("regions") },
  });
};

// Restore points, one file each (server/restorePoints.js): storage/snapshots/
// holds them and storage/snapshots-index.json their order, newest first, with
// id/round/dates and the file each is in. A turn writes the one it adds and
// deletes the one that falls off the end, where it used to rewrite the whole
// archive (up to twelve worlds, 8-21 MB); a reader after one restore point
// (the staged reveal) reads one file.
//
// An older install kept them all in storage/snapshots.json. The first read or
// write moves them into files and deletes it; one that will not parse is
// renamed out of the way rather than deleted.
const RESTORE_POINT_INDEX_VERSION = 2;
const restorePointDirectory = (gameId) => path.join(getGameDirectory(gameId), RESTORE_POINT_DIR);
// Plain ids only, and none Windows keeps for devices (CON, NUL, COM1…). In
// lower case: Windows and macOS take "Snap-A" and "snap-a" for one file, so two
// such ids must reach the planner as the same name to be told apart.
const restorePointFileFor = (id, attempt) => {
  const base = /^[A-Za-z0-9_-]{1,80}$/.test(id) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(id) ? id.toLowerCase() : "restore-point";
  return attempt ? `${base}-${attempt}.json` : `${base}.json`;
};

const readRestorePointIndex = (gameId) => {
  const index = readJsonFile(getGameJsonPath(gameId, "snapshotsIndex"), null);
  // An index of the old kind (a stamp, no files) only described snapshots.json.
  return index?.version === RESTORE_POINT_INDEX_VERSION && Array.isArray(index.entries) ? index.entries : [];
};

// Replaces the game's restore points with `list`, writing only those not
// already stored (`reuse: false` writes them all, for a list from outside).
const storeRestorePoints = (gameId, list, { reuse = true } = {}) => {
  const directory = restorePointDirectory(gameId);
  const { entries, writes } = planRestorePointSlots(readRestorePointIndex(gameId), list, { slotFor: restorePointFileFor, reuse });
  // The files first, then the index that names them, then whatever it no longer
  // names (the restore point that fell off the end, or a file a crash left).
  for (const { slot, snapshot } of writes) writeJsonFileAtomic(path.join(directory, slot), snapshot);
  writeJsonFileAtomic(getGameJsonPath(gameId, "snapshotsIndex"), { version: RESTORE_POINT_INDEX_VERSION, entries });
  const named = new Set(entries.map((entry) => entry.slot));
  let present = [];
  try { present = fs.readdirSync(directory); } catch { /* no restore points at all */ }
  for (const name of present) {
    if (!named.has(name)) fs.rmSync(path.join(directory, name), { force: true, recursive: true });
  }
  fs.rmSync(getGameJsonPath(gameId, "snapshots"), { force: true });
  return entries;
};

const moveLegacyRestorePoints = (gameId) => {
  const legacyPath = getGameJsonPath(gameId, "snapshots");
  if (!fs.existsSync(legacyPath)) return;
  let list = null;
  try {
    list = JSON.parse(fs.readFileSync(legacyPath, "utf-8"));
  } catch (error) {
    console.warn(`[restore points] ${gameId}: snapshots.json could not be read: ${error.message}`);
  }
  if (!Array.isArray(list)) {
    // Read as none before too; kept for whoever wants to look at it.
    try { fs.renameSync(legacyPath, `${legacyPath}.unreadable`); } catch { /* best effort */ }
    return;
  }
  storeRestorePoints(gameId, list, { reuse: false });
};

// The index entries, each with its file. One written before the index said how
// large its restore point is gets its entry again, once, a file at a time.
const readRestorePointEntries = (gameId) => {
  moveLegacyRestorePoints(gameId);
  const stored = readRestorePointIndex(gameId);
  if (!stored.some(restorePointEntryIsOld)) return stored;
  const directory = restorePointDirectory(gameId);
  const entries = stored.map((entry) => {
    if (!restorePointEntryIsOld(entry)) return entry;
    const snapshot = readJsonFile(path.join(directory, entry.slot), null);
    return snapshot && typeof snapshot === "object" ? { ...restorePointIndexEntry(snapshot), slot: entry.slot } : { ...entry, bytes: 1 };
  });
  writeJsonFileAtomic(getGameJsonPath(gameId, "snapshotsIndex"), { version: RESTORE_POINT_INDEX_VERSION, entries });
  return entries;
};

// One restore point put in front, and those named in `drop` taken out: what a
// turn and an undo each do. The others are neither read nor sent.
const changeRestorePoints = (gameId, change) => {
  const directory = restorePointDirectory(gameId);
  const { entries, writes, drops } = planRestorePointChange(readRestorePointEntries(gameId), change, { slotFor: restorePointFileFor });
  // As storeRestorePoints: the file, the index that names it, then the files it no longer names.
  for (const { slot, snapshot } of writes) writeJsonFileAtomic(path.join(directory, slot), snapshot);
  writeJsonFileAtomic(getGameJsonPath(gameId, "snapshotsIndex"), { version: RESTORE_POINT_INDEX_VERSION, entries });
  for (const slot of drops) fs.rmSync(path.join(directory, slot), { force: true });
  return entries;
};

// Every restore point, newest first. One whose file is gone is left out.
const readRestorePoints = (gameId) => {
  const directory = restorePointDirectory(gameId);
  return readRestorePointEntries(gameId)
    .map((entry) => readJsonFile(path.join(directory, entry.slot), null))
    .filter((snap) => snap && typeof snap === "object");
};

// The file holding one restore point, found by its id, or null.
const restorePointPath = (gameId, snapshotId) => {
  const entry = readRestorePointEntries(gameId).find((candidate) => candidate.id && candidate.id === snapshotId);
  const target = entry ? path.join(restorePointDirectory(gameId), entry.slot) : null;
  return target && fs.existsSync(target) ? target : null;
};

// Deletes every restore point a game has, in either layout. True if it had any.
const discardRestorePoints = (gameId) => {
  const targets = [
    getGameJsonPath(gameId, "snapshots"),
    getGameJsonPath(gameId, "snapshotsIndex"),
    restorePointDirectory(gameId),
  ];
  const had = fs.existsSync(targets[0]) || readRestorePointIndex(gameId).length > 0;
  for (const target of targets) fs.rmSync(target, { force: true, recursive: true });
  return had;
};

const turnCommitJournalPath = (gameId) => path.join(getGameDirectory(gameId), TURN_COMMIT_JOURNAL_FILE);

const validateTurnCommitShape = (payload) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Turn commit must be an object.");
  }
  for (const key of TURN_COMMIT_ASSET_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) {
      throw new Error(`Turn commit is missing ${key}.`);
    }
    const expectsArray = ["actions", "chat", "events"].includes(key);
    const value = payload[key];
    const ok = expectsArray
      ? Array.isArray(value)
      : Boolean(value) && typeof value === "object" && !Array.isArray(value);
    if (!ok) throw new Error(`Turn commit ${key} must be ${expectsArray ? "an array" : "an object"}.`);
  }
};

const canonicalizeTurnCommit = (payload) => {
  validateTurnCommitShape(payload);
  const world = canonicalizeWorldCountryRefs(payload.world);
  return {
    ...actorTransitionSidecars(payload),
    actions: payload.actions,
    chat: payload.chat,
    events: payload.events,
    game: canonicalizeGameCountry(payload.game, world),
    colors: canonicalizeColorKeys(payload.colors, world),
    world,
  };
};

const ensureRuntimeWriteGameId = () => {
  let activeGameId = getActiveGameId();
  if (activeGameId) return activeGameId;
  const scenario = getSelectedScenarioSummary();
  if (!scenario) throw new Error("No active game — start a game from a scenario first.");
  const details = createGame({ name: `${scenario.name} Session`, scenarioId: scenario.id, setActive: true });
  activeGameId = details.game.id;
  console.log(`No active game — created "${activeGameId}" from scenario "${scenario.id}".`);
  return activeGameId;
};

// A journal means a complete generation was accepted, but the process stopped
// between per-file atomic replacements. Recovery always rolls forward to that
// exact generation so readers never stay on a permanently mixed save.
const recoverPendingTurnCommit = (gameId) => {
  if (!gameId) return false;
  const journalPath = turnCommitJournalPath(gameId);
  if (!fs.existsSync(journalPath)) return false;
  const journal = readJsonFile(journalPath, null);
  if (!journal || journal.version !== 1 || !journal.assets) {
    throw new Error(`Invalid pending turn commit journal for ${gameId}.`);
  }
  const paired = journal.kind === "unit-order";
  const flag = journal.kind === "flag-choice";
  const assets = flag ? flagChoiceJournal(journal.assets) : paired ? validateUnitOrderJournal(journal.assets) : canonicalizeTurnCommit(journal.assets);
  const keys = flag ? ["flags", "colors"] : paired ? ["actions","world"] : [...TURN_COMMIT_ASSET_KEYS, ...Object.keys(actorTransitionSidecars(assets))];
  for (const key of keys) writeJsonFileAtomic(getGameJsonPath(gameId, key), assets[key]);
  fs.rmSync(journalPath, { force: true });
  writeGameMeta(gameId, {});
  return true;
};

// Whole-turn publication seam for the desktop store. A durable journal is
// written before any canonical domain is replaced. Each file is then replaced
// atomically. A crash/error mid-commit leaves the journal for the next read or
// write to finish. `failAfterAssetIndex` is only a deterministic test seam.
const writeRuntimeTurnState = (payload, { failAfterAssetIndex = -1, controlSession } = {}) => {
  ensureGameStore();
  // Checked BEFORE ensureRuntimeWriteGameId, which creates and activates a game
  // when none is active: a turn stamped for a campaign the player deleted while
  // it ran must be refused, not first given a new "<scenario> Session" to land
  // beside.
  const expectedGameId = String(payload?.expectedGameId ?? "").trim();
  if (expectedGameId) {
    const currentGameId = getActiveGameId();
    if (expectedGameId !== currentGameId) {
      throw new Error(currentGameId
        ? `Turn commit belongs to game "${expectedGameId}", but "${currentGameId}" is active.`
        : `Turn commit belongs to game "${expectedGameId}", but no game is active.`);
    }
  }
  const paired = isUnitOrderCommit(payload);
  const flag = isFlagChoice(payload);
  if (paired && flag) throw new Error("Cannot combine an order and a flag change.");
  if (flag && !expectedGameId) throw new Error("Flag choice requires an active campaign.");
  if (paired && !expectedGameId) throw new Error("Unit order requires an active campaign.");
  const transition = Object.keys(actorTransitionSidecars(payload)).length > 0 || Object.hasOwn(payload, "expectedActor") || Object.hasOwn(payload, "expectedTurnActor") || Object.hasOwn(payload,"expectedRestoreActor");
  if (transition && !expectedGameId) throw new Error("Actor transition requires an expected campaign.");
  const activeGameId = ensureRuntimeWriteGameId();
  recoverPendingTurnCommit(activeGameId);
  const liveGame=readJsonFile(getGameJsonPath(activeGameId,"game"),{});
  assertControlSession(controlSession,activeGameId,liveGame,{explicit:transition||paired||flag});
  if (!paired && !flag) assertActorTransitionRequest(payload,liveGame);
  if (payload.expectedActor) {
    const actual=Object.fromEntries(TRANSITION_BASE_KEYS.map(key=>[key,createHash("sha256").update(JSON.stringify(readRuntimeJsonAsset(key).data)).digest("hex")]));
    assertTransitionBase(payload.expectedTransitionBase,actual);
  }
  const assets = flag ? applyFlagChoice(payload, activeGameId, liveGame,
    readRuntimeJsonAssetAsStored("world").data, readRuntimeJsonAssetAsStored("flags").data,
    readRuntimeJsonAssetAsStored("colors").data)
    : paired ? applyUnitOrderCommit(payload,activeGameId,
    readJsonFile(getGameJsonPath(activeGameId,"game"),JSON_ASSET_DEFAULTS.game),
    readJsonFile(getGameJsonPath(activeGameId,"actions"),JSON_ASSET_DEFAULTS.actions),
    readJsonFile(getGameJsonPath(activeGameId,"world"),JSON_ASSET_DEFAULTS.world),resolveOwnerRef)
    : canonicalizeTurnCommit(payload);
  const transactionId = `turn-${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2)}`;
  const journalPath = turnCommitJournalPath(activeGameId);
  writeJsonFileAtomic(journalPath, { version: 1, ...(flag ? { kind: "flag-choice" } : paired ? { kind: "unit-order" } : {}), transactionId, createdAt: new Date().toISOString(), assets });

  const keys = flag ? ["flags", "colors"] : paired ? ["actions","world"] : [...TURN_COMMIT_ASSET_KEYS, ...Object.keys(actorTransitionSidecars(assets))];
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    writeJsonFileAtomic(getGameJsonPath(activeGameId, key), assets[key]);
    if (index === failAfterAssetIndex) throw new Error(`Injected turn-commit failure after ${key}.`);
  }

  fs.rmSync(journalPath, { force: true });
  writeGameMeta(activeGameId, {});
  return { transactionId, assets };
};

// A world drawn on its own regions: every owner override keyed to a region id
// that is not a stock one (src/runtime/countryList.js isHandDrawnWorld, which
// server code may not import). A world painted over the stock map is not.
const STOCK_REGION_ID = /^[A-Z]{3}\.\d+(?:_\d+)?$/;
const isHandDrawnWorldRecord = (world) => {
  const ids = Object.keys(world?.regionOwnershipOverrides ?? {}).map((id) => String(id).trim());
  return Boolean(world?.customRegions) && ids.length > 0 && !ids.some((id) => STOCK_REGION_ID.test(id));
};

// The world.json the active game reads (its own, else its scenario's), read once
// a change.
const handDrawnWorldCache = new Map(); // path -> { stamp, handDrawn, owners }
const activeWorldMapFacts = () => {
  const activeGame = getActiveGameSummary();
  const scenario = getActiveRuntimeScenarioSummary();
  const candidates = [
    activeGame?.id ? getGameJsonPath(activeGame.id, "world") : null,
    scenario && !scenario.missing ? getScenarioJsonPath(scenario.id, "world") : null,
  ].filter(Boolean);
  const worldPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!worldPath) return null;
  let stamp = "";
  try {
    const stat = fs.statSync(worldPath);
    stamp = `${stat.size}:${stat.mtimeMs}`;
  } catch {
    return null;
  }
  const known = handDrawnWorldCache.get(worldPath);
  if (known?.stamp === stamp) return known;
  const world = readJsonFile(worldPath, {});
  const owners = new Set();
  const add = (value) => {
    const name = String(value ?? "").trim().toLowerCase();
    if (name) owners.add(name);
  };
  for (const [key, polity] of Object.entries(world?.polityOverrides ?? {})) {
    add(key);
    add(polity?.name);
    for (const alias of Array.isArray(polity?.aliases) ? polity.aliases : []) add(alias);
  }
  for (const value of Object.values(world?.regionOwnershipOverrides ?? {})) add(value);
  for (const value of Object.values(world?.regionSovereigntyOverrides ?? {})) add(value);
  for (const value of Array.isArray(world?.ownerCodes) ? world.ownerCodes : []) add(value);
  for (const key of Object.keys(world?.groups ?? {})) add(key);
  const facts = { stamp, handDrawn: isHandDrawnWorldRecord(world), owners };
  handDrawnWorldCache.set(worldPath, facts);
  return facts;
};

// A hand-drawn map's colours never carry the stock palette's real countries: a
// colours file it does not have is no colours at all, and a stock country at its
// stock colour that nothing on the map is, is left out. The next write of the
// colours then saves them without it.
const colorsForThisMap = (result) => {
  const facts = activeWorldMapFacts();
  if (!facts?.handDrawn || !result) return result;
  const stockPath = resolveColorsAssetFile();
  if (stockPath && result.sourcePath === stockPath) {
    return { ...result, data: {}, sourcePath: null };
  }
  const colors = result.data;
  if (!colors || typeof colors !== "object" || Array.isArray(colors) || !stockPath) return result;
  const stock = readJsonFile(stockPath, {});
  const kept = Object.fromEntries(Object.entries(colors).filter(([key, value]) => (
    !Object.hasOwn(stock, key)
    || facts.owners.has(String(key).trim().toLowerCase())
    || JSON.stringify(stock[key]) !== JSON.stringify(value)
  )));
  return Object.keys(kept).length === Object.keys(colors).length ? result : { ...result, data: kept };
};

const readRuntimeJsonAsset = (assetKey) => {
  const result = readRuntimeJsonAssetAsStored(assetKey);
  return assetKey === "colors" ? colorsForThisMap(result) : result;
};

const readRuntimeJsonAssetAsStored = (assetKey) => {
  ensureGameStore();
  const activeGameForRecovery = getActiveGameSummary();
  if (activeGameForRecovery?.id) recoverPendingTurnCommit(activeGameForRecovery.id);

  const geojson = resolveRuntimeGeojsonAsset(assetKey);
  if (geojson) {
    return {
      ...geojson,
      data: geojson.sourcePath
        ? readJsonFile(geojson.sourcePath, EMPTY_FEATURE_COLLECTION)
        : cloneJson(EMPTY_FEATURE_COLLECTION),
    };
  }

  const activeGame = getActiveGameSummary();
  if (activeGame?.id) ensureGameOwnerSchema(activeGame.id);

  // One file each, assembled here (storeRestorePoints).
  if (assetKey === "snapshots" && activeGame?.id) {
    return {
      contentType: "application/json; charset=utf-8",
      data: readRestorePoints(activeGame.id),
      sourcePath: restorePointDirectory(activeGame.id),
    };
  }
  if (assetKey === "snapshotsIndex" && activeGame?.id) {
    return {
      contentType: "application/json; charset=utf-8",
      data: publicRestorePointIndex(readRestorePointEntries(activeGame.id)),
      sourcePath: getGameJsonPath(activeGame.id, "snapshotsIndex"),
    };
  }

  const scenario = getActiveRuntimeScenarioSummary();

  // The Stats SHEET is authored by the scenario. A game's countryStats/customStats
  // values are campaign state, but the definition that says which rows exist is
  // not. Early builds copied stats.json into every game and the generic runtime
  // resolver then preferred that copy over the scenario. The first campaign
  // snapshot therefore shadowed later scenario edits forever - exactly the
  // opposite of the Scenario Editor's ownership model.
  //
  // While the linked scenario still exists, it is the canonical definition. A
  // game-level stats.json remains only as a portability/orphan fallback for an
  // imported campaign whose source scenario is genuinely missing. Missing stats
  // on an existing scenario intentionally means "use the standard sheet" and
  // must NOT resurrect a stale game copy.
  if (assetKey === "stats" && scenario && !scenario.missing) {
    const canonicalStatsPath = getScenarioJsonPath(scenario.id, "stats");
    const hasCanonicalStats = fs.existsSync(canonicalStatsPath);
    return {
      contentType: "application/json; charset=utf-8",
      data: hasCanonicalStats ? readJsonFile(canonicalStatsPath, {}) : {},
      sourcePath: hasCanonicalStats ? canonicalStatsPath : null,
    };
  }

  // No games yet, runtime data resolves from the scenario below. activeGame is
  // resolved above so the migration hook can see it.

  const gamePath =
  activeGame && (Object.hasOwn(JSON_ASSET_FILES, assetKey) || Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey) || Object.hasOwn(RUNTIME_ONLY_JSON_ASSET_FILES, assetKey))
  ? getGameJsonPath(activeGame.id, assetKey)
  : null;

  if (gamePath && fs.existsSync(gamePath)) {
    const gameValue = readJsonFile(gamePath, JSON_ASSET_DEFAULTS[assetKey] ?? {});
    return {
      contentType: "application/json; charset=utf-8",
      data: normalizeRuntimeWorld(assetKey, gameValue),
      sourcePath: gamePath,
    };
  }

  const scenarioPath =
  Object.hasOwn(JSON_ASSET_FILES, assetKey) || Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey)
  ? getScenarioJsonPath(scenario.id, assetKey)
  : null;

  if (scenarioPath && fs.existsSync(scenarioPath)) {
    return {
      contentType: "application/json; charset=utf-8",
      data: normalizeRuntimeWorld(assetKey, readJsonFile(scenarioPath, JSON_ASSET_DEFAULTS[assetKey] ?? {})),
      sourcePath: scenarioPath,
    };
  }

  if (Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey)) {
    // Only colors has a built-in fallback (the app palette every stock country is
    // painted from). This branch predates there being a second optional asset and
    // used to call resolveColorsAssetFile() for whatever key arrived — so adding
    // one made a scenario with no flags.json serve the 293-country COLOUR palette
    // as its flags. Anything without its own fallback is simply absent: {}.
    const fallbackPath = assetKey === "colors" ? resolveColorsAssetFile() : null;
    if (!fallbackPath) {
      return {
        contentType: "application/json; charset=utf-8",
        data: {},
        sourcePath: null,
      };
    }

    return {
      contentType: "application/json; charset=utf-8",
      data: readJsonFile(fallbackPath, {}),
      sourcePath: fallbackPath,
    };
  }

  return {
    contentType: "application/json; charset=utf-8",
    data: cloneJson(JSON_ASSET_DEFAULTS[assetKey] ?? {}),
    sourcePath: null,
  };
};

// `readBack: false` skips reading the stored record back for the reply (the
// route's Prefer: return=minimal): the rollback archive is written whole every
// turn, 8-21 MB on a long game, and nothing on the page needs it echoed.
const writeRuntimeJsonAsset = (assetKey, value, { readBack = true, expectedGameId, expectedActor, controlSession } = {}) => {
  ensureGameStore();
  const pendingGameId = getActiveGameId();
  if (expectedActor === undefined) assertExpectedRuntimeWorldGame(assetKey, expectedGameId, pendingGameId);
  if (pendingGameId) recoverPendingTurnCommit(pendingGameId);
  const controlGame=pendingGameId?readJsonFile(getGameJsonPath(pendingGameId,"game"),{}):{};
  assertControlSession(controlSession,pendingGameId,controlGame,{explicit:expectedActor!==undefined});
  if (assetKey==="game") assertUnchangedControl(controlGame,value);
  if (expectedActor !== undefined) assertRuntimeActorWrite(assetKey, expectedGameId, expectedActor, pendingGameId,
    pendingGameId ? readJsonFile(getGameJsonPath(pendingGameId, "game"), {}) : null);

  // Custom region/city geometry is scenario-scoped, and readRuntimeJsonAsset
  // already resolves it that way. The write path did not, so GET
  // /api/runtime/json/citiesGeojson served the layer while PUT to the SAME key
  // answered "Unsupported JSON asset key" — the in-game Add/Edit Map Feature
  // tool placed a city, failed to save it, and lost the edit. Mirror the read.
  //
  // Going through writeScenarioMeta is not incidental: the scenario catalog's
  // cache token is `${scenarioId}-${meta.updatedAt}`, so bumping updatedAt (and
  // the catalog invalidation writeJsonFile does) changes the asset URL the
  // client polls. That is what makes a newly placed city appear without a
  // reload, rather than sitting in the data invisibly until restart.
  if (Object.hasOwn(SCENARIO_GEOJSON_ASSET_FILES, assetKey)) {
    // Same shape guard as the storage assets below, for the same reason: an
    // unparseable body reaches us as {} (express.json hands a route that), and
    // writing it here would replace a scenario's entire map geometry with an
    // empty object. The two geometry keys are checked as real FeatureCollections
    // rather than merely "an object", because {} IS an object and that is exactly
    // the value this needs to reject. backgroundData is a free-form descriptor,
    // so it only has to be an object.
    const isPlainObject = Boolean(value) && typeof value === "object" && !Array.isArray(value);
    const needsFeatureCollection = assetKey === "regionsGeojson" || assetKey === "citiesGeojson";
    const shapeOk = isPlainObject
      && (!needsFeatureCollection || (value.type === "FeatureCollection" && Array.isArray(value.features)));
    if (!shapeOk) {
      throw new Error(
        `Refusing to write ${assetKey}: expected ${needsFeatureCollection ? "a GeoJSON FeatureCollection" : "an object"}.`,
      );
    }

    const scenario = getActiveRuntimeScenarioSummary();
    if (!scenario?.id) {
      throw new Error("No active scenario — start a game from a scenario first.");
    }
    // A game whose scenario is gone still READS through the placeholder
    // getGameScenarioSummary hands out; a write here would create
    // scenarios/<id>/ from nothing and, through writeScenarioMeta, a
    // scenario.json that lists a hollow "Modern Day" in the library.
    if (scenario.missing) {
      throw new Error(`Scenario not found: ${scenario.id} — this game's scenario is no longer in the library, so its map cannot be edited.`);
    }
    const targetPath = getScenarioUploadPath(scenario.id, assetKey);
    writeFileAtomic(targetPath, JSON.stringify(value), "utf-8");
    writeScenarioMeta(scenario.id, {});
    return {
      contentType: "application/json; charset=utf-8",
      data: value,
      sourcePath: targetPath,
    };
  }

  if (!(Object.hasOwn(JSON_ASSET_FILES, assetKey)) && !(Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey)) && !(Object.hasOwn(RUNTIME_ONLY_JSON_ASSET_FILES, assetKey))) {
    throw new Error(`Unsupported JSON asset key: ${assetKey}`);
  }

  if (assetKey === "snapshotsIndex") {
    throw new Error("snapshotsIndex is derived from snapshots and cannot be written directly.");
  }

  // Shape guard. The storage assets are arrays and everything else is an object.
  // The SEED path already enforces this (normalizeBaseSaveSeedAsset), but this
  // runtime path did not — so a PUT whose body never parsed, which express.json()
  // hands us as {}, could overwrite a game's entire event log with {}. That is not
  // hypothetical: a game in the wild has `storage/events.json` containing `{ }`,
  // and because normalizeEvents({}) yields [] the events list then reads empty
  // forever, which looks exactly like "my game saved nothing". Refusing is safe —
  // writeJson throws on a non-ok response, so the caller sees a real failure
  // instead of silently corrupting a save.
  //
  // The expectation comes from the asset's DECLARED DEFAULT, not from which
  // registry it sits in. This used to read "storage or runtime-only means an
  // array", which was only accidentally true: every asset in those two sets
  // happened to be an array until `intercepts` — an object keyed by polity —
  // joined the runtime-only set, at which point every write of it was rejected
  // with a 400 and the Spy tab could not save what a spy had gathered.
  // JSON_ASSET_DEFAULTS already states each asset's shape, so deriving it there
  // cannot drift apart again. A key with no declared default (flags, tags) is an
  // object, which is what it was before.
  const expectsArray = Array.isArray(JSON_ASSET_DEFAULTS[assetKey]);
  const shapeOk = expectsArray
    ? Array.isArray(value)
    : Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (!shapeOk) {
    const got = value === null ? "null" : Array.isArray(value) ? "an array" : typeof value;
    throw new Error(`Refusing to write ${assetKey}: expected ${expectsArray ? "an array" : "an object"}, received ${got}.`);
  }

  let activeGameId = getActiveGameId();
  if (!activeGameId) {
    // With every game deleted, the map still renders (reads fall back to the
    // selected scenario) so play LOOKS possible — but there was nowhere to
    // save, and every AI feature died on this guard. The first stateful
    // interaction now quietly creates a real session from the selected
    // scenario instead, which is how it always felt back when a built-in
    // game guaranteed a write target.
    const scenario = getSelectedScenarioSummary();
    if (!scenario) {
      throw new Error("No active game — start a game from a scenario first.");
    }
    const details = createGame({
      name: `${scenario.name} Session`,
      scenarioId: scenario.id,
      setActive: true,
    });
    activeGameId = details.game.id;
    console.log(`No active game — created "${activeGameId}" from scenario "${scenario.id}".`);
  }
  // Authors and the AI may reference a country by an alias, current display
  // name, or legacy code; the stored form is the stable polity lineage key.
  //
  // The world is read through readRuntimeJsonAsset rather than readJsonFile so it
  // arrives migrated — resolving a name against a still-code-keyed world would
  // match none of its polities and quietly invent a parallel one.
  const activeWorld = () => {
    if (assetKey === "world" && value && typeof value === "object") return value;
    try {
      return readRuntimeJsonAsset("world")?.data ?? null;
    } catch {
      return null;
    }
  };

  let canonical = value;
  if (assetKey === "world") {
    canonical = canonicalizeWorldCountryRefs(value);
  } else if (assetKey === "game") {
    canonical = canonicalizeGameCountry(value, activeWorld());
  } else if (assetKey === "colors") {
    canonical = canonicalizeColorKeys(value, activeWorld());
  }

  // Restore points go one file each: the turn's new one is written, the rest
  // are already there.
  if (assetKey === "snapshots") storeRestorePoints(activeGameId, canonical);
  else writeJsonFile(getGameJsonPath(activeGameId, assetKey), canonical);
  writeGameMeta(activeGameId, {});
  return readBack ? readRuntimeJsonAsset(assetKey) : null;
};

const resolveRuntimeBinaryAsset = (assetKey) => {
  ensureGameStore();

  if (!(Object.hasOwn(PMTILES_ASSET_FILES, assetKey))) {
    throw new Error(`Unsupported PMTiles asset key: ${assetKey}`);
  }

  const scenario = getActiveRuntimeScenarioSummary();
  const scenarioOverridePath = getScenarioUploadPath(scenario.id, assetKey);

  if (fs.existsSync(scenarioOverridePath)) {
    return {
      contentType: "application/octet-stream",
      sourcePath: scenarioOverridePath,
    };
  }

  const fallbackPath = path.join(PMTILES_ASSETS_DIR, PMTILES_ASSET_FILES[assetKey]);
  if (!fs.existsSync(fallbackPath)) {
    throw new Error(`No PMTiles archive available for ${assetKey}.`);
  }

  return {
    contentType: "application/octet-stream",
    sourcePath: fallbackPath,
  };
};

// A Tiled Basemap is one a scenario NAMES
// (world.background.tiled = { hash, name, bytes }), never one it carries. A
// scenario from the first cut of this feature carried its archive as a
// `terrain` asset with world.background.terrain; this moves each such archive
// into the Basemap library, rewrites the scenario's background to name it (its
// painted vector background stays, as the fallback, and its fill ramp stays its
// own), and points every game already made from it at the same Basemap.
// Idempotent: a scenario or game already naming a Tiled Basemap is left alone.
const carriesEmbeddedArchive = (background) => Boolean(background?.terrain) && !background?.tiled;
const withTiledBasemapNamed = (background, tiled) => {
  const { terrain, ...rest } = background || {};
  return {
    ...rest,
    kind: "vector",
    ...(tiled ? { tiled } : {}),
    ...(Array.isArray(terrain?.fillOpacity) ? { fillOpacity: terrain.fillOpacity } : {}),
  };
};
const listScenarioIdsOnDisk = () => (fs.existsSync(SCENARIOS_DIR)
  ? fs.readdirSync(SCENARIOS_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name)
  : []);
// One pass at a time: the startup pass and an import's pass would otherwise race
// for the same archive.
let migrationInFlight = Promise.resolve();
const migrateEmbeddedTiledArchives = () => {
  migrationInFlight = migrationInFlight.catch(() => {}).then(runEmbeddedArchiveMigration);
  return migrationInFlight;
};
const runEmbeddedArchiveMigration = async () => {
  ensureScenarioStore();
  const migrated = new Map();
  for (const scenarioId of listScenarioIdsOnDisk()) {
    const worldPath = getScenarioJsonPath(scenarioId, "world");
    const world = readJsonFile(worldPath, null);
    const archive = getScenarioUploadPath(scenarioId, "terrain");
    if (world?.background?.tiled) migrated.set(scenarioId, world.background);
    // An unreadable world is left exactly as it is, archive and all.
    if (!world) continue;
    if (!carriesEmbeddedArchive(world.background)) {
      fs.rmSync(archive, { force: true });
      continue;
    }
    let tiled = null;
    if (fs.existsSync(archive)) {
      const incoming = incomingArchivePath();
      try {
        fs.renameSync(archive, incoming);
        const name = readJsonFile(getScenarioMetaPath(scenarioId), {})?.name || scenarioId;
        const meta = await createTiledBasemap({ file: incoming, name });
        tiled = { hash: meta.contentHash, name: meta.name, bytes: meta.bytes };
        const painted = readJsonFile(getScenarioUploadPath(scenarioId, "backgroundData"), null);
        let hasFallback = false;
        try { hasFallback = Boolean(getBasemapPayload(meta.id)?.geojson); } catch { /* none yet */ }
        if (!hasFallback && painted?.geojson) setTiledBasemapFallback(meta.id, painted.geojson);
      } catch (error) {
        // Not a usable archive: the scenario keeps its painted background alone.
        console.warn(`[basemaps] the archive scenario ${scenarioId} carried could not become a Tiled Basemap: ${error.message}`);
      }
    }
    const background = withTiledBasemapNamed(world.background, tiled);
    writeJsonFile(worldPath, { ...world, background });
    migrated.set(scenarioId, background);
  }
  for (const gameId of listGameIdsOnDisk()) {
    const worldPath = getGameJsonPath(gameId, "world");
    const world = readJsonFile(worldPath, null);
    if (!world || !carriesEmbeddedArchive(world.background)) continue;
    const scenarioId = readJsonFile(getGameMetaPath(gameId), {})?.scenarioId;
    const fromScenario = migrated.get(scenarioId);
    const tiled = fromScenario?.tiled && findBasemapMetaByHash(fromScenario.tiled.hash) ? fromScenario.tiled : null;
    writeJsonFile(worldPath, { ...world, background: withTiledBasemapNamed(world.background, tiled) });
  }
};

// Every detailed map a world names: its starting map's and those among its
// other maps (world.ownBasemaps, docs/adr/0007).
const namedTiledBasemaps = (world) => [
  world?.background?.tiled,
  ...(Array.isArray(world?.ownBasemaps) ? world.ownBasemaps.filter((own) => own?.kind === "tiled").map((own) => own.tiled) : []),
].filter((tiled) => tiled && typeof tiled === "object");

// The scenarios that name a Tiled Basemap, by its official id or by one of its
// checksums: what deleting it would leave on their painted fallback.
const listScenariosNamingTiledBasemap = (meta) => {
  const hashes = new Set([meta?.contentHash, ...(meta?.supersedes || [])].filter(Boolean));
  const officialId = meta?.official?.id || null;
  if (!hashes.size && !officialId) return [];
  return listScenarioIdsOnDisk()
    .filter((scenarioId) => namedTiledBasemaps(readJsonFile(getScenarioJsonPath(scenarioId, "world"), null))
      .some((tiled) => (officialId && tiled.id === officialId) || hashes.has(tiled.hash)))
    .map((scenarioId) => ({ id: scenarioId, name: readJsonFile(getScenarioMetaPath(scenarioId), {})?.name || scenarioId }));
};

const encodeBinaryFile = (sourcePath) => fs.readFileSync(sourcePath).toString("base64");

// A JSON asset travels as JSON. Base64 made every shared map a third bigger for
// nothing: in a real hub bundle the region geometry was 17.1 MB of the 18.1 MB
// file. Anything that does not parse as JSON still travels byte-exact as base64,
// so a hand-edited or half-written file is never silently lost.
const encodeJsonFile = (sourcePath) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(sourcePath, "utf-8"));
    if (parsed && typeof parsed === "object") return { data: parsed };
  } catch {
    // Not JSON we can re-serialise; fall through to the bytes.
  }
  return { data: encodeBinaryFile(sourcePath), encoding: "base64" };
};

const buildScenarioBundleAsset = (scenarioId, assetKey) => {
  if (assetKey === COVER_IMAGE_ASSET_KEY) {
    const uploadPath = getScenarioUploadPath(scenarioId, assetKey);
    if (!fs.existsSync(uploadPath)) {
      return {
        fileName: SCENARIO_IMAGE_ASSET_FILES[assetKey],
        mode: "default",
      };
    }

    return {
      contentType: readScenarioMeta(scenarioId).coverImageContentType || "application/octet-stream",
      data: encodeBinaryFile(uploadPath),
      encoding: "base64",
      fileName: SCENARIO_IMAGE_ASSET_FILES[assetKey],
      mode: "embedded",
    };
  }

  if (Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey)) {
    const scenarioPath = getScenarioJsonPath(scenarioId, assetKey);
    if (fs.existsSync(scenarioPath)) {
      return {
        data: readJsonFile(scenarioPath, {}),
        fileName: OPTIONAL_JSON_ASSET_FILES[assetKey],
        mode: "embedded",
      };
    }

    return {
      fileName: OPTIONAL_JSON_ASSET_FILES[assetKey],
      mode: "default",
    };
  }

  // Custom region geometry IS the map, so always embed it — a shared custom
  // map is broken without its geometry.
  if (Object.hasOwn(SCENARIO_GEOJSON_ASSET_FILES, assetKey)) {
    const geojsonPath = getScenarioUploadPath(scenarioId, assetKey);
    if (!fs.existsSync(geojsonPath)) {
      return { fileName: SCENARIO_GEOJSON_ASSET_FILES[assetKey], mode: "default" };
    }

    return {
      contentType: "application/json",
      ...encodeJsonFile(geojsonPath),
      fileName: SCENARIO_GEOJSON_ASSET_FILES[assetKey],
      mode: "embedded",
    };
  }

  // Every export is full: a custom tile archive travels with the scenario
  // like the geometry does. There is no light mode any more — a bundle that
  // silently dropped part of the map was shared as if it were the whole map.
  const uploadPath = getScenarioUploadPath(scenarioId, assetKey);
  if (!fs.existsSync(uploadPath)) {
    return {
      fileName: PMTILES_ASSET_FILES[assetKey],
      mode: "default",
    };
  }

  return {
    contentType: "application/octet-stream",
    data: encodeBinaryFile(uploadPath),
    encoding: "base64",
    fileName: PMTILES_ASSET_FILES[assetKey],
    mode: "embedded",
  };
};

// A shared scenario names an official map by its id and version, so players
// can download it from the official list (docs/adr/0006). A scenario that still
// names its map by checksum (made before the map was on the list, or from the
// author's own file) is exported naming the official map that file is, when it
// is one; otherwise it stays as it is, and players see its painted map.
// The same for each detailed map among its other maps (docs/adr/0007).
const officialTiledName = (tiled) => {
  if (!tiled?.hash || tiled.id) return tiled;
  const official = findBasemapMetaByHash(tiled.hash)?.official;
  if (!official?.id) return tiled;
  const { hash: _hash, hubUrl: _hubUrl, ...rest } = tiled;
  return { ...rest, id: official.id, version: official.version };
};
const withOfficialTiledName = (world) => {
  if (!world || typeof world !== "object") return world;
  const background = world.background?.tiled ? { ...world.background, tiled: officialTiledName(world.background.tiled) } : world.background;
  const ownBasemaps = Array.isArray(world.ownBasemaps)
    ? world.ownBasemaps.map((own) => (own?.kind === "tiled" ? { ...own, tiled: officialTiledName(own.tiled) } : own))
    : world.ownBasemaps;
  return { ...world, background, ownBasemaps };
};

const exportScenarioBundle = (scenarioId) => {
  const summary = getScenarioSummary(scenarioId);
  const details = getScenarioDetails(scenarioId);

  return {
    assets: {
      cover: buildScenarioBundleAsset(scenarioId, "cover"),
      cities: buildScenarioBundleAsset(scenarioId, "cities"),
      colors: buildScenarioBundleAsset(scenarioId, "colors"),
      // Author-set flags travel with the scenario for the same reason the colours
      // and the background do: a shared map that loses them looks broken, and the
      // whole point of setting one is that other people see it.
      flags: buildScenarioBundleAsset(scenarioId, "flags"),
      institutionLogos: buildScenarioBundleAsset(scenarioId, "institutionLogos"),
      // Tags travel with the scenario for the same reason: they are the map-maker's
      // characterisation of every country and the model reads them as context, so a
      // shared map that loses them plays differently than its author intended.
      tags: buildScenarioBundleAsset(scenarioId, "tags"),
      stats: buildScenarioBundleAsset(scenarioId, "stats"),
      countries: buildScenarioBundleAsset(scenarioId, "countries"),
      regions: buildScenarioBundleAsset(scenarioId, "regions"),
      regionsGeojson: buildScenarioBundleAsset(scenarioId, "regionsGeojson"),
      citiesGeojson: buildScenarioBundleAsset(scenarioId, "citiesGeojson"),
      // The custom map background travels with the scenario (always embedded, like
      // the geometry) so a shared/imported custom map isn't blank.
      // A basemap still missing travels as the reference it arrived as, so the
      // next import tries the download too.
      backgroundData: !fs.existsSync(getScenarioUploadPath(scenarioId, "backgroundData")) && summary.missingBasemap
        ? { ...summary.missingBasemap.reference }
        : buildScenarioBundleAsset(scenarioId, "backgroundData"),
      ownBasemapsData: buildScenarioBundleAsset(scenarioId, "ownBasemapsData"),
    },
    data: {
      actions: cloneJson(details.data.actions),
      advisor: cloneJson(details.data.advisor),
      chat: cloneJson(details.data.chat),
      events: cloneJson(details.data.events),
      game: cloneJson(details.data.game),
      prompts: cloneJson(details.data.prompts),
      world: cloneJson(withOfficialTiledName(details.data.world)),
    },
    exportedAt: new Date().toISOString(),
    mode: "full",
    scenario: {
      accentColor: summary.accentColor,
      countryNameOverrides: cloneJson(summary.countryNameOverrides),
      features: cloneJson(summary.features),
      description: summary.description,
      eyebrow: summary.eyebrow,
      heroSubtitle: summary.heroSubtitle,
      heroTitle: summary.heroTitle,
      id: summary.id,
      // Which hub tracks it plays (ids and versions only): left out of the
      // file altogether when it names none.
      ...scenarioMusicField(summary.music),
      // Its own text in other languages: left out of the file when it has none.
      ...scenarioLanguagesField(readScenarioMeta(scenarioId).languages),
      name: summary.name,
      subtitle: summary.subtitle,
    },
    schema: SCENARIO_BUNDLE_SCHEMA,
    version: SCENARIO_BUNDLE_VERSION,
  };
};

// A scenario on a detailed map must carry a basemap too: a painted vector
// background with something drawn on it (docs/adr/0006). It is what a player
// sees before the detailed map downloads, or if they never download it, or on a
// game that cannot show one; without it they would see empty sea.
const DETAILED_MAP_NEEDS_BASIC_MAP =
  "This scenario names a detailed map but has no basemap. A scenario on a detailed map must also carry a basemap, so players who don't download the detailed one still see a map.";
const bundleBasicMapFeatures = (asset) => {
  if (asset?.mode !== "embedded") return 0;
  try {
    const payload = asset.encoding === "base64" || typeof asset.data === "string"
      ? JSON.parse(Buffer.from(String(asset.data ?? ""), "base64").toString("utf-8"))
      : asset.data;
    return Array.isArray(payload?.geojson?.features) ? payload.geojson.features.length : 0;
  } catch {
    return 0;
  }
};
const assertBundleHasBasicMap = (data, assets) => {
  if (!data?.world?.background?.tiled) return;
  if (data.world.background.kind === "vector" && bundleBasicMapFeatures(assets?.backgroundData) > 0) return;
  throw new Error(DETAILED_MAP_NEEDS_BASIC_MAP);
};

const importScenarioBundle = (bundle, { setSelected = true } = {}) => {
  ensureScenarioStore();

  if (!bundle || typeof bundle !== "object") {
    throw new Error("Scenario bundle must be a JSON object.");
  }

  // Accept every schema we can read, not just the one we write — a v1 bundle is
  // still perfectly importable, it just arrives unmarked and gets named by the
  // migration on first read.
  if (!isScenarioBundleSchema(bundle.schema)) {
    throw new Error("Unsupported scenario bundle schema.");
  }
  assertBundleHasBasicMap(bundle.data, bundle.assets);
  if (bundle.assets?.stats?.mode === "embedded") assertCustomStatsAsset(bundle.assets.stats.data);
  assertScenarioBundleBaselines(bundle);

  // A file that declares its map's projection is laid out here, once
  // (mapProjection.js); any other bundle passes through untouched.
  bundle = layOutScenarioBundle(bundle);

  const scenario = bundle.scenario && typeof bundle.scenario === "object" ? bundle.scenario : {};
  const data = bundle.data && typeof bundle.data === "object" ? bundle.data : {};
  const assets = bundle.assets && typeof bundle.assets === "object" ? bundle.assets : {};
  // Provenance the community hub attaches to a direct import (bundle.hubOrigin
  // rides alongside the schema fields; absent on file imports). Stamped LAST so
  // the import's own meta writes don't clear it.
  const hubOrigin = normalizeHubOrigin(bundle.hubOrigin);

  const created = createScenario({
    accentColor: scenario.accentColor,
    countryNameOverrides: scenario.countryNameOverrides,
    features: scenario.features,
    description: scenario.description,
    eyebrow: scenario.eyebrow,
    heroSubtitle: scenario.heroSubtitle,
    heroTitle: scenario.heroTitle,
    id: scenario.id,
    // null rather than nothing for a bundle without any: an import is a copy
    // of the bundle, never of another scenario.
    music: scenario.music ?? null,
    languages: scenario.languages ?? null,
    name: scenario.name,
    setActive: false,
    subtitle: scenario.subtitle,
  });

  const scenarioId = created.scenario.id;

  try {
    updateScenario(scenarioId, {
      game: data.game ?? {},
      prompts: data.prompts ?? {},
      storage: {
        actions: data.actions ?? [],
        advisor: data.advisor ?? [],
        chat: data.chat ?? [],
        events: data.events ?? [],
      },
      world: data.world ?? {},
      ...(data.world?.startingStatBaselines!==undefined?{statsDefinition:bundleStatsDefinition(bundle)}:{}),
    }, { bundleReplacement: true });

    for (const [assetKey, assetValue] of Object.entries(assets)) {
      if (!(Object.hasOwn(UPLOADABLE_SCENARIO_ASSET_FILES, assetKey))) {
        continue;
      }
      applyScenarioBundleAsset(scenarioId, assetKey, assetValue);
    }

    // A community basemap the game could not download is kept as its reference,
    // so opening the scenario later can try again (src/runtime/missingBasemap.js).
    const missingBasemap = missingBasemapOfBundle(bundle);
    writeScenarioMeta(scenarioId, { ...(hubOrigin ? { hubOrigin } : {}), ...(missingBasemap ? { missingBasemap } : {}) });
  } catch (error) {
    try {
      const scenarioDir = path.resolve(getScenarioDirectory(scenarioId));
      const resolvedRoot = path.resolve(SCENARIOS_DIR);
      if (scenarioDir.startsWith(resolvedRoot)) {
        fs.rmSync(scenarioDir, { recursive: true, force: true });
      }
      invalidateOwnerSchemaCache("scenario", scenarioId);
      const manifest = getScenarioManifest();
      const nextOrder = resolveOrderedIds(manifest.order, SCENARIOS_DIR, DEFAULT_SCENARIO_ID).filter(
        (entry) => entry !== scenarioId,
      );
      const nextSelectedScenarioId =
        manifest.selectedScenarioId === scenarioId ? (nextOrder[0] ?? "") : manifest.selectedScenarioId;
      saveScenarioManifest({ order: nextOrder, selectedScenarioId: nextSelectedScenarioId });
    } catch { /* best-effort rollback */ }
    throw error;
  }

  if (setSelected) {
    setSelectedScenario(scenarioId);
  }

  return getScenarioDetails(scenarioId);
};

// Write one bundle asset slot onto a scenario: embedded content lands on disk,
// anything else clears the slot. Shared by import (which visits the keys the
// bundle carries) and update-in-place (which visits EVERY key, so an asset the
// new version dropped doesn't linger from the old one).
const applyScenarioBundleAsset = (scenarioId, assetKey, assetValue) => {
  if (assetKey === COVER_IMAGE_ASSET_KEY) {
    if (assetValue?.mode === "embedded") {
      const normalizedCoverType = normalizeImageContentType(assetValue.contentType);
      const decoded = Buffer.from(String(assetValue.data ?? ""), "base64");
      fs.writeFileSync(getScenarioUploadPath(scenarioId, assetKey), decoded);
      writeScenarioMeta(scenarioId, {
        coverImageContentType: normalizedCoverType,
      });
    } else {
      removeFileIfPresent(getScenarioUploadPath(scenarioId, assetKey));
      writeScenarioMeta(scenarioId, { coverImageContentType: null });
    }
    return;
  }

  if (assetValue?.mode === "embedded") {
    if (Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey)) {
      writeJsonFile(getScenarioJsonPath(scenarioId, assetKey), assetValue.data ?? {});
    } else if (assetValue.encoding === "base64" || typeof assetValue.data === "string") {
      // Binary, or a bundle written before JSON assets stopped being base64'd.
      const decoded = Buffer.from(String(assetValue.data ?? ""), "base64");
      fs.writeFileSync(getScenarioUploadPath(scenarioId, assetKey), decoded);
      if (assetKey === "regionsGeojson") prebuildCoarseRegions(getScenarioUploadPath(scenarioId, assetKey));
    } else {
      // A JSON asset that travelled as JSON (geometry, a vector basemap).
      fs.writeFileSync(getScenarioUploadPath(scenarioId, assetKey), JSON.stringify(assetValue.data ?? {}), "utf-8");
      if (assetKey === "regionsGeojson") prebuildCoarseRegions(getScenarioUploadPath(scenarioId, assetKey), assetValue.data ?? {});
    }
    return;
  }

  if (Object.hasOwn(OPTIONAL_JSON_ASSET_FILES, assetKey)) {
    removeFileIfPresent(getScenarioJsonPath(scenarioId, assetKey));
  }
  removeFileIfPresent(getScenarioUploadPath(scenarioId, assetKey));
};

// The "Update" path for a hub-imported scenario: replace an EXISTING scenario's
// content with a fresh bundle. Keeps the local id (games reference scenarios by
// id, so their link survives) and createdAt; the name, description, world, and
// assets all come from the new bundle, and every uploadable asset the bundle
// doesn't carry is cleared. The new hubOrigin is stamped last, so the card's
// Update button reverts to New Game once the catalog refreshes. It renews the
// link the scenario has and never makes one: a scenario that is not a copy of
// the bundle's post (its player unlinked it, or it never was one) is refused
// before anything is written (hubProvenance.js hubOriginForUpdate).
const updateScenarioFromBundle = (scenarioId, bundle) => {
  ensureScenarioStore();

  if (!bundle || typeof bundle !== "object") {
    throw new Error("Scenario bundle must be a JSON object.");
  }
  if (!isScenarioBundleSchema(bundle.schema)) {
    throw new Error("Unsupported scenario bundle schema.");
  }

  // A file that declares its map's projection is laid out here, once
  // (mapProjection.js); any other bundle passes through untouched.
  bundle = layOutScenarioBundle(bundle);
  if (!fs.existsSync(getScenarioMetaPath(scenarioId))) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }
  assertBundleHasBasicMap(bundle.data, bundle.assets);
  if (bundle.assets?.stats?.mode === "embedded") assertCustomStatsAsset(bundle.assets.stats.data);
  assertScenarioBundleBaselines(bundle);

  const scenario = bundle.scenario && typeof bundle.scenario === "object" ? bundle.scenario : {};
  const data = bundle.data && typeof bundle.data === "object" ? bundle.data : {};
  const assets = bundle.assets && typeof bundle.assets === "object" ? bundle.assets : {};
  const hubOrigin = hubOriginForUpdate(readScenarioMeta(scenarioId).hubOrigin, bundle.hubOrigin);

  const metaPatch = {};
  for (const key of ["accentColor", "name", "subtitle", "description", "eyebrow", "heroTitle", "heroSubtitle"]) {
    if (scenario[key] != null) metaPatch[key] = scenario[key];
  }
  if (scenario.countryNameOverrides && typeof scenario.countryNameOverrides === "object") {
    metaPatch.countryNameOverrides = scenario.countryNameOverrides;
  }
  if (scenario.features && typeof scenario.features === "object") {
    metaPatch.features = normalizeFeatureSettings(scenario.features);
  }
  // The new version's music, or none: a version that dropped its music must
  // not go on playing the old version's.
  metaPatch.music = scenario.music ?? null;
  // Its language packs the same way: the new version's, or none.
  metaPatch.languages = scenario.languages ?? null;
  writeScenarioMeta(scenarioId, metaPatch);

  // A community basemap the game could not download arrives as its reference
  // (resolveScenarioBundleBackground). Keep the basemap this scenario already
  // has, and the world's note of what kind it is, rather than wipe a working
  // basemap over a failed download.
  const keepBackground = assets.backgroundData?.mode === "communityRef";
  const world = { ...(data.world ?? {}) };
  if (keepBackground) {
    const currentBackground = readJsonFile(getScenarioJsonPath(scenarioId, "world"), {})?.background;
    if (currentBackground) world.background = currentBackground;
    else delete world.background;
  }

  updateScenario(scenarioId, {
    game: data.game ?? {},
    prompts: data.prompts ?? {},
    storage: {
      actions: data.actions ?? [],
      advisor: data.advisor ?? [],
      chat: data.chat ?? [],
      events: data.events ?? [],
    },
    world,
    ...(world.startingStatBaselines!==undefined?{statsDefinition:bundleStatsDefinition(bundle)}:{}),
  }, { bundleReplacement: true });

  for (const assetKey of Object.keys(UPLOADABLE_SCENARIO_ASSET_FILES)) {
    if (keepBackground && assetKey === "backgroundData") continue;
    applyScenarioBundleAsset(scenarioId, assetKey, assets[assetKey]);
  }

  // The new version's basemap reference while it is still missing, so the
  // download is tried again and the copy keeps offering Update; cleared when
  // this version brought its basemap.
  writeScenarioMeta(scenarioId, { ...(hubOrigin ? { hubOrigin } : {}), missingBasemap: missingBasemapOfBundle(bundle) });

  return getScenarioDetails(scenarioId);
};

// A basemap payload as background.json holds it: { dataUrl } for an image,
// { geojson } for a vector map. Mirrored by the web store.
const basemapPayloadOf = (payload) => {
  if (typeof payload?.dataUrl === "string" && /^data:image\//i.test(payload.dataUrl)) return { dataUrl: payload.dataUrl };
  if (payload?.geojson && typeof payload.geojson === "object" && !Array.isArray(payload.geojson)) return { geojson: payload.geojson };
  throw new Error("That basemap has no image or map in it.");
};

// The community basemap an import or Update could not download
// (meta.missingBasemap), downloaded since: the game tries again when the
// scenario is opened (src/runtime/missingBasemap.js). The world takes the
// background description of the version that referenced it. Not an edit: a
// downloaded copy stays unedited and keeps following its post.
const restoreScenarioBasemap = (scenarioId, payload) => {
  ensureScenarioStore();
  if (!fs.existsSync(getScenarioMetaPath(scenarioId))) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }
  const { missingBasemap } = readScenarioMeta(scenarioId);
  if (!missingBasemap) throw new Error("This scenario is not waiting for a basemap.");
  const data = basemapPayloadOf(payload);

  const targetPath = getScenarioUploadPath(scenarioId, "backgroundData");
  ensureDirectory(path.dirname(targetPath));
  fs.writeFileSync(targetPath, JSON.stringify(data), "utf-8");
  const worldPath = getScenarioJsonPath(scenarioId, "world");
  const background = missingBasemap.background ?? readJsonFile(worldPath, {})?.background ?? {};
  mergeJsonAsset(worldPath, { background: { ...background, kind: data.geojson ? "vector" : "image" } }, JSON_ASSET_DEFAULTS.world);
  writeScenarioMeta(scenarioId, { missingBasemap: null }, { touch: false });
  return getScenarioDetails(scenarioId);
};

// ---------------------------------------------------------------------------
// Game bundles: one playthrough, as a portable record.
//
// A sibling of the scenario bundle above, with one difference that shapes all of
// it: a Game is a POINTER, not a world. Its map lives in a scenario folder this
// bundle does not carry, so the bundle records where the map came from
// (scenarioRef) and the caller decides whether to pack the scenario alongside it
// — see the zip built in src/runtime/gameZip.js.
//
// Restore points are deliberately NOT in `data`. They are ~40x the rest of a
// Game, and they travel as a zip entry of their own that the client moves as
// TEXT: parsing a 21 MB snapshots.json costs ~80 MB of heap, nothing here needs
// to look inside it, and the browser is where that would hurt.
//
// The schema string carries this project's name, as the scenario bundle's does.
const GAME_BUNDLE_SCHEMA = "open-historia-game-bundle/1";
const ACCEPTED_GAME_BUNDLE_SCHEMAS = new Set([GAME_BUNDLE_SCHEMA]);

// Everything a game folder holds except its restore points and its cover image.
const GAME_BUNDLE_DATA_KEYS = [
  "actions",
  "advisor",
  "chat",
  "events",
  "game",
  "prompts",
  "world",
  "colors",
  "flags",
  "tags",
  "stats",
  "institutionLogos",
  "intercepts",
  // The game's achievement progress (src/runtime/achievements/runtime.js).
  "achievements",
];

// Keys whose file is legitimately absent on a game that never had one. Writing
// an empty one on import is harmless but noisy, and `flags: {}` is not the same
// statement as "this game has no flags file".
const OPTIONAL_GAME_BUNDLE_KEYS = new Set(["colors", "flags", "tags", "stats", "institutionLogos", "intercepts", "achievements"]);

// Scenarios every install already has, so a game played on one never needs to
// carry a map. CLASSIC_SCENARIO_ID is where campaigns started on the older
// built-in map were moved.
const BUILT_IN_SCENARIO_IDS = new Set([DEFAULT_SCENARIO_ID, CLASSIC_SCENARIO_ID]);

// Roughly what a scenario weighs once bundled, so the CLIENT can decide whether
// it can carry it without downloading it first — which is the whole point, since
// downloading it is the thing that kills the tab. A bundle embeds every asset,
// pmtiles included, as base64, so it runs well above the folder on disk: base64
// is 4/3, and measured, a 220 MB hub map bundles to 297 MB.
const scenarioBundleBytes = (scenarioId) => {
  const dir = getScenarioDirectory(scenarioId);
  if (!fs.existsSync(dir)) return 0;

  let total = 0;
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        try { total += fs.statSync(full).size; } catch { /* a file that vanished mid-walk */ }
      }
    }
  };

  try { walk(dir); } catch { /* best effort: an unreadable scenario reports 0 */ }
  return Math.round(total * 1.34);
};

const exportGameBundle = (gameId) => {
  ensureGameStore();

  const game = getGameSummary(gameId);
  const scenario = getGameScenarioSummary(game.scenarioId);
  const data = {};

  // A game with no file of its own for an optional key leaves it out, so the
  // importer falls back to the scenario's (web twin: the same rule). Exported as
  // {}, it became the imported game's own file and hid the scenario's colours,
  // flags or tags.
  for (const assetKey of GAME_BUNDLE_DATA_KEYS) {
    const filePath = getGameJsonPath(gameId, assetKey);
    if (OPTIONAL_GAME_BUNDLE_KEYS.has(assetKey) && !fs.existsSync(filePath)) continue;
    data[assetKey] = readJsonFile(filePath, cloneJson(JSON_ASSET_DEFAULTS[assetKey] ?? {}));
  }

  // Stats definitions are scenario-authored while the source scenario exists.
  // Export the canonical current definition, not the game's stale portability
  // snapshot. If the scenario intentionally uses the standard sheet, omit the
  // optional asset so an imported orphan also uses the standard sheet.
  if (!scenario?.missing) {
    const statsPath = getScenarioJsonPath(game.scenarioId, "stats");
    if (fs.existsSync(statsPath)) data.stats = readJsonFile(statsPath, {});
    else delete data.stats;
  }

  return {
    data,
    exportedAt: new Date().toISOString(),
    game: {
      accentColor: game.accentColor,
      // When the campaign began and when it was last written, as the sender's
      // record had them. An import that minted its own would tell the receiver the
      // campaign started the moment it arrived.
      createdAt: game.createdAt,
      features: cloneJson(game.features),
      description: game.description,
      eyebrow: game.eyebrow,
      heroSubtitle: game.heroSubtitle,
      heroTitle: game.heroTitle,
      name: game.name,
      subtitle: game.subtitle,
      updatedAt: game.updatedAt,
    },
    schema: GAME_BUNDLE_SCHEMA,
    // Enough for the receiving install to decide whether it can open this game,
    // and to say what is missing when it cannot. `builtIn` and `hubOrigin` are
    // the SENDER'S answers: the sender is the only one who knows whether the map
    // is one both installs ship, or one that can still be fetched from the hub.
    scenarioRef: {
      builtIn: BUILT_IN_SCENARIO_IDS.has(game.scenarioId),
      // Only a copy that is still the post's file can be fetched again; an
      // edited one keeps its link but travels in the zip (hubProvenance.js).
      hubOrigin: fetchableHubOrigin(scenario?.hubOrigin),
      // This install does not have the map either — the game was imported without
      // it, or the scenario was deleted out from under it. There is nothing to
      // embed, so the zip travels as a pointer and the receiver is left in
      // exactly the position the sender is in, which is the honest answer.
      missing: Boolean(scenario?.missing),
      scenarioId: game.scenarioId,
      // Only worth measuring when the map might actually have to travel.
      scenarioBytes:
      scenario?.missing || BUILT_IN_SCENARIO_IDS.has(game.scenarioId) || fetchableHubOrigin(scenario?.hubOrigin)
      ? 0
      : scenarioBundleBytes(game.scenarioId),
      // A missing scenario is named by its id (buildScenarioCatalogEntry), which
      // is not a name a player can go and ask someone for. If THIS game was
      // itself imported without its map, it remembers what the last sender called
      // it — pass that on, so the name survives being handed along a chain
      // instead of decaying to an id at the first hop.
      scenarioName: scenario?.missing
      ? game.importedScenarioName || game.scenarioId
      : scenario?.name || game.scenarioId,
    },
  };
};

// The sender chose the name and it is information; mangling every import to
// guard against a collision that usually is not there costs more than it saves.
// So: keep it, and disambiguate only on an exact match.
const uniqueGameName = (requested) => {
  const name = String(requested ?? "").trim() || "Imported Game";
  const taken = new Set(getGameCatalog().games.map((entry) => entry.name));

  if (!taken.has(name)) return name;

  let candidate = `${name} (Imported)`;
  let attempt = 2;
  while (taken.has(candidate)) {
    candidate = `${name} (Imported ${attempt})`;
    attempt += 1;
  }
  return candidate;
};

// Deliberately NOT createGame: that seeds a new game's files from a scenario and
// throws when the scenario is absent. An imported game brings its own files, and
// may well name a scenario this install has never seen — which the library
// already knows how to show (getGameScenarioSummary marks it `missing`) rather
// than treating as an error. Nor does it activate: switching the current game
// would yank a player out of a campaign mid-turn, and the card has a Play button
// for when they are ready.
const importGameBundle = (bundle) => {
  ensureGameStore();

  if (!bundle || typeof bundle !== "object") {
    throw new Error("Game bundle must be a JSON object.");
  }

  if (!ACCEPTED_GAME_BUNDLE_SCHEMAS.has(bundle.schema)) {
    throw new Error("Unsupported game bundle schema.");
  }

  const meta = bundle.game && typeof bundle.game === "object" ? bundle.game : {};
  const data = bundle.data && typeof bundle.data === "object" ? bundle.data : {};
  const ref = bundle.scenarioRef && typeof bundle.scenarioRef === "object" ? bundle.scenarioRef : {};
  const requestedScenarioId = String(ref.scenarioId ?? "").trim() || DEFAULT_SCENARIO_ID;
  // A map the sender says is a hub file is this library's copy of that file,
  // never merely whatever holds the same id here (hubProvenance.js).
  const scenarioId = importedGameScenarioId({ ...ref, scenarioId: requestedScenarioId }, getScenarioCatalog().scenarios);

  const gameId = ensureUniqueId(meta.name || requestedScenarioId || "game", "game");
  const gameDir = getGameDirectory(gameId);
  ensureDirectory(gameDir);
  ensureDirectory(path.join(gameDir, "storage"));

  const arrivedAt = new Date().toISOString();
  // The sender's dates where it sent them, so the card reads as the campaign it
  // is rather than one begun on import. importedAt below is the arrival.
  const createdAt = String(meta.createdAt ?? "").trim() || arrivedAt;

  writeJsonFile(getGameMetaPath(gameId), {
    accentColor: String(meta.accentColor ?? "").trim() || DEFAULT_GAME_META.accentColor,
    features: normalizeFeatureOverrides(meta.features),
    createdAt,
    description: String(meta.description ?? "").trim() || DEFAULT_GAME_META.description,
    eyebrow: String(meta.eyebrow ?? "").trim() || DEFAULT_GAME_META.eyebrow,
    heroSubtitle: String(meta.heroSubtitle ?? "").trim() || DEFAULT_GAME_META.heroSubtitle,
    heroTitle: String(meta.heroTitle ?? "").trim() || DEFAULT_GAME_META.heroTitle,
    // What the SENDER called the scenario. Kept because a scenario this install
    // does not have is shown by its id, and an id is not what a player has to go
    // and ask the sender for.
    importedScenarioName: String(ref.scenarioName ?? "").trim() || null,
    // Whether the sender believed the map could still be fetched. Read when the
    // player presses Play on a game whose scenario is not here.
    importedScenarioOrigin: normalizeHubOrigin(ref.hubOrigin),
    importedAt: arrivedAt,
    name: uniqueGameName(meta.name),
    scenarioId,
    subtitle: String(meta.subtitle ?? "").trim() || DEFAULT_GAME_META.subtitle,
    updatedAt: String(meta.updatedAt ?? "").trim() || arrivedAt,
  });

  for (const assetKey of GAME_BUNDLE_DATA_KEYS) {
    const value = data[assetKey];
    if (value === undefined && OPTIONAL_GAME_BUNDLE_KEYS.has(assetKey)) continue;
    writeJsonFile(
      getGameJsonPath(gameId, assetKey),
      cloneJson(value ?? JSON_ASSET_DEFAULTS[assetKey] ?? {}),
    );
  }
  invalidateOwnerSchemaCache("game", gameId);

  const manifest = getGameManifest();
  manifest.order = resolveOrderedIds(manifest.order, GAMES_DIR, DEFAULT_GAME_ID).filter(
    (entry) => entry !== gameId,
  );
  manifest.order.unshift(gameId);
  saveGameManifest(manifest);

  return getGameDetails(gameId);
};

// Sync's replace (src/account/sync/sources.js): a game this library already
// holds takes another device's copy of itself, end to end encrypted on the way.
// Unlike an import it keeps its id, its place in the order and whether it is
// the active game; its name is the other copy's as written (no "(Imported)"),
// and its restore points stay this device's own. The scenario it names is
// resolved like an import's. The sync never calls this for the game the player
// has open: that one waits until it is closed.
const replaceGameFromBundle = (gameId, bundle) => {
  ensureGameStore();
  if (!bundle || typeof bundle !== "object" || !ACCEPTED_GAME_BUNDLE_SCHEMAS.has(bundle.schema)) {
    throw new Error("Unsupported game bundle schema.");
  }
  const current = getGameSummary(gameId);
  const meta = bundle.game && typeof bundle.game === "object" ? bundle.game : {};
  const data = bundle.data && typeof bundle.data === "object" ? bundle.data : {};
  const ref = bundle.scenarioRef && typeof bundle.scenarioRef === "object" ? bundle.scenarioRef : {};
  const requestedScenarioId = String(ref.scenarioId ?? "").trim();
  const scenarioId = requestedScenarioId
    ? importedGameScenarioId({ ...ref, scenarioId: requestedScenarioId }, getScenarioCatalog().scenarios)
    : current.scenarioId;
  const text = (value, fallback) => String(value ?? "").trim() || fallback;
  writeGameMeta(gameId, {
    accentColor: text(meta.accentColor, current.accentColor),
    features: normalizeFeatureOverrides(meta.features),
    description: text(meta.description, current.description),
    eyebrow: text(meta.eyebrow, current.eyebrow),
    heroSubtitle: text(meta.heroSubtitle, current.heroSubtitle),
    heroTitle: text(meta.heroTitle, current.heroTitle),
    name: text(meta.name, current.name),
    scenarioId,
    subtitle: text(meta.subtitle, current.subtitle),
  });
  for (const assetKey of GAME_BUNDLE_DATA_KEYS) {
    const value = data[assetKey];
    const filePath = getGameJsonPath(gameId, assetKey);
    if (value === undefined && OPTIONAL_GAME_BUNDLE_KEYS.has(assetKey)) {
      removeFileIfPresent(filePath);
      continue;
    }
    writeJsonFile(filePath, cloneJson(value ?? JSON_ASSET_DEFAULTS[assetKey] ?? {}));
  }
  invalidateOwnerSchemaCache("game", gameId);
  return getGameDetails(gameId);
};

// Restore points move as text on the CLIENT side, so the browser never parses
// them. The server is not the memory-constrained end, so here they are ordinary
// JSON: the route parses the body, this writes it (one file each, as a turn
// does; every one is written, since they come from another game).
const readGameSnapshots = (gameId) => {
  ensureGameStore();
  getGameSummary(gameId);
  return readRestorePoints(gameId);
};

const writeGameSnapshots = (gameId, snapshots, { controlSession } = {}) => {
  ensureGameStore();
  getGameSummary(gameId);
  const current = readJsonFile(getGameJsonPath(gameId, "game"), {});
  if (controlSession !== undefined || readRestorePointEntries(gameId).length > 0) {
    assertControlSession(controlSession, gameId, current);
  }
  storeRestorePoints(gameId, Array.isArray(snapshots) ? snapshots : [], { reuse: false });
  return { ok: true };
};

// One of the active game's restore points, by id: the file to send, or null.
// The staged reveal wants one world, not the archive of twelve.
const resolveRuntimeRestorePoint = (snapshotId) => {
  ensureGameStore();
  const activeGame = getActiveGameSummary();
  if (!activeGame?.id) return null;
  // The rename migration discards restore points that predate it.
  ensureGameOwnerSchema(activeGame.id);
  return restorePointPath(activeGame.id, String(snapshotId ?? ""));
};

// POST /api/runtime/snapshots: the open game's restore points changed by one
// turn or one undo (changeRestorePoints). `expectedGameId` is the campaign the
// page believes is open: another one's restore points are never touched.
const changeRuntimeRestorePoints = (body, { expectedGameId, controlSession } = {}) => {
  ensureGameStore();
  const change = readRestorePointChange(body);
  const gameId = getActiveGameId();
  if (!gameId) throw new Error("No active game.");
  if (expectedGameId !== undefined && expectedGameId !== gameId) {
    throw new StoreError("Another game is open now; its restore points were not changed.", { status: 409 });
  }
  recoverPendingTurnCommit(gameId);
  assertControlSession(controlSession, gameId, readJsonFile(getGameJsonPath(gameId, "game"), {}));
  ensureGameOwnerSchema(gameId);
  const entries = changeRestorePoints(gameId, change);
  writeGameMeta(gameId, {});
  return publicRestorePointIndex(entries);
};

// A time skip that finished while another game was open, kept for this one
// until the player applies or discards it (src/Game/AI/parkedTurn.js). By game
// id, because it is written while ANOTHER game is the active one. One per game;
// not in the bundle, a copy or an export: it belongs to this game's round, and
// is dropped by the game that reads it once that round has passed.
const PARKED_TURN_FILE = "storage/parked-turn.json";
const getGameParkedTurnPath = (gameId) => path.join(getGameDirectory(gameId), PARKED_TURN_FILE);

const readGameParkedTurn = (gameId) => {
  ensureGameStore();
  getGameSummary(gameId);
  const value = readJsonFile(getGameParkedTurnPath(gameId), null);
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
};

const writeGameParkedTurn = (gameId, parkedTurn, { controlSession } = {}) => {
  ensureGameStore();
  getGameSummary(gameId);
  assertControlSession(controlSession, gameId, readJsonFile(getGameJsonPath(gameId, "game"), {}));
  if (!parkedTurn || typeof parkedTurn !== "object" || Array.isArray(parkedTurn)) {
    throw new Error("A kept turn must be an object.");
  }
  if (String(parkedTurn.campaignId ?? "") !== gameId) {
    throw new Error(`This kept turn belongs to another game: ${parkedTurn.campaignId}`);
  }
  writeJsonFileAtomic(getGameParkedTurnPath(gameId), parkedTurn);
  return { ok: true };
};

const removeGameParkedTurn = (gameId, { controlSession } = {}) => {
  ensureGameStore();
  getGameSummary(gameId);
  assertControlSession(controlSession, gameId, readJsonFile(getGameJsonPath(gameId, "game"), {}));
  fs.rmSync(getGameParkedTurnPath(gameId), { force: true });
  return { ok: true };
};

export {
  scenarioMapFingerprint,
  createGame,
  createScenario,
  deleteGame,
  deleteScenario,
  emptyTrash,
  ensureGameStore,
  ensureScenarioStore,
  exportGameBundle,
  exportScenarioBundle,
  getGameCatalog,
  getGameDetails,
  getLibraryCatalog,
  getScenarioCatalog,
  getScenarioDetails,
  readScenarioLanguagePack,
  importGameBundle,
  replaceGameFromBundle,
  importScenarioBundle,
  listTrash,
  purgeOldTrash,
  restoreFromTrash,
  restoreScenarioBasemap,
  TRASH_KEEP_DAYS,
  updateScenarioFromBundle,
  readGameSnapshots,
  readGameParkedTurn,
  readRuntimeJsonAsset,
  resolveRuntimeRestorePoint,
  changeRuntimeRestorePoints,
  resolveRuntimeGeojsonAsset,
  removeGameAsset,
  removeGameParkedTurn,
  removeScenarioAsset,
  resolveGameUploadAsset,
  resolveScenarioCoarseRegionsAsset,
  resolveScenarioUploadAsset,
  resolveRuntimeBinaryAsset,
  setActiveGame,
  setActiveGameHold,
  setSelectedScenario,
  updateGame,
  updateScenario,
  uploadGameAsset,
  uploadScenarioAsset,
  writeGameSnapshots,
  writeGameParkedTurn,
  writeRuntimeJsonAsset,
  writeRuntimeTurnState,
  recoverPendingTurnCommit,
  migrateEmbeddedTiledArchives,
  listScenariosNamingTiledBasemap,
};
