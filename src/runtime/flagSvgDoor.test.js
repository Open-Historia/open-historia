/*! Open Historia — a flag set on a country, and a shared game's host setting a guest's: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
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

test("the host sets a guest's flag through the same door: a hostile SVG is cleaned, a bomb refused", async () => {
  // engineMain.js applies a guest's "flag" request with setPolityFlag (the native app's engine
  // hosts through it too, native/sidecar/engine.js), outside any shared-game bridge: what a guest
  // sends is written here, so it must be cleaned here.
  const fs = await import("node:fs");
  const host = fs.readFileSync(new URL("../multiplayer/host/engineMain.js", import.meta.url), "utf8");
  assert.match(host, /await setPolityFlag\(\{ polity: country, world: docs\.world, dataUrl: image, fence \}\)/);
  await withStore({}, async (writes) => {
    const hostile = String.raw`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><script>alert(1)</script><rect width="3" height="2" fill="\75 rl(https://evil.example/x)" style="mask:image-set('https://evil.example/m.png' 1x)"/></svg>`;
    const sent = `data:image/svg+xml;base64,${Buffer.from(hostile).toString("base64")}`;
    const next = await setPolityFlag({ polity: "Ruritania", world, dataUrl: sent });
    assert.equal(svgFromFlagValue(next.Ruritania), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2"/></svg>');
    // Spelled so an old check missed it ("image/svg+xml ;base64"): cleaned all the same.
    const spaced = `data:image/svg+xml ;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>').toString("base64")}`;
    assert.equal(svgFromFlagValue((await setPolityFlag({ polity: "Ruritania", world, dataUrl: spaced })).Ruritania), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    let bomb = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600"><defs><rect id="a0" width="1" height="1"/>';
    for (let i = 1; i <= 30; i += 1) bomb += `<g id="a${i}"><use href="#a${i - 1}"/><use href="#a${i - 1}" x="1"/></g>`;
    bomb += '</defs><use href="#a30"/></svg>';
    const before = writes.length;
    await assert.rejects(setPolityFlag({ polity: "Ruritania", world, dataUrl: svgFlagDataUrl(bomb) }), /too many copies/);
    assert.equal(writes.length, before, "nothing written");
    // And a flag already stored uncleaned (an old save) is drawn cleaned, or not at all.
    assert.equal(resolvePolityFlag({ polity: { name: "Ruritania" }, world, flags: { Ruritania: svgFlagDataUrl(bomb) } }).imageUrl, null);
  });
});
