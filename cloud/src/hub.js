/*! Open Historia — moderating the community hub's posts from the cloud: labels, taking down, locking © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Community tab's posts are GitHub issues of the hub repository
// (Open-Historia/Open-historia-scenarios). Its own workflows decide what the
// game lists: a post labelled "review" leaves circulation, a closed one leaves
// the index, a "pinned" one is shown first. So moderating a post is changing
// its labels, its state or its lock on GitHub, which these routes do with a
// token of the server's own (OH_HUB_TOKEN, SETUP.md "The hub's token"). A
// change made with that token is an ordinary user's change to GitHub, so it
// starts the hub's workflows exactly as a maintainer's click would (one made
// with a workflow's GITHUB_TOKEN would not).
//
// Who may do what is a permission each (permissions.js): hub.review (put a
// post under review and take it off, which the moderator preset holds),
// hub.pin, hub.labels (any other label of the hub), hub.takedown (close a
// post and restore it) and hub.lock (its comments). The server checks it at
// every call (the account read again from the database); the pages only hide
// what the server would refuse. Labels are only the hub's
// existing ones: nothing here makes a new label.
//
// The token is the publisher app's when it is set up (githubApp.js), else
// OH_HUB_TOKEN. Without either every route but the status says the tools are not set up
// (503), and the status says so too, so the pages hide them; nothing else in
// the Worker depends on it. Every change is a row of mod_actions with its
// reason, as every other moderator's action is.

import { logAction, needReason } from "./moderation.js";
import { appReady, githubCall, isTakenDown, takeDownIssue } from "./githubApp.js";
import { fail, json, readJson } from "./http.js";
import { requirePermission } from "./permissions.js";

export const HUB_REVIEW_LABEL = "review";
export const HUB_PINNED_LABEL = "pinned";
export const HUB_ACTIONS = Object.freeze(["add-label", "remove-label", "close", "reopen", "lock", "unlock"]);
const HUB_PERMISSIONS = ["hub.review", "hub.pin", "hub.labels", "hub.takedown", "hub.lock"];
const PAGE_SIZE = 30;

// What an account's permissions let it do to a post.
export const hubRights = (permissions = []) => {
  const has = (name) => permissions.includes(name);
  const rights = { review: has("hub.review"), pin: has("hub.pin"), labels: has("hub.labels"), close: has("hub.takedown"), lock: has("hub.lock") };
  return { view: Object.values(rights).some(Boolean), ...rights };
};
// The permission an action needs.
export const hubPermissionFor = (action, label) => {
  if (action === "add-label" || action === "remove-label") {
    if (label === HUB_REVIEW_LABEL) return "hub.review";
    if (label === HUB_PINNED_LABEL) return "hub.pin";
    return "hub.labels";
  }
  if (action === "close" || action === "reopen") return "hub.takedown";
  return "hub.lock";
};

const hubReady = (config) => Boolean((appReady(config) || config.hubToken) && config.hubRepo);
const requireHub = (config) => {
  if (!hubReady(config)) fail(503, "hub-not-set-up", "The community hub tools are not set up on this server.");
};

const github = (config, path, options) => githubCall(config, path, options);

const repoPath = (config) => `/repos/${config.hubRepo}`;

// The hub's labels, read from GitHub (a few minutes per isolate): only these
// may be put on a post.
let labelCache = { repo: "", at: 0, labels: [] };
export const resetHubLabelCache = () => { labelCache = { repo: "", at: 0, labels: [] }; };
const hubLabels = async (config) => {
  if (labelCache.repo === config.hubRepo && Date.now() - labelCache.at < 10 * 60_000) return labelCache.labels;
  const list = await github(config, `${repoPath(config)}/labels?per_page=100`);
  const labels = (Array.isArray(list) ? list : []).map((label) => ({ name: String(label.name), description: String(label.description || ""), color: String(label.color || "") }));
  labelCache = { repo: config.hubRepo, at: Date.now(), labels };
  return labels;
};

// A post the publisher app made names its player in its own lines (publish.js).
const publisherName = (issue) => (issue.user?.type === "Bot" || /\[bot\]$/i.test(String(issue.user?.login ?? ""))
  ? /^[ \t]*Open-Historia-Name:[ \t]*(.{1,40}?)[ \t]*$/im.exec(String(issue.body ?? ""))?.[1] ?? ""
  : "");

export const postOut = (issue) => ({
  number: Number(issue.number),
  title: String(issue.title ?? "").trim() || "A post with no title",
  author: publisherName(issue) || issue.user?.login || "a deleted GitHub account",
  labels: (issue.labels ?? []).map((label) => String(label?.name ?? label)),
  // "closed" is taken down; a post the hub closed once released is still listed.
  state: isTakenDown(issue) ? "closed" : "open",
  stateReason: issue.state_reason || "",
  locked: Boolean(issue.locked),
  comments: Number(issue.comments || 0),
  createdAt: issue.created_at || "",
  url: issue.html_url || "",
});

const postNumber = (raw) => {
  const number = Number(raw);
  if (!Number.isInteger(number) || number < 1 || number > 10_000_000) fail(400, "bad-post", "Choose a post.");
  return number;
};

const loadIssue = async (config, number) => {
  const issue = await github(config, `${repoPath(config)}/issues/${number}`);
  if (!issue || issue.pull_request) fail(404, "no-post", "That post is not on the hub.");
  return issue;
};

// GET /v1/mod/hub: whether the tools are set up, and what this moderator may do.
export const hubStatus = async (request, env, config, auth) => {
  const moderator = await requirePermission(env, config, auth, HUB_PERMISSIONS, { any: true });
  const base = { role: moderator.role, permissions: moderator.permissions, rights: hubRights(moderator.permissions) };
  if (!hubReady(config)) return json({ ready: false, ...base, labels: [] });
  let labels = [];
  try {
    labels = await hubLabels(config);
  } catch (error) {
    return json({ ready: false, ...base, labels: [], problem: error?.message || "GitHub could not be reached." });
  }
  return json({ ready: true, ...base, labels, url: `https://github.com/${config.hubRepo}` });
};

// What a search may hold, as GitHub's search reads it: words of the title,
// with nothing that would change the query.
const searchWords = (value) => String(value ?? "").replace(/["\\:]/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 100);

// GET /v1/mod/hub/posts?q=&label=&author=&state=open|closed|all&page=
export const listHubPosts = async (request, env, config, auth, url) => {
  await requirePermission(env, config, auth, HUB_PERMISSIONS, { any: true });
  requireHub(config);
  const params = url.searchParams;
  const terms = [`repo:${config.hubRepo}`, "is:issue"];
  const state = params.get("state");
  if (state === "closed") terms.push('reason:"not planned"');
  if (state === "open") terms.push('-reason:"not planned"');
  const label = params.get("label") || "";
  if (label) {
    if (!(await hubLabels(config)).some((entry) => entry.name === label)) fail(400, "bad-label", "That is not one of the hub's labels.");
    terms.push(`label:"${label.replace(/"/g, "")}"`);
  }
  const author = params.get("author") || "";
  if (author) {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(author)) fail(400, "bad-author", "That is not a GitHub user name.");
    terms.push(`author:${author}`);
  }
  const words = searchWords(params.get("q"));
  if (words) terms.push(`${words} in:title`);
  const page = Math.min(30, Math.max(1, Math.floor(Number(params.get("page")) || 1)));
  const query = new URLSearchParams({ q: terms.join(" "), sort: "created", order: "desc", per_page: String(PAGE_SIZE), page: String(page) });
  const found = await github(config, `/search/issues?${query}`);
  const items = (found?.items ?? []).filter((issue) => !issue.pull_request);
  const total = Math.min(1000, Number(found?.total_count || 0));
  return json({ posts: items.map(postOut), page, more: page * PAGE_SIZE < total, total });
};

// GET /v1/mod/hub/posts/:number
export const getHubPost = async (request, env, config, auth, raw) => {
  await requirePermission(env, config, auth, HUB_PERMISSIONS, { any: true });
  requireHub(config);
  return json({ post: postOut(await loadIssue(config, postNumber(raw))) });
};

// POST /v1/mod/hub/posts/:number { action, label?, reason }
export const actOnHubPost = async (request, env, config, auth, raw) => {
  const body = await readJson(request, 8 * 1024);
  const action = String(body.action ?? "");
  if (!HUB_ACTIONS.includes(action)) fail(400, "bad-action", "Unknown action.");
  const label = action.endsWith("-label") ? String(body.label ?? "") : "";
  const moderator = await requirePermission(env, config, auth, hubPermissionFor(action, label));
  requireHub(config);
  const number = postNumber(raw);
  const reason = needReason(body);
  if (label && !(await hubLabels(config)).some((entry) => entry.name === label)) fail(400, "bad-label", "That is not one of the hub's labels.");
  const issue = await loadIssue(config, number);
  const before = postOut(issue);
  const base = `${repoPath(config)}/issues/${number}`;
  let changed = true;
  switch (action) {
    case "add-label":
      if (before.labels.includes(label)) changed = false;
      else await github(config, `${base}/labels`, { method: "POST", body: { labels: [label] } });
      break;
    case "remove-label":
      if (!before.labels.includes(label)) changed = false;
      else await github(config, `${base}/labels/${encodeURIComponent(label)}`, { method: "DELETE" });
      break;
    case "close":
      if (before.state === "closed") changed = false;
      else await takeDownIssue(config, number);
      break;
    case "reopen":
      if (before.state === "open") changed = false;
      else if (await env.DB.prepare("SELECT post FROM hub_posts WHERE post = ? AND removed_at IS NOT NULL").bind(number).first()) {
        // Its player removed it, and its files with it (publish.js removeHubPost).
        fail(409, "removed", "The player who published this post removed it, so it cannot be restored.");
      } else await github(config, base, { method: "PATCH", body: { state: "open" } });
      break;
    case "lock":
      if (before.locked) changed = false;
      else await github(config, `${base}/lock`, { method: "PUT", body: {} });
      break;
    case "unlock":
      if (!before.locked) changed = false;
      else await github(config, `${base}/lock`, { method: "DELETE" });
      break;
    default:
      fail(400, "bad-action", "Unknown action.");
  }
  if (!changed) return json({ ok: true, changed: false, post: before });
  await logAction(env, moderator, null, `hub-${action}`, reason, { post: number, title: before.title, ...(label ? { label } : {}) });
  return json({ ok: true, changed: true, post: postOut(await loadIssue(config, number)) });
};
