/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// What the War workspace's worker (warPreviewWorker.js) answers what the Workshop
// and the designer's Try it tab send it, apart from the worker itself so that it
// is tried in plain node. Everything in a message is data.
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
//   { kind: "seed", id, world, game, regions, cities, context, colors }
//                     a scenario as it is saved, in place of a document and its
//                     regions (the designer, which has no map open): its world
//                     and game, its regions and cities (GeoJSON, or the bytes of
//                     it; left out, those sent before), what of it the preview
//                     reads beside them; answered { kind: "seeded", id } or
//                     { kind: "seed-failed", id, error }
//   { kind: "ask", id, layer, params }
//                     one overlay ("sea-air", "ground", "weather", "forces",
//                     "fronts"; the weather's params { regionId, day }: the
//                     region and so many days after the game's first), or what
//                     a rehearsal begins with ("try": its countries and wars),
//                     answered { kind: "answer", id, layer, value, ms } or
//                     { kind: "failed", id, layer, error }
//   { kind: "rehearse", id, days, pretend }
//                     the scenario's war rehearsed for so many days (rehearsal.js),
//                     pairs of countries pretended at war for it alone: answered
//                     { kind: "rehearsal-begun", id, days, wars }, then
//                     { kind: "rehearsal-progress", id, day, days } as it goes,
//                     then { kind: "rehearsal-done", id, days, from, to, ms,
//                     summary }, or "rehearsal-cancelled" / "rehearsal-failed".
//                     One at a time: a new one calls off the one going on
//   { kind: "rehearsal-cancel", id }
//                     called off, between two of its days
//   { kind: "rehearsal-day", id, day, map }
//                     the finished rehearsal by the end of a day: { kind:
//                     "rehearsal-day", id, day, date, summary, frame }, `frame`
//                     the map that evening (rehearsal.js rehearsalFrameOf) where
//                     `map` asks for it
//   { kind: "rehearsal-forget" }
//                     the finished rehearsal let go
//   { kind: "fight", id, params }
//                     a test fight (testFight.js testFightOf): { kind: "fight",
//                     id, value } or { kind: "fight-failed", id, error }
//
// Each stage is kept by what it is made from, so an edit makes again only what
// it reaches: a region painted to another owner keeps the engine's map and its
// sea net (built once, the slow part: some 2 s on Modern Day) and makes the
// world, the opening and the overlay again; a city moved does the same; a
// shape redrawn, a region retyped to water or a sea mark placed builds the
// map again. A rehearsal holds the stages it began with: an edit while it runs
// changes nothing of it.

import {
  forcesOverlayOf, frontsOverlayOf, goingOverlayOf, openingOf, previewAtlasOf, previewMapOf, previewSettingOf,
  previewWarsOf, previewWorldOf, seaAirOverlayOf, weatherOverlayOf,
} from "./warPreview.js";
import { createReplay, rehearsalFrameOf, rehearsalStartOf, rehearsalSummaryOf, runRehearsal } from "./rehearsal.js";
import { testFightOf } from "./testFight.js";
import { normalizeWorldState } from "../runtime/gameState.js";
import { addGameDays } from "../runtime/gameDates.js";
import { nameKey } from "../runtime/forces/parties.js";

export const PREVIEW_LAYERS = Object.freeze(["sea-air", "ground", "weather", "forces", "fronts", "try"]);
// How often a rehearsal says how far it has got, at most.
export const PROGRESS_MS = 120;

export const createPreviewState = () => ({
  regions: new Map(),
  ids: [],
  shapes: 0,
  owners: 0,
  doc: null,
  docs: 0,
  // (A saved scenario's, in place of the document: the designer's.)
  seed: null,
  kept: new Map(),
  // The rehearsal going on ({ id, cancelled }) and the last finished ({ id, done, start, atlas, replay, colors }).
  rehearsing: null,
  rehearsal: null,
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

// The stages every overlay and the rehearsal are made from: { seed, map, atlas, wars, setting, settingKey, colors },
// or null before anything is sent.
const stagesOf = (state, timings) => {
  if (!state.doc && !state.seed) return null;
  const worldKey = `${state.owners}|${state.docs}`;
  const seed = state.seed
    ? state.seed
    : keptBy(state, "world", worldKey, () => previewWorldOf({ doc: state.doc.doc, regions: regionsOf(state), context: state.doc.context, unitTypes: state.doc.unitTypes }), timings);
  const map = keptBy(state, "map", worldKey, () => previewMapOf(seed), timings);
  const atlasKey = `${state.shapes}|${map.key}`;
  const atlas = keptBy(state, "atlas", atlasKey, () => previewAtlasOf(map, atlasKey), timings);
  const wars = previewWarsOf((state.seed ?? state.doc).context);
  const settingKey = `${atlasKey}|${worldKey}`;
  const setting = keptBy(state, "setting", settingKey, () => previewSettingOf({ world: seed.world, game: seed.game, map, atlas, wars }), timings);
  return { seed, map, atlas, wars, setting, settingKey, colors: (state.seed ?? state.doc).colors ?? {} };
};

// What a rehearsal of the scenario begins with, for the Try it tab: { countries, wars, history, start }, `countries`
// every holder of the map's land by name, `wars` those it begins at war (rehearsal.js rehearsalStartOf).
const tryValueOf = ({ seed, map, atlas, wars, setting }) => {
  const start = rehearsalStartOf({ seed, map, atlas, wars });
  const countries = new Map();
  for (const region of atlas.regions) {
    const holder = String(setting.holderOf(region.index) ?? "").trim();
    if (holder && !countries.has(nameKey(holder))) countries.set(nameKey(holder), holder);
  }
  return {
    countries: [...countries.values()].sort((one, other) => one.localeCompare(other)),
    wars: start.wars,
    history: start.history,
    start: seed.game?.gameDate || seed.game?.startDate || "",
    land: wars.land,
  };
};

// One overlay, made from the stages it needs.
export const previewLayer = (state, layer, params = {}) => {
  const timings = {};
  const stages = stagesOf(state, timings);
  if (!stages) return { value: null, timings };
  const { seed, atlas, setting, settingKey, colors } = stages;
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
      if (layer === "forces") return { ...keptBy(state, "forces", settingKey, () => forcesOverlayOf({ world: seed.world, opening, colors }), timings), wars: stages.wars };
      return keptBy(state, "fronts", settingKey, () => frontsOverlayOf({ opening, atlas, setting, colors }), timings);
    }
    if (layer === "try") return keptBy(state, "try", settingKey, () => tryValueOf(stages), timings);
    return null;
  })();
  return { value, timings };
};

// A colour by an owner's name: its colour on the map, grey for one with none.
const colorOfAll = (colors) => (owner) => {
  const rgb = colors?.[owner] ?? colors?.[String(owner ?? "").trim()];
  return Array.isArray(rgb) && rgb.length >= 3 ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` : "rgb(120, 120, 120)";
};

const abortError = () => Object.assign(new Error("The rehearsal was called off."), { aborted: true });

// A rehearsal of the scenario's war, fought here a day at a time between the other messages.
const rehearse = async (message, { state, post }) => {
  const id = message.id;
  if (state.rehearsing) state.rehearsing.cancelled = true;
  const job = { id, cancelled: false };
  state.rehearsing = job;
  // (The last one's record let go before this one makes its own: never two held at once.)
  state.rehearsal = null;
  try {
    const stages = stagesOf(state, {});
    if (!stages) throw new Error("There is no map to rehearse on.");
    const { seed, map, atlas, wars, colors } = stages;
    const start = rehearsalStartOf({ seed, map, atlas, wars, pretend: message.pretend });
    const days = Math.max(1, Math.round(Number(message.days) || 1));
    post({ kind: "rehearsal-begun", id, days, wars: start.wars });
    let told = 0;
    const done = await runRehearsal({
      start,
      map,
      atlas,
      wars,
      days,
      pause: async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (job.cancelled) throw abortError();
      },
      onDay: (day, total) => {
        const now = Date.now();
        if (now - told < PROGRESS_MS && day < total) return;
        told = now;
        post({ kind: "rehearsal-progress", id, day, days: total });
      },
    });
    if (job.cancelled) throw abortError();
    state.rehearsal = { id, done, start, atlas, replay: createReplay(), colors };
    post({ kind: "rehearsal-done", id, days: done.days, from: done.dates[0] ?? "", to: done.dates[done.days] ?? "", ms: done.ms, summary: rehearsalSummaryOf(done, start.setting) });
  } catch (error) {
    if (error?.aborted || job.cancelled) post({ kind: "rehearsal-cancelled", id });
    else post({ kind: "rehearsal-failed", id, error: String(error?.stack ?? error?.message ?? error) });
  } finally {
    if (state.rehearsing === job) state.rehearsing = null;
  }
};

// polygon-clipping, loaded the first time a day of a rehearsal is drawn.
let clipping = null;
const clipOf = async () => {
  if (!clipping) {
    const loaded = await import("polygon-clipping");
    clipping = loaded.default ?? loaded;
  }
  return clipping;
};

const rehearsalDay = async (message, { state, post }) => {
  const kept = state.rehearsal;
  if (!kept || kept.id !== message.id) return;
  const day = Math.max(0, Math.min(kept.done.days, Math.round(Number(message.day) || 0)));
  try {
    const frame = message.map ? rehearsalFrameOf({ rehearsal: kept.done, replay: kept.replay, setting: kept.start.setting, atlas: kept.atlas, clip: await clipOf(), day, colorOf: colorOfAll(kept.colors) }) : null;
    if (state.rehearsal !== kept) return;
    post({ kind: "rehearsal-day", id: message.id, day, date: kept.done.dates[day] ?? "", summary: rehearsalSummaryOf(kept.done, kept.start.setting, day), frame });
  } catch (error) {
    post({ kind: "rehearsal-failed", id: message.id, day, error: String(error?.stack ?? error?.message ?? error) });
  }
};

// A file's text: GeoJSON as it came, or its bytes.
const parsedOf = (value) => {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return JSON.parse(new TextDecoder().decode(value));
  if (typeof value === "string") return JSON.parse(value);
  return value ?? null;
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
  if (message?.kind === "seed") {
    try {
      // (Its regions and cities only where they are sent: a change of the world alone keeps them, and the engine's map.)
      const sent = message.regions !== undefined;
      const regions = sent ? parsedOf(message.regions) ?? { type: "FeatureCollection", features: [] } : state.seed?.regions ?? { type: "FeatureCollection", features: [] };
      const cities = message.cities !== undefined ? parsedOf(message.cities) ?? { type: "FeatureCollection", features: [] } : state.seed?.cities ?? { type: "FeatureCollection", features: [] };
      const date = String(message.game?.gameDate || message.game?.startDate || "").trim();
      state.seed = {
        world: normalizeWorldState(message.world ?? {}),
        game: { gameDate: date, startDate: date },
        regions,
        cities,
        context: message.context ?? null,
        colors: message.colors ?? state.seed?.colors ?? {},
      };
      state.docs += 1;
      if (sent) state.shapes += 1;
      post({ kind: "seeded", id: message.id ?? 0 });
    } catch (error) {
      post({ kind: "seed-failed", id: message.id ?? 0, error: String(error?.message ?? error) });
    }
    return;
  }
  if (message?.kind === "rehearse") return rehearse(message, { state, post });
  if (message?.kind === "rehearsal-cancel") {
    if (state.rehearsing && (message.id === undefined || state.rehearsing.id === message.id)) state.rehearsing.cancelled = true;
    return;
  }
  if (message?.kind === "rehearsal-day") return rehearsalDay(message, { state, post });
  if (message?.kind === "rehearsal-forget") {
    state.rehearsal = null;
    return;
  }
  if (message?.kind === "fight") {
    try {
      post({ kind: "fight", id: message.id, value: testFightOf(message.params ?? {}) });
    } catch (error) {
      post({ kind: "fight-failed", id: message.id, error: String(error?.stack ?? error?.message ?? error) });
    }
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
