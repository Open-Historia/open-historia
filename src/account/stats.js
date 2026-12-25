/*! Open Historia — the numbers the leaderboard shows, counted on the device and reported once a day © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The owner, 2026-12-07: "the game should only update the leaderboard if it
// hasn't updated it in the last 24 hours." So what is counted waits on the
// device, and goes up as ONE report (the counts, and the public achievements
// if they changed) only when this account's last report from this device was
// taken 24 hours ago or more (SEND_EVERY_MS). Nothing sends sooner: not the
// Sync button, not opening the leaderboard, not an update of the game. The
// cloud holds the same rule (cloud/src/stats.js), and when it refuses (another
// device of the account reported today), it says when the next one is taken
// and this device waits for that.
//
// Nothing is lost by waiting: the counts are kept on the device (across
// restarts and across midnight) until the server has acknowledged them, and a
// report whose answer was lost is sent again as the same batch, which the
// server counts once. Nothing is counted while signed out.
//
// A day of play is one request.
//
//   turns         a time skip completed in this player's game (the turn the
//                 skip commits, gameplay.js "oh:turn-complete" with
//                 detail.skip), and a shared game's round landing on this
//                 player's screen.
//   output tokens what the player's AI wrote: the provider's own usage figure
//                 (telemetry.js, every finished request), or, for a provider
//                 that reports none, the answer's length / 4. Output only,
//                 as the owner asked.
//
// And the public half of the achievements: what this player has unlocked,
// with titles and dates, and their progress toward the ones that count across
// games. Public by design (the leaderboard's profiles show them); the profile
// itself stays in the vault like everything else.

import { CloudError, accountsOffered, cloudRequest, getAccountState } from "./session.js";
import { registerUpdateGuard } from "../runtime/emergencyUpdate.js";

const PENDING_KEY = "oh:stats:pending:v1";
const SENT_PROFILE_KEY = "oh:stats:profile-hash:v1";
const SENT_AT_KEY = "oh:stats:sent-at:v1";
// One report in 24 hours; one that failed is tried again no sooner than this.
export const SEND_EVERY_MS = 24 * 3600 * 1000;
export const RETRY_EVERY_MS = 3600 * 1000;

let nowImpl = () => Date.now();
let achievementsImpl = null;
export const __setStatsTestHooks = ({ now, achievements } = {}) => {
  nowImpl = now ?? (() => Date.now());
  achievementsImpl = achievements ?? null;
};
export const estimateTokens = (chars) => Math.max(0, Math.round((Number(chars) || 0) / 4));

const storage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

// What waits to be sent: loose counts, and the batch made of earlier counts
// that was sent and not yet acknowledged (sent again, under the same id,
// until it is: the server counts an id once, cloud/src/stats.js).
const count = (value) => Math.max(0, Number(value) || 0);
const readPending = () => {
  try {
    const value = JSON.parse(storage()?.getItem(PENDING_KEY) || "null");
    const batch = value?.batch && typeof value.batch.id === "string"
      ? { id: value.batch.id, turns: count(value.batch.turns), outputTokens: count(value.batch.outputTokens) }
      : null;
    return { turns: count(value?.turns), outputTokens: count(value?.outputTokens), batch };
  } catch {
    return { turns: 0, outputTokens: 0, batch: null };
  }
};
const writePending = (value) => {
  try {
    storage()?.setItem(PENDING_KEY, JSON.stringify(value));
  } catch {
    // counted again next time
  }
};
// What is on this device and not yet on the leaderboard (the Account page may say).
export const pendingCounts = () => {
  const pending = readPending();
  return { turns: pending.turns + (pending.batch?.turns ?? 0), outputTokens: pending.outputTokens + (pending.batch?.outputTokens ?? 0) };
};

const signedIn = () => accountsOffered() && getAccountState().signedIn;

// When this account's report was last taken from this device (at), last
// tried (tried), and when the cloud said the next one is taken (next).
const readSent = () => {
  try {
    const value = JSON.parse(storage()?.getItem(SENT_AT_KEY) || "null");
    if (value?.account !== getAccountState().account?.id) return { at: 0, tried: 0, next: 0 };
    return { at: Number(value.at) || 0, tried: Number(value.tried) || 0, next: Number(value.next) || 0 };
  } catch {
    return { at: 0, tried: 0, next: 0 };
  }
};
const noteSent = (patch) => {
  try {
    storage()?.setItem(SENT_AT_KEY, JSON.stringify({ ...readSent(), ...patch, account: getAccountState().account?.id ?? "" }));
  } catch {
    // tried again sooner than it had to be
  }
};
// When the leaderboard last took this device's report, and when the next may go (ms; 0: never / now).
export const reportTimes = () => {
  const { at, next } = readSent();
  return { lastAt: at, nextAt: Math.max(next, at ? at + SEND_EVERY_MS : 0) };
};

// Whether a report may go now: 24 hours since the last one taken, not before
// the time the cloud named, and not within the hour of a try that failed.
// (A clock set back never holds the counts for ever: times in the future do not count.)
export const sendDue = () => {
  const now = nowImpl();
  const { at, tried, next } = readSent();
  const past = (time) => (time > now + SEND_EVERY_MS ? 0 : time);
  if (now - past(at) < SEND_EVERY_MS && past(at) <= now) return false;
  if (past(next) > now) return false;
  return !(past(tried) <= now && now - past(tried) < RETRY_EVERY_MS);
};

export const countTurn = () => {
  if (!signedIn()) return;
  const pending = readPending();
  pending.turns += 1;
  writePending(pending);
  void sendStats();
};

export const countOutputTokens = (tokens) => {
  const value = Math.max(0, Math.round(Number(tokens) || 0));
  if (!value || !signedIn()) return;
  const pending = readPending();
  pending.outputTokens += value;
  writePending(pending);
};

const newBatchId = () => {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0")).join("").slice(0, 20);
};

// One report at a time across the pages of this origin (the desktop's engine
// window shares the screen's storage), as session.js renews tokens.
const withSendLock = (task) => (globalThis.navigator?.locks?.request ? globalThis.navigator.locks.request("oh-stats-flush", task) : task());

// An update of the game does not send a report: the counts are kept on the
// device and go up when the next one is due (runtime/emergencyUpdate.js).
registerUpdateGuard({ save: () => sendStats() });

// --- The public achievements -------------------------------------------------------

// The profile in the shape the server keeps public (cloud/src/stats.js).
export const publicAchievementsOf = (profile, globals) => {
  const byId = new Map(globals.map((def) => [def.id, def]));
  const unlocked = [];
  for (const [key, entry] of Object.entries(profile?.unlocked ?? {})) {
    if (key.startsWith("global:")) {
      const def = byId.get(key.slice(7));
      if (def) unlocked.push({ key, title: def.title, description: def.description, icon: def.icon || "", at: entry.at, ...(entry.date ? { date: entry.date } : {}) });
      continue;
    }
    const match = /^scenario:(.+):([^:]+)$/.exec(key);
    const copy = match ? profile.scenarios?.[match[1]] : null;
    const def = copy?.list?.find((row) => row.id === match[2]);
    if (def) unlocked.push({ key, title: def.title, description: def.description, icon: def.icon || "", at: entry.at, scenario: copy.name || "", ...(entry.date ? { date: entry.date } : {}) });
  }
  const progress = [];
  for (const def of globals) {
    const key = `global:${def.id}`;
    const target = Number(def.progress?.target) || 0;
    if (!target || def.progress?.scope !== "profile" || profile?.unlocked?.[key]) continue;
    const value = Number(profile?.progress?.[key]) || 0;
    if (value > 0) progress.push({ key, title: def.title, description: def.description, icon: def.icon || "", value, target });
  }
  unlocked.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { unlocked, progress, globalTotal: globals.length };
};

// The server takes a report of 128 KB (cloud/src/stats.js: the free plan
// gives a request little processor time). A profile with more than fits
// sends its newest unlocks: the list is newest first, so the oldest go.
export const PUBLIC_ACHIEVEMENTS_BYTES = 120 * 1024;
export const fitPublicAchievements = (summary, limit = PUBLIC_ACHIEVEMENTS_BYTES) => {
  const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
  if (size(summary) <= limit) return summary;
  const out = { ...summary, unlocked: [...summary.unlocked], progress: [...summary.progress] };
  while (size(out) > limit && (out.unlocked.length || out.progress.length)) {
    // Halve what is over, then one at a time: a few passes whatever the size.
    const list = out.unlocked.length ? out.unlocked : out.progress;
    list.length = size(out) > limit * 2 ? Math.floor(list.length / 2) : list.length - 1;
  }
  return out;
};

// Whether a summary is worth a request: one that differs from what this
// device last sent, and, for a device that never sent one, only once there is
// something in it (a new account's empty list would be a request and four
// rows for nothing, on every device it signs in on).
export const worthPublishing = (summary, stamp, sentStamp) => {
  if (sentStamp === stamp) return false;
  // (What another account sent from this device is not this account's.)
  const sentBefore = Boolean(sentStamp) && sentStamp.split(":")[0] === stamp.split(":")[0];
  return sentBefore || summary.unlocked.length > 0 || summary.progress.length > 0;
};

// The public achievements as they would be reported now, with the stamp that
// tells whether they changed since this device last sent them.
const achievementsNow = async () => {
  if (achievementsImpl) return achievementsImpl();
  const [{ getAchievementProfile, loadAchievementProfile }, { GLOBAL_ACHIEVEMENTS }] = await Promise.all([
    import("../runtime/achievements/profileStore.js"),
    import("../runtime/achievements/globalAchievements.js"),
  ]);
  await loadAchievementProfile();
  return fitPublicAchievements(publicAchievementsOf(getAchievementProfile(), GLOBAL_ACHIEVEMENTS));
};

// FNV-1a: only to tell whether the summary changed since it was last sent.
const simpleHash = (text) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
};

// The day's report, if one is due: what was counted since the last, and the
// achievements if they changed, in one request. Every trigger comes through
// here (a turn ending, the game put away, the game starting, signing in), and
// each of them sends only if 24 hours have passed.
let sending = null;
export const sendStats = async () => {
  if (sending) return sending;
  if (!signedIn() || !sendDue()) return null;
  sending = withSendLock(async () => {
    // (Another page of this origin may have sent it while this one waited.)
    if (!sendDue()) return null;
    let achievements = null;
    let stamp = "";
    try {
      const summary = await achievementsNow();
      const text = JSON.stringify(summary);
      stamp = `${getAccountState().account?.id}:${text.length}:${simpleHash(text)}`;
      if (worthPublishing(summary, stamp, storage()?.getItem(SENT_PROFILE_KEY) || "")) achievements = summary;
    } catch (error) {
      console.warn("[stats] the achievements could not be read:", error?.message || error);
    }
    // (Read after the wait above: counts made in the same breath go with it.)
    const pending = readPending();
    let batch = pending.batch;
    if (!batch && (pending.turns || pending.outputTokens)) {
      // The loose counts become a batch with an id, kept until acknowledged.
      batch = { id: newBatchId(), turns: pending.turns, outputTokens: pending.outputTokens };
      writePending({ turns: 0, outputTokens: 0, batch });
    }
    if (!batch && !achievements) return null;
    noteSent({ tried: nowImpl() });
    try {
      const answer = await cloudRequest("/v1/stats", {
        method: "POST",
        body: { turns: batch?.turns ?? 0, outputTokens: batch?.outputTokens ?? 0, ...(batch ? { batch: batch.id } : {}), ...(achievements ? { achievements } : {}) },
      });
      // What came in meanwhile stays loose for the next day's report.
      const now = readPending();
      if (batch && now.batch?.id === batch.id) writePending({ turns: now.turns, outputTokens: now.outputTokens, batch: null });
      const next = (Number(answer?.nextAt) || 0) * 1000;
      if (answer?.already) noteSent({ next });
      else {
        if (achievements) storage()?.setItem(SENT_PROFILE_KEY, stamp);
        noteSent({ at: nowImpl(), next });
      }
      return answer;
    } catch (error) {
      // Kept as it is: sent again, as the same batch, when the next is due.
      // Refused because the account already reported today (another device):
      // the cloud says when, and this device waits for that.
      if (error instanceof CloudError && error.code === "report-daily") {
        noteSent({ next: (Number(error.extra?.retryAt) || 0) * 1000 });
        // (A refusal is certain: nothing of the batch was taken. Its counts
        // go back among the loose ones, so the next report carries them all.)
        const now = readPending();
        if (batch && now.batch?.id === batch.id) writePending({ turns: now.turns + batch.turns, outputTokens: now.outputTokens + batch.outputTokens, batch: null });
      }
      else if (!(error instanceof CloudError)) console.warn("[stats] not sent:", error?.message || error);
      return null;
    }
  }).finally(() => {
    sending = null;
  });
  return sending;
};

let started = false;
export const startStats = () => {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("oh:turn-complete", (event) => {
    if (event?.detail?.skip) countTurn();
  });
  window.addEventListener("oh:shared-round-landed", () => countTurn());
  window.addEventListener("oh:ai-generation-complete", (event) => {
    if (event?.detail?.ok !== false) countOutputTokens(event?.detail?.outputTokens);
  });
  // The game put away, signed in, or started: the day's report if one is due.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void sendStats();
  });
  window.addEventListener("oh:account-changed", () => void sendStats());
  void sendStats();
};

// A scenario the player is about to publish to the hub, claimed for their
// account before the post exists (cloud/src/stats.js claimScenario), so its
// imports count toward their place on the leaderboard.
export const claimScenarioKey = async (key) => {
  if (!signedIn() || !key) return false;
  try {
    const answer = await cloudRequest("/v1/hub/claim", { method: "POST", body: { key: String(key) } });
    return Boolean(answer?.yours);
  } catch {
    return false;
  }
};
