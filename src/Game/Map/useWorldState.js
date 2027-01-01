import { capitalMapNames } from "../../runtime/capitalSeats.js";
import { useEffect, useState, useSyncExternalStore } from "react";
import { JSON_URLS, encodeOwnBasemaps, readJson, reportPerfOperation } from "../../runtime/assets.js";
import { recordMapTrace, recordMapWork } from "../../runtime/mapPerfTrace.js";
import { buildOwnerAliasMap, createOwnerResolver } from "../../runtime/ownerNames.js";
import { normalizeGroupAreas, normalizeGroups } from "../../runtime/groups.js";
import { isFictionalWorld } from "../../runtime/scenarioCanon.js";
import { normalizeRegionTypes } from "../../runtime/regionTypes.js";
import { battlefieldHeldClaimants } from "../../runtime/fronts/heldRegions.js";
import { mapViewOf, projectionIsDefault, sheetBounds } from "../../../server/mapProjection.js";
import { noteMapMeasure } from "../../runtime/mapMeasure.js";
import {
  institutionsForMap,
  politicalActorsForMap,
  powerTiersForMap,
  sovereigntyOverridesForMap,
} from "../../runtime/diplomaticWorldSlices.js";

// Map-facing world store — R5.0 event-driven edition.
//
// Canonical same-tab writes already dispatch `oh:world-updated`. The previous
// 90-second "safety" poll force-fetched + parsed world.json on the renderer
// thread and could interrupt otherwise idle map interaction. Bootstrap once from
// the already-warmed asset cache, then update only when canonical state changes.

const EMPTY_OBJECT = Object.freeze({});
const EMPTY_MARKERS = Object.freeze([]);
const EMPTY_REGION_TYPES = Object.freeze([]);
const EMPTY_ARRAY = Object.freeze([]);

let sharedState = null;
let publishedState = null;
let listenersInstalled = false;
let bootstrapPromise = null;
const subscribers = new Set();
const documentReaders = new Set();
let overrideState = null;

const effectiveState = () => overrideState ?? sharedState;

const areEqualShallow = (a, b) => {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i];
    if (a[key] !== b[key]) return false;
  }
  return true;
};

const areEqualStructured = (a, b) => {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if (!areEqualStructured(a[index], b[index])) return false;
    }
    return true;
  }

  if (typeof a === "object") {
    if (Array.isArray(b)) return false;
    const keysA = Object.keys(a);
    if (keysA.length !== Object.keys(b).length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!areEqualStructured(a[key], b[key])) return false;
    }
    return true;
  }

  return Object.is(a, b);
};

// The renderer keys colours, surfaces and labels by owner token. A save from
// before owner folding, or one written by a build without it, can hold a
// polity's regions under both its token ("Russia") and its display name
// ("Russian Federation"); gameState.normalizeWorldState folds those on read,
// but the map store reads the raw world, so the map painted and labelled two
// polities. Fold the same way here. The objects are rebuilt only when a token
// actually changes, so the store's reference comparisons stay meaningful.
export const foldOwnerTokens = (state) => {
  const overrides = state?.regionOwnershipOverrides;
  const claimants = state?.regionClaimants;
  const polityOverrides = state?.polityOverrides;
  if (!polityOverrides || typeof polityOverrides !== "object") {
    return { overrides: overrides ?? EMPTY_OBJECT, claimants: claimants ?? EMPTY_OBJECT };
  }
  const aliasMap = buildOwnerAliasMap(polityOverrides);
  if (!aliasMap.size) {
    return { overrides: overrides ?? EMPTY_OBJECT, claimants: claimants ?? EMPTY_OBJECT };
  }
  const resolve = createOwnerResolver(aliasMap);

  let foldedOverrides = overrides ?? EMPTY_OBJECT;
  if (overrides && typeof overrides === "object") {
    let changed = false;
    const next = {};
    for (const [regionId, owner] of Object.entries(overrides)) {
      const folded = resolve(owner) || owner;
      if (folded !== owner) changed = true;
      next[regionId] = folded;
    }
    if (changed) foldedOverrides = next;
  }

  let foldedClaimants = claimants ?? EMPTY_OBJECT;
  if (claimants && typeof claimants === "object") {
    let changed = false;
    const next = {};
    for (const [regionId, names] of Object.entries(claimants)) {
      if (!Array.isArray(names)) {
        next[regionId] = names;
        continue;
      }
      const folded = names.map((name) => resolve(name) || name);
      if (folded.some((name, index) => name !== names[index])) {
        changed = true;
        next[regionId] = folded;
      } else {
        next[regionId] = names;
      }
    }
    if (changed) foldedClaimants = next;
  }

  return { overrides: foldedOverrides, claimants: foldedClaimants };
};

// The map's view of the claimant list: a region whose dispute the world has
// ended (gameState.js settledRegionClaims) is present with no claimants, so the
// map does not fall back to the claimants its geojson feature bakes in — the
// world's list is authoritative wherever it has a say. A region disputed again
// has a live list, which wins; one the world never recorded stays absent and
// still shows what the scenario's map declares.
const NO_CLAIMANTS = Object.freeze([]);
export const withSettledClaims = (claimants, settled) => {
  const live = claimants ?? EMPTY_OBJECT;
  const ids = Array.isArray(settled)
    ? settled.filter((id) => typeof id === "string" && id && !Object.prototype.hasOwnProperty.call(live, id))
    : [];
  if (!ids.length) return live;
  const next = { ...live };
  for (const id of ids) next[id] = NO_CLAIMANTS;
  return next;
};

// Ground one side of a battlefield has taken from the other is drawn as the
// taker's, not in a disputed region's stripes (runtime/fronts/heldRegions.js).
// The world is cleaned of those claimants when a turn's land war is written;
// this is the same rule laid over what the map draws, so that a game saved
// before then is right as soon as it is opened. The list given comes back when
// there is nothing to take off it.
export const withoutHeldDisputes = (claimants, state, owners) => {
  const changed = battlefieldHeldClaimants({
    battlefields: state?.battlefields,
    owners,
    sovereigns: state?.regionSovereigntyOverrides,
    claimants,
  });
  if (changed.size === 0) return claimants;
  const next = { ...claimants };
  for (const [regionId, kept] of changed) next[regionId] = kept.length > 0 ? kept : NO_CLAIMANTS;
  return next;
};

// The capitals countries name in their figures, lower case and one a line; a
// dissolved country's no longer counts.
export const retiredCapitalNamesOf = (state) => capitalMapNames(state).retired.join("\n");
export const capitalNamesOf = (state) => {
  const stats = state?.countryStats && typeof state.countryStats === "object" ? state.countryStats : {};
  const gone = (name) => String(state?.polityOverrides?.[name]?.status ?? "").toLowerCase() === "dissolved";
  return [...new Set(Object.entries(stats)
    .filter(([name]) => !gone(name))
    .map(([, sheet]) => String(sheet?.capitalMap?.current?.baseName || sheet?.capital || "").trim().toLowerCase())
    .filter(Boolean))].sort().join("\n");
};

const deriveMapState = (state) => ({
  worldState: state,
  worldKnown: Boolean(state && Object.keys(state).length > 0),
  fictionalWorld: isFictionalWorld(state ?? {}),
  customRegions: Boolean(state?.customRegions),
  customGeometry: Boolean(
    state?.customGeometry ??
    Object.keys(state?.regionOwnershipOverrides ?? EMPTY_OBJECT).some((id) => !String(id).includes(".")),
  ),
  customCities: Boolean(state?.customCities),
  basemap: state?.basemap || null,
  background: state?.background ?? null,
  // A string, so an unchanged list keeps its identity: null = any built-in map.
  allowedBasemaps: Array.isArray(state?.allowedBasemaps) ? state.allowedBasemaps.map(String).join(",") : null,
  // The scenario's other basemaps of its own, a string for the same reason.
  ownBasemaps: encodeOwnBasemaps(state?.ownBasemaps),
  // Where a picture with no bounds of its own lies: the scenario's sheet, as
  // an imported picture is laid (server/mapProjection.js layOutScenarioBundle);
  // null for Mercator, whose sheet is the whole square. A string, as above.
  pictureSheet: projectionIsDefault(state?.projection) ? null : JSON.stringify(sheetBounds(state.projection)),
  // How the scenario lets its map be shown (world.projection: mapViewOf).
  noGlobe: mapViewOf(state?.projection).noGlobe,
  noWrap: mapViewOf(state?.projection).noWrap,
  ...(() => {
    const folded = foldOwnerTokens(state);
    return {
      regionOwnershipOverrides: folded.overrides,
      regionClaimants: withoutHeldDisputes(withSettledClaims(folded.claimants, state?.settledRegionClaims), state, folded.overrides),
    };
  })(),
  polityOverrides: state?.polityOverrides ?? EMPTY_OBJECT,
  // Groups and the regions they control (runtime/groups.js), read through the
  // same normalizer the game uses; a world without groups costs nothing.
  ...(() => {
    if (!state?.groups || !Object.keys(state.groups).length) return { groups: EMPTY_OBJECT, groupAreas: EMPTY_OBJECT };
    const groups = normalizeGroups(state.groups);
    return { groups, groupAreas: normalizeGroupAreas(state.groupAreas, groups) };
  })(),
  markers: Array.isArray(state?.markers) ? state.markers : EMPTY_MARKERS,
  puppets: Array.isArray(state?.puppets) ? state.puppets : EMPTY_ARRAY,
  wars: Array.isArray(state?.wars) ? state.wars : EMPTY_ARRAY,
  relations: Array.isArray(state?.relations) ? state.relations : EMPTY_ARRAY,
  agreements: Array.isArray(state?.agreements) ? state.agreements : EMPTY_ARRAY,
  // The political world the diplomatic map draws (runtime/diplomaticViews.js),
  // cut to its public enums and members (runtime/diplomaticWorldSlices.js).
  institutions: institutionsForMap(state?.institutions),
  politicalActors: politicalActorsForMap(state?.politicalActors),
  powerStatus: powerTiersForMap(state?.powerStatus),
  regionSovereigntyOverrides: sovereigntyOverridesForMap(state?.regionSovereigntyOverrides),
  // The scenario's region types (runtime/regionTypes.js), whose look the map
  // draws; a scenario saved before they were exported has none.
  regionTypes: Array.isArray(state?.regionTypes) && state.regionTypes.length
    ? normalizeRegionTypes(state.regionTypes)
    : EMPTY_REGION_TYPES,
  cityRenames: state?.cityRenames ?? EMPTY_OBJECT,
  regionRenames: state?.regionRenames ?? EMPTY_OBJECT,
  cityPopulations: state?.cityPopulations ?? EMPTY_OBJECT,
  // The cities countries name their capitals now (world.countryStats), in
  // lower case, for the city layers' stars (Cities.jsx). A string, so a
  // republish that names the same ones is the same value.
  capitalNames: capitalNamesOf(state),
  retiredCapitalNames: retiredCapitalNamesOf(state),
  labelFont: state?.labelFont ?? "",
  labelHaloColor: state?.labelHaloColor ?? "",
  labelTextColor: state?.labelTextColor ?? "",
});

const sameMapState = (prev, next) =>
  Boolean(prev) &&
  prev.worldKnown === next.worldKnown &&
  prev.fictionalWorld === next.fictionalWorld &&
  prev.customRegions === next.customRegions &&
  prev.customGeometry === next.customGeometry &&
  prev.customCities === next.customCities &&
  prev.basemap === next.basemap &&
  prev.background === next.background &&
  prev.allowedBasemaps === next.allowedBasemaps &&
  prev.ownBasemaps === next.ownBasemaps &&
  prev.pictureSheet === next.pictureSheet &&
  prev.noGlobe === next.noGlobe &&
  prev.noWrap === next.noWrap &&
  prev.labelFont === next.labelFont &&
  prev.labelHaloColor === next.labelHaloColor &&
  prev.labelTextColor === next.labelTextColor &&
  prev.regionOwnershipOverrides === next.regionOwnershipOverrides &&
  prev.regionClaimants === next.regionClaimants &&
  prev.markers === next.markers &&
  prev.puppets === next.puppets &&
  prev.wars === next.wars &&
  prev.relations === next.relations &&
  prev.agreements === next.agreements &&
  prev.institutions === next.institutions &&
  prev.politicalActors === next.politicalActors &&
  prev.powerStatus === next.powerStatus &&
  prev.regionSovereigntyOverrides === next.regionSovereigntyOverrides &&
  prev.regionTypes === next.regionTypes &&
  prev.cityRenames === next.cityRenames &&
  prev.regionRenames === next.regionRenames &&
  prev.cityPopulations === next.cityPopulations &&
  prev.capitalNames === next.capitalNames &&
  prev.retiredCapitalNames === next.retiredCapitalNames &&
  prev.groups === next.groups &&
  prev.groupAreas === next.groupAreas &&
  prev.polityOverrides === next.polityOverrides;

const stabilizeMapStateReferences = (prev, next) => {
  if (!prev) return next;
  return {
    ...next,
    background: areEqualStructured(prev.background, next.background)
      ? prev.background
      : next.background,
    regionOwnershipOverrides: areEqualShallow(
      prev.regionOwnershipOverrides,
      next.regionOwnershipOverrides,
    )
      ? prev.regionOwnershipOverrides
      : next.regionOwnershipOverrides,
    regionClaimants: areEqualStructured(prev.regionClaimants, next.regionClaimants)
      ? prev.regionClaimants
      : next.regionClaimants,
    polityOverrides: areEqualStructured(prev.polityOverrides, next.polityOverrides)
      ? prev.polityOverrides
      : next.polityOverrides,
    markers: areEqualStructured(prev.markers, next.markers)
      ? prev.markers
      : next.markers,
    puppets: areEqualStructured(prev.puppets, next.puppets)
      ? prev.puppets
      : next.puppets,
    wars: areEqualStructured(prev.wars, next.wars)
      ? prev.wars
      : next.wars,
    relations: areEqualStructured(prev.relations, next.relations)
      ? prev.relations
      : next.relations,
    agreements: areEqualStructured(prev.agreements, next.agreements)
      ? prev.agreements
      : next.agreements,
    institutions: areEqualStructured(prev.institutions, next.institutions)
      ? prev.institutions
      : next.institutions,
    politicalActors: areEqualStructured(prev.politicalActors, next.politicalActors)
      ? prev.politicalActors
      : next.politicalActors,
    powerStatus: areEqualShallow(prev.powerStatus, next.powerStatus)
      ? prev.powerStatus
      : next.powerStatus,
    regionSovereigntyOverrides: areEqualShallow(prev.regionSovereigntyOverrides, next.regionSovereigntyOverrides)
      ? prev.regionSovereigntyOverrides
      : next.regionSovereigntyOverrides,
    regionTypes: areEqualStructured(prev.regionTypes, next.regionTypes)
      ? prev.regionTypes
      : next.regionTypes,
    regionRenames: areEqualShallow(prev.regionRenames, next.regionRenames) ? prev.regionRenames : next.regionRenames,
    cityRenames: areEqualStructured(prev.cityRenames, next.cityRenames)
      ? prev.cityRenames
      : next.cityRenames,
    cityPopulations: areEqualStructured(prev.cityPopulations, next.cityPopulations)
      ? prev.cityPopulations
      : next.cityPopulations,
    groups: areEqualStructured(prev.groups, next.groups) ? prev.groups : next.groups,
    groupAreas: areEqualStructured(prev.groupAreas, next.groupAreas) ? prev.groupAreas : next.groupAreas,
  };
};

const publish = ({ force = false } = {}) => {
  const state = effectiveState();
  if (!state) return;
  // What the map measures distances by (runtime/mapMeasure.js), for what it draws in kilometres.
  noteMapMeasure(state);
  const rawNext = deriveMapState(state);
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  const next = force
    ? rawNext
    : stabilizeMapStateReferences(publishedState, rawNext);
  const unchanged = !force && sameMapState(publishedState, next);
  const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt;
  reportPerfOperation("compare map-facing world slices", elapsed, { warnAt: 25 });
  recordMapWork("useWorldState:compare", elapsed, { force, subscribers: subscribers.size });
  // An open region card can need a new division of a region even when
  // every map layer's selected slice is identical.
  for (const notify of documentReaders) notify();
  if (unchanged) {
    recordMapTrace("world-store:no-op", { force, subscribers: subscribers.size });
    return;
  }

  publishedState = next;
  recordMapTrace("world-store:publish", {
    force,
    subscribers: subscribers.size,
    override: Boolean(overrideState),
    markers: next.markers?.length ?? 0,
  });
  for (const fn of subscribers) fn(next);
};

export const getWorldStateSnapshot = () => effectiveState();

export const setWorldStateOverride = (next) => {
  overrideState = next && typeof next === "object" ? next : null;
  recordMapTrace("world-store:override", { active: Boolean(overrideState) });
  publish();
};

const bootstrap = async () => {
  if (sharedState) return sharedState;
  if (bootstrapPromise) return bootstrapPromise;
  const request = readJson(JSON_URLS.world, {
    defaultValue: {},
    force: false,
    clone: false,
  })
    .then((world) => {
      // A newer save or an authoritative write may have arrived while this
      // read was in flight. Its reply no longer owns the map.
      if (request !== bootstrapPromise || sharedState) return sharedState;
      sharedState = world && typeof world === "object" ? world : {};
      publish();
      return sharedState;
    })
    .catch(() => {
      if (request !== bootstrapPromise || sharedState) return sharedState;
      sharedState = {};
      publish();
      return sharedState;
    })
    .finally(() => {
      if (request === bootstrapPromise) bootstrapPromise = null;
    });
  bootstrapPromise = request;
  return request;
};

const onWorldUpdated = (event) => {
  const next = event?.detail?.world;
  if (!next || typeof next !== "object") return;
  sharedState = next;
  recordMapTrace("world-store:canonical-update", {
    override: Boolean(overrideState),
    storylines: Array.isArray(next.storylines) ? next.storylines.length : 0,
    markers: Array.isArray(next.markers) ? next.markers.length : 0,
  });
  if (!overrideState) publish();
};

// Another save became active (library.js). Everything held here belongs to the
// previous save: drop it and bootstrap again from the new save's world.json,
// which JSON_URLS.world already points at. The override is dropped too - a
// reveal staged from the old save must not be painted over the new one.
const onActiveGameChanged = () => {
  sharedState = null;
  overrideState = null;
  publishedState = null;
  bootstrapPromise = null;
  recordMapTrace("world-store:game-switch", { subscribers: subscribers.size });
  if (subscribers.size || documentReaders.size) {
    for (const notify of documentReaders) notify();
    // Drop the previous campaign in both map layers and background readers
    // before waiting for this campaign's first world.
    for (const notify of subscribers) notify(emptyMap());
    void bootstrap();
  }
};

const installListeners = () => {
  if (listenersInstalled || typeof window === "undefined") return;
  listenersInstalled = true;
  window.addEventListener("oh:world-updated", onWorldUpdated);
  window.addEventListener("oh:active-game-changed", onActiveGameChanged);
};

let blankMap;
const emptyMap = () => (blankMap ??= deriveMapState({}));
const currentMap = () => publishedState ?? emptyMap();
const waitForGame = () => () => {};
const subscribeMap = (notify) => {
  installListeners();
  subscribers.add(notify);
  if (!publishedState) {
    if (effectiveState()) publish({ force: true });
    else void bootstrap();
  }
  return () => subscribers.delete(notify);
};

// `wait` is for a caller that is on screen before any game is opened (the
// cover a game opens under, mounted with the main menu: runtime/gameEntry.js):
// while it is set nothing is subscribed and world.json is not read.
export function useWorldState({ wait = false } = {}) {
  return useSyncExternalStore(wait ? waitForGame : subscribeMap, wait ? emptyMap : currentMap, emptyMap);
}

const noDocument = () => null;
const subscribeDocument = (notify) => {
  installListeners();
  documentReaders.add(notify);
  if (!effectiveState()) void bootstrap();
  return () => documentReaders.delete(notify);
};

// Card details follow the same staged day as the map, including the fields
// a map layer does not draw. A closed card holds no reference to the save.
export function useVisibleWorldDocument(active) {
  return useSyncExternalStore(active ? subscribeDocument : waitForGame,
    active ? getWorldStateSnapshot : noDocument, noDocument);
}

export function useWorldBackground() {
  const [state, setState] = useState(() => {
    const current =
      publishedState ??
      (effectiveState() ? deriveMapState(effectiveState()) : null);

    return {
      background: current?.background ?? null,
      basemap: current?.basemap || null,
      allowedBasemaps: current?.allowedBasemaps ?? null,
      ownBasemaps: current?.ownBasemaps ?? null,
      pictureSheet: current?.pictureSheet ?? null,
      noGlobe: Boolean(current?.noGlobe),
      noWrap: Boolean(current?.noWrap),
    };
  });

  useEffect(() => {
    installListeners();

    const handler = (data) => {
      const background = data?.background ?? null;
      const basemap = data?.basemap || null;
      const allowedBasemaps = data?.allowedBasemaps ?? null;
      const ownBasemaps = data?.ownBasemaps ?? null;
      const pictureSheet = data?.pictureSheet ?? null;
      const noGlobe = Boolean(data?.noGlobe);
      const noWrap = Boolean(data?.noWrap);

      setState((prev) => {
        const backgroundSame =
          prev.background === background ||
          areEqualStructured(prev.background, background);

        if (backgroundSame && prev.basemap === basemap && prev.allowedBasemaps === allowedBasemaps && prev.ownBasemaps === ownBasemaps && prev.pictureSheet === pictureSheet && prev.noGlobe === noGlobe && prev.noWrap === noWrap) {
          return prev;
        }

        return { background, basemap, allowedBasemaps, ownBasemaps, pictureSheet, noGlobe, noWrap };
      });
    };

    subscribers.add(handler);

    if (publishedState) {
      handler(publishedState);
    } else if (effectiveState()) {
      publish({ force: true });
    } else {
      void bootstrap();
    }

    return () => {
      subscribers.delete(handler);
    };
  }, []);

  return state;
}
