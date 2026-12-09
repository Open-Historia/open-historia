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
// And, for "a lot of freedom" (the owner, 2026-12-03/04), optionally its sprites
// on the game's own screen (language/stageEngine.js):
//
//     stage: { sprites:  [{ name, anchor, x, y, size, direction, shown,
//                           costumes: [{ name, picture }], program?,
//                           map?: { lat, lon, altitude } }],                  on the map, not the screen
//              parts:    [{ part, x, y, size, shown, costumes, program? }],   the game's own buttons, changed
//              programs: [{ id, name, program }] }                            scripts of no sprite
//
// A sprite's place is measured from its anchor (a corner, an edge or the middle
// of the screen), so it sits right on every screen. A part is one of the game's
// buttons (runtime/ui/uiParts.js): x and y move it from where the game puts it.
// Buttons and menus are sprites: there is nothing else to make them from.
//
// A picture is a raster picture as a data URL (PNG, JPEG, GIF or WebP, told
// by its own bytes): never an SVG, nothing that draws itself.
//
// A mod is read strictly (normalizeMod): what breaks the format or a budget
// is refused, with its reasons, and never installed or run.
//
// Pure, and loads in plain Node.

import { checkProgram, programHash } from "./check.js";
import { programWrites } from "./writes.js";
import { ACHIEVEMENT_ICONS } from "../achievements/definitions.js";
import { ANCHORS, mapPlace, normalDirection } from "./stageEngine.js";
import { UI_PARTS, uiPart } from "../ui/uiPartCatalog.js";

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
  // A mod file, as JSON (sprites' pictures included).
  fileBytes: 8_000_000,
  // A stage's parts.
  stagePrograms: 24,
  sprites: 64,
  costumes: 24,
  partName: 60,
  // A sprite's sounds, and one sound as its data URL (they count with the pictures).
  sounds: 12,
  sound: 1_500_000,
  // One picture, as its data URL; and every picture of the mod together.
  picture: 1_200_000,
  pictures: 7_000_000,
});
// All the mods of one game together may add at most this to an AI prompt.
export const AI_RULES_PER_GAME = 4000;

const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
// What the sprites' scripts call the screen's edge, the pointer, their own sprite and a random spot
// (language/stageEngine.js touching, distanceTo, goTo): a sprite so named could never be named in them.
export const RESERVED_SPRITE_NAMES = Object.freeze(new Set(["edge", "mouse", "myself", "random"]));
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
export const isModId = (value) => typeof value === "string" && SLUG.test(value);
// A scenario mod's id in a game begins with this (language/scenarioMods.js
// gives it): apart from any general mod's, whose figures, state and buttons
// are kept by id. No mod's own id may begin with it.
export const SCENARIO_MOD_PREFIX = "scenario--";
export const modIdFromName = (name) => clean(name, 80).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "mod";
export const DEFAULT_MOD_ICON = "gear";

const RASTER_DATA_URL = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
// The largest picture a mod may carry, as its bytes say it is: wider or taller
// than any stage, or more pixels than the stage's window decodes, and it is
// refused (a few kilobytes can say "30000 by 30000", gigabytes once drawn).
export const MOD_PICTURE_MOST_SIDE = 4096;
export const MOD_PICTURE_MOST_PIXELS = 4_000_000;
const bytesOf = (base64, most) => {
  try {
    // Whole groups of four characters only, so a cut never breaks the decoding.
    return atob(most ? base64.slice(0, Math.ceil(most / 3) * 4) : base64);
  } catch {
    return "";
  }
};
// The kind of picture its first bytes say, or "".
const pictureKindOf = (head) => {
  const at = (index) => head.charCodeAt(index);
  if (at(0) === 0x89 && head.slice(1, 4) === "PNG") return "png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "jpeg";
  if (head.slice(0, 4) === "GIF8") return "gif";
  if (head.slice(0, 4) === "RIFF" && head.slice(8, 12) === "WEBP") return "webp";
  return "";
};
// Its size, as its own bytes say: { width, height }, or null when they say none.
const pictureSizeOf = (kind, base64) => {
  const head = bytesOf(base64, 64);
  const at = (index) => head.charCodeAt(index);
  const be16 = (bytes, index) => (bytes.charCodeAt(index) << 8) | bytes.charCodeAt(index + 1);
  const le16 = (index) => at(index) | (at(index + 1) << 8);
  const le24 = (index) => at(index) | (at(index + 1) << 8) | (at(index + 2) << 16);
  if (kind === "png" && head.slice(12, 16) === "IHDR" && head.length >= 24) {
    return { width: ((at(16) << 24) | (at(17) << 16) | (at(18) << 8) | at(19)) >>> 0, height: ((at(20) << 24) | (at(21) << 16) | (at(22) << 8) | at(23)) >>> 0 };
  }
  if (kind === "gif" && head.length >= 10) return { width: le16(6), height: le16(8) };
  if (kind === "webp" && head.length >= 30) {
    const chunk = head.slice(12, 16);
    if (chunk === "VP8X") return { width: le24(24) + 1, height: le24(27) + 1 };
    if (chunk === "VP8L") {
      const bits = (at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24)) >>> 0;
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8 ") return { width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
    return null;
  }
  if (kind === "jpeg") {
    // The frame's header (a start-of-frame marker), wherever it stands.
    const bytes = bytesOf(base64, 0);
    let index = 2;
    while (index + 9 < bytes.length) {
      if (bytes.charCodeAt(index) !== 0xff) return null;
      const marker = bytes.charCodeAt(index + 1);
      if (marker === 0xff) {
        index += 1;
        continue;
      }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: be16(bytes, index + 7), height: be16(bytes, index + 5) };
      }
      if (marker === 0xd9 || marker === 0xda) return null;
      index += 2 + be16(bytes, index + 2);
    }
    return null;
  }
  return null;
};
// A picture a mod may carry: a raster data URL whose bytes are what it says,
// of a size a stage can draw, or "".
export const modPictureOf = (value) => {
  const text = String(value ?? "");
  if (text.length > MOD_LIMITS.picture) return "";
  const match = RASTER_DATA_URL.exec(text);
  if (!match || pictureKindOf(bytesOf(match[2], 24)) !== match[1]) return "";
  const size = pictureSizeOf(match[1], match[2]);
  if (!size || size.width < 1 || size.height < 1) return "";
  if (size.width > MOD_PICTURE_MOST_SIDE || size.height > MOD_PICTURE_MOST_SIDE || size.width * size.height > MOD_PICTURE_MOST_PIXELS) return "";
  return text;
};
const SOUND_DATA_URL = /^data:audio\/(mpeg|wav|ogg);base64,([A-Za-z0-9+/]+={0,2})$/;
// A sound a mod may carry: an MP3, WAV or Ogg data URL whose first bytes say so, or "".
export const modSoundOf = (value) => {
  const text = String(value ?? "");
  if (text.length > MOD_LIMITS.sound) return "";
  const match = SOUND_DATA_URL.exec(text);
  if (!match) return "";
  let head = "";
  try {
    head = atob(match[2].slice(0, 16));
  } catch {
    return "";
  }
  const kind = head.startsWith("ID3") || (head.charCodeAt(0) === 0xff && (head.charCodeAt(1) & 0xe0) === 0xe0) ? "mpeg"
    : head.startsWith("RIFF") && head.slice(8, 12) === "WAVE" ? "wav"
      : head.startsWith("OggS") ? "ogg" : "";
  return kind === match[1] ? text : "";
};
const finiteOr = (value, fallback, low, high) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
};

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
  else if (id.startsWith(SCENARIO_MOD_PREFIX)) problems.push(problem(["id"], "reserved-mod-id", id));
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

  // The mod's sprites on the game's screen: its own (each with its pictures and
  // its scripts), the game's buttons it changes (parts), and scripts of no sprite.
  let stage = null;
  let pictureChars = 0;
  const pictureAt = (value, path) => {
    const picture = modPictureOf(value);
    if (!picture) problems.push(problem(path, "bad-picture"));
    pictureChars += picture.length;
    return picture;
  };
  const costumesAt = (rows, path) => {
    const out = [];
    const names = new Set();
    if (list(rows).length > MOD_LIMITS.costumes) problems.push(problem(path, "too-many-costume"));
    list(rows).slice(0, MOD_LIMITS.costumes).forEach((row, index) => {
      const costumeName = clean(row?.name, MOD_LIMITS.partName);
      if (!isRecord(row) || !costumeName) return void problems.push(problem([...path, index], "bad-costume"));
      if (names.has(costumeName.toLowerCase())) return void problems.push(problem([...path, index, "name"], "duplicate-costume", costumeName));
      names.add(costumeName.toLowerCase());
      out.push({ name: costumeName, picture: pictureAt(row.picture, [...path, index, "picture"]) });
    });
    return out;
  };
  const soundsAt = (rows, path) => {
    const out = [];
    const names = new Set();
    if (list(rows).length > MOD_LIMITS.sounds) problems.push(problem(path, "bad-sound"));
    list(rows).slice(0, MOD_LIMITS.sounds).forEach((row, index) => {
      const soundName = clean(row?.name, MOD_LIMITS.partName);
      const sound = isRecord(row) ? modSoundOf(row.sound) : "";
      // Each said as it is: a sound with no name, two of one name, a file that is no sound.
      if (!soundName) return void problems.push(problem([...path, index, "name"], "bad-sound-name"));
      if (names.has(soundName.toLowerCase())) return void problems.push(problem([...path, index, "name"], "duplicate-sound", soundName));
      if (!sound) return void problems.push(problem([...path, index], "bad-sound"));
      names.add(soundName.toLowerCase());
      pictureChars += sound.length;
      out.push({ name: soundName, sound });
    });
    return out;
  };
  // A sprite's own scripts (kind "stage"), or none.
  const scriptsAt = (value, path) => {
    if (value === undefined || value === null) return null;
    // Scripts not written yet are no scripts.
    if (isRecord(value) && !list(value.scripts).length && !list(value.blocks).length) return null;
    const checked = checkProgram(value, { kind: "stage" });
    for (const found of checked.problems) problems.push({ ...found, path: [...path, ...found.path] });
    return checked.ok ? checked.program : null;
  };
  if (raw.stage !== undefined && raw.stage !== null) {
    if (!isRecord(raw.stage)) problems.push(problem(["stage"], "bad-stage"));
    else {
      const names = new Set(UI_PARTS.map((part) => part.name.toLowerCase()));
      const sprites = [];
      if (list(raw.stage.sprites).length > MOD_LIMITS.sprites) problems.push(problem(["stage", "sprites"], "too-many-sprite"));
      list(raw.stage.sprites).slice(0, MOD_LIMITS.sprites).forEach((row, index) => {
        const path = ["stage", "sprites", index];
        const spriteName = clean(row?.name, MOD_LIMITS.partName);
        if (!isRecord(row) || !spriteName) return void problems.push(problem(path, "bad-sprite"));
        // The scripts' own words (touching(sprite, "edge")): a sprite so named could never be touched.
        if (RESERVED_SPRITE_NAMES.has(spriteName.toLowerCase())) return void problems.push(problem([...path, "name"], "reserved-sprite-name", spriteName));
        if (names.has(spriteName.toLowerCase())) return void problems.push(problem([...path, "name"], "duplicate-sprite", spriteName));
        names.add(spriteName.toLowerCase());
        const costumes = costumesAt(row.costumes, [...path, "costumes"]);
        if (!costumes.length) problems.push(problem([...path, "costumes"], "no-costume", spriteName));
        const program = scriptsAt(row.program, [...path, "program"]);
        sprites.push({
          name: spriteName,
          anchor: ANCHORS.includes(row.anchor) ? row.anchor : "center",
          x: finiteOr(row.x, 0, -10000, 10000),
          y: finiteOr(row.y, 0, -10000, 10000),
          size: finiteOr(row.size, 100, 1, 1000),
          direction: normalDirection(row.direction ?? 90),
          shown: row.shown !== false,
          costumes,
          costume: finiteOr(Math.floor(Number(row.costume)), 1, 1, Math.max(1, costumes.length)),
          sounds: soundsAt(row.sounds, [...path, "sounds"]),
          // On the map in place of the screen: a latitude, a longitude and an altitude in kilometres, held to what they can be.
          ...(mapPlace(row.map) ? { map: mapPlace(row.map) } : {}),
          ...(program ? { program } : {}),
        });
      });
      // The game's own buttons this mod changes: moved from where the game puts them, re-dressed, reprogrammed.
      const parts = [];
      const partIds = new Set();
      list(raw.stage.parts).slice(0, UI_PARTS.length).forEach((row, index) => {
        const path = ["stage", "parts", index];
        const known = isRecord(row) ? uiPart(row.part) : null;
        if (!known || partIds.has(known.id)) return void problems.push(problem(path, "bad-part", row?.part));
        partIds.add(known.id);
        const program = scriptsAt(row.program, [...path, "program"]);
        const partPictures = costumesAt(row.costumes, [...path, "costumes"]);
        parts.push({
          part: known.id,
          name: known.name,
          x: finiteOr(row.x, 0, -10000, 10000),
          y: finiteOr(row.y, 0, -10000, 10000),
          size: finiteOr(row.size, 100, 1, 1000),
          direction: normalDirection(row.direction ?? 90),
          shown: row.shown !== false,
          costumes: partPictures,
          // Counted from 1 over the game's own look and then the mod's pictures.
          costume: finiteOr(Math.floor(Number(row.costume)), 1, 1, partPictures.length + 1),
          sounds: soundsAt(row.sounds, [...path, "sounds"]),
          ...(program ? { program } : {}),
        });
      });
      const stagePrograms = [];
      const stageIds = new Set();
      if (list(raw.stage.programs).length > MOD_LIMITS.stagePrograms) problems.push(problem(["stage", "programs"], "too-many-programs"));
      list(raw.stage.programs).slice(0, MOD_LIMITS.stagePrograms).forEach((entry, index) => {
        const path = ["stage", "programs", index];
        if (!isRecord(entry)) return void problems.push(problem(path, "bad-program"));
        const programId = typeof entry.id === "string" && SLUG.test(entry.id) ? entry.id : "";
        if (!programId || stageIds.has(programId)) return void problems.push(problem([...path, "id"], programId ? "duplicate-program" : "bad-program-id", entry.id));
        const program = scriptsAt(entry.program, [...path, "program"]);
        stageIds.add(programId);
        if (program) stagePrograms.push({ id: programId, name: clean(entry.name, MOD_LIMITS.programName) || programId, program });
      });
      if (pictureChars > MOD_LIMITS.pictures) problems.push(problem(["stage"], "pictures-too-large"));
      stage = { sprites, parts, programs: stagePrograms };
    }
  }

  try {
    if (JSON.stringify(raw).length > MOD_LIMITS.fileBytes) problems.push(problem([], "mod-too-large"));
  } catch {
    problems.push(problem([], "not-a-mod"));
  }

  const ok = problems.length === 0;
  return {
    ok,
    mod: ok ? { format: MOD_FORMAT, formatVersion: MOD_FORMAT_VERSION, id, name, version: modVersion, author, description, icon, programs, stats, aiRules, panels, ...(stage ? { stage } : {}) } : null,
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

// What a save keeps of each mod it uses (game.json `mods`): with its figures'
// names and bounds, so a shared game's every seat can show them (never its programs).
export const modSaveRecord = (mod) => ({
  id: mod.id,
  name: mod.name,
  version: mod.version,
  hash: modHash(mod),
  blocksGlobal: modWorldChanges(mod).blocksGlobal,
  ...(list(mod.stats).length ? { stats: modStatDefinitions(mod.stats) } : {}),
});

// A mod's figures as a screen names them: { id, name, initial, min?, max?, format? }, nothing else.
export const modStatDefinitions = (stats) => list(stats).filter(isRecord).slice(0, MOD_LIMITS.stats).map((stat) => ({
  id: String(stat.id ?? "").slice(0, 40),
  name: clean(stat.name, MOD_LIMITS.statName),
  initial: Number.isFinite(Number(stat.initial)) ? Number(stat.initial) : 0,
  ...(Number.isFinite(stat.min) ? { min: stat.min } : {}),
  ...(Number.isFinite(stat.max) ? { max: stat.max } : {}),
  ...(stat.format === "percent" ? { format: "percent" } : {}),
})).filter((stat) => KEY.test(stat.id) && stat.name);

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
