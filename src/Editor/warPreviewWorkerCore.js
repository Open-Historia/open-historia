/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// What the War workspace's worker (warPreviewWorker.js) answers what the Workshop
// sends it, apart from the worker itself so that it is tried in plain node.
// Everything in a message is data.
//
//   { kind: "regions", ids, changed, shapes }
//                     the map's regions: every id in the map's order, the
//                     regions written since the last time (GeoJSON features),
//                     and whether any shape or kind of region changed or a
//                     region came or went (the engine's map is built again
//                     only then)
//   { kind: "doc", doc, context, unitTypes, colors }
//                     the document (warPreview.js previewDocumentOf), what the
//                     scenario keeps outside it (warPreviewContextOf), its unit
//                     types and the owners' colours
//   { kind: "ask", id, layer, params }
//                     one overlay ("sea-air", "ground", "weather", "forces",
//                     "fronts"; the weather's params { regionId, day }: the
//                     region and so many days after the game's first), answered { kind: "answer", id, layer, value,
//                     ms } or { kind: "failed", id, layer, error }
//
// Each stage is kept by what it is made from, so an edit makes again only what
// it reaches: a region painted to another owner keeps the engine's map and its
// sea net (built once, the slow part: some 2 s on Modern Day) and makes the
// world, the opening and the overlay again; a city moved does the same; a
// shape redrawn, a region retyped to water or a sea mark placed builds the
// map again.

import {
  forcesOverlayOf, frontsOverlayOf, goingOverlayOf, openingOf, previewAtlasOf, previewMapOf, previewSettingOf,
  previewWarsOf, previewWorldOf, seaAirOverlayOf, weatherOverlayOf,
} from "./warPreview.js";
import { addGameDays } from "../runtime/gameDates.js";

export const PREVIEW_LAYERS = Object.freeze(["sea-air", "ground", "weather", "forces", "fronts"]);

export const createPreviewState = () => ({
  regions: new Map(),
  ids: [],
  shapes: 0,
  owners: 0,
  doc: null,
  docs: 0,
  kept: new Map(),
});

// A stage kept by its key: made again only for another.
const keptBy = (state, stage, key, make, timings) => {
  const known = state.kept.get(stage);
  if (known && known.key === key) return known.value;
  const start = Date.now();
  const value = make();
  timings[stage] = Date.now() - start;
  state.kept.set(stage, { key, value });
  return value;
};

const regionsOf = (state) => ({
  type: "FeatureCollection",
  features: state.ids.map((id) => state.regions.get(id)).filter(Boolean),
});

// One overlay, made from the stages it needs.
export const previewLayer = (state, layer, params = {}) => {
  const timings = {};
  if (!state.doc) return { value: null, timings };
  const worldKey = `${state.owners}|${state.docs}`;
  const seed = keptBy(state, "world", worldKey, () => previewWorldOf({ doc: state.doc.doc, regions: regionsOf(state), context: state.doc.context, unitTypes: state.doc.unitTypes }), timings);
  const map = keptBy(state, "map", worldKey, () => previewMapOf(seed), timings);
  const atlasKey = `${state.shapes}|${map.key}`;
  const atlas = keptBy(state, "atlas", atlasKey, () => previewAtlasOf(map, atlasKey), timings);
  const wars = previewWarsOf(state.doc.context);
  const settingKey = `${atlasKey}|${worldKey}`;
  const setting = keptBy(state, "setting", settingKey, () => previewSettingOf({ world: seed.world, game: seed.game, map, atlas, wars }), timings);
  const colors = state.doc.colors ?? {};
  const value = (() => {
    if (layer === "sea-air") return keptBy(state, "sea-air", settingKey, () => seaAirOverlayOf({ atlas, setting, world: seed.world, colors }), timings);
    if (layer === "ground") return keptBy(state, "ground", settingKey, () => goingOverlayOf({ atlas, setting, world: seed.world }), timings);
    if (layer === "weather") {
      // (From so many days after the game's first.)
      const regionId = String(params?.regionId ?? "");
      const day = Math.max(0, Math.round(Number(params?.day) || 0));
      const from = (day > 0 ? addGameDays(seed.game.gameDate, day) : "") || seed.game.gameDate;
      return { ...weatherOverlayOf({ atlas, world: seed.world, regionId, from, days: Number(params?.days) || 14 }), start: seed.game.gameDate };
    }
    if (layer === "forces" || layer === "fronts") {
      const opening = keptBy(state, "opening", settingKey, () => openingOf({ world: seed.world, game: seed.game, atlas, setting }), timings);
      if (layer === "forces") return { ...keptBy(state, "forces", settingKey, () => forcesOverlayOf({ world: seed.world, opening, colors }), timings), wars };
      return keptBy(state, "fronts", settingKey, () => frontsOverlayOf({ opening, atlas, setting, colors }), timings);
    }
    return null;
  })();
  return { value, timings };
};

export const answerPreview = (message, { state, post }) => {
  if (message?.kind === "regions") {
    const ids = Array.isArray(message.ids) ? message.ids.map(String) : state.ids;
    const gone = ids.length !== state.ids.length || ids.some((id, at) => state.ids[at] !== id);
    if (gone) {
      const kept = new Set(ids);
      for (const id of state.regions.keys()) if (!kept.has(id)) state.regions.delete(id);
    }
    for (const feature of Array.isArray(message.changed) ? message.changed : []) {
      const id = String(feature?.properties?.id ?? feature?.id ?? "");
      if (id) state.regions.set(id, feature);
    }
    state.ids = ids;
    state.owners += 1;
    if (gone || message.shapes === true) state.shapes += 1;
    return;
  }
  if (message?.kind === "doc") {
    state.doc = { doc: message.doc, context: message.context ?? null, unitTypes: message.unitTypes ?? null, colors: message.colors ?? {} };
    state.docs += 1;
    return;
  }
  if (message?.kind !== "ask") return;
  const { id, layer } = message;
  try {
    const start = Date.now();
    const { value, timings } = previewLayer(state, layer, message.params);
    post({ kind: "answer", id, layer, value, ms: Date.now() - start, timings });
  } catch (error) {
    post({ kind: "failed", id, layer, error: String(error?.stack ?? error?.message ?? error) });
  }
};
