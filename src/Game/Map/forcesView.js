/*! Open Historia — what the map and the war room read of the forces engine's own view of the game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine fights on a reading of the game that is its own: the map
// as it knows it (runtime/forces/atlas.js), who holds each region in the
// records, the towns, what each country weighs. The map's layers
// (ForcesLayers.jsx) and the war room (GameUI/forcesRoom.jsx) show the same
// reading, so that what is on the screen is what the engine fights on: a
// formation is in the region the engine says it is in, and ground is whose the
// engine says it is.
//
// The reading is made by the AI stack (AI/forcesApply.js forcesSetting), which
// is loaded only when it is first asked for. It is kept here while the game's
// record stands as it was, and read again a moment after the record changes.
// Nothing here is saved, and nothing here writes the game.

import { useSyncExternalStore } from "react";
import { forcesSettingNow } from "../AI/gameplayLazy.js";

const WAIT_MS = 120;

let view = null;
let latest = null;
let timer = 0;
let asked = 0;
const listeners = new Set();

const emit = () => {
  for (const listener of [...listeners]) listener();
};

const read = async () => {
  timer = 0;
  const given = latest;
  if (!given?.world || !given.game) return;
  asked += 1;
  const mine = asked;
  try {
    const setting = await forcesSettingNow({ world: given.world, game: given.game });
    if (mine !== asked) return;
    if (!setting) {
      if (view !== null) {
        view = null;
        emit();
      }
      return;
    }
    const { atlas, readers } = setting;
    const groupAreas = readers.groupAreas ?? {};
    view = Object.freeze({
      atlas,
      cities: setting.cities,
      era: setting.era,
      // Who holds a region in the records: the country whose land it is, and the group in whose area it lies.
      landOf: (id) => readers.controllerOf(id),
      sovereignOf: (id) => readers.sovereignOf(id),
      groupOf: (id) => String(groupAreas[id] ?? "").replace(/\s+/g, " ").trim(),
      isGroup: (name) => readers.isGroup(name),
      weightOf: setting.weightOf,
      // All the men a country's people can give under arms: what a call-up is held to (runtime/forces/ops.js reserveLeft).
      menOf: setting.menOf,
      capitalOf: readers.capitalOf,
      // Whether a country lets another's troops onto its ground (they are bound to defend one another).
      access: setting.access,
      // The country whose force a group is, where it is one.
      kinOf: readers.groupOwnerOf,
      readers,
    });
    emit();
  } catch (error) {
    if (mine === asked) console.warn("The forces engine's reading of the game could not be made; its troops are not drawn until it can be.", error);
  }
};

// The game as it stands, told whenever it changes: the reading is made again a moment later.
export const tellForcesView = ({ world = null, game = null } = {}) => {
  latest = world && game ? { world, game } : null;
  if (!latest) {
    asked += 1;
    if (timer) clearTimeout(timer);
    timer = 0;
    if (view !== null) {
      view = null;
      emit();
    }
    return;
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(read, view ? WAIT_MS : 0);
};

export const getForcesView = () => view;
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
// { atlas, cities, era, landOf, sovereignOf, groupOf, isGroup, weightOf, menOf, capitalOf, access, kinOf, readers }, or null until it is read.
export const useForcesView = () => useSyncExternalStore(subscribe, getForcesView, () => null);
