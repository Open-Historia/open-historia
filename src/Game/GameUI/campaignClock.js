/*! Open Historia — campaign clock controls. AGPL-3.0-or-later (see LICENSE). */
import { useEffect, useSyncExternalStore } from "react";
import { clockKey as key, orderKey, createClockActions, emptyActionStatus } from "../../runtime/clockActions.js";
import { clockReports, clockReportStore } from "../../runtime/clockReports.js";
import { validClockReport } from "../AI/clockDecisions.js";
import { initialClock, createCampaignClock, clockReasons } from "../../runtime/continuousClock.js";
import { clockInterruption } from "../../runtime/continuousDay.js";
import { lookupLabel } from "../../runtime/translator.js";
import { getLibraryState } from "../../runtime/library.js";
import { holdMarch, setMarch, marchTime } from "../Map/clockMarch.js";
import { getRuntimeSlice, subscribeRuntime } from "../../runtime/runtimeStore.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { reserveFrontsForClock } from "../AI/frontPrethink.js";
import { forcesOn, frontsOn, onOldBattlefields } from "../AI/frontsGate.js";
import { clockOrderAllowance } from "../AI/requestBudget.js";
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
const today = () => getRuntimeSlice("game")?.gameDate;
const saved = id => {
  try { return JSON.parse(localStorage.getItem(key(id))) || {}; } catch { return {}; }
};
// Network-backed news stays off unless selected in this campaign.
const readEditionClock = () => fine.available ? (fine.enabled ? fine.eventMonths : 0) : null;
export const useEditionClock = id => {
  const current = useSyncExternalStore(subscribe, readEditionClock);
  if (current !== null || !id) return current;
  const prefs = saved(id);
  return prefs.enabled ? prefs.eventMonths ?? 1 : 0;
};
let service = null;
let orders = null;
let actionStatus = emptyActionStatus;
const readOrders = () => actionStatus;
const orderListeners = new Set();
const subscribeOrders = listener => { orderListeners.add(listener); return () => orderListeners.delete(listener); };
export const useClockActions = () => useSyncExternalStore(subscribeOrders, readOrders, readOrders);

function startOrders(id) {
  let loaded = false, restored = false;
  let storage;
  try { storage = clockReportStore(); } catch { /* device storage unavailable */ }
  const reports = clockReports(id, storage, validClockReport);
  let wake;
  const refresh = () => desk.refresh();
  const store = actor => orderKey(id, actor);
  const desk = createClockActions({
    reports,
    read: () => !loaded || !restored || id !== getLibraryState().activeGameId || isSharedMultiplayerSession() ? null : {
      game: getRuntimeSlice("game"), world: getRuntimeSlice("world"), actions: getRuntimeSlice("actions"),
      events: getRuntimeSlice("events"), blocked: isSimulationBusy() || isSceneInProgress(getRuntimeSlice("world")?.activeInteractive),
    },
    load(actor) {
      try { return JSON.parse(localStorage.getItem(store(actor))); } catch { return null; }
    },
    save(actor, value) {
      try { localStorage.setItem(store(actor), JSON.stringify(value)); } catch { /* session only */ }
    },
    allowance: clockOrderAllowance,
    async inspect(state, decision, reserved) {
      const { clockFrontSetting, previewClockFront } = await import("../AI/clockFront.js");
      const setting = await clockFrontSetting({ ...state, campaignId: id });
      return previewClockFront(state, decision, setting, reserved);
    },
    async resolve(rows, state, signal, direct) {
      const { resolveClockOrders } = await import("../AI/clockDecisions.js");
      return resolveClockOrders(rows, { ...state, staff: forcesOn(state.world), translate: lookupLabel }, signal, undefined, clockOrderAllowance, direct);
    },
    publish(value) {
      clearTimeout(wake);
      if (value.limit?.resetAt) {
        wake = setTimeout(refresh, Math.max(1000, value.limit.resetAt - Date.now() + 100));
      }
      actionStatus = value;
      for (const listener of orderListeners) listener();
    },
  });
  orders = desk;
  void reports.load().then(() => { restored = true; desk.refresh(); });
  window.addEventListener("ai:request-budget", refresh);
  window.addEventListener("focus", refresh);
  const off = subscribeRuntime("actions", () => { loaded = true; desk.refresh(); });
  return () => {
    off();
    window.removeEventListener("ai:request-budget", refresh);
    window.removeEventListener("focus", refresh);
    desk.close();
    if (orders === desk) orders = null;
  };
}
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
    if (fine.enabled !== next.enabled) reserveFrontsForClock(next.enabled);
    const ordersChanged = fine.enabled !== next.enabled || fine.running !== next.running ||
      fine.committing !== next.committing || fine.available !== next.available;
    fine = next;
    if (ordersChanged) orders?.clock(next);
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
    const result = await service.commitDay(day, current, orders);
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
  automateActions: enabled => orders?.setAuto(enabled),
  releaseActions: (status, id) => orders?.release(status, id),
  reviewOrders: (id, standard, stage) => orders?.review(id, standard, stage),
  cancelOrders: () => orders?.cancel(),
  reviewFront: id => orders?.reviewFront(id),
  dismissFront: id => orders?.dismissFront(id),
  setSpeed: clock.setSpeed,
  setEventMonths: clock.setEventMonths,
  toggle: () => fine.running ? clock.pause() : play(),
};
export const useCampaignClockSession = (id, ready) => {
  useEffect(() => {
    if (!id || !ready || isSharedMultiplayerSession()) return;
    if (frontsOn() && onOldBattlefields(getRuntimeSlice("world"))) return;
    const stopOrders = startOrders(id);
    clock.open(id, today(), saved(id));
    // A letter or change of belligerent can arrive between ticks. A
    // prepared day must not hide that pause or run with the old sides.
    // The clock handles its own midnight publication in commitDay.
    const ordersOf = world => ({
      orders: world?.forces?.orders, forces: { wings: world?.forces?.wings }, wars: world?.wars,
      peaceOffers: world?.peaceOffers, callsToArms: world?.callsToArms,
    });
    let previous = ordersOf(getRuntimeSlice("world"));
    const unsubscribe = subscribeRuntime("world", next => {
      const was = previous;
      previous = next;
      if (fine.running && !fine.committing) {
        const reason = clockInterruption(was, next, getRuntimeSlice("game")?.country);
        if (reason) clock.pause(reason);
      }
      clock.replan();
    }, { select: ordersOf, seed: previous });
    const leave = () => clock.pause();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      unsubscribe();
      stopOrders();
      clock.close();
    };
  }, [id, ready]);
};
