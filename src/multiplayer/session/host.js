/*! Open Historia — hosting a multiplayer game: one token, many players © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The host listens on its room's topic (signaling/nostr.js) and answers every
// offer made with the invite token, up to the number of seats. Each answer is
// signed with the host key the token pins, so a player can tell the real host
// from anyone else who holds the token.
//
// Once a data channel opens, the first thing the player must send is a hello:
// its device key, a signature by that key over both ends' DTLS fingerprints
// (which binds the device to this very connection, so a hello cannot be lifted
// from one connection into another), and a proof derived from the token. The
// device key is who the player is: a device that comes back takes up the same
// place it left, and one that connects twice replaces its older connection.
//
// After that every message is rate-limited, parsed safely and checked against
// the schemas. A malformed one is dropped and counts a strike; enough strikes
// and the player is removed. Nothing a player sends reaches the game unchecked.

import { deriveRoomKeys } from "../invite.js";
import { fromBase64Url, equalBytes, randomBytes, toHex } from "../bytes.js";
import { signFields, verifyFields } from "../identity.js";
import { PLAYER_MESSAGE_MAX_CHARS, createDecoder, encodeMessage } from "../protocol/codec.js";
import { NAME, bool, obj, str, validate } from "../protocol/validate.js";
import { createNostrChannel } from "../signaling/nostr.js";
import { createPeer } from "../transport/peer.js";
import { CLOCK_SKEW_MS, PROTOCOL_VERSION, SIGNAL, createMessageSchema, isFresh, signed } from "./messages.js";

const DEFAULT_LIMITS = Object.freeze({
  // New connections a minute, from everyone. A lobby that fills at once is a
  // dozen people asking in the same minute, and each one whose connection
  // does not open asks again: thirty was fewer than a full lobby needs.
  offersPerMinute: 120,
  offersPerDevicePerMinute: 10,
  // Connections being opened at once, over and above the seats. Someone whose
  // network cannot reach the host holds one for pendingTimeoutMs; counted
  // against the seats, a few of them shut out everyone who could have got in.
  pendingBeyondSeats: 16,
  // How long a joiner who could not be reached stays on the host's list.
  unreachableMemoryMs: 5 * 60_000,
  messagesPerSecond: 30,
  messageBurst: 60,
  // The largest thing a player sends is the answer its own AI gave to a round
  // it pays for (host/settings.js payment "cycle"; game/messages.js "paid", at
  // most PAID_ANSWER_MAX characters of text and as many of a function call's
  // input, escaped once more inside the message). Before that it was its own
  // Projects board, a few hundred KB at the board's limit. A player's page
  // reads the same number, and sends nothing larger (protocol/codec.js).
  maxMessageChars: PLAYER_MESSAGE_MAX_CHARS,
  strikesToRemove: 5,
  pendingTimeoutMs: 30_000,
  helloTimeoutMs: 10_000,
  beaconIntervalMs: 15_000,
  pingIntervalMs: 15_000,
  answerCacheMs: 60_000,
});

// The account a public lobby stamps on an offer it passes to the host, null
// when there is none (or it is not that shape: nothing unchecked is kept).
const OFFER_ACCOUNT = { ...obj({ id: str(64, { min: 1, pattern: /^[A-Za-z0-9_-]+$/ }), name: NAME(64), muted: bool() }), nullable: true };

const sameProof = (a, b) => {
  try {
    return equalBytes(fromBase64Url(a), fromBase64Url(b));
  } catch {
    return false;
  }
};

export const createHostSession = ({
  invite,
  host,
  room,
  appMessages = {},
  channelFactory = (options) => createNostrChannel(options),
  peerFactory = (options) => createPeer(options),
  peerOptions = {},
  isBanned = () => false,
  // Whether a device may come in, and how many seats a newcomer could still
  // take, as the game counts its players (host/gameHost.js roomFor,
  // openSeats): a player whose device holds a seat is let back in whoever has
  // come meanwhile, and after the game is shared again, when this session has
  // never seen them. Without them, the connections open now are counted.
  roomFor = null,
  openSeats = null,
  // Whether a device is a player of the game (host/gameHost.js isMember): it
  // is let through however many others are asking to join.
  knows = null,
  onJoin = () => {},
  onLeave = () => {},
  onMessage = () => {},
  onStatus = () => {},
  log = () => {},
  now = () => Date.now(),
  timers = globalThis,
  limits: limitOverrides = {},
} = {}) => {
  if (host?.id !== invite?.hostKey) throw new Error("The invite token was made for another host key.");
  const limits = { ...DEFAULT_LIMITS, ...limitOverrides };
  const schema = createMessageSchema(appMessages);
  const roomInfo = { name: String(room?.name ?? "Open Historia"), seats: Math.max(1, Math.min(64, Number(room?.seats) || 8)), version: String(room?.version ?? "") };

  let currentInvite = invite;
  let keys = deriveRoomKeys(invite);
  let channel = null;
  let running = false;
  let beaconTimer = null;
  let pingTimer = null;
  let pingCounter = 0;
  const players = new Map();
  const byDevice = new Map();
  const pending = new Map();
  const answered = new Map();
  const consumedSessions = new Map();
  const banned = new Set();
  const offerKeyOf = (device, session) => `${device}\n${session}`;
  const consumedCap = Math.max(2048, limits.offersPerMinute * Math.ceil((CLOCK_SKEW_MS + 60_000) / 60_000) * 2);
  const rememberConsumed = (key) => {
    const t = now();
    consumedSessions.set(key, t + CLOCK_SKEW_MS + 60_000);
    if (consumedSessions.size > consumedCap) {
      for (const [k, expires] of consumedSessions) {
        if (expires < t) consumedSessions.delete(k);
      }
      while (consumedSessions.size > consumedCap) {
        const oldest = consumedSessions.keys().next().value;
        consumedSessions.delete(oldest);
      }
    }
  };
  const offerLog = [];
  // When this minute's offers were told "busy".
  const busyLog = [];
  const deviceOffers = new Map();

  const seated = () => [...players.values()].filter((player) => player.status === "connected").length;
  const hasRoom = (device) => (typeof roomFor === "function" ? Boolean(roomFor(device)) : seated() < roomInfo.seats);
  const openNow = () => (typeof openSeats === "function" ? Math.max(0, Math.trunc(Number(openSeats()) || 0)) : Math.max(0, roomInfo.seats - seated()));
  // `account`: on a public lobby, the account whose offer opened the player's
  // connection, as the lobby stamped it ({ id, name, muted }), so the game can
  // offer "Report" beside that player. A private game's players have none.
  const publicPlayer = (player) => ({
    id: player.id, name: player.name, device: player.device, status: player.status, rttMs: player.rttMs ?? null,
    ...(player.account ? { account: { ...player.account } } : {}),
  });

  // Joiners the host answered whose connection never opened: device → { name,
  // at }. The host's screen says so, because from the host's side they are
  // otherwise invisible, and it is the host's network as often as theirs.
  const unreachable = new Map();
  // A relay refused what the host sent for its time stamp: this computer's
  // clock is wrong, and nobody can find the lobby (signaling/nostr.js).
  let clockRefused = false;
  const unreachableNow = () => {
    const cutoff = now() - limits.unreachableMemoryMs;
    for (const [device, entry] of unreachable) if (entry.at < cutoff) unreachable.delete(device);
    return [...unreachable.values()].map((entry) => entry.name);
  };

  const report = () => onStatus({
    relays: channel?.status() ?? { connected: 0, total: 0 },
    players: [...players.values()].map(publicPlayer),
    pending: pending.size,
    joining: [...pending.values()].map((entry) => entry.name),
    unreachable: unreachableNow(),
    clockRefused,
    token: currentInvite.token,
  });

  const signPayload = (kind, payload) => {
    const [label, fields] = signed[kind](currentInvite.roomId, payload);
    return { ...payload, sig: signFields(host, label, fields) };
  };

  const publishBeacon = () => {
    if (!running) return;
    channel?.publish(signPayload("beacon", {
      t: "beacon", v: PROTOCOL_VERSION, name: roomInfo.name,
      open: openNow(), seats: roomInfo.seats, version: roomInfo.version, ts: now(),
    }));
  };

  const deny = (session, reason) => {
    channel?.publish(signPayload("deny", { t: "deny", v: PROTOCOL_VERSION, session, reason, ts: now() }));
  };

  // "" when an offer may be answered; "device" when its device has asked too
  // often (ignored), "busy" when everyone together has (denied "busy", so the
  // joiner tries again later and is told why). A device the game knows (a
  // player in it: `knows`) is never held to what everyone together may ask:
  // the per-device limit is by a key a joiner makes for itself, so a flood of
  // offers under fresh keys kept every seated player out, and they waited
  // without a word (the review of 2026-11-18, security S12).
  const withinRate = (device) => {
    const cutoff = now() - 60_000;
    while (offerLog.length && offerLog[0] < cutoff) offerLog.shift();
    while (busyLog.length && busyLog[0] < cutoff) busyLog.shift();
    for (const [key, times] of deviceOffers) if (!times.some((at) => at >= cutoff)) deviceOffers.delete(key);
    const mine = (deviceOffers.get(device) ?? []).filter((at) => at >= cutoff);
    if (mine.length >= limits.offersPerDevicePerMinute) return "device";
    const member = byDevice.has(device) || (typeof knows === "function" && Boolean(knows(device)));
    if (!member && offerLog.length >= limits.offersPerMinute) return "busy";
    if (!member) offerLog.push(now());
    mine.push(now());
    deviceOffers.set(device, mine);
    return "";
  };

  // One message at a time to each player: a large one (a view of the world is
  // megabytes, many frames) goes out whole before the next one's first frame.
  // A small message sent while a large one drained used to go out between its
  // parts, arrive first, and the view it had overtaken was then dropped as
  // older: the player never had the world, and the host thought it had.
  const outboxes = new WeakMap();
  const sendTo = (peer, message) => {
    const frames = encodeMessage(message);
    const busy = outboxes.get(peer);
    if (!busy && frames.length === 1) return peer.send(frames[0]);
    const next = (busy ?? Promise.resolve()).then(() => peer.sendAll(frames)).catch(() => false);
    outboxes.set(peer, next);
    void next.then(() => {
      if (outboxes.get(peer) === next) outboxes.delete(peer);
    });
    return true;
  };

  const dropPending = (session) => {
    const entry = pending.get(session);
    if (!entry) return;
    pending.delete(session);
    // An answer kept for a connection that is gone would only be sent again
    // to a joiner who then waits on nothing.
    answered.delete(session);
    rememberConsumed(session);
    timers.clearTimeout(entry.timer);
    entry.peer?.close();
    report();
  };

  // Answered, and the connection never opened: the two networks do not connect
  // directly. Kept for the host's screen until they get in or it grows old.
  const couldNotReach = (entry) => {
    log(`${entry.name} asked to join and was answered, but no connection to their computer opened`);
    unreachable.set(entry.device, { name: entry.name, at: now() });
  };

  // The reason goes out first and the connection closes a moment later: a
  // channel closed at once can drop what was just sent to it.
  const removePlayer = (player, reason, { closeWith } = {}) => {
    const peer = player.peer;
    player.peer = null;
    player.status = "gone";
    if (closeWith && peer?.open) {
      sendTo(peer, closeWith);
      timers.setTimeout(() => peer.close(), 150);
    } else {
      peer?.close();
    }
    players.delete(player.id);
    if (byDevice.get(player.device) === player.id) byDevice.delete(player.device);
    onLeave(publicPlayer(player), reason);
    publishBeacon();
    report();
  };

  const strike = (player, why) => {
    player.strikes += 1;
    log(`player ${player.name}: ${why} (strike ${player.strikes})`);
    if (player.strikes >= limits.strikesToRemove) {
      removePlayer(player, "misbehaving", { closeWith: { t: "reject", v: PROTOCOL_VERSION, reason: "misbehaving" } });
    }
  };

  // A token bucket per player: a burst is allowed, a stream is not.
  const allowMessage = (player) => {
    const elapsed = (now() - player.bucketAt) / 1000;
    player.bucketAt = now();
    player.tokens = Math.min(limits.messageBurst, player.tokens + elapsed * limits.messagesPerSecond);
    if (player.tokens < 1) return false;
    player.tokens -= 1;
    return true;
  };

  const handleHello = (entry, frame) => {
    if (entry.rejected) return;
    const reject = (reason) => {
      entry.rejected = true;
      timers.clearTimeout(entry.timer);
      sendTo(entry.peer, { t: "reject", v: PROTOCOL_VERSION, reason });
      log(`joiner ${entry.name}: refused (${reason})`);
      timers.setTimeout(() => dropPending(entry.key), 50);
    };
    const decoded = entry.decoder.feed(frame);
    if (decoded.pending) return;
    if (decoded.error) return reject("bad-hello");
    const checked = validate(schema, decoded.message);
    if (!checked.ok || checked.value.t !== "hello") return reject("bad-hello");
    const hello = checked.value;
    const { local: hostFingerprint, remote: playerFingerprint } = entry.peer.fingerprints();
    const [label, fields] = signed.hello(currentInvite.roomId, { session: entry.session, hostFingerprint, playerFingerprint });
    if (hello.session !== entry.session || hello.device !== entry.device || !hostFingerprint || !playerFingerprint
      || !verifyFields(hello.device, label, fields, hello.sig)
      || !sameProof(hello.proof, keys.joinProof([entry.session, hostFingerprint, playerFingerprint, hello.device]))) {
      return reject("bad-hello");
    }
    if (hello.version !== roomInfo.version) return reject("version");
    if (banned.has(hello.device) || isBanned(hello.device)) return reject("banned");

    const knownId = byDevice.get(hello.device);
    const known = knownId ? players.get(knownId) : null;
    if (!known && !hasRoom(hello.device)) return reject("full");

    timers.clearTimeout(entry.timer);
    pending.delete(entry.key);
    answered.delete(entry.key);
    rememberConsumed(entry.key);
    let player = known;
    const resumed = Boolean(known);
    if (known) {
      // The same device again: its new connection replaces the old one.
      if (known.peer && known.peer !== entry.peer) {
        const old = known.peer;
        known.peer = null;
        sendTo(old, { t: "reject", v: PROTOCOL_VERSION, reason: "replaced" });
        timers.setTimeout(() => old.close(), 50);
      }
    } else {
      player = { id: toHex(randomBytes(8)), device: hello.device, strikes: 0 };
      players.set(player.id, player);
      byDevice.set(hello.device, player.id);
    }
    Object.assign(player, {
      name: hello.name, peer: entry.peer, decoder: entry.decoder, session: entry.session,
      status: "connected", tokens: limits.messageBurst, bucketAt: now(), lastSeen: now(),
      // The account of the offer that opened this connection: one that comes
      // back is who it is now.
      account: entry.account,
    });
    unreachable.delete(hello.device);
    entry.bind(player);
    sendTo(player.peer, { t: "welcome", v: PROTOCOL_VERSION, player: player.id, room: { name: roomInfo.name, seats: roomInfo.seats } });
    log(`player ${player.name} ${resumed ? "is back" : "joined"}`);
    onJoin(publicPlayer(player), { resumed });
    publishBeacon();
    report();
  };

  const handleMessage = (player, frame) => {
    if (player.status !== "connected") return;
    // A message is charged once, when it is whole or refused. A large one comes
    // in many frames (protocol/codec.js), and charging each frame struck a paying
    // device's own answer to a round (near PLAYER_MESSAGE_MAX_CHARS, 50 to 300
    // frames) as a flood and removed the player. A message's frames are bounded
    // by the decoder itself: its size, its number of parts, two at once.
    const decoded = player.decoder.feed(frame);
    if (decoded.pending) return;
    if (!allowMessage(player)) return strike(player, "too many messages");
    if (decoded.error) return strike(player, decoded.error);
    const checked = validate(schema, decoded.message);
    if (!checked.ok) return strike(player, `an invalid message (${checked.error})`);
    const message = checked.value;
    player.lastSeen = now();
    switch (message.t) {
      case "ping":
        return sendTo(player.peer, { t: "pong", n: message.n });
      case "pong":
        if (player.pingSent && message.n === player.pingN) player.rttMs = now() - player.pingSent;
        return undefined;
      case "bye":
        return removePlayer(player, "left");
      case "hello":
      case "welcome":
      case "reject":
        return strike(player, `a ${message.t} out of place`);
      default:
        return onMessage(publicPlayer(player), message);
    }
  };

  const handleOffer = async (offer, account = null) => {
    const t = now();
    if (!isFresh(offer.ts, t)) return;
    const [label, fields] = signed.offer(currentInvite.roomId, offer);
    if (!verifyFields(offer.device, label, fields, offer.sig)) return log("an offer not signed by its claimed device");
    const offerKey = offerKeyOf(offer.device, offer.session);
    const consumedUntil = consumedSessions.get(offerKey);
    if (consumedUntil && consumedUntil >= t) return;
    const cached = answered.get(offerKey);
    if (cached && cached.expires > t) {
      if (cached.device !== offer.device) return;
      if (t - cached.lastSentAt < 2_500) return;
      cached.lastSentAt = t;
      // The joiner may have missed our answer: send the same one again.
      channel?.publish(cached.payload);
      return;
    }
    if (pending.has(offerKey)) return;
    const rate = withinRate(offer.device);
    if (rate === "busy" && busyLog.length < limits.offersPerMinute) {
      // As many denials a minute as offers, at most: a flood is not answered in kind.
      busyLog.push(now());
      log(`an offer from ${offer.name} came while too many were asking at once, and was told to try again`);
      return deny(offer.session, "busy");
    }
    if (rate) return log(`an offer from ${offer.name} was over the rate limit and was ignored`);
    if (banned.has(offer.device) || isBanned(offer.device)) return deny(offer.session, "banned");
    if (offer.version !== roomInfo.version) {
      log(`${offer.name} is on another version of the game (${offer.version}, this is ${roomInfo.version}) and was turned away`);
      return deny(offer.session, "version");
    }
    // The seats are who is IN. Connections still opening are held to a limit
    // of their own: the hello decides who gets a seat (handleHello), so a
    // joiner who cannot be reached costs nobody theirs.
    if (!byDevice.has(offer.device) && !hasRoom(offer.device)) return deny(offer.session, "full");

    // The connection opening again for a device already being opened is the
    // same person trying anew: the older try is let go before checking capacity.
    for (const [session, other] of pending) {
      if (other.device !== offer.device || other.opened) continue;
      if (other.answered) couldNotReach(other);
      dropPending(session);
    }

    const pendingLimit = roomInfo.seats + limits.pendingBeyondSeats;
    if (pending.size >= pendingLimit) {
      const returningMember = byDevice.has(offer.device) || knows(offer.device);
      if (returningMember) {
        for (const [session, other] of pending) {
          if (!other.opened && !byDevice.has(other.device) && !knows(other.device)) {
            dropPending(session);
            break;
          }
        }
      }
      if (pending.size >= pendingLimit) return deny(offer.session, "busy");
    }

    let bound = null;
    const entry = {
      key: offerKey,
      session: offer.session,
      device: offer.device,
      name: offer.name,
      account,
      opened: false,
      decoder: createDecoder({ maxMessageLength: limits.maxMessageChars }),
      bind: (player) => { bound = player; },
      timer: timers.setTimeout(() => {
        if (pending.get(offerKey) === entry) {
          if (entry.answered) couldNotReach(entry);
          else log(`${offer.name} asked to join, and no answer could be made in time`);
          dropPending(offerKey);
        }
      }, limits.pendingTimeoutMs),
    };
    log(`${offer.name} is asking to join`);
    entry.peer = peerFactory({
      ...peerOptions,
      timers,
      onOpen: () => {
        entry.opened = true;
        log(`connected to ${offer.name}'s computer; waiting for their hello`);
        timers.clearTimeout(entry.timer);
        entry.timer = timers.setTimeout(() => {
          if (pending.get(offerKey) === entry) {
            sendTo(entry.peer, { t: "reject", v: PROTOCOL_VERSION, reason: "timeout" });
            dropPending(offerKey);
          }
        }, limits.helloTimeoutMs);
      },
      onMessage: (frame) => (bound ? (bound.peer === entry.peer ? handleMessage(bound, frame) : undefined) : handleHello(entry, frame)),
      onClose: (reason) => {
        if (!running) return undefined;
        if (pending.get(offerKey) === entry) {
          if (entry.answered && !entry.opened) couldNotReach(entry);
          return dropPending(offerKey);
        }
        if (bound && bound.peer === entry.peer && players.get(bound.id) === bound && bound.status === "connected") {
          bound.status = "away";
          onLeave(publicPlayer(bound), reason);
          publishBeacon();
          report();
        }
        return undefined;
      },
    });
    pending.set(offerKey, entry);
    report();
    try {
      const sdp = await entry.peer.answerOffer(offer.sdp);
      if (pending.get(offerKey) !== entry || !running) return;
      const sentAt = now();
      const payload = signPayload("answer", { t: "answer", v: PROTOCOL_VERSION, session: offer.session, sdp, ts: sentAt });
      answered.set(offerKey, { payload, device: offer.device, expires: sentAt + limits.answerCacheMs, lastSentAt: sentAt });
      for (const [k, cache] of answered) if (cache.expires < now()) answered.delete(k);
      entry.answered = true;
      channel?.publish(payload);
    } catch (error) {
      if (pending.get(offerKey) !== entry || !running) return;
      log(`could not answer ${offer.name}: ${error?.message || error}`);
      dropPending(offerKey);
      deny(offer.session, "busy");
    }
  };

  // `meta`: what the channel knows of where a payload came from. The public
  // lobby's (signaling/lobbyServer.js) names the account that sent an offer;
  // the relays' (signaling/nostr.js) never does, so a private game's players
  // have no account.
  const onPayload = (payload, meta = {}) => {
    const checked = validate(SIGNAL, payload);
    if (!checked.ok) return log(`a malformed signaling message (${checked.error})`);
    if (checked.value.t !== "offer") return undefined;
    const said = validate(OFFER_ACCOUNT, meta?.account ?? null);
    handleOffer(checked.value, said.ok ? said.value : null);
    return undefined;
  };

  const openChannel = () => {
    const onRefused = ({ clock }) => {
      if (!clock || clockRefused) return;
      clockRefused = true;
      log("a relay refused what this computer sent for its time stamp: its clock is wrong, and nobody can find the lobby");
      report();
    };
    channel = channelFactory({ topic: keys.topic, key: keys.signalKey, onPayload, onStatus: report, onRefused, log, now, timers });
  };

  return {
    start() {
      if (running) return;
      running = true;
      openChannel();
      publishBeacon();
      beaconTimer = timers.setInterval(() => {
        publishBeacon();
        // The list of joiners who could not be reached grows old by itself.
        if (unreachable.size) report();
      }, limits.beaconIntervalMs);
      pingTimer = timers.setInterval(() => {
        pingCounter = (pingCounter + 1) % 2 ** 31;
        for (const player of players.values()) {
          if (player.status !== "connected") continue;
          player.pingN = pingCounter;
          player.pingSent = now();
          sendTo(player.peer, { t: "ping", n: pingCounter });
        }
      }, limits.pingIntervalMs);
      report();
    },

    // One player, or everyone connected (except whoever `except` names).
    send(playerId, message) {
      const player = players.get(playerId);
      if (!player || player.status !== "connected") return false;
      return sendTo(player.peer, message);
    },
    broadcast(message, { except = null } = {}) {
      let count = 0;
      for (const player of players.values()) {
        if (player.status !== "connected" || player.id === except) continue;
        if (sendTo(player.peer, message)) count += 1;
      }
      return count;
    },

    kick(playerId, { ban = false } = {}) {
      const player = players.get(playerId);
      if (!player) return false;
      if (ban) banned.add(player.device);
      if (player.status === "connected") removePlayer(player, "kicked", { closeWith: { t: "reject", v: PROTOCOL_VERSION, reason: ban ? "banned" : "kicked" } });
      else removePlayer(player, "kicked");
      return true;
    },

    // A new token for the same game. Whoever held the old one can no longer
    // reach the host; everyone already connected stays.
    rotate(nextInvite) {
      if (nextInvite?.hostKey !== host.id) throw new Error("The new token was made for another host key.");
      for (const session of [...pending.keys()]) dropPending(session);
      consumedSessions.clear();
      currentInvite = nextInvite;
      keys = deriveRoomKeys(nextInvite);
      answered.clear();
      consumedSessions.clear();
      if (running) {
        channel?.close();
        openChannel();
        publishBeacon();
      }
      report();
    },

    setRoom({ name, seats } = {}) {
      if (name !== undefined) roomInfo.name = String(name);
      if (seats !== undefined) roomInfo.seats = Math.max(1, Math.min(64, Number(seats) || roomInfo.seats));
      publishBeacon();
      report();
    },

    players: () => [...players.values()].map(publicPlayer),

    stop() {
      if (!running) return;
      running = false;
      timers.clearInterval(beaconTimer);
      timers.clearInterval(pingTimer);
      for (const player of [...players.values()]) {
        if (player.status === "connected") sendTo(player.peer, { t: "bye", reason: "closed" });
        const peer = player.peer;
        timers.setTimeout(() => peer?.close(), 50);
      }
      players.clear();
      byDevice.clear();
      answered.clear();
      for (const session of [...pending.keys()]) dropPending(session);
      consumedSessions.clear();
      channel?.close();
      channel = null;
      report();
    },
  };
};
