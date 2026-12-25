/*! Open Historia — a flag in a shared game: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/multiplayer/client/flagRequest.test.js
//
// Needs a full install: polityFlags.js -> assets.js -> maplibre-gl.
//
// In a shared game a page asks the host for a flag change ("flag" request,
// game/messages.js); the host sets it through the same door (runtime/polityFlags.js
// setPolityFlag) for the asker's own country, and for the AI's when the asker
// is the host. Nothing another player sent is drawn as SVG (the owner,
// 2026-12-03 and 2026-12-07): a flag crosses between players as a picture.
//
//   guest -> host   the "flag" request carries a PNG the page drew of its own
//                   SVG flag; the host's check refuses SVG (an older build's);
//   host -> guests  the flags of a view are pictures and built-in flags, the
//                   host's own SVG flags drawn as PNGs before they leave;
//   on receipt      a page keeps only pictures and built-in flags from a view.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

globalThis.fetch = async () => new Response("missing", { status: 404 });

const { installRemoteRuntime, startRemoteRuntime, stopRemoteRuntime } = await import("./remoteRuntime.js");
installRemoteRuntime({ target: globalThis, waitMs: 200 });
const { setSharedRequester } = await import("./sharedGameBridge.js");
const { JSON_URLS } = await import("../../runtime/assets.js");
const { setPolityFlag } = await import("../../runtime/polityFlags.js");
const { flagForPlayers, flagsForPlayers } = await import("../../runtime/flagPicture.js");
const { FLAG_IMAGE_MAX, PLAYER_REQUESTS, VIEW_KEYS } = await import("../game/messages.js");
const { validate } = await import("../protocol/validate.js");
const { digestText } = await import("../protocol/digest.js");
const { FLAG_FOR_PLAYERS_MAX_CHARS, isFlagForPlayers, svgFlagDataUrl } = await import("../../../server/flagSvg.js");
const wasm = await import("../../Editor/FlagCreator/wasm/flagcraft.js");

wasm.initSync({ module: fs.readFileSync(fileURLToPath(new URL("../../Editor/FlagCreator/wasm/flagcraft_bg.wasm", import.meta.url))) });

const world = { polityOverrides: { Estonia: { code: "Estonia", name: "Estonia", aliases: [], status: "active" } } };
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const NS = 'xmlns="http://www.w3.org/2000/svg"';

const designed = () => {
  const editor = new wasm.FlagEditor(7, 11);
  const run = (cmd) => assert.equal(JSON.parse(editor.apply(JSON.stringify(cmd))).ok, true);
  run({ cmd: "template", id: "nordic", colors: ["#0072ce", "#ffffff"] });
  run({ cmd: "add", kind: "symbol", symbol: "eagle", x: 160, y: 120, size: 140, fill: "#000000" });
  run({ cmd: "add", kind: "symbol", symbol: "crown", x: 160, y: 40, size: 60, fill: "#e3b23c" });
  return editor.exportSvg();
};

// The browser's drawing (runtime/flagPicture.js flagPictureFromSvg), stood in for: what it was
// asked to draw, and a PNG back.
const drawer = (png = PNG) => {
  const drawn = [];
  return { drawn, draw: async (svg, width) => { drawn.push({ svg, width }); return typeof png === "function" ? png(width) : png; } };
};

test("guest to host: a designed flag goes to the host as a picture, never as SVG", async () => {
  const asked = [];
  startRemoteRuntime({ publish: () => {}, urlFor: (key) => JSON_URLS[key] || "", onWrite: ({ wanted }) => wanted });
  setSharedRequester(async (t, fields) => {
    asked.push({ t, fields });
    return { ok: true, error: "" };
  });
  try {
    const svg = designed();
    const { drawn, draw } = drawer();
    const held = await setPolityFlag({ polity: "Estonia", world, dataUrl: svgFlagDataUrl(`${svg.slice(0, -6)}<script>x()</script></svg>`), draw });
    assert.equal(asked.length, 1);
    const { t, fields } = asked[0];
    assert.equal(t, "flag");
    assert.equal(fields.country, "Estonia");
    assert.equal(fields.image, PNG, "what is sent is the picture");
    assert.equal(drawn.length, 1);
    assert.equal(drawn[0].svg, svg, "drawn from the flag as the cleaner wrote it");
    assert.equal(held.Estonia, PNG, "and the picture is what the page shows until the host's view");
    assert.equal(validate(PLAYER_REQUESTS.flag, { t: "flag", id: "0123456789abcdef", ...fields }).ok, true, "the host's check takes it");

    // A picture, and no flag at all, go as they are.
    await setPolityFlag({ polity: "Estonia", world, dataUrl: "data:image/jpeg;base64,/9j/", draw });
    await setPolityFlag({ polity: "Estonia", world, dataUrl: "", draw });
    assert.deepEqual(asked.slice(1).map((a) => a.fields.image), ["data:image/jpeg;base64,/9j/", ""]);
    assert.equal(drawn.length, 1, "nothing was drawn for them");

    // An SVG that cannot be drawn here is not sent in any other form.
    await assert.rejects(
      setPolityFlag({ polity: "Estonia", world, dataUrl: svgFlagDataUrl(`<svg ${NS}><rect width="3" height="2" fill="#123"/></svg>`), draw: async () => { throw new Error("no canvas"); } }),
      /could not be made into a picture/,
    );
    assert.equal(asked.length, 3, "nothing was asked of the host");
  } finally {
    setSharedRequester(null);
    stopRemoteRuntime();
  }
});

test("the host's check refuses an SVG flag (an older build's), whatever its spelling", () => {
  const ask = (image) => validate(PLAYER_REQUESTS.flag, { t: "flag", id: "0123456789abcdef", country: "Estonia", image }).ok;
  for (const image of ["", PNG, "data:image/jpeg;base64,/9j/", "data:image/webp;base64,UklG", "data:image/gif;base64,R0lG"]) assert.equal(ask(image), true, image);
  const svg = svgFlagDataUrl(`<svg ${NS}><rect/></svg>`);
  for (const image of [svg, svg.replace("image/svg+xml", "IMAGE/SVG+XML"), "data:image/svg+xml,%3Csvg/%3E", "https://flagcdn.com/fr.svg", "https://e.example/x.png", "data:text/html;base64,PHA+"]) {
    assert.equal(ask(image), false, image.slice(0, 40));
  }
  assert.equal(FLAG_IMAGE_MAX, FLAG_FOR_PLAYERS_MAX_CHARS);
});

test("host to guests: the flags of a view are pictures; the host's own SVG flags are drawn first", async () => {
  const mine = svgFlagDataUrl(`<svg ${NS} viewBox="0 0 3 2"><rect width="3" height="2" fill="#ce1126"/></svg>`);
  const other = svgFlagDataUrl(`<svg ${NS} viewBox="0 0 3 2"><rect width="3" height="2" fill="#0072ce"/></svg>`);
  const { drawn, draw } = drawer();
  const sent = await flagsForPlayers({ Estonia: mine, Latvia: PNG, Lithuania: "https://flagcdn.com/lt.svg", Poland: "https://e.example/pl.svg", Finland: "data:text/html,x" }, { draw });
  assert.deepEqual(sent, { Estonia: PNG, Latvia: PNG, Lithuania: "https://flagcdn.com/lt.svg" });
  assert.ok(Object.values(sent).every(isFlagForPlayers));
  assert.deepEqual(drawn.map((d) => d.width), [640]);
  // Drawn once: every view sends the flags again.
  await flagsForPlayers({ Estonia: mine }, { draw });
  assert.equal(drawn.length, 1);

  // A picture too large for the request is drawn smaller; one that never fits is left out.
  const big = drawer((width) => `data:image/png;base64,${"A".repeat(width === 640 ? FLAG_FOR_PLAYERS_MAX_CHARS : 400)}`);
  const smaller = await flagForPlayers(other, { draw: big.draw });
  assert.deepEqual(big.drawn.map((d) => d.width), [640, 320]);
  assert.ok(smaller.length < 1000);
  const never = svgFlagDataUrl(`<svg ${NS}><rect width="1"/></svg>`);
  assert.equal(await flagForPlayers(never, { draw: async () => `data:image/png;base64,${"A".repeat(FLAG_FOR_PLAYERS_MAX_CHARS)}` }), null);
  // A drawing that hands back anything but a picture is not sent.
  assert.equal(await flagForPlayers(svgFlagDataUrl(`<svg ${NS}><rect width="2"/></svg>`), { draw: async (svg) => svgFlagDataUrl(svg) }), null);
  // Nothing to draw with (no browser): an SVG flag is left out, not sent as it is.
  assert.equal(await flagForPlayers(svgFlagDataUrl(`<svg ${NS}><rect width="4"/></svg>`)), null);
  // A bomb is never handed to the drawing at all.
  let bomb = `<svg ${NS}><defs><rect id="a0"/>`;
  for (let i = 1; i <= 30; i += 1) bomb += `<g id="a${i}"><use href="#a${i - 1}"/><use href="#a${i - 1}"/></g>`;
  const asked = drawer();
  assert.equal(await flagForPlayers(svgFlagDataUrl(`${bomb}</defs><use href="#a30"/></svg>`), { draw: async (svg, width) => { asked.drawn.push(svg); const { flagPictureFromSvg } = await import("../../runtime/flagPicture.js"); return flagPictureFromSvg(svg, width); } }), null);

  const host = fs.readFileSync(fileURLToPath(new URL("../host/engineMain.js", import.meta.url)), "utf8");
  assert.match(host, /flags: await flagsForPlayers\(flags\),/, "the host's views are built from them");
});

test("on receipt: a page keeps only pictures and built-in flags from the host's view", async () => {
  const published = [];
  const runtime = startRemoteRuntime({ publish: (entries) => published.push(...entries), urlFor: (key) => `/api/runtime/json/${key}?v=token` });
  try {
    const svg = svgFlagDataUrl(`<svg ${NS}><rect width="3" height="2"/></svg>`);
    const state = {
      world: {}, game: { country: "Estonia" }, events: [], chat: [], actions: [],
      flags: { Estonia: PNG, Latvia: svg, Lithuania: "https://flagcdn.com/lt.svg", Poland: "https://e.example/pl.svg", Finland: "data:image/svg+xml,%3Csvg/%3E" },
    };
    const docs = Object.fromEntries(VIEW_KEYS.map((key) => [key, state[key] ?? null]));
    const view = { epoch: "e1", rev: 1, base: 0, docs, sums: Object.fromEntries(VIEW_KEYS.map((key) => [key, digestText(JSON.stringify(docs[key]))])) };
    assert.deepEqual(runtime.apply(view), { ok: true }, "the view adds up as the host sent it");
    const kept = { Estonia: PNG, Lithuania: "https://flagcdn.com/lt.svg" };
    assert.deepEqual(published.find((entry) => entry.url.includes("/flags"))?.value, kept, "what the page holds, and what every screen is told");
  } finally {
    stopRemoteRuntime();
  }
});
