/*! Open Historia — a government's private reports and public record. */
import assert from "node:assert/strict";
import test from "node:test";
import { viewerAudience, SIMULATION_AUDIENCE } from "./audience.js";
import { buildPromptContext, readableEventHistory } from "./promptContext.js";
import { buildLookupContext, executeLookup } from "./lookupTools.js";

const event = (id, title, audience) => ({
  id: "clock-action-" + id, title, date: "2016-01-02", description: title + " report", kind: "player",
  playerRelated: true, source: "clock", impacts: { actionIds: [id] }, concerns: ["Portugal"], ...(audience && { audience }),
});
const events = [
  event("course", "Courses open"), event("cabinet", "Cabinet only", ["Portugal"]), event("other", "Other secret", ["Spain"]),
];
const actions = ["course", "cabinet", "other"].map(id =>
  ({ id, kind: "action", text: "Instruction " + id, title: "Instruction " + id, status: "resolved" }));
const bundle = { events, actions, game: { country: "Portugal", gameDate: "2016-01-02" }, chats: [], world: {
  projects: [{ id: "hospital", name: "Restricted project", ownerCode: "Portugal", status: "active", secrecy: "restricted" }],
} };
const describe = async (taskKey, chatVisibleTo = "") => JSON.stringify(await buildPromptContext(bundle, {
  taskKey, chatVisibleTo, conversation: true, regionCatalog: [{ id: "a", name: "A", owner: "Portugal" }],
  requiredKeys: ["recentEvents", "campaignHistory", "allActions", "projectsSummary"],
}));

test("the advisor sees its own reports. Foreign leaders and a group never receive the private text or raw order", async () => {
  const advice = await describe("advisor");
  assert.match(advice, /Cabinet only/);
  assert.match(advice, /Courses open/);
  assert.doesNotMatch(advice, /Other secret|Instruction other/);
  const partner = await describe("leader", "Spain");
  assert.match(partner, /Courses open/);
  assert.match(partner, /Other secret/);
  assert.doesNotMatch(partner, /Cabinet only|Instruction|Restricted project/);
  for (const key of ["chatActions", "leader", "eventConsolidator"]) {
    const history = await describe(key);
    assert.match(history, /Courses open/);
    assert.doesNotMatch(history, /Cabinet only|Other secret|Instruction|Restricted project/);
  }
  assert.equal(bundle.events.length, 3);
  assert.equal(bundle.actions.length, 3);
  const publicLog = readableEventHistory(bundle, "", { publicHistory: true });
  assert.deepEqual(publicLog.events, [events[0]]);
  assert.deepEqual(publicLog.actions, []);
});

test("older event lookups obey the same audience rule, including a change of government", () => {
  const visible = audience => executeLookup(buildLookupContext({ events, audience }), "recent_events", {}).events.map(e => e.title);
  assert.deepEqual(visible(viewerAudience("Portugal")), ["Courses open", "Cabinet only"]);
  assert.deepEqual(visible(viewerAudience("Spain")), ["Courses open", "Other secret"]);
  assert.deepEqual(visible(viewerAudience(["Portugal", "Spain"])), ["Courses open"]);
  assert.deepEqual(visible(viewerAudience([])), ["Courses open"]);
  assert.deepEqual(visible(SIMULATION_AUDIENCE), events.map(e => e.title));
});
