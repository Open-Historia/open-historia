/*! Open Historia — the public lobby's Durable Object: the listing and the signaling, on hibernating WebSockets © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One instance (lobbyShard() names it) holds the listing of public rooms and
// passes the signaling for every room: server-mp's job, ported from a Node
// process on a VM to a Durable Object. It is reached only through the Worker
// (lobbyRoutes.js), which lets a socket in only with a valid access token and
// tells the object who it is:
//
//   GET  /ws               a WebSocket; X-OH-Account, X-OH-Name (percent-encoded:
//                          a header holds only Latin-1), X-OH-Mute (unix s, or 0),
//                          X-OH-Address (CF-Connecting-IP)
//   GET  /rooms?…          the listing as text, for GET /v1/lobby/rooms
//   POST /internal/ban     { account, until, reason }: close its sockets, drop its rooms
//   POST /internal/unban   { account }
//   POST /internal/mute    { account, until }: its sockets' mute (0 lifts it); a muted account's rooms go
//
// The object trusts those headers because nothing but the Worker can reach it.
//
// Why one instance: a Durable Object bills its requests (each WebSocket
// message counts as a twentieth of one) and the time it is awake. One object
// holding every socket is awake when anyone is talking and asleep otherwise;
// shards would each wake for their own sockets, and an offer whose host sat on
// another shard would cost a request between objects. With one object an
// offer is a function call, and the whole listing is in one place to filter
// and page. lobbyShard(region) exists so that, if one object ever stops being
// enough, sockets can be sent to regional ones by changing that one function
// (the listing would then have to be gathered from each).
//
// Costs, on the free plan:
//   - WebSocket Hibernation: the object accepts sockets with
//     ctx.acceptWebSocket and handles them in webSocketMessage /
//     webSocketClose / webSocketError, so between messages it can be evicted
//     from memory while every socket stays open, and an idle socket costs
//     nothing.
//   - Keepalive without waking: a client sends the literal text frame "ping"
//     every 50 seconds or so, and the runtime itself answers "pong"
//     (setWebSocketAutoResponse) without running any of this code.
//   - No timers at all. server-mp's 30-second heartbeat and its idle closes
//     (nothing said in the first 30 s, 10 minutes idle, an hour for a host)
//     are gone: Cloudflare closes sockets that are dead, and a hibernated
//     socket that is merely quiet costs nothing, so there is nothing to save
//     by closing it, and every timer would keep the object awake. A room's
//     grace runs out on the object's one alarm (storage.setAlarm), set at the
//     earliest grace end and re-armed as needed.
//   - Storage is written only when something that must outlive the object
//     changes: a room is registered, updated, starts its grace or goes (one
//     key per room), and the list of bans or of mutes changes. Nothing is written per
//     message, per offer or per listing.
//
// What survives hibernation, and where:
//   - Each socket's own state rides in its attachment (serializeAttachment,
//     at most 2 KB): its connection id, account id, display name, muted-until,
//     address key, the room it hosts, its open sessions (room, session,
//     expiry, offers carried, answers owed) and its strikes. It is rewritten
//     when any of that changes; that costs no storage.
//   - Rooms are in storage, each with its owner's connection id; on the first
//     event after a wake the object reads them back and finds each owner again
//     among ctx.getWebSockets() (load).
//   - Bans are in storage.
//   - Token buckets (rate limits) live in memory only, and start full after a
//     wake. That is acceptable because the object only hibernates once no
//     socket has sent anything for a while (about ten seconds), and by then
//     the fast buckets (messages, room updates, offers, listings) would have
//     refilled anyway; the slow ones (TURN credentials) grant at most one
//     extra burst per quiet spell of the whole lobby. Writing them to storage
//     would cost a write per message.
//
// Every protocol rule, budget and error code of server-mp/README.md holds,
// with these differences: every socket is an account's (the Worker refuses
// one without a valid token), at most two rooms per account and eight sockets
// per account, listing rows carry host: { id, name }, offers reach the host
// stamped with account: { id, name, muted }, a banned account's sockets are
// closed with the error "banned" (close code 4003), and the limits server-mp
// kept on what a socket has queued, on message fragments and on the process's
// memory are the runtime's business here.

import { readConfig } from "../config.js";
import { errorResponse, fail, json, readJson } from "../http.js";
import { LOBBY_PROTOCOL, PERMANENT, inForce, randomBytes, toHex } from "../tokens.js";
import { createBucket, createBucketTable } from "./bucket.js";
import { createLobby } from "./lobby.js";
import { NETWORK_SHARE, addressKey, networkKey } from "./net.js";
import { createRoomRegistry } from "./rooms.js";
import { CLIENT_MESSAGE, isKnownType, parseListingQuery } from "./schemas.js";
import { safeParse, validate } from "./validate.js";

// The object every socket and every listing goes to. `region` is unused while
// there is one; see above for why one is the cheapest.
export const lobbyShard = (region) => "global";

export const FRAME_LIMIT = 64 * 1024;
const JSON_DEPTH = 8;
export const ROOM_PREFIX = "room:";
export const BANS_KEY = "bans";
export const MUTES_KEY = "mutes";
// A ban is kept a little longer than the longest an access token made before
// it can live (see ban below).
const BAN_MARGIN_SECONDS = 120;
export const CLOSE_BANNED = 4003;

export const DEFAULT_TIMING = Object.freeze({
  // How long a room outlives its host's connection (rooms.js).
  graceMs: 30_000,
  // How long a joiner's offer keeps its session open for the host's answer.
  sessionTtlMs: 2 * 60_000,
});

export const DEFAULT_LIMITS = Object.freeze({
  messagesPerSecond: 20,
  messageBurst: 40,
  strikes: 5,
  // Room registrations and updates per socket: each costs a signature check.
  hostMessagesPerSecond: 2,
  hostMessageBurst: 10,
  // Upgrades and listings over HTTP that reach the object, per address.
  requestsPerSecond: 10,
  requestBurst: 30,
  // Offers into one room: from one socket, from one address, and from
  // everyone together (lobby.js). A joiner repeats its offer every five
  // seconds or so; a session carries at most offersPerSession of them.
  offersPerConnectionPerSecond: 0.5,
  offerConnectionBurst: 4,
  offersPerAddressPerSecond: 1,
  offerAddressBurst: 8,
  offersPerSecond: 10,
  offerBurst: 40,
  offersPerSession: 24,
  sessionsPerConnection: 8,
  sessionsPerRoom: 256,
  // A joiner's TURN credentials, per socket and per address (the room's own
  // budget is sized by its seats, in lobby.js).
  turnPerSecond: 1 / 20,
  turnBurst: 3,
  turnAddressPerSecond: 1 / 10,
  turnAddressBurst: 6,
  // Listing pages, per socket and per address (sockets and HTTP together).
  listsPerSecond: 1,
  listBurst: 5,
  listsAddressPerSecond: 3,
  listAddressBurst: 15,
  // Rooms and sockets.
  maxRooms: 500,
  maxRoomsPerIp: 3,
  maxRoomsPerAccount: 2,
  maxConnections: 1000,
  maxConnectionsPerIp: 10,
  maxConnectionsPerAccount: 8,
});

const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_LENGTH = 40;
const encoder = new TextEncoder();

const errorMessage = (code, message) => ({ t: "error", code, message });

// At most FRAME_LIMIT bytes of UTF-8: a short text cannot be over it whatever
// its characters, so it is only encoded when it might be.
const tooBig = (message) => {
  if (typeof message !== "string") return (message?.byteLength ?? 0) > FRAME_LIMIT;
  if (message.length * 3 <= FRAME_LIMIT) return false;
  return message.length > FRAME_LIMIT || encoder.encode(message).length > FRAME_LIMIT;
};

// The display name the Worker forwarded, percent-encoded. Shown to other
// players, so it is plain text of a sane length, whatever the header held.
const displayNameOf = (header) => {
  let text = "";
  try {
    text = decodeURIComponent(String(header ?? ""));
  } catch {
    text = "";
  }
  const name = [...text.replace(/\p{Cc}/gu, "").trim()].slice(0, NAME_LENGTH).join("");
  return name || "Player";
};

const secondsOf = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
};

const textOf = (value, max) => [...String(value ?? "").replace(/\p{Cc}/gu, " ").trim()].slice(0, max).join("");

const defaultSocketPair = () => {
  // eslint-disable-next-line no-undef
  const pair = new WebSocketPair();
  return [pair[0], pair[1]];
};

const defaultUpgradeResponse = (webSocket, headers) => new Response(null, { status: 101, webSocket, headers });

// `hooks` are for tests only (the runtime constructs the object with two
// arguments): a clock (now), shorter timings, other limits, a fetch that
// answers for Cloudflare's TURN API, and how a socket pair and a 101 answer
// are made (Node has neither WebSocketPair nor a Response with status 101).
export class LobbyDO {
  constructor(ctx, env, hooks = {}) {
    this.ctx = ctx;
    this.env = env;
    this.config = readConfig(env);
    this.now = hooks.now ?? (() => Date.now());
    this.timing = { ...DEFAULT_TIMING, ...hooks.timing };
    this.limits = { ...DEFAULT_LIMITS, ...hooks.limits };
    this.socketPair = hooks.socketPair ?? defaultSocketPair;
    this.upgradeResponse = hooks.upgradeResponse ?? defaultUpgradeResponse;
    // ws → connection, for every open socket (rebuilt by load after a wake).
    this.conns = new Map();
    // account id → { until, reason, keep } (load reads them from storage).
    this.bans = new Map();
    this.mutes = new Map();
    this.alarmAt = null;
    this.loading = null;

    const limits = this.limits;
    this.tables = {
      requests: createBucketTable({ rate: limits.requestsPerSecond, burst: limits.requestBurst }),
      turnJoins: createBucketTable({ rate: limits.turnAddressPerSecond, burst: limits.turnAddressBurst }),
      listings: createBucketTable({ rate: limits.listsAddressPerSecond, burst: limits.listAddressBurst }),
      // One per room, for the offers into it from each address (lobby.js).
      offerAddresses: () => createBucketTable({ rate: limits.offersPerAddressPerSecond, burst: limits.offerAddressBurst, max: 4096 }),
    };
    // Storage writes are not awaited: the runtime holds back every answer
    // and message the object sends until the writes before it are durable
    // (output gates), and the object's memory is the truth while it is awake.
    this.registry = createRoomRegistry({
      maxRooms: limits.maxRooms,
      maxRoomsPerIp: limits.maxRoomsPerIp,
      maxRoomsPerAccount: limits.maxRoomsPerAccount,
      graceMs: this.timing.graceMs,
      now: this.now,
      persist: (roomId, data) => {
        this.ctx.storage.put(ROOM_PREFIX + roomId, data);
      },
      forget: (roomId) => {
        this.ctx.storage.delete(ROOM_PREFIX + roomId);
      },
    });
    this.lobby = createLobby({
      config: this.config,
      registry: this.registry,
      now: this.now,
      timing: this.timing,
      limits,
      tables: this.tables,
      deliver: (conn, message) => this.send(conn, message),
      saveConn: (conn) => this.saveConn(conn),
      fetch: hooks.fetch ?? ((input, init) => fetch(input, init)),
    });
    // The keepalive, answered by the runtime without running this code.
    if (typeof WebSocketRequestResponsePair === "function") {
      // eslint-disable-next-line no-undef
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }
  }

  // --- Waking up -----------------------------------------------------------

  // Everything the object knew before it slept, read back once per wake,
  // before the first event is handled: the sockets' attachments, the rooms,
  // the bans and the alarm.
  load() {
    this.loading ??= this.restore().catch((error) => {
      this.loading = null;
      throw error;
    });
    return this.loading;
  }

  async restore() {
    const at = this.now();
    const byId = new Map();
    for (const ws of this.ctx.getWebSockets()) {
      const conn = this.connFromAttachment(ws);
      if (!conn) continue;
      this.conns.set(ws, conn);
      byId.set(conn.id, conn);
    }
    const [rooms, bans, mutes, alarmAt] = await Promise.all([
      this.ctx.storage.list({ prefix: ROOM_PREFIX }),
      this.ctx.storage.get(BANS_KEY),
      this.ctx.storage.get(MUTES_KEY),
      this.ctx.storage.getAlarm(),
    ]);
    for (const data of rooms.values()) {
      if (!data || data.v !== 1) continue;
      const owner = byId.get(data.owner) ?? null;
      this.registry.restore(data, owner && owner.roomId === data.room.roomId ? owner : null, at);
    }
    // A socket that thinks it hosts a room the object no longer has (it went
    // while the attachment was not yet rewritten) hosts nothing.
    for (const conn of byId.values()) {
      if (conn.roomId !== null && this.registry.get(conn.roomId)?.owner !== conn) {
        conn.roomId = null;
        this.saveConn(conn);
      }
    }
    this.lobby.adoptSessions(byId.values(), at);
    for (const [account, ban] of Object.entries(bans ?? {})) this.bans.set(account, ban);
    for (const [account, mute] of Object.entries(mutes ?? {})) this.mutes.set(account, mute);
    this.alarmAt = alarmAt ?? null;
    this.expireRooms(at);
    this.armAlarm();
  }

  connFromAttachment(ws) {
    let saved = null;
    try {
      saved = ws.deserializeAttachment();
    } catch {
      return null;
    }
    // x: the object itself closed it; it is on its way out.
    if (!saved || saved.v !== 1 || saved.x) return null;
    return this.newConn(ws, {
      id: saved.id,
      account: saved.a,
      name: saved.n,
      muted: saved.m,
      address: saved.ip,
      roomId: saved.r ?? null,
      strikes: saved.k ?? 0,
      savedSessions: saved.s ?? [],
    });
  }

  newConn(ws, fields) {
    return {
      ws,
      closing: false,
      sessions: new Map(),
      // Offer budgets, by the room offered to (lobby.js).
      offerBuckets: new Map(),
      bucket: null,
      ...fields,
    };
  }

  newConnId() {
    const ids = new Set([...this.conns.values()].map((conn) => conn.id));
    let id;
    do id = toHex(randomBytes(6));
    while (ids.has(id));
    return id;
  }

  // The socket's attachment, rewritten with what this connection must
  // remember across a hibernation. Short keys: it has 2 KB.
  saveConn(conn) {
    if (conn.closing) return;
    try {
      conn.ws.serializeAttachment({
        v: 1,
        id: conn.id,
        a: conn.account,
        n: conn.name,
        m: conn.muted,
        ip: conn.address,
        r: conn.roomId,
        k: conn.strikes,
        s: this.lobby.savedSessionsOf(conn, this.now()),
      });
    } catch {
      // A socket closing under us has nothing left to remember.
    }
  }

  // --- The alarm -------------------------------------------------------------

  // One alarm, at the earliest grace end. One set earlier than needed fires,
  // finds nothing to do and is set again; so it is never moved later, and
  // never deleted, which saves the writes.
  armAlarm() {
    const next = this.registry.nextGraceEnd();
    if (next === null) return;
    if (this.alarmAt !== null && this.alarmAt <= next) return;
    this.alarmAt = next;
    this.ctx.storage.setAlarm(next);
  }

  expireRooms(at) {
    for (const roomId of this.registry.expired(at)) this.lobby.dropRoom(roomId);
  }

  async alarm() {
    await this.load();
    this.alarmAt = null;
    this.expireRooms(this.now());
    this.armAlarm();
  }

  // --- Sockets -----------------------------------------------------------------

  // `message` is an object, or JSON text already made (a cached listing).
  // False when it could not go: the socket is closed or closing.
  send(conn, message) {
    if (conn.closing) return false;
    try {
      conn.ws.send(typeof message === "string" ? message : JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  // A connection is done with: its room starts its grace, its sessions go,
  // and its attachment says so, in case the object sleeps before the socket
  // is gone from getWebSockets.
  forgetConn(conn) {
    if (conn.closing) return;
    this.lobby.closed(conn);
    conn.closing = true;
    try {
      conn.ws.serializeAttachment({ v: 1, x: 1 });
    } catch {
      // Already gone.
    }
    this.conns.delete(conn.ws);
    this.armAlarm();
  }

  closeConn(conn, code, reason) {
    if (conn.closing) return;
    this.forgetConn(conn);
    try {
      conn.ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  strike(conn) {
    if (conn.closing) return;
    conn.strikes += 1;
    if (conn.strikes >= this.limits.strikes) this.closeConn(conn, 1008, "Too many invalid messages.");
    else this.saveConn(conn);
  }

  // The error goes out before any close, so the client learns why.
  refuse(conn, error, strikes) {
    this.send(conn, error);
    if (strikes) this.strike(conn);
  }

  connOf(ws) {
    const known = this.conns.get(ws);
    if (known) return known;
    const conn = this.connFromAttachment(ws);
    if (!conn) return null;
    this.conns.set(ws, conn);
    this.lobby.adoptSessions([conn], this.now());
    return conn;
  }

  async onMessage(conn, message) {
    // Workers hand over a whole message (up to the runtime's own limit), so
    // the size is checked before anything reads it.
    if (tooBig(message)) return this.closeConn(conn, 1009, "Message too big.");
    const at = this.now();
    conn.bucket ??= createBucket({ rate: this.limits.messagesPerSecond, burst: this.limits.messageBurst, at });
    if (!conn.bucket.take(at)) {
      return this.refuse(conn, errorMessage("rate-limited", `Too many messages: at most ${this.limits.messagesPerSecond} a second.`), true);
    }
    if (typeof message !== "string") return this.refuse(conn, errorMessage("bad-frame", "Messages are JSON text frames."), true);
    // The runtime answers the keepalive itself; this is for a runtime that
    // did not take the auto-response.
    if (message === "ping") return void this.send(conn, "pong");
    const parsed = safeParse(message, { maxLength: FRAME_LIMIT, maxDepth: JSON_DEPTH });
    if (!parsed.ok) return this.refuse(conn, errorMessage("bad-json", `Not a message: ${parsed.error}.`), true);
    if (!isKnownType(parsed.value)) return this.refuse(conn, errorMessage("unknown-type", "Unknown message type."), true);
    const checked = validate(CLIENT_MESSAGE, parsed.value);
    if (!checked.ok) return this.refuse(conn, errorMessage("invalid", `Invalid ${parsed.value.t}: ${checked.error}.`), true);
    const result = await this.lobby.handle(conn, checked.value);
    if (result.error) return this.refuse(conn, result.error, result.strike);
    if (result.reply) this.send(conn, result.reply);
    return undefined;
  }

  async webSocketMessage(ws, message) {
    await this.load();
    const conn = this.connOf(ws);
    if (!conn || conn.closing) return;
    try {
      await this.onMessage(conn, message);
    } catch (error) {
      // A bug must cost one socket, not the lobby.
      console.warn("lobby: a message failed", error?.name ?? "Error");
      this.closeConn(conn, 1011, "Internal error.");
    }
  }

  async webSocketClose(ws) {
    await this.load();
    const conn = this.conns.get(ws) ?? this.connFromAttachment(ws);
    if (conn) this.forgetConn(conn);
    // Before compatibility date 2026-04-07 the runtime does not answer a
    // client's close frame itself.
    try {
      ws.close(1000, "Closed.");
    } catch {
      // Already closed.
    }
  }

  async webSocketError(ws) {
    await this.load();
    const conn = this.conns.get(ws) ?? this.connFromAttachment(ws);
    if (conn) this.forgetConn(conn);
  }

  // --- HTTP (from the Worker only) ---------------------------------------------

  async fetch(request) {
    try {
      const url = new URL(request.url);
      await this.load();
      if (url.pathname === "/ws") return this.upgrade(request);
      if (url.pathname === "/rooms" && request.method === "GET") return this.listing(request, url);
      if (url.pathname === "/internal/ban" && request.method === "POST") return await this.ban(request);
      if (url.pathname === "/internal/unban" && request.method === "POST") return await this.unban(request);
      if (url.pathname === "/internal/mute" && request.method === "POST") return await this.mute(request);
      return json({ error: "not-found", message: "Not found." }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  }

  // Upgrades are refused as HTTP statuses, before any socket exists, except
  // for a banned account: a page cannot read why an upgrade failed, so that
  // one gets a socket that says why and closes.
  upgrade(request) {
    if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
      return json({ error: "upgrade-required", message: "This is a WebSocket." }, 426);
    }
    const account = request.headers.get("X-OH-Account") || "";
    if (!ACCOUNT_ID.test(account)) return json({ error: "unauthorized", message: "Sign in to play in public lobbies." }, 401);
    const address = addressKey(request.headers.get("X-OH-Address"));
    const at = this.now();
    const tooMany = (message) => json({ error: "rate-limited", message }, 429, { "Retry-After": "1" });
    if (!this.tables.requests.get(address, at).take(at)) return tooMany("Too many requests from this address.");
    const ban = this.banOf(account, at);
    if (ban) return this.refuseBanned(ban);
    const limits = this.limits;
    if (this.conns.size >= limits.maxConnections) {
      return json({ error: "server-full", message: "The lobby is full: try again in a moment." }, 503, { "Retry-After": "5" });
    }
    const network = networkKey(address);
    let fromAddress = 0;
    let fromNetwork = 0;
    let fromAccount = 0;
    for (const conn of this.conns.values()) {
      if (conn.address === address) fromAddress += 1;
      if (network && networkKey(conn.address) === network) fromNetwork += 1;
      if (conn.account === account) fromAccount += 1;
    }
    if (fromAddress >= limits.maxConnectionsPerIp || (network && fromNetwork >= limits.maxConnectionsPerIp * NETWORK_SHARE)) {
      return tooMany("Too many connections from this address.");
    }
    if (fromAccount >= limits.maxConnectionsPerAccount) return tooMany("Too many connections for this account.");

    const [client, server] = this.socketPair();
    this.ctx.acceptWebSocket(server);
    const conn = this.newConn(server, {
      id: this.newConnId(),
      account,
      name: displayNameOf(request.headers.get("X-OH-Name")),
      // What its token says, or what a moderator did since the token was made.
      muted: Math.max(secondsOf(request.headers.get("X-OH-Mute")), this.muteOf(account, at)?.until ?? 0),
      address,
      roomId: null,
      strikes: 0,
    });
    this.conns.set(server, conn);
    this.saveConn(conn);
    return this.upgradeResponse(client, { "Sec-WebSocket-Protocol": LOBBY_PROTOCOL });
  }

  bannedError(ban) {
    const message = ban.until >= PERMANENT
      ? "This account may no longer play in public lobbies."
      : `This account may not play in public lobbies until ${new Date(ban.until * 1000).toISOString().slice(0, 10)}.`;
    return { ...errorMessage("banned", message), until: ban.until, reason: ban.reason, appeal: this.config.appealContact };
  }

  // A socket that is not the object's to keep (accept, not acceptWebSocket):
  // it carries the ban and closes.
  refuseBanned(ban) {
    const [client, server] = this.socketPair();
    server.accept();
    try {
      server.send(JSON.stringify(this.bannedError(ban)));
      server.close(CLOSE_BANNED, "Banned.");
    } catch {
      // The client is already gone.
    }
    return this.upgradeResponse(client, { "Sec-WebSocket-Protocol": LOBBY_PROTOCOL });
  }

  // The ban in force on an account, or null. One that has run out, or that
  // has outlived every token made before it, is forgotten (in memory: the
  // stored list is rewritten only when a ban is made or lifted).
  banOf(account, at) {
    const ban = this.bans.get(account);
    if (!ban) return null;
    const seconds = Math.floor(at / 1000);
    if (!inForce(ban.until, seconds) || !inForce(ban.keep, seconds)) {
      this.bans.delete(account);
      return null;
    }
    return ban;
  }

  saveBans(at) {
    for (const account of [...this.bans.keys()]) this.banOf(account, at);
    this.ctx.storage.put(BANS_KEY, Object.fromEntries(this.bans));
  }

  // A ban made by a moderator: the account's rooms go at once (no grace),
  // and its sockets are told why and closed. Its later upgrades are refused
  // the same way. The object needs to remember a ban only until every access
  // token made before it has expired: a token made after it carries the ban
  // itself (mb), and the Worker refuses that one before the object is woken.
  // So each ban is kept until it ends or until the longest-lived token made
  // before it is dead, whichever is first, and the list stays small.
  async ban(request) {
    const body = await readJson(request, 4096);
    const account = typeof body.account === "string" ? body.account : "";
    if (!ACCOUNT_ID.test(account)) fail(400, "invalid", "account is not an account id.");
    const until = Number(body.until);
    if (!Number.isSafeInteger(until) || until < 0) fail(400, "invalid", "until is a time in unix seconds.");
    const at = this.now();
    const seconds = Math.floor(at / 1000);
    if (!inForce(until, seconds)) return this.lift(account, at);
    const ban = { until, reason: textOf(body.reason, 300), keep: Math.min(until, seconds + this.config.accessTtlSeconds + BAN_MARGIN_SECONDS) };
    this.bans.set(account, ban);
    this.saveBans(at);
    let rooms = 0;
    for (const record of [...this.registry.records()]) {
      if (record.account.id !== account) continue;
      this.lobby.dropRoom(record.id);
      rooms += 1;
    }
    const error = this.bannedError(ban);
    let closed = 0;
    for (const conn of [...this.conns.values()]) {
      if (conn.account !== account) continue;
      this.send(conn, error);
      this.closeConn(conn, CLOSE_BANNED, "Banned.");
      closed += 1;
    }
    return json({ ok: true, closed, rooms });
  }

  async unban(request) {
    const body = await readJson(request, 4096);
    const account = typeof body.account === "string" ? body.account : "";
    if (!ACCOUNT_ID.test(account)) fail(400, "invalid", "account is not an account id.");
    return this.lift(account, this.now());
  }

  // The mute in force on an account that a moderator made since its tokens
  // were made, or null. Kept the way a ban is (banOf): until it ends, or until
  // every access token made before it is dead, whichever is first; a token
  // made after it carries the mute itself (mm).
  muteOf(account, at) {
    const mute = this.mutes.get(account);
    if (!mute) return null;
    const seconds = Math.floor(at / 1000);
    if (!inForce(mute.until, seconds) || !inForce(mute.keep, seconds)) {
      this.mutes.delete(account);
      return null;
    }
    return mute;
  }

  saveMutes(at) {
    for (const account of [...this.mutes.keys()]) this.muteOf(account, at);
    this.ctx.storage.put(MUTES_KEY, Object.fromEntries(this.mutes));
  }

  // A mute made or lifted by a moderator: it reaches the account's open
  // sockets now (their offers are stamped muted from now on, and their
  // attachments remember it through a hibernation), not when the token turns,
  // and the sockets it opens later with a token made before the mute (the
  // list above): dropping the connection is no way out of it.
  // A muted account hosts nothing: its rooms go at once.
  async mute(request) {
    const body = await readJson(request, 4096);
    const account = typeof body.account === "string" ? body.account : "";
    if (!ACCOUNT_ID.test(account)) fail(400, "invalid", "account is not an account id.");
    const until = Number(body.until);
    if (!Number.isSafeInteger(until) || until < 0) fail(400, "invalid", "until is a time in unix seconds.");
    const at = this.now();
    const seconds = Math.floor(at / 1000);
    const muted = inForce(until, seconds);
    if (muted) this.mutes.set(account, { until, keep: Math.min(until, seconds + this.config.accessTtlSeconds + BAN_MARGIN_SECONDS) });
    if (muted || this.mutes.delete(account)) this.saveMutes(at);
    let rooms = 0;
    if (muted) {
      for (const record of [...this.registry.records()]) {
        if (record.account.id !== account) continue;
        this.lobby.dropRoom(record.id);
        rooms += 1;
      }
    }
    let sockets = 0;
    for (const conn of this.conns.values()) {
      if (conn.account !== account) continue;
      conn.muted = muted ? until : 0;
      this.saveConn(conn);
      sockets += 1;
    }
    return json({ ok: true, sockets, rooms });
  }

  lift(account, at) {
    const lifted = this.bans.delete(account);
    if (lifted) this.saveBans(at);
    return json({ ok: true, lifted });
  }

  // GET /rooms?…: the listing for GET /v1/lobby/rooms. The Worker keeps each
  // answer for five seconds, so most listings never reach the object; those
  // that do share the per-address listing budget with the sockets.
  listing(request, url) {
    const address = addressKey(request.headers.get("X-OH-Address"));
    const at = this.now();
    if (!this.tables.requests.get(address, at).take(at)) {
      return json({ error: "rate-limited", message: "Too many requests from this address." }, 429, { "Retry-After": "1" });
    }
    const query = parseListingQuery(url.searchParams);
    if (!query.ok) return json({ error: "invalid", message: `Invalid listing query: ${query.error}.` }, 400);
    if (!this.tables.listings.get(address, at).take(at)) {
      return json({ error: "rate-limited", message: "Too many listings asked for." }, 429, { "Retry-After": "1" });
    }
    return new Response(this.registry.listingText(query.filters, query.page), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
}
