/*! Open Historia — the desktop app's Google sign-in landing: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/oauthLanding.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { createOAuthLanding } from "./oauthLanding.js";

const fakeRes = () => {
  const res = { statusCode: 200, headers: {}, body: null, writableEnded: false };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.setHeader = (key, value) => {
    res.headers[key] = value;
  };
  res.type = () => res;
  res.json = (value) => {
    res.body = value;
    res.writableEnded = true;
  };
  res.send = (value) => {
    res.body = value;
    res.writableEnded = true;
  };
  return res;
};
const STATE = "abcdefgh12.aHR0cDovL2xvY2FsaG9zdDozODExL2FwaS9vYXV0aC9sYW5kaW5n";

test("the waiting page gets the code the moment it lands, whichever comes first", () => {
  const oauth = createOAuthLanding();
  const early = fakeRes();
  oauth.wait({ query: { state: STATE }, on: () => {} }, early);
  assert.equal(early.writableEnded, false, "one request, held open");
  const page = fakeRes();
  oauth.landing({ query: { oh_oauth: "google", code: "4/abc", state: STATE } }, page);
  assert.match(page.body, /Signed in/);
  assert.deepEqual(early.body, { code: "4/abc", error: "" });
  // The other order: the code lands first and waits for the page.
  oauth.landing({ query: { oh_oauth: "google", code: "4/def", state: STATE } }, fakeRes());
  const late = fakeRes();
  oauth.wait({ query: { state: STATE }, on: () => {} }, late);
  assert.deepEqual(late.body, { code: "4/def", error: "" });
  assert.deepEqual(oauth.pending(), { landed: 0, waiting: 0 }, "a code is handed out once");
});

test("a cancelled sign-in and a malformed state are told as such", () => {
  const oauth = createOAuthLanding();
  const waiting = fakeRes();
  oauth.wait({ query: { state: STATE }, on: () => {} }, waiting);
  oauth.landing({ query: { oh_oauth: "google", error: "access_denied", state: STATE } }, fakeRes());
  assert.deepEqual(waiting.body, { code: "", error: "access_denied" });
  const bad = fakeRes();
  oauth.landing({ query: { oh_oauth: "google", code: "x", state: "<script>" } }, bad);
  assert.equal(bad.statusCode, 400);
});

test("an unanswered wait ends after ten minutes", () => {
  let fire = null;
  const oauth = createOAuthLanding({ timers: { setTimeout: (fn) => { fire = fn; return { unref() {} }; }, clearTimeout: () => {} } });
  const res = fakeRes();
  oauth.wait({ query: { state: STATE }, on: () => {} }, res);
  fire();
  assert.equal(res.statusCode, 408);
  assert.deepEqual(oauth.pending(), { landed: 0, waiting: 0 });
});
