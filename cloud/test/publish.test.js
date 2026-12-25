/*! Open Historia — publishing to the hub through the account, and the posts an account made: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/publish.test.js
// GitHub is never called: fetch is a stand-in that checks the App's JWT with
// the App's public key, hands out installation tokens and keeps issues.
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { pemToPkcs8, resetAppTokenCache } from "../src/githubApp.js";
import { fakeEnv } from "./fakeCloud.js";
import { asRole, call, makeAccount } from "./helpers.js";

const REPO = "Open-Historia/Open-historia-scenarios";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PKCS8 = privateKey.export({ type: "pkcs8", format: "pem" });
const PKCS1 = privateKey.export({ type: "pkcs1", format: "pem" });
const APP = { OH_GH_APP_ID: "123456", OH_GH_APP_KEY: PKCS8, OH_GH_APP_INSTALLATION: "987654" };

const zipBytes = (fill = 7, size = 64) => {
  const bytes = new Uint8Array(size).fill(fill);
  bytes.set([0x50, 0x4b, 0x03, 0x04]);
  return bytes;
};
const pngBytes = () => {
  const bytes = new Uint8Array(64).fill(1);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes;
};

const fakeGitHub = ({ dropLabels = false, keepReason = false } = {}) => {
  const issues = new Map();
  const calls = [];
  let next = 100;
  let tokens = 0;
  const answer = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    const auth = init.headers?.Authorization || "";
    calls.push({ method, path: url.pathname, body, auth });
    if (url.host !== "api.github.com") throw new Error(`unexpected request to ${url}`);
    if (url.pathname === "/app/installations/987654/access_tokens" && method === "POST") {
      const [header, payload, signature] = auth.replace(/^Bearer /, "").split(".");
      const verify = createVerify("RSA-SHA256");
      verify.update(`${header}.${payload}`);
      if (!verify.verify(publicKey, Buffer.from(signature, "base64url"))) return answer(401, { message: "A JSON web token could not be decoded" });
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
      if (claims.iss !== "123456" || claims.exp - claims.iat > 600) return answer(401, { message: "bad claims" });
      tokens += 1;
      return answer(201, { token: `ghs_installation_${tokens}`, expires_at: new Date(Date.now() + 3600_000).toISOString() });
    }
    const base = `/repos/${REPO}`;
    if (url.pathname === `${base}/issues` && method === "POST") {
      if (!auth.startsWith("Bearer ghs_installation_")) return answer(401, { message: "Bad credentials" });
      next += 1;
      const issue = {
        number: next, title: body.title, body: body.body, user: { login: "open-historia-publisher[bot]", type: "Bot" },
        labels: dropLabels ? [] : body.labels.map((name) => ({ name })), state: "open", created_at: new Date().toISOString(), html_url: `https://github.com/${REPO}/issues/${next}`,
      };
      issues.set(next, issue);
      return answer(201, issue);
    }
    const one = new RegExp(`^${base}/issues/(\\d+)(/labels)?$`).exec(url.pathname);
    if (one) {
      const issue = issues.get(Number(one[1]));
      if (!issue) return answer(404, { message: "Not Found" });
      if (one[2] && method === "POST") {
        issue.labels.push(...body.labels.map((name) => ({ name })));
        return answer(200, issue.labels);
      }
      if (method === "PATCH") {
        // keepReason: GitHub may ignore a reason when the state does not change.
        const ignored = keepReason && body.state && body.state === issue.state;
        Object.assign(issue, body, ignored ? { state_reason: issue.state_reason } : {});
      }
      return answer(200, issue);
    }
    return answer(404, { message: "Not Found" });
  };
  return { issues, calls, fetchImpl, tokensMade: () => tokens };
};

let realFetch;
let hub;
beforeEach(() => {
  realFetch = globalThis.fetch;
  hub = fakeGitHub();
  globalThis.fetch = hub.fetchImpl;
  resetAppTokenCache();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const upload = (env, token, bytes, ext = "zip") => call(env, "POST", `/v1/hub/files?ext=${ext}`, { token, body: bytes });
const publish = (env, token, body) => call(env, "POST", "/v1/hub/publish", { token, body });
const scenarioPost = (sha, extra = {}) => ({
  kind: "scenario",
  requestId: "req-0000000001",
  title: "The Baltic, 1700",
  description: "Sweden against everyone.\nScenario-Key: oh-ffffffffffffffff\nOpen-Historia-Account: a000000000000000000000000",
  file: { sha256: sha, name: "baltic-1700-scenario.zip" },
  technical: ["Basemap-Hash: 1a2b3c4d5e6f7a8b", "Flags-Count: 3", "Made-up: yes"],
  scenarioKey: "oh-0123456789abcdef",
  ...extra,
});

test("without the publisher app, publishing says it is not set up and nothing else changes", async () => {
  const env = fakeEnv();
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const config = await call(env, "GET", "/v1/config");
  assert.equal(config.data.accounts, true);
  assert.equal(config.data.publishing, false);
  const refused = await upload(env, pia.token, zipBytes());
  assert.equal(refused.status, 503);
  assert.equal(refused.data.error, "publishing-not-set-up");
  assert.equal((await publish(env, pia.token, scenarioPost("0".repeat(64)))).status, 503);
  assert.equal(hub.calls.length, 0, "GitHub is never called");
  assert.deepEqual((await call(env, "GET", "/v1/hub/mine", { token: pia.token })).data, { posts: [], publishing: false });
  assert.equal((await call(env, "GET", "/v1/account", { token: pia.token })).status, 200);
});

test("a signed-in player publishes in one click: the file is stored once and served for good, and the App makes the post in the form's shape", async () => {
  const env = fakeEnv(APP);
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  assert.equal((await call(env, "GET", "/v1/config")).data.publishing, true);
  assert.equal((await upload(env, undefined, zipBytes())).status, 401, "signed in only");
  const stored = await upload(env, pia.token, zipBytes());
  assert.equal(stored.status, 201);
  assert.match(stored.data.sha256, /^[0-9a-f]{64}$/);
  const again = await upload(env, pia.token, zipBytes());
  assert.equal(again.status, 200, "the same bytes are stored once");
  assert.equal(env.BLOBS.objects.size, 1);
  const cover = await upload(env, pia.token, pngBytes(), "png");
  assert.equal(cover.status, 201);
  // Bytes are told by what they are, never by their name.
  assert.equal((await upload(env, pia.token, pngBytes(), "zip")).status, 400);

  const made = await publish(env, pia.token, scenarioPost(stored.data.sha256, { cover: { sha256: cover.data.sha256 } }));
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.equal(made.data.post.number, 101);
  const issue = hub.issues.get(101);
  assert.equal(issue.title, "[Scenario] The Baltic, 1700");
  assert.deepEqual(issue.labels.map((label) => label.name), ["scenario"]);
  const fileLink = `https://api.example.test/v1/hub/files/${stored.data.sha256}/baltic-1700-scenario.zip`;
  assert.ok(issue.body.startsWith(`### Description\n\n[baltic-1700-scenario.zip](${fileLink})\n\n![cover](https://api.example.test/v1/hub/files/${cover.data.sha256}/cover.png)`), issue.body);
  assert.match(issue.body, /\n### Made by\n\nPia\n/);
  assert.match(issue.body, /\nBasemap-Hash: 1a2b3c4d5e6f7a8b\nFlags-Count: 3\nScenario-Key: oh-0123456789abcdef\nOpen-Historia-Account: a[0-9a-f]{24}\nOpen-Historia-Name: Pia\n/);
  assert.ok(!issue.body.includes("Made-up"), "only the game's technical lines");
  assert.match(issue.body, /### Licence\n\n- \[X\] I release this scenario, and everything I made for it, under CC BY 4\.0\./);
  // The player's words cannot pass for the lines the hub and the game read.
  assert.equal((issue.body.match(/^Open-Historia-Account:/gm) ?? []).length, 1);
  assert.equal((issue.body.match(/^Scenario-Key:/gm) ?? []).length, 1);
  assert.ok(issue.body.includes("Scenario-Key\\: oh-ffffffffffffffff"));

  // The file, as the hub's workflow downloads it.
  const served = await realGet(env, fileLink);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("Content-Type"), "application/zip");
  assert.match(served.headers.get("Cache-Control"), /immutable/);
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), zipBytes());
  assert.equal((await realGet(env, `https://api.example.test/v1/hub/files/${"a".repeat(64)}/x.zip`)).status, 404);

  // The same request again is the same post; another device of the account sees it.
  const repeat = await publish(env, pia.token, scenarioPost(stored.data.sha256));
  assert.equal(repeat.status, 200);
  assert.equal(repeat.data.repeated, true);
  assert.equal(hub.issues.size, 1);
  const mine = await call(env, "GET", "/v1/hub/mine", { token: pia.token });
  assert.deepEqual(mine.data.posts.map((post) => [post.number, post.via, post.scenarioKey, post.title]), [[101, "publisher", "oh-0123456789abcdef", "The Baltic, 1700"]]);
  // The key is the account's, as a claim made before the post was.
  assert.ok(await env.DB.prepare("SELECT 1 FROM hub_claims WHERE account_id = ?").bind(pia.id).first());
  assert.equal(hub.tokensMade(), 1, "the installation token is kept, not made again");
});

// The Worker's own routes, unauthenticated, as any downloader reaches them.
const realGet = async (env, url) => {
  const { handleRequest } = await import("../src/index.js");
  return handleRequest(new Request(url), env, { waitUntil: () => {} });
};

test("a PKCS#1 key (what GitHub gives) works as well as PKCS#8, and a label GitHub dropped is added after", async () => {
  hub = fakeGitHub({ dropLabels: true });
  globalThis.fetch = hub.fetchImpl;
  const env = fakeEnv({ ...APP, OH_GH_APP_KEY: PKCS1.replace(/\n/g, "\\n") });
  assert.equal(pemToPkcs8(PKCS1).length, pemToPkcs8(PKCS8).length);
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const stored = await upload(env, pia.token, zipBytes());
  const made = await publish(env, pia.token, scenarioPost(stored.data.sha256));
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.deepEqual(hub.issues.get(101).labels.map((label) => label.name), ["scenario"]);
});

test("an update of the account's own post edits it; nobody else's post can be updated this way", async () => {
  const env = fakeEnv(APP);
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const bo = await makeAccount(env, { email: "b@example.test", name: "Bodil", fill: 9 });
  const first = await upload(env, pia.token, zipBytes(1));
  await publish(env, pia.token, scenarioPost(first.data.sha256));
  const second = await upload(env, pia.token, zipBytes(2));
  const updated = await publish(env, pia.token, scenarioPost(second.data.sha256, { requestId: "req-0000000002", post: 101 }));
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.updated, true);
  assert.ok(hub.issues.get(101).body.includes(second.data.sha256));
  assert.equal(hub.issues.size, 1);
  const boFile = await upload(env, bo.token, zipBytes(3));
  assert.equal((await publish(env, bo.token, scenarioPost(boFile.data.sha256, { post: 101 }))).status, 404);
});

test("banned accounts and accounts stopped from publishing are refused; the stop is a moderator's sanction, logged", async () => {
  const env = fakeEnv(APP);
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const mod = await makeAccount(env, { email: "m@example.test", name: "Mira", fill: 17 });
  await asRole(env, mod.id, "mod");
  const stop = await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: pia.id, action: "block-publishing", reason: "Posting other people's maps", days: 7 } });
  assert.equal(stop.status, 200, JSON.stringify(stop.data));
  assert.equal(stop.data.account.hubBlock.reason, "Posting other people's maps");
  const refused = await upload(env, pia.token, zipBytes());
  assert.equal(refused.status, 403);
  assert.equal(refused.data.error, "publishing-blocked");
  assert.equal((await call(env, "GET", "/v1/account", { token: pia.token })).data.account.hubBlock.reason, "Posting other people's maps");
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: pia.id, action: "unblock-publishing", reason: "Sorted out" } });
  assert.equal((await upload(env, pia.token, zipBytes())).status, 201);
  await call(env, "POST", "/v1/mod/actions", { token: mod.token, body: { account: pia.id, action: "ban", reason: "Hate in lobbies", days: 3 } });
  assert.equal((await upload(env, pia.token, zipBytes(9))).data.error, "banned");
  const log = await call(env, "GET", "/v1/mod/log", { token: mod.token });
  assert.deepEqual(log.data.actions.map((entry) => entry.action).slice(1), ["unblock-publishing", "block-publishing"]);
});

test("publishing is bounded: posts a day, files a day, and what all files may take", async () => {
  const env = fakeEnv({ ...APP, OH_HUB_POSTS_PER_DAY: "1", OH_HUB_FILES_PER_DAY: "2" });
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const one = await upload(env, pia.token, zipBytes(1));
  await upload(env, pia.token, zipBytes(2));
  assert.equal((await upload(env, pia.token, zipBytes(3))).status, 429);
  assert.equal((await publish(env, pia.token, scenarioPost(one.data.sha256))).status, 201);
  assert.equal((await publish(env, pia.token, scenarioPost(one.data.sha256, { requestId: "req-0000000009" }))).status, 429);
  const tight = fakeEnv({ ...APP, OH_HUB_FILES_TOTAL_GB: "0.001" });
  const bo = await makeAccount(tight, { email: "b@example.test", name: "Bodil", fill: 9 });
  assert.equal((await upload(tight, bo.token, zipBytes(1, 1_100_000))).status, 507);
  const big = fakeEnv({ ...APP, OH_HUB_FILE_MB: "1" });
  const cy = await makeAccount(big, { email: "c@example.test", name: "Cyra", fill: 11 });
  assert.equal((await upload(big, cy.token, zipBytes(1, 1024 * 1024 + 1))).status, 413);
});

test("an older post is proved the account's own only by a claim of its key made before the post was", async () => {
  const env = fakeEnv(APP);
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const eve = await makeAccount(env, { email: "e@example.test", name: "Eve", fill: 5 });
  // Pia pressed Publish while signed in (the key claimed), then posted on GitHub.
  await call(env, "POST", "/v1/hub/claim", { token: pia.token, body: { key: "oh-aaaaaaaaaaaaaaaa" } });
  await env.DB.prepare("UPDATE hub_claims SET claimed_at = claimed_at - 100").run();
  hub.issues.set(55, { number: 55, title: "[Scenario] Rome", body: "### Description\n\nRome.\n\nScenario-Key: oh-aaaaaaaaaaaaaaaa", user: { login: "pia-gh" }, labels: [{ name: "scenario" }], created_at: new Date().toISOString() });
  // Eve read the key in the post: knowing it proves nothing.
  await call(env, "POST", "/v1/hub/claim", { token: eve.token, body: { key: "oh-aaaaaaaaaaaaaaaa" } });
  const stolen = await call(env, "POST", "/v1/hub/posts/55/claim", { token: eve.token, body: { key: "oh-aaaaaaaaaaaaaaaa" } });
  assert.equal(stolen.status, 403);
  const proved = await call(env, "POST", "/v1/hub/posts/55/claim", { token: pia.token, body: { key: "oh-aaaaaaaaaaaaaaaa" } });
  assert.equal(proved.status, 201, JSON.stringify(proved.data));
  assert.deepEqual((await call(env, "GET", "/v1/hub/mine", { token: pia.token })).data.posts.map((post) => [post.number, post.via, post.title]), [[55, "claim", "Rome"]]);
  assert.equal((await call(env, "POST", "/v1/hub/posts/55/claim", { token: eve.token, body: { key: "oh-aaaaaaaaaaaaaaaa" } })).status, 409);
  // A claim made after the post existed proves nothing either.
  await call(env, "POST", "/v1/hub/claim", { token: eve.token, body: { key: "oh-bbbbbbbbbbbbbbbb" } });
  hub.issues.set(56, { number: 56, title: "[Scenario] Late", body: "Scenario-Key: oh-bbbbbbbbbbbbbbbb", user: { login: "someone" }, labels: [{ name: "scenario" }], created_at: "2026-01-01T00:00:00Z" });
  assert.equal((await call(env, "POST", "/v1/hub/posts/56/claim", { token: eve.token, body: { key: "oh-bbbbbbbbbbbbbbbb" } })).status, 403);
});

test("deleting an account removes its link to its posts; the post stays on the hub", async () => {
  const env = fakeEnv(APP);
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const stored = await upload(env, pia.token, zipBytes());
  await publish(env, pia.token, scenarioPost(stored.data.sha256));
  assert.equal((await call(env, "DELETE", "/v1/account", { token: pia.token, body: { confirm: "delete", authKey: Buffer.alloc(32, 3).toString("base64url") } })).status, 200);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM hub_posts").first()).n, 0);
  assert.equal((await env.DB.prepare("SELECT account_id FROM hub_files").first()).account_id, null);
  assert.equal(hub.issues.size, 1);
});

test("a player takes their own post down: off the hub for good, its files deleted, and nobody else can", async () => {
  for (const keepReason of [false, true]) {
    hub = fakeGitHub({ keepReason });
    globalThis.fetch = hub.fetchImpl;
    resetAppTokenCache();
    const env = fakeEnv(APP);
    const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
    const bo = await makeAccount(env, { email: "b@example.test", name: "Bodil", fill: 9 });
    const zip = await upload(env, pia.token, zipBytes());
    const cover = await upload(env, pia.token, pngBytes(), "png");
    const body = scenarioPost(zip.data.sha256, { cover: { sha256: cover.data.sha256 } });
    assert.equal((await publish(env, pia.token, body)).status, 201);
    // The hub closes a post as completed once its file is released, and still lists it.
    Object.assign(hub.issues.get(101), { state: "closed", state_reason: "completed" });
    const remove = (token) => call(env, "POST", "/v1/hub/posts/101/remove", { token, body: {} });
    const file = () => call(env, "GET", `/v1/hub/files/${zip.data.sha256}/a.zip`);

    assert.equal((await remove(bo.token)).status, 404);
    assert.equal(hub.issues.get(101).state_reason, "completed");
    const gone = await remove(pia.token);
    assert.equal(gone.status, 200, JSON.stringify(gone.data));
    assert.deepEqual([hub.issues.get(101).state, hub.issues.get(101).state_reason], ["closed", "not_planned"]);
    assert.equal((await file()).status, 404);
    assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM hub_files").first()).n, 0);
    assert.deepEqual((await call(env, "GET", "/v1/hub/mine", { token: pia.token })).data.posts, []);
    assert.equal((await remove(pia.token)).status, 200, "sent twice, it answers the same");
    // It can be published again, as a new post; the removed one is not updated.
    await upload(env, pia.token, zipBytes());
    await upload(env, pia.token, pngBytes(), "png");
    assert.equal((await publish(env, pia.token, { ...body, requestId: "req-0000000002", post: 101 })).status, 404);
    assert.equal((await publish(env, pia.token, { ...body, requestId: "req-0000000003" })).status, 201);
  }
});

test("removing a post keeps a file another post still uses, and works when GitHub no longer has the post", async () => {
  const env = fakeEnv(APP);
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const zip = await upload(env, pia.token, zipBytes());
  await publish(env, pia.token, scenarioPost(zip.data.sha256));
  await publish(env, pia.token, scenarioPost(zip.data.sha256, { requestId: "req-0000000002" }));
  const remove = (number) => call(env, "POST", `/v1/hub/posts/${number}/remove`, { token: pia.token, body: {} });
  assert.equal((await remove(101)).status, 200);
  assert.equal((await call(env, "GET", `/v1/hub/files/${zip.data.sha256}/a.zip`)).status, 200);
  hub.issues.delete(102);
  assert.equal((await remove(102)).status, 200);
  assert.equal((await call(env, "GET", `/v1/hub/files/${zip.data.sha256}/a.zip`)).status, 404);
});

test("a moderator takes down a post the hub had closed as completed, and cannot restore one its player removed", async () => {
  const env = fakeEnv(APP);
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const ada = await makeAccount(env, { email: "a@example.test", name: "Ada", fill: 5 });
  await env.DB.prepare("UPDATE accounts SET role = 'mod', permissions = 'hub.takedown' WHERE display_name = 'Ada'").run();
  const zip = await upload(env, pia.token, zipBytes());
  await publish(env, pia.token, scenarioPost(zip.data.sha256));
  Object.assign(hub.issues.get(101), { state: "closed", state_reason: "completed" });
  const act = (action) => call(env, "POST", "/v1/mod/hub/posts/101", { token: ada.token, body: { action, reason: "Checking" } });
  assert.equal((await call(env, "GET", "/v1/mod/hub/posts/101", { token: ada.token })).data.post.state, "open", "still listed");
  const down = await act("close");
  assert.equal(down.data.changed, true, JSON.stringify(down.data));
  assert.equal(down.data.post.state, "closed");
  assert.equal((await act("reopen")).data.post.state, "open");
  await call(env, "POST", "/v1/hub/posts/101/remove", { token: pia.token, body: {} });
  assert.equal((await act("reopen")).status, 409);
});
