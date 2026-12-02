/*! Open Historia — the rooms the public lobby knows, who holds each, and their grace © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A room is registered by a host's connection and belongs to that connection:
// only it can update the room or take it down, and only with a fresh
// signature by the room's host key (lobby.js checks the signature before it
// calls register; check, which changes nothing, may come first). A room's id
// is derived from its host key (signatures.js roomIdFor), so an id belongs to
// one key for good, even after its room is gone.
//
// When the host's connection closes, the room is not dropped at once. For a
// grace (30 s) it stays listed but refuses offers, and the same host key can
// take it back from a new connection: a host whose network blinked keeps its
// place in the listing. After the grace it is gone. There is no timer for
// that: a room in its grace carries the time its grace ends (graceUntil), and
// the Durable Object's one alarm, set at the earliest such time, removes the
// rooms `expired` names (LobbyDO.js). A timer would keep the object awake; an
// alarm does not.
//
// Each update must carry a later timestamp than the last one accepted for the
// room, so a signed registration seen once cannot be played back to undo a
// later change or to take the room back during its grace.
//
// Limits: rooms in all, rooms per address (and per IPv6 /48), and rooms per
// account. An account is a person as far as the lobby can tell, an address a
// household; either alone could be got around with more of the other.
//
// What outlives the object: each room is one storage key, written through
// `persist` when it is registered, updated, reclaimed or starts its grace,
// and dropped through `forget` when it goes. Nothing else here is stored. The
// owner is stored by its connection id, and LobbyDO.js finds the connection
// again (restore) from the sockets the runtime kept while the object slept.
//
// Listing pages are cached as the text that goes out: asking again for a page
// costs a lookup, not a sort and a serialization. The cache is emptied when
// any room changes, and a page is recomputed at most once a second (for its
// ageSeconds).

import { canonicalJson } from "./signatures.js";
import { NETWORK_SHARE, networkKey } from "./net.js";

export const PAGE_SIZE = 50;
const CACHED_PAGES = 64;

// Case- and form-insensitive text for the search filter.
const fold = (text) => text.normalize("NFKC").toLowerCase();

const players = (record) => record.data.seats - record.data.open;

export const createRoomRegistry = ({
  maxRooms,
  maxRoomsPerIp,
  maxRoomsPerAccount,
  graceMs,
  now,
  persist = () => {},
  forget = () => {},
}) => {
  const rooms = new Map();
  // Rooms per "ip <address>", "net <IPv6 /48>" and "account <id>".
  const counts = new Map();
  const pages = new Map();

  const countFor = (key) => counts.get(key) ?? 0;
  const bump = (key, delta) => {
    const next = countFor(key) + delta;
    if (next > 0) counts.set(key, next);
    else counts.delete(key);
  };
  const count = (record, delta) => {
    bump(`ip ${record.address}`, delta);
    const network = networkKey(record.address);
    if (network) bump(`net ${network}`, delta);
    bump(`account ${record.account.id}`, delta);
  };
  // Whether one more room at `address` (moved from `from`, if it is a room in
  // its grace changing hands) would go past a limit.
  const addressFull = (address, from = null) => {
    if (address !== from && countFor(`ip ${address}`) >= maxRoomsPerIp) return true;
    const network = networkKey(address);
    if (network === null || (from !== null && networkKey(from) === network)) return false;
    return countFor(`net ${network}`) >= maxRoomsPerIp * NETWORK_SHARE;
  };
  const accountFull = (account, from = null) => account !== from && countFor(`account ${account}`) >= maxRoomsPerAccount;

  const changed = () => pages.clear();

  const setData = (record, room, ts) => {
    record.data = room;
    record.lastTs = ts;
    record.search = [fold(room.name), fold(room.scenario.name)];
    record.language = room.language.toLowerCase();
  };

  // A record as it is stored: plain data, the owner by its connection id.
  const stored = (record) => ({
    v: 1,
    room: record.data,
    lastTs: record.lastTs,
    createdAt: record.createdAt,
    owner: record.owner?.id ?? null,
    account: record.account,
    address: record.address,
    graceUntil: record.graceUntil,
  });
  const save = (record) => persist(record.id, stored(record));

  const blank = (room, extra) => ({
    id: room.roomId,
    hostKey: room.hostKey,
    graceUntil: null,
    // Joiners waiting on the host, by session id, and the budgets for this
    // room's offers and TURN credentials (all lobby.js's, in memory only).
    sessions: new Map(),
    offers: null,
    offerAddresses: null,
    hostTurn: null,
    joinerTurn: null,
    ...extra,
  });

  const refuse = (code, message) => ({ ok: false, code, message });
  const TOO_MANY_HERE = "This address already hosts as many rooms as it may.";
  const TOO_MANY_YOURS = `This account already hosts as many rooms as it may (${maxRoomsPerAccount}).`;

  // What registering `room` would do, changing nothing: "updated" (this owner
  // already holds it), "reclaimed" (it is in its grace), "hosted" (new), or a
  // refusal. None of it depends on the signature, so lobby.js asks first and
  // a message that would be refused anyway never costs a signature check.
  const decide = ({ owner, address, account, room, ts }) => {
    const existing = rooms.get(room.roomId);
    if (existing) {
      // Unreachable while ids are derived from host keys; kept so that the
      // binding holds even if that ever changes.
      if (existing.hostKey !== room.hostKey) return refuse("room-taken", "That room id is registered under another host key.");
      if (ts <= existing.lastTs) return refuse("stale", "Older than the room's last update: sign it again with a later ts.");
      if (existing.owner === owner) return { ok: true, how: "updated", existing };
      if (existing.owner !== null) return refuse("room-in-use", "Another connection is hosting that room.");
      if (addressFull(address, existing.address)) return refuse("too-many-rooms", TOO_MANY_HERE);
      if (accountFull(account.id, existing.account.id)) return refuse("too-many-rooms", TOO_MANY_YOURS);
      return { ok: true, how: "reclaimed", existing };
    }
    if (rooms.size >= maxRooms) return refuse("server-full", "The lobby is hosting as many rooms as it can.");
    if (addressFull(address)) return refuse("too-many-rooms", TOO_MANY_HERE);
    if (accountFull(account.id)) return refuse("too-many-rooms", TOO_MANY_YOURS);
    return { ok: true, how: "hosted", existing: null };
  };

  // Register a new room, update one this owner holds, or take one back during
  // its grace. `room` is a validated ROOM with a verified signature. A room
  // taken back belongs from then on to the account and address that took it.
  const register = (request) => {
    const decision = decide(request);
    if (!decision.ok) return decision;
    const { how, existing } = decision;
    const { owner, address, account, room, ts } = request;
    changed();
    if (how === "updated") {
      setData(existing, room, ts);
      save(existing);
      return { ok: true, record: existing, how };
    }
    if (how === "reclaimed") {
      count(existing, -1);
      existing.owner = owner;
      existing.address = address;
      existing.account = account;
      existing.graceUntil = null;
      count(existing, 1);
      setData(existing, room, ts);
      save(existing);
      return { ok: true, record: existing, how };
    }
    const record = blank(room, { owner, address, account, createdAt: now() });
    setData(record, room, ts);
    rooms.set(record.id, record);
    count(record, 1);
    save(record);
    return { ok: true, record, how: "hosted" };
  };

  // The room's record, gone from the registry and from storage, or null.
  const remove = (roomId) => {
    const record = rooms.get(roomId);
    if (!record) return null;
    rooms.delete(roomId);
    count(record, -1);
    changed();
    forget(roomId);
    return record;
  };

  // The owner's connection closed: the grace starts. The room stays listed,
  // so the listing's pages stay as they are.
  const release = (owner, roomId) => {
    const record = rooms.get(roomId);
    if (!record || record.owner !== owner) return false;
    record.owner = null;
    record.graceUntil = now() + graceMs;
    save(record);
    return true;
  };

  // The ids of the rooms whose grace has run out by `at` (lobby.js dropRoom
  // removes each, with its joiners' sessions).
  const expired = (at) => {
    const ids = [];
    for (const record of rooms.values()) {
      if (record.owner === null && record.graceUntil !== null && record.graceUntil <= at) ids.push(record.id);
    }
    return ids;
  };

  // When the next grace ends, or null when no room is in one.
  const nextGraceEnd = () => {
    let next = null;
    for (const record of rooms.values()) {
      if (record.owner === null && record.graceUntil !== null && (next === null || record.graceUntil < next)) next = record.graceUntil;
    }
    return next;
  };

  // A room read back from storage after the object slept or restarted.
  // `owner` is the connection found again, or null. A room whose owner is gone
  // without a grace on record (its socket closed while the object was being
  // replaced, as after a deploy) starts its grace now, and that is written.
  const restore = (data, owner, at) => {
    const record = blank(data.room, {
      owner,
      address: data.address,
      account: data.account,
      createdAt: data.createdAt,
      graceUntil: owner ? null : data.graceUntil,
    });
    setData(record, data.room, data.lastTs);
    rooms.set(record.id, record);
    count(record, 1);
    if (!owner && record.graceUntil === null) {
      record.graceUntil = at + graceMs;
      save(record);
    }
    changed();
    return record;
  };

  // `q` is filters.q already folded (once per listing, not once per room).
  const matches = (record, filters, q) => {
    const room = record.data;
    if (room.visibility !== "public") return false;
    if (filters.scenario !== undefined && room.scenario.id !== filters.scenario) return false;
    if (filters.language !== undefined) {
      // "en" finds "en" and every "en-…"; "en-GB" finds only "en-GB".
      const wanted = filters.language.toLowerCase();
      if (record.language !== wanted && (wanted.includes("-") || !record.language.startsWith(`${wanted}-`))) return false;
    }
    if (filters.version !== undefined && room.version !== filters.version) return false;
    if (filters.fog !== undefined && room.fog !== filters.fog) return false;
    if (filters.cheats !== undefined && room.cheats !== filters.cheats) return false;
    if (filters.payment !== undefined && room.payment !== filters.payment) return false;
    if (filters.password !== undefined && room.password !== filters.password) return false;
    if (filters.minOpen !== undefined && room.open < filters.minOpen) return false;
    if (q && !record.search.some((text) => text.includes(q))) return false;
    return true;
  };

  // One page of public rooms: most players first, then the newest, then by id
  // so that paging is stable. A listing is the room as its host signed it,
  // plus the account hosting it (added by the lobby, outside what was
  // signed: a player can see whom to report), the players it has and how long
  // ago it was first registered.
  const list = (filters = {}, page = 0) => {
    const q = filters.q ? fold(filters.q) : "";
    const found = [];
    for (const record of rooms.values()) if (matches(record, filters, q)) found.push(record);
    found.sort((a, b) => players(b) - players(a) || b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const at = now();
    return {
      rooms: found.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((record) => ({
        ...record.data,
        host: { id: record.account.id, name: record.account.name },
        players: players(record),
        ageSeconds: Math.max(0, Math.floor((at - record.createdAt) / 1000)),
      })),
      total: found.length,
      page,
    };
  };

  // The same page as the JSON text of { t: "rooms", rooms, total, page },
  // from the cache when it can be.
  const listingText = (filters = {}, page = 0) => {
    const second = Math.floor(now() / 1000);
    const key = canonicalJson({ filters, page });
    const cached = pages.get(key);
    if (cached && cached.second === second) return cached.text;
    const text = JSON.stringify({ t: "rooms", ...list(filters, page) });
    pages.delete(key);
    pages.set(key, { second, text });
    if (pages.size > CACHED_PAGES) pages.delete(pages.keys().next().value);
    return text;
  };

  return {
    // The refusal registering would meet, or null (see decide).
    check: (request) => {
      const decision = decide(request);
      return decision.ok ? null : decision;
    },
    register,
    remove,
    release,
    expired,
    nextGraceEnd,
    restore,
    list,
    listingText,
    get: (roomId) => rooms.get(roomId) ?? null,
    records: () => rooms.values(),
    get size() {
      return rooms.size;
    },
  };
};
