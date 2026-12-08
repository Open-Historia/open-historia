/*! Open Historia — forces: a commander's copies of the war tried on other cores © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "do 2 and 3" (the owner, 2026-11-28, of a time skip whose war took 45 s, most
// of it the commanders' copies of the war): every few days each country nobody
// plays tries its first few plans, each on a copy of the war for a few days
// (planner.js), and keeps the best. Those copies are tried here on other cores,
// together: every country's that looks that day, and every plan of each.
//
// A game's turn tries no copies since 2026-12-07 (Game/AI/forcesTurn.js
// gameCommander: the network alone), and makes no pool: this is the search's
// own, for a run whose commander is given one (planner.js createCommander
// `search`, `pool`: the arena's tools, trials.test.js).
//
// A copy is made from what it is told, as data alone (planner.js
// trialPacketOf), on the map the war is fought on, built on each core from the
// same regions: so a plan comes to the same end on any core as on the run's
// own, and the war is the same war on one core or on sixteen. What a core could
// not try (it failed, or none could be had) the run tries itself.
//
//   createTrialPool({ size, spawn, map, idleMs })
//     size     how many cores (trialCoresOf)
//     spawn    (index) => a worker: { postMessage(message), terminate() }, its
//              messages to its onmessage and its failures to its onerror
//              (trialPoolNode.js, node's worker_threads)
//     map      { regions, options }: what each core builds the map from
//              (atlas.js buildAtlas(regions, options)), the very regions and
//              options the run's own map was built from
//     idleMs   how long the cores are kept with nothing to do: their memory is
//              given back after, and they are made again when next needed
//   pool.trials([{ packet, job }])   a Promise of each job's standing after it, in order, or null where it was not had
//   pool.close()
//
// And a core's own side: answerTrial(state, message) => its reply, or null.

import { buildAtlas } from "./atlas.js";
import { trialOf } from "./planner.js";

// How many cores try the copies, of the machine's: two are left to the page and the run, and none are used on a
// machine of fewer than four (they would only take turns with the page). Each keeps a map of its own in memory.
// (Four: every core is a map more in memory.)
export const TRIAL_CORES_MOST = 4;
// And no more than the machine's memory has room for (`memoryGb`, as the browser reports it: navigator.deviceMemory,
// which says at most 8): each core holds the map, a few hundred megabytes in all with what it works out of it, and a
// tab that runs out of memory is lost with the game in it. Where the memory is not told, it is not held against it.
export const TRIAL_CORE_GB = 1.5;
export const trialCoresOf = (threads, most = TRIAL_CORES_MOST, memoryGb = null) => {
  const count = Math.floor(Number(threads) || 0);
  const room = Number(memoryGb) > 0 ? Math.floor((Number(memoryGb) - 2) / TRIAL_CORE_GB) : Infinity;
  return count >= 4 ? Math.max(0, Math.min(most, count - 2, room)) : 0;
};
// Cores that fail this many times are not made again: the run's own core tries everything, as before.
const LOSSES_MOST = 3;
// How many runs' settings, and how many copies' packets, a core keeps.
const SETTINGS_KEPT = 4;
const PACKETS_KEPT = 24;
// How many of the war's grounds (its tree as a morning left it: ground.js snapshot) a core keeps.
const GROUNDS_KEPT = 2;

// A core's answer to what it is sent: the map (built at once), a run's setting, a copy's packet (kept), and a job
// (tried on it: its standing after, or null where it could not be).
export const answerTrial = (state, message) => {
  if (message?.kind === "map") {
    state.atlas = null;
    state.settings = new Map();
    state.packets = new Map();
    try {
      state.atlas = buildAtlas(message.regions, message.options ?? {});
    } catch {
      state.atlas = false;
    }
    return null;
  }
  if (message?.kind === "setting") {
    if (!state.settings) state.settings = new Map();
    state.settings.set(message.setting.id, message.setting);
    while (state.settings.size > SETTINGS_KEPT) state.settings.delete(state.settings.keys().next().value);
    return null;
  }
  // (A day's batch is over: its copies are let go, each a megabyte or more of a war.)
  if (message?.kind === "forget") {
    state.packets?.clear();
    return null;
  }
  // (The ground the copies of a morning are made on: one a morning, sent once to each core, and kept for its packets.)
  if (message?.kind === "ground") {
    if (!state.grounds) state.grounds = new Map();
    state.grounds.set(message.id, message.ground);
    while (state.grounds.size > GROUNDS_KEPT) state.grounds.delete(state.grounds.keys().next().value);
    return null;
  }
  if (message?.kind === "packet") {
    if (!state.packets) state.packets = new Map();
    state.packets.set(message.id, message.packet);
    while (state.packets.size > PACKETS_KEPT) state.packets.delete(state.packets.keys().next().value);
    return null;
  }
  if (message?.kind !== "job") return null;
  let after = null;
  const kept = state.packets?.get(message.packet);
  const setting = kept ? state.settings?.get(kept.setting) : null;
  const groundState = kept ? state.grounds?.get(kept.ground) : null;
  if (state.atlas && kept && setting && groundState) {
    try {
      after = trialOf(state.atlas, { ...kept, setting, groundState }, message.job);
    } catch {
      after = null;
    }
  }
  return { kind: "after", id: message.id, at: message.at, after };
};

export const createTrialPool = ({ size = 2, spawn = null, map = null, idleMs = 60000 } = {}) => {
  const most = Math.max(0, Math.floor(Number(size) || 0));
  let cores = [];
  const waiting = [];
  let current = null;
  let batches = 0;
  let packetsMade = 0;
  const packetIds = new WeakMap();
  let losses = 0;
  let resting = null;
  let closed = typeof spawn !== "function" || most < 1 || !map;

  const letGo = () => {
    for (const core of cores) {
      try {
        core.worker.terminate();
      } catch {
        // (gone already)
      }
    }
    cores = [];
    served.clear();
  };
  // With nothing to do for a while, the cores are let go.
  const rest = () => {
    if (resting) clearTimeout(resting);
    resting = null;
    if (!(idleMs > 0) || cores.length === 0) return;
    resting = setTimeout(() => {
      resting = null;
      if (!current && waiting.length === 0) letGo();
    }, idleMs);
    resting?.unref?.();
  };
  const settle = (batch, at, after) => {
    if (batch.afters[at] !== undefined) return;
    batch.afters[at] = after && typeof after === "object" ? after : null;
    batch.left -= 1;
  };
  // The cores, made as they are first needed (and again after they were let go), each sent the map at once. false
  // where none can be had.
  const ready = () => {
    if (closed) return false;
    if (cores.some((core) => !core.gone)) return true;
    letGo();
    try {
      for (let index = 0; index < most; index += 1) {
        const core = { worker: spawn(index), settings: new Set(), packets: new Set(), grounds: new Set(), owners: new Set(), at: -1, gone: false };
        core.worker.onmessage = (event) => heard(core, event?.data);
        core.worker.onerror = () => lost(core);
        core.worker.onmessageerror = () => lost(core);
        core.worker.postMessage({ kind: "map", regions: map.regions, options: map.options ?? {} });
        cores.push(core);
      }
    } catch {
      // (Workers may not be had here at all.)
      closed = true;
      letGo();
      return false;
    }
    return true;
  };
  let groundsMade = 0;
  const groundIds = new WeakMap();
  const groundIdOf = (ground) => {
    let id = groundIds.get(ground);
    if (!id) {
      groundsMade += 1;
      id = groundsMade;
      groundIds.set(ground, id);
    }
    return id;
  };
  const packetIdOf = (packet) => {
    let id = packetIds.get(packet);
    if (!id) {
      packetsMade += 1;
      id = packetsMade;
      packetIds.set(packet, id);
    }
    return id;
  };
  // A free core is given a job of the batch: one of a country whose copies it has tried before, else of one no core
  // has, else the first left: a core keeps what it has worked out of the map as it went (the places of the regions it
  // has asked about, the ways between them), and a country's copies go on the cores that know its ground. The setting
  // of the job's run and its copy's packet go first, where the core has not had them. One that cannot be sent is not
  // had.
  const served = new Map();
  const give = (core) => {
    const batch = current;
    if (!batch || core.gone || core.at >= 0 || batch.pending.length === 0) return;
    let pick = batch.pending.findIndex((at) => core.owners.has(batch.entries[at].job?.owner));
    if (pick < 0) pick = batch.pending.findIndex((at) => !served.has(batch.entries[at].job?.owner));
    if (pick < 0) pick = 0;
    const [at] = batch.pending.splice(pick, 1);
    const { packet, job } = batch.entries[at];
    core.owners.add(job?.owner);
    served.set(job?.owner, (served.get(job?.owner) ?? 0) + 1);
    try {
      const { setting } = packet;
      if (!core.settings.has(setting.id)) {
        core.worker.postMessage({ kind: "setting", setting });
        core.settings.add(setting.id);
      }
      const ground = groundIdOf(packet.groundState);
      if (!core.grounds.has(ground)) {
        core.worker.postMessage({ kind: "ground", id: ground, ground: packet.groundState });
        core.grounds.add(ground);
        if (core.grounds.size > GROUNDS_KEPT) core.grounds.delete(core.grounds.values().next().value);
      }
      const id = packetIdOf(packet);
      if (!core.packets.has(id)) {
        core.worker.postMessage({ kind: "packet", id, packet: { ...packet, setting: setting.id, groundState: null, ground } });
        core.packets.add(id);
        // (A core keeps so many: past them, what it was sent before is sent again.)
        if (core.packets.size > PACKETS_KEPT) core.packets.delete(core.packets.values().next().value);
      }
      core.worker.postMessage({ kind: "job", id: batch.id, at, packet: id, job });
      core.at = at;
    } catch {
      settle(batch, at, null);
    }
  };
  const heard = (core, message) => {
    if (message?.kind !== "after") return;
    const batch = current;
    if (!batch || message.id !== batch.id || core.at !== message.at) return;
    core.at = -1;
    settle(batch, message.at, message.after);
    advance();
  };
  const lost = (core) => {
    if (core.gone) return;
    core.gone = true;
    losses += 1;
    if (losses >= LOSSES_MOST) closed = true;
    if (current && core.at >= 0) settle(current, core.at, null);
    core.at = -1;
    try {
      core.worker.terminate();
    } catch {
      // (gone already)
    }
    advance();
  };
  // The batch being tried: free cores given its next jobs; once every job is answered it is over and the next begins.
  // With nothing waiting, the cores rest.
  const advance = () => {
    for (;;) {
      if (!current) {
        if (waiting.length === 0) {
          rest();
          return;
        }
        current = waiting.shift();
        if (resting) clearTimeout(resting);
        resting = null;
        if (!ready()) {
          for (const at of current.pending.splice(0)) settle(current, at, null);
        }
      }
      const batch = current;
      for (const core of cores) give(core);
      // (Jobs no core is left to take are not had.)
      if (!cores.some((core) => !core.gone)) {
        for (const at of batch.pending.splice(0)) settle(batch, at, null);
      }
      if (batch.left > 0) return;
      current = null;
      // A copy is made for one look of one morning and tried in that morning's batch alone: once it is over, the cores
      // let go of every copy they were sent (a long skip's war sent each core hundreds of them, kept by the hundred).
      for (const core of cores) {
        if (core.gone || core.packets.size === 0) continue;
        core.packets.clear();
        try {
          core.worker.postMessage({ kind: "forget" });
        } catch {
          // (gone already)
        }
      }
      batch.resolve(batch.afters);
    }
  };
  return {
    get size() {
      return closed ? 0 : most;
    },
    trials: (entries) => new Promise((resolve) => {
      const list = Array.isArray(entries) ? entries : [];
      if (list.length === 0 || closed) {
        resolve(list.map(() => null));
        return;
      }
      batches += 1;
      waiting.push({ id: batches, entries: list, afters: new Array(list.length), left: list.length, pending: list.map((_, at) => at), resolve });
      advance();
    }),
    close: () => {
      closed = true;
      if (resting) clearTimeout(resting);
      resting = null;
      letGo();
    },
  };
};
