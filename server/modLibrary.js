/*! Open Historia — the mods installed on this device, as they are kept © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Modding tab's library: every mod installed on the device, which are
// turned on, and in what order they run. One document, kept beside the
// settings in the data folder on the desktop (server.js /api/mods) and in one
// IndexedDB row on the web and Android (src/runtime/web/settingsStore.js), read
// through here on both sides.
//
//   { version: 1, mods: { [id]: mod }, order: [id], enabled: [id] }
//
// A mod is kept as the data it is: the page reads each strictly through the
// game's one safe language (src/runtime/language/mods.js normalizeMod) before
// it lists, runs or shares it. Nothing here runs anything. The server never
// imports the page's code (Electron ships dist/ and server/ only), so this
// file checks only the library's own shape and sizes.

export const MOD_LIBRARY_VERSION = 1;
export const MOD_LIBRARY_MOST_MODS = 200;
// One mod's file at most (src/runtime/language/mods.js MOD_LIMITS.fileBytes).
export const MOD_MOST_BYTES = 2_000_000;
const MOD_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const sizeOf = (value) => {
  try {
    return JSON.stringify(value).length;
  } catch {
    return Infinity;
  }
};

export const normalizeModLibrary = (raw) => {
  const source = isRecord(raw) ? raw : {};
  const mods = {};
  for (const [id, mod] of Object.entries(isRecord(source.mods) ? source.mods : {})) {
    if (Object.keys(mods).length >= MOD_LIBRARY_MOST_MODS) break;
    if (!MOD_ID.test(id) || !isRecord(mod) || mod.id !== id || sizeOf(mod) > MOD_MOST_BYTES) continue;
    mods[id] = mod;
  }
  const ids = (value) => [...new Set((Array.isArray(value) ? value : []).filter((id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(mods, id)))];
  const order = ids(source.order);
  for (const id of Object.keys(mods)) if (!order.includes(id)) order.push(id);
  const enabled = ids(source.enabled).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { version: MOD_LIBRARY_VERSION, mods, order, enabled };
};

// Two libraries made one (a save moved from another address or app id): the
// mods of both, those here kept where both have one, and this device's choice
// of what is turned on.
export const mergeModLibraries = (here, there) => {
  const mine = normalizeModLibrary(here);
  const theirs = normalizeModLibrary(there);
  return normalizeModLibrary({
    mods: { ...theirs.mods, ...mine.mods },
    order: [...mine.order, ...theirs.order],
    enabled: mine.enabled,
  });
};
