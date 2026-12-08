/*! Open Historia — what programs keep in the world: mods' figures and the happenings log © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Two small ledgers of the world, written only by the program engine
// (language/actions.js) and read by the screens and the prompts:
//
//   world.modStats    a mod's own figures (its custom stats), by mod, country
//                     and figure: { [modId]: { [country]: { [stat]: number } } }.
//                     Shown in the country panel; read by no part of the
//                     simulation, so a mod that only keeps figures changes
//                     nothing of the world (language/writes.js).
//   world.programLog  what scripted events and mods made happen, newest last:
//                     [{ round, date, kind: "event" | "note", title, text,
//                       source: { kind: "event" | "mod", name } }]. The next time
//                     skip's prompt tells the AI the entries of its round, so it
//                     narrates what follows (Game/AI/programHappenings.js); the
//                     AI never decides whether they happened.
//
// Pure, and loads in plain Node.

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLocaleLowerCase();

export const MOD_STATS_FIELD = "modStats";
export const PROGRAM_LOG_FIELD = "programLog";
export const PROGRAM_LOG_KEPT = 60;
export const PROGRAM_LOG_TEXT_MOST = 600;
// A mod's figure is held to this whatever its own bounds say.
export const MOD_STAT_LIMIT = 1e9;

// A mod's own figure: its definition ({ id, name, min?, max?, initial? }) bounds it.
const bounded = (value, definition) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const low = Number.isFinite(Number(definition?.min)) ? Number(definition.min) : -MOD_STAT_LIMIT;
  const high = Number.isFinite(Number(definition?.max)) ? Number(definition.max) : MOD_STAT_LIMIT;
  return Math.round(Math.max(low, Math.min(high, number)) * 1000) / 1000;
};

export const normalizeModStats = (raw) => {
  const out = {};
  for (const [modId, countries] of Object.entries(isRecord(raw) ? raw : {})) {
    if (!clean(modId) || !isRecord(countries)) continue;
    const byCountry = {};
    for (const [country, figures] of Object.entries(countries).slice(0, 2000)) {
      if (!clean(country) || !isRecord(figures)) continue;
      const kept = Object.fromEntries(Object.entries(figures).slice(0, 64).filter(([, value]) => Number.isFinite(Number(value))).map(([key, value]) => [clean(key, 60), Number(value)]));
      if (Object.keys(kept).length) byCountry[clean(country)] = kept;
    }
    if (Object.keys(byCountry).length) out[clean(modId, 80)] = byCountry;
  }
  return out;
};

// A record's own entry (a mod, a country or a figure named "constructor" is a name like any other).
const ownOf = (record, key) => (isRecord(record) && Object.hasOwn(record, key) ? record[key] : undefined);
const countryKey = (byCountry, country) => Object.keys(byCountry).find((key) => fold(key) === fold(country)) ?? clean(country);
const statKey = (definitions, stat) => {
  const wanted = fold(stat);
  const found = (Array.isArray(definitions) ? definitions : []).find((entry) => fold(entry?.id) === wanted || fold(entry?.name) === wanted);
  return found ?? null;
};

// A country's figure of a mod: what the world holds, else the figure's starting value.
export const readModStat = (world, modId, country, stat, definitions = []) => {
  const definition = statKey(definitions, stat);
  if (!definition) return null;
  const byCountry = ownOf(world?.[MOD_STATS_FIELD], modId) ?? {};
  const value = ownOf(ownOf(byCountry, countryKey(byCountry, country)), definition.id);
  if (Number.isFinite(Number(value))) return Number(value);
  return bounded(definition.initial ?? 0, definition) ?? 0;
};

// The world with a country's figure set (a new world; the old one untouched).
// → { world, value } | { world, refused: reason }
export const writeModStat = (world, modId, country, stat, value, definitions = []) => {
  const definition = statKey(definitions, stat);
  if (!definition) return { world, refused: "unknown-figure" };
  if (!clean(country)) return { world, refused: "no-country" };
  const next = bounded(value, definition);
  if (next === null) return { world, refused: "not-a-number" };
  const all = isRecord(world?.[MOD_STATS_FIELD]) ? world[MOD_STATS_FIELD] : {};
  const byCountry = isRecord(ownOf(all, modId)) ? all[modId] : {};
  const key = countryKey(byCountry, country);
  return {
    world: { ...world, [MOD_STATS_FIELD]: { ...all, [modId]: { ...byCountry, [key]: { ...(ownOf(byCountry, key) ?? {}), [definition.id]: next } } } },
    value: next,
  };
};

export const normalizeProgramLog = (raw) => (Array.isArray(raw) ? raw : [])
  .filter(isRecord)
  .map((entry) => ({
    round: Math.max(0, Math.trunc(Number(entry.round) || 0)),
    date: clean(entry.date, 40),
    kind: entry.kind === "note" ? "note" : "event",
    title: clean(entry.title, 160),
    text: clean(entry.text, PROGRAM_LOG_TEXT_MOST),
    source: { kind: entry.source?.kind === "mod" ? "mod" : "event", name: clean(entry.source?.name, 120) },
  }))
  .filter((entry) => entry.title || entry.text)
  .slice(-PROGRAM_LOG_KEPT);

export const appendProgramLog = (world, entries) => {
  const add = (Array.isArray(entries) ? entries : []).filter(isRecord);
  if (!add.length) return world;
  return { ...world, [PROGRAM_LOG_FIELD]: normalizeProgramLog([...(Array.isArray(world?.[PROGRAM_LOG_FIELD]) ? world[PROGRAM_LOG_FIELD] : []), ...add]) };
};

// The entries a time skip of `round` is told: those written since the last skip landed.
export const programLogForRound = (world, round) => {
  const turn = Math.max(0, Math.trunc(Number(round) || 0));
  return normalizeProgramLog(world?.[PROGRAM_LOG_FIELD]).filter((entry) => entry.round === turn);
};
