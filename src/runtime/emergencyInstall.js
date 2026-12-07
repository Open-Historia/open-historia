/*! Open Historia — taking an emergency update, on each kind of build © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The `install` createEmergencyUpdate is given (runtime/emergencyUpdate.js), one
// per kind of build. Each resolves "restarting" (the app or the page is going
// down into the new version) or "manual" (the player has to finish it), and
// throws when the update could not be had. Everything they touch is handed in,
// so they run under node's test runner.
//
// What each build can really do:
//
//   desktop  the app's own updater (the routes the banner drives) downloads the
//            update and restarts into it, with nothing for the player to press.
//            A build that cannot install by itself (a Mac update that needs the
//            installer; the server run by hand) is "manual": the screen offers
//            the installer's download.
//   web      reloads onto the new bundle.
//   app      Android never lets an app install by itself: the app downloads the
//            APK and opens Android's installer, where the player confirms.
//            "manual" until they do; where the app cannot open the installer it
//            hands the APK to the phone's browser.

import { EMERGENCY_RELOAD_KEY, EMERGENCY_RELOAD_LIMIT, emergencyReloads, recordEmergencyReload } from "./emergencyUpdate.js";

const defaultWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The desktop updater states in which it is already at work: asking it to
// download again would start a second update beside the first.
const DESKTOP_AT_WORK = ["checking", "available", "downloading"];

export const createDesktopInstall = ({ auto, fetchImpl = (...args) => fetch(...args), wait = defaultWait, pollMs = 1000 } = {}) =>
  async ({ onProgress = () => {} } = {}) => {
    if (!auto) return "manual";
    const readStatus = async () => {
      const response = await fetchImpl("/api/app-update/status", { cache: "no-store" });
      if (!response.ok) throw new Error("the app's update service did not answer");
      return response.json();
    };
    const restart = async () => {
      const response = await fetchImpl("/api/app-update/restart", { method: "POST" });
      if (!response.ok) throw new Error("the downloaded update could not be started");
      return "restarting";
    };
    let status = await readStatus();
    if (!status?.supported) return "manual";
    // One already downloaded (the banner's, or the launch screen's after
    // "Open the game now" on an earlier, ordinary update): restart into it. If
    // that is still older than the safe build, its own launch updates again.
    if (status.state === "ready") return restart();
    if (!DESKTOP_AT_WORK.includes(status.state)) {
      const started = await fetchImpl("/api/app-update/download", { method: "POST" });
      if (!started.ok) throw new Error("the app's update service did not answer");
    }
    for (;;) {
      await wait(pollMs);
      status = await readStatus();
      if (status.state === "ready") return restart();
      if (status.state === "error") throw new Error(status.error || "the update failed");
      if (status.state === "none") throw new Error(status.error || "the update is not in the app's update feed yet");
      onProgress(status.percent);
    }
  };

export const createWebInstall = ({ build, storage = null, reload }) =>
  async ({ forced = false } = {}) => {
    let stored = null;
    try {
      stored = storage?.getItem(EMERGENCY_RELOAD_KEY) ?? null;
    } catch {
      stored = null; // storage that throws counts nothing, and the page reloads
    }
    // Reloading keeps landing on the old bundle (a cache still serving it):
    // say so, and reload on Retry and once a minute rather than in a loop.
    if (!forced && emergencyReloads(stored, build) >= EMERGENCY_RELOAD_LIMIT) {
      throw new Error("this page keeps loading the old version");
    }
    try {
      storage?.setItem(EMERGENCY_RELOAD_KEY, recordEmergencyReload(stored, build));
    } catch {
      /* not counted */
    }
    await reload();
    return "restarting";
  };

export const createAppInstall = ({ apk, build, canInstall, installUpdate, openInBrowser }) => {
  // After the app's own download failed once, the phone's browser fetches it,
  // as the banner's button does.
  let ownDownloadFailed = false;
  return async ({ onProgress = () => {} } = {}) => {
    if (!apk) throw new Error("the release names no download");
    if (!canInstall() || ownDownloadFailed) {
      openInBrowser(apk);
      return "manual";
    }
    try {
      await installUpdate(apk, { build, onProgress });
    } catch (error) {
      ownDownloadFailed = true;
      throw error;
    }
    return "manual";
  };
};
