/*! Open Historia — flag library parity tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/web/flagStore.test.js
//
// The desktop library (server/flagStore.js) and the website's and Android
// app's (web/flagStore.js) must agree on what a flag is: the same data URL is
// kept by both or refused by both.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { installFakeIndexedDb } from "./fakeIndexedDb.js";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-flags-"));
process.env.OH_DATA_DIR = dataDir;
const fake = installFakeIndexedDb();
const desktop = await import("../../../server/flagStore.js");
const { handleFlags } = await import("./flagStore.js");
const { MAX_FLAG_BYTES } = await import("../../../server/flagValidation.js");

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const onDesktop = (dataUrl) => {
  try {
    desktop.createFlag({ name: "Test", dataUrl });
    return { kept: true };
  } catch (error) {
    return { kept: false, error: error.message };
  }
};
const onWeb = async (dataUrl) => {
  const response = await handleFlags({ method: "POST", segments: [], body: { name: "Test", dataUrl } });
  const body = await response.json();
  return response.status === 201 ? { kept: true } : { kept: false, error: body.error };
};

const cases = {
  "a small PNG": "data:image/png;base64,iVBORw0KGgo=",
  "an SVG": "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
  "a BMP": "data:image/bmp;base64,Qk0=",
  "not base64": "data:image/png,rawbytes",
  "not an image": "data:text/plain;base64,aGk=",
  "an oversized PNG": `data:image/png;base64,${"A".repeat((MAX_FLAG_BYTES / 3) * 4 + 4)}`,
};

for (const [name, dataUrl] of Object.entries(cases)) {
  test(`${name}: both builds give the same answer`, async () => {
    fake.clear();
    const web = await onWeb(dataUrl);
    assert.deepEqual(web, onDesktop(dataUrl));
  });
}

test("the web store refuses what the old prefix check let through", async () => {
  fake.clear();
  const result = await onWeb(cases["an oversized PNG"]);
  assert.equal(result.kept, false);
  assert.match(result.error, /too large/);
  assert.equal(fake.rows("open-historia-web", "flags").size, 0, "nothing was stored");
});

test("a flag named in another script has an id of its own, the same on both builds, as its English twin has", async () => {
  // Cut to a-z and 0-9, every flag named in Cyrillic or Chinese was "flag",
  // "flag-2", "flag-3"…, whichever came first.
  const idOn = async (name, byte) => {
    fake.clear();
    const dataUrl = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, byte]).toString("base64")}`;
    const web = await (await handleFlags({ method: "POST", segments: [], body: { name, dataUrl } })).json();
    const local = desktop.createFlag({ name, dataUrl });
    assert.equal(web.id, local.id.replace(/-\d+$/, ""), `${name}: one id on both builds`);
    return web.id;
  };
  assert.equal(await idOn("Holy Roman Empire", 11), "holy-roman-empire", "as it always was");
  for (const [first, second, byte] of [["Prussia", "Bavaria", 12], ["Пруссия", "Бавария", 14], ["普鲁士", "巴伐利亚", 16]]) {
    const one = await idOn(first, byte);
    const two = await idOn(second, byte + 1);
    assert.notEqual(one, two, first);
    assert.notEqual(one, "flag", first);
  }
});

test("both libraries keep an SVG flag only as the cleaner writes it, and refuse one it refuses", async () => {
  const raw = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  const svgOf = (value) => Buffer.from(value.slice(value.indexOf(",") + 1), "base64").toString("utf8");
  const hostile = raw('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><script>alert(1)</script><rect width="3" height="2" fill="#123456" onclick="x()"/></svg>');
  const clean = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="3" height="2" fill="#123456"/></svg>';
  assert.equal(svgOf(desktop.createFlag({ name: "Clean me", dataUrl: hostile }).dataUrl), clean);
  const response = await handleFlags({ method: "POST", segments: [], body: { name: "Clean me", dataUrl: hostile } });
  assert.equal(response.status, 201);
  assert.equal(svgOf((await response.json()).dataUrl), clean);
  let bomb = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600"><defs><rect id="a0" width="1" height="1"/>';
  for (let i = 1; i <= 30; i += 1) bomb += `<g id="a${i}"><use href="#a${i - 1}"/><use href="#a${i - 1}" x="1"/></g>`;
  bomb += '</defs><use href="#a30"/></svg>';
  assert.equal(onDesktop(raw(bomb)).kept, false);
  assert.equal((await onWeb(raw(bomb))).kept, false);
});
