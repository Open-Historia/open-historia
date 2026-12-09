/*! Open Historia — a smoke test of the cloud Worker in the real runtime © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A smoke test against `wrangler dev`, run by hand (npm run smoke, after npm run dev in another terminal): the game's
// own account and sync code against the Worker in the real runtime.
//   node dev/smoke.mjs http://127.0.0.1:8787  (from cloud/)
const base = process.argv[2] || "http://127.0.0.1:8787";
const memory = new Map();
globalThis.localStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
const session = await import("../../src/account/session.js");
const { createSyncEngine } = await import("../../src/account/sync/engine.js");
const { cloudSyncRemote } = await import("../../src/account/sync/remote.js");
const { openVault } = session;
localStorage.setItem(session.CLOUD_URL_KEY, base);
const ok = (label, value) => console.log(`${value ? "ok  " : "FAIL"} ${label}`);
const stamp = Date.now().toString(36);

const { recoveryCode } = await session.signUp({ email: `smoke-${stamp}@example.test`, password: "a long password here", displayName: `Smoke ${stamp}` });
ok("sign up returns a recovery code", /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(recoveryCode));
ok("vault open", session.getAccountState().vault === "open");

// A sync round with a stand-in library of one game.
const games = new Map([["rome", { name: "Rome", world: { polities: Array.from({ length: 3000 }, (_, i) => ({ name: `P${i}`, v: i })) }, stamp: "1" }]]);
const source = {
  kind: "game", policy: "copy",
  list: async () => [...games].map(([localId, e]) => ({ localId, name: e.name, stamp: e.stamp })),
  busy: () => false,
  read: async (entry) => ({ meta: { name: games.get(entry.localId).name }, parts: { head: JSON.stringify({ game: { name: games.get(entry.localId).name } }), "data.world": JSON.stringify(games.get(entry.localId).world) } }),
  create: async () => "x", replace: async () => {}, remove: async () => {}, copyName: (n) => n,
};
const engine = createSyncEngine({ sources: [source], remote: cloudSyncRemote(), keys: await openVault(), device: "Smoke", storage: localStorage, stateKey: "s" });
const first = await engine.run();
ok(`sync pushed the game (${first.pushed})`, first.pushed === 1);
const second = await engine.run();
ok("a second sync has nothing to do", second.pushed === 0 && second.applied === 0);
// Another device of the same account receives it: the pack comes down as a
// stream from R2, and the game is put together again from its chunks.
const received = [];
const otherMemory = new Map();
const other = createSyncEngine({
  sources: [{ ...source, list: async () => [], create: async (parts) => received.push(parts) && "y" }],
  remote: cloudSyncRemote(),
  keys: await openVault(),
  device: "Smoke 2",
  storage: { getItem: (k) => (otherMemory.has(k) ? otherMemory.get(k) : null), setItem: (k, v) => otherMemory.set(k, String(v)), removeItem: (k) => otherMemory.delete(k) },
  stateKey: "s2",
});
const third = await other.run();
ok(`another device received the game (${third.applied})`, third.applied === 1 && received[0]?.["data.world"] === JSON.stringify(games.get("rome").world));
// A changed game goes up as one more pack, in the commit's own request.
games.get("rome").world.polities[1500].v = -1;
games.get("rome").stamp = "2";
const fourth = await engine.run();
ok(`a change synced (${fourth.pushed})`, fourth.pushed === 1);

// Stats, the cron, the leaderboard.
const token = await session.getAccessToken();
const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
// One report a day: the counts and the achievements together (a second inside 24 hours is refused).
const kept = await post("/v1/stats", { turns: 7, outputTokens: 1234, achievements: { unlocked: [{ key: "global:first-skip", title: "Time Marches On", description: "Complete your first time skip.", icon: "hourglass", at: new Date().toISOString() }], progress: [], globalTotal: 50 } });
ok("stats kept", kept.kept?.turns === 7);
ok("a second report the same day is refused", (await post("/v1/stats", { turns: 1 })).error === "report-daily");
const cron = await fetch(`${base}/cdn-cgi/handler/scheduled?cron=0+*+*+*+*`);
ok(`cron ran (${cron.status})`, cron.ok);
const board = await fetch(`${base}/v1/leaderboard`).then((r) => r.json());
const mine = board.boards?.turns?.find((row) => row.name === `Smoke ${stamp}`);
// The leaderboard is cached for up to 5 minutes (stats.js cachedPublic): a second
// run within that time is shown the board from before its own account.
ok(mine ? "on the leaderboard" : "on the leaderboard (a run in the last 5 minutes leaves it cached: wait and run again)", Boolean(mine));
const profile = await fetch(`${base}/v1/profiles/${mine?.id}?v=${mine?.v}`).then((r) => r.json());
ok("profile with the achievement", profile.achievements?.unlocked?.[0]?.title === "Time Marches On");

// The lobby: a socket with the token, a listing.
const socket = new WebSocket(`${base.replace(/^http/, "ws")}/v1/lobby/ws`, { protocols: ["oh-lobby.v1", `bearer.${token}`], headers: { Origin: "http://localhost:3811" } });
const opened = await new Promise((resolve) => {
  socket.onopen = () => resolve(true);
  socket.onerror = () => resolve(false);
  setTimeout(() => resolve(false), 8000);
});
ok("lobby socket opened", opened);
const listing = await new Promise((resolve) => {
  socket.onmessage = (event) => resolve(JSON.parse(event.data));
  socket.send(JSON.stringify({ t: "list" }));
  setTimeout(() => resolve(null), 8000);
});
ok(`lobby listing answered (${listing?.t})`, listing?.t === "rooms");
const pong = await new Promise((resolve) => {
  socket.onmessage = (event) => resolve(event.data);
  socket.send("ping");
  setTimeout(() => resolve(null), 5000);
});
ok("ping answered by the runtime", pong === "pong");
socket.close();
const http = await fetch(`${base}/v1/lobby/rooms`, { headers: { Authorization: `Bearer ${token}` } });
ok(`lobby listing over HTTP (${http.status})`, http.ok);
const anonymous = await fetch(`${base}/v1/lobby/rooms`);
ok(`lobby listing refused without an account (${anonymous.status})`, anonymous.status === 401);

await session.signOut();
await session.signIn({ email: `smoke-${stamp}@example.test`, password: "a long password here" });
ok("signed back in, vault reopened", session.getAccountState().vault === "open");
const mod = await fetch(`${base}/mod`);
ok(`moderation page served (${mod.status})`, mod.ok);
