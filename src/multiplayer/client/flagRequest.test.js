/*! Open Historia — a designed flag in a shared game: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/multiplayer/client/flagRequest.test.js
//
// Needs a full install: polityFlags.js -> assets.js -> maplibre-gl.
//
// In a shared game a page asks the host for a flag change ("flag" request,
// game/messages.js); the host sets it through the same door (runtime/polityFlags.js
// setPolityFlag) for the asker's own country, and for the AI's when the asker
// is the host. A flag made in the flag creator rides that request as a small
// cleaned SVG.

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
const { FLAG_IMAGE_MAX, PLAYER_REQUESTS } = await import("../game/messages.js");
const { validate } = await import("../protocol/validate.js");
const { svgFlagDataUrl, svgFromFlagValue } = await import("../../../server/flagSvg.js");
const wasm = await import("../../Editor/FlagCreator/wasm/flagcraft.js");

wasm.initSync({ module: fs.readFileSync(fileURLToPath(new URL("../../Editor/FlagCreator/wasm/flagcraft_bg.wasm", import.meta.url))) });

const world = { polityOverrides: { Estonia: { code: "Estonia", name: "Estonia", aliases: [], status: "active" } } };

const designed = () => {
  const editor = new wasm.FlagEditor(7, 11);
  const run = (cmd) => assert.equal(JSON.parse(editor.apply(JSON.stringify(cmd))).ok, true);
  run({ cmd: "template", id: "nordic", colors: ["#0072ce", "#ffffff"] });
  run({ cmd: "add", kind: "symbol", symbol: "eagle", x: 160, y: 120, size: 140, fill: "#000000" });
  run({ cmd: "add", kind: "symbol", symbol: "crown", x: 160, y: 40, size: 60, fill: "#e3b23c" });
  return editor.exportSvg();
};

test("a designed flag goes to the host as one small, cleaned flag request", async () => {
  const asked = [];
  startRemoteRuntime({ publish: () => {}, urlFor: (key) => JSON_URLS[key] || "", onWrite: ({ wanted }) => wanted });
  setSharedRequester(async (t, fields) => {
    asked.push({ t, fields });
    return { ok: true, error: "" };
  });
  try {
    const svg = designed();
    await setPolityFlag({ polity: "Estonia", world, dataUrl: svgFlagDataUrl(`${svg.slice(0, -6)}<script>x()</script></svg>`) });
    assert.equal(asked.length, 1);
    const { t, fields } = asked[0];
    assert.equal(t, "flag");
    assert.equal(fields.country, "Estonia");
    assert.equal(svgFromFlagValue(fields.image), svg, "what is sent is already cleaned");
    const message = { t: "flag", id: "0123456789abcdef", ...fields };
    assert.equal(validate(PLAYER_REQUESTS.flag, message).ok, true, "the host's check takes it");
    assert.ok(fields.image.length < 40_000, `${fields.image.length} characters`);
    assert.ok(fields.image.length < FLAG_IMAGE_MAX / 10);
  } finally {
    setSharedRequester(null);
    stopRemoteRuntime();
  }
});
