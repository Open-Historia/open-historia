/*! Open Historia — moderating the hub's posts, and administrators' account tools: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/hubModeration.test.js
// GitHub is never called: fetch is a stand-in that keeps one issue's labels,
// state and lock, and records every request.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { resetHubLabelCache } from "../src/hub.js";
import { fakeEnv } from "./fakeCloud.js";
import { asRole, call, makeAccount } from "./helpers.js";

const REPO = "Open-Historia/Open-historia-scenarios";
const LABELS = ["scenario", "pinned", "review", "flag", "needs changes"];

const fakeGitHub = () => {
  const issue = { number: 42, title: "[Scenario] The Baltic, 1700", user: { login: "author1" }, labels: [{ name: "scenario" }], state: "open", state_reason: null, locked: false, comments: 3, created_at: "2026-11-01T00:00:00Z", html_url: `https://github.com/${REPO}/issues/42` };
  const calls = [];
  const answer = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path: url.pathname, search: url.search, body, auth: init.headers?.Authorization });
    if (url.host !== "api.github.com") throw new Error(`unexpected request to ${url}`);
    const base = `/repos/${REPO}`;
    if (url.pathname === `${base}/labels` && method === "GET") return answer(200, LABELS.map((name) => ({ name, description: `${name} posts`, color: "ededed" })));
    if (url.pathname === "/search/issues") return answer(200, { total_count: 1, items: [issue, { number: 7, pull_request: {} }] });
    if (url.pathname === `${base}/issues/42` && method === "GET") return answer(200, issue);
    if (url.pathname === `${base}/issues/42` && method === "PATCH") {
      issue.state = body.state;
      issue.state_reason = body.state_reason || null;
      return answer(200, issue);
    }
    if (url.pathname === `${base}/issues/42/labels` && method === "POST") {
      issue.labels.push(...body.labels.map((name) => ({ name })));
      return answer(200, issue.labels);
    }
    const removing = url.pathname.startsWith(`${base}/issues/42/labels/`) && method === "DELETE";
    if (removing) {
      const name = decodeURIComponent(url.pathname.split("/").pop());
      issue.labels = issue.labels.filter((label) => label.name !== name);
      return answer(200, issue.labels);
    }
    if (url.pathname === `${base}/issues/42/lock`) {
      issue.locked = method === "PUT";
      return answer(204);
    }
    return answer(404, { message: "Not Found" });
  };
  return { issue, calls, fetchImpl };
};

let realFetch;
let hub;
beforeEach(() => {
  realFetch = globalThis.fetch;
  hub = fakeGitHub();
  globalThis.fetch = hub.fetchImpl;
  resetHubLabelCache();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const setup = async (overrides = {}) => {
  const env = fakeEnv({ OH_HUB_TOKEN: "github_pat_test", ...overrides });
  const player = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const mod = await makeAccount(env, { email: "m@example.test", name: "Mira", fill: 17 });
  const admin = await makeAccount(env, { email: "a@example.test", name: "Ada", fill: 29 });
  await asRole(env, mod.id, "mod");
  const adminEnv = { ...env, OH_ADMIN_ACCOUNTS: admin.id };
  return { env: adminEnv, player, mod, admin };
};

const act = (env, token, body) => call(env, "POST", "/v1/mod/hub/posts/42", { token, body });

test("without the token the hub tools say they are not set up, and nothing else changes", async () => {
  const env = fakeEnv();
  const mod = await makeAccount(env, { email: "m@example.test", name: "Mira", fill: 17 });
  await asRole(env, mod.id, "mod");
  const status = await call(env, "GET", "/v1/mod/hub", { token: mod.token });
  assert.equal(status.status, 200);
  assert.equal(status.data.ready, false);
  assert.equal((await call(env, "GET", "/v1/mod/hub/posts", { token: mod.token })).status, 503);
  const refused = await act(env, mod.token, { action: "add-label", label: "review", reason: "Checking it" });
  assert.equal(refused.status, 503);
  assert.equal(refused.data.error, "hub-not-set-up");
  assert.equal(hub.calls.length, 0, "GitHub is never called");
  assert.equal((await call(env, "GET", "/v1/mod/reports", { token: mod.token })).status, 200, "the rest of moderation works");
});

test("players never reach the hub tools", async () => {
  const { env, player } = await setup();
  assert.equal((await call(env, "GET", "/v1/mod/hub", { token: player.token })).status, 403);
  assert.equal((await call(env, "GET", "/v1/mod/hub/posts", { token: player.token })).status, 403);
  assert.equal((await act(env, player.token, { action: "add-label", label: "review", reason: "Checking it" })).status, 403);
  assert.equal((await call(env, "GET", "/v1/mod/hub/posts")).status, 401);
  assert.equal(hub.calls.filter((entry) => entry.method !== "GET").length, 0);
});

test("a moderator puts a post under review and takes it off; pinning, other labels, take-downs and locks are an administrator's", async () => {
  const { env, mod } = await setup();
  const status = await call(env, "GET", "/v1/mod/hub", { token: mod.token });
  assert.equal(status.data.ready, true);
  assert.deepEqual(status.data.rights, { view: true, review: true, pin: false, labels: false, close: false, lock: false });
  assert.deepEqual(status.data.labels.map((label) => label.name), LABELS);
  const under = await act(env, mod.token, { action: "add-label", label: "review", reason: "Copied from another post" });
  assert.equal(under.status, 200);
  assert.ok(under.data.post.labels.includes("review"));
  const off = await act(env, mod.token, { action: "remove-label", label: "review", reason: "Checked: it is the author's own" });
  assert.equal(off.status, 200);
  assert.ok(!off.data.post.labels.includes("review"));
  for (const body of [
    { action: "add-label", label: "pinned" },
    { action: "add-label", label: "needs changes" },
    { action: "close" },
    { action: "lock" },
  ]) {
    const refused = await act(env, mod.token, { ...body, reason: "Trying it" });
    assert.equal(refused.status, 403, JSON.stringify(body));
  }
  const writes = hub.calls.filter((entry) => entry.method !== "GET");
  assert.deepEqual(writes.map((entry) => `${entry.method} ${entry.path}`), [
    `POST /repos/${REPO}/issues/42/labels`,
    `DELETE /repos/${REPO}/issues/42/labels/review`,
  ]);
  assert.deepEqual(writes[0].body, { labels: ["review"] });
  assert.ok(hub.calls.every((entry) => entry.auth === "Bearer github_pat_test"), "every call carries the hub's token");
});

test("an administrator pins, takes down, restores and locks; every change is a log row with its reason and the post's title", async () => {
  const { env, admin, mod } = await setup();
  assert.equal((await act(env, admin.token, { action: "add-label", label: "pinned", reason: "Featured this month" })).data.post.labels.includes("pinned"), true);
  const down = await act(env, admin.token, { action: "close", reason: "Breaks the hub's rules" });
  assert.equal(down.data.post.state, "closed");
  assert.equal(hub.calls.find((entry) => entry.method === "PATCH").body.state_reason, "not_planned");
  assert.equal((await act(env, admin.token, { action: "reopen", reason: "Fixed by its author" })).data.post.state, "open");
  assert.equal((await act(env, admin.token, { action: "lock", reason: "Comments got heated" })).data.post.locked, true);
  assert.equal((await act(env, admin.token, { action: "unlock", reason: "Calmer now" })).data.post.locked, false);
  // A change already made changes nothing and logs nothing.
  const again = await act(env, admin.token, { action: "unlock", reason: "Calmer now" });
  assert.equal(again.data.changed, false);
  // Labels are only the hub's own: none is ever made.
  assert.equal((await act(env, admin.token, { action: "add-label", label: "brand new", reason: "Trying it" })).status, 400);
  assert.equal(hub.calls.some((entry) => entry.method === "POST" && entry.path.endsWith("/labels") && !entry.path.includes("/issues/")), false);
  // A reason is required.
  assert.equal((await act(env, admin.token, { action: "lock", reason: "" })).status, 400);
  const log = await call(env, "GET", "/v1/mod/log", { token: mod.token });
  assert.deepEqual(log.data.actions.map((entry) => entry.action), ["hub-unlock", "hub-lock", "hub-reopen", "hub-close", "hub-add-label"]);
  assert.ok(log.data.actions.every((entry) => entry.moderator === "Ada" && entry.detail.title === "[Scenario] The Baltic, 1700" && entry.reason));
  assert.equal(log.data.actions.at(-1).detail.label, "pinned");
});

test("posts are searched by title, label, author and state, pull requests left out", async () => {
  const { env, mod } = await setup();
  const found = await call(env, "GET", `/v1/mod/hub/posts?q=${encodeURIComponent('Baltic" repo:evil')}&label=review&author=author1&state=closed`, { token: mod.token });
  assert.equal(found.status, 200);
  assert.deepEqual(found.data.posts.map((post) => post.title), ["[Scenario] The Baltic, 1700"]);
  const search = hub.calls.find((entry) => entry.path === "/search/issues");
  const q = new URLSearchParams(search.search).get("q");
  assert.match(q, new RegExp(`^repo:${REPO} is:issue reason:"not planned" label:"review" author:author1 `));
  assert.ok(!q.includes('"Baltic'), "a search cannot add to the query");
  assert.equal((await call(env, "GET", "/v1/mod/hub/posts?label=made-up", { token: mod.token })).status, 400);
  assert.equal((await call(env, "GET", "/v1/mod/hub/posts?author=a%20b", { token: mod.token })).status, 400);
  const one = await call(env, "GET", "/v1/mod/hub/posts/42", { token: mod.token });
  assert.equal(one.data.post.author, "author1");
});

test("a token GitHub refuses is reported as the owner's to fix", async () => {
  const { env, admin } = await setup();
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
  const status = await call(env, "GET", "/v1/mod/hub", { token: admin.token });
  assert.equal(status.data.ready, false);
  assert.match(status.data.problem, /refused the hub's token/);
  const refused = await call(env, "GET", "/v1/mod/hub/posts/42", { token: admin.token });
  assert.equal(refused.status, 502);
  assert.equal(refused.data.error, "hub-token");
});

test("administrators list every account, paged and filtered, without emails; moderators cannot", async () => {
  const { env, mod, admin, player } = await setup();
  assert.equal((await call(env, "GET", "/v1/mod/admin/accounts", { token: mod.token })).status, 403);
  assert.equal((await call(env, "GET", "/v1/mod/admin/accounts", { token: player.token })).status, 403);
  // Ada is administrator from the settings once she is read again.
  const all = await call(env, "GET", "/v1/mod/admin/accounts", { token: admin.token });
  assert.equal(all.status, 200);
  assert.equal(all.data.total, 3);
  assert.deepEqual(all.data.accounts.map((account) => account.name).sort(), ["Ada", "Mira", "Pia"]);
  assert.ok(!JSON.stringify(all.data).includes("@example.test"), "no email is ever listed");
  assert.equal(all.data.accounts[0].storage.used, 0);
  const mods = await call(env, "GET", "/v1/mod/admin/accounts?role=mod", { token: admin.token });
  assert.deepEqual(mods.data.accounts.map((account) => account.name), ["Mira"]);
  const named = await call(env, "GET", "/v1/mod/admin/accounts?q=pi", { token: admin.token });
  assert.deepEqual(named.data.accounts.map((account) => account.name), ["Pia"]);
  for (let index = 0; index < 50; index += 1) await makeAccount(env, { email: `x${index}@example.test`, name: `Extra ${index}`, fill: 40 + index });
  const first = await call(env, "GET", "/v1/mod/admin/accounts", { token: admin.token });
  assert.equal(first.data.accounts.length, 50);
  assert.equal(first.data.more, true);
  const second = await call(env, "GET", "/v1/mod/admin/accounts?page=2", { token: admin.token });
  assert.equal(second.data.accounts.length, 3);
  assert.equal(second.data.more, false);
});

test("an administrator deletes an account with its name typed and a reason: the player's own deletion, logged", async () => {
  const { env, mod, admin, player } = await setup();
  const target = { account: player.id, action: "delete-account", reason: "Repeated hate in lobbies" };
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { ...target, confirm: "Pia" } })).status, 403, "moderators cannot delete accounts");
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: admin.token, body: { ...target, confirm: "pia " } })).status, 400, "the name exactly");
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: admin.token, body: { ...target, reason: "", confirm: "Pia" } })).status, 400, "a reason");
  const done = await call(env, "POST", "/v1/mod/actions", { token: admin.token, body: { ...target, confirm: "Pia" } });
  assert.equal(done.status, 200);
  assert.equal(done.data.deleted, true);
  for (const table of ["accounts WHERE id", "sessions WHERE account_id", "sync_users WHERE account_id", "stats WHERE account_id", "profiles WHERE account_id"]) {
    const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} = ?`).bind(player.id).first();
    assert.equal(row.n, 0, table);
  }
  assert.ok(await env.DB.prepare("SELECT 1 FROM purge_queue WHERE account_id = ?").bind(player.id).first(), "its packs are queued for the cron");
  assert.equal((await call(env, "GET", "/v1/account", { token: player.token })).status, 401, "its sessions end at once");
  const log = await call(env, "GET", "/v1/mod/log", { token: mod.token });
  assert.equal(log.data.actions[0].action, "delete-account");
  assert.equal(log.data.actions[0].account.name, "Pia");
  assert.equal(log.data.actions[0].reason, "Repeated hate in lobbies");
  // Administrators are not deleted from here.
  const other = { ...env, OH_ADMIN_ACCOUNTS: `${admin.id},${mod.id}` };
  await call(other, "POST", "/v1/auth/refresh", { body: { refresh: mod.refresh } });
  assert.equal((await call(other, "POST", "/v1/mod/actions", { token: admin.token, body: { account: mod.id, action: "delete-account", reason: "Testing it", confirm: "Mira" } })).status, 403);
});
