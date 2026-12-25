/*! Open Historia — the account pages' small decisions, kept apart from the screens so they can be tested © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Nothing here returns a sentence. The screens write every sentence out in
// JSX, whole, so the translator's catalog holds it (scripts/i18n/
// extractStrings.mjs); these say WHICH one applies and the numbers in it.

import { formatGameDateReadable } from "../../../runtime/gameDates.js";

// The rules the cloud holds a new account to (cloud/src/accounts.js NAME_MIN,
// NAME_MAX) and the one the game holds a password to. The server never sees
// a password, only the key Argon2id makes of it, so the length is the
// device's to check.
export const NAME_MIN = 3;
export const NAME_MAX = 24;
export const PASSWORD_MIN = 10;

// A name's length as the cloud counts it: characters, not UTF-16 units, after
// the spaces at its ends and in runs are tidied.
export const nameLength = (name) => [...String(name ?? "").normalize("NFKC").replace(/\s+/g, " ").trim()].length;
export const nameFits = (name) => {
  const length = nameLength(name);
  return length >= NAME_MIN && length <= NAME_MAX;
};

// "short", "different" or "" for a new password and its confirmation.
export const passwordIssue = (password, confirm) => {
  if ([...String(password ?? "")].length < PASSWORD_MIN) return "short";
  if (confirm !== undefined && String(confirm ?? "") !== String(password ?? "")) return "different";
  return "";
};

// The first letter of a display name, for the menu's round mark. A name's
// first character can be two UTF-16 units (an accented letter written as two,
// a letter outside the basic plane), so it is taken whole.
export const initialOf = (name) => {
  const clean = String(name ?? "").normalize("NFC").trim();
  if (!clean) return "";
  let first = [...clean][0];
  try {
    const segmenter = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
    const segment = segmenter?.segment(clean)[Symbol.iterator]().next().value;
    if (segment?.segment) first = segment.segment;
  } catch {
    // the first code point will do
  }
  return first.toLocaleUpperCase();
};

// How long ago something happened, in the unit a sentence says it in:
// { unit: "now" } under a minute, then whole minutes, hours and days.
export const elapsedSince = (at, now = Date.now()) => {
  const ms = Math.max(0, Number(now) - Number(at));
  if (!Number.isFinite(ms) || ms < 60_000) return { unit: "now", count: 0 };
  if (ms < 3_600_000) return { unit: "minutes", count: Math.floor(ms / 60_000) };
  if (ms < 86_400_000) return { unit: "hours", count: Math.floor(ms / 3_600_000) };
  return { unit: "days", count: Math.floor(ms / 86_400_000) };
};

// Bytes as megabytes, for "12.3 MB of 500 MB": one decimal below 100, none above.
export const megabytes = (bytes) => {
  const mb = Math.max(0, Number(bytes) || 0) / (1024 * 1024);
  if (mb === 0) return "0";
  if (mb < 0.1) return "0.1";
  return mb < 100 ? (Math.round(mb * 10) / 10).toFixed(1) : String(Math.round(mb));
};

// How much of the account's space is used, 0..1; 0 when no quota is known.
export const usageShare = (used, quota) => {
  const total = Number(quota) || 0;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(1, (Number(used) || 0) / total));
};

// The sync dot in the menu: which colour, and whether it pulses. "due": this
// device has something that is not synced, and sync is the player's to press.
export const syncDot = (state, { dirty = false, waiting = 0, never = false } = {}) => {
  if (state === "idle") return dirty || waiting > 0 || never ? "due" : "ok";
  if (state === "syncing") return "busy";
  if (state === "error" || state === "quota" || state === "limit" || state === "full") return "trouble";
  return "off";
};

// The Sync button is on screen when someone is signed in, in a build that has
// a cloud to sync with (account/session.js accountsOffered).
export const syncButtonShown = ({ offered = false, signedIn = false } = {}) => Boolean(offered && signedIn);

// What a press of it does: "sync"; "account" when the Account page has
// something to settle first (the vault to open, the first upload's question);
// "" while a sync runs.
export const syncPress = ({ vault, state, uploadQuestion } = {}) => {
  if (state === "syncing") return "";
  return vault !== "open" || uploadQuestion === "ask" ? "account" : "sync";
};

// What would be sent, kind by kind, in the order the screen lists them.
const SEND_ORDER = Object.freeze(["game", "scenario", "workshop", "settings", "keys", "achievements", "mods"]);
export const toSendRows = (toSend) => SEND_ORDER
  .map((kind) => ({ kind, count: Number(toSend?.kinds?.[kind]) || 0 }))
  .filter((row) => row.count > 0);

// A day in the device's own date format ("15 Jan 2027", "15.01.2027"), from
// the cloud's seconds or milliseconds. "" for what is not a moment.
export const localDate = (at, { locale, timeZone } = {}) => {
  const number = Number(at) || 0;
  if (number <= 0) return "";
  const when = new Date(number < 1e12 ? number * 1000 : number);
  if (Number.isNaN(when.getTime())) return "";
  try {
    return when.toLocaleDateString(locale, { dateStyle: "medium", ...(timeZone ? { timeZone } : {}) });
  } catch {
    return when.toISOString().slice(0, 10);
  }
};

// A moment in the player's own date format (their device's): "15 January
// 2027 at 12:00". "" for what is not a moment.
export const localMoment = (at, { locale, timeZone } = {}) => {
  const when = typeof at === "number" ? new Date(at) : new Date(Number.NaN);
  if (!at || Number.isNaN(when.getTime())) return "";
  try {
    return when.toLocaleString(locale, { dateStyle: "long", timeStyle: "short", ...(timeZone ? { timeZone } : {}) });
  } catch {
    return when.toISOString().slice(0, 16).replace("T", " ");
  }
};

// A moment as a day on this device's calendar ("1 December 2026"). Times are
// kept in UTC (ISO text, or seconds since 1970 from the cloud); an evening
// west of Greenwich is already the next day in UTC, so the day is the local one.
export const localDay = (at) => {
  const when = typeof at === "number" ? new Date(at < 1e12 ? at * 1000 : at) : new Date(at);
  if (Number.isNaN(when.getTime())) return "";
  const day = `${String(when.getFullYear()).padStart(4, "0")}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
  return formatGameDateReadable(day) || day;
};

// "December 2026" from the profile's "2026-12".
export const joinedMonth = (joined) => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(joined ?? ""));
  return match ? formatGameDateReadable(`${match[1]}-${match[2]}-01`, "MMMM YYYY") : "";
};

// The rows of one leaderboard, with the signed-in player's own marked.
export const boardRows = (leaderboard, board, ownId = "") => {
  const rows = Array.isArray(leaderboard?.boards?.[board]) ? leaderboard.boards[board] : [];
  return rows
    .filter((row) => row && row.id && row.name)
    .map((row, index) => ({
      rank: Number(row.rank) || index + 1,
      id: String(row.id),
      name: String(row.name),
      value: Number(row.value) || 0,
      version: Number(row.v) || 0,
      own: Boolean(ownId) && row.id === ownId,
      // When this player's numbers were last updated (the cloud's seconds), as a day in the device's own format.
      updated: localDate(Number(row.at) || 0),
    }));
};

// A public profile's achievements, ready to draw: the unlocked ones newest
// first, each saying whether it is the game's own (its words can be
// translated) or a scenario's (its author's, shown as written); the ones in
// progress with their share; and the count of the game's own unlocked.
// `globals` is the game's list (runtime/achievements/globalAchievements.js):
// a hidden one still locked is not named on someone else's profile either.
export const profileAchievements = (profile, globals = []) => {
  const byKey = new Map(globals.map((def) => [`global:${def.id}`, def]));
  const source = profile?.achievements ?? {};
  const unlocked = (Array.isArray(source.unlocked) ? source.unlocked : [])
    .filter((entry) => entry && entry.key)
    .map((entry) => {
      const own = !String(entry.key).startsWith("global:");
      return {
        key: String(entry.key),
        title: String(entry.title || ""),
        description: String(entry.description || ""),
        icon: String(entry.icon || byKey.get(entry.key)?.icon || ""),
        at: entry.at,
        scenario: own ? String(entry.scenario || "") : "",
        authored: own,
      };
    })
    .sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
  const progress = (Array.isArray(source.progress) ? source.progress : [])
    .filter((entry) => entry && entry.key && Number(entry.target) > 0)
    .map((entry) => {
      const def = byKey.get(entry.key);
      const target = Number(entry.target) || 0;
      const value = Math.max(0, Math.min(target, Number(entry.value) || 0));
      return {
        key: String(entry.key),
        title: String(entry.title || ""),
        description: String(entry.description || ""),
        icon: String(entry.icon || def?.icon || ""),
        value,
        target,
        share: target > 0 ? value / target : 0,
        secret: Boolean(def?.hidden),
      };
    })
    .sort((a, b) => b.share - a.share);
  const globalUnlocked = unlocked.filter((entry) => !entry.authored).length;
  const globalTotal = Math.max(Number(source.globalTotal) || 0, globalUnlocked);
  return { unlocked, progress, globalUnlocked, globalTotal };
};

// The newest copy this device kept of its own settings or AI keys when another
// device's replaced them (sync/engine.js readReplacedBackups), or null.
export const newestBackupOf = (backups, kind) => {
  const list = Array.isArray(backups) ? backups.filter((entry) => entry && entry.kind === kind && entry.value) : [];
  list.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
  return list[0] ?? null;
};

// The recovery code as a file the player keeps: what it is, and the code.
export const recoveryFileText = (code, { email = "" } = {}) => [
  "Open Historia: your recovery code",
  "",
  "This code opens your synced things if you forget your password or sign in on a new device.",
  "Keep it somewhere safe, away from the devices you play on. Anyone who has it and knows your email address can take over your account and read what you sync.",
  "",
  ...(email ? [`Account: ${email}`] : []),
  `Recovery code: ${code}`,
  "",
].join("\r\n");
