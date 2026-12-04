/*! Open Historia — a public game's players' accounts, from the host to every screen: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/multiplayer/host/gameHost.accounts.test.js
//
// A player who came in through a public lobby has an account, which the lobby
// stamped on their offer and the host session put on the player
// (session/host.js `account`: id, display name and whether it is muted). Every
// player's screen offers "Report" beside such a player, so the host's lobby
// names each seat's account: its id and its name, never whether it is muted,
// and only as the closed schema every screen reads the lobby by admits it.
// A private game's players have none, and their seats name none.
import test from "node:test";
import assert from "node:assert/strict";

import { createGameHost } from "./gameHost.js";
import { normalizeSettings } from "./settings.js";
import { HOST_MESSAGES, SHARED_GAME_VERSION } from "../game/messages.js";
import { validate } from "../protocol/validate.js";
import { seatReportTarget } from "../client/reportTargets.js";

const LATVIA = "Republic of Latvia";
const RUSSIA = "Russian Federation";
const ESTONIA = "Republic of Estonia";
const id = (n) => n.toString(16).padStart(16, "0");
const flush = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

const HOST_ACCOUNT = { id: "a0123456789abcdef01234567", name: "Arkniem" };
const ADA_ACCOUNT = { id: "a89abcdef0123456789abcdef", name: "Ada", muted: true };

const setup = () => {
  const docs = {
    game: { country: LATVIA, gameDate: "2014-04-01", round: 1 },
    world: { polityOverrides: Object.fromEntries([LATVIA, RUSSIA, ESTONIA].map((name) => [name, { code: name, name, status: "active" }])) },
    events: [],
    chat: [],
    actions: [],
    intercepts: {},
    colors: {},
    flags: {},
    advisor: [],
  };
  const update = (key) => async (fn) => {
    const next = await fn(structuredClone(docs[key]));
    if (next !== null && next !== undefined) docs[key] = next;
  };
  const sent = [];
  const host = createGameHost({
    transport: { send: (playerId, message) => sent.push({ id: playerId, message }) },
    settings: normalizeSettings({ roundMinutes: 10, visibility: "public" }).settings,
    hostSeat: { device: "device-host", name: "Host", country: LATVIA },
    countries: [LATVIA, RUSSIA, ESTONIA],
    store: {
      read: async () => structuredClone(docs),
      updateActions: update("actions"),
      updateChats: update("chat"),
      updateWorld: update("world"),
      updateGame: update("game"),
      updateAdvisor: update("advisor"),
      updateForces: async (fn) => {
        const next = await fn({ world: structuredClone(docs.world), actions: structuredClone(docs.actions), game: structuredClone(docs.game), events: structuredClone(docs.events) });
        if (next?.world) docs.world = next.world;
        if (next?.actions) docs.actions = next.actions;
      },
    },
    now: () => 1_000_000,
    timers: { setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} },
  });
  host.start();
  const lobbyOf = (player) => sent.filter((entry) => entry.id === player.id && entry.message.t === "lobby").at(-1)?.message;
  return { host, lobbyOf, sent };
};

// The host's screen, with the host's own account (host/engineMain.js reads it
// when a public game opens), and two players as session/host.js hands them over.
const hostScreen = { id: "host-screen", device: "device-host", name: "Host", account: HOST_ACCOUNT };
const ada = { id: "p-ada", device: "device-ada", name: "Ada the Great", account: ADA_ACCOUNT };
const bo = { id: "p-bo", device: "device-bo", name: "Bo" };

test("each seat names its player's account to every player, without whether it is muted", async () => {
  const s = setup();
  s.host.join(hostScreen);
  s.host.join(ada);
  s.host.join(bo);
  await s.host.receive(ada, { t: "pick", id: id(1), country: RUSSIA });
  await s.host.receive(bo, { t: "pick", id: id(2), country: ESTONIA });
  await flush();
  for (const viewer of [hostScreen, ada, bo]) {
    const lobby = s.lobbyOf(viewer);
    const seats = Object.fromEntries(lobby.seats.map((seat) => [seat.country, seat]));
    assert.deepEqual(seats[LATVIA].account, HOST_ACCOUNT, "the host's own");
    assert.deepEqual(seats[RUSSIA].account, { id: ADA_ACCOUNT.id, name: "Ada" }, "Ada's, its mute left out");
    assert.equal("account" in seats[ESTONIA], false, "Bo came in with none");
    assert.doesNotMatch(JSON.stringify(lobby), /muted/);
    // And every screen reads it by the schema it reads every lobby by.
    assert.equal(validate(HOST_MESSAGES.lobby, lobby).ok, true, `${viewer.name}'s lobby reads`);
  }
  // What each screen offers to report: everyone else with an account.
  const forAda = s.lobbyOf(ada).seats.map((seat) => seatReportTarget(seat, ADA_ACCOUNT.id)?.name ?? null);
  assert.deepEqual(forAda, ["Arkniem", null, null]);
  const forHost = s.lobbyOf(hostScreen).seats.map((seat) => seatReportTarget(seat, HOST_ACCOUNT.id)?.name ?? null);
  assert.deepEqual(forHost, [null, "Ada", null]);
});

test("an account stays named after its player leaves, and a reconnection's own account is the one named", async () => {
  const s = setup();
  s.host.join(hostScreen);
  s.host.join(ada);
  await s.host.receive(ada, { t: "pick", id: id(1), country: RUSSIA });
  // Under way, a leaver's seat stays theirs (the AI minds it) until they come back.
  await s.host.control.start();
  s.host.leave(ada);
  await flush();
  const away = s.lobbyOf(hostScreen).seats.find((seat) => seat.country === RUSSIA);
  assert.deepEqual(away.account, { id: ADA_ACCOUNT.id, name: "Ada" }, "someone who left can still be reported");
  // The same device back under a renamed account.
  s.host.join({ ...ada, id: "p-ada-2", account: { ...ADA_ACCOUNT, name: "Ada Lovelace" } });
  await flush();
  assert.equal(s.lobbyOf(hostScreen).seats.find((seat) => seat.country === RUSSIA).account.name, "Ada Lovelace");
  // An account that is not one (a malformed id) is never named.
  s.host.join({ id: "p-cy", device: "device-cy", name: "Cy", account: { id: "not an id!", name: "Cy" } });
  await s.host.receive({ id: "p-cy", device: "device-cy", name: "Cy" }, { t: "pick", id: id(3), country: ESTONIA });
  await flush();
  assert.equal("account" in s.lobbyOf(hostScreen).seats.find((seat) => seat.country === ESTONIA), false);
});

test("a muted player cannot write to the others; the rest of the game stands", async () => {
  const s = setup();
  s.host.join(hostScreen);
  s.host.join(ada);
  s.host.join(bo);
  await s.host.receive(ada, { t: "pick", id: id(1), country: RUSSIA });
  await s.host.receive(bo, { t: "pick", id: id(2), country: ESTONIA });
  await flush();
  const ackOf = (player, requestId) => s.sent.filter((entry) => entry.id === player.id && entry.message.t === "ack" && entry.message.id === requestId).at(-1)?.message;
  await s.host.receive(ada, { t: "post", id: id(3), text: "Hello, Baltic!" });
  await flush();
  assert.match(ackOf(ada, id(3)).error, /muted/, "Ada's post is refused");
  await s.host.receive(bo, { t: "post", id: id(4), text: "Hello, Baltic!" });
  await flush();
  assert.doesNotMatch(String(ackOf(bo, id(4))?.error ?? ""), /muted/, "Bo is not muted");
  await s.host.receive(ada, { t: "ready", id: id(5), ready: true });
  await flush();
  assert.doesNotMatch(String(ackOf(ada, id(5))?.error ?? ""), /muted/, "a muted player still plays");
  // Back without the mute (it ended): her words go through again.
  s.host.join({ ...ada, id: "p-ada-2", account: { ...ADA_ACCOUNT, muted: false } });
  await s.host.receive({ ...ada, id: "p-ada-2" }, { t: "post", id: id(6), text: "Back." });
  await flush();
  assert.doesNotMatch(String(ackOf({ id: "p-ada-2" }, id(6))?.error ?? ""), /muted/);
});

test("a muted host cannot write to the strangers who joined its public game either", async () => {
  const s = setup();
  // host/engineMain.js reads the host's own mute from its account as the public game opens.
  const mutedHost = { ...hostScreen, account: { ...HOST_ACCOUNT, muted: true } };
  s.host.join(mutedHost);
  s.host.join(bo);
  await s.host.receive(bo, { t: "pick", id: id(1), country: ESTONIA });
  await flush();
  const ackOf = (player, requestId) => s.sent.filter((entry) => entry.id === player.id && entry.message.t === "ack" && entry.message.id === requestId).at(-1)?.message;
  await s.host.receive(mutedHost, { t: "post", id: id(2), text: "Hello, everyone." });
  await flush();
  assert.match(String(ackOf(mutedHost, id(2))?.error ?? ""), /muted/, "the host's post is refused");
  // Its mute is never shown to the players.
  assert.doesNotMatch(JSON.stringify(s.lobbyOf(bo)), /muted/);
  // Unmuted, the host writes as before.
  const freeHost = { ...hostScreen, id: "host-screen-2", account: HOST_ACCOUNT };
  s.host.join(freeHost);
  await s.host.receive(freeHost, { t: "post", id: id(3), text: "Hello again." });
  await flush();
  assert.doesNotMatch(String(ackOf(freeHost, id(3))?.error ?? ""), /muted/);
});

test("a private game's lobby names no account, and reads as before", async () => {
  const s = setup();
  s.host.join({ ...hostScreen, account: undefined });
  s.host.join(bo);
  await s.host.receive(bo, { t: "pick", id: id(1), country: RUSSIA });
  await flush();
  const lobby = s.lobbyOf(bo);
  assert.equal(lobby.seats.some((seat) => "account" in seat), false);
  assert.equal(validate(HOST_MESSAGES.lobby, lobby).ok, true);
});

test("the lobby's schema takes a seat's account as id and name alone, and the version says so", () => {
  const seat = { country: RUSSIA, name: "Ada", status: "human", held: true, you: false };
  const lobby = (seats) => ({
    t: "lobby",
    settings: normalizeSettings({ visibility: "public" }).settings,
    scenario: { id: "fault-lines", name: "Fault Lines", hash: "abc" },
    countries: [RUSSIA],
    seats,
    started: false,
  });
  assert.equal(validate(HOST_MESSAGES.lobby, lobby([{ ...seat, account: { id: ADA_ACCOUNT.id, name: "Ada" } }])).ok, true);
  assert.equal(validate(HOST_MESSAGES.lobby, lobby([seat])).ok, true, "a seat with none");
  // Closed: a mute sent along would make every screen drop the lobby, so the host never sends one.
  assert.equal(validate(HOST_MESSAGES.lobby, lobby([{ ...seat, account: ADA_ACCOUNT }])).ok, false);
  assert.equal(validate(HOST_MESSAGES.lobby, lobby([{ ...seat, account: { id: "", name: "Ada" } }])).ok, false);
  // A screen from before would refuse such a lobby: the game's version moved on.
  assert.ok(Number(SHARED_GAME_VERSION) >= 19);
});
