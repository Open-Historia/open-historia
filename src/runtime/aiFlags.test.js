/*! Open Historia — the flags the AI changes and designs: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/aiFlags.test.js
//
// A country's flag changed by the time skip's answer (aiFlags.js): an SVG the
// AI wrote made into a flag the creator can edit, through the creator's own
// import and the game's cleaner (the shipped WebAssembly, as the game runs
// it); a flag switched to another by name; a bad SVG dropped while the rest of
// the answer stands; and the fields as the skip's function offers them.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { initSync, FlagEditor, catalog } from "../Editor/FlagCreator/wasm/flagcraft.js";
import { designOfSvg } from "../Editor/FlagCreator/flagcraft.js";
import { designedFlagSvg, isSvgFlagValue, sanitizeFlagSvg, svgFlagDataUrl, svgFromFlagValue } from "../../server/flagSvg.js";
import { flagCatalog, flagNamed, savedFlagNames, takeFlagWork, withAiFlags } from "./aiFlags.js";
import { normalizeEvents } from "./gameState.js";
import { GAME_MASTER_SCHEMA, GAMEPLAY_TOOLS } from "../Game/AI/gameplaySchemas.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
initSync({ module: fs.readFileSync(path.join(HERE, "../Editor/FlagCreator/wasm/flagcraft_bg.wasm")) });
const CORE = { FlagEditor, catalog: JSON.parse(catalog()) };
const noFonts = async () => false;
const design = (svg) => designOfSvg(svg, { core: CORE, fonts: noFonts });

const TRICOLOUR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600">
  <rect width="300" height="600" fill="#1f6b45"/>
  <rect x="300" width="300" height="600" fill="#ffffff"/>
  <rect x="600" width="300" height="600" fill="#b3262e"/>
  <circle cx="450" cy="300" r="90" fill="#e3b23c"/>
</svg>`;

const layersOf = (svg) => {
  const editor = FlagEditor.open(svg);
  try {
    return JSON.parse(editor.state()).state.doc.layers;
  } finally {
    editor.free?.();
  }
};

test("an SVG the AI wrote becomes a flag the creator opens, shape by shape", async () => {
  const made = await design(TRICOLOUR);
  assert.equal(sanitizeFlagSvg(made).ok, true);
  assert.ok(designedFlagSvg(svgFlagDataUrl(made)), "it carries its design, so the creator opens it as layers");
  const layers = layersOf(made);
  assert.ok(layers.length >= 4, `the three bands and the disc are layers of their own: ${layers.length}`);
  assert.ok(made.includes("#1f6b45") || made.toLowerCase().includes("1f6b45"));
});

test("what the cleaner refuses never reaches the flag: scripts, handlers, links and outside pictures", async () => {
  const hostile = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 900 600" onload="alert(1)">
    <script>alert(2)</script>
    <rect width="900" height="600" fill="#203a8f" onclick="alert(3)"/>
    <image href="https://example.com/x.png" width="10" height="10"/>
    <a href="javascript:alert(4)"><circle cx="450" cy="300" r="100" fill="#ffffff"/></a>
    <rect width="10" height="10" style="fill:url(https://example.com/#x)"/>
    <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>
  </svg>`;
  const made = await design(hostile);
  for (const banned of ["script", "onload", "onclick", "example.com", "javascript", "foreignObject", "alert"]) {
    assert.equal(made.toLowerCase().includes(banned.toLowerCase()), false, `${banned} is gone`);
  }
  assert.ok(designedFlagSvg(svgFlagDataUrl(made)));
});

test("an SVG that cannot be a flag is refused, saying why", async () => {
  await assert.rejects(design(""), /empty/);
  await assert.rejects(design("not an svg at all"));
  await assert.rejects(design(`<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2"/></svg>`));
  await assert.rejects(design(`<svg xmlns="http://www.w3.org/2000/svg">${"<rect width=\"3\" height=\"2\"/>".repeat(60000)}</svg>`), /larger than/);
});

const event = (id, polityChanges) => ({ id, title: id, impacts: { polityChanges } });

test("the answer's flags become work, and the stored events keep no SVG", async () => {
  const logged = [];
  const { events, work } = await takeFlagWork([
    event("e1", [{ operation: "rename", code: "Kingdom of Italy", name: "Italian Republic", flagSvg: TRICOLOUR }]),
    event("e2", [{ operation: "update", code: "Ruritania", flagOf: "France", note: "union" }]),
    event("e3", [{ operation: "update", code: "Freedonia", tags: ["republic"] }]),
  ], { design, log: (line) => logged.push(line) });
  assert.equal(logged.length, 0);
  assert.equal(work.length, 2);
  assert.equal(work[0].polity, "Italian Republic", "a rename's flag goes on the new name");
  assert.ok(isSvgFlagValue(work[0].design) && designedFlagSvg(work[0].design));
  assert.deepEqual(work[1], { polity: "Ruritania", flagOf: "France", design: "", eventId: "e2" });
  assert.equal(JSON.stringify(events).includes("<svg"), false, "no SVG is stored with the events");
  assert.equal(events[0].impacts.polityChanges[0].flagDesigned, true);
  assert.equal(events[0].impacts.polityChanges[0].name, "Italian Republic");
  assert.equal(events[1].impacts.polityChanges[0].flagOf, "France");
  assert.equal(events[1].impacts.polityChanges[0].note, "union");
  assert.deepEqual(events[2].impacts.polityChanges[0], { operation: "update", code: "Freedonia", tags: ["republic"] });
});

test("a bad SVG is dropped with a log line, and the rest of the answer stands", async () => {
  const logged = [];
  const { events, work } = await takeFlagWork([
    event("e1", [
      { operation: "update", code: "Ruritania", flagSvg: "<svg><broken", reputation: 40 },
      { operation: "update", code: "Freedonia", flagSvg: TRICOLOUR },
    ]),
    event("e2", [{ operation: "update", code: "Syldavia", flagSvg: "<nonsense/>", flagOf: "Germany" }]),
  ], { design, log: (line) => logged.push(line) });
  assert.equal(logged.length, 2);
  assert.match(logged[0], /^\[flags\] the flag designed for Ruritania was dropped: /);
  assert.deepEqual(events[0].impacts.polityChanges[0], { operation: "update", code: "Ruritania", reputation: 40 });
  assert.equal(events[0].impacts.polityChanges[1].flagDesigned, true);
  assert.deepEqual(work.map((item) => [item.polity, item.flagOf, Boolean(item.design)]), [
    ["Freedonia", "", true],
    // A design that cannot be used falls back to the flag it also named.
    ["Syldavia", "Germany", false],
  ]);
});

const WORLD = {
  polityOverrides: {
    "Kingdom of Italy": { name: "Kingdom of Italy" },
    Ruritania: { name: "Ruritania" },
    Freedonia: { name: "Freedonia" },
  },
};
const RURITANIAN = "data:image/png;base64,UlVSSVRBTklB";

test("a flag switched by name: a country's as it flies here, a built-in one, or a saved one", () => {
  const saved = [{ name: "Old Banner", dataUrl: "data:image/png;base64,QkFOTkVS" }, { name: "France", dataUrl: "data:image/png;base64,RlI=" }];
  const flags = { Ruritania: RURITANIAN };
  const catalog = flagCatalog({ world: WORLD, flags, saved });
  assert.equal(flagNamed("Ruritania", catalog), RURITANIAN);
  assert.equal(flagNamed("France", catalog), "https://flagcdn.com/fr.svg");
  assert.equal(flagNamed("old banner", catalog), "data:image/png;base64,QkFOTkVS");
  assert.equal(flagNamed("France (saved flag)", catalog), "data:image/png;base64,RlI=", "a saved flag named like a country is told apart");
  assert.equal(flagNamed("Nowhere At All", catalog), "");
  assert.equal(flagNamed("Freedonia", catalog), "", "a country with no flag is no flag to name");

  const logged = [];
  const out = withAiFlags({
    flags,
    world: WORLD,
    saved,
    log: (line) => logged.push(line),
    work: [
      { polity: "Freedonia", flagOf: "Ruritania", design: "" },
      { polity: "Kingdom of Italy", flagOf: "Old Banner", design: "" },
      { polity: "Ruritania", flagOf: "Nowhere At All", design: "" },
    ],
  });
  assert.equal(out.flags.Freedonia, RURITANIAN);
  assert.equal(out.flags["Kingdom of Italy"], "data:image/png;base64,QkFOTkVS");
  assert.equal(out.flags.Ruritania, RURITANIAN, "a name that is no flag changes nothing");
  assert.deepEqual(out.dropped, [{ polity: "Ruritania", why: "no flag is called Nowhere At All" }]);
  assert.equal(logged.length, 1);
  assert.deepEqual(flags, { Ruritania: RURITANIAN }, "the flags given are not changed in place");
});

test("a name is read as the answer saw it: a country renamed in the same turn still names its old flag", () => {
  const renamed = { polityOverrides: { "Italian Republic": { name: "Italian Republic", aliases: ["Kingdom of Italy"] }, Freedonia: { name: "Freedonia" } } };
  const out = withAiFlags({
    flags: { "Italian Republic": RURITANIAN },
    world: renamed,
    seen: { world: { polityOverrides: { "Kingdom of Italy": { name: "Kingdom of Italy" }, Freedonia: { name: "Freedonia" } } }, flags: { "Kingdom of Italy": RURITANIAN } },
    work: [{ polity: "Freedonia", flagOf: "Kingdom of Italy", design: "" }],
    log: () => {},
  });
  assert.equal(out.flags.Freedonia, RURITANIAN);
});

test("a designed flag is set as the country's, cleaned and editable", async () => {
  const { work } = await takeFlagWork([event("e1", [{ operation: "update", code: "Freedonia", flagSvg: TRICOLOUR }])], { design });
  const out = withAiFlags({ flags: {}, world: WORLD, work, log: () => {} });
  assert.deepEqual(out.applied, [{ polity: "Freedonia", flagOf: "", designed: true }]);
  const svg = designedFlagSvg(out.flags.Freedonia);
  assert.ok(svg, "the creator offers Edit this flag for it");
  assert.ok(layersOf(svgFromFlagValue(out.flags.Freedonia)).length >= 4);
});

test("the saved flags a prompt without the lookup names: as flagOf takes them, capped", () => {
  const catalog = flagCatalog({ world: WORLD, saved: [{ name: "A", dataUrl: "data:image/png;base64,QQ==" }, { name: "Ruritania", dataUrl: "data:image/png;base64,Ug==" }, { name: " ", dataUrl: "x" }], flags: { Ruritania: RURITANIAN } });
  assert.deepEqual(savedFlagNames(catalog), ["A", "Ruritania (saved flag)"]);
  const many = flagCatalog({ world: {}, saved: Array.from({ length: 90 }, (_, i) => ({ name: `F${i}`, dataUrl: "data:image/png;base64,QQ==" })) });
  assert.equal(savedFlagNames(many).length, 40);
});

test("the polity change offers its flag last, in the skip and the Game Master's command", () => {
  for (const schema of [GAMEPLAY_TOOLS.jumpForward.schema, GAME_MASTER_SCHEMA]) {
    const keys = Object.keys(schema.properties.events.items.properties.impacts.properties.polityChanges.items.properties);
    assert.deepEqual(keys.slice(-2), ["flagOf", "flagSvg"]);
  }
});

test("a stored event keeps the flag a change named, and that one was designed", () => {
  const [stored] = normalizeEvents([{
    id: "e1", date: "1946-06-02", title: "Republic", description: "Italy votes for a republic.",
    impacts: { polityChanges: [{ operation: "update", code: "Freedonia", flagOf: "France", flagDesigned: true }] },
  }]);
  const change = stored.impacts.polityChanges[0];
  assert.equal(change.flagOf, "France");
  assert.equal(change.flagDesigned, true);
});
