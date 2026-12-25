/*! Open Historia — the server's way into GitHub: the "Open Historia Publisher" GitHub App, or the hub's token © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Publishing through the server (publish.js) makes posts on the community hub
// as a GitHub App installed on the hub repository only (SETUP.md "The
// publisher app"): three secrets, OH_GH_APP_ID, OH_GH_APP_KEY (the App's
// private key, PEM) and OH_GH_APP_INSTALLATION. The Worker signs a short JWT
// with the key (RS256, WebCrypto), trades it for an installation token, and
// keeps that token until a few minutes before GitHub says it ends.
//
// Without the three secrets nothing here is asked: publishing through the
// server says it is not set up, and the game keeps the GitHub route. Hub
// moderation (hub.js) uses the App's token when there is one, and the older
// OH_HUB_TOKEN otherwise.

import { fail } from "./http.js";

export const GITHUB_API = "https://api.github.com";
const USER_AGENT = "open-historia-cloud";

export const appReady = (config) => Boolean(config.ghApp.id && config.ghApp.key && config.ghApp.installation);

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const textB64url = (text) => b64url(new TextEncoder().encode(text));

// DER lengths, for wrapping a PKCS#1 key (GitHub's "BEGIN RSA PRIVATE KEY")
// as the PKCS#8 WebCrypto imports.
const derLength = (length) => {
  if (length < 0x80) return [length];
  const bytes = [];
  for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
  return [0x80 | bytes.length, ...bytes];
};
const der = (tag, content) => new Uint8Array([tag, ...derLength(content.length), ...content]);
// SEQUENCE { INTEGER 0, SEQUENCE { rsaEncryption, NULL }, OCTET STRING { the PKCS#1 key } }
const RSA_ALGORITHM = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
export const pkcs1ToPkcs8 = (pkcs1) => der(0x30, [0x02, 0x01, 0x00, ...RSA_ALGORITHM, ...der(0x04, [...pkcs1])]);

// The key's bytes as PKCS#8, from either PEM GitHub may give (a secret pasted
// with its line breaks turned into "\n" is read too).
export const pemToPkcs8 = (pem) => {
  const text = String(pem ?? "").replace(/\\n/g, "\n");
  const match = /-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (?:RSA )?PRIVATE KEY-----/.exec(text);
  if (!match) throw new Error("the App's private key is not a PEM private key");
  const bytes = Uint8Array.from(atob(match[2].replace(/\s+/g, "")), (char) => char.charCodeAt(0));
  return match[1] ? pkcs1ToPkcs8(bytes) : bytes;
};

let signingKey = { pem: "", key: null };
const importKey = async (pem) => {
  if (signingKey.pem === pem && signingKey.key) return signingKey.key;
  const key = await crypto.subtle.importKey("pkcs8", pemToPkcs8(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  signingKey = { pem, key };
  return key;
};

// The App's own JWT: ten minutes at most (GitHub's rule), dated a minute back
// for a clock that runs ahead.
export const appJwt = async (config, now = Math.floor(Date.now() / 1000)) => {
  const header = textB64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = textB64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(config.ghApp.id) }));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await importKey(config.ghApp.key), new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(signature)}`;
};

let installation = { id: "", token: "", until: 0 };
export const resetAppTokenCache = () => {
  installation = { id: "", token: "", until: 0 };
  signingKey = { pem: "", key: null };
};

// The installation's token, from the cache while it has five minutes left.
export const installationToken = async (config) => {
  const now = Date.now();
  const id = String(config.ghApp.installation);
  if (installation.id === id && installation.token && installation.until - now > 5 * 60_000) return installation.token;
  let jwt;
  try {
    jwt = await appJwt(config);
  } catch (error) {
    console.error("cloud: the publisher app's key could not be used", error?.message || error);
    fail(503, "publisher-key", "Publishing through the server is not set up correctly. The server's owner should check the publisher app's key.");
  }
  let response;
  try {
    response = await fetch(`${GITHUB_API}/app/installations/${encodeURIComponent(id)}/access_tokens`, {
      method: "POST",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${jwt}`, "User-Agent": USER_AGENT, "X-GitHub-Api-Version": "2022-11-28" },
    });
  } catch {
    fail(502, "hub-unreachable", "GitHub could not be reached. Try again in a moment.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.token) {
    console.error("cloud: GitHub refused the publisher app's token", response.status, data?.message);
    fail(502, "hub-token", "GitHub refused the publisher app. The server's owner should check its settings.");
  }
  const until = Date.parse(data.expires_at) || now + 50 * 60_000;
  installation = { id, token: data.token, until };
  return data.token;
};

// The token a call to the hub repository carries: the App's when it is set
// up, else the hub's own token, else none ("" — the caller says so).
export const hubAuthToken = async (config) => {
  if (appReady(config)) return installationToken(config);
  return config.hubToken || "";
};

// Whether an issue of the hub is taken down. "Closed" alone does not say so:
// the hub closes every post as completed once its file is released, and lists
// it all the same. Closed as "not planned" (or as a duplicate) is what removes
// a post and its file (the hub's scripts/lib/sync.mjs isOnHub).
export const isTakenDown = (issue) => issue?.state === "closed" && ["not_planned", "duplicate"].includes(issue.state_reason);

// Takes a post down, whatever state it is in. GitHub documents that a reason
// may be ignored when the state does not change, so a post already closed as
// completed is opened and closed again if its answer still says completed.
export const takeDownIssue = async (config, number) => {
  const path = `/repos/${config.hubRepo}/issues/${number}`;
  const down = () => githubCall(config, path, { method: "PATCH", body: { state: "closed", state_reason: "not_planned" } });
  const issue = await down();
  if (isTakenDown(issue)) return issue;
  await githubCall(config, path, { method: "PATCH", body: { state: "open" } });
  return down();
};

// One REST call to GitHub with that token. GitHub's own words never reach a
// player or moderator as they are: a refused token is the owner's to fix.
export const githubCall = async (config, path, { method = "GET", body, token } = {}) => {
  const auth = token ?? (await hubAuthToken(config));
  let response;
  try {
    response = await fetch(`${GITHUB_API}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
        "User-Agent": USER_AGENT,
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
  if (response.status === 410) fail(404, "no-post", "That post is not on the hub.");
  if (response.status === 422) fail(400, "hub-refused", "GitHub refused that change.");
  fail(502, "hub-error", "GitHub answered with an error. Try again in a moment.");
};
