// The player's war on autopilot, through a turn's real paths (forcesTurnCore.js): commanded by the trained commander,
// the same war in the worker as on the page, gone on with from a checkpoint as fought whole, and its large things
// asked of the player where they decide them.
// Run: node --test src/Game/AI/forcesAdvised.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { applyTurn, forecastTurn, forgetForecast, rehearseTurn, settingFrom } from "./forcesTurnCore.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";
import { gameCommander } from "./forcesTurn.js";
import { advisedForces, advisorAutopilotDue, advisorAutopilotOn, advisorHandles, commanderLeads, pendingAdvisorQuestions, withAdvisorAutopilot, withAutopilotOp, withWarAsks } from "./advisorAutopilot.js";

const legend = { A: "Aland", B: "Borduria" };
const FROM = "1941-06-22";
const TO = "1941-07-12";
const DAYS = 20;

// Aland, played and the stronger, at war with Borduria, nobody's. Two of Aland's formations are under the player's
// own order; the rest are nobody's to lead but the advisor's.
const setup = (menu = (game) => game) => {
  const kit = worldOf({ layout: ["AAABBB", "AAABBB", "AAABBB"], legend, wars: [war("Aland", "Borduria", { startedDate: FROM })] });
  const troops = [0, 1, 2].flatMap((row) => [kit.stand("Aland", row, 2, { north: 0.1 }), kit.stand("Aland", row, 1), kit.stand("Aland", row, 0)]);
  for (const row of [0, 1, 2]) kit.stand("Borduria", row, 4);
  const hand = kit.order({ owner: "Aland", by: "player", kind: "hold", units: [troops[2].id, troops[5].id], to: kit.place(0, 0) });
  const cities = [{ name: "Brod", lng: kit.place(1, 4)[0], lat: kit.place(1, 4)[1], population: 400000, capital: true }];
  const world = { forces: kit.forces, wars: [war("Aland", "Borduria", { startedDate: FROM })], fortifications: [], unitTypes: [], countryStats: {} };
  const game = menu({ gameDate: FROM, round: 1, country: "Aland", difficulty: "easy" });
  const front = { baseOwners: kit.map.owners, map: { key: "kit", cities } };
  return { kit, world, game, front, regions: kit.map.regions, hand, troops };
};
const on = (game) => withAdvisorAutopilot(game, true);
const asking = (game) => withAutopilotOp(on(game), { mode: "ask" });

const same = (result) => JSON.stringify({ ...result, forces: { ...result.forces } });
const turn = (kit, extra = {}) => ({ world: kit.world, game: kit.game, campaignId: "c", toDate: TO, requestedDays: DAYS, front: kit.front, atlas: kit.kit.atlas, mapKey: "kit", players: ["Aland"], ...extra });
const applied = (kit, extra = {}) => turn(kit, { round: 2, ...extra });
const staffOrders = (result, owner) => result.forces.orders.filter((order) => order.owner === owner && order.by === "staff");

test("the engine is told who is advised from the game: the player's own menu, each arm where the game has it", () => {
  const kit = setup(on);
  const setting = settingFrom({ world: kit.world, game: kit.game, front: kit.front, atlas: kit.kit.atlas, players: ["Aland"] });
  assert.deepEqual(setting.advised, { land: ["Aland"], sea: [], air: [], ask: [], answers: [] }, "no navies and no aircraft in this game: nobody's fleets or wings are handed over");
  const all = settingFrom({ world: kit.world, game: kit.game, front: kit.front, atlas: kit.kit.atlas, players: ["Aland"], navies: true, air: true });
  assert.deepEqual(all.advised, { land: ["Aland"], sea: ["Aland"], air: ["Aland"], ask: [], answers: [] });
  const off = settingFrom({ world: kit.world, game: setup().game, front: kit.front, atlas: kit.kit.atlas, players: ["Aland"] });
  assert.deepEqual(off.advised, { land: [], sea: [], air: [], ask: [], answers: [] });
  // The switch off, the war's own switch on: nothing is handed over.
  assert.deepEqual(advisedForces(withAdvisorAutopilot(on({ country: "Aland" }), false)).land, []);
  // The army's switch off alone: its fleets may still be led.
  assert.deepEqual(advisedForces(withAutopilotOp(on({ country: "Aland" }), { kind: "army", value: false })), { land: [], sea: ["Aland"], air: ["Aland"], ask: [], answers: [] });
});

test("the war room gives the commander the war alone, and takes it back, with the advisor's own switch as it was", () => {
  const game = { country: "Aland", round: 3 };
  const led = withAutopilotOp(game, { war: true });
  assert.deepEqual(advisedForces(led), { land: ["Aland"], sea: ["Aland"], air: ["Aland"], ask: [], answers: [] });
  assert.deepEqual(commanderLeads(led), { army: true, navy: true, air: true });
  // Nothing of the advisor's own is switched on: no turn of its is due, so no request is made.
  assert.equal(advisorAutopilotOn(led), false);
  assert.equal(advisorAutopilotDue(led), false);
  assert.equal(advisorHandles(led, "diplomacy"), false);
  // An arm at a time, and the large decisions asked.
  const fleetsOnly = withAutopilotOp(led, { kind: "army", value: false });
  assert.deepEqual(commanderLeads(fleetsOnly), { army: false, navy: true, air: true });
  assert.deepEqual(advisedForces(withAutopilotOp(led, { mode: "ask" })).ask, ["Aland"]);
  const asks = [{ owner: "Aland", kind: "offensive", key: "offensive|borduria", foes: ["Borduria"], proposes: "attack", date: FROM }];
  assert.equal(pendingAdvisorQuestions(withWarAsks(withAutopilotOp(led, { mode: "ask" }), asks)).length, 1);
  // Taken back, nobody but the player leads it, and the menu the advisor would run by is whole.
  const back = withAutopilotOp(led, { war: false });
  assert.deepEqual(advisedForces(back), { land: [], sea: [], air: [], ask: [], answers: [] });
  assert.deepEqual(advisedForces(on(back)).land, ["Aland"]);
  // Taken back while the advisor runs the country, the advisor keeps the rest of it.
  const kept = withAutopilotOp(on(game), { war: false });
  assert.deepEqual(advisedForces(kept).land, []);
  assert.equal(advisorHandles(kept, "diplomacy"), true);
  // The advisor's switch off gives the player everything back, the war with it, however it was handed over.
  assert.deepEqual(commanderLeads(withAdvisorAutopilot(on(led), false)), { army: false, navy: false, air: false });
  // A shared game's player hands over their own war and nobody else's.
  const shared = withAutopilotOp(game, { war: true }, "Borduria");
  assert.deepEqual(advisedForces(shared, ["Aland", "Borduria"]).land, ["Borduria"]);
});

test("a war handed over in the war room is fought as one the advisor's switch hands over", async () => {
  const fought = async (menu) => {
    forgetForecast();
    return (await applyTurn(applied(setup(menu)))).result;
  };
  const room = await fought((game) => withAutopilotOp(game, { war: true }));
  assert.ok(staffOrders(room, "Aland").length > 0, "the commander gives its orders");
  assert.equal(same(room), same(await fought(on)));
});

test("an advised country is led by the one commander every country nobody plays is, whatever the difficulty", () => {
  // (The network alone, which tries nothing out: no commander of a turn looks in two halves.)
  const command = gameCommander();
  assert.equal(command.leaderOf("Aland"), "learnt");
  assert.equal(command.leaderOf("Borduria"), "learnt");
  assert.equal(command.prepare, undefined, "no copies of the war to be tried");
});

test("with the war handed over, a turn's war commands the player's army; without, it is left as it stands", async () => {
  forgetForecast();
  const left = await applyTurn(applied(setup()));
  assert.equal(staffOrders(left.result, "Aland").length, 0, "off: nothing is ordered for the player");
  forgetForecast();
  const kit = setup(on);
  const led = await applyTurn(applied(kit));
  assert.ok(staffOrders(led.result, "Aland").length > 0, "on: the commander's orders, marked as the staff's");
  // The player's own order stands, with its troops, and no order of the commander's names them.
  const hand = led.result.forces.orders.find((order) => order.id === kit.hand.id);
  assert.equal(hand.by, "player");
  assert.ok(hand.state === "standing" || hand.state === "under-way");
  assert.ok(staffOrders(led.result, "Aland").every((order) => !order.units.some((id) => kit.hand.units.includes(id))));
  assert.deepEqual(led.result.asks, [], "in full, nothing is asked");
  // The rehearsal fights by the same command.
  const rehearsed = await rehearseTurn({ world: kit.world, game: kit.game, campaignId: "c", days: 5, front: kit.front, atlas: kit.kit.atlas, players: ["Aland"] });
  assert.ok(staffOrders(rehearsed.result, "Aland").length > 0);
});

test("with the war on autopilot, the war fought in the worker is the war fought on the page, and gone on with from the forecast it is the war fought whole", async () => {
  for (const menu of [on, asking]) {
    const kit = setup(menu);
    const events = [{ id: "e1", date: "1941-07-02", impacts: { forces: ["raise~Borduria~2"] } }];
    forgetForecast();
    const forecastHere = await forecastTurn(turn(kit));
    const resumed = await applyTurn(applied(kit, { events }));
    assert.ok(resumed.resumedFrom > 0, `gone on with from day ${resumed.resumedFrom}`);
    forgetForecast();
    const whole = await applyTurn(applied(kit, { events }));
    assert.equal(whole.resumedFrom, null);
    assert.equal(same(resumed.result), same(whole.result), "resumed is whole");
    assert.deepEqual(resumed.result.asks, whole.result.asks);
    assert.ok(staffOrders(whole.result, "Aland").length > 0);

    const state = { atlases: new Map(), aborted: new Set() };
    const replies = [];
    const ports = { state, buildAtlas, post: (reply) => replies.push(structuredClone(reply)) };
    const data = (args) => {
      const { atlas: _atlas, ...rest } = args;
      return structuredClone(rest);
    };
    await answerTurn(structuredClone({ kind: "map", key: "kit", regions: kit.regions, options: {} }), ports);
    await answerTurn(structuredClone({ kind: "forecast", id: 1, key: "kit", args: data(turn(kit)) }), ports);
    assert.equal(replies.at(-1).kind, "done");
    assert.equal(same(replies.at(-1).value.result), same(forecastHere.result), "the worker's forecast is the page's");
    await answerTurn(structuredClone({ kind: "apply", id: 2, key: "kit", args: data(applied(kit, { events })) }), ports);
    assert.equal(replies.at(-1).kind, "done");
    // (Gone on with from the forecast too, whichever morning: which mornings are checkpointed is timed as it goes.)
    assert.ok(replies.at(-1).value.resumedFrom > 0);
    assert.equal(same(replies.at(-1).value.result), same(whole.result), "the worker's applied war is the page's");
    await answerTurn(structuredClone({ kind: "rehearse", id: 3, key: "kit", args: data({ world: kit.world, game: kit.game, campaignId: "c", days: 5, front: kit.front, players: ["Aland"] }) }), ports);
    assert.equal(replies.at(-1).kind, "done");
  }
});

test("a menu changed between the forecast and the applied run is another war: nothing of the forecast is gone on with", async () => {
  const kit = setup(on);
  forgetForecast();
  await forecastTurn(turn(kit));
  const off = await applyTurn(applied({ ...kit, game: withAdvisorAutopilot(kit.game, false) }));
  assert.equal(off.resumedFrom, null);
  assert.equal(staffOrders(off.result, "Aland").length, 0, "turned off, the army is handed back as it stands");
});

test("the war's large things are asked of the player and held until answered; the answer is fought by with no request", async () => {
  const kit = setup(asking);
  forgetForecast();
  const waiting = await applyTurn(applied(kit));
  const asks = waiting.result.asks;
  assert.equal(asks.length, 1);
  assert.deepEqual({ owner: asks[0].owner, kind: asks[0].kind, foes: asks[0].foes }, { owner: "Aland", kind: "offensive", foes: ["Borduria"] });
  assert.ok(!staffOrders(waiting.result, "Aland").some((order) => order.kind === "take" || order.kind === "attack"), "held: the army does not go over to the attack");
  assert.ok(staffOrders(waiting.result, "Aland").length > 0, "and everything else goes on: its lines are held");

  // The turn puts it to the player as a question on their own menu: by what it is, never by words.
  const asked = withWarAsks(kit.game, asks, { round: 2 });
  const [question] = pendingAdvisorQuestions(asked);
  assert.deepEqual({ source: question.source, kind: question.kind, owner: question.owner, foes: question.foes, proposes: question.proposes }, { source: "war", kind: "offensive", owner: "Aland", foes: ["Borduria"], proposes: "attack" });
  assert.equal(withWarAsks(asked, asks), asked, "asked once");

  // Answered: the option carries what it does, and the next war is fought by it.
  const answered = withAutopilotOp(asked, { answer: { id: question.id, choice: "attack" } });
  assert.deepEqual(pendingAdvisorQuestions(answered), []);
  assert.deepEqual(advisedForces(answered).answers, [{ owner: "Aland", key: asks[0].key, choice: "attack" }]);
  forgetForecast();
  const going = await applyTurn(applied({ ...kit, game: answered }));
  assert.deepEqual(going.result.asks, [], "decided: not asked again");
  assert.ok(staffOrders(going.result, "Aland").some((order) => order.kind === "take" || order.kind === "attack"), "the army goes over to the attack");
  assert.equal(withWarAsks(answered, asks), answered, "a decision made is not asked again");
});
