/*! Open Historia — what an achievement can read of the world © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The answers to an achievement's questions about the world (programFormat.js
// VALUE_OPS: "how many regions does France hold", "are we at war with Spain"),
// read from the facts of the latest reading (worldFacts.js buildFacts) and the
// world itself. Names are matched as names, case and spacing aside
// (server/nameKey.js); "any" (or nothing) in a picker means any. Each answer is
// kept for the rest of the reading, so a program asking twice pays once.
//
// Pure, and loads in plain Node.

import { nameKey, sameName } from "../../../server/nameKey.js";
import { outcomeSideOf } from "../warEndings.js";
import { warSideOf } from "../warRecord.js";
import { atWarIn } from "./worldFacts.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const number = (value) => (value === null || value === undefined || value === "" ? null : (Number.isFinite(Number(value)) ? Number(value) : null));
const isAny = (value) => {
  const text = clean(value).toLowerCase();
  return text === "" || text === "any";
};
const matches = (wanted, actual) => isAny(wanted) || sameName(wanted, actual);

const ALIVE_UNIT = (row) => row.status !== "defeated" && row.status !== "pending";
const STANDING = new Set(["active", "damaged", "inactive"]);
const OPEN_PROJECT = new Set(["planning", "active", "stalled", "paused"]);

const PROFILE_READS = new Set(["achievementsUnlocked", "achievementUnlocked"]);

// A reader over one reading. `facts` from buildFacts, `world` the world it was
// built from, `profile` { unlockedCount(), isUnlocked(key) }, `scenarioKey` the
// key of this game's scenario (its achievements are "scenario:<key>:<id>").
export const createReader = ({ facts, world = {}, profile = null, scenarioKey = "" } = {}) => {
  const memo = new Map();
  const remember = (key, work) => {
    if (memo.has(key)) return memo.get(key);
    const value = work();
    memo.set(key, value);
    return value;
  };
  const wars = () => [...(facts?.wars?.values() ?? [])];
  const ranked = () => remember("ranked", () => [...(facts?.counts?.values() ?? [])]
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)));
  const regionIdsByName = () => remember("regionIds", () => {
    const index = new Map();
    for (const [id, name] of facts?.regionNames ?? []) {
      const key = nameKey(name);
      if (!key) continue;
      index.set(key, [...(index.get(key) ?? []), id]);
    }
    return index;
  });
  const sheetOf = (country) => remember(`sheet|${nameKey(country)}`, () => {
    const sheets = isRecord(world?.countryStats) ? world.countryStats : {};
    const key = Object.keys(sheets).find((name) => sameName(name, country));
    return key ? sheets[key] : null;
  });
  const countOf = (country) => facts?.counts?.get(nameKey(country))?.count ?? 0;

  const reads = {
    regionCount: ({ country }) => countOf(country),
    regionShare: ({ country }) => {
      const total = facts?.regionTotal ?? 0;
      return total > 0 ? Math.round((countOf(country) / total) * 1000) / 10 : 0;
    },
    regionTotal: () => facts?.regionTotal ?? 0,
    regionRank: ({ country }) => {
      const index = ranked().findIndex((entry) => sameName(entry.name, country));
      return index < 0 ? 0 : index + 1;
    },
    largestCountry: () => ranked()[0]?.name ?? "",
    regionOwner: ({ region }) => {
      const ids = regionIdsByName().get(nameKey(region)) ?? [];
      return ids.length ? facts.owners.get(ids[0]) ?? "" : "";
    },
    // A name the map gives several regions names them all: the country must hold every one.
    ownsRegion: ({ country, region }) => {
      const ids = regionIdsByName().get(nameKey(region)) ?? [];
      return ids.length > 0 && ids.every((id) => sameName(facts.owners.get(id), country));
    },
    polityExists: ({ country }) => Boolean(facts?.polities?.has(nameKey(country))),
    polityCount: () => facts?.polities?.size ?? 0,
    stat: ({ country, stat }) => {
      const path = clean(stat);
      if (path === "reputation" || path === "intelligence") return facts?.[path]?.get(nameKey(country)) ?? null;
      if (path === "warWeariness") return facts?.warWeariness?.get(nameKey(country)) ?? 0;
      if (path === "warResources") return facts?.warResources?.get(nameKey(country)) ?? 100;
      const sheet = sheetOf(country);
      if (!sheet) return null;
      if (path === "stability") return number(sheet.stability);
      const [head, key] = path.split(".");
      return isRecord(sheet[head]) ? number(sheet[head][key]) : null;
    },
    relation: ({ a, b }) => facts?.relations?.get([nameKey(a), nameKey(b)].sort().join("|"))?.score ?? null,
    relationStatus: ({ a, b }) => facts?.relations?.get([nameKey(a), nameKey(b)].sort().join("|"))?.status ?? "unknown",
    relationCount: ({ country, status }) => [...(facts?.relations?.values() ?? [])]
      .filter((row) => (sameName(row.a, country) || sameName(row.b, country)) && matches(status, row.status)).length,
    treatyInForce: ({ type, a, b }) => [...(facts?.agreements?.values() ?? [])].some((row) => row.status === "active"
      && matches(type, row.type)
      && row.parties.some((name) => sameName(name, a))
      && (isAny(b) || row.parties.some((name) => sameName(name, b)))),
    treatyCount: ({ country, type }) => [...(facts?.agreements?.values() ?? [])]
      .filter((row) => row.status === "active" && matches(type, row.type) && row.parties.some((name) => sameName(name, country))).length,
    puppetCount: ({ country }) => [...(facts?.puppets?.values() ?? [])].filter((row) => row.status === "active" && sameName(row.overlord, country)).length,
    overlordOf: ({ country }) => [...(facts?.puppets?.values() ?? [])].find((row) => row.status === "active" && sameName(row.puppet, country))?.overlord ?? "",
    atWar: ({ a, b }) => (isAny(b)
      ? wars().some((war) => war.status !== "ended" && warSideOf(war.record ?? war, a))
      : atWarIn(facts, a, b)),
    warCount: ({ country }) => wars().filter((war) => war.status !== "ended" && warSideOf(war.record ?? war, country)).length,
    everAtWar: ({ a, b }) => wars().some((war) => {
      const sideA = warSideOf(war.record ?? war, a);
      const sideB = warSideOf(war.record ?? war, b);
      return sideA && sideB && sideA !== sideB;
    }),
    warsWon: ({ country }) => wars().filter((war) => war.status === "ended" && outcomeSideOf(war.record ?? war, country) === "won").length,
    warsLost: ({ country }) => wars().filter((war) => war.status === "ended" && outcomeSideOf(war.record ?? war, country) === "lost").length,
    unitCount: ({ country, unitType }) => [...(facts?.units?.values() ?? [])]
      .filter((row) => ALIVE_UNIT(row) && sameName(row.owner, country) && matches(unitType, row.type)).length,
    structureCount: ({ country, family }) => [...(facts?.markers?.values() ?? [])]
      .filter((row) => STANDING.has(row.status) && sameName(row.owner, country) && matches(family, row.family)).length,
    spyCount: ({ country, status }) => [...(facts?.spies?.values() ?? [])]
      .filter((row) => sameName(row.owner, country) && matches(status, row.status)).length,
    projectCount: ({ country, status }) => [...(facts?.projects?.values() ?? [])]
      .filter((row) => sameName(row.owner, country) && (clean(status).toLowerCase() === "open" ? OPEN_PROJECT.has(row.status) : matches(status, row.status))).length,
    groupExists: ({ group }) => Boolean(facts?.groups?.has(nameKey(group))),
    isGroup: ({ country }) => Boolean(facts?.groups?.has(nameKey(country))),
    groupCount: () => facts?.groups?.size ?? 0,
    groupRegions: ({ group }) => facts?.groupAreas?.get(nameKey(group)) ?? 0,
    achievementsUnlocked: () => profile?.unlockedCount?.() ?? 0,
    achievementUnlocked: ({ achievement }) => {
      const id = clean(achievement);
      return Boolean(profile?.isUnlocked?.(`global:${id}`) || (scenarioKey && profile?.isUnlocked?.(`scenario:${scenarioKey}:${id}`)));
    },
  };

  return {
    has: (op) => Object.prototype.hasOwnProperty.call(reads, op),
    // A reading of the world is remembered for the batch; what the profile
    // holds is not (an unlock earlier in the batch changes it).
    read: (op, args) => {
      if (PROFILE_READS.has(op)) return reads[op](args);
      const key = `${op}|${JSON.stringify(args)}`;
      return remember(key, () => reads[op](args));
    },
  };
};

// The ops answered here (every world read of programFormat.js VALUE_OPS).
export const READ_OPS = Object.freeze([
  "regionCount", "regionShare", "regionTotal", "regionRank", "largestCountry", "regionOwner", "ownsRegion",
  "polityExists", "polityCount", "stat", "relation", "relationStatus", "relationCount", "treatyInForce",
  "treatyCount", "puppetCount", "overlordOf", "atWar", "warCount", "everAtWar", "warsWon", "warsLost",
  "unitCount", "structureCount", "spyCount", "projectCount", "groupExists", "isGroup", "groupCount",
  "groupRegions", "achievementsUnlocked", "achievementUnlocked",
]);
