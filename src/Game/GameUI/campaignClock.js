/*! Open Historia — campaign clock controls. AGPL-3.0-or-later (see LICENSE). */
import { useEffect, useSyncExternalStore } from "react";
import { initialClock, createCampaignClock, clockReasons } from "../../runtime/continuousClock.js";
import { getLibraryState } from "../../runtime/library.js";
import { holdMarch, setMarch, marchTime } from "../Map/clockMarch.js";
import { getRuntimeSlice, subscribeRuntime } from "../../runtime/runtimeStore.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { frontsOn, onOldBattlefields } from "../AI/frontsGate.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";

const listeners = new Set();
const subscribe = callback => { listeners.add(callback); return () => listeners.delete(callback); };
let fine = initialClock;
let coarse = fine;
const readFine = () => fine;
const readCoarse = () => coarse;
export const useCampaignClock = ({ coarse: brief = false } = {}) => {
  const snapshot = brief ? readCoarse : readFine;
  return useSyncExternalStore(subscribe, snapshot, snapshot);
};
const key = id => "oh:continuous-time:" + id;
const today = () => getRuntimeSlice("game")?.gameDate;
const saved = id => {
  try { return JSON.parse(localStorage.getItem(key(id))) || {}; } catch { return {}; }
};
let service = null;
let timer;
let unlock = null;
let request = 0;
const free = () => {
  request++;
  unlock?.();
  unlock = null;
};
const clock = createCampaignClock({
  now: () => performance.now(),
  publish(next) {
    // The main window has no preload. Like the native dialog focus hook,
    // notify the desktop shell only at the two transitions, never on a tick.
    if (fine.running !== next.running && /\bElectron\//.test(globalThis.navigator?.userAgent || "")) {
      console.debug(next.running ? "__oh_clock_running__" : "__oh_clock_paused__");
    }
    fine = next;
    marchTime(next);
    if (fine.enabled !== coarse.enabled || fine.available !== coarse.available) coarse = next;
    if (next.running && !timer) timer = setInterval(() => clock.tick(), 50);
    if (!next.running && timer) { clearInterval(timer); timer = null; }
    if (!next.running && !next.committing) free();
    for (const listener of listeners) listener();
  },
  blocked(id, date) {
    if (!id || isSharedMultiplayerSession() || id !== getLibraryState().activeGameId || !date || date !== today()) return clockReasons.changed;
    if (isSimulationBusy()) return clockReasons.busy;
    if (isSceneInProgress(getRuntimeSlice("world")?.activeInteractive)) return clockReasons.scene;
    return "";
  },
  async prepare(args) {
    service ??= await import("../AI/continuousDay.js");
    return service.prepareDay({ ...args, onMarch(day) {
      if (!args.signal.aborted) setMarch(day);
    } });
  },
  async commit(day, current) {
    const result = await service.commitDay(day, current);
    if (current()) setMarch(null);
    return result;
  },
  release(keepPosition) {
    if (keepPosition) holdMarch();
    else setMarch(null);
    service?.releaseDay();
  },
  save(id, value) {
    try { localStorage.setItem(key(id), JSON.stringify(value)); } catch { /* session only */ }
  },
  report: error => console.warn("[clock] Day paused.", error),
});

const play = () => {
  if (!fine.enabled || fine.committing || fine.running) return;
  if (!globalThis.navigator?.locks?.request) return clock.play();
  const token = ++request;
  navigator.locks.request(key(getLibraryState().activeGameId), { ifAvailable: true }, lock => {
    if (token !== request) return;
    if (!lock) return clock.pause(clockReasons.window);
    return new Promise(resolve => {
      unlock = resolve;
      clock.play();
      if (!clock.snapshot().running) free();
    });
  }).catch(() => { if (token === request) clock.pause(clockReasons.window); });
};
export const campaignClock = {
  declarationAllowed: () => fine.enabled && !fine.committing,
  pauseForWar: () => { clock.pause(clockReasons.war); clock.replan(); },
  pauseForDiplomacy: () => { clock.pause(); clock.replan(); },
  enable: () => clock.enable(today()),
  disable: clock.disable,
  setSpeed: clock.setSpeed,
  setEventMonths: clock.setEventMonths,
  toggle: () => fine.running ? clock.pause() : play(),
};
export const useCampaignClockSession = (id, ready) => {
  useEffect(() => {
    if (!id || !ready || isSharedMultiplayerSession()) return;
    if (frontsOn() && onOldBattlefields(getRuntimeSlice("world"))) return;
    clock.open(id, today(), saved(id));
    const ordersOf = world => JSON.stringify([world?.forces?.orders ?? [], world?.wars ?? []]);
    const unsubscribe = subscribeRuntime("world", () => clock.replan(), {
      select: ordersOf, seed: ordersOf(getRuntimeSlice("world")),
    });
    const leave = () => clock.pause();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      unsubscribe();
      clock.close();
    };
  }, [id, ready]);
};
