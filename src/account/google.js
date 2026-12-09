/*! Open Historia — "Sign in with Google" from each kind of device © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// OAuth 2.0 with PKCE (cloud/src/google.js has the server's half). The game
// makes a verifier it keeps and a state naming where Google's answer must come
// back to, opens Google's page, and trades the code it gets back, with the
// verifier, for a session. Where the answer comes back differs by platform:
//
//   website  the same tab goes to Google and comes back to the page it left
//            (?oh_oauth=google&code&state); completeGoogleRedirect() finishes
//            it as the game starts.
//   desktop  Google opens in the system browser (Google refuses to sign in
//            inside an app's own window); the answer comes back to the
//            desktop app's own server (/api/oauth/landing), and the game,
//            which waits on one long request (/api/oauth/wait), takes it there.
//   Android  a Custom Tab (Capacitor's Browser plugin); the answer comes back
//            to the app by its own address (<app id>://oauth), through the
//            App plugin's appUrlOpen.
//
// The scopes are the least a sign-in needs: openid email profile.
//
// A sign-in the player walks away from never answers: closing Google's page
// sends nothing back. So it can be cancelled from the game (a `signal`), and on
// Android closing the Custom Tab cancels it too (the Browser plugin's
// browserFinished, a moment after, in case the answer was on its way).

import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes, toBase64Url, utf8 } from "./crypto.js";
import { CloudError, cloudBaseUrl, cloudConfig, finishGoogleSignIn } from "./session.js";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const PENDING_KEY = "oh:oauth:google:v1";
const PENDING_TTL_MS = 15 * 60_000;

const env = () => {
  try {
    return import.meta.env ?? {};
  } catch {
    return {};
  }
};
export const platformOf = () => (env().VITE_OH_NATIVE ? "android" : env().VITE_OH_WEB ? "web" : "desktop");

const plugin = (name) => globalThis.window?.Capacitor?.Plugins?.[name] ?? null;

// Where Google's answer comes back to on this device.
export const returnTarget = async (platform = platformOf()) => {
  if (platform === "android") {
    const info = await plugin("App")?.getInfo?.().catch(() => null);
    return `${info?.id || "io.github.arkniem.openhistoria"}://oauth`;
  }
  if (platform === "desktop") return `${window.location.origin}/api/oauth/landing`;
  return `${window.location.origin}${window.location.pathname}`;
};

const savePending = (value) => {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(value));
  } catch {
    // a sign-in that cannot be remembered cannot be finished after a redirect
  }
};
const takePending = () => {
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
    localStorage.removeItem(PENDING_KEY);
    return value && Date.now() - value.at < PENDING_TTL_MS ? value : null;
  } catch {
    return null;
  }
};

export const buildAuthorizeUrl = ({ clientId, redirectUri, challenge, state }) => {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    prompt: "select_account",
  });
  return `${AUTHORIZE_URL}?${params}`;
};

const cancelled = () => new CloudError(0, "google-cancelled", "Google sign-in was cancelled.");
// How long after the Custom Tab closes an answer may still arrive: the
// redirect to the app can land just after the tab is gone.
export const LATE_ANSWER_MS = 1500;

const finish = async ({ code, state, error }) => {
  const pending = takePending();
  if (error) throw new CloudError(400, "google-cancelled", "Google sign-in was cancelled.");
  if (!pending || pending.state !== state || !code) throw new CloudError(400, "google-mismatch", "That sign-in did not start here. Try again.");
  return finishGoogleSignIn({ code, verifier: pending.verifier });
};

// Starts the sign-in. Resolves with { account, recoveryCode } where the
// platform finishes it in place (desktop, Android); on the website the page
// leaves for Google and the promise never resolves. `signal` (an AbortSignal)
// cancels the wait for Google's answer: the promise rejects with
// google-cancelled. `platform` is for tests.
export const startGoogleSignIn = async ({ signal = null, platform: asked = "" } = {}) => {
  if (!cloudBaseUrl()) throw new CloudError(0, "no-cloud", "Accounts are not available in this version of Open Historia.");
  const config = await cloudConfig();
  if (!config.google) throw new CloudError(503, "google-off", "Google sign-in is not available yet.");
  if (signal?.aborted) throw cancelled();
  const platform = asked || platformOf();
  const verifier = toBase64Url(randomBytes(32));
  const challenge = toBase64Url(sha256(utf8(verifier)));
  const target = await returnTarget(platform);
  const state = `${toBase64Url(randomBytes(12))}.${toBase64Url(utf8(target))}`;
  savePending({ verifier, state, at: Date.now() });
  const url = buildAuthorizeUrl({ clientId: config.googleClientId, redirectUri: config.redirectUri, challenge, state });

  if (platform === "web") {
    window.location.assign(url);
    return new Promise(() => {});
  }
  if (platform === "desktop") {
    // The app sends a page's new windows to the system browser (electron/main.cjs).
    window.open(url, "_blank", "noopener");
    let response;
    try {
      response = await fetch(`/api/oauth/wait?state=${encodeURIComponent(state)}`, { cache: "no-store", ...(signal ? { signal } : {}) });
    } catch (failure) {
      if (signal?.aborted) throw cancelled();
      throw failure;
    }
    if (!response.ok) throw new CloudError(response.status, "google-timeout", "The sign-in took too long. Try again.");
    return finish({ ...(await response.json()), state });
  }
  const app = plugin("App");
  const browser = plugin("Browser");
  if (!app?.addListener) throw new CloudError(0, "google-unsupported", "Update the app to sign in with Google.");
  return new Promise((resolve, reject) => {
    let handle = null;
    let closedHandle = null;
    let late = null;
    let settled = false;
    // The answer came: the tab closing after it (it does, as the app opens)
    // cancels nothing, however long the answer then takes to finish.
    let answered = false;
    const done = (fn, value, { closeTab = true } = {}) => {
      if (settled) return;
      settled = true;
      if (late) clearTimeout(late);
      signal?.removeEventListener?.("abort", onAbort);
      void handle?.remove?.();
      void closedHandle?.remove?.();
      if (closeTab) void browser?.close?.()?.catch?.(() => {});
      fn(value);
    };
    // Once the answer is in, it is finished rather than dropped half-way.
    const onAbort = () => {
      if (!answered) done(reject, cancelled());
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });
    // The player closed the Custom Tab. Unless the answer lands in a moment,
    // nothing will: the sign-in is over.
    if (browser?.addListener) {
      Promise.resolve(browser.addListener("browserFinished", () => {
        if (settled || answered || late) return;
        late = setTimeout(() => done(reject, cancelled(), { closeTab: false }), LATE_ANSWER_MS);
      })).then((listener) => {
        closedHandle = listener;
        if (settled) void listener?.remove?.();
      }, () => {});
    }
    Promise.resolve(app.addListener("appUrlOpen", (event) => {
      let answer;
      try {
        answer = new URL(event?.url || "");
      } catch {
        return;
      }
      if (!answer.href.startsWith(target) || settled) return;
      answered = true;
      if (late) {
        clearTimeout(late);
        late = null;
      }
      finish({ code: answer.searchParams.get("code"), state: answer.searchParams.get("state"), error: answer.searchParams.get("error") })
        .then((value) => done(resolve, value), (failure) => done(reject, failure));
    })).then((listener) => {
      handle = listener;
      if (settled) {
        void listener?.remove?.();
        return undefined;
      }
      return browser?.open ? browser.open({ url }) : window.open(url, "_system");
    }).catch((failure) => done(reject, failure));
  });
};

// The website's half: called as the game starts. Finishes a sign-in Google
// just sent this page back from, and tidies the address. Null when there is none.
export const completeGoogleRedirect = async () => {
  if (platformOf() !== "web") return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get("oh_oauth") !== "google") return null;
  const answer = { code: params.get("code"), state: params.get("state"), error: params.get("error") };
  for (const key of ["oh_oauth", "code", "state", "error", "scope", "authuser", "prompt", "hd"]) params.delete(key);
  const rest = params.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
  return finish(answer);
};
