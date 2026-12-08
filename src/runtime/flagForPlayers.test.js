/*! Open Historia — a flag as it crosses between players: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Needs node_modules: polityFlags.js reaches assets.js, which imports maplibre-gl.
// Run: node --test src/runtime/flagForPlayers.test.js
//
// Nothing another player sent is drawn as SVG (the owner, 2026-12-03 and
// 2026-12-07; round two of the flag review). A flag crosses between the
// players of a shared game as a picture or a built-in flag's address:
//
//   guest -> host   the "flag" request carries a picture; the host's check
//                   refuses SVG (an older build's);
//   host -> guests  the flags of a view are pictures and built-in flags;
//   on receipt      a page keeps only pictures and built-in flags from a view;
//   a roster        imported into the Workshop is a file from someone else.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

globalThis.fetch = async () => new Response("missing", { status: 404 });

const { installRemoteRuntime, startRemoteRuntime, stopRemoteRuntime } = await import("../multiplayer/client/remoteRuntime.js");
installRemoteRuntime({ target: globalThis, waitMs: 200 });
const { setSharedRequester } = await import("../multiplayer/client/sharedGameBridge.js");
const { JSON_URLS } = await import("./assets.js");
const { resolvePolityFlag, setPolityFlag } = await import("./polityFlags.js");
const { flagForPlayers, flagsForPlayers } = await import("./flagPicture.js");
const { FLAG_IMAGE_MAX, PLAYER_REQUESTS, VIEW_KEYS } = await import("../multiplayer/game/messages.js");
const { validate } = await import("../multiplayer/protocol/validate.js");
const { digestText } = await import("../multiplayer/protocol/digest.js");
const { FLAG_FOR_PLAYERS_MAX_CHARS, isFlagForPlayers, svgFlagDataUrl } = await import("../../server/flagSvg.js");
const { mergePolityRoster } = await import("../Editor/polityRoster.js");

const world = { polityOverrides: { Estonia: { code: "Estonia", name: "Estonia", aliases: [], status: "active" } } };
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const NS = 'xmlns="http://www.w3.org/2000/svg"';
const MINE = svgFlagDataUrl(`<svg ${NS} viewBox="0 0 3 2"><rect width="3" height="2" fill="#ce1126"/></svg>`);

test("guest to host: an SVG flag goes as the PNG drawn of it, and not at all where nothing can draw one", async () => {
  const asked = [];
  startRemoteRuntime({ publish: () => {}, urlFor: (key) => JSON_URLS[key] || "", onWrite: ({ wanted }) => wanted });
  setSharedRequester(async (t, fields) => {
    asked.push({ t, fields });
    return { ok: true, error: "" };
  });
  try {
    // The app's engine runs where nothing draws: the SVG is not sent in any form.
    await assert.rejects(setPolityFlag({ polity: "Estonia", world, dataUrl: MINE }), /could not be made into a picture/);
    assert.equal(asked.length, 0, "nothing was asked of the host");
    // With a way to draw one, the picture is what is sent.
    const drawn = [];
    const held = await setPolityFlag({ polity: "Estonia", world, dataUrl: `${MINE}`, draw: async (svg, width) => { drawn.push({ svg, width }); return PNG; } });
    assert.deepEqual(asked.map((a) => [a.t, a.fields.country, a.fields.image]), [["flag", "Estonia", PNG]]);
    assert.equal(drawn.length, 1);
    assert.ok(drawn[0].svg.startsWith("<svg xmlns=") && drawn[0].width === 640, "drawn from the flag as the cleaner wrote it");
    assert.equal(held.Estonia, PNG);
    // A picture, and no flag at all, go as they are.
    await setPolityFlag({ polity: "Estonia", world, dataUrl: "data:image/jpeg;base64,/9j/" });
    await setPolityFlag({ polity: "Estonia", world, dataUrl: "" });
    assert.deepEqual(asked.slice(1).map((a) => a.fields.image), ["data:image/jpeg;base64,/9j/", ""]);
  } finally {
    setSharedRequester(null);
    stopRemoteRuntime();
  }
});

test("the host's check refuses an SVG flag (an older build's), whatever its spelling", () => {
  const ask = (image) => validate(PLAYER_REQUESTS.flag, { t: "flag", id: "0123456789abcdef", country: "Estonia", image }).ok;
  for (const image of ["", PNG, "data:image/jpeg;base64,/9j/", "data:image/webp;base64,UklG", "data:image/gif;base64,R0lG"]) assert.equal(ask(image), true, image);
  for (const image of [MINE, MINE.replace("image/svg+xml", "IMAGE/SVG+XML"), "data:image/svg+xml,%3Csvg/%3E", "https://e.example/x.png", "data:text/html;base64,PHA+"]) {
    assert.equal(ask(image), false, image.slice(0, 40));
  }
  assert.equal(FLAG_IMAGE_MAX, FLAG_FOR_PLAYERS_MAX_CHARS);
});

test("host to guests: the flags of a view are pictures and built-in flags, never SVG", async () => {
  const flags = { Estonia: MINE, Latvia: PNG, Lithuania: "https://flagcdn.com/lt.svg", Poland: "https://e.example/pl.svg", Finland: "data:text/html,x" };
  // Where nothing draws, the host's own SVG flag is left out of the view.
  assert.deepEqual(await flagsForPlayers(flags), { Latvia: PNG, Lithuania: "https://flagcdn.com/lt.svg" });
  // Where something does, it goes as the picture.
  const sent = await flagsForPlayers(flags, { draw: async () => PNG });
  assert.deepEqual(sent, { Estonia: PNG, Latvia: PNG, Lithuania: "https://flagcdn.com/lt.svg" });
  assert.ok(Object.values(sent).every(isFlagForPlayers));
  // A drawing that hands back anything but a picture is not sent, and a bomb is never drawn.
  assert.equal(await flagForPlayers(svgFlagDataUrl(`<svg ${NS}><rect width="2"/></svg>`), { draw: async (svg) => svgFlagDataUrl(svg) }), null);
  let bomb = `<svg ${NS}><defs><rect id="a0"/>`;
  for (let i = 1; i <= 30; i += 1) bomb += `<g id="a${i}\u007F"><use href="#a${i - 1}"/><use href="#a${i - 1}"/></g>`;
  let asked = 0;
  assert.equal(await flagForPlayers(svgFlagDataUrl(`${bomb}</defs><use href="#a30"/></svg>`), { draw: async () => { asked += 1; return PNG; } }), null);
  assert.equal(asked, 0);
  const host = fs.readFileSync(fileURLToPath(new URL("../multiplayer/host/engineMain.js", import.meta.url)), "utf8");
  assert.match(host, /flags: await flagsForPlayers\(flags\),/, "the host's views are built from them");
});

test("on receipt: a page keeps only pictures and built-in flags from the host's view", () => {
  const published = [];
  const runtime = startRemoteRuntime({ publish: (entries) => published.push(...entries), urlFor: (key) => `/api/runtime/json/${key}?v=token` });
  try {
    const state = {
      world: {}, game: { country: "Estonia" }, events: [], chat: [], actions: [],
      flags: { Estonia: PNG, Latvia: MINE, Lithuania: "https://flagcdn.com/lt.svg", Poland: "https://e.example/pl.svg", Finland: "data:image/svg+xml,%3Csvg/%3E" },
    };
    const docs = Object.fromEntries(VIEW_KEYS.map((key) => [key, state[key] ?? null]));
    const view = { epoch: "e1", rev: 1, base: 0, docs, sums: Object.fromEntries(VIEW_KEYS.map((key) => [key, digestText(JSON.stringify(docs[key]))])) };
    assert.deepEqual(runtime.apply(view), { ok: true }, "the view adds up as the host sent it");
    assert.deepEqual(published.find((entry) => entry.url.includes("/flags"))?.value, { Estonia: PNG, Lithuania: "https://flagcdn.com/lt.svg" });
  } finally {
    stopRemoteRuntime();
  }
});

test("a flag that is an address is drawn only when it is a built-in flag's", () => {
  for (const bad of ["https://e.example/x.svg", "//e.example/x.svg", "file:///c:/x.svg", "javascript:alert(1)"]) {
    const custom = resolvePolityFlag({ polity: "Estonia", world, flags: { Estonia: bad } });
    assert.deepEqual([custom.imageUrl, custom.source], [null, "custom"], bad);
  }
  assert.equal(resolvePolityFlag({ polity: "Estonia", world, flags: { Estonia: "https://flagcdn.com/ee.svg" } }).imageUrl, "https://flagcdn.com/ee.svg");
});

test("a roster's flags are taken only as flags cross between players", () => {
  const { doc, summary } = mergePolityRoster({ polities: {}, flags: {} }, [
    { key: "Estonia", flag: PNG },
    { key: "Latvia", flag: MINE },
    { key: "Lithuania", flagUrl: "https://e.example/lt.svg" },
    { key: "France", flag: "https://flagcdn.com/fr.svg" },
  ]);
  assert.deepEqual(doc.flags, { Estonia: PNG, France: "https://flagcdn.com/fr.svg" });
  assert.deepEqual([summary.flags, summary.flagsRefused], [2, 2]);
});
