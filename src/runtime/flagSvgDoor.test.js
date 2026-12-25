/*! Open Historia — a flag made in the flag creator, set on a country: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Needs node_modules: polityFlags.js reaches assets.js, which imports maplibre-gl.
// Run: node --test src/runtime/flagSvgDoor.test.js
//
// setPolityFlag is the one door for a country's flag: an SVG flag is cleaned
// there (server/flagSvg.js), whoever sets it. Older saves (flagcdn addresses,
// PNG uploads, flags on polity records) are read as they always were.

import assert from "node:assert/strict";
import test from "node:test";

import { JSON_URLS } from "./assets.js";
import { resolvePolityFlag, setPolityFlag } from "./polityFlags.js";
import { designedFlagSvg, svgFlagDataUrl, svgFromFlagValue } from "../../server/flagSvg.js";

const world = {
  polityOverrides: {
    Ruritania: { code: "Ruritania", name: "Ruritania", aliases: [], status: "active" },
    Borduria: { code: "Borduria", name: "Borduria", aliases: [], status: "active", flag: "https://flagcdn.com/hu.svg" },
  },
};

const withStore = async (initial, run) => {
  const original = globalThis.fetch;
  let stored = initial;
  const writes = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url) !== JSON_URLS.flags) throw new Error(`unexpected request to ${url}`);
    if (String(init.method || "GET").toUpperCase() === "PUT") {
      stored = JSON.parse(init.body);
      writes.push(stored);
      return new Response(init.body, { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify(stored), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    return await run(writes);
  } finally {
    globalThis.fetch = original;
  }
};

const DESIGN = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600" viewBox="0 0 900 600"><metadata id="oh-flag">{"format":"oh-flag"}</metadata><path d="M0 0L900 0L900 600L0 600Z" fill="#1f6b45"/></svg>';

test("applying a designed flag sets it on the country, where every flag view reads it", async () => {
  await withStore({ Borduria: "data:image/png;base64,BBBB" }, async (writes) => {
    const value = svgFlagDataUrl(DESIGN);
    const next = await setPolityFlag({ polity: "Ruritania", world, dataUrl: value });
    assert.equal(writes.length, 1);
    assert.equal(next.Borduria, "data:image/png;base64,BBBB", "the other flags are kept");
    assert.equal(svgFromFlagValue(next.Ruritania), DESIGN);
    const shown = resolvePolityFlag({ polity: { name: "Ruritania" }, world, flags: next });
    assert.equal(shown.source, "custom");
    assert.equal(shown.imageUrl, next.Ruritania);
    assert.equal(designedFlagSvg(shown.imageUrl), DESIGN, "the flag menu offers Edit this flag");
  });
});

test("an SVG flag is cleaned at the door, whoever sends it", async () => {
  await withStore({}, async () => {
    const hostile = svgFlagDataUrl('<svg xmlns="http://www.w3.org/2000/svg" onload="steal()"><script>steal()</script><rect width="3" height="2" fill="url(https://evil.example/p)"/><image href="https://evil.example/x.png"/><rect width="1" height="1" fill="#fff"/></svg>');
    const next = await setPolityFlag({ polity: "Ruritania", world, dataUrl: hostile });
    assert.equal(svgFromFlagValue(next.Ruritania), '<svg xmlns="http://www.w3.org/2000/svg"><rect width="3" height="2"/><image/><rect width="1" height="1" fill="#fff"/></svg>');
    assert.equal(designedFlagSvg(next.Ruritania), null, "not a design: no Edit this flag");
  });
});

test("an SVG that cannot be used changes nothing", async () => {
  await withStore({ Ruritania: "data:image/png;base64,AAAA" }, async (writes) => {
    await assert.rejects(setPolityFlag({ polity: "Ruritania", world, dataUrl: svgFlagDataUrl('<!DOCTYPE svg [<!ENTITY x "x">]><svg/>') }), /cannot be used/);
    await assert.rejects(setPolityFlag({ polity: "Ruritania", world, dataUrl: svgFlagDataUrl(`<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0${" L1 1".repeat(60000)}"/></svg>`) }), /too large/);
    assert.deepEqual(writes, []);
  });
});

test("old saves read as before: flagcdn addresses, PNG uploads and a polity record's own flag", async () => {
  const old = { Ruritania: "https://flagcdn.com/fr.svg", Graustark: "data:image/png;base64,iVBORw0KGgo=" };
  assert.equal(resolvePolityFlag({ polity: { name: "Ruritania" }, world, flags: old }).imageUrl, "https://flagcdn.com/fr.svg");
  assert.equal(resolvePolityFlag({ polity: { name: "Borduria" }, world, flags: old }).imageUrl, "https://flagcdn.com/hu.svg");
  for (const value of Object.values(old)) assert.equal(designedFlagSvg(value), null);
  await withStore(old, async () => {
    const next = await setPolityFlag({ polity: "Borduria", world, dataUrl: "data:image/png;base64,CCCC" });
    assert.equal(next.Ruritania, "https://flagcdn.com/fr.svg");
    assert.equal(next.Graustark, "data:image/png;base64,iVBORw0KGgo=");
    assert.equal(next.Borduria, "data:image/png;base64,CCCC");
  });
});

test("the Workshop's flag door cleans SVG flags the same way, and its picker says when one cannot be used", async () => {
  const fs = await import("node:fs");
  const doc = fs.readFileSync(new URL("../Editor/useMapDocument.js", import.meta.url), "utf8");
  assert.match(doc, /value = dataUrl \? flagValueForStorage\(dataUrl\) : dataUrl;/);
  const picker = fs.readFileSync(new URL("../Editor/FlagPicker.jsx", import.meta.url), "utf8");
  assert.match(picker, /if \(dataUrlOrUrl\) flagValueForStorage\(dataUrlOrUrl\);/);
});
