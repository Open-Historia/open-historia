/*! Open Historia — a stand-in for the Durable Object runtime, for the lobby's tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the Workers runtime gives a Durable Object, as far as the lobby uses
// it, in plain JavaScript so the tests run offline in Node:
//
//   state.storage       get / put / delete / list, setAlarm / getAlarm /
//                       deleteAlarm; values are cloned in and out, as real
//                       storage serializes them, and every read and write is
//                       counted (the lobby must not write what it need not)
//   state.acceptWebSocket, getWebSockets, setWebSocketAutoResponse
//   socket pairs        send, close, accept, serializeAttachment (refusing
//                       more than 2 KB, as the runtime does) and
//                       deserializeAttachment
//
// "Hibernating" is done by the test helper: it drops the object and builds a
// new one over the same state, sockets and storage, which is what the runtime
// does when it evicts an object and a message later wakes it.

export const ATTACHMENT_LIMIT = 2048;
export const OPEN = 1;
export const CLOSING = 2;
export const CLOSED = 3;

const encoder = new TextEncoder();
const clone = (value) => (value === undefined ? undefined : structuredClone(value));

// The runtime's class, for a runtime-less Node.
export const installWorkersGlobals = () => {
  globalThis.WebSocketRequestResponsePair ??= class WebSocketRequestResponsePair {
    constructor(request, response) {
      this.request = request;
      this.response = response;
    }
  };
};

export const createFakeStorage = () => {
  const data = new Map();
  let alarm = null;
  const stats = { reads: 0, writes: 0, puts: 0, deletes: 0, alarmsSet: 0 };
  const keysOf = (key) => (Array.isArray(key) ? key : [key]);
  return {
    data,
    stats,
    async get(key) {
      stats.reads += 1;
      if (Array.isArray(key)) return new Map(key.filter((name) => data.has(name)).map((name) => [name, clone(data.get(name))]));
      return clone(data.get(key));
    },
    async put(key, value) {
      stats.writes += 1;
      stats.puts += 1;
      if (key && typeof key === "object") for (const [name, item] of Object.entries(key)) data.set(name, clone(item));
      else data.set(key, clone(value));
    },
    async delete(key) {
      stats.writes += 1;
      stats.deletes += 1;
      let count = 0;
      for (const name of keysOf(key)) if (data.delete(name)) count += 1;
      return Array.isArray(key) ? count : count === 1;
    },
    async list({ prefix = "", limit } = {}) {
      stats.reads += 1;
      const keys = [...data.keys()].filter((name) => name.startsWith(prefix)).sort();
      return new Map(keys.slice(0, limit ?? keys.length).map((name) => [name, clone(data.get(name))]));
    },
    async setAlarm(time) {
      stats.writes += 1;
      stats.alarmsSet += 1;
      alarm = Number(time instanceof Date ? time.getTime() : time);
    },
    async getAlarm() {
      stats.reads += 1;
      return alarm;
    },
    async deleteAlarm() {
      stats.writes += 1;
      alarm = null;
    },
    // For the test helper: when the alarm is due, and clearing it as the
    // runtime does just before it calls alarm().
    get alarm() {
      return alarm;
    },
    takeAlarm() {
      const due = alarm;
      alarm = null;
      return due;
    },
  };
};

const validCloseCode = (code) => code === 1000 || (code >= 3000 && code <= 4999) || [1001, 1002, 1003, 1007, 1008, 1009, 1010, 1011].includes(code);

// A WebSocketPair: `server` is what the object holds, `client` the far end a
// test reads. Server-side closes are queued on the state, so the helper can
// play the client's answering close frame back to the object.
export const createSocketPair = (state) => {
  const client = {
    readyState: OPEN,
    received: [],
    closed: null,
    server: null,
    receive(data) {
      client.received.push(data);
    },
  };
  const server = {
    readyState: OPEN,
    accepted: false,
    hibernatable: false,
    tags: [],
    attachment: null,
    client,
    accept() {
      server.accepted = true;
    },
    send(data) {
      if (server.readyState !== OPEN) throw new TypeError("Can't call WebSocket send() after close().");
      if (typeof data !== "string" && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) throw new TypeError("Not a message.");
      client.receive(data);
    },
    close(code = 1000, reason = "") {
      if (server.readyState === CLOSED || (server.readyState === CLOSING && !server.peerClosed)) {
        throw new TypeError("Can't call WebSocket close() after close().");
      }
      if (!validCloseCode(code)) throw new TypeError(`Invalid WebSocket close code: ${code}.`);
      if (encoder.encode(reason).length > 123) throw new TypeError("Close reason too long.");
      const initiated = !server.peerClosed;
      server.readyState = CLOSED;
      state.sockets.delete(server);
      if (initiated) {
        client.readyState = CLOSED;
        client.closed = { code, reason };
        if (server.hibernatable) state.serverCloses.push({ ws: server, code, reason });
      }
    },
    serializeAttachment(value) {
      const size = encoder.encode(JSON.stringify(value)).length;
      if (size > ATTACHMENT_LIMIT) throw new RangeError(`An attachment may be at most ${ATTACHMENT_LIMIT} bytes (this one is ${size}).`);
      state.stats.attachmentWrites += 1;
      state.stats.largestAttachment = Math.max(state.stats.largestAttachment, size);
      server.attachment = clone(value);
    },
    deserializeAttachment() {
      return server.attachment === null ? null : clone(server.attachment);
    },
  };
  client.server = server;
  return { client, server };
};

export const createFakeState = (name = "global") => {
  const storage = createFakeStorage();
  const sockets = new Set();
  const state = {
    id: { name, toString: () => name },
    storage,
    sockets,
    autoResponse: null,
    // Closes the object started, for the helper to answer.
    serverCloses: [],
    stats: { attachmentWrites: 0, largestAttachment: 0 },
    acceptWebSocket(ws, tags = []) {
      if (ws.hibernatable || ws.accepted) throw new TypeError("This WebSocket was already accepted.");
      ws.accepted = true;
      ws.hibernatable = true;
      ws.tags = [...tags];
      sockets.add(ws);
    },
    getWebSockets(tag) {
      return [...sockets].filter((ws) => ws.readyState === OPEN && (tag === undefined || ws.tags.includes(tag)));
    },
    setWebSocketAutoResponse(pair) {
      state.autoResponse = pair ?? null;
    },
    getWebSocketAutoResponse() {
      return state.autoResponse;
    },
    blockConcurrencyWhile: async (task) => task(),
    waitUntil() {},
  };
  return state;
};
