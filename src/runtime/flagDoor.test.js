/*! Open Historia — the one door a flag is drawn through: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/flagDoor.test.js
//
// Needs a full install: polityFlags.js -> assets.js -> maplibre-gl.
//
// Round two of the flag review (2026-12-07), I1 and I2: three places drew or
// stored a flag as it was written (Rostra, Projects, the Workshop), and a flag
// that was a web address was fetched from wherever it pointed. Every flag now
// comes out of one door (flagDoor.js), and the last test here fails when a
// component reads a flag any other way.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

globalThis.fetch = async () => new Response("missing", { status: 404 });

const { drawableFlag, drawableFlags, isDrawableFlags, storableFlags } = await import("./flagDoor.js");
const { resolveChosenPolityFlag, resolvePolityFlag } = await import("./polityFlags.js");
const { bundledFlagUrl } = await import("./countryFlags.js");
const { svgFlagDataUrl, svgFromFlagValue } = await import("../../server/flagSvg.js");
const { mergePolityRoster } = await import("../Editor/polityRoster.js");

const SRC = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (file) => fs.readFileSync(path.join(SRC, file), "utf8").replace(/\r\n/g, "\n");
const NS = 'xmlns="http://www.w3.org/2000/svg"';
const PNG = "data:image/png;base64,iVBORw0KGgo=";

// The round-one bomb, and the two spellings round two got through with.
const chain = (id, ref) => {
  let s = `<svg ${NS} viewBox="0 0 900 600"><defs><rect id="${id(0)}" width="1" height="1"/>`;
  for (let i = 1; i <= 30; i += 1) s += `<g id="${id(i)}"><use href="#${ref(i - 1)}"/><use href="#${ref(i - 1)}" x="1"/></g>`;
  return `${s}</defs><use href="#a30"/></svg>`;
};
const BOMB = svgFlagDataUrl(chain((i) => `a${i}`, (i) => `a${i}`));
const BOMB_DEL = svgFlagDataUrl(chain((i) => `a${i}\u007F`, (i) => `a${i}`));
const BOMB_PERCENT = svgFlagDataUrl(chain((i) => `a${i}`, (i) => `%61${i}`));
const DIRTY = svgFlagDataUrl(`<svg ${NS} viewBox="0 0 3 2"><script>x()</script><rect width="3" height="2" onclick="x()"/></svg>`);
const CLEAN = svgFlagDataUrl(`<svg ${NS} viewBox="0 0 3 2"><rect width="3" height="2"/></svg>`);
const ADDRESSES = ["https://e.example/x.svg", "//e.example/x.svg", "http://127.0.0.1:8080/x.png", "file:///c:/x.svg", "blob:https://e.example/1", "javascript:alert(1)", "/flags/fr.svg"];

test("one value: a picture, a cleaned SVG or a built-in flag; nothing else is drawn", () => {
  assert.equal(drawableFlag(PNG), PNG);
  assert.equal(drawableFlag(DIRTY), CLEAN);
  assert.equal(drawableFlag("https://flagcdn.com/fr.svg"), "https://flagcdn.com/fr.svg");
  assert.equal(drawableFlag(BOMB), null);
  assert.equal(drawableFlag(BOMB_DEL), null, "round two C2: never handed out, cleaned or not");
  const percent = drawableFlag(BOMB_PERCENT);
  assert.equal(svgFromFlagValue(percent).split("href=").length - 1, 1, "round two C1: handed out without the references spelled %61 (the plain one at the end names a group of empty <use>)");
  for (const address of ADDRESSES) assert.equal(drawableFlag(address), null, address);
  for (const nothing of ["", null, undefined, 7, {}, "data:text/html,<p>x</p>"]) assert.equal(drawableFlag(nothing), null);
});

test("a map of flags holds only what may be drawn, and is the same map for the same flags", () => {
  const raw = { Estonia: PNG, Latvia: DIRTY, Lithuania: BOMB, Poland: "https://e.example/pl.svg", France: "https://flagcdn.com/fr.svg", Spain: "" };
  const shown = drawableFlags(raw);
  assert.deepEqual(shown, { Estonia: PNG, Latvia: CLEAN, France: "https://flagcdn.com/fr.svg" });
  assert.ok(Object.isFrozen(shown) && isDrawableFlags(shown) && !isDrawableFlags(raw));
  assert.equal(drawableFlags(raw), shown, "the same object for the same map");
  assert.equal(drawableFlags(shown), shown, "and for a map that came from the door");
  assert.deepEqual(drawableFlags(null), {});
  assert.ok(isDrawableFlags(drawableFlags(undefined)));
});

test("a document opened from a file keeps its flags only as the door keeps one", () => {
  const refused = [];
  const kept = storableFlags({ Estonia: PNG, Latvia: DIRTY, Lithuania: BOMB, Poland: "https://e.example/pl.svg", France: " https://flagcdn.com/fr.svg ", Spain: "", Italy: 7 }, refused);
  assert.deepEqual(kept, { Estonia: PNG, Latvia: CLEAN, France: "https://flagcdn.com/fr.svg" });
  assert.deepEqual(refused, ["Lithuania", "Poland"]);
});

test("a chosen flag the door refuses is still the answer: nothing falls back to the flag as written", () => {
  const world = { polityOverrides: { Estonia: { code: "Estonia", name: "Estonia", aliases: [], status: "active", flag: BOMB_DEL } } };
  for (const bad of [BOMB, BOMB_DEL, ...ADDRESSES]) {
    const custom = resolvePolityFlag({ polity: "Estonia", world, flags: { Estonia: bad } });
    assert.deepEqual([custom.imageUrl, custom.source], [null, "custom"], bad.slice(0, 40));
    assert.equal(resolveChosenPolityFlag({ polity: "Estonia", world, flags: { Estonia: bad } }).imageUrl, null);
  }
  // The flag on the polity's own record (an old save) goes through the door too.
  const legacy = resolvePolityFlag({ polity: "Estonia", world, flags: {} });
  assert.deepEqual([legacy.imageUrl, legacy.source], [null, "legacy-polity"]);
  assert.equal(resolvePolityFlag({ polity: "Estonia", world, flags: { Estonia: DIRTY } }).imageUrl, CLEAN);
});

test("a built-in flag is drawn from the game's own copy, and one that did not ship is not fetched", () => {
  assert.equal(bundledFlagUrl("https://flagcdn.com/fr.svg"), "/flags/fr.svg");
  assert.equal(bundledFlagUrl("https://flagcdn.com/us-ca.svg"), null, "the US states are not shipped");
  assert.equal(bundledFlagUrl("https://flagcdn.com/zz.svg", { raster: true }), null);
  assert.equal(bundledFlagUrl(PNG), PNG);
});

// I1c: a roster is a file from someone else.
test("a roster's flags are taken only as flags cross between players: pictures and built-in flags", () => {
  const rows = [
    { key: "Estonia", flag: PNG },
    { key: "Latvia", flag: CLEAN },
    { key: "Lithuania", flagUrl: "https://e.example/lt.svg" },
    { key: "France", flag: "https://flagcdn.com/fr.svg" },
    { key: "Spain", flag: BOMB_PERCENT },
  ];
  const { doc, summary } = mergePolityRoster({ polities: {}, flags: { Latvia: PNG } }, rows);
  assert.deepEqual(doc.flags, { Latvia: PNG, Estonia: PNG, France: "https://flagcdn.com/fr.svg" });
  assert.equal(summary.flags, 2);
  assert.equal(summary.flagsRefused, 3);
});

// --- the door is the only way ----------------------------------------------------------------

test("the game's flags, the Workshop's and the resolver all hand out what the door made", () => {
  assert.match(read("runtime/assets.js"), /export const getNationFlags = async[\s\S]{0,400}readJson\(JSON_URLS\.flags, \{ defaultValue: \{\}, force, clone: false \}\)\.then\(drawableFlags\)/);
  const hook = read("Editor/useMapDocument.js");
  assert.match(hook, /\n {4}flags: drawableFlags\(doc\.flags\),\n {4}setFlag,/, "what the Workshop's panels draw from");
  assert.match(hook, /\n {6}flags: storableFlags\(doc\.flags\),/, "a document as it is opened");
  assert.match(hook, /value = dataUrl \? flagValueForStorage\(dataUrl\) : dataUrl;/, "a flag as it is set");
  const resolver = read("runtime/polityFlags.js");
  assert.equal((resolver.match(/imageUrl: drawableFlag\(/g) || []).length, 2, "a chosen flag, and the one on a polity's record");
  assert.ok(!/imageUrl: (?:custom\.imageUrl|str\(record\.flag\))/.test(resolver));
  assert.match(read("Game/GameUI/other.jsx"), /setFlagCatalog\(drawableFlags\(event\.detail\.value\)\)/);
  // Rostra and Projects (I1a, I1b): the resolver's answer, nothing read beside it.
  const rostra = read("Game/GameUI/social.jsx");
  assert.match(rostra, /export const flagFor = \(country, customFlags\) => \{[\s\S]{0,200}return resolvedFlag\(name, customFlags\) \|\| \(getWorldStateSnapshot\(\) \? "" : flagImageUrlFromGid\(name\) \|\| ""\);/);
  const projects = read("Game/GameUI/projects.jsx");
  assert.match(projects, /return \(chosenOnly \? resolveChosenPolityFlag\(args\) : resolvePolityFlag\(args\)\)\.imageUrl \|\| "";/);
  assert.match(projects, /flagUrl=\{resolveOwnerFlagUrl\(ownerKey, ownerFlags, mine && playerLandless\)\}/);
});

// Every place a component could get a flag without the door: the game's flags file read
// directly, or the flag written on a record (a polity's, a roster row's, a faction's). A line
// listed here was looked at and does not draw what it reads. Anything else fails: get the flag
// from resolvePolityFlag, getNationFlags, the Workshop's `flags`, or drawableFlag.
const ALLOWED = {
  // A new faction's or group's flag, written through flagValueForStorage.
  "Game/GameUI/libraryBar.jsx": [
    "if (faction.flag) {",
    "const flags = await readJson(JSON_URLS.flags, { defaultValue: {}, force: true });",
    "await writeJson(JSON_URLS.flags, { ...flags, [name]: flagValueForStorage(faction.flag) }, { pretty: true });",
    "if (group.flag) {",
    "const flags = await readJson(JSON_URLS.flags, { defaultValue: {}, force: true });",
    "await writeJson(JSON_URLS.flags, { ...flags, [key]: flagValueForStorage(group.flag) }, { pretty: true });",
  ],
  // Which document changed (the value it carries goes through drawableFlags, pinned above).
  "Game/GameUI/other.jsx": ["if (event?.detail?.url === JSON_URLS.flags && event?.detail?.value) {"],
  // A signature of what changed, so the map repaints; the flag itself comes from the resolver.
  "Game/Map/Units.jsx": ['polity?.flag || "",'],
  // Counting a roster's rows, and building them: mergePolityRoster takes only pictures.
  "Editor/PolitiesPanel.jsx": ["const incomingFlags = rows.filter((row) => clean(row.flag || row.flagUrl || row.flag_url || row.flagDataUrl)).length;"],
  // The Workshop's new-country form (beta's Map Editor V2): whether a flag is chosen, the chosen
  // value handed on to be stored, and one <img> given bundledFlagUrl of it, which is the door.
  "Editor/CountryCreationForm.jsx": ["draft.note.trim() || draft.population.trim() || draft.military || draft.color || draft.flag ||", "{draft.flag ? <img src={bundledFlagUrl(draft.flag)} alt=\"Selected polity flag\"", "<span style={hint}>{draft.flag ? \"Flag chosen\" : \"No custom flag selected\"}</span>", "name: draft.name.trim(), flag: draft.flag,", "{draft.flag && <button type=\"button\" style={pillButton(false)} onClick={() => patch(\"flag\", null)}>Clear</button>}", "<SummaryRow title=\"Starting flag\" value={draft.flag ? \"Chosen\" : \"Not set\"} />"],
  // The flag picker is told the draft's current flag, which it shows through the door.
  "Editor/MapEditor.jsx": ["currentFlag={flagPickerFor?.kind === \"country-draft\" ? flagPickerFor.flag : flagPickerFor ? d.flags?.[flagPickerFor] : null}"],
  "Editor/ProvinceImportPanel.jsx": ["record.flag ??", "flag: row.flag || null,", "flags: rows.filter((row) => row.flag).length,"],
};
// A ".flag" read off a value; never one inside a quoted name (a part of the game's screen such as
// data-oh-part="country.flag": a closing quote after it says it is text).
const RAW_READ = /\bJSON_URLS\.flags\b|(?:\?\.|\]\.|\b[A-Za-z_$][\w$]*\.)flag\b(?![\w$(:"])|\bdoc\.flags\b/;

test("a flag read off a value is found; the name of the flag's part of the screen is not a read", () => {
  for (const read of ["<img src={country.flag} />", "polity?.flag || \"\"", "rows[0].flag", "const f = data.flag;", "{ value: entry.flag }"]) assert.ok(RAW_READ.test(read), read);
  for (const name of ['<div data-oh-part="country.flag">', '<button data-oh-part="countryCard.flag" type="button">', "partRect(\"countryCard.flag\")"]) assert.equal(RAW_READ.test(name), false, name);
});

const components = (dir, out = []) => {
  for (const entry of fs.readdirSync(path.join(SRC, dir), { withFileTypes: true })) {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) components(file, out);
    else if (entry.name.endsWith(".jsx")) out.push(file);
  }
  return out;
};

test("no component reads a flag as it was written: only the door hands one out", () => {
  const found = [];
  const seen = new Map();
  for (const file of ["Game", "Editor", "multiplayer", "runtime", "account"].filter((dir) => fs.existsSync(path.join(SRC, dir))).flatMap((dir) => components(dir))) {
    read(file).split(/\r?\n/).forEach((line, index) => {
      const text = line.trim();
      if (text.startsWith("//") || text.startsWith("*") || !RAW_READ.test(text)) return;
      const allowed = ALLOWED[file] || [];
      const used = seen.get(file) || [];
      const at = allowed.findIndex((entry, i) => entry === text && !used.includes(i));
      if (at === -1) found.push(`src/${file}:${index + 1}: ${text.slice(0, 140)}`);
      else seen.set(file, [...used, at]);
    });
  }
  assert.deepEqual(found, [], "a component reads a flag without the door (resolvePolityFlag, getNationFlags, the Workshop's flags, drawableFlag):\n" + found.join("\n"));
  for (const [file, allowed] of Object.entries(ALLOWED)) {
    assert.equal((seen.get(file) || []).length, allowed.length, `${file}: a line listed as looked at is gone; take it off the list`);
  }
});
