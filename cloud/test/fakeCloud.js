/*! Open Historia — stand-ins for D1, R2 and the rate limiter, for the cloud's tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// D1 is SQLite, so the stand-in IS SQLite (node:sqlite), with the real
// migrations applied: a query that D1 would refuse fails here too. R2 is a Map
// with the parts of the binding the Worker uses. Nothing touches the network.

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..", "migrations");

const plain = (value) => (value === undefined ? null : typeof value === "boolean" ? (value ? 1 : 0) : value);

class FakeStatement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...params) {
    for (const value of params) if (value === undefined) throw new Error(`D1_TYPE_ERROR: undefined bound in ${this.sql}`);
    return new FakeStatement(this.db, this.sql, params.map(plain));
  }
  statement() {
    return this.db.sqlite.prepare(this.sql);
  }
  async first(column) {
    await this.db.pause();
    this.db.queries += 1;
    this.db.reads += 1;
    const row = this.statement().get(...this.params) ?? null;
    if (row && /^\s*(insert|update|delete)/i.test(this.sql)) this.db.writes += 1;
    return row && column ? row[column] : row ? { ...row } : null;
  }
  async all() {
    await this.db.pause();
    this.db.queries += 1;
    this.db.reads += 1;
    const results = this.statement().all(...this.params).map((row) => ({ ...row }));
    return { results, success: true, meta: {} };
  }
  async run() {
    await this.db.pause();
    this.db.queries += 1;
    const outcome = this.statement().run(...this.params);
    if (outcome.changes) this.db.writes += 1;
    return { success: true, meta: { changes: Number(outcome.changes), last_row_id: Number(outcome.lastInsertRowid) } };
  }
  // One statement of a batch, answered the way D1 answers it: rows for a
  // statement that returns any (SELECT, RETURNING), and the changes made.
  runSync() {
    this.db.queries += 1;
    if (/^\s*select\b|\breturning\b/i.test(this.sql)) {
      const before = this.db.sqlite.prepare("SELECT total_changes() AS n").get().n;
      const results = this.statement().all(...this.params).map((row) => ({ ...row }));
      const changes = Number(this.db.sqlite.prepare("SELECT total_changes() AS n").get().n - before);
      if (changes) this.db.writes += 1;
      return { success: true, results, meta: { changes } };
    }
    const outcome = this.statement().run(...this.params);
    if (outcome.changes) this.db.writes += 1;
    return { success: true, results: [], meta: { changes: Number(outcome.changes) } };
  }
}

export class FakeD1 {
  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.reads = 0;
    this.writes = 0;
    // Every statement run, a batch's each: what Cloudflare's free plan allows
    // 50 of in one request or one run of the cron.
    this.queries = 0;
    for (const file of fs.readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort()) {
      this.sqlite.exec(fs.readFileSync(path.join(MIGRATIONS, file), "utf8"));
    }
  }
  prepare(sql) {
    return new FakeStatement(this, sql);
  }
  // `batchLatencyMs`: a batch's round trip, when it is slower than one call's.
  pause(ms = this.latencyMs) {
    return ms ? new Promise((resolve) => setTimeout(resolve, ms)) : null;
  }
  // D1's batch is one transaction: all or nothing. `latencyMs` (tests of
  // races) makes every call take a round trip, the way real D1 does.
  async batch(statements) {
    await this.pause(this.batchLatencyMs ?? this.latencyMs);
    this.sqlite.exec("BEGIN");
    try {
      const out = statements.map((statement) => statement.runSync());
      this.sqlite.exec("COMMIT");
      return out;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

export class FakeR2 {
  constructor() {
    this.objects = new Map();
    this.ops = { a: 0, b: 0 };
  }
  async put(key, value, options = {}) {
    this.ops.a += 1;
    const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value instanceof ArrayBuffer ? value : value.buffer ? value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) : value);
    this.objects.set(key, { bytes: new Uint8Array(bytes), uploaded: options.uploaded ?? new Date(), meta: options.httpMetadata ?? {} });
    return { key };
  }
  async get(key) {
    this.ops.b += 1;
    const object = this.objects.get(key);
    if (!object) return null;
    return {
      key,
      size: object.bytes.length,
      uploaded: object.uploaded,
      arrayBuffer: async () => object.bytes.slice().buffer,
      // The body as R2 hands it over: a stream, here in two pieces.
      get body() {
        const bytes = object.bytes.slice();
        const half = Math.floor(bytes.length / 2);
        const pieces = [bytes.subarray(0, half), bytes.subarray(half)].filter((piece) => piece.length);
        return new ReadableStream({
          pull(controller) {
            if (pieces.length) controller.enqueue(pieces.shift());
            else controller.close();
          },
        });
      },
      text: async () => new TextDecoder().decode(object.bytes),
      json: async () => JSON.parse(new TextDecoder().decode(object.bytes)),
    };
  }
  // R2's head: the object's metadata without its body (a class B operation).
  async head(key) {
    this.ops.b += 1;
    const object = this.objects.get(key);
    return object ? { key, size: object.bytes.length, uploaded: object.uploaded } : null;
  }
  // Test helper: every object under `prefix` uploaded `seconds` earlier than it was.
  ageAll(prefix, seconds) {
    for (const [key, object] of this.objects) {
      if (key.startsWith(prefix)) object.uploaded = new Date(object.uploaded.getTime() - seconds * 1000);
    }
  }
  async delete(keys) {
    this.ops.a += 1;
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
  }
  async list({ prefix = "", cursor, limit = 1000 } = {}) {
    this.ops.a += 1;
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const page = keys.slice(start, start + limit);
    const truncated = start + limit < keys.length;
    return {
      objects: page.map((key) => ({ key, size: this.objects.get(key).bytes.length, uploaded: this.objects.get(key).uploaded })),
      truncated,
      cursor: truncated ? String(start + limit) : undefined,
    };
  }
  // Test helper: make an object look as if it was uploaded `seconds` ago.
  age(key, seconds) {
    const object = this.objects.get(key);
    if (object) object.uploaded = new Date(Date.now() - seconds * 1000);
  }
}

export const fakeLimiter = (limit = 1000) => {
  const counts = new Map();
  return {
    counts,
    async limit({ key }) {
      const next = (counts.get(key) || 0) + 1;
      counts.set(key, next);
      return { success: next <= limit };
    },
  };
};

// What the lobby's object was told (bans), for tests that do not run the lobby.
export const fakeLobbyNamespace = () => {
  const calls = [];
  const stub = {
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      calls.push({ path: new URL(request.url).pathname, body: request.method === "POST" ? await request.json().catch(() => null) : null });
      return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
    },
  };
  return { calls, idFromName: (name) => ({ name, toString: () => name }), get: () => stub };
};

export const SECRET = "test-session-secret-0123456789-abcdefghijklmnop";

export const fakeEnv = (overrides = {}) => ({
  DB: new FakeD1(),
  BLOBS: new FakeR2(),
  AUTH_LIMITER: fakeLimiter(),
  LOBBY: fakeLobbyNamespace(),
  OH_SESSION_SECRET: SECRET,
  OH_PEPPER: "test-pepper-0123456789-abcdefghijklmnopqrstuvwx",
  OH_PUBLIC_URL: "https://api.example.test",
  OH_APP_ORIGINS: "https://openhistoria.com,http://localhost:*",
  OH_SYNC_QUOTA_MB: "1",
  OH_SYNC_MAX_ITEM_MB: "4",
  ...overrides,
});

export const fakeCtx = () => {
  const pending = [];
  return { pending, waitUntil: (promise) => pending.push(promise), settle: () => Promise.all(pending.splice(0)) };
};

// A fetch that sends requests for the cloud's address into the Worker.
export const cloudFetch = (worker, env, ctx, { base = "https://api.example.test", origin = "https://openhistoria.com", log = null } = {}) =>
  async (input, init = {}) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(base)) throw new Error(`unexpected request to ${request.url}`);
    const headers = new Headers(request.headers);
    headers.set("Origin", origin);
    headers.set("CF-Connecting-IP", "203.0.113.7");
    const body = init.body;
    log?.push({ url: request.url, method: request.method, body: body instanceof Uint8Array ? body : typeof body === "string" ? body : "" });
    const response = await worker(new Request(request.url, { method: request.method, headers, body: init.body }), env, ctx);
    await ctx.settle?.();
    return response;
  };
