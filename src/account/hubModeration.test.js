/*! Open Historia — the game's hub moderation calls, against the real cloud Worker: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/hubModeration.test.js
//
// The game's calls (hubModeration.js) go to the cloud Worker's own handler
// over a stand-in fetch (cloud/test/fakeCloud.js); the Worker's calls to
// GitHub go to a stand-in too. What matters here: a moderator's account
// reaches the tools, a player's is refused by the server whatever the game
// shows, and a server without the hub's token says so.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  clear: () => memory.clear(),
};

const { handleRequest } = await import("../../cloud/src/index.js");
const { resetHubLabelCache } = await import("../../cloud/src/hub.js");
const { PRESETS } = await import("../../cloud/src/permissions.js");
const { cloudFetch, fakeCtx, fakeEnv } = await import("../../cloud/test/fakeCloud.js");
const session = await import("./session.js");
const hub = await import("./hubModeration.js");

const issue = { number: 5, title: "[Scenario] Rome", user: { login: "author" }, labels: [{ name: "scenario" }], state: "open", locked: false, comments: 0, created_at: "2026-12-01T00:00:00Z", html_url: "https://github.com/x/y/issues/5" };
const githubCalls = [];
const github = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  const method = init.method || "GET";
  githubCalls.push(`${method} ${url.pathname}`);
  const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  if (url.pathname.endsWith("/labels") && !url.pathname.includes("/issues/")) return reply(200, [{ name: "review" }, { name: "pinned" }, { name: "scenario" }]);
  if (url.pathname.endsWith("/issues/5") && method === "GET") return reply(200, issue);
  if (url.pathname.endsWith("/issues/5/labels") && method === "POST") {
    issue.labels.push(...JSON.parse(init.body).labels.map((name) => ({ name })));
    return reply(200, issue.labels);
  }
  return reply(404, {});
};

let env;
let realFetch;
beforeEach(() => {
  memory.clear();
  githubCalls.length = 0;
  issue.labels = [{ name: "scenario" }];
  memory.set(session.CLOUD_URL_KEY, "https://api.example.test");
  realFetch = globalThis.fetch;
  globalThis.fetch = github;
  resetHubLabelCache();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const signedInAs = async (role, extra = {}) => {
  env = fakeEnv({ OH_HUB_TOKEN: "github_pat_test", ...extra });
  session.__setAccountTestHooks({ fetch: cloudFetch(handleRequest, env, fakeCtx()), lock: (name, task) => task(), now: () => Date.now() });
  session.__resetAccountForTests();
  await session.signUp({ email: `${role}@example.test`, password: "a long enough password", displayName: `${role} one` });
  const id = session.getAccountState().account.id;
  // What an account may do is its permissions; the role only says it has some.
  const permissions = role === "mod" ? PRESETS.moderator.join(",") : "";
  await env.DB.prepare("UPDATE accounts SET role = ?, permissions = ? WHERE id = ?").bind(role, permissions, id).run();
  return id;
};

test("a moderator's game reaches the hub tools and puts a post under review", async () => {
  const id = await signedInAs("mod");
  const status = await hub.hubModerationStatus(id);
  assert.equal(status.ready, true);
  assert.equal(status.rights.review, true);
  assert.equal(status.rights.pin, false);
  assert.equal((await hub.readHubPost(5)).title, "[Scenario] Rome");
  const post = await hub.actOnHubPost(5, { action: "add-label", label: "review", reason: "Checking its file" });
  assert.ok(post.labels.includes("review"));
  await assert.rejects(hub.actOnHubPost(5, { action: "add-label", label: "pinned", reason: "Featured" }), /may not do that/);
});

test("a player's game is refused by the server, and GitHub is never asked", async () => {
  const id = await signedInAs("user");
  await assert.rejects(hub.hubModerationStatus(id), /may not do that/);
  await assert.rejects(hub.actOnHubPost(5, { action: "add-label", label: "review", reason: "Checking it" }), /may not do that/);
  assert.deepEqual(githubCalls, []);
});

test("a server without the hub's token says the tools are not set up", async () => {
  const id = await signedInAs("mod", { OH_HUB_TOKEN: "" });
  const status = await hub.hubModerationStatus(id);
  assert.equal(status.ready, false);
  await assert.rejects(hub.readHubPost(5), /not set up/);
});
