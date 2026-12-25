/*! Open Historia — the local server's coding-agent routes © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// /api/harness/* (docs/adr/0009-coding-agents-answer-as-providers.md, where
// the threat model is written out). These routes start programs on the
// player's computer, so every one of them answers only:
//
//   - this computer (a loopback address), whatever the LAN setting;
//   - the game's own page: a request carries the `X-Open-Historia-Harness`
//     header, which a page on another site cannot send without a CORS
//     preflight this server never grants (it allows only Content-Type), and
//     an Origin, when there is one, that is this server's own; a browser's
//     Sec-Fetch-Site, when sent, must say same-origin.
//
// The server's own guards run first: the Host check against DNS rebinding,
// and the cross-origin write guard. What a request may say is a harness id,
// a model, an effort and the two texts; the program and its arguments are
// the registry's (registry.js) or the data folder's file (customCommand.js).
import { spawn } from "node:child_process";
import { describeFailure } from "./errors.js";
import { ensureCustomCommandFile } from "./customCommand.js";

export const HARNESS_HEADER = "x-open-historia-harness";

// Why a request is refused, or "".
export const harnessRequestRefusal = (req, { isLoopbackAddress }) => {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) return "Coding agents answer only the game on this computer.";
  if (req.headers?.[HARNESS_HEADER] !== "1") return "Only the game's own page can use the coding agents.";
  const origin = req.headers?.origin;
  if (origin) {
    let host = "";
    try {
      host = new URL(origin).host;
    } catch {
      return "Only the game's own page can use the coding agents.";
    }
    if (host !== req.headers?.host) return "Only the game's own page can use the coding agents.";
  }
  const site = req.headers?.["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") return "Only the game's own page can use the coding agents.";
  return "";
};

export const installHarnessRoutes = (app, { service, jsonParser, largeJsonParser, isLoopbackAddress, dataDir, platform = process.platform }) => {
  const guard = (req, res, next) => {
    const refusal = harnessRequestRefusal(req, { isLoopbackAddress });
    if (refusal) return res.status(403).json({ error: refusal });
    return next();
  };
  const fail = (res, error) => res.status(error?.kind === "notInstalled" ? 404 : 500).json({ error: describeFailure(error) });

  app.get("/api/harness/providers", guard, async (req, res) => {
    try {
      res.json({ providers: await service.list({ refresh: req.query.refresh === "1" }) });
    } catch (error) {
      fail(res, error);
    }
  });

  app.post("/api/harness/providers/:id/refresh", guard, async (req, res) => {
    try {
      res.json({ provider: await service.refresh(String(req.params.id)) });
    } catch (error) {
      fail(res, error);
    }
  });

  app.post("/api/harness/providers/:id/sign-in", guard, async (req, res) => {
    try {
      res.json(await service.signIn(String(req.params.id)));
    } catch (error) {
      fail(res, error);
    }
  });

  // The data folder opened in the file manager, with harness-custom.json
  // written there the first time, for the player to name their own agent.
  app.post("/api/harness/custom/open", guard, (_req, res) => {
    try {
      const file = ensureCustomCommandFile(dataDir);
      const [opener, args] = platform === "win32"
        ? ["explorer.exe", [`/select,${file}`]]
        : platform === "darwin" ? ["open", ["-R", file]] : ["xdg-open", [dataDir]];
      spawn(opener, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
      res.json({ ok: true, file });
    } catch (error) {
      fail(res, error);
    }
  });

  // One game call. The answer streams back as newline-delimited JSON, one
  // canonical event a line: session.started, content.delta, turn.completed,
  // or turn.failed with the failure's kind and the program's own message.
  // The page closing the request (Cancel) interrupts the turn.
  app.post("/api/harness/turns", guard, largeJsonParser ?? jsonParser, async (req, res) => {
    const controller = new AbortController();
    let done = false;
    res.on("close", () => {
      if (!done) controller.abort();
    });
    res.status(200);
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    const send = (event) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
    };
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const result = await service.run({
        harness: body.harness,
        model: body.model,
        effort: body.effort,
        system: body.system,
        prompt: body.prompt,
      }, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === "turn.completed") return;
          send(event);
        },
      });
      send({ type: "turn.completed", text: result.text, ...(result.usage ? { usage: result.usage } : {}) });
    } catch (error) {
      send({ type: "turn.failed", error: describeFailure(error) });
    } finally {
      done = true;
      if (!res.writableEnded) res.end();
    }
  });
};
