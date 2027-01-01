/*! Open Historia — private, per-campaign advance editions. AGPL-3.0-or-later. */
import { addGameMonths, compareGameDates, isCanonicalGameDate } from "./gameDates.js";

const before = (a, b) => compareGameDates(a, b) < 0;
const valid = window => window && [1, 3].includes(window.months) &&
  isCanonicalGameDate(window.start) && window.end === addGameMonths(window.start, window.months) &&
  typeof window.country === "string" && typeof window.language === "string" &&
  Array.isArray(window.items) && window.items.length <= 24;
const compatible = (entry, state) => entry.country === state.country && entry.language === state.language &&
  !before(state.date, entry.start) && before(state.date, entry.end);

// Keep the ledger outside saves, history and multiplayer. Reserve a window
// durably before sending. A reload, a failed response, a pause, switching
// horizons or rewinding cannot buy another edition for the same dates.
export function createPressDesk({ load, save, request, publish, lock = (_, run) => run() }) {
  let session, edition, work, status = "";
  const show = value => {
    if (value === status) return;
    status = value;
    publish?.(value);
  };
  const cancel = () => {
    const active = work;
    work = null;
    active?.controller.abort();
  };
  const close = () => {
    session = edition = null;
    cancel();
    show("");
  };
  const recall = id => {
    try {
      const row = load(id);
      return valid(row) ? row : null;
    } catch { return null; }
  };
  const display = () => {
    if (!session) return;
    if (edition && compatible(edition, session) && edition.items.some(item =>
      isCanonicalGameDate(item?.article?.date) && before(session.date, item.article.date))) show("ready");
    else show(work ? "preparing" : "local");
  };
  const run = async job => {
    try {
      await lock(job.id, async () => {
        if (work !== job) return;
        const { id, date, months, country, language } = session;
        const cached = recall(id);
        if (cached && before(date, cached.end)) {
          edition = cached;
          return;
        }
        const assignments = job.plan();
        if (!assignments.length) return;
        const marker = { start: date, end: addGameMonths(date, months), country, language, months, items: [] };
        if (!valid(marker)) return;
        // Don't start a paid request if storage is unavailable or full.
        save(id, marker);
        if (recall(id)?.end !== marker.end) return;
        edition = marker;
        const items = await request(assignments, language, job.controller.signal);
        if (work !== job || !Array.isArray(items) || !items.length || items.length > 24) return;
        edition = { ...marker, items };
        save(id, edition);
      });
    } catch { /* Local bulletins keep the calendar moving. */ }
    if (work === job) { work = null; display(); }
  };
  return {
    close,
    refresh(next, plan) {
      if (!next?.enabled || !next.id || !next.country || !next.language ||
          !isCanonicalGameDate(next.date) || ![1, 3].includes(next.months)) return close();
      if (next.id !== session?.id || next.country !== session.country || next.language !== session.language) {
        close();
        edition = recall(next.id);
      }
      session = next;
      if (edition && !before(session.date, edition.end)) {
        cancel();
        edition = null;
      }
      if (!work && !edition && next.ready) {
        const job = { id: next.id, controller: new AbortController(), plan };
        work = job;
        // The map and the clock never await a bulletin. A transient mount
        // can still be cancelled before the first reservation is made.
        Promise.resolve().then(() => { if (work === job) return run(job); });
      }
      display();
    },
    due(id, date) {
      if (!edition || session?.id !== id || !compatible(edition, session) || !isCanonicalGameDate(date) ||
          !before(session.date, date) || before(edition.end, date)) return null;
      const item = edition.items.find(row => row?.assignment?.date === date && row.article?.date === date);
      return item ? { ...item, language: session.language } : null;
    },
  };
}
