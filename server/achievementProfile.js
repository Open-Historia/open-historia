/*! Open Historia — the achievements a player has earned © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What reaches beyond one game: the achievements this player has unlocked
// (when, in which game and scenario, on what date of it), the progress kept
// across games ("win 10 wars"), the variables an achievement keeps for the
// profile (the scenarios already played), and a copy of each scenario's
// achievements as last seen, so the main menu can list them without opening
// the game.
//
// Kept where the player's settings are, so an update never touches it: the
// desktop server's data folder (server/data/achievements.json, GET/PUT
// /api/achievements in server.js), and in the browser and the Android app the
// same request answered from IndexedDB (src/runtime/web/router.js). Shared by
// both, so it lives under server/ (the client imports it from here).
//
// A write never takes anything away: what is unlocked stays unlocked (the
// earliest unlock is kept), progress and numbers keep the higher value, sets
// keep every member. Two tabs or two devices merging their writes cannot undo
// each other. Pure.
//
// What each game added to the progress and variables kept across games is its
// SHARE, kept apart by game:
//   shares: { [game]: { rev, progress: { [key]: n }, vars: { [key]: { [name]: value } } } }
// A counter is what the profile had before shares (`progress`, `vars`) plus
// every game's share; a set is all their members. The game keeps its own share
// in its own achievements state too, so a turn undone takes back exactly what
// it added, and a turn played again adds it once (an undo never counts toward
// anything kept across games). Each game's share is written whole and the
// newer one (`rev`) is kept, as the game's own save is: two games in two tabs
// add up instead of one write losing the other's count.

export const ACHIEVEMENT_PROFILE_VERSION = 1;
const MAX_UNLOCKED = 5000;
const MAX_KEYS = 5000;
const MAX_SCENARIOS = 300;
const MAX_SCENARIO_LIST = 100;
const MAX_SET = 500;
const MAX_TEXT = 240;
// Games with a share; past this the oldest are folded into the counters before shares.
const MAX_GAMES = 2000;
const MAX_GAME_ID = 160;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value, max = MAX_TEXT) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const KEY = /^(global|scenario):[^\s]{1,300}$/;
const isKey = (value) => typeof value === "string" && KEY.test(value) && value !== "__proto__";
const SAFE = (key) => typeof key === "string" && key && key !== "__proto__" && key !== "constructor" && key !== "prototype";
// A variable's name (language/check.js isVariableName: it begins with a letter
// or digit, so never "__proto__"): any other name is an own key like any other,
// "constructor" and "toString" too.
const VARIABLE_NAME_SAFE = (name) => typeof name === "string" && name.length > 0 && name !== "__proto__";
const own = (object, key) => Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);

const readUnlock = (value) => {
  if (!isRecord(value)) return null;
  const at = text(value.at, 40);
  if (!at) return null;
  return {
    at,
    ...(text(value.game, 120) ? { game: text(value.game, 120) } : {}),
    ...(text(value.gameName, 120) ? { gameName: text(value.gameName, 120) } : {}),
    ...(text(value.scenario, 120) ? { scenario: text(value.scenario, 120) } : {}),
    ...(text(value.date, 20) ? { date: text(value.date, 20) } : {}),
  };
};

const readVarValue = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return text(value);
  if (Array.isArray(value)) return [...new Set(value.map((item) => text(item)).filter(Boolean))].slice(0, MAX_SET);
  return null;
};

const readScenarioCopy = (value) => {
  if (!isRecord(value)) return null;
  const list = (Array.isArray(value.list) ? value.list : []).filter(isRecord).slice(0, MAX_SCENARIO_LIST).map((row) => ({
    id: text(row.id, 48),
    title: text(row.title, 80),
    description: text(row.description, 240),
    icon: text(row.icon, 24),
    hidden: row.hidden === true,
    ...(Number(row.target) > 0 ? { target: Math.trunc(Number(row.target)) } : {}),
  })).filter((row) => row.id && row.title);
  return { name: text(value.name, 120), updatedAt: text(value.updatedAt, 40), list };
};

export const normalizeAchievementProfile = (raw) => {
  const source = isRecord(raw) ? raw : {};
  const unlocked = {};
  for (const [key, value] of Object.entries(isRecord(source.unlocked) ? source.unlocked : {}).slice(0, MAX_UNLOCKED)) {
    const entry = isKey(key) ? readUnlock(value) : null;
    if (entry) unlocked[key] = entry;
  }
  const progress = {};
  for (const [key, value] of Object.entries(isRecord(source.progress) ? source.progress : {}).slice(0, MAX_KEYS)) {
    if (isKey(key) && Number.isFinite(Number(value)) && Number(value) >= 0) progress[key] = Number(value);
  }
  const vars = {};
  for (const [key, values] of Object.entries(isRecord(source.vars) ? source.vars : {}).slice(0, MAX_KEYS)) {
    if (!isKey(key) || !isRecord(values)) continue;
    const kept = readVars(values);
    if (Object.keys(kept).length) vars[key] = kept;
  }
  const scenarios = {};
  for (const [key, value] of Object.entries(isRecord(source.scenarios) ? source.scenarios : {}).slice(0, MAX_SCENARIOS)) {
    const copy = SAFE(key) && key.length <= 200 ? readScenarioCopy(value) : null;
    if (copy) scenarios[key] = copy;
  }
  const shares = readShares(source.shares, { progress, vars });
  return { version: ACHIEVEMENT_PROFILE_VERSION, unlocked, progress, vars, scenarios, ...(Object.keys(shares).length ? { shares } : {}) };
};

function readVars(values) {
  const kept = {};
  for (const [name, value] of Object.entries(values).slice(0, 32)) {
    const read = VARIABLE_NAME_SAFE(name) ? readVarValue(value) : null;
    if (read !== null) kept[text(name, 40)] = read;
  }
  return kept;
}

// One game's share, read strictly. null when it holds nothing.
const readShare = (value) => {
  if (!isRecord(value)) return null;
  const rev = Number(value.rev);
  const progress = {};
  for (const [key, count] of Object.entries(isRecord(value.progress) ? value.progress : {}).slice(0, MAX_KEYS)) {
    if (isKey(key) && Number.isFinite(Number(count)) && Number(count) > 0) progress[key] = Number(count);
  }
  const vars = {};
  for (const [key, values] of Object.entries(isRecord(value.vars) ? value.vars : {}).slice(0, MAX_KEYS)) {
    if (!isKey(key) || !isRecord(values)) continue;
    const kept = readVars(values);
    if (Object.keys(kept).length) vars[key] = kept;
  }
  if (!Object.keys(progress).length && !Object.keys(vars).length) return { rev: Number.isFinite(rev) ? rev : 0, progress, vars, empty: true };
  return { rev: Number.isFinite(rev) ? rev : 0, progress, vars };
};

// Adds what a share holds into the counters kept before shares (`base`): a
// game folded away when there are too many still counts.
const foldShare = (base, share) => {
  for (const [key, count] of Object.entries(share.progress)) base.progress[key] = (base.progress[key] ?? 0) + count;
  for (const [key, values] of Object.entries(share.vars)) {
    const kept = { ...(base.vars[key] ?? {}) };
    for (const [name, value] of Object.entries(values)) {
      const before = own(kept, name) ? kept[name] : undefined;
      if (typeof value === "number") kept[name] = (typeof before === "number" ? before : 0) + value;
      else if (Array.isArray(value)) kept[name] = [...new Set([...(Array.isArray(before) ? before : []), ...value])].slice(0, MAX_SET);
      else if (before === undefined) kept[name] = value;
    }
    base.vars[key] = kept;
  }
};

const readShares = (raw, base) => {
  const read = [];
  for (const [game, value] of Object.entries(isRecord(raw) ? raw : {})) {
    if (!SAFE(game) || game.length > MAX_GAME_ID) continue;
    const share = readShare(value);
    if (share) read.push([game, share]);
  }
  read.sort((a, b) => b[1].rev - a[1].rev);
  const shares = {};
  read.forEach(([game, share], index) => {
    if (index >= MAX_GAMES) {
      foldShare(base, share);
      return;
    }
    // An emptied share is kept (its rev stands against an older full one) while it is recent.
    const { empty, ...kept } = share;
    if (!empty || index < MAX_GAMES / 4) shares[game] = kept;
  });
  return shares;
};

// --- Reading a profile -----------------------------------------------------------

// A counter kept across games: what the profile had before shares and every
// game's share. `except`: leave that game's share out (it is reading its own).
export const profileProgress = (profile, key, { except = null } = {}) => {
  let total = Number(profile?.progress?.[key]) || 0;
  for (const [game, share] of Object.entries(profile?.shares ?? {})) {
    if (game !== except && own(share.progress, key)) total += Number(share.progress[key]) || 0;
  }
  return total;
};

// A variable kept across games, as profileProgress: a number is its value
// from before shares (else `initial`) plus every game's change to it, a set
// holds every member, text and yes/no are the newest game's (else the old
// value). undefined when nothing holds it.
export const profileVariable = (profile, key, name, { except = null, initial = 0 } = {}) => {
  const base = profile?.vars?.[key];
  const parts = [];
  if (own(base, name)) parts.push({ rev: -Infinity, value: base[name] });
  for (const [game, share] of Object.entries(profile?.shares ?? {})) {
    const values = share.vars?.[key];
    if (game !== except && own(values, name)) parts.push({ rev: share.rev, value: values[name] });
  }
  if (!parts.length) return undefined;
  // Oldest first: a set lists its members in the order the games added them.
  parts.sort((a, b) => a.rev - b.rev);
  if (parts.some((part) => Array.isArray(part.value))) {
    return [...new Set(parts.flatMap((part) => (Array.isArray(part.value) ? part.value : [])))].slice(0, MAX_SET);
  }
  if (parts.every((part) => typeof part.value === "number")) {
    const start = parts[0].rev === -Infinity ? 0 : Number(initial) || 0;
    return parts.reduce((sum, part) => sum + part.value, start);
  }
  return parts.reduce((newest, part) => (part.rev >= newest.rev ? part : newest)).value;
};

// The profile with one game's share replaced by `share` ({ progress, vars }), as of `rev`.
export const withGameShare = (profile, game, share, rev = Date.now()) => {
  const id = String(game ?? "");
  const next = normalizeAchievementProfile(profile);
  if (!SAFE(id) || id.length > MAX_GAME_ID) return next;
  return normalizeAchievementProfile({
    ...next,
    shares: { ...(next.shares ?? {}), [id]: { rev, progress: share?.progress ?? {}, vars: share?.vars ?? {} } },
  });
};

const mergeVar = (stored, incoming) => {
  if (stored === undefined) return incoming;
  if (typeof stored === "number" && typeof incoming === "number") return Math.max(stored, incoming);
  if (Array.isArray(stored) && Array.isArray(incoming)) return [...new Set([...stored, ...incoming])].slice(0, MAX_SET);
  return incoming;
};

// `stored` and `incoming` merged, as a write is kept (see above).
export const mergeAchievementProfiles = (stored, incoming) => {
  const a = normalizeAchievementProfile(stored);
  const b = normalizeAchievementProfile(incoming);
  const unlocked = { ...a.unlocked };
  for (const [key, entry] of Object.entries(b.unlocked)) {
    if (!unlocked[key] || entry.at < unlocked[key].at) unlocked[key] = entry;
  }
  const progress = { ...a.progress };
  for (const [key, value] of Object.entries(b.progress)) progress[key] = Math.max(progress[key] ?? 0, value);
  const vars = { ...a.vars };
  for (const [key, values] of Object.entries(b.vars)) {
    const kept = { ...(vars[key] ?? {}) };
    for (const [name, value] of Object.entries(values)) kept[name] = mergeVar(kept[name], value);
    vars[key] = kept;
  }
  const scenarios = { ...a.scenarios };
  for (const [key, copy] of Object.entries(b.scenarios)) {
    if (!scenarios[key] || (copy.updatedAt || "") >= (scenarios[key].updatedAt || "")) scenarios[key] = copy;
  }
  // Each game's share whole: the newer one.
  const shares = { ...(a.shares ?? {}) };
  for (const [game, share] of Object.entries(b.shares ?? {})) {
    if (!shares[game] || share.rev >= shares[game].rev) shares[game] = share;
  }
  return normalizeAchievementProfile({ unlocked, progress, vars, scenarios, shares });
};
