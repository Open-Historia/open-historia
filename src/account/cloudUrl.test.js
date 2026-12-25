/*! Open Historia — which cloud the game talks to: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/cloudUrl.test.js
//
// A build with no cloud plays exactly as before, whatever the device holds: an
// address left in its storage (a tester's local Worker) must not turn accounts
// on, nor be sent anyone's email and login key.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { resolveCloudUrl } from "./session.js";

test("a shipped build with no cloud offers no accounts, whatever the device holds", () => {
  assert.equal(resolveCloudUrl({ own: "http://127.0.0.1:8787", built: "", development: false }), "");
  assert.equal(resolveCloudUrl({ own: "https://api.elsewhere.test", built: "", development: false }), "");
  assert.equal(resolveCloudUrl({ own: "", built: "", development: false }), "");
});

test("a shipped build with a cloud uses its own, never the device's", () => {
  const built = "https://api.openhistoria.test/";
  assert.equal(resolveCloudUrl({ own: "", built, development: false }), "https://api.openhistoria.test");
  assert.equal(resolveCloudUrl({ own: "http://127.0.0.1:8787", built, development: false }), "https://api.openhistoria.test", "plain http is refused");
  assert.equal(resolveCloudUrl({ own: "https://staging.openhistoria.test", built, development: false }), "https://api.openhistoria.test", "nor another https:// one");
  assert.equal(resolveCloudUrl({ own: "javascript:alert(1)", built, development: false }), "https://api.openhistoria.test");
});

test("development takes the device's address, http included", () => {
  assert.equal(resolveCloudUrl({ own: "http://127.0.0.1:8787/", built: "", development: true }), "http://127.0.0.1:8787");
  assert.equal(resolveCloudUrl({ own: "not a url", built: "https://api.openhistoria.test", development: true }), "https://api.openhistoria.test");
  assert.equal(resolveCloudUrl({ own: "", built: "", development: true }), "");
});

test("cloudBaseUrl counts only Vite's development mode, or no build at all, as development", () => {
  const source = fs.readFileSync(new URL("./session.js", import.meta.url), "utf8");
  assert.match(source, /export const storedCloudUrlHonoured = \(env\) => !env \|\| env\.DEV === true;/);
  assert.match(source, /const development = storedCloudUrlHonoured\(env\);/);
});
