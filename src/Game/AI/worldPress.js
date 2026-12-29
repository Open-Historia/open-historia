/*! Open Historia — the single-player international desk. AGPL-3.0-or-later. */
import { createPressDesk } from "../../runtime/pressDesk.js";

const key = id => "oh:foreign-edition:1:" + id;
const listeners = new Set();
let status = "";
export const editionStatus = () => status;
export const subscribeEdition = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export const worldPress = createPressDesk({
  load: id => JSON.parse(localStorage.getItem(key(id))),
  save: (id, value) => localStorage.setItem(key(id), JSON.stringify(value)),
  lock: (id, run) => globalThis.navigator?.locks?.request ? navigator.locks.request(key(id), run) : run(),
  async request(agenda, language, signal) {
    const { fileDispatches } = await import("./worldDispatches.js");
    return fileDispatches(agenda, language, signal);
  },
  publish(value) {
    status = value;
    for (const listener of listeners) listener();
  },
});
