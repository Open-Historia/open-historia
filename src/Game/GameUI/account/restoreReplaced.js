/*! Open Historia — putting back the settings or AI keys another device's replaced © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Settings and AI keys sync as one thing each, and when two devices changed
// them the copy that reached the server first wins (sync/engine.js); the
// loser's own is kept on that device (readReplacedBackups). This writes such a
// copy back exactly as sync itself writes one (sync/sources.js): the
// allowlisted keys set, the others in the list removed, the interface
// settings through the same /api request the desktop app's server and the
// browser's IndexedDB both answer. The next sync then carries it to the other
// devices like any change made here.

import { KEY_SETTINGS_KEYS, SETTINGS_KEYS } from "../../../account/sync/sources.js";

const writeKeys = (storage, keys, values) => {
  const source = values && typeof values === "object" ? values : {};
  for (const key of keys) {
    try {
      if (Object.prototype.hasOwnProperty.call(source, key)) storage?.setItem(key, String(source[key]));
      else storage?.removeItem(key);
    } catch {
      // storage refused: that one stays as it is
    }
  }
};

// `backup`: { kind: "settings" | "keys", value }. Throws when the interface
// settings could not be written (the device's own preferences are by then).
export const restoreReplaced = async (backup, { storage = globalThis.localStorage, fetchImpl = (...args) => globalThis.fetch(...args) } = {}) => {
  if (!backup || !backup.value) throw new Error("There is nothing to restore.");
  if (backup.kind === "keys") {
    writeKeys(storage, KEY_SETTINGS_KEYS, backup.value);
    return;
  }
  if (backup.kind !== "settings") throw new Error("There is nothing to restore.");
  writeKeys(storage, SETTINGS_KEYS, backup.value.local);
  if (backup.value.ui && typeof backup.value.ui === "object") {
    const response = await fetchImpl("/api/ui-settings", {
      method: "PUT",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(backup.value.ui),
    });
    if (!response?.ok) throw new Error("The interface settings could not be restored.");
  }
};
