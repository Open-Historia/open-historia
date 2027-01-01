import assert from "node:assert/strict";
import test from "node:test";
import { advisorDeploymentStatus, filterAdvisorDeployments } from "./advisorBlocks.js";
import { parseAdvisorReply } from "./advisorReply.js";

const wing = { name: "Exercise", type: "air", strength: 90, composition: "Demonstration", lat: 10, lng: 20 };
const reply = entries => "```deploy\n" + JSON.stringify(entries) + "\n```";

test("Deployment buttons wait for the full reply and reject unsupported types and unsafe coordinates", () => {
  assert.equal(parseAdvisorReply(reply([wing]), { streaming: true }).deployments, null);
  assert.equal(parseAdvisorReply(reply([wing]), { allowedUnitTypes: ["naval"] }).deployments, null);
  assert.equal(parseAdvisorReply(reply([wing]), { canPlaceDeployments: false }).deployments, null);
  for (const change of [
    { type: "infantry" }, { type: "armor" }, { type: "naval" }, { type: "artillery" }, { type: "garrison" },
    { type: ["air"] }, { name: 7 }, { name: "X".repeat(81) }, { composition: "X".repeat(201) },
    { lng: 181 }, { lng: -181 }, { lat: 91 }, { lat: -91 }, { lng: null }, { lng: [] }, { lat: false }, { lat: "2" },
    { lat: 0, lng: 0 }, { strength: null }, { strength: 0 }, { strength: -1 }, { strength: 101 }, { strength: "50" },
    { unitId: "existing" }, { ownerCode: "somebody else" }, { op: "move" },
  ]) {
    const result = parseAdvisorReply(reply([{ ...wing, ...change }]));
    assert.equal(result.deployments, null);
    assert.equal(result.deployProblems.length, 1);
  }
  assert.deepEqual(filterAdvisorDeployments([{ ...wing, lng: Infinity }, { ...wing, strength: NaN }]), []);
  const accepted = parseAdvisorReply(reply([{ ...wing, lat: -90, lng: 180, strength: 1 }, { ...wing, lat: 90, lng: -180, strength: 100 }]));
  assert.equal(accepted.deployments.length, 2);
});

test("Tighter validation never moves a saved deployment index to another wing", () => {
  const parsed = parseAdvisorReply(reply([{ ...wing, type: "naval" }, { ...wing, lat: 200 }, { ...wing, lng: null }, wing]));
  assert.deepEqual(parsed.deployments, [{ ...wing, index: 2 }]);
});

test("A receipt follows exact identities and cannot report placement after cancellation or enable a duplicate request", () => {
  const receipt = { unitId: "u", orderId: "o" };
  const unit = { ...wing, id: "u", status: "pending" };
  const order = { id: "o", unitRevert: { unitId: "u", remove: true }, status: "planned" };
  const status = options => advisorDeploymentStatus({ receipt, units: [unit], actions: [order], ...options });
  assert.equal(status(), "pending");
  assert.equal(status({ receipt: undefined }), "draft");
  assert.equal(status({ receipt: undefined, placed: true }), "submitted");
  assert.equal(status({ receipt: { ...receipt, withdrawn: true } }), "withdrawn");
  assert.equal(status({ actions: [], units: [] }), "inactive");
  assert.equal(status({ units: [{ ...unit, id: "same-name" }] }), "inactive");
  assert.equal(status({ units: [{ ...unit, status: "idle" }], actions: [] }), "active");
  assert.equal(status({ actions: [{ ...order, status: "resolved" }] }), "submitted");
  assert.equal(status({ actions: [{ ...order, id: "another" }] }), "submitted");
  assert.equal(status({ actions: [{ ...order, unitRevert: { unitId: "other", remove: true } }] }), "submitted");
});
