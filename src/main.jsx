import { createRoot } from "react-dom/client";
import { installUiTheme } from "./runtime/uiTheme.js";
import { installAppHeight } from "./runtime/mobileUi.js";
import { installScrollHoverFreeze } from "./runtime/scrollHoverFreeze.js";
import { installNativeBackgroundPause } from "./runtime/native/backgroundPause.js";
import { reportRendererRestart } from "./runtime/native/rendererRestart.js";
import { isGenerating } from "./Game/AI/simulationStatus.js";
import { registerUpdateGuard } from "./runtime/emergencyUpdate.js";
import { startTranslator, translateNow } from "./runtime/translator.js";
import { installNativeDialogTranslation } from "./runtime/nativeDialogs.js";
import {
    installDebugLogCapture,
    logDebugEvent,
    setDebugLogContext,
    withConsoleCaptureMuted,
} from "./runtime/debugLog.js";
import { buildLabel } from "./runtime/buildLabel.js";
import { countVisit } from "./runtime/visitCount.js";
import { startMusic } from "./runtime/ambientMusic.js";
import { installMotionAttributes } from "./runtime/motion.js";
// Registers the Logging file's settings snapshot (every setting's current value).
import "./runtime/settingsLog.js";
import App from "./App.jsx";
import { readyForcesCore } from "./runtime/forces/core/forcesCoreReady.js";
import { installRemoteRuntime } from "./multiplayer/client/remoteRuntime.js";
import { startAccounts } from "./Game/GameUI/account/startAccounts.js";
import { settleFormerAgentEntries } from "./Game/AI/harnessConnection.js";
import "maplibre-gl/dist/maplibre-gl.css";
import "./styles.css";

// The website and the local server (a normal browser tab that can be installed
// as an app) register public/sw.js. The Android app does not: mobile/scripts/
// stage-www.mjs leaves sw.js out of the APK as website-only, so registering it
// there was a 404 and a "registration failed" line opening every phone's log.
const registerServiceWorker = () => {
    if (import.meta.env.VITE_OH_NATIVE) return;
    if (!import.meta.env.DEV && "serviceWorker" in navigator) {
        const register = () => {
            navigator.serviceWorker.register("/sw.js").catch((error) => {
                console.warn("Service worker registration failed:", error);
            });
        };
        if (document.readyState === "complete") {
            register();
        } else {
            window.addEventListener("load", register, { once: true });
        }
    }
};

// The forces engine's core (WebAssembly, runtime/forces/core/forcesCoreReady.js): the war is fought in it and the
// map and the reports read a world's ground with it, on this page too. Loaded before the first render (a fraction of a
// second: it ships with the page), or let go after BOOT_CORE_MS so that a page that cannot load it still opens; what
// asks of it then says it is not loaded, as any engine failure does.
const BOOT_CORE_MS = 5000;
const withForcesCore = (then) => {
    let done = false;
    const go = () => {
        if (done) return;
        done = true;
        then();
    };
    readyForcesCore().catch((error) => console.error("The forces engine's core could not be loaded:", error)).finally(go);
    setTimeout(go, BOOT_CORE_MS);
};

const mount = () => {
    // Before the first render: every panel sizes itself from the visible height
    // (runtime/mobileUi.js), which on a phone is not 100vh.
    installAppHeight();
    installScrollHoverFreeze();
    installUiTheme();
    // MapLibre is configured by the map's own chunk as it loads
    // (Game/Map/mapLibreSetup.js), so the library stays out of this one.
    createRoot(document.getElementById("root"), {
        // React console.errors every error a boundary catches, before the
        // boundary's componentDidCatch runs. Still printed for a developer, but
        // kept out of the diagnostics log: ErrorBoundary.jsx records the crash
        // itself, and without this each one would read as two.
        onCaughtError: (error) => withConsoleCaptureMuted(() => console.error(error)),
    }).render(
        <App />,
    );
    // Live-translates the UI when a non-English language is set in Settings.
    startTranslator();
    // The browser draws confirm() and alert() itself, where the translator above
    // never looks: their messages are looked up in the same pack (nativeDialogs.js).
    installNativeDialogTranslation(window, translateNow);
    registerServiceWorker();
    // The optional account's work: sync, the leaderboard's counts, and a Google
    // sign-in the website has just come back from (Game/GameUI/account/
    // startAccounts.js). Here, because the website's /api backend is in place
    // by the time mount() runs (below) and sync reads and writes through it.
    // A build with no cloud starts none of it.
    startAccounts();
    // Listen in kept the feeds it had shown in IndexedDB (oh-listen-in). Rostra,
    // the social network, took its place on 2026-11-02 and nothing reads them now.
    try {
        globalThis.indexedDB?.deleteDatabase("oh-listen-in");
    } catch {
        // Storage refused: there is nothing kept to clear.
    }
    // The Android app rests in the background once nothing is being generated
    // (runtime/native/backgroundPause.js).
    // An emergency update (runtime/emergencyUpdate.js) lets the turn or the reply
    // being written finish before it takes the game away. A turn only held for
    // the player to answer is not waited for: nothing runs until they do.
    registerUpdateGuard({ busy: isGenerating });
    if (import.meta.env.VITE_OH_NATIVE) installNativeBackgroundPause(isGenerating);
    // After Android stopped the page's renderer and the app built the page again,
    // the diagnostics log says so (runtime/native/rendererRestart.js).
    if (import.meta.env.VITE_OH_NATIVE) void reportRendererRestart();
    // An Agent entry from before coding agents answered by themselves becomes
    // one, or goes (Game/AI/harnessConnection.js). Once, in the background.
    void settleFormerAgentEntries({ localServer: !import.meta.env.VITE_OH_WEB }).catch(() => {});
};

// Before anything else runs, so the diagnostics log in Settings covers the whole
// session — including a failure during the web backend install below, which
// happens before a single component mounts and used to be visible only in a
// console the packaged app has no way to open.
installDebugLogCapture();
setDebugLogContext({
    build: buildLabel(import.meta.env),
    language: typeof navigator !== "undefined" ? navigator.language : "",
});
logDebugEvent("app", "Open Historia started.");

// Reduce motion's categories as attributes on <html> (runtime/motion.js), set
// before the Android app's boot screen and the first render, which read them.
installMotionAttributes();

// Counts the visit, and under which application (runtime/visitCount.js). Nothing
// waits for it, and a development run counts nothing. The Android app loads no
// analytics: asked here, so that its build carries none of the counter.
if (!import.meta.env.VITE_OH_NATIVE) void countVisit({ env: import.meta.env });

// The music (runtime/ambientMusic.js): it waits for the player's first click
// or key press, and asks for a file only when it is about to play and only
// while music is on. The game's screen tells it where the player is.
startMusic({ env: import.meta.env });

// A shared game's documents are answered from the host's view
// (multiplayer/client/remoteRuntime.js). Installed after the website's own /api
// router so it sees each request first; it does nothing until a shared game begins.
if (import.meta.env.VITE_OH_WEB) {
    // Web build (the hosted website): install the IndexedDB-backed /api
    // interceptor before anything makes a request, then mount. This whole
    // branch — and the dynamically-imported web backend — is stripped from the
    // local download, which keeps its trusted same-origin server unchanged.
    import("./runtime/web/index.js")
        .then(({ installWebBackend }) => installWebBackend())
        .catch((error) => console.error("Web backend failed to install:", error))
        .finally(() => {
            installRemoteRuntime();
            withForcesCore(mount);
        });
} else {
    installRemoteRuntime();
    withForcesCore(mount);
}
