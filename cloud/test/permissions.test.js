/*! Open Historia — permissions granted per account: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/permissions.test.js
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { resetHubLabelCache } from "../src/hub.js";
import { PERMISSIONS, PRESETS } from "../src/permissions.js";
import { verifyJwt } from "../src/tokens.js";
import { SECRET, fakeEnv } from "./fakeCloud.js";
import { asRole, call, makeAccount } from "./helpers.js";

const REPO = "Open-Historia/Open-historia-scenarios";
let realFetch;
beforeEach(() => {
  realFetch = globalThis.fetch;
  resetHubLabelCache();
  const issue = { number: 42, title: "[Scenario] Rome", body: "", user: { login: "author1" }, labels: [{ name: "scenario" }], state: "open", locked: false, created_at: "2026-11-01T00:00:00Z" };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = init.method || "GET";
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.pathname === `/repos/${REPO}/labels`) return json(["scenario", "pinned", "review"].map((name) => ({ name })));
    if (url.pathname === `/repos/${REPO}/issues/42` && method === "GET") return json(issue);
    if (url.pathname === `/repos/${REPO}/issues/42/labels` && method === "POST") {
      issue.labels.push(...JSON.parse(init.body).labels.map((name) => ({ name })));
      return json(issue.labels);
    }
    return json({ message: "Not Found" }, 404);
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const setup = async () => {
  const env = fakeEnv({ OH_HUB_TOKEN: "github_pat_test" });
  const pia = await makeAccount(env, { email: "p@example.test", name: "Pia", fill: 3 });
  const mira = await makeAccount(env, { email: "m@example.test", name: "Mira", fill: 17 });
  const ada = await makeAccount(env, { email: "a@example.test", name: "Ada", fill: 29 });
  const bo = await makeAccount(env, { email: "b@example.test", name: "Bodil", fill: 41 });
  return { env: { ...env, OH_ADMIN_ACCOUNTS: ada.id }, pia, mira, ada, bo };
};
const grant = (env, token, account, permissions, reason = "Helping with the hub") =>
  call(env, "POST", "/v1/mod/actions", { token, body: { account, action: "set-permissions", permissions, reason } });

test("an administrator grants one permission; it works at once, nothing else does, and taking it away counts at once", async () => {
  const { env, pia, ada } = await setup();
  assert.equal((await call(env, "GET", "/v1/mod/hub", { token: pia.token })).status, 403);
  const given = await grant(env, ada.token, pia.id, ["hub.pin", "made.up", "admin"]);
  assert.equal(given.status, 200, JSON.stringify(given.data));
  assert.deepEqual(given.data.account.permissions, ["hub.pin"], "only known permissions; administrator is never one");
  const status = await call(env, "GET", "/v1/mod/hub", { token: pia.token });
  assert.deepEqual(status.data.rights, { view: true, review: false, pin: true, labels: false, close: false, lock: false });
  const pin = await call(env, "POST", "/v1/mod/hub/posts/42", { token: pia.token, body: { action: "add-label", label: "pinned", reason: "Featured" } });
  assert.equal(pin.status, 200);
  assert.equal((await call(env, "POST", "/v1/mod/hub/posts/42", { token: pia.token, body: { action: "add-label", label: "review", reason: "Checking" } })).status, 403);
  assert.equal((await call(env, "GET", "/v1/mod/reports", { token: pia.token })).status, 403, "reports are a permission of their own");
  assert.equal((await call(env, "GET", "/v1/mod/log", { token: pia.token })).status, 200, "anyone with a permission reads the log");
  const account = await call(env, "GET", "/v1/account", { token: pia.token });
  assert.deepEqual(account.data.account.permissions, ["hub.pin"]);
  await grant(env, ada.token, pia.id, []);
  assert.equal((await call(env, "GET", "/v1/mod/hub", { token: pia.token })).status, 403, "taken away at once, whatever the token says");
  const log = await call(env, "GET", "/v1/mod/log", { token: ada.token });
  const grants = log.data.actions.filter((entry) => entry.action === "set-permissions");
  assert.deepEqual(grants.map((entry) => [entry.account.name, entry.detail.added, entry.detail.removed]), [["Pia", [], ["hub.pin"]], ["Pia", ["hub.pin"], []]]);
});

test("permissions ride in the access token for the game to show; the moderator preset is what moderators had", async () => {
  const { env, pia, ada } = await setup();
  await grant(env, ada.token, pia.id, PRESETS.moderator);
  const renewed = await call(env, "POST", "/v1/auth/refresh", { body: { refresh: pia.refresh } });
  const claims = await verifyJwt(SECRET, renewed.data.access);
  assert.deepEqual(claims.perms, [...PRESETS.moderator]);
  assert.equal(claims.role, "mod");
  const adaClaims = await verifyJwt(SECRET, (await call(env, "POST", "/v1/auth/refresh", { body: { refresh: ada.refresh } })).data.access);
  assert.deepEqual(adaClaims.perms, [...PERMISSIONS], "an administrator holds every permission");
  const me = await call(env, "GET", "/v1/mod/me", { token: pia.token });
  assert.deepEqual(me.data.permissions, [...PRESETS.moderator]);
  assert.equal(me.data.admin, false);
});

test("a granter who is not an administrator grants only what they hold, never the right to grant, never to themselves or another granter", async () => {
  const { env, pia, mira, ada, bo } = await setup();
  await grant(env, ada.token, mira.id, [...PRESETS.moderator, "permissions.grant"]);
  assert.equal((await grant(env, mira.token, pia.id, ["sanctions.warn"])).status, 200);
  assert.equal((await grant(env, mira.token, pia.id, ["sanctions.warn", "hub.pin"])).status, 403, "not held");
  assert.equal((await grant(env, mira.token, pia.id, ["permissions.grant"])).status, 403, "an administrator's to grant");
  assert.equal((await grant(env, mira.token, mira.id, [...PRESETS.moderator, "permissions.grant", "hub.pin"])).status, 403, "not their own");
  assert.equal((await grant(env, mira.token, ada.id, [])).status, 403, "never an administrator's");
  await grant(env, ada.token, bo.id, ["permissions.grant"]);
  assert.equal((await grant(env, mira.token, bo.id, [])).status, 403, "never another granter's");
  assert.equal((await grant(env, pia.token, bo.id, [])).status, 403, "without permissions.grant, nothing");
  // Someone with permissions is acted on by an administrator only (a warning aside).
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: mira.token, body: { account: pia.id, action: "mute", reason: "Spam", days: 1 } })).status, 403);
  assert.equal((await call(env, "POST", "/v1/mod/actions", { token: ada.token, body: { account: pia.id, action: "mute", reason: "Spam", days: 1 } })).status, 200);
});

test("each moderation action needs its own permission", async () => {
  const { env, pia, mira, ada } = await setup();
  await grant(env, ada.token, mira.id, ["sanctions.warn"]);
  const act = (action, extra = {}) => call(env, "POST", "/v1/mod/actions", { token: mira.token, body: { account: pia.id, action, reason: "Testing it", ...extra } });
  assert.equal((await act("warn")).status, 200);
  assert.equal((await act("ban", { days: 1 })).status, 403);
  assert.equal((await act("rename")).status, 403);
  assert.equal((await act("reset-stats")).status, 403);
  assert.equal((await act("delete-account", { confirm: "Pia" })).status, 403);
  assert.equal((await call(env, "GET", "/v1/mod/admin/accounts", { token: mira.token })).status, 403);
  await grant(env, ada.token, mira.id, ["sanctions.warn", "accounts.list"]);
  const listed = await call(env, "GET", "/v1/mod/admin/accounts", { token: mira.token });
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.data.accounts.find((entry) => entry.name === "Mira").permissions, ["sanctions.warn", "accounts.list"]);
  // A moderator made the old way keeps the preset.
  await asRole(env, pia.id, "mod");
  assert.equal((await call(env, "GET", "/v1/mod/reports", { token: pia.token })).status, 200);
});
