/*! Open Historia — the service worker never listens to the game's requests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/serviceWorker.test.js
//
// A service worker with a "fetch" listener is handed every request its pages
// make, with all they send, and the browser keeps each in memory while the worker
// lives, whether or not the listener does anything. public/sw.js had one that did
// nothing: the game held every save it had sent since it was opened (measured
// 2026-12-27: 278 MB after twelve turns of a small war, 74 MB without it).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const listenersOf = (file) => {
  const heard = {};
  const self = { addEventListener: (type, listener) => { heard[type] = listener; }, skipWaiting() {}, clients: { claim() {} }, location: { origin: "https://game.example" } };
  vm.runInNewContext(fs.readFileSync(new URL(file, import.meta.url), "utf8"), { self, URL, Response, caches: null });
  return { heard, self };
};

test("the game's own worker listens to no request", () => {
  const { heard, self } = listenersOf("../public/sw.js");
  assert.deepEqual(Object.keys(heard).sort(), ["activate", "install"]);
  assert.equal(self.onfetch, undefined);
});

test("the one that receives saves is registered for its own folder only", () => {
  assert.ok(listenersOf("../public/save-move-sw.js").heard.fetch);
  const mover = fs.readFileSync(new URL("./runtime/web/saveMove.js", import.meta.url), "utf8");
  assert.match(mover, /register\(`\$\{base\}save-move-sw\.js`, \{ scope: receiverScope\(base\) \}\)/);
  assert.match(mover, /const receiverScope = \(base\) => `\$\{base\}save-move\/`;/);
});
