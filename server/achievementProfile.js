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

export const ACHIEVEMENT_PROFILE_VERSION = 1;
const MAX_UNLOCKED = 5000;
const MAX_KEYS = 5000;
const MAX_SCENARIOS = 300;
const MAX_SCENARIO_LIST = 100;
const MAX_SET = 500;
const MAX_TEXT = 240;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value, max = MAX_TEXT) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const KEY = /^(global|scenario):[^\s]{1,300}$/;
const isKey = (value) => typeof value === "string" && KEY.test(value) && value !== "__proto__";
const SAFE = (key) => typeof key === "string" && key && key !== "__proto__" && key !== "constructor" && key !== "prototype";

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
    const kept = {};
    for (const [name, value] of Object.entries(values).slice(0, 32)) {
      const read = SAFE(name) ? readVarValue(value) : null;
      if (read !== null) kept[text(name, 40)] = read;
    }
    if (Object.keys(kept).length) vars[key] = kept;
  }
  const scenarios = {};
  for (const [key, value] of Object.entries(isRecord(source.scenarios) ? source.scenarios : {}).slice(0, MAX_SCENARIOS)) {
    const copy = SAFE(key) && key.length <= 200 ? readScenarioCopy(value) : null;
    if (copy) scenarios[key] = copy;
  }
  return { version: ACHIEVEMENT_PROFILE_VERSION, unlocked, progress, vars, scenarios };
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
  return normalizeAchievementProfile({ unlocked, progress, vars, scenarios });
};
