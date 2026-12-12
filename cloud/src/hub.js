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
// Who may do what (HUB_RIGHTS): a moderator may put a post under review and
// take it off review, which is reversible and is what the label exists for;
// an administrator may do everything else too: pin, any other label of the
// hub, take a post down (close) and restore it, lock and unlock its comments.
// The server checks it at every call (the role read again from the database);
// the pages only hide what the server would refuse. Labels are only the hub's
// existing ones: nothing here makes a new label.
//
// Without the token every route but the status says the tools are not set up
// (503), and the status says so too, so the pages hide them; nothing else in
// the Worker depends on it. Every change is a row of mod_actions with its
// reason, as every other moderator's action is.

import { requireModerator, logAction, needReason } from "./moderation.js";
import { fail, json, readJson } from "./http.js";

const GITHUB = "https://api.github.com";
export const HUB_REVIEW_LABEL = "review";
export const HUB_PINNED_LABEL = "pinned";
export const HUB_ACTIONS = Object.freeze(["add-label", "remove-label", "close", "reopen", "lock", "unlock"]);
const PAGE_SIZE = 30;

// What a role may do to a post. Everything a moderator may not is an administrator's.
export const hubRights = (role) => {
  const admin = role === "admin";
  return { view: true, review: true, pin: admin, labels: admin, close: admin, lock: admin };
};
const allowed = (role, action, label) => {
  const rights = hubRights(role);
  if (action === "add-label" || action === "remove-label") {
    if (label === HUB_REVIEW_LABEL) return rights.review;
    if (label === HUB_PINNED_LABEL) return rights.pin;
    return rights.labels;
  }
  if (action === "close" || action === "reopen") return rights.close;
  return rights.lock;
};

const hubReady = (config) => Boolean(config.hubToken && config.hubRepo);
const requireHub = (config) => {
  if (!hubReady(config)) fail(503, "hub-not-set-up", "The community hub tools are not set up on this server.");
};

// One GitHub REST call with the hub's token. GitHub's own words never reach
// a moderator as they are: a refused token is the owner's to fix.
const github = async (config, path, { method = "GET", body } = {}) => {
  let response;
  try {
    response = await fetch(`${GITHUB}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${config.hubToken}`,
        "User-Agent": "open-historia-cloud",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    fail(502, "hub-unreachable", "GitHub could not be reached. Try again in a moment.");
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (response.ok) return data;
  if (response.status === 404) fail(404, "no-post", "That post is not on the hub.");
  if (response.status === 401) fail(502, "hub-token", "GitHub refused the hub's token. The server's owner should check it.");
  if (response.status === 403 || response.status === 429) {
    const limited = response.headers.get("x-ratelimit-remaining") === "0" || response.status === 429;
    fail(limited ? 429 : 502, limited ? "hub-busy" : "hub-token", limited ? "GitHub asks us to slow down. Try again in a few minutes." : "GitHub refused the hub's token for that. The server's owner should check its permissions.");
  }
  if (response.status === 422) fail(400, "hub-refused", "GitHub refused that change.");
  fail(502, "hub-error", "GitHub answered with an error. Try again in a moment.");
};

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

export const postOut = (issue) => ({
  number: Number(issue.number),
  title: String(issue.title ?? "").trim() || "A post with no title",
  author: issue.user?.login || "a deleted GitHub account",
  labels: (issue.labels ?? []).map((label) => String(label?.name ?? label)),
  state: issue.state === "closed" ? "closed" : "open",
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
  const moderator = await requireModerator(env, config, auth);
  if (!hubReady(config)) return json({ ready: false, role: moderator.role, rights: hubRights(moderator.role), labels: [] });
  let labels = [];
  try {
    labels = await hubLabels(config);
  } catch (error) {
    return json({ ready: false, role: moderator.role, rights: hubRights(moderator.role), labels: [], problem: error?.message || "GitHub could not be reached." });
  }
  return json({ ready: true, role: moderator.role, rights: hubRights(moderator.role), labels, url: `https://github.com/${config.hubRepo}` });
};

// What a search may hold, as GitHub's search reads it: words of the title,
// with nothing that would change the query.
const searchWords = (value) => String(value ?? "").replace(/["\\:]/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 100);

// GET /v1/mod/hub/posts?q=&label=&author=&state=open|closed|all&page=
export const listHubPosts = async (request, env, config, auth, url) => {
  await requireModerator(env, config, auth);
  requireHub(config);
  const params = url.searchParams;
  const terms = [`repo:${config.hubRepo}`, "is:issue"];
  const state = params.get("state");
  if (state === "open" || state === "closed") terms.push(`is:${state}`);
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
  await requireModerator(env, config, auth);
  requireHub(config);
  return json({ post: postOut(await loadIssue(config, postNumber(raw))) });
};

// POST /v1/mod/hub/posts/:number { action, label?, reason }
export const actOnHubPost = async (request, env, config, auth, raw) => {
  const body = await readJson(request, 8 * 1024);
  const moderator = await requireModerator(env, config, auth);
  requireHub(config);
  const number = postNumber(raw);
  const action = String(body.action ?? "");
  if (!HUB_ACTIONS.includes(action)) fail(400, "bad-action", "Unknown action.");
  const label = action.endsWith("-label") ? String(body.label ?? "") : "";
  if (!allowed(moderator.role, action, label)) fail(403, "not-administrator", "Only an administrator can do that.");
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
      else await github(config, base, { method: "PATCH", body: { state: "closed", state_reason: "not_planned" } });
      break;
    case "reopen":
      if (before.state === "open") changed = false;
      else await github(config, base, { method: "PATCH", body: { state: "open" } });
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
