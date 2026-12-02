/*! Open Historia — where Google's sign-in answer lands on the desktop app © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Google will not sign anyone in inside an app's own window, so the desktop
// app opens it in the system browser (src/account/google.js). That browser is
// sent back, through the cloud's callback, to this server: GET
// /api/oauth/landing?oh_oauth=google&code=…&state=… . This keeps the answer a
// few minutes, by its state, and tells the person they can close the tab. The
// game's page, which started the sign-in, is meanwhile waiting on ONE request,
// GET /api/oauth/wait?state=…, answered the moment the code lands (or after
// ten minutes with a 408): no polling.
//
// A code is useless without the PKCE verifier, which only the game's page
// holds, so whatever else can reach this server learns nothing it can use.

const KEEP_MS = 10 * 60_000;
const STATE = /^[A-Za-z0-9_-]{8,40}\.[A-Za-z0-9_-]{4,800}$/;

const PAGE = (title, text) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{background:#111214;color:#e8e8ea;font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:26rem;padding:2rem;border:1px solid #2a2b30;border-radius:16px;background:#17181c;text-align:center}h1{font-size:1.15rem;margin:0 0 .5rem}p{color:#b8b8be;margin:0}</style></head>
<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

export const createOAuthLanding = ({ now = () => Date.now(), timers = globalThis } = {}) => {
  const landed = new Map(); // state -> { code, error, at }
  const waiting = new Map(); // state -> [res]

  const sweep = () => {
    for (const [state, entry] of landed) if (now() - entry.at > KEEP_MS) landed.delete(state);
  };

  const deliver = (state) => {
    const entry = landed.get(state);
    const list = waiting.get(state);
    if (!entry || !list?.length) return;
    landed.delete(state);
    waiting.delete(state);
    for (const res of list) {
      timers.clearTimeout(res.ohTimer);
      if (!res.writableEnded) res.status(200).json({ code: entry.code || "", error: entry.error || "" });
    }
  };

  const landing = (req, res) => {
    sweep();
    const state = String(req.query?.state ?? "");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.query?.oh_oauth !== "google" || !STATE.test(state)) {
      res.status(400).type("html").send(PAGE("Nothing to finish here", "Go back to Open Historia and start signing in again."));
      return;
    }
    landed.set(state, { code: String(req.query?.code ?? "").slice(0, 2048), error: String(req.query?.error ?? "").slice(0, 60), at: now() });
    deliver(state);
    const failed = Boolean(req.query?.error);
    res.type("html").send(failed
      ? PAGE("Sign-in cancelled", "Nothing changed. You can close this tab and go back to Open Historia.")
      : PAGE("Signed in", "You can close this tab and go back to Open Historia."));
  };

  const wait = (req, res) => {
    sweep();
    const state = String(req.query?.state ?? "");
    res.setHeader("Cache-Control", "no-store");
    if (!STATE.test(state)) {
      res.status(400).json({ error: "bad state" });
      return;
    }
    const list = waiting.get(state) ?? [];
    list.push(res);
    waiting.set(state, list);
    res.ohTimer = timers.setTimeout(() => {
      const left = (waiting.get(state) ?? []).filter((entry) => entry !== res);
      if (left.length) waiting.set(state, left);
      else waiting.delete(state);
      if (!res.writableEnded) res.status(408).json({ error: "timed out" });
    }, KEEP_MS);
    res.ohTimer.unref?.();
    req.on?.("close", () => {
      timers.clearTimeout(res.ohTimer);
      const left = (waiting.get(state) ?? []).filter((entry) => entry !== res);
      if (left.length) waiting.set(state, left);
      else waiting.delete(state);
    });
    deliver(state);
  };

  return { landing, wait, pending: () => ({ landed: landed.size, waiting: waiting.size }) };
};
