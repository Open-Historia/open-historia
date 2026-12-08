// A played country whose advisor commands its war (advised.js): led as a country nobody plays, its player's own orders
// standing, and the large things waiting for its player where they decide them.
// Run: node --test src/runtime/forces/advised.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ADVISED_CHOICES, createAdvice, decisionKeyOf, leftAlone, normalizeAdvised } from "./advised.js";
import { createStaff, mobilise } from "./staff.js";
import { createForcesRun } from "./run.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];

// Aland, three times Borduria's size, on a border three regions long: its staff attacks by its own judgement.
const strong = () => {
  const world = worldOf({ layout: ["AAB", "AAB", "AAB"], legend, wars: atWar });
  const ours = [];
  for (let row = 0; row < 3; row += 1) for (const north of [-0.2, 0, 0.2]) ours.push(world.stand("Aland", row, 0, { north }));
  for (let row = 0; row < 3; row += 1) world.stand("Borduria", row, 2);
  return { world, ours };
};
const ordersOf = (result, owner) => result.forces.orders.filter((order) => order.owner === owner);

test("who is advised is data: names, each once, and an answer whole or not at all", () => {
  const read = normalizeAdvised({ land: ["Aland", " aland ", ""], sea: "Aland", answers: [{ owner: "Aland", key: "k", choice: "attack" }, { owner: "Aland", key: "", choice: "attack" }] });
  assert.deepEqual(read, { land: ["Aland"], sea: [], air: [], ask: [], answers: [{ owner: "Aland", key: "k", choice: "attack" }] });
  assert.deepEqual(normalizeAdvised(null), { land: [], sea: [], air: [], ask: [], answers: [] });
  // Left alone in an arm: those played, less those advised in it.
  assert.deepEqual([...leftAlone(["Aland", "Borduria"], { land: ["Aland"] }, "land")], ["borduria"]);
  assert.deepEqual([...leftAlone(["Aland", "Borduria"], { land: ["Aland"] }, "sea")].sort(), ["aland", "borduria"]);
  assert.equal(decisionKeyOf("offensive", ["Borduria", "Aland"]), "offensive|aland|borduria");
});

test("with the war handed over, the player's army is commanded by the staff; without, it is left alone", () => {
  const { world, ours } = strong();
  const alone = world.run(40, { staff: createStaff({ players: ["Aland"] }), armySizeOf: () => 0 });
  assert.equal(ordersOf(alone, "Aland").length, 0, "played, and not handed over: nothing is ordered for it");
  assert.ok(ours.every((troop) => alone.at(troop.id).order === ""));

  const advised = { land: ["Aland"] };
  const led = world.run(120, { players: ["Aland"], advised, staff: createStaff({ players: ["Aland"], advised }), armySizeOf: () => 0 });
  assert.ok(ordersOf(led, "Aland").length > 0);
  assert.ok(ordersOf(led, "Aland").every((order) => order.by === "staff"), "the advisor's orders are the staff's");
  assert.ok(ordersOf(led, "Aland").some((order) => order.kind === "take"), "the stronger goes over to the attack");
  assert.ok(led.flips.some((flip) => flip.to === "Aland"), "and takes ground");
  assert.deepEqual(led.asks, [], "in full, nothing is asked");
  // The very war a country nobody plays would fight: the same staff, the same orders.
  const unplayed = world.run(120, { staff: createStaff(), armySizeOf: () => 0 });
  assert.deepEqual(led.flips, unplayed.flips);
});

test("an order the player gave by hand stands, and its troops are given nothing, until it is done or called off", () => {
  const { world, ours } = strong();
  const mine = [ours[0], ours[1]];
  const hand = world.order({ owner: "Aland", by: "player", kind: "hold", units: mine.map((troop) => troop.id), to: world.place(0, 0) });
  const advised = { land: ["Aland"] };
  const led = world.run(30, { players: ["Aland"], advised, staff: createStaff({ players: ["Aland"], advised }), armySizeOf: () => 0 });
  const kept = led.order(hand.id);
  assert.equal(kept.by, "player");
  assert.ok(kept.state === "standing" || kept.state === "under-way", `the player's order stands (${kept.state})`);
  assert.ok(mine.every((troop) => led.at(troop.id).order === hand.id), "its troops are still under it");
  assert.ok(ordersOf(led, "Aland").filter((order) => order.by === "staff").every((order) => !order.units.some((id) => mine.some((troop) => troop.id === id))), "no staff order names them");
  assert.ok(ordersOf(led, "Aland").some((order) => order.by === "staff"), "the rest of the army is led");

  // Called off, they are the staff's to lead again.
  const run = world.begin({ players: ["Aland"], advised, staff: createStaff({ players: ["Aland"], advised }), armySizeOf: () => 0 });
  for (let day = 0; day < 10; day += 1) run.step();
  // (As the engine stops an order: its troops are under none.)
  const standing = run.orders.find((order) => order.id === hand.id);
  standing.state = "stopped";
  for (const troop of standing.troops) troop.orderId = "";
  for (let day = 10; day < 30; day += 1) run.step();
  const after = run.result();
  const byId = new Map(after.forces.formations.map((formation) => [formation.id, formation]));
  const again = mine.filter((troop) => byId.get(troop.id)).map((troop) => after.forces.orders.find((order) => order.id === byId.get(troop.id).order));
  assert.ok(again.some((order) => order?.by === "staff"), "handed back to the staff once the order is called off");
});

test("where the player decides the large things, going over to the attack waits for their word; everything else goes on", () => {
  const { world } = strong();
  const asking = { land: ["Aland"], ask: ["Aland"] };
  const fight = (advised, days = 120) => world.run(days, { players: ["Aland"], advised, staff: createStaff({ players: ["Aland"], advised }), armySizeOf: () => 0 });
  const held = fight(asking);
  assert.equal(held.flips.filter((flip) => flip.to === "Aland").length, 0, "it takes nothing meanwhile");
  assert.ok(!ordersOf(held, "Aland").some((order) => order.kind === "take"));
  assert.ok(ordersOf(held, "Aland").some((order) => order.kind === "dig" || order.kind === "hold"), "and still holds its border");
  assert.equal(held.asks.length, 1, "asked once a war, however many times its staff looked");
  const [ask] = held.asks;
  assert.deepEqual({ owner: ask.owner, kind: ask.kind, proposes: ask.proposes, foes: ask.foes, key: ask.key }, { owner: "Aland", kind: "offensive", proposes: "attack", foes: ["Borduria"], key: "offensive|borduria" });

  // Answered, the answer is the stance, and nothing is asked again.
  const go = fight({ ...asking, answers: [{ owner: "Aland", key: ask.key, choice: "attack" }] });
  assert.ok(go.flips.some((flip) => flip.to === "Aland"));
  assert.deepEqual(go.asks, []);
  assert.deepEqual(go.flips, fight({ land: ["Aland"] }).flips, "the war it fights in full");
  const stay = fight({ ...asking, answers: [{ owner: "Aland", key: ask.key, choice: "defend" }] });
  assert.equal(stay.flips.filter((flip) => flip.to === "Aland").length, 0);
  assert.deepEqual(stay.asks, []);
  // An answer for another war is no answer for this one.
  const other = fight({ ...asking, answers: [{ owner: "Aland", key: "offensive|cisland", choice: "attack" }] });
  assert.equal(other.asks.length, 1);
  // What its player told its staff stands, and is not asked about.
  const told = world.run(120, { players: ["Aland"], advised: asking, staff: createStaff({ players: ["Aland"], advised: asking, postureOf: (owner) => (owner === "Aland" ? "attack" : "") }), armySizeOf: () => 0 });
  assert.deepEqual(told.asks, []);
  assert.ok(told.flips.some((flip) => flip.to === "Aland"));
  assert.deepEqual(ADVISED_CHOICES.offensive, ["defend", "attack", "all-out"]);
});

test("where the player decides the large things, a call-up past the peacetime army waits for their word", () => {
  const table = [1];
  const kit0 = worldOf({ layout: ["AAAAAAB", "AAAAAAB"], legend, step: 0.5 });
  const under = (run) => run.troops.filter((troop) => !troop.gone && troop.owner === "Aland").length;
  // Aland's capital within reach of the enemy: its heart is at stake (staff.test.js, the same world).
  const fight = (advised) => {
    const kit = worldOf({ layout: ["AAAAAAB", "AAAAAAB"], legend, wars: atWar, step: 0.5, cities: [{ name: "Acity", lng: kit0.place(0, 5)[0], lat: kit0.place(0, 0)[1], population: 1e6, capital: true }] });
    kit.stand("Aland", 1, 0);
    kit.stand("Aland", 1, 1);
    kit.stand("Borduria", 0, 6, { mode: "defend" });
    const run = kit.begin({ players: ["Aland"], advised, armySizeOf: (owner) => (owner === "Aland" ? 10 : 2), musterOf: () => ({ table }), staff: createStaff({ players: ["Aland"], advised, command: (war, owner) => mobilise(war, owner) }) });
    for (let day = 0; day < 31; day += 1) run.step();
    return run;
  };
  assert.equal(under(fight({ land: ["Aland"] })), 15, "in full: past all it fields in peace, as a country nobody plays");
  const waiting = fight({ land: ["Aland"], ask: ["Aland"] });
  assert.equal(under(waiting), 10, "waiting: all it fields in peace, and no more");
  const asks = waiting.result().asks.filter((ask) => ask.kind === "callUpBeyond");
  assert.equal(asks.length, 1);
  assert.equal(asks[0].key, "callUpBeyond|borduria");
  const yes = fight({ land: ["Aland"], ask: ["Aland"], answers: [{ owner: "Aland", key: asks[0].key, choice: "yes" }] });
  assert.equal(under(yes), 15);
  assert.equal(yes.result().asks.filter((ask) => ask.kind === "callUpBeyond").length, 0);
  const no = fight({ land: ["Aland"], ask: ["Aland"], answers: [{ owner: "Aland", key: asks[0].key, choice: "no" }] });
  assert.equal(under(no), 10);
  assert.equal(no.result().asks.filter((ask) => ask.kind === "callUpBeyond").length, 0, "decided: not asked again");
});

test("what is asked is kept with a checkpoint of the run, and the run gone on with asks it once", () => {
  const { world } = strong();
  const advised = { land: ["Aland"], ask: ["Aland"] };
  const input = () => world.input({ players: ["Aland"], advised, staff: createStaff({ players: ["Aland"], advised }), armySizeOf: () => 0 });
  const whole = createForcesRun(input());
  let checkpoint = null;
  for (let day = 0; day < 30; day += 1) {
    if (day === 12) checkpoint = whole.checkpoint();
    whole.step();
  }
  const resumed = createForcesRun(input(), checkpoint);
  for (let day = 12; day < 30; day += 1) resumed.step();
  assert.equal(JSON.stringify(resumed.result()), JSON.stringify(whole.result()));
  assert.equal(resumed.result().asks.length, 1);
});

test("an advice reads the answers by country and by war", () => {
  const advice = createAdvice({ land: ["Aland"], ask: ["Aland"], answers: [{ owner: "Aland", key: "offensive|borduria", choice: "all-out" }] });
  assert.equal(advice.asks("aland"), true);
  assert.equal(advice.asks("Borduria"), false);
  const run = { wars: atWar, relations: { enemiesOf: () => ["borduria"] }, dateOf: () => "d3", day: 3 };
  assert.equal(advice.decided(run, "Aland", "offensive"), "all-out");
  assert.equal(advice.decided(run, "Aland", "callUpBeyond"), "");
  assert.deepEqual(run.asks, [{ owner: "Aland", kind: "callUpBeyond", key: "callUpBeyond|borduria", foes: ["Borduria"], date: "d3" }]);
  advice.decided(run, "Aland", "callUpBeyond");
  assert.equal(run.asks.length, 1);
});
