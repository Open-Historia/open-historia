/*! Open Historia — issued orders and control of the armed services. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { assertActorTransitionRequest } from "../../../server/runtimeActorTransition.js";
import { setRuntimeAssetEndpoints } from "../../runtime/assets.js";
import { getLibraryState } from "../../runtime/library.js";
import { normalizeGameData, normalizeWorldState } from "../../runtime/gameState.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { readGround } from "../../runtime/forces/report.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { commanderLeads, withAutopilotOp } from "../AI/advisorAutopilot.js";
import { airOn, naviesOn } from "../AI/frontsGate.js";
import { borderSections, planBorder, sendBorderPlan } from "./borderPlanOps.js";
import { rememberBrief } from "./chiefOrders.js";

test("front and staff writes pass the desktop commit contract and never switch the player", async t => {
  const campaign = "local-army";
  const library = getLibraryState();
  const prior = library.activeGameId;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: key => key === "oh:forces-engine" ? "on" : null },
  });
  t.after(() => {
    library.activeGameId = prior;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  library.activeGameId = campaign;
  setRuntimeAssetEndpoints({ token: campaign });
  const player = "Aland", enemy = "Borduria";
  const kit = worldOf({ layout: ["AABB", "AABB"], legend: { A: player, B: enemy }, wars: [war(player, enemy)] });
  const picked = [kit.stand(player, 0, 0).id, kit.stand(player, 1, 0).id];
  const game = withAutopilotOp(normalizeGameData({ country: player, gameDate: "2016-01-02", round: 1 }), { war: true });
  const world = normalizeWorldState({ forces: kit.forces, wars: kit.wars });
  const ground = readGround(kit.input());
  const section = borderSections({ ground, player, world }).find(s => s.country === enemy);
  const documents = { world, game, actions: [], chat: [], colors: {}, events: {} };
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).includes("/api/runtime/turn-commit")) {
      const payload = JSON.parse(init.body);
      assert.equal(payload.expectedGameId, campaign);
      assertActorTransitionRequest(payload, documents.game);
      assert.equal(payload.game.country, player);
      assert.equal(payload.game.round, game.round);
      for (const key of Object.keys(documents)) documents[key] = payload[key];
      return Response.json({ assets: documents, transactionId: "order-" + (++writes) });
    }
    const key = /\/api\/runtime\/json\/(\w+)/.exec(String(url))?.[1];
    return Object.hasOwn(documents, key) ? Response.json(documents[key]) : new Response(null, { status: 404 });
  });
  assert.equal(commanderLeads(game).army, true);
  const plan = planBorder({ ground, player, world, section, game, picked, countrywide: true });
  assert.equal(plan.ok, true, plan.reason);
  const { order } = await sendBorderPlan(plan);
  assert.equal(order.kind, "take");
  assert.equal(writes, 1);
  assert.ok(normalizeForces(documents.world.forces).formations.every(t => t.order === order.id));
  assert.deepEqual(commanderLeads(documents.game), { army: false, navy: true, air: true });
  await rememberBrief({ game: documents.game, navies: naviesOn(), aircraft: airOn() }, campaign,
    [{ role: "user", text: "Report on the army." }]);
  assert.equal(writes, 2);
  const stale = planBorder({ ground, player, world: documents.world, section, game: documents.game, picked, countrywide: true });
  assert.equal(stale.ok, true, stale.reason);
  documents.game = { ...documents.game, round: game.round + 1 };
  await assert.rejects(sendBorderPlan(stale), /stale/);
  assert.equal(writes, 2);
});
