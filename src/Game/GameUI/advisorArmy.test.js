/*! Open Historia — in-memory tests, no model or save required. */
import assert from "node:assert/strict";
import test from "node:test";
import { withOrder, withFormations, emptyForces, normalizeForces } from "../../runtime/forces/state.js";
import { parseAdvisorReply } from "./advisorReply.js";
import { commanderLeads, withAutopilotOp } from "../AI/advisorAutopilot.js";
import { armyReview, applyReviewedArmy, reviewedArmyPatch } from "./advisorArmyOps.js";
import { completeAdvisorActionReply } from "./advisorActionCompleteness.js";
import { ADVISOR_ARMY_DIRECTIVE } from "../AI/advisorArmyDirective.js";

const game = { country: "Aland", round: 3, gameDate: "2016-01-03" };
const fixture = () => {
    const [forces] = withFormations(emptyForces(), [
        { owner: "Borduria", name: "Foreign", kind: "infantry", lng: 1, lat: 1 },
        { owner: "Aland", name: "Red", kind: "infantry", lng: 1, lat: 1 },
        { owner: "Aland", name: "Green", kind: "armor", lng: 1, lat: 1 },
        { owner: "Aland", name: "Blue", kind: "infantry", lng: 1, lat: 1 },
    ]);
    return { forces, unrelated: "preserve" };
};
const organize = { op: "organize", name: "Учебная", kind: "infantry", count: 2 };
const cmd = (world, draft, limits) => applyReviewedArmy(world, game, armyReview(world, game, draft, limits).preview, limits);
const block = rows => "```armydraft\n" + JSON.stringify(rows) + "\n```";
const army = "Учебная";

test("the literal prompt example is a valid proposal; no repair request or other action", async () => {
    const card = ADVISOR_ARMY_DIRECTIVE.slice(ADVISOR_ARMY_DIRECTIVE.lastIndexOf("\n```armydraft\n"));
    assert.equal(parseAdvisorReply(card).armyDrafts[0].op, "organize");
    const reply = "Можно.\n" + block([organize]);
    const result = parseAdvisorReply(reply);
    assert.deepEqual(result.armyDrafts, [organize]);
    assert.equal(result.text, "Можно.");
    assert.equal(result.actionsProposal, null);
    assert.equal(parseAdvisorReply(reply, { streaming: true }).armyDrafts, undefined);
    const review = await completeAdvisorActionReply({ reply, canPropose: true, check: () => assert.fail("extra model call") });
    assert.equal(review.status, "skipped");
});
test("no card for ambiguities, duplicate batches, incomplete data or extra command fields", () => {
    const ok = block([organize]);
    for (const payload of [ok + "\n" + ok, block([organize, organize]), ok.slice(0, -3), block([]),
        block([{ ...organize, count: "3" }]), block([{ ...organize, ids: ["f1"] }]), block([{ ...organize, count: 0 }]),
        block([{ ...organize, owner: "Borduria" }]), block([{ op: "erase" }]), block([{ op: "mode", army, mode: "bogus" }])]) {
        const parsed = parseAdvisorReply(payload);
        assert.equal(parsed.armyProblem, true, payload);
        assert.equal(parsed.armyDrafts, undefined);
        assert.ok(!parsed.text.includes("armydraft"));
    }
    const mixed = parseAdvisorReply(ok + '\n```actions\n[{"op":"add","name":"wrong"}]\n```\n```carryout\n[{"op":"add"}]\n```');
    assert.equal(mixed.armyProblem, true);
    assert.equal(mixed.armyDrafts, undefined);
    assert.equal(mixed.carryOut, null);
    assert.equal(mixed.actionsProposal, null);
});
test("preview is read-only and the confirmed group uses only eligible units", () => {
    const w = fixture();
    const snapshot = structuredClone(w);
    const { preview } = armyReview(w, game, organize);
    assert.deepEqual(w, snapshot);
    assert.deepEqual(preview.names, ["Red", "Blue"]);
    const done = applyReviewedArmy({ ...w, unrelated: "newer" }, game, preview);
    assert.equal(done.unrelated, "newer");
    assert.equal(done.forces.armies.length, 1);
    assert.equal(done.forces.armies[0].name, army);
    assert.deepEqual(done.forces.formations.filter(row => row.army).map(f => f.name), ["Red", "Blue"]);
    assert.throws(() => applyReviewedArmy(done, game, preview));
    assert.deepEqual(w, snapshot);
});
test("a confirmed army order takes back only land command and requires the same delegation as the preview", () => {
    const led = withAutopilotOp(game, { war: true }, game.country);
    const world = cmd(fixture(), organize);
    const hold = { op: "hold", army };
    for (const draft of [hold, { op: "mode", army, mode: "defend" }, { op: "release", army }]) {
        const before = draft.op === "release" ? cmd(world, hold) : world;
        const preview = armyReview(before, led, draft).preview;
        assert.equal(preview.takesCommand, true);
        assert.throws(() => reviewedArmyPatch(before, game, preview), /Review it again/);
        const patch = reviewedArmyPatch(before, led, preview);
        assert.deepEqual(commanderLeads(patch.game), { army: false, navy: true, air: true });
        assert.deepEqual(commanderLeads(led), { army: true, navy: true, air: true });
        assert.equal(patch.world.unrelated, "preserve");
    }
    for (const draft of [{ op: "general", army, general: "Smith" }, { op: "reinforce", army, count: 1 }]) {
        const preview = armyReview(world, led, draft).preview;
        assert.equal(preview.takesCommand, false);
        assert.equal(reviewedArmyPatch(world, led, preview).game, undefined);
    }
});
test("formation and army naming, reinforcement, general, mode, hold, release and disband use native operations", () => {
    let w = cmd(fixture(), organize);
    w = cmd(w, { op: "renameUnit", unit: "Red", name: "Amber" });
    assert.equal(w.forces.formations[1].name, "Amber");
    w = cmd(w, { op: "reinforce", army, count: 1 });
    w = cmd(w, { op: "general", army, general: "Smith" });
    assert.equal(w.forces.armies[0].general, "Smith");
    w = cmd(w, { op: "mode", army, mode: "station" });
    assert.ok(w.forces.formations.slice(1).every(row => row.mode === "station"));
    w = cmd(w, { op: "hold", army });
    assert.equal(w.forces.orders.length, 1);
    assert.equal(w.forces.orders[0].kind, "hold");
    assert.ok(w.forces.formations.slice(1).every(row => row.order));
    assert.ok(!w.forces.formations[0].order);
    const release = armyReview(w, game, { op: "release", army }).preview;
    assert.equal(release.replacedOrders, 3);
    w = applyReviewedArmy(w, game, release);
    assert.ok(w.forces.formations.every(row => !row.order));
    assert.throws(() => cmd(w, { op: "release", army }));
    w = cmd(w, { op: "rename", army, name: "Changed" });
    assert.equal(w.forces.armies[0].name, "Changed");
    w = cmd(w, { op: "disperse", army: "Changed" });
    assert.equal(w.forces.armies.length, 0);
    assert.equal(w.forces.formations.length, 4);
    assert.ok(w.forces.formations.every(row => !row.army));
});
test("unknown, foreign and ambiguous names, stale previews and other seats fail closed", () => {
    const w = fixture();
    const { preview } = armyReview(w, game, organize);
    for (const override of [{ round: 5 }, { country: "Borduria" }, { gameDate: "2016-02-02" },
        { playerControl: { revision: 1 } }, { humanCountries: ["Aland"] }])
        assert.throws(() => applyReviewedArmy(w, { ...game, ...override }, preview));
    assert.throws(() => applyReviewedArmy({ ...w, activeInteractive: {} }, game, preview));
    assert.throws(() => cmd(w, { op: "renameUnit", unit: "Foreign", name: "Test" }));
    assert.throws(() => cmd(w, { op: "general", army, general: "Test" }));
    assert.throws(() => cmd(w, { ...organize, count: 3 }));
    const changed = structuredClone(w);
    changed.forces.formations[1].strength = 12;
    assert.throws(() => applyReviewedArmy(changed, game, preview));
    const ambiguous = structuredClone(w);
    ambiguous.forces.formations[1].name = "blue";
    assert.throws(() => cmd(ambiguous, { op: "renameUnit", unit: "Blue", name: "Test" }));
    const busy = cmd(cmd(cmd(fixture(), organize), { op: "hold", army }), { op: "disperse", army });
    assert.throws(() => cmd(busy, organize));
});
test("call-up is pending, bounded by the reserve, and cannot be silently reduced", () => {
    const limits = { fieldable: 10, reserve: 7, men: Infinity, era: 2 };
    const draft = { op: "callup", count: 2 };
    const w = fixture();
    const result = cmd(w, draft, limits);
    assert.equal(result.forces.callups[0].want, 2);
    assert.equal(normalizeForces(result.forces).formations.length, 4);
    assert.throws(() => cmd(w, draft, { ...limits, reserve: 1 }));
    assert.throws(() => cmd(w, draft, { ...limits, fieldable: 4 }));
    assert.throws(() => cmd(w, { ...draft, unitType: "Unknown" }, limits));
    assert.throws(() => applyReviewedArmy(result, game, armyReview(w, game, draft, limits).preview, limits));
});

test("a border suggestion opens a draft for this campaign, never an executable order", async t => {
    const { requestBorderReview, onBorderReview } = await import("./borderReview.js");
    const { isExactCountryName } = await import("../../runtime/countrySearch.js");
    const proposal = { op: "border", country: "Испания", count: 4 };
    assert.deepEqual(parseAdvisorReply(block([proposal])).armyDrafts, [proposal]);
    for (const extra of [{ coords: [[1, 2]] }, { arrow: [] }, { count: -1 }, { units: ["f1"] }, { country: " " }]) {
        assert.equal(parseAdvisorReply(block([{ ...proposal, ...extra }])).armyProblem, true);
    }
    const suggestions = [];
    const release = onBorderReview(review => { suggestions.push(review); return true; });
    t.after(release);
    assert.equal(requestBorderReview(proposal, game, "one"), true);
    assert.equal(isExactCountryName(suggestions[0].country, "Spain"), true);
    assert.equal(isExactCountryName("西班牙", "Spain"), true);
    assert.equal(isExactCountryName("Spa", "Spain"), false);
    assert.deepEqual(suggestions[0], { country: "Испания", count: 4, round: 3, player: "Aland", campaign: "one" });
    assert.equal(requestBorderReview(proposal, { ...game, humanCountries: ["Aland"] }, "one"), false);
    assert.throws(() => armyReview(fixture(), game, proposal));
    release();
    assert.equal(requestBorderReview(proposal, game, "one"), false);
    assert.equal(suggestions.length, 1);
});

test("reviewed reinforcements follow the approved army order unless it changes or fighting ends", () => {
    const world = cmd(fixture(), organize);
    const [forces, order] = withOrder(world.forces, {
        owner: game.country, army: world.forces.armies[0].id, kind: "attack", target: "Borduria",
    });
    const war = { sideA: [game.country], sideB: ["Borduria"], status: "active" };
    const active = { ...world, forces, wars: [war] };
    const draft = { op: "reinforce", army, count: 1 };
    const { preview } = armyReview(active, game, draft);
    const incoming = w => w.forces.formations.find(row => row.name === "Green");
    assert.equal(incoming(applyReviewedArmy(active, game, preview)).order, order.id);
    assert.throws(() => applyReviewedArmy(cmd(active, { op: "hold", army }), game, preview));
    const peace = { ...active, wars: [{ ...war, status: "ceasefire" }] };
    assert.throws(() => applyReviewedArmy(peace, game, preview));
    assert.equal(incoming(cmd(peace, draft)).order, "");
    assert.equal(incoming(world).order, "");
});
