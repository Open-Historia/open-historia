/*! Open Historia — the cloud Worker's settings, read from its environment © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every setting comes from wrangler.toml [vars] or a secret, read once per
// isolate per env object. A missing secret switches its feature off rather
// than letting it run half set up: no OH_SESSION_SECRET means no accounts at
// all (every route that needs one answers 503), no Google client means no
// Google button, no Turnstile secret means Turnstile is not asked for (which
// is only acceptable in development, and SETUP.md says so).

const number = (value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
  // An empty setting is an unset one (Number("") would be 0).
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};
const list = (value) => String(value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
const MB = 1024 * 1024;

const cache = new WeakMap();

export const readConfig = (env = {}) => {
  if (env && typeof env === "object" && cache.has(env)) return cache.get(env);
  const turnMode = ["none", "coturn", "cloudflare"].includes(env.OH_TURN_MODE) ? env.OH_TURN_MODE : "none";
  const config = Object.freeze({
    publicUrl: String(env.OH_PUBLIC_URL || "").replace(/\/+$/, ""),
    appOrigins: list(env.OH_APP_ORIGINS),
    sessionSecret: String(env.OH_SESSION_SECRET || ""),
    // Its own secret, never the session secret's stand-in: the pepper is in
    // every password and recovery verifier, and the session secret may be
    // changed at will (SETUP.md step 4).
    pepper: String(env.OH_PEPPER || ""),
    googleClientId: String(env.OH_GOOGLE_CLIENT_ID || ""),
    googleClientSecret: String(env.OH_GOOGLE_CLIENT_SECRET || ""),
    turnstileSiteKey: String(env.OH_TURNSTILE_SITE_KEY || ""),
    turnstileSecret: String(env.OH_TURNSTILE_SECRET || ""),
    // Administrators, by something nobody can claim at sign-up (accounts.js
    // adminByConfig): account ids set after sign-up, or the email of a Google
    // identity, which Google has verified. A secret, not a [vars] entry, so the
    // owner's address is not in the public repository.
    adminAccounts: new Set(list(env.OH_ADMIN_ACCOUNTS)),
    adminEmails: new Set(list(env.OH_ADMIN_EMAILS).map((email) => email.toLowerCase())),
    // The community hub's posts, moderated through GitHub (hub.js): a
    // fine-grained token with Issues read and write on the hub repository
    // only (SETUP.md "The hub's token"). The publisher app's token is used
    // instead when the App is set up; without either the hub tools are off.
    hubToken: String(env.OH_HUB_TOKEN || ""),
    hubRepo: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(env.OH_HUB_REPO || "")) ? String(env.OH_HUB_REPO) : "Open-Historia/Open-historia-scenarios",
    // The "Open Historia Publisher" GitHub App (githubApp.js, SETUP.md "The
    // publisher app"): its id, its private key (PEM) and its installation on
    // the hub repository, all three secrets. Without them publishing through
    // the server is off, and hub moderation uses OH_HUB_TOKEN.
    ghApp: Object.freeze({
      id: /^\d{1,12}$/.test(String(env.OH_GH_APP_ID || "").trim()) ? String(env.OH_GH_APP_ID).trim() : "",
      key: String(env.OH_GH_APP_KEY || ""),
      installation: /^\d{1,14}$/.test(String(env.OH_GH_APP_INSTALLATION || "").trim()) ? String(env.OH_GH_APP_INSTALLATION).trim() : "",
    }),
    // What publishing through the server may store (publish.js): one file at
    // most OH_HUB_FILE_MB (25, GitHub's own limit for a file dragged into a
    // post, so a post made either way holds the same), all files together
    // OH_HUB_FILES_TOTAL_GB (they share R2's free 10 GB with sync), and what one
    // account may send in a UTC day.
    hubFileMaxBytes: number(env.OH_HUB_FILE_MB, 25, { min: 1, max: 95 }) * MB,
    hubFilesTotalBytes: Math.floor(number(env.OH_HUB_FILES_TOTAL_GB, 1, { min: 0.001, max: 1_000_000 }) * 1024 * MB),
    hubFilesPerDay: number(env.OH_HUB_FILES_PER_DAY, 20, { min: 1 }),
    hubBytesPerDay: number(env.OH_HUB_MB_PER_DAY, 150, { min: 1 }) * MB,
    hubPostsPerDay: number(env.OH_HUB_POSTS_PER_DAY, 10, { min: 1 }),
    appealContact: String(env.OH_APPEAL_CONTACT || "").slice(0, 300),
    emailVerification: env.OH_EMAIL_VERIFY === "on" && Boolean(env.OH_MAIL_PROVIDER),
    mailProvider: String(env.OH_MAIL_PROVIDER || ""),
    // What ONE account may store (25 MB: R2's free 10 GB is for everyone), and
    // what ALL accounts may store together: past it uploads are refused, so
    // R2's storage is never billed by surprise. Both are the owner's to raise.
    syncQuotaBytes: number(env.OH_SYNC_QUOTA_MB, 25, { min: 1, max: 100_000 }) * MB,
    syncTotalBytes: Math.floor(number(env.OH_SYNC_TOTAL_GB, 8, { min: 0.0001, max: 1_000_000 }) * 1024 * MB),
    syncMaxItemBytes: number(env.OH_SYNC_MAX_ITEM_MB, 64, { min: 1, max: 10_000 }) * MB,
    maxTurnsPerDay: number(env.OH_MAX_TURNS_PER_DAY, 600, { min: 1 }),
    maxTokensPerDay: number(env.OH_MAX_TOKENS_PER_DAY, 30_000_000, { min: 1 }),
    // What an account may hold besides its bytes: packs of chunks in R2 (a
    // listing of them is at most this many thousand pages) and what its rows
    // take in D1.
    syncMaxPacks: number(env.OH_SYNC_MAX_PACKS, 2_000, { min: 16, max: 100_000 }),
    syncMaxIndexBytes: number(env.OH_SYNC_MAX_INDEX_KB, 512, { min: 64, max: 65_536 }) * 1024,
    // What every account's rows may take in D1 together (a free database is
    // 500 MB, and the accounts, sessions, stats and profiles are in it too).
    syncTotalIndexBytes: Math.floor(number(env.OH_SYNC_TOTAL_INDEX_MB, 300, { min: 0.05, max: 1_000_000 }) * MB),
    // The day's budget (budget.js; SETUP.md has what each number is made of):
    // R2 class A operations, R2 class B operations and D1 rows written by the
    // sync store, per account and for everyone together, per UTC day; and an
    // account's other signed-in writes.
    budget: Object.freeze({
      account: Object.freeze({
        puts: number(env.OH_SYNC_PUTS_PER_DAY, 200, { min: 4 }),
        reads: number(env.OH_SYNC_READS_PER_DAY, 2_000, { min: 4 }),
        rows: number(env.OH_SYNC_ROWS_PER_DAY, 3_000, { min: 100 }),
      }),
      total: Object.freeze({
        puts: number(env.OH_SYNC_PUTS_PER_DAY_TOTAL, 15_000, { min: 64 }),
        reads: number(env.OH_SYNC_READS_PER_DAY_TOTAL, 200_000, { min: 64 }),
        rows: number(env.OH_SYNC_ROWS_PER_DAY_TOTAL, 60_000, { min: 100 }),
      }),
      changes: number(env.OH_CHANGES_PER_DAY, 300, { min: 10 }),
    }),
    // Public lobbies only for accounts whose identity is verified (Google, or
    // a verified email once a sender exists): "on" or "off" (default).
    lobbyVerifiedOnly: env.OH_LOBBY_VERIFIED_ONLY === "on",
    turn: Object.freeze({
      mode: turnMode,
      urls: list(env.OH_TURN_URLS),
      // A relayed connection lasts as long as its credential (the relay refuses
      // an expired one when the browser refreshes its allocation), and the game
      // does not renew one mid-game, so a credential is asked for the length of
      // a long session: 12 hours, up to Cloudflare's 48.
      ttlSeconds: number(env.OH_TURN_TTL_SECONDS, 43_200, { min: 60, max: 172_800 }),
      secret: String(env.OH_TURN_SECRET || ""),
      cfKeyId: String(env.OH_CF_TURN_KEY_ID || ""),
      cfApiToken: String(env.OH_CF_TURN_API_TOKEN || ""),
    }),
    // Token lifetimes. The access token is what the lobby reads a ban from, so
    // a ban reaches a connection already open through the Durable Object's
    // own list (lobby), and everything else within this long.
    accessTtlSeconds: number(env.OH_ACCESS_TTL_SECONDS, 4 * 3600, { min: 60, max: 24 * 3600 }),
    refreshTtlSeconds: number(env.OH_REFRESH_TTL_SECONDS, 60 * 24 * 3600, { min: 3600 }),
  });
  if (env && typeof env === "object") cache.set(env, config);
  return config;
};

export const accountsEnabled = (config) => config.sessionSecret.length >= 32 && config.pepper.length >= 32;
