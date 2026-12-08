import { isDissolvedPolity } from "../../runtime/ownerNames.js";
import { nativeUnallocatedWriteOptions } from "../../runtime/nativeStatsUnallocatedTerritory.js";
import {
  prepareCountryStatsKernel,
  projectCountryStatsScenarioCatalog,
} from "./countryStatsWorkerKernel.js";
import {
  appendCountryStatHistorySample,
  mergeCountryStatPatch,
  normalizeCountryStatSheet,
} from "../../runtime/countryStats.js";
import { IO_CONFIG, createWorkerIoClient } from "./runtimeIoBridge.js";
import { appendStatAssessmentReceipt } from "../../runtime/statAssessmentReceipts.js";

let cachedRegionUrl = "";
let cachedScenarioCatalog = null;

// On the website and in the Android app there is no server: /api/* is answered
// by a patch on the PAGE's fetch, which this worker's own fetch never sees. The
// page switches the bridge on with a `config` message, after which every
// runtime read and write below travels through it (runtimeIoBridge.js). The
// desktop's server answers a worker's fetch directly and never sends the config.
const ioBridge = createWorkerIoClient((message) => self.postMessage(message));
let bridgeRuntimeIo = false;
const runtimeFetch = (url, init) => (bridgeRuntimeIo ? ioBridge.fetch(url, init) : fetch(url, init));

const fetchRuntimeJson = async (url, { allowMissing = false } = {}) => {
  if (!url) {
    if (allowMissing) return null;
    throw new Error("Stats worker runtime URL is missing.");
  }

  const response = await runtimeFetch(url, {
    cache: "no-store",
    credentials: "same-origin",
  });

  if (!response.ok) {
    if (allowMissing) return null;
    throw new Error(`Stats worker failed to load ${url}: HTTP ${response.status}`);
  }

  return response.json();
};

const persistRuntimeJson = async (url, value) => {
  const serializeStartedAt =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const body = JSON.stringify(value);
  const serializedAt =
    typeof performance !== "undefined" ? performance.now() : Date.now();

  const response = await runtimeFetch(url, {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body,
  });
  if (!response.ok) {
    throw new Error(`Stats worker failed to save ${url}: HTTP ${response.status}`);
  }

  const savedText = await response.text();
  const responseReadAt =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const saved = savedText ? JSON.parse(savedText) : value;
  const parsedAt =
    typeof performance !== "undefined" ? performance.now() : Date.now();

  return {
    saved,
    timings: {
      stringify: Math.max(0, serializedAt - serializeStartedAt),
      putAndRead: Math.max(0, responseReadAt - serializedAt),
      echoParse: Math.max(0, parsedAt - responseReadAt),
      total: Math.max(0, parsedAt - serializeStartedAt),
    },
  };
};

const persistCountryStats = async (payload = {}) => {
  const urls = payload?.urls || {};
  const country = String(payload?.code || "").trim();
  if (!country) throw new Error("Stats worker persistence country is missing.");

  // Re-fetch immediately before committing. AI generation may have taken seconds;
  // using the pre-AI worker snapshot here could overwrite unrelated world changes.
  const world = await fetchRuntimeJson(urls.world);
  if (!world || typeof world !== "object") {
    throw new Error("Stats worker persistence could not load canonical world state.");
  }
  if (isDissolvedPolity(world, country)) return { staleAssessment: true };
  if (!world.countryStats || typeof world.countryStats !== "object") {
    world.countryStats = {};
  }

  // A scoped assessment was based on one specific canonical sheet.
  if (payload.expectedPrevious !== undefined && JSON.stringify(normalizeCountryStatSheet(world.countryStats[country]) ?? null) !== JSON.stringify(payload.expectedPrevious)) {
    return { staleAssessment: true };
  }
  // The worker's cache echo carries one sheet, not finance debt state.
  // Delegate finance-owned sheets before any PUT, to the normal canonical
  // main-thread fallback which can publish the whole reconciled World.
  if (world.projectFinanceDebt?.some(row=>row.owner===country)) return { delegatedToCanonical:true };
  const prior = world.countryStats[country];
  const mergedSheet = mergeCountryStatPatch(
    prior,
    payload?.sheet || {},
    nativeUnallocatedWriteOptions(world,country,payload?.sheet,{
      replaceComponents: payload.replaceComponents !== false,
      continuity:
        payload?.continuity && typeof payload.continuity === "object"
          ? payload.continuity
          : null,
    }),
  );
  if (!mergedSheet || typeof mergedSheet !== "object") {
    throw new Error(`Stats worker could not merge the canonical sheet for ${country}.`);
  }

  const nextSheet = appendStatAssessmentReceipt(payload.assessmentContext ? normalizeCountryStatSheet(prior) : null, mergedSheet, payload.assessmentContext, { date: payload.date, round: payload.round });
  world.countryStats[country] = nextSheet;
  world.countryStatsHistory = appendCountryStatHistorySample(
    world.countryStatsHistory,
    country,
    nextSheet,
    {
      date: String(payload?.date || ""),
      round: Math.max(0, Math.trunc(Number(payload?.round) || 0)),
    },
  );

  const persisted = await persistRuntimeJson(urls.world, world);
  const savedWorld =
    persisted.saved && typeof persisted.saved === "object"
      ? persisted.saved
      : world;
  const savedSheet =
    savedWorld?.countryStats?.[country] &&
    typeof savedWorld.countryStats[country] === "object"
      ? savedWorld.countryStats[country]
      : nextSheet;
  const historySeries = Array.isArray(savedWorld?.countryStatsHistory?.[country])
    ? savedWorld.countryStatsHistory[country]
    : Array.isArray(world?.countryStatsHistory?.[country])
      ? world.countryStatsHistory[country]
      : [];

  return {
    sheet: savedSheet,
    historySeries,
    timings: persisted.timings,
  };
};

const loadScenarioCatalog = async (url) => {
  if (cachedScenarioCatalog && cachedRegionUrl === url) {
    return cachedScenarioCatalog;
  }

  const geojson = await fetchRuntimeJson(url, { allowMissing: true });
  if (!geojson || !Array.isArray(geojson?.features) || geojson.features.length === 0) {
    return null;
  }

  const catalog = projectCountryStatsScenarioCatalog(geojson);

  // Scenario geometry is static for the lifetime of a runtime-token URL. Keep only
  // the compact metadata projection; release the giant GeoJSON object after this
  // function returns so the worker can GC the polygon coordinates.
  cachedRegionUrl = url;
  cachedScenarioCatalog = catalog;
  return catalog;
};

self.onmessage = async (event) => {
  const type = String(event?.data?.type || "");
  if (type === IO_CONFIG) {
    bridgeRuntimeIo = Boolean(event.data.bridgeRuntimeIo);
    return;
  }
  if (ioBridge.handle(event?.data)) return;
  const id = Number(event?.data?.id);
  if (!["prepare", "persist"].includes(type)) return;

  const startedAt =
    typeof performance !== "undefined" ? performance.now() : Date.now();

  try {
    const payload = event?.data?.payload || {};

    if (type === "persist") {
      const result = await persistCountryStats(payload);
      const endedAt =
        typeof performance !== "undefined" ? performance.now() : Date.now();
      self.postMessage({
        id,
        result,
        timings: {
          ...(result?.timings || {}),
          totalWall: Math.max(0, endedAt - startedAt),
        },
      });
      return;
    }

    const urls = payload?.urls || {};

    // R2.39: the worker owns its own loading. These network waits, JSON.parse calls,
    // giant regions.geojson parse, and region-catalog projection all happen on THIS
    // thread instead of being prepared/cloned by the React/MapLibre thread.
    const [world, events, game, scenarioCatalog] = await Promise.all([
      fetchRuntimeJson(urls.world),
      fetchRuntimeJson(urls.events),
      fetchRuntimeJson(urls.game),
      loadScenarioCatalog(urls.regionsGeojson),
    ]);

    if (!scenarioCatalog?.length) {
      const error = new Error(
        "Stats worker could not resolve the active scenario region catalog."
      );
      error.code = "STATS_WORKER_REGION_CATALOG_UNAVAILABLE";
      throw error;
    }

    const loadedAt =
      typeof performance !== "undefined" ? performance.now() : Date.now();

    const result = await prepareCountryStatsKernel({
      code: payload.code || "",
      bundle: {
        events: Array.isArray(events) ? events : [],
        game: game && typeof game === "object" ? game : {},
        world: world && typeof world === "object" ? world : {},
      },
      scenarioCatalog,
      fallbackCatalog: [],
      forceReassess: Boolean(payload.forceReassess),
    });

    const endedAt =
      typeof performance !== "undefined" ? performance.now() : Date.now();

    self.postMessage({
      id,
      result,
      timings: {
        load: Math.max(0, loadedAt - startedAt),
        compute: Math.max(0, endedAt - loadedAt),
        total: Math.max(0, endedAt - startedAt),
      },
    });
  } catch (error) {
    self.postMessage({
      id,
      error: String(error?.message || error || "Country Stats worker failed."),
      errorCode: String(error?.code || ""),
    });
  }
};
