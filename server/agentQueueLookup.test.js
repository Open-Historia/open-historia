/*! Open Historia — Agent lookups wait for the game however long it works © 2026. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { mock } from "node:test";
import { createAgentQueue } from "./agentQueue.js";

const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

test("a lookup the game has taken is held until answered, past any fixed limit", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "oh-agent-lookup-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.after(() => mock.timers.reset());

  const queue = createAgentQueue({ folder, waitMs: 1_000 });
  const skipId = queue.openSkip("skip");
  const request = queue.ask({ skipId, task: "orders", prompt: "p", lookupTools: [{ name: "fight" }] });
  const pending = queue.lookup(request.id, "fight", {});
  await flush();
  const handed = await queue.poll(request.id, 0);
  assert.equal(handed.lookups.length, 1);

  // An hour of work on the game's side: the Agent's lookup is still open.
  for (let second = 0; second < 3_600; second += 1) {
    mock.timers.tick(1_000);
    await flush();
  }
  let settled = false;
  pending.then(() => { settled = true; });
  await flush();
  assert.equal(settled, false, "a handed lookup must not give up while the game works");

  queue.answerLookup(request.id, handed.lookups[0].callId, { ok: 1 });
  assert.deepEqual(await pending, { ok: true, result: { ok: 1 } });
});
