/*! Open Historia — installing a waiting update when the game opens © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Opening the game installs a waiting update first; the update banner is for an
// update found while the game is already open (asked for 2026-09-29). main.cjs
// runs this before the game window: the check is quick and shows nothing, and
// only an update actually found opens the setup window, downloads with a
// progress bar and restarts into the new version (silently: the installer is
// assisted and per-user, see main.cjs's restart).
//
// Offline, a feed slower than the timeout, a failed download, or the player
// choosing to open the game now: the game opens as it always did, a download
// already under way carries on and installs when the game is next closed
// (autoInstallOnAppQuit), and the banner offers the update once the game is up.
// A version that failed to download at launch twice is not tried at launch again
// (the banner still offers it), so a broken update cannot hold every launch up.
//
// An EMERGENCY update (electron/emergencyUpdate.cjs: the owner marked the
// release, and this install is older than the oldest safe build) is the one
// exception to all of the above. Nothing on its screen opens the game: it
// downloads, installs and restarts. If it cannot be had it says why and tries
// again, by itself and on Retry, and the only other button quits. It ends
// three ways only: installed; the app quit; or a later check finding that the
// release is gone or its mark taken back, which is the owner's doing and never
// the player's. The record of failed launches does not apply to it.
//
// The mark is looked for only after an update was found, in the release's own
// feed (readFeed). No feed, an unreadable one, or one read too slowly is no
// mark: the update is then an ordinary one. So with no connection nothing is
// detected and the game opens as it always did.
//
// No electron in here: main.cjs hands in the updater and the setup window, so it
// is tested in node (server/launchUpdate.test.js).

const { emergencyApplies } = require("./emergencyUpdate.cjs");

const LAUNCH_CHECK_TIMEOUT_MS = 6000;
// A failed emergency update is tried again by itself this often.
const EMERGENCY_RETRY_MS = 30 * 1000;
const LAUNCH_FAILURE_LIMIT = 2;
const INSTALL_DELAY_MS = 600;

const percentOf = (progress) => Math.max(0, Math.min(100, Math.round(Number(progress?.percent) || 0)));

const readRecord = (fs, file) => {
  try {
    const record = JSON.parse(fs.readFileSync(file, "utf8"));
    return record && typeof record === "object" ? record : {};
  } catch {
    return {};
  }
};
const writeRecord = (fs, file, record) => {
  try {
    fs.writeFileSync(file, JSON.stringify(record));
  } catch {
    /* best effort: the worst case is one more attempt */
  }
};

// Resolves to { installing, reason, version? }. `installing` true means the app is
// about to quit into the installer (or, for an emergency update that is in place
// but cannot restart by itself, is waiting to be quit) and nothing else should
// start.
const runLaunchUpdate = async ({
  updater,
  fs,
  recordFile,
  showWindow,
  send,
  waitForLater,
  log = () => {},
  checkTimeoutMs = LAUNCH_CHECK_TIMEOUT_MS,
  installDelayMs = INSTALL_DELAY_MS,
  setTimer = setTimeout,
  canRestart = () => true,
  // Emergency updates: the release's feed as an object (throws or resolves
  // null when it cannot be read), the running build, the Retry button, and
  // the pause before an automatic retry.
  readFeed = null,
  currentBuild = "",
  waitForRetry = () => new Promise(() => {}),
  emergencyRetryMs = EMERGENCY_RETRY_MS,
}) => {
  if (!updater) return { installing: false, reason: "unsupported" };

  // The work is held so that failing after the timer has already answered is
  // not an unhandled rejection.
  const within = (work) => {
    const working = Promise.resolve().then(work);
    working.catch(() => {});
    return Promise.race([
      working,
      new Promise((resolve) => setTimer(() => resolve("timeout"), checkTimeoutMs)),
    ]);
  };

  // Whether the update just found is one this install must take. Anything
  // short of a feed that says so plainly is "no".
  const mustUpdate = async () => {
    if (typeof readFeed !== "function") return false;
    try {
      const feed = await within(readFeed);
      return feed !== "timeout" && emergencyApplies(feed, currentBuild);
    } catch (error) {
      log("warn", "updater.emergencyFeedUnread", String(error?.message || error));
      return false;
    }
  };

  const ordinary = async (result) => {
    const version = String(result.updateInfo?.version || "");
    const record = readRecord(fs, recordFile);
    const failuresBefore = record.version === version ? Number(record.failures) || 0 : 0;
    if (failuresBefore >= LAUNCH_FAILURE_LIMIT) {
      log("warn", "updater.launchSkipped", `${version} failed at launch ${failuresBefore} times; the banner offers it instead.`);
      return { installing: false, reason: "failed-before", version };
    }

    await showWindow();
    send({ version, percent: 0 });
    const onProgress = (progress) => send({ version, percent: percentOf(progress) });
    updater.on("download-progress", onProgress);
    try {
      const downloadPromise = Promise.resolve(updater.downloadUpdate()).then(() => "downloaded");
      downloadPromise.catch(() => {});
      const laterPromise = Promise.resolve(waitForLater()).then(() => "later");
      laterPromise.catch(() => {});
      const outcome = await Promise.race([
        downloadPromise,
        laterPromise,
      ]);
      if (outcome === "later") {
        log("info", "updater.launchLater", version);
        send({ version, opening: true });
        return { installing: false, reason: "later", version };
      }
      writeRecord(fs, recordFile, {});
      // Where this start could not come back after restarting (see main.cjs),
      // the update is left in place for the next start and the game opens now.
      if (!canRestart()) {
        log("info", "updater.launchNextStart", `${version} is in place; the next start runs it.`);
        send({ version, opening: true });
        return { installing: false, reason: "next-start", version };
      }
      log("info", "updater.launchRestart", `${version} is in place; restarting into it.`);
      send({ version, percent: 100, installing: true });
      setTimer(() => updater.quitAndInstall(true, true), installDelayMs);
      return { installing: true, reason: "installing", version };
    } catch (error) {
      writeRecord(fs, recordFile, { version, failures: failuresBefore + 1, at: new Date().toISOString() });
      log("warn", "updater.launchFailed", String(error?.message || error), { version });
      send({ version, opening: true, failed: true });
      return { installing: false, reason: "download-failed", version };
    } finally {
      if (typeof updater.removeListener === "function") updater.removeListener("download-progress", onProgress);
    }
  };

  // No branch of this opens the game on the version that is running.
  const emergency = async (found) => {
    let result = found;
    await showWindow();
    for (;;) {
      const version = String(result.updateInfo?.version || "");
      send({ version, percent: 0, emergency: true });
      const onProgress = (progress) => send({ version, percent: percentOf(progress), emergency: true });
      updater.on("download-progress", onProgress);
      let failure = "";
      try {
        await updater.downloadUpdate();
      } catch (error) {
        failure = String(error?.message || error || "the download failed");
      } finally {
        if (typeof updater.removeListener === "function") updater.removeListener("download-progress", onProgress);
      }
      if (!failure) {
        writeRecord(fs, recordFile, {});
        // Where this start cannot come back by itself, the update is in place
        // and the next start runs it: the player is asked to close the game
        // and open it again, and nothing else is offered.
        if (!canRestart()) {
          log("info", "updater.emergencyReopen", `${version} is in place; the game has to be closed and opened again.`);
          send({ version, percent: 100, emergency: true, reopen: true });
          return { installing: true, reason: "emergency-reopen", version };
        }
        log("info", "updater.emergencyRestart", `${version} is in place; restarting into it.`);
        send({ version, percent: 100, emergency: true, installing: true });
        setTimer(() => updater.quitAndInstall(true, true), installDelayMs);
        return { installing: true, reason: "emergency-installing", version };
      }

      // It could not be had. Say why, and try again by itself and on Retry,
      // from the check: the release may have been replaced meanwhile.
      for (;;) {
        log("warn", "updater.emergencyFailed", failure, { version });
        send({ version, emergency: true, failed: true, error: failure });
        await Promise.race([
          Promise.resolve(waitForRetry()),
          new Promise((resolve) => setTimer(resolve, emergencyRetryMs)),
        ]);
        send({ version, emergency: true, percent: 0, checking: true });
        let again;
        try {
          again = await within(() => updater.checkForUpdates());
        } catch (error) {
          failure = String(error?.message || error || "the update could not be looked up");
          continue;
        }
        if (again === "timeout") {
          failure = "the update server did not answer";
          continue;
        }
        // The update server answered that nothing is newer, or the feed no
        // longer marks it: the owner took the release or the mark back.
        if (!again?.isUpdateAvailable) {
          log("info", "updater.emergencyWithdrawn", "The update is no longer published; opening the game.");
          send({ version, opening: true });
          return { installing: false, reason: "emergency-withdrawn", version };
        }
        if (!(await mustUpdate())) {
          log("info", "updater.emergencyCleared", "The update is no longer marked as an emergency.");
          return ordinary(again);
        }
        result = again;
        break;
      }
    }
  };

  let result;
  try {
    result = await within(() => updater.checkForUpdates());
  } catch (error) {
    log("warn", "updater.launchCheckFailed", String(error?.message || error));
    return { installing: false, reason: "check-failed" };
  }
  if (result === "timeout") return { installing: false, reason: "timeout" };
  // null: the updater declined to run (see main.cjs's download route).
  if (!result?.isUpdateAvailable) return { installing: false, reason: "current" };

  if (await mustUpdate()) return emergency(result);
  return ordinary(result);
};

module.exports = { runLaunchUpdate, EMERGENCY_RETRY_MS, LAUNCH_CHECK_TIMEOUT_MS, LAUNCH_FAILURE_LIMIT };
