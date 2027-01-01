/*! Open Historia — joint orders review and authority. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { commandDesk, jointOrders } from "../../runtime/forces/chief.js";
import { readGround } from "../../runtime/forces/report.js";
import { setTypes } from "../../runtime/unitTypeSets.js";
import { chiefTalk, readTalk, withTalkLines } from "../../runtime/generalTalks.js";
import { confirmCommand, reviewChief, reviewCommand } from "./chiefOrders.js";
import { generalStatus, isJointCommand } from "./generalStatus.js";

const player = "Aland", foe = "Borduria";
const game = { country: player, gameDate: "2016-01-02", round: 3 };
const auto = { land: "auto", area: foe, sea: "auto", air: "auto" };
const make = (wars = [war(player, foe)]) => {
  const kit = worldOf({ layout: ["AABB", "AABB", "~~~~"], legend: { A: player, B: foe }, wars });
  const a = kit.stand(player, 0, 0), b = kit.stand(player, 1, 1);
  const ship = kit.fleet(player, 2, 0), wing = kit.wing(player, 0, 1);
  const read = () => ({
    world: { forces: kit.forces, wars: kit.wars, unitTypes: setTypes("missile-age") },
    game, ground: readGround(kit.input()), navies: true, aircraft: true, era: 3,
  });
  return { kit, a, b, ship, wing, read };
};
const keys = review => review.map(item => item.key);

test("one review, three branches, and only the checked orders are actually issued", () => {
  const { a, b, read } = make();
  const input = read();
  const before = JSON.stringify(input.world);
  const review = reviewCommand(input, { ...auto, picked: [a.id] });
  assert.deepEqual(keys(review), ["land-hold", "sea-patrol", "air-patrol"]);
  assert.equal(review[0].count, 1);
  const next = confirmCommand(review, ["land-hold", "air-patrol"], input.world, game);
  assert.equal(next.orders[0].kind, "hold");
  assert.deepEqual(next.orders[0].units, [a.id]);
  assert.equal(next.formations.find(unit => unit.id === b.id).order, "");
  assert.equal(next.wings[0].mission.kind, "patrol");
  assert.equal(next.wings[0].mission.by, "player");
  assert.equal(next.fleets[0].order, null);
  assert.equal(JSON.stringify(input.world), before);
  assert.throws(() => confirmCommand(review, keys(review), input.world, game), /stale/);
});

test("explicit advance, naval blockade and air support use the normal orders without altering wars", () => {
  const input = make().read();
  const review = reviewCommand(input, { area: foe, land: "advance", sea: "blockade", air: "support" });
  assert.deepEqual(keys(review), ["land-advance", "sea-blockade", "air-support"]);
  const next = confirmCommand(review, keys(review), input.world, game);
  assert.equal(next.orders[0].shape, "border");
  assert.ok(Object.keys(next.orders[0].arrows).length);
  assert.equal(next.fleets[0].order.against, foe);
  assert.equal(next.wings[0].mission.kind, "support");
  assert.deepEqual(input.world.wars, [war(player, foe)]);
});

test("neutral borders and ceasefires permit defence but no offensive mission", () => {
  for (const wars of [[], [war(player, foe, { status: "ceasefire" })]]) {
    const input = make(wars).read();
    for (const sea of ["attack", "blockade"]) {
      assert.deepEqual(reviewCommand(input, { area: foe, land: "advance", sea, air: "interdict" }), []);
    }
    assert.ok(reviewCommand(input, auto).length);
    assert.deepEqual(keys(reviewCommand(input, { ...auto, area: "" })), ["land-dig", "sea-patrol", "air-patrol"]);
  }
});

test("available troops never include another country, a player order, passengers or occupied ships and wings", () => {
  const { kit, a, b, ship, wing, read } = make();
  kit.stand(foe, 0, 3);
  kit.fleet(foe, 2, 3);
  kit.wing(foe, 1, 3);
  kit.order({ owner: player, by: "player", kind: "dig", units: [a.id] });
  kit.wing(player, 1, 1, { mission: { kind: "grounded" } });
  kit.wing(player, 1, 1, { rebase: kit.place(0, 0) });
  kit.fleet(player, 2, 1, { kind: "transport", order: { kind: "transport", landing: kit.id(0, 3), carry: [b.id] } });
  kit.fleet(player, 2, 0, { order: { kind: "port" } });
  const input = read(), desk = commandDesk(input);
  assert.deepEqual(desk.land, []);
  assert.deepEqual(desk.sea.map(unit => unit.id), [ship.id]);
  assert.deepEqual(desk.air.map(unit => unit.id), [wing.id]);
  assert.deepEqual(keys(reviewCommand(input, auto)), ["sea-escort", "air-patrol"]);
  assert.deepEqual(reviewCommand({ ...input, navies: false, aircraft: false }, auto), []);
});

test("air assignments use a carrier's position, readiness, weapons and range", () => {
  const { kit, read } = make();
  const carrier = kit.fleet(player, 2, 1, { kind: "carrier" });
  const close = kit.wing(player, 0, 0, { deck: carrier.id, base: [-60, 0] });
  kit.wing(player, 0, 0, { ready: 5 });
  kit.wing(player, 0, 0, { base: [-60, 0] });
  kit.wing(player, 0, 0, { kind: "transport" });
  const rows = jointOrders(commandDesk(read()), { ...auto, land: "off", sea: "off", air: "patrol" });
  const sent = rows.flatMap(entry => entry.ids);
  assert.ok(sent.includes(close.id));
  assert.equal(sent.length, 2);
});

test("a stale date, front, army or newly occupied wing cancels the entire review", () => {
  const { kit, a, read } = make();
  const { world } = read();
  const check = (changed, actor = game) => {
    const review = reviewCommand({ ...read(), world }, auto);
    assert.throws(() => confirmCommand(review, keys(review), changed, actor), /stale/);
    assert.equal(world.forces.fleets[0].order, null);
  };
  check(world, { ...game, gameDate: "2016-01-03" });
  check(world, { ...game, country: foe });
  check(world, { ...game, humanCountries: [player] });
  check({ ...world, wars: [] });
  check({ ...world, forces: { ...world.forces, wings: world.forces.wings.map(wing => ({ ...wing, mission: { kind: "grounded" } })) } });
  kit.order({ owner: player, kind: "dig", units: [a.id] });
  check(read().world);
});

test("the general reports joint readiness without naming or counting enemy assets", () => {
  const { kit, a } = make();
  const army = kit.army({ owner: player, units: [a.id] });
  kit.fleet(foe, 2, 3);
  kit.wing(foe, 0, 3);
  kit.wing(player, 0, 0, { ready: 50, mission: { kind: "grounded" } });
  assert.equal(isJointCommand(" /ORDERS "), true);
  assert.equal(isJointCommand("/orders and other instructions"), false);
  const report = generalStatus({ text: "/status", armyId: army.id, player, forces: kit.forces }, key => key);
  assert.match(report.say, /Fleets 1 · Orders 0/);
  assert.match(report.say, /Wings 2 · Orders 1 · Readiness 75%/);
  assert.deepEqual(report.ops, []);
});

test("two directives to separate units can be reviewed and confirmed independently", () => {
  const { a, b, read } = make();
  const input = read();
  const directives = [a, b].map(unit => ({ land: "dig", sea: "off", air: "off", picked: [unit.id] }));
  const { review, missing } = reviewChief(input, directives);
  assert.deepEqual(missing, []);
  assert.equal(review.length, 2);
  assert.notEqual(review[0].key, review[1].key);
  directives[1].picked.push(a.id);
  const next = confirmCommand(review, [review[1].key], input.world, game);
  assert.deepEqual(next.orders[0].units, [b.id]);
  assert.throws(() => reviewChief(input, directives), /overlap/);
});

test("an unavailable service cannot silently disappear from an instruction for all branches", () => {
  const { read, ship } = make();
  const { review, missing } = reviewChief({ ...read(), aircraft: false }, [{ ...auto, ships: [ship.id] }]);
  assert.deepEqual(keys(review), ["land-hold", "sea-patrol"]);
  assert.deepEqual(missing, [{ branch: "air", kind: "auto", area: foe }]);
});

test("staff correspondence survives disbanding the last army and stays with the right country", () => {
  const key = chiefTalk(game.country);
  const before = withTalkLines({}, key, [{ who: "commander", text: "Fleet to port" }]);
  const after = withTalkLines(before, "a1", [{ who: "general", text: "Done" }], { armies: [] });
  assert.equal(readTalk({ world: { generalTalks: after }, armyId: key })[0].text, "Fleet to port");
  assert.deepEqual(readTalk({ world: { generalTalks: after }, armyId: chiefTalk(foe) }), []);
  assert.equal(after.a1, undefined);
});
