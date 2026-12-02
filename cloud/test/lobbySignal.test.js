/*! Open Historia — tests for passing offers and answers through the public lobby © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/lobbySignal.test.js
//
// An offer reaches the room's host and nobody else, stamped with the joining
// account; the host's answer or deny reaches the joiner that made the offer
// and nobody else; nobody but the host's connection can answer, and nobody
// can take over another joiner's session. The relay carries signaling and
// nothing else: one answer per offer, a few offers per session, SDP that is
// SDP, and (with TURN on) relay candidates only; and no one socket or address
// can use up a room. (Ported from server-mp/test/signal.test.js.)

import test from "node:test";
import assert from "node:assert/strict";
import {
  CANDIDATES, answerPayload, denyPayload, hostIdentity, hostRoom, manualClock, offerPayload, randomHex, sdpWith, signal, startLobby,
} from "./lobbyHelpers.js";

const COTURN = { OH_TURN_MODE: "coturn", OH_TURN_SECRET: "0123456789abcdef".repeat(4), OH_TURN_URLS: "turn:turn.example.org:3478" };

test("an offer reaches the host, stamped with the joining account; its answer reaches that joiner alone", async () => {
  const lobby = startLobby();
  const { client: host, room } = await hostRoom(lobby);
  const joiner = await lobby.connect({ name: "Joan of Arc" });
  const bystander = await lobby.connect();

  const offer = offerPayload();
  await joiner.send(signal(room.roomId, "host", offer));
  assert.deepEqual(host.next("signal"), {
    t: "signal", roomId: room.roomId, from: offer.session, payload: offer,
    account: { id: joiner.account, name: "Joan of Arc", muted: false },
  });

  const answer = answerPayload(offer.session);
  await host.send(signal(room.roomId, offer.session, answer));
  assert.deepEqual(joiner.next("signal"), { t: "signal", roomId: room.roomId, from: "host", payload: answer });
  assert.equal(bystander.quiet(), null);

  // The joiner repeats its offer until it hears back; each copy gets through,
  // and so does a deny.
  await joiner.send(signal(room.roomId, "host", { ...offer, ts: Date.now() }));
  assert.equal(host.next("signal").from, offer.session);
  const deny = denyPayload(offer.session, "full");
  await host.send(signal(room.roomId, offer.session, deny));
  assert.deepEqual(joiner.next("signal").payload, deny);
  assert.equal(host.quiet(), null);
});

test("a muted account's offer says so; the mute ends when it says", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock });
  const { client: host, room } = await hostRoom(lobby);
  const until = Math.floor(clock.now() / 1000) + 60;
  const muted = await lobby.connect({ mute: until });
  await muted.send(signal(room.roomId, "host", offerPayload()));
  assert.equal(host.next("signal").account.muted, true);
  clock.advance(61_000);
  await muted.send(signal(room.roomId, "host", offerPayload()));
  assert.equal(host.next("signal").account.muted, false);
});

test("unlisted rooms are reached by their id like public ones", async () => {
  const lobby = startLobby();
  const { client: host, room } = await hostRoom(lobby, hostIdentity(), { visibility: "unlisted" });
  const joiner = await lobby.connect();
  const offer = offerPayload();
  await joiner.send(signal(room.roomId, "host", offer));
  assert.equal(host.next("signal").from, offer.session);
});

test("only the host's connection answers, only for a session it was offered, only to that joiner", async () => {
  const lobby = startLobby();
  const { client: host, room } = await hostRoom(lobby);
  const joiner = await lobby.connect();
  const other = await lobby.connect();
  const offer = offerPayload();
  await joiner.send(signal(room.roomId, "host", offer));
  host.next("signal");

  // Someone else answers as if they were the host.
  assert.equal((await other.request(signal(room.roomId, offer.session, answerPayload(offer.session)), "error")).code, "not-host");
  // The host answers a session nobody offered.
  const nobody = randomHex(16);
  assert.equal((await host.request(signal(room.roomId, nobody, answerPayload(nobody)), "error")).code, "unknown-session");
  // The host addresses one session with a payload for another.
  assert.equal((await host.request(signal(room.roomId, offer.session, answerPayload(nobody)), "error")).code, "session-mismatch");
  // The host sends an offer, or a joiner sends an answer to the host.
  assert.equal((await host.request(signal(room.roomId, offer.session, offerPayload(offer.session)), "error")).code, "wrong-payload");
  assert.equal((await joiner.request(signal(room.roomId, "host", answerPayload(offer.session)), "error")).code, "wrong-payload");
  // Another connection offers on the joiner's session, to have the answer sent to it.
  assert.equal((await other.request(signal(room.roomId, "host", offerPayload(offer.session)), "error")).code, "session-taken");
  // The host offers to its own room.
  assert.equal((await host.request(signal(room.roomId, "host", offerPayload()), "error")).code, "own-room");
  // A room that is not there.
  assert.equal((await joiner.request(signal(randomHex(16), "host", offerPayload()), "error")).code, "unknown-room");
  assert.equal((await host.request(signal(randomHex(16), offer.session, answerPayload(offer.session)), "error")).code, "unknown-room");

  // None of that reached the joiner, and the real answer still does.
  assert.equal(joiner.inbox.length, 0);
  await host.send(signal(room.roomId, offer.session, answerPayload(offer.session)));
  assert.equal(joiner.next("signal").from, "host");
  assert.equal(other.inbox.length, 0);
});

test("a session lasts two minutes, and goes when its joiner leaves", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock });
  const { client: host, room } = await hostRoom(lobby);

  const patient = await lobby.connect();
  const early = offerPayload();
  await patient.send(signal(room.roomId, "host", early));
  host.next("signal");
  clock.advance(2 * 60_000 + 1);
  assert.equal((await host.request(signal(room.roomId, early.session, answerPayload(early.session)), "error")).code, "unknown-session");

  const leaver = await lobby.connect();
  const gone = offerPayload();
  await leaver.send(signal(room.roomId, "host", gone));
  host.next("signal");
  await leaver.close();
  assert.equal((await host.request(signal(room.roomId, gone.session, answerPayload(gone.session)), "error")).code, "unknown-session");
});

test("a joiner holds only a few sessions at once: the oldest makes way", async () => {
  const lobby = startLobby({ limits: { sessionsPerConnection: 2 } });
  const { client: host, room } = await hostRoom(lobby);
  const joiner = await lobby.connect();
  const sessions = [offerPayload(), offerPayload(), offerPayload()];
  for (const offer of sessions) {
    await joiner.send(signal(room.roomId, "host", offer));
    host.next("signal");
  }
  const [oldest, middle, newest] = sessions.map((offer) => offer.session);
  assert.equal((await host.request(signal(room.roomId, oldest, answerPayload(oldest)), "error")).code, "unknown-session");
  await host.send(signal(room.roomId, middle, answerPayload(middle)));
  await host.send(signal(room.roomId, newest, answerPayload(newest)));
  assert.equal(joiner.next("signal").payload.session, middle);
  assert.equal(joiner.next("signal").payload.session, newest);
});

test("a room takes only so many offers a second, from everyone together", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, limits: { offerBurst: 3, offersPerSecond: 1 } });
  const { client: host, room } = await hostRoom(lobby);
  const joiners = [];
  for (let index = 0; index < 4; index += 1) joiners.push(await lobby.connect({ address: `198.51.100.${index + 1}` }));
  for (const joiner of joiners.slice(0, 3)) {
    await joiner.send(signal(room.roomId, "host", offerPayload()));
    host.next("signal");
  }
  assert.equal((await joiners[3].request(signal(room.roomId, "host", offerPayload()), "error")).code, "busy");
  clock.advance(1000);
  await joiners[3].send(signal(room.roomId, "host", offerPayload()));
  assert.equal(host.next("signal").t, "signal");
});

test("one answer or deny per offer: the relay is not a pipe", async () => {
  const lobby = startLobby();
  const { client: host, room } = await hostRoom(lobby);
  const joiner = await lobby.connect();
  const offer = offerPayload();
  await joiner.send(signal(room.roomId, "host", offer));
  host.next("signal");
  await host.send(signal(room.roomId, offer.session, answerPayload(offer.session)));
  joiner.next("signal");
  // A second answer to the same offer is refused, and never arrives.
  assert.equal((await host.request(signal(room.roomId, offer.session, answerPayload(offer.session)), "error")).code, "no-offer");
  assert.equal(joiner.quiet(), null);
  // A repeated offer earns one more (the host re-sends its answer), and only one.
  await joiner.send(signal(room.roomId, "host", { ...offer, ts: Date.now() }));
  host.next("signal");
  await host.send(signal(room.roomId, offer.session, denyPayload(offer.session)));
  assert.equal(joiner.next("signal").payload.t, "deny");
  assert.equal((await host.request(signal(room.roomId, offer.session, denyPayload(offer.session)), "error")).code, "no-offer");
});

test("a session carries only so many offers", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, limits: { offersPerSession: 3 } });
  const { client: host, room } = await hostRoom(lobby);
  const joiner = await lobby.connect();
  const offer = offerPayload();
  for (let index = 0; index < 3; index += 1) {
    await joiner.send(signal(room.roomId, "host", offer));
    host.next("signal");
    clock.advance(5000);
  }
  assert.equal((await joiner.request(signal(room.roomId, "host", offer), "error")).code, "session-spent");
  // A new session is a new start.
  await joiner.send(signal(room.roomId, "host", offerPayload()));
  assert.equal(host.next("signal").t, "signal");
});

test("no one socket, and no one address, can use up a room's offers", async () => {
  const clock = manualClock();
  const lobby = startLobby({ clock, limits: { maxConnectionsPerIp: 20 } });
  const from = (address) => lobby.connect({ address });
  const { client: host, room } = await hostRoom(lobby, hostIdentity(), {}, { connect: { address: "192.0.2.1" } });
  const delivered = async (socket) => {
    await socket.send(signal(room.roomId, "host", offerPayload()));
    host.next("signal");
  };

  // One socket: four offers at once, then one every two seconds; a fifth now
  // is refused, and a strike.
  const flooder = await from("198.51.100.1");
  for (let index = 0; index < 4; index += 1) await delivered(flooder);
  assert.equal((await flooder.request(signal(room.roomId, "host", offerPayload()), "error")).code, "rate-limited");
  // One address: eight at once across all its sockets.
  const second = await from("198.51.100.1");
  for (let index = 0; index < 4; index += 1) await delivered(second);
  const third = await from("198.51.100.1");
  assert.equal((await third.request(signal(room.roomId, "host", offerPayload()), "error")).code, "busy");
  // Everyone else still gets in.
  const player = await from("203.0.113.50");
  const offer = offerPayload();
  await player.send(signal(room.roomId, "host", offer));
  assert.equal(host.next("signal").from, offer.session);
});

test("an SDP must be SDP: v=0 first, printable lines, not too many or too long", async () => {
  const lobby = startLobby();
  const { client: host, room } = await hostRoom(lobby);
  const joiner = await lobby.connect();
  for (const sdp of [
    "hello there, this is not SDP",
    "v=0\r\ns=\u0001binary\r\n",
    `v=0\r\na=${"x".repeat(300)}\r\n`,
    `v=0\r\n${"a=x\r\n".repeat(120)}`,
    "v=0\r\nnot a line\r\n",
  ]) {
    const reply = await joiner.request(signal(room.roomId, "host", offerPayload(randomHex(16), { sdp })), "error");
    assert.equal(reply.code, "bad-sdp", JSON.stringify(sdp.slice(0, 30)));
  }
  assert.equal(host.inbox.length, 0);
});

for (const [mode, vars] of [
  ["coturn", COTURN],
  ["cloudflare", { OH_TURN_MODE: "cloudflare", OH_CF_TURN_KEY_ID: "key-id", OH_CF_TURN_API_TOKEN: "token" }],
]) {
  test(`with TURN on (${mode}), offers and answers carry relay candidates only, naming no client address`, async () => {
    const lobby = startLobby({ vars });
    const { client: host, room } = await hostRoom(lobby);
    const joiner = await lobby.connect();
    for (const candidate of [CANDIDATES.host, CANDIDATES.srflx, CANDIDATES.relayNamingClient]) {
      const reply = await joiner.request(signal(room.roomId, "host", offerPayload(randomHex(16), { sdp: sdpWith(CANDIDATES.relay, candidate) })), "error");
      assert.equal(reply.code, "bad-sdp");
    }
    assert.equal(host.inbox.length, 0);
    // Those were strikes; a fresh socket carries on.
    const player = await lobby.connect();
    const offer = offerPayload(randomHex(16), { sdp: sdpWith(CANDIDATES.relay) });
    await player.send(signal(room.roomId, "host", offer));
    assert.equal(host.next("signal").payload.sdp, offer.sdp);
    // The host is held to the same.
    const leaky = answerPayload(offer.session, { sdp: sdpWith(CANDIDATES.host) });
    assert.equal((await host.request(signal(room.roomId, offer.session, leaky), "error")).code, "bad-sdp");
    await host.send(signal(room.roomId, offer.session, answerPayload(offer.session, { sdp: sdpWith(CANDIDATES.relay) })));
    assert.equal(player.next("signal").payload.t, "answer");
  });
}

test("with TURN off, or set up only halfway, direct candidates pass", async () => {
  for (const vars of [{}, { OH_TURN_MODE: "coturn", OH_TURN_URLS: "turn:turn.example.org:3478" }, { OH_TURN_MODE: "cloudflare", OH_CF_TURN_KEY_ID: "key-id" }]) {
    const lobby = startLobby({ vars });
    const { client: host, room } = await hostRoom(lobby);
    const joiner = await lobby.connect();
    const offer = offerPayload(randomHex(16), { sdp: sdpWith(CANDIDATES.host, CANDIDATES.srflx) });
    await joiner.send(signal(room.roomId, "host", offer));
    assert.equal(host.next("signal").from, offer.session, JSON.stringify(vars));
  }
});
