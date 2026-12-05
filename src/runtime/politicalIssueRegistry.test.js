import test from "node:test";
import assert from "node:assert/strict";
import { canonicalPoliticalIssueKey, politicalIssueEntries, politicalIssuePrompt } from "./politicalIssueRegistry.js";
import { advancePoliticalPressureState, normalizePoliticalPressureState } from "./politicalPressure.js";
import { normalizePoliticalActorRecord } from "./politicalActors.js";
import { advancePoliticalResponseForActor } from "./politicalResponse.js";
import { mergeMissingPoliticalActor, politicalResponseProfileTargets, assessPoliticalGenerationNeeds } from "./politicalWorldGeneration.js";

const response = { position: 80, sensitivity: 100, strainResponse: 0 };
const pressure = { salience: 80, lean: 90, strain: 20, persistence: 1 };

test("only registered separator aliases share identity; custom keys are not inferred", () => {
  assert.equal(canonicalPoliticalIssueKey("Cost-of-living"), "cost_of_living");
  assert.equal(canonicalPoliticalIssueKey("war weariness"), "war_weariness");
  assert.equal(canonicalPoliticalIssueKey("foreign-policy"), "foreign-policy");
  assert.notEqual(canonicalPoliticalIssueKey("foreign-policy"), canonicalPoliticalIssueKey("foreign_policy"));
  assert.equal(canonicalPoliticalIssueKey("bad!"), "");
  for (const record of [{ "cost-of-living": 1, cost_of_living: 2 }, { cost_of_living: 2, "cost-of-living": 1 }]) {
    assert.deepEqual(politicalIssueEntries(record), [["cost_of_living", 2]]);
  }
  assert.match(politicalIssuePrompt(), /war_weariness: negative=continued mobilisation\/escalation; positive=peace\/de-escalation demand/);
});

test("legacy pressure spelling carries forward into a native tick without losing its magnitude", () => {
  const prior = { issues: { "cost-of-living": pressure, "custom-issue": pressure } };
  assert.ok(normalizePoliticalPressureState(prior).issues["cost-of-living"]);
  const next = advancePoliticalPressureState(prior, { signals: [{ issue: "cost_of_living", salience: 10, lean: 90 }] });
  assert.equal(next.issues.cost_of_living.salience, 90);
  assert.equal(next.issues["cost-of-living"], undefined);
  assert.equal(next.issues["custom-issue"].salience, 80);
});

test("native response reads legacy axes once, without rewriting the existing authored profile", () => {
  const actor = (issues, pressures = { cost_of_living: pressure }) => ({
    polityKey: "A", politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    parties: [{ id: "p", name: "Party", support: { percent: 40 }, politicalResponse: { issues } }],
    politicalPressures: { issues: pressures },
  });
  const expected = advancePoliticalResponseForActor(actor({ cost_of_living: response }));
  assert.ok(expected.changes[0].delta > 0);
  const legacy = actor({ "cost-of-living": response });
  assert.deepEqual(advancePoliticalResponseForActor(legacy), expected);
  assert.deepEqual(advancePoliticalResponseForActor(actor({ "cost-of-living": { ...response, position: -100 }, cost_of_living: response })), expected);
  assert.deepEqual(advancePoliticalResponseForActor(actor({ cost_of_living: response }, { "cost-of-living": pressure })), expected);
  assert.ok(normalizePoliticalActorRecord(legacy, "A").parties[0].politicalResponse.issues["cost-of-living"]);
});

test("V2 coverage requests missing native issue responses and preserves legacy authored values", () => {
  const actor = { polityKey: "A", politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    parties: [
      { id: "legacy", name: "Legacy", politicalResponse: { organization: 70, issues: { "cost-of-living": { position: -40 } } } },
      { id: "capacity", name: "Capacity", politicalResponse: { organization: 55 } },
      { id: "custom", name: "Custom", politicalResponse: { issues: { "local-dispute": response } } },
    ],
  };
  assert.deepEqual(politicalResponseProfileTargets(actor), []);
  assert.deepEqual(politicalResponseProfileTargets(actor, { requireIssueCoverage: true }).map(x => x.id), ["capacity", "custom"]);
  assert.ok(assessPoliticalGenerationNeeds(actor, "standard", { behaviorallyCompleteStandard: true }).includes("entity_response_profiles"));
  assert.ok(!assessPoliticalGenerationNeeds(actor, "minimal", { behaviorallyCompleteStandard: true }).includes("entity_response_profiles"));
  const withLocalPressure = { ...actor, politicalPressures: { issues: { "local-dispute": pressure } } };
  assert.deepEqual(politicalResponseProfileTargets(withLocalPressure, { requireIssueCoverage: true }).map(x => x.id), ["capacity"]);
  const enriched = mergeMissingPoliticalActor(actor, { parties: [
    { id: "legacy", politicalResponse: { organization: 99, issues: { cost_of_living: response } } },
    { id: "capacity", politicalResponse: { organization: 99, issues: { reform: response } } },
  ] }).actor;
  assert.equal(enriched.parties[0].politicalResponse.organization, 70);
  assert.deepEqual(enriched.parties[0].politicalResponse.issues, { "cost-of-living": { ...response, position: -40 } });
  assert.equal(enriched.parties[1].politicalResponse.organization, 55);
  assert.deepEqual(politicalResponseProfileTargets(enriched, { requireIssueCoverage: true }).map(x => x.id), ["custom"]);
});
