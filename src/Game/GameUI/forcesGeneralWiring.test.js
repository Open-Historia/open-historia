/*! Open Historia — the war room: speaking to an army's general, where it is wired into the game: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/forcesGeneralWiring.test.js
//
// What a general is told and what is made of his answer are tested where they
// live (runtime/forces/briefing, AI/armyGeneral, runtime/generalTalks). This is
// what holds them together: that an order of his is sent through the room's
// own seam and told as his, in a shared game too, where the host takes
// nothing else for it; that a request that fails costs nothing; and that the
// panel is the game's own and reads nothing of the war room that was. The
// component cannot be loaded under plain node, so where it is wired is read
// as text; the seam itself is driven against a store in memory.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { setSharedRequester } from "../../multiplayer/client/sharedGameBridge.js";
import { startRemoteRuntime, stopRemoteRuntime } from "../../multiplayer/client/remoteRuntime.js";
import { PLAYER_REQUESTS } from "../../multiplayer/game/messages.js";
import { validate } from "../../multiplayer/protocol/validate.js";
import { setRuntimeAssetEndpoints } from "../../runtime/assets.js";
import { emptyForces, withFormations } from "../../runtime/forces/state.js";
import { FORCES_TURN_RUNNING, sendForcesOp } from "../../runtime/forcesWrites.js";
import { readWorldState } from "../../runtime/gameState.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").replace(/\r\n/g, "\n");
const panel = read("forcesGeneral.jsx");

const store = new Map();
globalThis.fetch = async (url, init = {}) => {
  if (String(url).includes("/api/runtime/turn-commit")) {
    assert.equal(init.method, "PUT");
    const assets = JSON.parse(String(init.body));
    for (const key of ["actions", "chat", "events", "game", "colors", "world"]) store.set(key, JSON.stringify(assets[key]));
    return Response.json({ assets, transactionId: "order-commit" });
  }
  const match = /\/api\/runtime\/json\/(\w+)/.exec(String(url));
  const key = match ? match[1] : null;
  if (!key) return new Response("not found", { status: 404 });
  if (String(init.method || "GET").toUpperCase() === "PUT") {
    store.set(key, String(init.body));
    return new Response(String(init.body), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (!store.has(key)) return new Response("missing", { status: 404 });
  return new Response(store.get(key), { status: 200, headers: { "Content-Type": "application/json" } });
};

const reset = () => {
  store.clear();
  setRuntimeAssetEndpoints({ token: "campaign-general" });
  const [forces, [formation]] = withFormations(emptyForces(), [{ owner: "Aland", kind: "infantry", lng: 20.25, lat: 51.75, strength: 100, stock: 10 }]);
  store.set("game", JSON.stringify({ country: "Aland", gameDate: "1941-06-12", round: 3 }));
  store.set("world", JSON.stringify({ forces, wars: [{ id: "w1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }] }));
  return formation;
};

test("an order a general gives is written through the room's own seam, and told as his", async () => {
  const formation = reset();
  const op = { op: "order", kind: "move", units: [formation.id], to: [21, 51.5] };
  await assert.rejects(sendForcesOp(op, { turnRunning: () => true, by: "general" }), new RegExp(FORCES_TURN_RUNNING.slice(0, 30)), "never while a turn runs, whoever gives it");
  const made = await sendForcesOp(op, { by: "general" });
  assert.equal(made.order.by, "general");
  assert.equal((await readWorldState({ force: true })).forces.orders.at(-1).by, "general", "the Orders list has it as his");
  // The player's own, and anything else that is said of who gave it, is the player's.
  assert.equal((await sendForcesOp(op)).order.by, "player");
  assert.equal((await sendForcesOp(op, { by: "the story" })).order.by, "player");
});

test("in a shared game the host is asked, told only that a general gave it, and takes nothing else for that", async () => {
  const formation = reset();
  const asked = [];
  setSharedRequester(async (t, fields) => {
    asked.push([t, fields]);
    return { ok: true };
  });
  startRemoteRuntime({ publish: () => {}, urlFor: () => "" });
  try {
    const op = { op: "order", kind: "move", units: [formation.id], to: [21, 51.5] };
    await sendForcesOp(op, { by: "general" });
    await sendForcesOp(op);
    await sendForcesOp(op, { by: "staff" });
    assert.deepEqual(asked.map(([t, fields]) => [t, fields.general]), [["forces", true], ["forces", undefined], ["forces", undefined]]);
    assert.ok(!("by" in asked[0][1]) && !("by" in asked[0][1].op), "who gave it is not a word the page can choose");
  } finally {
    stopRemoteRuntime();
    setSharedRequester(null);
  }
  // On the wire it is true or left out. Nothing else is a request.
  const ask = (fields) => validate(PLAYER_REQUESTS.forces, { t: "forces", id: "0123456789abcdef", op: { op: "release", units: ["f1"] }, ...fields });
  assert.equal(ask({}).ok, true);
  assert.equal(ask({ general: true }).ok, true);
  assert.equal(ask({ general: "general" }).ok, false);
  assert.equal(ask({ general: 1 }).ok, false);
  assert.equal(ask({ by: "general" }).ok, false);
  // And the host reads it as that: his, or the seat's own.
  const host = read("../../multiplayer/host/gameHost.js");
  assert.match(host, /forces: async \(connection, \{ op, general \}, seat, \{ store \}\) => \{/);
  assert.match(host, /applyForcesOp\(world\?\.forces, sent, \{ player: seat\.country, date: clean\(game\?\.gameDate\), fieldable, men, by: general === true \? "general" : "player", era: eraOf\(clean\(game\?\.gameDate\), eraSettingOf\(world\)\), atWar: atWarWith\(world\?\.wars, seat\.country\), unitTypes: armsOf\(world, .*?\)\.unitTypes \}\);/);
});

test("one thing said is one request, and one that fails costs nothing else", () => {
  assert.match(panel, /import \{ askArmyGeneral, askGeneralsTogether \} from "\.\.\/AI\/gameplayLazy\.js";/);
  assert.equal(panel.match(/askArmyGeneral\(/g).length, 1, "asked in one place, once a message");
  // (All the generals at once is one request too, for all of them: never one each.)
  assert.equal(panel.match(/askGeneralsTogether\(/g).length, 1);
  assert.match(panel, /answer = council\s*\? await askGeneralsTogether\(\{ text, talk: before, signal: controller\.signal \}\)\s*: await askArmyGeneral\(\{ armyId, text, talk: before, signal: controller\.signal \}\);/);
  // What failed is undone: what was written is back in the box, the talk is as it was, and nothing is kept.
  const failed = panel.slice(panel.indexOf("} catch (error) {", panel.indexOf("answer = council")), panel.indexOf("// His orders, sent as the room's own are."));
  assert.match(failed, /setLines\(before\);/);
  assert.match(failed, /setDraft\(text\);/);
  assert.match(failed, /if \(!controller\.signal\.aborted\) setProblem\(String\(error\?\.message \|\| error\)\);/);
  assert.match(failed, /return;/);
  assert.ok(!failed.includes("keepTalk") && !failed.includes("sendForcesOp"));
  // He cannot be spoken to while he could not act on it.
  assert.match(panel, /if \(!text \|\| busy \|\| locked \|\| !armyId\) return;/);
  assert.match(panel, /const cannotSend = busy \|\| locked \|\| !draft\.trim\(\);/);
});

test("his orders are sent as the room's own keys send theirs, and what was said is kept with the game", () => {
  assert.match(panel, /await sendForcesOp\(entry\.op, \{ turnRunning: isSimulationBusy, by: "general" \}\);/);
  assert.equal(panel.match(/sendForcesOp\(/g).length, 1);
  // An order that is refused is said under his answer, and the change of mode that went with it is not made.
  assert.match(panel, /if \(entry\.quiet && refused\) continue;/);
  assert.match(panel, /notes\.push\(\{ kind: "refused", written: "", reason: String\(error\?\.message \|\| error\) \}\);/);
  assert.match(panel, /await keepTalk\(\{ shared, campaign, armyId, lines: \[mine, reply\], write: mutateWorldState \}\);/);
  assert.match(panel, /useState\(\(\) => readTalk\(\{ world, shared, campaign, armyId \}\)\)/);
  // Nothing else of the game is written from here.
  assert.equal(panel.match(/mutateWorldState/g).length, 2, "imported, and handed to the talk's keeper");
  assert.ok(!/writeWorldState|mutateAdvisorState|mutateChatsState/.test(panel));
});

test("the panel is the game's own, and reads nothing of the war room that was", () => {
  // Its look is the room's (warRoomLook.js), and nothing fades from one colour into another.
  assert.match(panel, /from "\.\/warRoomLook\.js";/);
  assert.ok(!/gradient/i.test(panel));
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(panel.replace(/\/\/.*$/gm, "")), "no colour of its own: every one is the look's");
  // What a model wrote, and every name, is shown as it is: never put through the translator.
  assert.match(panel, /\{line\.text && <div data-no-translate dir="auto"/);
  assert.match(panel, /const Name = \(\{ children \}\) => <span data-no-translate>\{children\}<\/span>;/);
  // No word of his is read for what it means: what he did is the orders and notes that came with it.
  assert.ok(!/\.text\.(match|includes|search|test)\(|new RegExp/.test(panel));
  // Of the war room that was, and its generals, nothing: not here, and not in what he is told or what is made of his answer.
  const sources = { "forcesGeneral.jsx": panel, "armyGeneral.js": read("../AI/armyGeneral.js"), "briefing.js": read("../../runtime/forces/briefing.js"), "generalTalks.js": read("../../runtime/generalTalks.js") };
  for (const [name, source] of Object.entries(sources)) {
    const imports = source.match(/from "[^"]+";/g) ?? [];
    for (const line of imports) {
      assert.ok(!/fronts\/|warRoom(?!Look)|warRoomContext|command\.js/.test(line), `${name}: ${line}`);
    }
  }
});
