/*! Open Historia — one WebRTC connection between a player and the host © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The host holds one of these per player, and each player one to the host:
// the game is a star around the host, and players never connect to each other.
//
// ICE candidates ride inside the offer and the answer (we wait for gathering
// to finish, up to a limit, instead of trickling them one by one over
// signaling), so a connection costs one signaling message each way.
//
// Until the game has its own relay, only STUN servers are offered: they tell a
// device its public address and nothing passes through them. The connection is
// then direct, so the host and each player can see each other's IP address, and
// some strict networks (mobile carrier NAT, some offices) will not connect at
// all. With a TURN relay configured, `relayOnly` forces every connection through
// it and neither side sees the other's address.

export const DEFAULT_ICE_SERVERS = Object.freeze([
  { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] },
]);

// "sha-256 AB:CD:…" from an SDP's first a=fingerprint line, or "". The
// fingerprint names the DTLS certificate the connection is encrypted with, so
// signing it binds a device's (or the host's) key to this very connection.
export const sdpFingerprint = (sdp) => {
  const match = /^a=fingerprint:(\S+)\s+([0-9A-Fa-f:]+)\s*$/m.exec(String(sdp ?? ""));
  return match ? `${match[1].toLowerCase()} ${match[2].toUpperCase()}` : "";
};

// "candidate:842163049 1 udp 1677729535 203.0.113.5 54321 typ srflx raddr
// 192.168.1.2 rport 54321 …", as onicecandidate gives it.
const parseCandidate = (line) => {
  const parts = String(line ?? "").trim().replace(/^a=/, "").replace(/^candidate:/, "").split(/\s+/);
  if (parts.length < 8 || parts[6] !== "typ") return null;
  const extra = {};
  for (let index = 8; index + 1 < parts.length; index += 2) extra[parts[index]] = parts[index + 1];
  return {
    component: parts[1], protocol: parts[2].toLowerCase(), address: parts[4], port: Number(parts[5]), type: parts[7],
    base: extra.raddr && extra.raddr !== "0.0.0.0" && extra.raddr !== "::" && Number(extra.rport) ? `${extra.raddr} ${extra.rport}` : "",
  };
};

// What kind of network a device's own ICE candidates say it is on, for a
// direct connection FROM somewhere else:
//   open       one public address for whoever asks: others can connect to it
//   symmetric  a different public port for every server asked, so the address
//              a STUN server saw is not the one a player would reach: most
//              direct connections to it fail (carrier and campus networks)
//   blocked    no public address was found at all (UDP to the STUN servers is
//              blocked, by a firewall or a VPN, or there is no way out)
//   unknown    nothing to judge by
// Never "symmetric" by guesswork: only when one local port was given two
// public ones. Where the browser hides the local port (it does while it hides
// local addresses), that is when there are more public candidates than local
// ones to have come from.
export const classifyCandidates = (lines) => {
  const udp = (Array.isArray(lines) ? lines : []).map(parseCandidate)
    .filter((candidate) => candidate && candidate.protocol === "udp" && candidate.component === "1");
  if (!udp.length) return "unknown";
  const mapped = udp.filter((candidate) => candidate.type === "srflx");
  if (!mapped.length) return "blocked";
  if (mapped.every((candidate) => candidate.base)) {
    const perBase = new Map();
    for (const candidate of mapped) {
      if (!perBase.has(candidate.base)) perBase.set(candidate.base, new Set());
      perBase.get(candidate.base).add(`${candidate.address} ${candidate.port}`);
    }
    return [...perBase.values()].some((seen) => seen.size > 1) ? "symmetric" : "open";
  }
  const local = udp.filter((candidate) => candidate.type === "host").length;
  return mapped.length > local ? "symmetric" : "open";
};

// Ask this device's own network what it is (classifyCandidates): one
// connection that goes nowhere, for the candidates it gathers. A hint for the
// screens, never a gate: a connection is still tried whatever this says.
export const probeNetwork = async ({
  RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
  iceServers = DEFAULT_ICE_SERVERS,
  timeoutMs = 6000,
  timers = globalThis,
} = {}) => {
  if (typeof RTCPeerConnectionImpl !== "function") return "unknown";
  let connection = null;
  let timer = null;
  try {
    connection = new RTCPeerConnectionImpl({ iceServers });
    const lines = [];
    const gathered = new Promise((resolve) => {
      timer = timers.setTimeout(resolve, timeoutMs);
      connection.onicecandidate = (event) => {
        if (event?.candidate?.candidate) return lines.push(event.candidate.candidate);
        // No candidate: that was the last of them.
        if (!event?.candidate) {
          timers.clearTimeout(timer);
          resolve();
        }
        return undefined;
      };
    });
    connection.createDataChannel("probe");
    await connection.setLocalDescription(await connection.createOffer());
    await gathered;
    return classifyCandidates(lines);
  } catch {
    return "unknown";
  } finally {
    timers.clearTimeout(timer);
    try {
      connection?.close();
    } catch {
      // already closed
    }
  }
};

export const createPeer = ({
  RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
  iceServers = DEFAULT_ICE_SERVERS,
  relayOnly = false,
  gatherTimeoutMs = 5000,
  disconnectGraceMs = 8000,
  onOpen = () => {},
  onMessage = () => {},
  onClose = () => {},
  timers = globalThis,
} = {}) => {
  if (typeof RTCPeerConnectionImpl !== "function") throw new Error("This device cannot make WebRTC connections.");
  const connection = new RTCPeerConnectionImpl({
    iceServers,
    ...(relayOnly ? { iceTransportPolicy: "relay" } : {}),
  });
  let channel = null;
  let closed = false;
  let graceTimer = null;
  const drainWaiters = new Set();
  const gatherWaiters = new Set();

  const finish = (reason) => {
    if (closed) return;
    closed = true;
    timers.clearTimeout(graceTimer);
    for (const wake of drainWaiters) wake();
    drainWaiters.clear();
    for (const wake of gatherWaiters) wake();
    gatherWaiters.clear();
    try {
      channel?.close();
    } catch {
      // already closed
    }
    try {
      connection.close();
    } catch {
      // already closed
    }
    onClose(reason);
  };

  const wire = (dataChannel) => {
    channel = dataChannel;
    channel.bufferedAmountLowThreshold = 256 * 1024;
    let opened = false;
    const fireOpen = () => {
      if (opened || closed || channel !== dataChannel) return;
      opened = true;
      onOpen();
    };
    channel.onopen = fireOpen;
    channel.onmessage = (event) => {
      // Text frames only: binary has no place in this protocol.
      if (!closed && typeof event?.data === "string") onMessage(event.data);
    };
    channel.onclose = () => finish("closed");
    channel.onerror = () => {};
    channel.onbufferedamountlow = () => {
      for (const wake of drainWaiters) wake();
      drainWaiters.clear();
    };
    if (channel.readyState === "open" && !closed) {
      queueMicrotask(() => {
        if (channel?.readyState === "open") fireOpen();
      });
    }
  };

  connection.onconnectionstatechange = () => {
    const state = connection.connectionState;
    if (state === "failed" || state === "closed") finish(state);
    else if (state === "disconnected") {
      // Often a moment's loss of the network; give it a chance to come back.
      timers.clearTimeout(graceTimer);
      graceTimer = timers.setTimeout(() => {
        if (connection.connectionState === "disconnected") finish("disconnected");
      }, disconnectGraceMs);
    } else if (state === "connected") timers.clearTimeout(graceTimer);
  };

  const gathered = () => new Promise((resolve) => {
    if (closed || connection.iceGatheringState === "complete") return resolve();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      timers.clearTimeout(timer);
      gatherWaiters.delete(done);
      connection.removeEventListener?.("icegatheringstatechange", check);
      resolve();
    };
    const check = () => {
      if (connection.iceGatheringState === "complete") done();
    };
    connection.addEventListener?.("icegatheringstatechange", check);
    const timer = timers.setTimeout(done, gatherTimeoutMs);
    gatherWaiters.add(done);
  });

  return {
    // The player's side: the offer to publish.
    async createOffer() {
      wire(connection.createDataChannel("oh", { ordered: true }));
      await connection.setLocalDescription(await connection.createOffer());
      await gathered();
      if (closed) throw new Error("closed");
      return connection.localDescription?.sdp ?? "";
    },
    async acceptAnswer(sdp) {
      await connection.setRemoteDescription({ type: "answer", sdp });
    },
    // The host's side: the answer to a player's offer.
    async answerOffer(sdp) {
      connection.ondatachannel = (event) => {
        if (!channel && event.channel?.label === "oh") wire(event.channel);
        else event.channel?.close();
      };
      await connection.setRemoteDescription({ type: "offer", sdp });
      await connection.setLocalDescription(await connection.createAnswer());
      await gathered();
      if (closed) throw new Error("closed");
      return connection.localDescription?.sdp ?? "";
    },
    send(frame) {
      if (closed || channel?.readyState !== "open") return false;
      try {
        channel.send(frame);
        return true;
      } catch {
        return false;
      }
    },
    // Many frames (one large message), paced by what the channel has buffered
    // so a multi-megabyte view of the world does not sit in memory twice.
    async sendAll(frames, { highWater = 1024 * 1024 } = {}) {
      for (const frame of frames) {
        while (!closed && channel?.bufferedAmount > highWater) {
          await new Promise((resolve) => {
            let timerId = null;
            const done = () => {
              drainWaiters.delete(done);
              if (timerId !== null) {
                timers.clearTimeout(timerId);
                timerId = null;
              }
              resolve();
            };
            drainWaiters.add(done);
            timerId = timers.setTimeout(done, 1000);
          });
        }
        if (!this.send(frame)) return false;
      }
      return true;
    },
    fingerprints: () => ({
      local: sdpFingerprint(connection.localDescription?.sdp),
      remote: sdpFingerprint(connection.remoteDescription?.sdp),
    }),
    get open() {
      return !closed && channel?.readyState === "open";
    },
    close: () => finish("closed here"),
  };
};
