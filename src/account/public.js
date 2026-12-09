/*! Open Historia — the leaderboard, public profiles and reports, from the device © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The leaderboard and the profiles are public and cached at the edge for a few
// minutes (cloud/src/stats.js). A profile is asked for with the version the
// leaderboard named, so a changed profile is never read from an old copy.
// Reporting needs an account.
//
// The owner, 2026-12-07: "it should only read leaderboard and profile stuff if
// those menus are opened to save usage". So they are read by the two screens
// that show them, when they open, and by nothing else: not as the game
// starts, not on signing in, not in the menu, not on a timer
// (publicReads.test.js fails if anything else asks). And what was read is
// kept on the device for five minutes (the edge keeps it that long anyway),
// so opening the tab again, or the same profile, asks nothing.

import { getStoredLanguage } from "../runtime/i18n.js";
import { CloudError, cloudBaseUrl, cloudRequest } from "./session.js";

export const REPORT_CATEGORIES = Object.freeze([
  Object.freeze({ id: "harassment", label: "Harassment or bullying" }),
  Object.freeze({ id: "hate", label: "Hate or discrimination" }),
  Object.freeze({ id: "threats", label: "Threats of harm" }),
  Object.freeze({ id: "sexual-content", label: "Sexual content" }),
  Object.freeze({ id: "cheating", label: "Cheating or griefing" }),
  Object.freeze({ id: "spam", label: "Spam or advertising" }),
  Object.freeze({ id: "offensive-name", label: "An offensive name" }),
  Object.freeze({ id: "other", label: "Something else" }),
]);

export const BOARDS = Object.freeze([
  Object.freeze({ id: "turns", label: "Turns played" }),
  Object.freeze({ id: "outputTokens", label: "Output tokens" }),
  Object.freeze({ id: "imports", label: "Scenario imports" }),
]);

// What was read lately: { [path]: { at, data } }. A handful of entries.
export const PUBLIC_KEPT_MS = 5 * 60 * 1000;
const KEPT_MOST = 40;
const kept = new Map();
let nowImpl = () => Date.now();
export const __setPublicTestHooks = ({ now } = {}) => {
  nowImpl = now ?? (() => Date.now());
  kept.clear();
};

// `again`: the player pressed Try again or Refresh; the kept copy is passed over.
const getPublic = async (path, { again = false } = {}) => {
  const hit = again ? null : kept.get(path);
  if (hit && nowImpl() - hit.at < PUBLIC_KEPT_MS && nowImpl() >= hit.at) return hit.data;
  const data = await askPublic(path);
  kept.delete(path);
  kept.set(path, { at: nowImpl(), data });
  if (kept.size > KEPT_MOST) kept.delete(kept.keys().next().value);
  return data;
};

const askPublic = async (path) => {
  const base = cloudBaseUrl();
  if (!base) throw new CloudError(0, "no-cloud", "The leaderboard is not available in this version of Open Historia.");
  let response;
  try {
    response = await fetch(`${base}${path}`, { credentials: "omit" });
  } catch {
    throw new CloudError(0, "offline", "Open Historia's servers could not be reached. Check your connection.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new CloudError(response.status, data?.error || "error", data?.message || `The server answered ${response.status}.`);
  return data;
};

// { generatedAt, boards: { turns: [{ rank, id, name, value, v }], outputTokens, imports } }
export const fetchLeaderboard = (options) => getPublic("/v1/leaderboard", options);

// { id, name, version, joined: "YYYY-MM", stats: { turns, outputTokens, imports },
//   achievements: { unlocked: [{ key, title, description, icon, at, date?, scenario? }],
//   progress: [{ key, title, description, icon, value, target }], globalTotal } }
export const fetchProfile = (id, version = 0, options) => getPublic(`/v1/profiles/${encodeURIComponent(id)}?v=${Math.max(0, Number(version) || 0)}`, options);

// Reports a player by account. `message`: only what the reporter chose to attach.
export const reportPlayer = ({ reported, category, note = "", message = "", room = null }) =>
  cloudRequest("/v1/reports", {
    method: "POST",
    body: { reported, category, ...(note ? { note } : {}), ...(message ? { message } : {}), ...(room ? { room } : {}) },
  });

// The moderation page, opened with this moderator's session in its address's
// fragment (never sent to a server). Only an account with the role sees the button.
export const moderationPageUrl = (accessToken) => `${cloudBaseUrl()}/mod#t=${encodeURIComponent(accessToken)}`;

// The boards' large numbers, as the player writes them: "1,234" and "12.3K" in
// English, "1.234" and "12.345" in German, "12,3 k" in French. Below 10,000
// the whole number, above it the language's own short form. `language`: the
// interface language's code (runtime/i18n.js getStoredLanguage), English by default.
export const compactNumber = (value, language = getStoredLanguage()) => {
  const number = Number(value) || 0;
  const locale = language || undefined;
  try {
    if (number < 10_000) return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(number);
    return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(number);
  } catch {
    // A language Intl does not know: as English writes it.
    if (number < 10_000) return number.toLocaleString("en-US");
    if (number < 1_000_000) return `${(number / 1000).toFixed(number < 100_000 ? 1 : 0)} k`;
    if (number < 1_000_000_000) return `${(number / 1_000_000).toFixed(1)} M`;
    return `${(number / 1_000_000_000).toFixed(1)} B`;
  }
};
