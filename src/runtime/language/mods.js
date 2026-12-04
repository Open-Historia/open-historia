/*! Open Historia — what a mod is © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A mod is what a player installs for every game: its name, version, author,
// icon and description, and what it does, all in the game's one safe language
// (language/vocabulary.js, kind "mod"): no code, nothing a file could smuggle
// in. Installed on the device (Modding tab: runtime/mods/modStore.js), turned
// on or off and put in order; a new game takes the mods turned on, records
// them in its save (game.json `mods`), and runs them on the host in a shared game.
//
//   { format: "oh-mod", version: 1,
//     id, name, version, author, description, icon,
//     programs: [{ id, name, program }]          each an "oh-mod-program"
//     stats:    [{ id, name, initial, min?, max?, format? }]   the mod's own figures,
//                                                 shown in the country panel
//     aiRules:  [{ id, text }]                    words added to the AI's prompts
//     panels:   [{ id, title, rows: [row] }]      simple panels in the game
//   }
//   row  { kind: "label", text } | { kind: "stat", stat, label? }
//      | { kind: "var", program, name, label? } | { kind: "button", id, label }
//
// A mod is read strictly (normalizeMod): what breaks the format or a budget
// is refused, with its reasons, and never installed or run.
//
// Pure, and loads in plain Node.

import { checkProgram, programHash } from "./check.js";
import { programWrites } from "./writes.js";
import { ACHIEVEMENT_ICONS } from "../achievements/definitions.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const list = (value) => (Array.isArray(value) ? value : []);

export const MOD_FORMAT = "oh-mod";
export const MOD_FORMAT_VERSION = 1;
export const MOD_LIMITS = Object.freeze({
  name: 80,
  version: 24,
  author: 80,
  description: 600,
  programs: 16,
  programName: 80,
  stats: 16,
  statName: 40,
  aiRules: 8,
  aiRule: 600,
  // All the AI rules of one mod together: what a mod may add to every prompt.
  aiRulesTotal: 2000,
  panels: 4,
  panelTitle: 60,
  panelRows: 12,
  rowText: 120,
  // A mod file, as JSON.
  fileBytes: 2_000_000,
});
// All the mods of one game together may add at most this to an AI prompt.
export const AI_RULES_PER_GAME = 4000;

const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
export const isModId = (value) => typeof value === "string" && SLUG.test(value);
export const modIdFromName = (name) => clean(name, 80).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "mod";
export const DEFAULT_MOD_ICON = "gear";

const problem = (path, code, detail = "") => ({ path: [...path], code, ...(detail ? { detail: String(detail).slice(0, 80) } : {}) });

// → { ok, mod, problems }
export const normalizeMod = (raw) => {
  const problems = [];
  if (!isRecord(raw)) return { ok: false, mod: null, problems: [problem([], "not-a-mod")] };
  if (raw.format !== undefined && raw.format !== MOD_FORMAT) problems.push(problem(["format"], "wrong-format"));
  const version = raw.formatVersion ?? 1;
  if (Number(version) > MOD_FORMAT_VERSION) problems.push(problem(["formatVersion"], "newer-version"));
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!isModId(id)) problems.push(problem(["id"], "bad-mod-id", id));
  const name = clean(raw.name, MOD_LIMITS.name + 1);
  if (!name || name.length > MOD_LIMITS.name) problems.push(problem(["name"], "bad-mod-name"));
  const modVersion = clean(raw.version, MOD_LIMITS.version + 1) || "1.0";
  if (modVersion.length > MOD_LIMITS.version) problems.push(problem(["version"], "bad-mod-version"));
  const author = clean(raw.author, MOD_LIMITS.author);
  const description = String(raw.description ?? "").replace(/\r\n?/g, "\n").trim().slice(0, MOD_LIMITS.description);
  const icon = ACHIEVEMENT_ICONS.includes(raw.icon) ? raw.icon : DEFAULT_MOD_ICON;

  // The mod's own figures first: its programs are checked against nothing of
  // them (a figure is named by a word), but the panels are.
  const stats = [];
  const statIds = new Set();
  if (list(raw.stats).length > MOD_LIMITS.stats) problems.push(problem(["stats"], "too-many-stats"));
  list(raw.stats).slice(0, MOD_LIMITS.stats).forEach((entry, index) => {
    const path = ["stats", index];
    if (!isRecord(entry)) return void problems.push(problem(path, "bad-stat"));
    const statName = clean(entry.name, MOD_LIMITS.statName);
    const statId = typeof entry.id === "string" && KEY.test(entry.id) ? entry.id : "";
    if (!statId) return void problems.push(problem([...path, "id"], "bad-stat-id", entry.id));
    if (!statName) return void problems.push(problem([...path, "name"], "bad-stat-name"));
    if (statIds.has(statId.toLowerCase())) return void problems.push(problem([...path, "id"], "duplicate-stat", statId));
    const num = (value) => (value === undefined || value === null || value === "" ? undefined : Number(value));
    const min = num(entry.min);
    const max = num(entry.max);
    const initial = num(entry.initial) ?? 0;
    if ([min, max, initial].some((value) => value !== undefined && !Number.isFinite(value)) || (min !== undefined && max !== undefined && min > max)) {
      return void problems.push(problem(path, "bad-stat-bounds", statName));
    }
    statIds.add(statId.toLowerCase());
    stats.push({ id: statId, name: statName, initial, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(entry.format === "percent" ? { format: "percent" } : {}) });
  });

  const programs = [];
  const programIds = new Set();
  if (list(raw.programs).length > MOD_LIMITS.programs) problems.push(problem(["programs"], "too-many-programs"));
  list(raw.programs).slice(0, MOD_LIMITS.programs).forEach((entry, index) => {
    const path = ["programs", index];
    if (!isRecord(entry)) return void problems.push(problem(path, "bad-program"));
    const programId = typeof entry.id === "string" && SLUG.test(entry.id) ? entry.id : "";
    if (!programId || programIds.has(programId)) return void problems.push(problem([...path, "id"], programId ? "duplicate-program" : "bad-program-id", entry.id));
    const checked = checkProgram(entry.program, { kind: "mod" });
    for (const found of checked.problems) problems.push({ ...found, path: [...path, "program", ...found.path] });
    programIds.add(programId);
    if (checked.ok) programs.push({ id: programId, name: clean(entry.name, MOD_LIMITS.programName) || programId, program: checked.program });
  });

  const aiRules = [];
  let ruleChars = 0;
  if (list(raw.aiRules).length > MOD_LIMITS.aiRules) problems.push(problem(["aiRules"], "too-many-rules"));
  list(raw.aiRules).slice(0, MOD_LIMITS.aiRules).forEach((entry, index) => {
    const text = String((isRecord(entry) ? entry.text : entry) ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
    if (!text) return;
    if (text.length > MOD_LIMITS.aiRule) return void problems.push(problem(["aiRules", index], "rule-too-long"));
    ruleChars += text.length;
    aiRules.push({ id: isRecord(entry) && typeof entry.id === "string" && SLUG.test(entry.id) ? entry.id : `rule-${index + 1}`, text });
  });
  if (ruleChars > MOD_LIMITS.aiRulesTotal) problems.push(problem(["aiRules"], "rules-too-long"));

  const panels = [];
  if (list(raw.panels).length > MOD_LIMITS.panels) problems.push(problem(["panels"], "too-many-panels"));
  list(raw.panels).slice(0, MOD_LIMITS.panels).forEach((entry, index) => {
    const path = ["panels", index];
    if (!isRecord(entry)) return void problems.push(problem(path, "bad-panel"));
    const title = clean(entry.title, MOD_LIMITS.panelTitle);
    if (!title) return void problems.push(problem([...path, "title"], "bad-panel-title"));
    if (list(entry.rows).length > MOD_LIMITS.panelRows) problems.push(problem([...path, "rows"], "too-many-rows"));
    const rows = [];
    list(entry.rows).slice(0, MOD_LIMITS.panelRows).forEach((row, rowIndex) => {
      const rowPath = [...path, "rows", rowIndex];
      if (!isRecord(row)) return void problems.push(problem(rowPath, "bad-row"));
      const text = clean(row.text ?? row.label, MOD_LIMITS.rowText);
      if (row.kind === "label") return void (text ? rows.push({ kind: "label", text }) : problems.push(problem(rowPath, "bad-row")));
      if (row.kind === "stat") {
        if (!statIds.has(String(row.stat ?? "").toLowerCase())) return void problems.push(problem(rowPath, "unknown-stat", row.stat));
        return void rows.push({ kind: "stat", stat: stats.find((stat) => stat.id.toLowerCase() === String(row.stat).toLowerCase()).id, ...(text ? { label: text } : {}) });
      }
      if (row.kind === "var") {
        const owner = programs.find((program) => program.id === row.program);
        const variable = owner?.program.variables.find((entryVariable) => entryVariable.name === row.name);
        if (!variable) return void problems.push(problem(rowPath, "unknown-variable", row.name));
        return void rows.push({ kind: "var", program: owner.id, name: variable.name, ...(text ? { label: text } : {}) });
      }
      if (row.kind === "button") {
        if (!text) return void problems.push(problem(rowPath, "bad-row"));
        return void rows.push({ kind: "button", id: typeof row.id === "string" && SLUG.test(row.id) ? row.id : `button-${rowIndex + 1}`, label: text });
      }
      problems.push(problem(rowPath, "bad-row", row.kind));
    });
    panels.push({ id: typeof entry.id === "string" && SLUG.test(entry.id) ? entry.id : `panel-${index + 1}`, title, rows });
  });

  try {
    if (JSON.stringify(raw).length > MOD_LIMITS.fileBytes) problems.push(problem([], "mod-too-large"));
  } catch {
    problems.push(problem([], "not-a-mod"));
  }

  const ok = problems.length === 0;
  return {
    ok,
    mod: ok ? { format: MOD_FORMAT, formatVersion: MOD_FORMAT_VERSION, id, name, version: modVersion, author, description, icon, programs, stats, aiRules, panels } : null,
    problems,
  };
};

// What a mod changes of the world, read from its programs (language/writes.js):
// { writes: [op], aiRules: bool, blocksGlobal: bool }.
export const modWorldChanges = (mod) => {
  const writes = [...new Set(list(mod?.programs).flatMap((entry) => programWrites(entry?.program)))];
  const aiRules = list(mod?.aiRules).some((rule) => clean(isRecord(rule) ? rule.text : rule));
  return { writes, aiRules, blocksGlobal: writes.length > 0 || aiRules };
};

// A short fingerprint of a mod as installed, for a save to tell whether the
// mod it was made with changed since.
export const modHash = (mod) => programHash(mod);

// What a save keeps of each mod it uses (game.json `mods`).
export const modSaveRecord = (mod) => ({
  id: mod.id,
  name: mod.name,
  version: mod.version,
  hash: modHash(mod),
  blocksGlobal: modWorldChanges(mod).blocksGlobal,
});

// The AI rules of a game's mods, in their order, held to the game's budget.
export const aiRulesOfMods = (mods) => {
  const out = [];
  let used = 0;
  for (const mod of list(mods)) {
    for (const rule of list(mod?.aiRules)) {
      const text = clean(rule?.text, MOD_LIMITS.aiRule);
      if (!text || used + text.length > AI_RULES_PER_GAME) continue;
      used += text.length;
      out.push({ mod: mod.name, text });
    }
  }
  return out;
};

// A new mod's first shape, so the editor opens on something that works.
export const blankMod = ({ name = "New mod", author = "" } = {}) => ({
  format: MOD_FORMAT,
  formatVersion: MOD_FORMAT_VERSION,
  id: modIdFromName(name),
  name,
  version: "1.0",
  author,
  description: "",
  icon: DEFAULT_MOD_ICON,
  programs: [{
    id: "main",
    name: "Main",
    program: { format: "oh-mod-program", version: 1, variables: [], scripts: [{ when: { trigger: "game_start" }, do: [{ op: "message", text: { op: "text", value: "The mod is running." } }] }] },
  }],
  stats: [],
  aiRules: [],
  panels: [],
});
