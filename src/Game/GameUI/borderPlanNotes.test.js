/*! Open Historia — War Room front plans. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { readGround } from "../../runtime/forces/report.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { ordersOf } from "./forcesRoomData.js";
import { advanceFrom, borderAt, borderSections, confirmBorder, drawFront, planBorder, positionAtFront, startsAtHome } from "./borderPlanOps.js";
import { blankPlan, borderBook, borderReceipt, issuedInk, issuedOrder, marchNotes, planForSelection, sameSelection, validSelection } from "./borderPlanNotes.js";

const player = "Aland", rival = "Borduria";
const game = { country: player, gameDate: "2016-01-05", startDate: "2016-01-01", round: 2 };
test("a partial order reports each skipped division once and ignores unselected armies", () => {
  const ground = { atlas: { regionAt: lng => lng }, holders: { holder: i => i === 1 ? player : "Neutralia" } };
  const mine = ["ready", "at-sea", "falling-back", "cut-off", "ready", "ready", "at-sea"].map((state, index) =>
    ({ owner: player, id: String(index), state, lng: index === 4 ? 2 : 1 }));
  const review = { units: ["0"], section: { country: rival } };
  const receipt = borderReceipt(review, mine.slice(0, -1).map(t => t.id), mine, ground);
  assert.deepEqual(receipt, { total: 6, accepted: 1, rows: [
    ["at sea", 1], ["falling back", 1], ["cut off", 1], ["Other countries", 1], ["no way was found", 1],
  ] });
  assert.equal(borderReceipt(review, ["0"], mine, ground), null);
  assert.equal(borderReceipt(review, [], mine, ground), null);
});

const library = () => {
  const rows = new Map();
  const storage = {
    getItem: key => rows.get(key),
    setItem: (key, value) => rows.set(key, value),
    removeItem: key => rows.delete(key),
  };
  return overrides => borderBook({ campaign: "first", player, game, storage, ...overrides });
};

test("each campaign, player and army has its own draft and reset, including across a rewind", () => {
  const open = library();
  const first = { ...blankPlan("north", ["a", "b"]), sectionId: rival };
  const second = { ...blankPlan("south", ["c"]), front: [[0, 0], [1, 0]], advances: [[[1, 0], [1, 3]]] };
  const book = open();
  book.write("north", first, game);
  book.write("south", second, game);
  assert.equal(open().read().armyId, "south");
  assert.deepEqual(open().read("south").advances, second.advances);
  assert.equal(open().read("north").sectionId, rival);
  for (const overrides of [
    { campaign: "another" }, { player: rival }, { campaign: "" },
    { game: { ...game, humanCountries: [player, rival] } },
    { game: { ...game, startDate: "1916-01-01" } },
    { game: { ...game, gameDate: "2016-01-04" } },
    { game: { ...game, round: 1 } },
  ]) assert.equal(open(overrides).read(), undefined);
  open().write("south", null, game);
  assert.equal(open().read().armyId, "north");
  assert.equal(open().read("south"), undefined);
});

test("a deliberate roster change keeps the line and uses the new selection without sending an order", () => {
  const book = library()();
  const draft = { ...blankPlan("north", ["a", "b"]), front: [[1, 0], [1, 1]], objective: [[3, 0], [3, 1]] };
  book.write("north", draft, game);
  book.write("", { ...blankPlan("", ["a"]), sectionId: rival }, game);
  const mine = [{ id: "a", army: "north" }, { id: "b", army: "new" }];
  assert.equal(validSelection(draft, mine), false);
  assert.equal(validSelection(blankPlan("north"), mine), false);
  assert.equal(validSelection(blankPlan("", ["missing"]), mine), false);
  assert.equal(validSelection(blankPlan(), mine), true);
  const next = planForSelection(book, "north", ["a"]);
  assert.equal(validSelection(next, mine), true);
  assert.deepEqual(next.objective, draft.objective);
  assert.deepEqual(next.front, draft.front);
  assert.deepEqual(next.ids, ["a"]);
  assert.equal(next.issued, null);
  assert.equal(sameSelection(next.ids, draft.ids), false);
  assert.equal(sameSelection(["b", "a"], draft.ids), true);
  assert.deepEqual(planForSelection(book, "new", ["b"]), blankPlan("new", ["b"]));
  assert.deepEqual(planForSelection(book, "", []), blankPlan());
  assert.deepEqual(book.read("north").ids, draft.ids);
});

test("clearing selected divisions preserves other routes, gaps and signed holds after reopening", () => {
  const open = library();
  const book = open();
  const signed = { ...blankPlan("north", ["a", "b", "c"]), sectionId: rival,
    issued: { id: "first", country: rival, issued: game.gameDate, shapeAt: rival,
      shape: "border", kind: "hold", onLine: [0, 2], breaks: [] } };
  book.write("north", { ...signed, ids: ["b"], issued: null, previous: signed, objective: [[1, 0], [1, 1]] }, game);
  book.write("south", { ...blankPlan("south", ["d"]), sectionId: rival }, game);
  book.release(["b"]);
  const held = open().read("north");
  assert.deepEqual(held.ids, ["a", "c"]);
  assert.deepEqual(held.issued.onLine, [0, 1]);
  assert.deepEqual(held.issued.breaks, [1]);
  assert.deepEqual(planForSelection(open(), "north", ["b"]), blankPlan("north", ["b"]));
  open().release(["a", "c"]);
  assert.equal(open().read("north"), undefined);
  assert.deepEqual(open().read("south").ids, ["d"]);
});

test("a malformed or unavailable notebook never erases a valid in-room sketch", () => {
  const book = library()({ storage: {
    getItem: () => "{broken",
    setItem: () => { throw new Error("storage full"); },
  } });
  assert.equal(book.read(), undefined);
  const good = { ...blankPlan("north", ["a"]), front: [[1, 1], [1, 2]] };
  book.write("north", good, game);
  for (const patch of [{ ids: [] }, { ids: ["a", "a"] }, { armyId: "another" },
    { objective: [[0, 0], [0, 100]] }, { advances: [good.front], objective: good.front }]) {
    book.write("north", { ...good, ...patch }, game);
    assert.deepEqual(book.read().front, good.front);
    assert.deepEqual(book.read().ids, good.ids);
  }
});

const frontOf = () => {
  const kit = worldOf({ layout: ["AABB", "AABB", "AABB"], legend: { A: player, B: rival }, wars: [war(player, rival)] });
  const ids = [0, 1, 2].map(row => kit.stand(player, row, 0, row === 1 ? { kind: "garrison" } : {}).id);
  const armyId = kit.army({ owner: player, units: ids }).id;
  kit.stand(player, 0, 1); // A free division outside this army.
  const world = { forces: kit.forces, wars: kit.wars };
  const ground = readGround(kit.input());
  const front = [kit.place(0, 1), kit.place(2, 1)];
  const objective = [kit.place(0, 3), kit.place(2, 3)];
  const section = drawFront({ ground, player, world, points: front });
  return { kit, front, input: { world, player, game, ground, section, armyId, picked: ids, objective } };
};

test("a mixed army sends only its reviewed mobile divisions, and never after their transfer", () => {
  const { kit, input } = frontOf();
  assert.equal(planBorder({ ...input, picked: [...input.picked, "missing"] }).reason, "selected");
  assert.equal(planBorder({ ...input, armyId: "other" }).reason, "selected");
  const plan = planBorder(input);
  assert.deepEqual(plan.units, [input.picked[0], input.picked[2]]);
  kit.army({ owner: player, units: [plan.units[0]] });
  assert.throws(() => confirmBorder(plan, { ...input.world, forces: kit.forces }, game), /stale/);
  assert.equal(kit.forces.orders.length, 0);
});

test("the same army can add an offensive line immediately after a hold is saved as compact rows", () => {
  const { input } = frontOf();
  const review = planBorder({ ...input, objective: [] });
  const hold = confirmBorder(review, input.world, game);
  assert.equal(hold.order.kind, "hold");
  const world = JSON.parse(JSON.stringify({
    ...input.world, forces: normalizeForces(hold.forces), polityOverrides: { [player]: { name: player } },
  }));
  assert.ok(Array.isArray(world.forces.formations[0]));
  const forces = normalizeForces(world.forces);
  const [active] = ordersOf(forces, player).standing;
  const next = planBorder({ ...input, world, picked: active.ids });
  assert.equal(next.ok, true);
  assert.deepEqual(next.units, review.units);
  assert.equal(world.forces.orders.length, 1);
  assert.equal(world.forces.orders[0].state, "standing");
  const fresh = { ...world, forces, polityOverrides: { [player]: { name: player, code: player } } };
  const advance = confirmBorder(next, fresh, game);
  assert.equal(advance.order.kind, "move");
  assert.deepEqual(advance.order.units, review.units);
  assert.equal(advance.forces.orders.find(item => item.id === hold.order.id).state, "stopped");
  for (const patch of [{ code: rival }, { aliases: ["renamed"] }]) {
    const changed = { ...fresh, polityOverrides: { [player]: { name: player, ...patch } } };
    const again = planBorder({ ...input, world, picked: active.ids });
    assert.throws(() => confirmBorder(again, changed, game), /stale/);
  }
});

test("a saved offensive line is a preview until confirmed once and follows only its live order", () => {
  const open = library();
  const { front, input } = frontOf();
  const { armyId, picked, objective, world } = input;
  const draft = { ...blankPlan(armyId, picked), front, objective };
  open().write(armyId, draft, game);
  const restored = open().read();
  assert.equal(issuedOrder(restored, []), null);
  const plan = planBorder({ ...input, objective: restored.objective });
  assert.equal(world.forces.orders.length, 0);
  const { forces, order } = confirmBorder(plan, world, game);
  assert.throws(() => confirmBorder(plan, world, game), /stale/);
  assert.equal(order.kind, "move");
  const { id, kind, shape, shapeAt, issued } = order;
  const mark = { id, kind, shape, shapeAt, issued, country: rival };
  open().write(armyId, { ...draft, ids: plan.units, issued: mark }, game);
  const saved = planForSelection(open(), armyId, [picked[0]]);
  assert.deepEqual(saved.ids, plan.units);
  const live = issuedOrder(saved, ordersOf(forces, player).standing);
  const ink = issuedInk(saved, live);
  assert.deepEqual(ink.objective, objective);
  assert.deepEqual(ink.section.lines, [front]);
  assert.deepEqual(ink.stations, plan.stations);
  assert.deepEqual(ink.arrows, order.arrows);
  const reduced = issuedOrder(saved, [{ ...live, state: "under-way", ids: [picked[2]] }]);
  assert.deepEqual(Object.keys(issuedInk(saved, reduced).stations), [picked[2]]);
  assert.equal(issuedOrder(saved, []), null);
  for (const patch of [{ state: "stopped" }, { id: "other" }, { ids: ["new"] }, { issued: "2016-01-02" }, { shapeAt: "elsewhere" }]) {
    assert.equal(issuedOrder(saved, [{ ...live, ...patch }]), null);
  }
  assert.equal(forces.orders.length, 1);
});

test("choosing a neighbour or redrawing a front sends only a hold for the mobile selection", () => {
  const { kit, input } = frontOf();
  const { ground, world, picked, objective } = input;
  const borders = borderSections(input);
  const automatic = borderAt(ground, borders, kit.place(1, 3));
  assert.equal(automatic.country, rival);
  assert.equal(borderAt(ground, borders, kit.place(0, 0)), null);
  assert.equal(borderAt(ground, borders, [-65, -65]), null);
  assert.equal(positionAtFront({ ...input, picked: [] }).reason, "selected");
  for (const section of [automatic, input.section]) {
    const position = positionAtFront({ ...input, section, advances: [objective], count: 1 });
    assert.equal(position.ok, true);
    assert.deepEqual(position.units, [picked[0], picked[2]]);
    assert.deepEqual(position.arrows, {});
    assert.deepEqual(position.objective, []);
    const { order, forces } = confirmBorder(position, world, game);
    assert.equal(order.kind, "hold");
    assert.equal(order.shape, section.manual ? "line" : "border");
    assert.deepEqual(order.units, position.units);
    const own = normalizeForces(forces).formations;
    for (const unit of own) assert.equal(unit.order, order.units.includes(unit.id) ? order.id : "");
    const live = ordersOf(normalizeForces(forces), player).standing[0];
    const draft = { ...blankPlan(input.armyId, live.ids), front: section.points ?? [] };
    const ink = issuedInk(draft, live, section);
    if (!section.manual) assert.deepEqual(ink.section.lines, automatic.lines);
    const origin = advanceFrom(ground, borders, section, objective);
    const proposal = planBorder({ ...input, section: origin, world: { ...world, forces }, picked: live.ids });
    assert.equal(proposal.ok, true);
    assert.equal(forces.orders.length, 1, "an offensive line is a preview until ordered");
    assert.equal(forces.orders[0].kind, "hold");
  }
});

test("one offensive tool separates a direct advance from an objective drawn in either direction", () => {
  const { input, front } = frontOf();
  const { ground, objective } = input;
  assert.equal(startsAtHome(ground, player, front[0]), true);
  for (const point of objective) assert.equal(startsAtHome(ground, player, point), false);
  const arrow = planBorder({ ...input, objective: [], advances: [[front[0], objective[0]]] });
  assert.equal(arrow.ok, true);
  assert.deepEqual(planBorder(input).arrows, planBorder({ ...input, objective: [...objective].reverse() }).arrows);
  assert.equal(input.world.forces.orders.length, 0);
});

test("an offensive line can choose its own hostile front without targeting a neutral country", () => {
  const { input } = frontOf();
  const { ground, objective } = input;
  const sections = borderSections(input);
  const target = advanceFrom(ground, sections, null, objective);
  assert.equal(target.country, rival);
  assert.ok(planBorder({ ...input, section: target }).ok);
  const friendly = borderSections({ ...input, world: { ...input.world, wars: [] } });
  assert.equal(advanceFrom(ground, friendly, null, objective), null);
  assert.equal(advanceFrom(ground, friendly, friendly[0], objective), null);
});

test("undoing an offensive preview can recover the exact signed hold across room reopens", () => {
  const open = library();
  const { input, front } = frontOf();
  const { world, armyId, objective } = input;
  const { order, forces } = confirmBorder(positionAtFront(input), world, game);
  const { id, kind, shape, shapeAt, issued } = order;
  const previous = { ...blankPlan(armyId, order.units), front, issued: { id, kind, shape, shapeAt, issued, country: "" } };
  open().write(armyId, { ...previous, objective, previous, issued: null }, game);
  const saved = open().read(armyId);
  assert.deepEqual(saved.objective, objective);
  assert.deepEqual(saved.previous, previous);
  const active = ordersOf(normalizeForces(forces), player).standing;
  assert.equal(issuedOrder(saved, active), null);
  assert.equal(issuedOrder(saved.previous, active)?.id, order.id);
  assert.equal(issuedOrder(saved.previous, []), null);
});

test("the signed sketch remembers disjoint stretches and an already occupied station without duplicating waypoints", () => {
  const units = ["a", "b", "c"];
  const stations = { a: [1, 0], b: [1, 1], c: [1, 50] };
  const section = { lines: [[stations.a, stations.b], [stations.c]] };
  const order = { id: "o1", ids: units, passed: { b: 1 }, arrows: {
    a: [[1, 0], [2, 0], [3, 0]], b: [[0, 1], [1, 1], [3, 1]], c: [[1, 50], [3, 50]],
  } };
  const issued = marchNotes({ units, stations, section }, order);
  assert.deepEqual(issued, { breaks: [2], onLine: [0, 2] });
  const ink = issuedInk({ ...blankPlan("", units), issued }, order, null);
  assert.deepEqual(ink.stations, stations);
  assert.deepEqual(ink.breaks, [2]);
  assert.deepEqual(ink.passed, { b: 1 });
  assert.deepEqual(ink.arrows, order.arrows);
});
