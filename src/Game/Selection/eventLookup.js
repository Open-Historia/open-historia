/*! Open Historia — the events a map card names © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The unit card names the event that put a formation on the map, and the
// structure card the events that built or changed it. Both resolve event ids
// through this one cache, so the log (events.json, the largest document a game
// has) is read at most once per id asked for, never on a render or a map move.
//
// A read is made only for an id not yet in hand; an id the log does not hold is
// remembered as null, so an event that has aged out of it costs one read, not
// one per selection. A failed read is not an answer: nothing is recorded, and
// the next selection tries again. Only what the cards show is kept (id, title,
// date), not the events themselves.

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { JSON_URLS } from "../../runtime/assets.js";
import { readEventsState } from "../../runtime/gameState.js";

let cache = new Map();
let pending = null;
const listeners = new Set();
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => cache;
const idle = () => () => {};
const publish = (next) => {
  cache = next;
  pending = null;
  for (const listener of listeners) listener();
};

const clean = (value) => String(value ?? "").trim();
const brief = (event) => ({ id: clean(event.id), title: clean(event.title), date: clean(event.date) });

export const clearEventLookup = () => publish(new Map());

const indexEvents = (events, wanted) => {
  const index = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    if (event && clean(event.id)) index.set(clean(event.id), brief(event));
  }
  for (const id of wanted) if (!index.has(id)) index.set(id, null);
  return index;
};

// The events for these ids, in order, null for one the log does not hold.
// Rejects when the log could not be read.
export const resolveEventsById = async (ids, { readEvents = readEventsState } = {}) => {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(clean).filter(Boolean))];
  if (wanted.some((id) => !cache.has(id))) {
    // All cards awaiting this log share the read, including negative results.
    if (!pending) {
      const job = { wanted: new Set(cache.keys()) };
      pending = job;
      job.done = Promise.resolve().then(() => readEvents({ force: true })).then((events) => {
        if (pending !== job) return null;
        const next = indexEvents(events, job.wanted);
        publish(next);
        return next;
      }).finally(() => {
        if (pending === job) pending = null;
      });
    }
    for (const id of wanted) pending.wanted.add(id);
    const result = await pending.done;
    if (result !== cache) return wanted.map(() => null);
  }
  return wanted.map((id) => cache.get(id) ?? null);
};

// Read only the current selection on the very first frame.
export const useEventsById = (ids) => {
  const key = JSON.stringify([...new Set((Array.isArray(ids) ? ids : []).map(clean).filter(Boolean))]);
  const wanted = useMemo(() => JSON.parse(key), [key]);
  const log = useSyncExternalStore(wanted.length ? subscribe : idle, snapshot, snapshot);
  useEffect(() => {
    if (wanted.some((id) => !log.has(id))) void resolveEventsById(wanted).catch(() => {});
  }, [wanted, log]);
  return useMemo(() => wanted.map((id) => log.get(id)).filter(Boolean), [wanted, log]);
};

if (typeof window !== "undefined") {
  window.addEventListener("oh:active-game-changed", clearEventLookup);
  window.addEventListener("oh:rolled-back", clearEventLookup);
  window.addEventListener("oh:runtime-json-updated", (event) => {
    if (event.detail?.url !== JSON_URLS.events || (!cache.size && !pending)) return;
    const rows = event.detail.value;
    if (!Array.isArray(rows)) return clearEventLookup();
    // Use the log the turn just wrote. Closed cards need no work here.
    if (!listeners.size && !pending) return clearEventLookup();
    publish(indexEvents(rows, pending?.wanted ?? cache.keys()));
  });
}
