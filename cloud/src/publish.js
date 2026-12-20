/*! Open Historia — publishing to the community hub through the server, and the posts an account made © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The owner, 2026-12-12: "can you use that so people can publish scenarios in
// one click by having cloudflare do it for them?" — the post made by a GitHub
// App, "but the game recognises it as being posted by whoever made the
// scenario so in the made by thing it says the person and its connected to
// that persons account". Only for signed-in accounts; a player without one
// keeps the GitHub route.
//
//   POST /v1/hub/files?ext=zip|png|jpg|webp   the file's bytes; stored once in
//        R2 under its SHA-256 (hub/files/<sha256>.<ext>) and served publicly,
//        until the post is removed, at GET /v1/hub/files/<sha256>/<name>.<ext>: the address the
//        post names, which the hub's workflow downloads, checks and copies
//        into its releases like any file dragged into a post.
//   POST /v1/hub/publish   the post itself, made by the publisher app with the
//        fields and body the hub's issue form makes (Description with the file,
//        Made by, the technical lines, the licence ticked), and two lines only
//        the App can write, which the hub reads for posts the App made:
//        Open-Historia-Account (the account id) and Open-Historia-Name (its
//        display name, what "Made by" shows). With `post`, the account's own
//        post made this way gets the new file instead (an update).
//   GET  /v1/hub/mine      the posts this account made or proved its own:
//        how every device signed in to it recognises them, and reads the
//        suggestions on them, with no sync and no "Link my post".
//   POST /v1/hub/posts/:n/claim { key }   an older post, made on GitHub, proved
//        this account's own: its Scenario-Key was claimed by this account
//        BEFORE the post was made (POST /v1/hub/claim, which Publish sends
//        while signed in). The key is written in the post for everyone to
//        read, so knowing it proves nothing by itself; a claim made before the
//        post existed does.
//   POST /v1/hub/posts/:n/remove   takes one of the account's own posts down
//        (the owner, 2026-12-19: "you should also be able to one click remove
//        scenarios youve uploaded"): closed as "not planned", which takes it
//        and its file off the hub, and the files stored here deleted.
//
// Every write is one of the account's changes of the day (index.js), and is
// bounded besides: files and bytes a day, posts a day, and what all published
// files may take together. A banned account, and one stopped from publishing
// (moderation.js "block-publishing"), is refused.

import { loadAccount, nowSeconds } from "./accounts.js";
import { appReady, githubCall, installationToken, takeDownIssue } from "./githubApp.js";
import { fail, json, readJson } from "./http.js";
import { inForce, sha256Hex, toHex } from "./tokens.js";

// What a published file may be, told by its first bytes, never its name.
export const FILE_TYPES = Object.freeze({
  zip: { type: "application/zip", magic: (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 },
  png: { type: "image/png", magic: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  jpg: { type: "image/jpeg", magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  webp: { type: "image/webp", magic: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
});
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const SHA = /^[0-9a-f]{64}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

// The kinds that may be published this way, with what the hub's issue form
// for each writes. Scenarios first; flags, mods and basemaps keep the GitHub
// route for now.
const KINDS = Object.freeze({
  scenario: {
    label: "scenario",
    titlePrefix: "[Scenario] ",
    file: "zip",
    licence: "I release this scenario, and everything I made for it, under CC BY 4.0. I made it myself or have the right to share it under this licence.",
    technicalHeading: "Basemap info (auto-filled — leave blank)",
  },
});

// i18n-ignore: lines of the hub's post format, read by the hub and the game.
export const ACCOUNT_LINE = "Open-Historia-Account";
export const NAME_LINE = "Open-Historia-Name";

export const fileKey = (sha, ext) => `hub/files/${sha}.${ext}`;
export const fileUrl = (config, sha, ext, name) => `${config.publicUrl}/v1/hub/files/${sha}/${name}`;

const clean = (value, max) => String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, (char) => (char === "\n" ? "\n" : "")).replace(/\r/g, "").trim().slice(0, max);

// The lines the hub and the game read from anywhere in a post: a player's own
// text may not pass for one, so in a description the colon of such a line is
// escaped (Markdown still shows it as written).
const MACHINE_LINE = /^([ \t]*(?:Scenario-Key|Flags-Count|Basemap-Hash|Basemap-Kind|Flag-Code|Flag-Polity|Open-Historia-[A-Za-z-]+)[ \t]*):/gim;
export const plainText = (text) => text.replace(MACHINE_LINE, "$1\\:");

// The technical lines the game writes (hubPosts.js, communityHub.jsx), each
// checked for its own form; anything else is left out.
const TECHNICAL = {
  "Basemap-Hash": /^[0-9a-f]{8,128}$/i,
  "Basemap-Kind": /^[a-z-]{2,20}$/,
  "Flags-Count": /^\d{1,5}$/,
};
const technicalLines = (raw) => {
  const out = [];
  for (const line of Array.isArray(raw) ? raw.slice(0, 8) : []) {
    const match = /^([A-Za-z-]+):\s*(\S{1,128})$/.exec(String(line ?? "").trim());
    if (match && TECHNICAL[match[1]]?.test(match[2]) && !out.some((entry) => entry.startsWith(`${match[1]}:`))) out.push(`${match[1]}: ${match[2]}`);
  }
  return out;
};

// --- Who may publish -----------------------------------------------------------------

export const hubBlockView = (row, now = nowSeconds()) => (inForce(row?.hub_block_until, now)
  ? { until: Number(row.hub_block_until), forGood: Number(row.hub_block_until) >= 253_402_300_799, reason: row.hub_block_reason || "" }
  : null);

const requirePublisher = async (env, config, auth) => {
  if (!appReady(config)) fail(503, "publishing-not-set-up", "Publishing through your account is not set up on this server. Publish on GitHub instead.");
  const row = await loadAccount(env.DB, auth.sub);
  if (!row) fail(401, "deleted", "This account no longer exists.");
  const now = nowSeconds();
  if (inForce(row.mp_ban_until, now)) fail(403, "banned", "Your account is banned, so it cannot publish.");
  if (hubBlockView(row, now)) fail(403, "publishing-blocked", `Your account may not publish to the hub${row.hub_block_reason ? `: ${row.hub_block_reason}` : "."}`);
  return row;
};

// --- Files ---------------------------------------------------------------------------

// GET /v1/hub/files/<sha256>/<name>.<ext>: public, the same bytes for good.
export const serveHubFile = async (request, env, sha, name) => {
  const ext = /\.([a-z]{3,4})$/.exec(name)?.[1] ?? "";
  if (!SHA.test(sha) || !FILE_NAME.test(name) || !FILE_TYPES[ext]) fail(404, "not-found", "There is nothing here.");
  const object = await env.BLOBS.get(fileKey(sha, ext));
  if (!object) fail(404, "not-found", "There is nothing here.");
  const headers = {
    "Content-Type": FILE_TYPES[ext].type,
    "Content-Length": String(object.size),
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Disposition": `attachment; filename="${name}"`,
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
  return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers });
};

// POST /v1/hub/files?ext=zip&name=<name>: the bytes, as they are.
export const uploadHubFile = async (request, env, config, auth, url) => {
  const row = await requirePublisher(env, config, auth);
  const ext = String(url.searchParams.get("ext") || "");
  const kind = FILE_TYPES[ext];
  if (!kind) fail(400, "bad-file", "That kind of file cannot be published.");
  const limit = ext === "zip" ? config.hubFileMaxBytes : Math.min(IMAGE_MAX_BYTES, config.hubFileMaxBytes);
  const declared = Number(request.headers.get("Content-Length") || 0);
  const tooLarge = () => fail(413, "too-large", `That file is larger than ${Math.round(limit / 1e6)} MB, which the hub takes at most.`);
  if (declared > limit) tooLarge();
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > limit) tooLarge();
  if (bytes.length < 16 || !kind.magic(bytes)) fail(400, "bad-file", "That file is not what it says it is.");
  const sha = await sha256Hex(bytes);
  const db = env.DB;
  const known = await db.prepare("SELECT sha256 FROM hub_files WHERE sha256 = ?").bind(sha).first();
  if (!known) {
    const now = nowSeconds();
    const mine = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS b FROM hub_files WHERE account_id = ? AND created_at > ?").bind(row.id, now - 86_400).first();
    if (Number(mine?.n || 0) >= config.hubFilesPerDay || Number(mine?.b || 0) + bytes.length > config.hubBytesPerDay) {
      fail(429, "publish-limit", "You have published as much as you can today. Try again tomorrow.");
    }
    const all = await db.prepare("SELECT COALESCE(SUM(bytes), 0) AS b FROM hub_files").first();
    if (Number(all?.b || 0) + bytes.length > config.hubFilesTotalBytes) {
      fail(507, "storage-full", "The server cannot take more published files right now. Publish on GitHub instead.");
    }
    await env.BLOBS.put(fileKey(sha, ext), bytes, { httpMetadata: { contentType: kind.type } });
    await db.prepare("INSERT OR IGNORE INTO hub_files (sha256, ext, bytes, account_id, created_at) VALUES (?, ?, ?, ?, ?)").bind(sha, ext, bytes.length, row.id, now).run();
  }
  return json({ ok: true, sha256: sha, ext, size: bytes.length }, known ? 200 : 201);
};

// --- Posts ---------------------------------------------------------------------------

const fileName = (raw, ext) => {
  const stem = String(raw ?? "").normalize("NFKD").replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-{2,}/g, "-").replace(/^[^A-Za-z0-9]+|[-.]+$/g, "").slice(0, 70);
  return `${stem || "file"}.${ext}`;
};

const requireFile = async (env, raw, exts) => {
  const sha = String(raw?.sha256 ?? "");
  if (!SHA.test(sha)) fail(400, "bad-file", "Send the file first.");
  const row = await env.DB.prepare("SELECT ext FROM hub_files WHERE sha256 = ?").bind(sha).first();
  if (!row || !exts.includes(row.ext)) fail(400, "bad-file", "Send the file first.");
  return { sha, ext: row.ext };
};

// The post's body, in the shape the hub's issue form gives it.
export const postBody = ({ kind, description, file, cover, author, technical }) => {
  const spec = KINDS[kind];
  const lines = [
    "### Description",
    "",
    `[${file.name}](${file.url})`,
    ...(cover ? ["", `![cover](${cover.url})`] : []),
    "",
    plainText(description) || "_No response_",
    "",
    "### Made by",
    "",
    author.name,
    "",
    `### ${spec.technicalHeading}`,
    "",
    ...technical,
    `${ACCOUNT_LINE}: ${author.id}`,
    `${NAME_LINE}: ${author.name}`,
    "",
    "### Licence",
    "",
    `- [X] ${spec.licence}`,
  ];
  return lines.join("\n");
};

const postOut = (row, config) => ({
  number: Number(row.post),
  kind: row.kind,
  via: row.via,
  title: row.title || "",
  scenarioKey: row.scenario_key || "",
  createdAt: Number(row.created_at),
  url: `https://github.com/${config.hubRepo}/issues/${Number(row.post)}`,
});

// POST /v1/hub/publish { kind, requestId, title, description, file: { sha256, name }, cover?, technical?, scenarioKey?, post? }
export const publishToHub = async (request, env, config, auth) => {
  const body = await readJson(request, 32 * 1024);
  const row = await requirePublisher(env, config, auth);
  const kind = String(body.kind ?? "scenario");
  const spec = KINDS[kind];
  if (!spec) fail(400, "bad-kind", "Only scenarios can be published this way for now.");
  const requestId = String(body.requestId ?? "");
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) fail(400, "bad-request", "The request needs its id.");
  const db = env.DB;
  const repeated = await db.prepare("SELECT * FROM hub_posts WHERE account_id = ? AND request_id = ?").bind(row.id, requestId).first();
  if (repeated) {
    if (Number(repeated.post) < 0) fail(409, "publishing", "That is being published already. Wait a moment.");
    return json({ ok: true, repeated: true, post: postOut(repeated, config) });
  }
  const title = clean(body.title, 100).replace(/\n+/g, " ");
  if ([...title].length < 2) fail(400, "bad-title", "Give the post a title.");
  const description = clean(body.description, 6000);
  const key = body.scenarioKey ? String(body.scenarioKey) : "";
  if (key && !/^[A-Za-z0-9-]{8,64}$/.test(key)) fail(400, "bad-key", "That is not a scenario key.");
  const file = await requireFile(env, body.file, [spec.file]);
  const cover = body.cover ? await requireFile(env, body.cover, ["png", "jpg", "webp"]) : null;
  const named = {
    ...file,
    name: fileName(body.file?.name, file.ext),
  };
  named.url = fileUrl(config, named.sha, named.ext, named.name);
  const coverNamed = cover ? { ...cover, name: `cover.${cover.ext}` } : null;
  if (coverNamed) coverNamed.url = fileUrl(config, coverNamed.sha, coverNamed.ext, coverNamed.name);
  const technical = [...technicalLines(body.technical), ...(key ? [`Scenario-Key: ${key}`] : [])];
  const text = postBody({ kind, description, file: named, cover: coverNamed, author: { id: row.id, name: row.display_name }, technical });
  const now = nowSeconds();
  const updating = body.post !== undefined && body.post !== null;

  if (updating) {
    // The account's own post, made through the server: the new file and words.
    const number = Number(body.post);
    const own = Number.isInteger(number) && number > 0
      ? await db.prepare("SELECT * FROM hub_posts WHERE post = ? AND account_id = ? AND via = 'publisher' AND removed_at IS NULL").bind(number, row.id).first()
      : null;
    if (!own) fail(404, "not-yours", "That post was not published through your account, so edit it on GitHub.");
    const repo = `/repos/${config.hubRepo}`;
    await githubCall(config, `${repo}/issues/${number}`, { method: "PATCH", body: { title: `${spec.titlePrefix}${title}`, body: text }, token: await installationToken(config) });
    // An edit sent twice is the same edit: nothing to guard.
    await db.prepare("UPDATE hub_posts SET file_sha = ?, cover_sha = ?, title = ?, scenario_key = COALESCE(?, scenario_key) WHERE post = ?").bind(named.sha, coverNamed?.sha ?? null, title, key || null, number).run();
    return json({ ok: true, updated: true, post: postOut({ ...own, file_sha: named.sha, title }, config) });
  }

  const today = await db.prepare("SELECT COUNT(*) AS n FROM hub_posts WHERE account_id = ? AND via = 'publisher' AND created_at > ?").bind(row.id, now - 86_400).first();
  if (Number(today?.n || 0) >= config.hubPostsPerDay) fail(429, "publish-limit", "You have published as many posts as you can today. Try again tomorrow.");

  // Reserved under the request id first, so a second press while the first
  // is on its way makes no second post.
  const reservation = -(Number.parseInt(toHex(crypto.getRandomValues(new Uint8Array(6))), 16) + 1);
  try {
    await db.prepare("INSERT INTO hub_posts (post, account_id, kind, via, scenario_key, file_sha, cover_sha, request_id, title, created_at) VALUES (?, ?, ?, 'publisher', ?, ?, ?, ?, ?, ?)")
      .bind(reservation, row.id, kind, key || null, named.sha, coverNamed?.sha ?? null, requestId, title, now).run();
  } catch {
    fail(409, "publishing", "That is being published already. Wait a moment.");
  }
  // The key is this account's before the post exists (stats.js claimScenario):
  // the scenario's imports count on its profile, as they do for a post made
  // on GitHub while signed in.
  if (key) {
    await db.prepare("INSERT OR IGNORE INTO hub_claims (key_hash, account_id, claimed_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(`oh/v1/scenario-key\n${key}`), row.id, now - 1).run();
  }
  let issue;
  try {
    const token = await installationToken(config);
    const repo = `/repos/${config.hubRepo}`;
    issue = await githubCall(config, `${repo}/issues`, { method: "POST", body: { title: `${spec.titlePrefix}${title}`, body: text, labels: [spec.label] }, token });
    // GitHub drops a label it does not let the maker set on a new issue; the
    // App's Issues permission lets it add one after.
    const labels = (issue?.labels ?? []).map((label) => String(label?.name ?? label));
    if (!labels.includes(spec.label)) await githubCall(config, `${repo}/issues/${issue.number}/labels`, { method: "POST", body: { labels: [spec.label] }, token });
  } catch (error) {
    await db.prepare("DELETE FROM hub_posts WHERE post = ?").bind(reservation).run();
    throw error;
  }
  const number = Number(issue?.number);
  await db.prepare("UPDATE hub_posts SET post = ? WHERE post = ?").bind(number, reservation).run();
  const saved = await db.prepare("SELECT * FROM hub_posts WHERE post = ?").bind(number).first();
  return json({ ok: true, post: postOut(saved, config) }, 201);
};

// GET /v1/hub/mine
export const myHubPosts = async (request, env, config, auth) => {
  const { results } = await env.DB.prepare("SELECT * FROM hub_posts WHERE account_id = ? AND post > 0 AND removed_at IS NULL ORDER BY created_at DESC LIMIT 200").bind(auth.sub).all();
  return json({ posts: (results || []).map((row) => postOut(row, config)), publishing: appReady(config) });
};

// POST /v1/hub/posts/:n/remove: the account's own post, off the hub for good.
// A banned or blocked account may still take its own posts down. Sent again, it
// answers the same; a post GitHub no longer has is gone already.
export const removeHubPost = async (request, env, config, auth, raw) => {
  const number = Number(raw);
  const db = env.DB;
  const own = number > 0 ? await db.prepare("SELECT * FROM hub_posts WHERE post = ? AND account_id = ?").bind(number, auth.sub).first() : null;
  if (!own) fail(404, "not-yours", "That post is not linked to your account, so close it on GitHub.");
  if (!own.removed_at) {
    if (!appReady(config) && !config.hubToken) fail(503, "publishing-not-set-up", "Posts cannot be removed through this server. Close the post on GitHub instead.");
    try {
      await takeDownIssue(config, number);
    } catch (error) {
      if (error?.code !== "no-post") throw error;
    }
    await db.prepare("UPDATE hub_posts SET removed_at = ? WHERE post = ?").bind(nowSeconds(), number).run();
  }
  // Its files, but for one another post still uses.
  for (const sha of new Set([own.file_sha, own.cover_sha].filter(Boolean))) {
    const used = await db.prepare("SELECT post FROM hub_posts WHERE removed_at IS NULL AND (file_sha = ? OR cover_sha = ?) LIMIT 1").bind(sha, sha).first();
    const file = used ? null : await db.prepare("SELECT ext FROM hub_files WHERE sha256 = ?").bind(sha).first();
    if (!file) continue;
    await env.BLOBS.delete(fileKey(sha, file.ext));
    await db.prepare("DELETE FROM hub_files WHERE sha256 = ?").bind(sha).run();
  }
  return json({ ok: true });
};

const SCENARIO_KEY = /^\s*Scenario-Key:\s*([A-Za-z0-9-]{8,64})\s*$/im;
const KIND_LABELS = ["scenario", "flag", "basemap", "mod"];

// POST /v1/hub/posts/:n/claim { key }
export const claimHubPost = async (request, env, config, auth, raw) => {
  const body = await readJson(request, 2048);
  const number = Number(raw);
  const key = String(body.key ?? "");
  if (!Number.isInteger(number) || number < 1) fail(400, "bad-post", "Choose a post.");
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) fail(400, "bad-key", "That is not a scenario key.");
  const db = env.DB;
  const held = await db.prepare("SELECT * FROM hub_posts WHERE post = ?").bind(number).first();
  if (held) {
    if (held.removed_at) fail(409, "removed", "That post was removed.");
    if (held.account_id === auth.sub) return json({ ok: true, post: postOut(held, config) });
    fail(409, "not-yours", "That post belongs to another account.");
  }
  const claim = await db.prepare("SELECT account_id, claimed_at FROM hub_claims WHERE key_hash = ?").bind(await sha256Hex(`oh/v1/scenario-key\n${key}`)).first();
  if (!claim || claim.account_id !== auth.sub) fail(403, "not-proved", "That post cannot be proved yours: it was not published while you were signed in.");
  // The post as GitHub has it: the key in its text, and when it was made.
  // (With no App and no hub token, GitHub is asked as a visitor would.)
  const issue = await githubCall(config, `/repos/${config.hubRepo}/issues/${number}`);
  if (!issue || issue.pull_request) fail(404, "no-post", "That post is not on the hub.");
  const madeAt = Math.floor(Date.parse(issue.created_at) / 1000);
  if (SCENARIO_KEY.exec(String(issue.body ?? ""))?.[1] !== key || !Number.isFinite(madeAt) || Number(claim.claimed_at) > madeAt) {
    fail(403, "not-proved", "That post cannot be proved yours: it was not published while you were signed in.");
  }
  const labels = (issue.labels ?? []).map((label) => String(label?.name ?? label).toLowerCase());
  const kind = KIND_LABELS.find((name) => labels.includes(name)) ?? "scenario";
  const title = String(issue.title ?? "").replace(/^\s*\[[A-Za-z]+\]\s*/, "").trim().slice(0, 100);
  await db.prepare("INSERT OR IGNORE INTO hub_posts (post, account_id, kind, via, scenario_key, title, created_at) VALUES (?, ?, ?, 'claim', ?, ?, ?)")
    .bind(number, auth.sub, kind, key, title, madeAt).run();
  const saved = await db.prepare("SELECT * FROM hub_posts WHERE post = ?").bind(number).first();
  if (saved?.account_id !== auth.sub) fail(409, "not-yours", "That post belongs to another account.");
  return json({ ok: true, post: postOut(saved, config) }, 201);
};
