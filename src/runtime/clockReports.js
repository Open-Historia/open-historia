/*! Open Historia — finished orders awaiting midnight on this device. AGPL-3.0-or-later. */
import { openDeviceRows, request } from "./deviceRows.js";
import { sha256HexPure } from "./sha256.js";
import { actionContextFits, clockRoute, READY_LIMIT } from "./clockActions.js";

// No raw order, conversation, requests or credentials. Keep a separate
// shelf per campaign and government. Preferences hold only a fingerprint
// of each completed result, so a failed write cannot revive an old answer.
let shared;
export function clockReportStore() {
  if (shared) return shared;
  if (!globalThis.indexedDB) return null;
  const base = openDeviceRows(indexedDB, "oh-clock-reports-v1", "ready");
  shared = {
    read: base.rowsOf,
    async replace(gameId, actor, reports) {
      const key = [gameId, actor];
      const store = await base.store("readwrite");
      await request(reports.length ? store.put({ gameId, actor, reports }, key) : store.delete(key));
    },
    removeGame: base.removeGame,
  };
  return shared;
}

export function forgetClockReports(gameId) {
  // A device without storage can still delete a campaign.
  try { return clockReportStore()?.removeGame(String(gameId)).catch(() => {}); }
  catch { return undefined; }
}

const digest = (id, actor, row, { context, decision }) =>
  sha256HexPure(JSON.stringify([id, actor, row, context, decision]));

export function clockReports(gameId, store, check) {
  const id = String(gameId);
  const local = new Map(), fingerprints = new WeakMap();
  const receipts = reports => reports.map(({ action, hash }) => [action, hash]);
  return {
    async load() {
      if (!store) return;
      let timer;
      try {
        const timeout = new Promise(done => { timer = setTimeout(() => done([]), 2500); });
        const rows = await Promise.race([store.read(id), timeout]);
        for (const entry of rows ?? []) {
          if (entry?.gameId !== id || !Array.isArray(entry.reports) || entry.reports.length > READY_LIMIT) continue;
          local.set(entry.actor, entry.reports.filter(r => typeof r?.action === "string" && typeof r.hash === "string"));
        }
      } catch { /* An uncertain answer needs review. */ }
      finally { clearTimeout(timer); }
    },
    recover(actor, row, hash, state) {
      if (!row || clockRoute(row) !== "order" || !hash) return null;
      const report = local.get(actor)?.find(r => r.action === row.id && r.hash === hash);
      try {
        if (!report || digest(id, actor, row, report) !== hash || !actionContextFits(report.context, state) ||
            !check(report.decision, state)) return null;
        return { row, context: report.context, decision: report.decision };
      } catch { return null; }
    },
    record(actor, ready) {
      if (!store) return [];
      const reports = [];
      for (const item of ready.values()) {
        const { row, decision, context, confirmed } = item;
        if (confirmed || !["implement", "project", "refused"].includes(decision.outcome)) continue;
        if (!fingerprints.has(item)) fingerprints.set(item, digest(id, actor, row, item));
        reports.push({ action: row.id, hash: fingerprints.get(item), context, decision });
      }
      const keys = receipts(reports);
      if (JSON.stringify(keys) !== JSON.stringify(receipts(local.get(actor) || []))) {
        local.set(actor, reports);
        void store.replace(id, actor, reports).catch(() => {});
      }
      return keys;
    },
  };
}
