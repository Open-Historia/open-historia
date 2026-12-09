/*! Open Historia — "Sign in with Google" walked away from: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/google.test.js
//
// Closing Google's page sends nothing back. A sign-in the player walks away
// from must end, or the Account page stays locked: on the desktop its wait is
// cancelled from the game (an AbortSignal), on Android closing the Custom Tab
// ends it, a moment later, unless the answer was on its way.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
};
const opened = [];
const plugins = {};
globalThis.window = {
  location: { origin: "http://127.0.0.1:5173", pathname: "/" },
  open: (url) => opened.push(url),
  Capacitor: { Plugins: plugins },
};

const session = await import("./session.js");
const google = await import("./google.js");

let waits;
beforeEach(() => {
  memory.clear();
  memory.set(session.CLOUD_URL_KEY, "https://api.example.test");
  opened.length = 0;
  waits = [];
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    if (href.endsWith("/v1/config")) {
      return { ok: true, status: 200, json: async () => ({ accounts: true, google: true, googleClientId: "client", redirectUri: "https://api.example.test/v1/oauth/google" }) };
    }
    if (href.startsWith("/api/oauth/wait")) {
      // The desktop's long wait: answers only when Google's page does, which here is never.
      return new Promise((resolve, reject) => {
        waits.push(options.signal);
        options.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
});
afterEach(() => {
  for (const key of Object.keys(plugins)) delete plugins[key];
});

const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

test("desktop: cancelling ends the wait for Google, and says it was cancelled", async () => {
  const run = new AbortController();
  const sign = google.startGoogleSignIn({ signal: run.signal, platform: "desktop" });
  while (!waits.length) await nextTurn();
  assert.equal(opened.length, 1, "Google's page was opened");
  assert.ok(waits[0], "the wait carries the signal");
  run.abort();
  await assert.rejects(sign, (failure) => failure instanceof session.CloudError && failure.code === "google-cancelled");
});

test("a sign-in cancelled before it starts never opens Google", async () => {
  const run = new AbortController();
  run.abort();
  await assert.rejects(google.startGoogleSignIn({ signal: run.signal, platform: "desktop" }), (failure) => failure.code === "google-cancelled");
  assert.equal(opened.length, 0);
});

// The Capacitor plugins, as the page sees them: listeners by event name.
const fakeAndroid = () => {
  const listeners = { appUrlOpen: [], browserFinished: [] };
  const removed = [];
  const add = (name, fn) => {
    listeners[name].push(fn);
    return Promise.resolve({ remove: () => { removed.push(name); listeners[name] = listeners[name].filter((entry) => entry !== fn); } });
  };
  plugins.App = { addListener: add, getInfo: async () => ({ id: "io.github.arkniem.openhistoria" }) };
  let closes = 0;
  plugins.Browser = { addListener: add, open: async () => {}, close: async () => { closes += 1; } };
  return { listeners, removed, closes: () => closes, fire: (name, value) => listeners[name].forEach((fn) => fn(value)) };
};

test("Android: closing the Custom Tab ends the sign-in a moment later, and removes both listeners", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const phone = fakeAndroid();
  const sign = google.startGoogleSignIn({ platform: "android" });
  let outcome = null;
  sign.then(() => { outcome = "resolved"; }, (failure) => { outcome = failure.code; });
  for (let index = 0; index < 20 && !phone.listeners.appUrlOpen.length; index += 1) await Promise.resolve().then(() => {});
  for (let index = 0; index < 20 && !phone.listeners.browserFinished.length; index += 1) await Promise.resolve().then(() => {});
  assert.equal(phone.listeners.browserFinished.length, 1, "it listens for the tab closing");
  phone.fire("browserFinished");
  t.mock.timers.tick(google.LATE_ANSWER_MS - 1);
  await Promise.resolve();
  assert.equal(outcome, null, "it still waits a moment for a late answer");
  t.mock.timers.tick(1);
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
  assert.equal(outcome, "google-cancelled");
  assert.deepEqual(phone.removed.sort(), ["appUrlOpen", "browserFinished"]);
});

test("Android: the tab closing after the answer arrived cancels nothing, however long the answer takes", async (t) => {
  // The answer's exchange with the cloud, held open until the test lets it go.
  let answerExchange = null;
  const before = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    if (String(url).endsWith("/v1/auth/google")) return new Promise((resolve) => { answerExchange = resolve; });
    return before(url, options);
  };
  const phone = fakeAndroid();
  const sign = google.startGoogleSignIn({ platform: "android" });
  let outcome = null;
  sign.then(() => { outcome = "resolved"; }, (failure) => { outcome = failure.code; });
  for (let index = 0; index < 20 && !(phone.listeners.appUrlOpen.length && phone.listeners.browserFinished.length); index += 1) await Promise.resolve().then(() => {});
  const state = JSON.parse(memory.get("oh:oauth:google:v1")).state;
  phone.fire("appUrlOpen", { url: `io.github.arkniem.openhistoria://oauth?code=abc&state=${encodeURIComponent(state)}` });
  // The tab closes as the app opens.
  phone.fire("browserFinished");
  while (!answerExchange) await nextTurn();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.timers.tick(google.LATE_ANSWER_MS * 3);
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
  assert.equal(outcome, null, "still finishing the answer");
  t.mock.timers.reset();
  answerExchange({ ok: false, status: 400, json: async () => ({ error: "google-refused", message: "Google did not accept that sign-in." }) });
  while (outcome === null) await nextTurn();
  assert.equal(outcome, "google-refused", "it ended with the answer, not the tab");
  assert.deepEqual(phone.removed.sort(), ["appUrlOpen", "browserFinished"]);
});

test("Android: a cancel from the game ends it at once", async () => {
  const phone = fakeAndroid();
  const run = new AbortController();
  const sign = google.startGoogleSignIn({ signal: run.signal, platform: "android" });
  for (let index = 0; index < 20 && !phone.listeners.appUrlOpen.length; index += 1) await Promise.resolve().then(() => {});
  run.abort();
  await assert.rejects(sign, (failure) => failure.code === "google-cancelled");
  assert.equal(phone.closes(), 1, "the Custom Tab is closed");
});

test("the Account page keeps the email form open during a Google sign-in, and offers Cancel", async () => {
  const { readFileSync } = await import("node:fs");
  const screen = readFileSync(new URL("../Game/GameUI/account/AccountScreen.jsx", import.meta.url), "utf8");
  assert.match(screen, /disabled=\{task\.busy\} style=\{\{ \.\.\.primary, minHeight: "2\.75rem" \}\} type="submit"/, "the email form's button waits only on its own task");
  assert.match(screen, /startGoogleSignIn\(\{ signal: run\.signal \}\)/);
  assert.match(screen, /onClick=\{cancelGoogle\}[^>]*>Cancel</);
  assert.match(screen, /useEffect\(\(\) => \(\) => googleRun\.current\?\.abort\(\), \[\]\);/, "leaving the page cancels it");
});
