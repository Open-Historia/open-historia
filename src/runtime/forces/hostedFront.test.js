import test from "node:test";
import assert from "node:assert/strict";
import { defenceAccess } from "../alliances.js";
import { borderAt, borderSections, confirmBorder, drawFront, planBorder, startsAtHome } from "../../Game/GameUI/borderPlanOps.js";
import { borderRelations } from "./activeFighting.js";
import { normalizeForces } from "./state.js";
import { readGround } from "./report.js";
import { worldOf, war } from "./testKit.js";

const player = "Aland", host = "Borduria", target = "Cisland";
const legend = { A: player, H: host, T: target, N: "Neutralia" };
const game = { country: player, gameDate: "2016-01-01" };
const subject = { puppet: host, overlord: player, kind: "satellite", status: "active" };
const treaty = { parties: [player, host], type: "alliance", status: "active" };
const passage = { ...treaty, type: "military_access", grantor: host, grantee: player };
const together = war([player, host], target);

const fixture = (diplomacy = {}, layout = ["AAHHTT", "AAHHTT"]) => {
  const { wars = [war(player, target)] } = diplomacy;
  const kit = worldOf({ layout, wars, legend, access: defenceAccess(diplomacy), players: [player, host] });
  const a = kit.stand(player, 0, 1);
  const b = kit.stand(player, 1, 2);
  const friend = kit.stand(host, 0, 2);
  const ground = { ...readGround(kit.input()), access: kit.input().access };
  const world = { ...diplomacy, forces: kit.forces, wars };
  const relations = borderRelations(world, ground);
  const args = { ground, world, player, game, relations, picked: [a.id, b.id] };
  const p = kit.place;
  const sections = borderSections(args);
  const section = borderAt(ground, sections, p(0, 4));
  return { kit, p, a, b, friend, args, sections, section };
};

test("a shared enemy beyond an ally is selectable and can be approached from both sides of the home border", () => {
  const { args, section, kit, friend, p } = fixture({ wars: [together] });
  assert.equal(section?.country, target);
  assert.equal(section.enemy, true);
  assert.equal(startsAtHome(args.ground, player, p(0, 2), args.relations), true);
  const hold = planBorder({ ...args, section });
  assert.equal(hold.ok, true, hold.reason);
  assert.equal(hold.units.length, 2);
  assert.ok(Object.values(hold.slots).every(point => args.ground.ground.holderAt(...point, args.ground.atlas.regionAt(...point)) === host));
  const plan = planBorder({ ...args, section, countrywide: true });
  assert.equal(plan.ok, true, plan.reason);
  const result = confirmBorder(plan, args.world, game);
  assert.deepEqual(new Set(result.order.units), new Set(args.picked));
  assert.equal(result.order.kind, "take");
  assert.equal(result.order.target, target);
  kit.forces = result.forces;
  const first = kit.run(1);
  assert.equal(first.order(result.order.id).state, "under-way");
  assert.equal(first.at(friend.id).order, "");
  const later = kit.run(12);
  assert.ok(args.picked.some(id => later.at(id).lng > p(0, 3)[0]), "advance crosses the host");
  assert.ok(!later.incursions?.some(row => row.on === host));
});

test("hand-drawn fronts, arrows and objectives can start on controlled subjects and authorised allies", () => {
  for (const diplomacy of [
    { wars: [together] }, { puppets: [subject] },
    { puppets: [{ ...subject, kind: "protectorate" }] },
    { agreements: [treaty, passage] },
    { agreements: [passage], institutions: { byId: { union: {
      id: "union", kind: "security_alliance", status: "active", members: [{ polity: player }, { polity: host }],
    } } } },
  ]) {
    const { args, section, p } = fixture(diplomacy);
    assert.equal(section?.country, target);
    const line = drawFront({ ...args, points: [p(0, 3), p(1, 3)] });
    assert.ok(line);
    for (const order of [{}, { arrow: [p(0, 3), p(0, 4)] }, { objective: [p(0, 4), p(1, 4)] }]) {
      const plan = planBorder({ ...args, section: line, ...order });
      assert.equal(plan.ok, true, plan.reason);
      assert.equal(confirmBorder(plan, args.world, game).order.units.length, 2);
    }
    const take = planBorder({ ...args, section, countrywide: true });
    assert.equal(take.ok, true, take.reason);
    assert.equal(confirmBorder(take, args.world, game).order.target, target);
  }
});

test("passage alone, a guarantee, another war, and the reverse direction grant no attack front", () => {
  for (const diplomacy of [
    {}, { agreements: [passage] }, { agreements: [treaty] },
    { agreements: [{ ...treaty, type: "guarantee" }, passage] },
    { agreements: [treaty, { ...passage, grantee: host, grantor: player }] },
    { agreements: [treaty, { ...passage, status: "suspended" }] },
    { agreements: [treaty, { ...passage, parties: ["Other", player] }] },
    { puppets: [{ ...subject, kind: "client" }] }, { puppets: [{ ...subject, status: "released" }] },
    { puppets: [{ ...subject, puppet: player, overlord: host }] },
    { wars: [war(player, target), war([player, host], "Fourth country")] },
    { puppets: [subject], wars: [war(player, [host, target])] },
  ]) {
    const { args, section, p } = fixture(diplomacy);
    assert.equal(section, null, JSON.stringify(diplomacy));
    const line = drawFront({ ...args, points: [p(0, 3), p(1, 3)] });
    if (line) assert.equal(planBorder({ ...args, section: line, arrow: [p(0, 3), p(0, 4)] }).ok, false);
  }
});

test("revoked host rights invalidate the review, and a neutral gap never teleports a home division", () => {
  const { args, section } = fixture({ puppets: [subject] });
  const plan = planBorder({ ...args, section, countrywide: true });
  assert.equal(plan.ok, true, plan.reason);
  assert.throws(() => confirmBorder(plan, { ...args.world, puppets: [] }, game), /stale/);
  const gap = fixture({ wars: [together] }, ["ANHHTT", "ANHHTT"]);
  const isolated = planBorder({ ...gap.args, section: gap.section, countrywide: true });
  assert.equal(isolated.ok, true, isolated.reason);
  assert.deepEqual(isolated.units, [gap.b.id]);
});

test("the commander's rehearsal preserves both passage and the right to open a front", async () => {
  const { copyOf } = await import("./planner.js");
  for (const [diplomacy, expected] of [
    [{ agreements: [passage] }, false], [{ agreements: [passage, treaty] }, true], [{ puppets: [subject] }, true],
  ]) {
    const { kit } = fixture(diplomacy);
    const run = kit.begin();
    const copy = copyOf(run, new Map([player, host, target].map(name => [name.toLowerCase(), name])));
    for (const { relations } of [run, copy]) {
      assert.equal(relations.feeds(player, host), true);
      assert.equal(relations.mayStage(player, host, target), expected);
      assert.equal(relations.mayStage(player, host.toLowerCase(), target), expected);
      assert.equal(relations.mayStage(host, player, target), false);
    }
  }
});

test("losing either part of a host grant stops a saved foreign front before the next march", () => {
  for (const agreements of [[treaty], [passage], []]) {
    for (const kind of ["automatic", "manual", "arrow", "country"]) {
      const { args, section, kit, p } = fixture({ agreements: [treaty, passage] });
      const line = drawFront({ ...args, points: [p(0, 3), p(1, 3)] });
      const plan = planBorder({ ...args,
        section: ["manual", "arrow"].includes(kind) ? line : section,
        ...(kind === "arrow" && { arrow: [p(0, 3), p(0, 4)] }),
        countrywide: kind === "country",
      });
      assert.equal(plan.ok, true, kind);
      const { forces, order } = confirmBorder(plan, args.world, game);
      kit.forces = JSON.parse(JSON.stringify(forces));
      const after = kit.run(1, { access: defenceAccess({ agreements }) });
      assert.equal(after.order(order.id).state, "stopped", kind);
      for (const id of order.units) {
        assert.notEqual(after.at(id).mode, "conquer", kind);
        assert.equal(after.at(id).order, "", kind);
      }
      assert.equal(after.holder(0, 4), target);
      assert.deepEqual(after.incursions, []);
    }
  }
});

test("reaching a rally point does not extend an expired grant, crossing the border does complete that leg", () => {
  for (const crossed of [false, true]) {
    const { args, section, kit, p } = fixture({ agreements: [treaty, passage] });
    const plan = planBorder({ ...args, section, arrow: [p(0, 3), p(0, 4)] });
    const { forces, order } = confirmBorder(plan, args.world, game);
    const saved = normalizeForces(JSON.parse(JSON.stringify(forces)));
    const moving = saved.orders.find(o => o.id === order.id);
    moving.passed = {};
    for (const troop of saved.formations) {
      if (!moving.arrows[troop.id]) continue;
      [troop.lng, troop.lat] = p(0, crossed ? 4 : 3);
      moving.passed[troop.id] = 1;
    }
    assert.deepEqual(Object.keys(moving.passed), order.units);
    kit.forces = saved;
    for (const agreements of [[passage], []]) {
      const after = kit.run(1, { access: defenceAccess({ agreements }) });
      assert.equal(after.order(order.id).state === "stopped", !crossed, JSON.stringify(agreements));
      assert.deepEqual(after.incursions, []);
    }
  }
});
