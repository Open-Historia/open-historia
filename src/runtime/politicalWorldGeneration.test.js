import test from "node:test";
import assert from "node:assert/strict";

import {
  POLITICAL_GENERATION_DEPTHS,
  POLITICAL_GENERATION_NEEDS,
  POLITICAL_GENERATED_ELECTORAL_NAMED_COVERAGE_MIN,
  assessPoliticalGenerationNeeds,
  assessPoliticalLegislativeCoverage,
  politicalPublicContextTargets,
  assessPoliticalRepresentationCoverage,
  buildPoliticalGenerationPlan,
  comparePoliticalGenerationAuthority,
  completeGeneratedPoliticalLandscapePatch,
  classifyPoliticalGenerationDepth,
  mergeMissingPoliticalActor,
  validatePoliticalGenerationProposal,
} from "./politicalWorldGeneration.js";


test("generation authority ranks campaign canon above authored/curated/generated input", () => {
  assert.equal(comparePoliticalGenerationAuthority("campaign-created", "authored"), 1);
  assert.equal(comparePoliticalGenerationAuthority("authored", "curated"), 1);
  assert.equal(comparePoliticalGenerationAuthority("curated", "generated"), 1);
  assert.equal(comparePoliticalGenerationAuthority("generated", "authored"), -1);
});

test("relevance changes political generation depth, never whether a polity is politically real", () => {
  assert.equal(classifyPoliticalGenerationDepth({ isPlayer: true }), POLITICAL_GENERATION_DEPTHS.FULL);
  assert.equal(classifyPoliticalGenerationDepth({ regionalPower: true }), POLITICAL_GENERATION_DEPTHS.RICH);
  assert.equal(classifyPoliticalGenerationDepth({ sovereign: true }), POLITICAL_GENERATION_DEPTHS.STANDARD);
  assert.equal(classifyPoliticalGenerationDepth({ sovereign: false }), POLITICAL_GENERATION_DEPTHS.MINIMAL);
});

test("generation plan includes missing polities and batches the most relevant first", () => {
  const plan = buildPoliticalGenerationPlan({
    scenarioDate: "2067-04-19",
    maxBatchSize: 2,
    polities: ["Kingdom of Poland", "European Federation", { polityKey: "Lunar Free State", sovereign: false }],
    politicalActors: { byPolity: {} },
    relevanceByPolity: {
      "European Federation": { globalPower: true },
      "Kingdom of Poland": { regionalPower: true },
    },
  });

  assert.deepEqual(plan.items.map((item) => [item.polityKey, item.depth]), [
    ["European Federation", "full"],
    ["Kingdom of Poland", "rich"],
    ["Lunar Free State", "minimal"],
  ]);
  assert.equal(plan.batches.length, 2);
  assert.ok(plan.items.every((item) => item.needs.includes(POLITICAL_GENERATION_NEEDS.POLITICAL_SYSTEM)));
});

test("1867 monarchy and 2067 fictional polity use the same scenario-agnostic completeness contract", () => {
  const monarchyNeeds = assessPoliticalGenerationNeeds({
    polityKey: "Russian Empire",
    politicalSystem: { type: "absolute_monarchy", representation: "court_factions" },
    government: { form: "Absolute monarchy", headOfState: "Alexander II" },
    powerBlocs: [{ id: "imperial-court", name: "Imperial Court" }],
  }, "rich");
  assert.ok(!monarchyNeeds.includes(POLITICAL_GENERATION_NEEDS.POLITICAL_SYSTEM));
  assert.ok(!monarchyNeeds.includes(POLITICAL_GENERATION_NEEDS.REPRESENTATION_ENTITIES));
  assert.ok(monarchyNeeds.includes(POLITICAL_GENERATION_NEEDS.RESPONSE_PROFILES));

  const futureNeeds = assessPoliticalGenerationNeeds({
    polityKey: "Kingdom of Poland",
    politicalSystem: { type: "constitutional_monarchy", representation: "electoral" },
    government: { form: "Constitutional monarchy" },
  }, "standard");
  assert.deepEqual(futureNeeds, [
    POLITICAL_GENERATION_NEEDS.REPRESENTATION_ENTITIES,
    POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE,
  ]);
});

test("missing-only merge preserves authored values and explicit empty lists", () => {
  const existing = {
    polityKey: "Kingdom of Poland",
    government: { form: "Constitutional monarchy", headOfState: "Anna I" },
    parties: [],
  };
  const generated = {
    government: { form: "Federal republic", headOfGovernment: "Jan Nowak" },
    parties: [{ id: "civic-league", name: "Civic League" }],
    traits: { riskTolerance: 62 },
  };

  const merged = mergeMissingPoliticalActor(existing, generated);
  assert.equal(merged.actor.government.form, "Constitutional monarchy");
  assert.equal(merged.actor.government.headOfState, "Anna I");
  assert.equal(merged.actor.government.headOfGovernment, "Jan Nowak");
  assert.deepEqual(merged.actor.parties, [], "explicit authored party membership is not expanded silently");
  assert.deepEqual(merged.actor.traits, { riskTolerance: 62 });
});

test("sparse-actor hydration may fill normalization placeholders without opening a real authored roster", () => {
  const existing = {
    polityKey: "Republic X",
    politicalSystem: { type: "unspecified", representation: "none" },
    government: { rulingPartyIds: [], coalitionPartyIds: [] },
    parties: [],
    powerBlocs: [],
    goals: ["Preserve the authored strategic baseline"],
  };
  const proposal = {
    schemaVersion: 1,
    polityKey: "Republic X",
    scenarioDate: "2014-03-22",
    depth: "standard",
    provenance: { source: "generated", confidence: "high" },
    actorPatch: {
      politicalSystem: { type: "parliamentary_republic", representation: "electoral", regimeCharacter: "democratic" },
      government: {
        form: "Parliamentary republic",
        ideology: "Liberal democratic coalition",
        rulingPartyIds: ["unity"],
        coalitionPartyIds: ["reform"],
      },
      parties: [
        { id: "unity", name: "Unity Party", support: { percent: 55, basis: "generated-estimate" } },
        { id: "reform", name: "Reform Party", support: { percent: 45, basis: "generated-estimate" } },
      ],
    },
  };

  const closed = validatePoliticalGenerationProposal(proposal, {
    polityKey: "Republic X",
    scenarioDate: "2014-03-22",
    depth: "standard",
    existingActor: existing,
  });
  assert.equal(closed.ok, false, "default missing-only merge must still preserve explicitly closed authored state");

  const hydrated = validatePoliticalGenerationProposal(proposal, {
    polityKey: "Republic X",
    scenarioDate: "2014-03-22",
    depth: "standard",
    existingActor: existing,
    fillSparseActorPlaceholders: true,
  });
  assert.equal(hydrated.ok, true, hydrated.errors?.join("\n"));
  assert.equal(hydrated.actor.politicalSystem.type, "parliamentary_republic");
  assert.equal(hydrated.actor.politicalSystem.representation, "electoral");
  assert.deepEqual(hydrated.actor.government.rulingPartyIds, ["unity"]);
  assert.deepEqual(hydrated.actor.government.coalitionPartyIds, ["reform"]);
  assert.deepEqual(hydrated.actor.parties.map((party) => party.id), ["unity", "reform"]);
  assert.deepEqual(hydrated.actor.goals, ["Preserve the authored strategic baseline"]);
});

test("reviewed entity expansion may add new parties while still preserving authored party fields", () => {
  const existing = {
    polityKey: "Republic X",
    parties: [{ id: "unity", name: "Unity", ideology: "Authored ideology" }],
  };
  const generated = {
    parties: [
      { id: "unity", name: "Different generated name", politicalResponse: { organization: 60 } },
      { id: "reform", name: "Reform League" },
    ],
  };
  const merged = mergeMissingPoliticalActor(existing, generated, { allowEntityExpansion: true });
  assert.equal(merged.actor.parties[0].name, "Unity");
  assert.equal(merged.actor.parties[0].ideology, "Authored ideology");
  assert.equal(merged.actor.parties[0].politicalResponse.organization, 60);
  assert.equal(merged.actor.parties[1].id, "reform");
});

test("valid generation proposal fills missing state and returns generated-field provenance", () => {
  const proposal = {
    schemaVersion: 1,
    polityKey: "Kingdom of Poland",
    scenarioDate: "2067-04-19",
    depth: "rich",
    provenance: { source: "generated", confidence: "moderate", generatedAt: "2067-04-19T00:00:00Z" },
    actorPatch: {
      politicalSystem: { type: "constitutional_monarchy", representation: "electoral", regimeCharacter: "democratic" },
      government: { form: "Constitutional monarchy", rulingPartyIds: ["civic-league"] },
      parties: [{
        id: "civic-league",
        name: "Civic League",
        politicalPosition: "Centre-right",
        politicalResponse: { organization: 68, issues: { reform: { position: 45, sensitivity: 70 } } },
      }],
      traits: { riskTolerance: 48, opportunism: 55 },
      goals: ["Preserve the constitutional settlement"],
    },
  };

  const result = validatePoliticalGenerationProposal(proposal, {
    polityKey: "Kingdom of Poland",
    scenarioDate: "2067-04-19",
    depth: "rich",
  });
  assert.equal(result.ok, true, result.errors?.join("\n"));
  assert.equal(result.actor.politicalSystem.representation, "electoral");
  assert.equal(result.actor.politicalSystem.regimeCharacter, "democratic");
  assert.equal(result.actor.government.rulingPartyIds[0], "civic-league");
  assert.equal(result.actor.parties[0].politicalPosition, "Centre-right");
  assert.equal(result.provenance.source, "generated");
  assert.ok(result.provenance.appliedPaths.includes("politicalSystem"));
  assert.equal(result.actor.behavioralDisposition, undefined);
});

test("proposal cannot cross the historical scenario-date boundary", () => {
  const result = validatePoliticalGenerationProposal({
    schemaVersion: 1,
    polityKey: "Russian Empire",
    scenarioDate: "1867-01-01",
    depth: "standard",
    provenance: { source: "generated", confidence: "moderate" },
    referenceDates: ["1866-12-15", "1870-01-01"],
    actorPatch: {
      politicalSystem: { type: "absolute_monarchy", representation: "court_factions" },
      government: { form: "Absolute monarchy" },
    },
  }, {
    polityKey: "Russian Empire",
    scenarioDate: "1867-01-01",
    depth: "standard",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("crosses the scenario-date boundary")));
});

test("generator cannot author runtime disposition or pressure state", () => {
  const result = validatePoliticalGenerationProposal({
    schemaVersion: 1,
    polityKey: "Republic X",
    scenarioDate: "2067-01-01",
    depth: "standard",
    provenance: { source: "generated", confidence: "low" },
    actorPatch: {
      politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
      behavioralDisposition: { assertiveness: 100 },
      politicalPressures: { issues: { security: { salience: 100 } } },
    },
  }, {
    polityKey: "Republic X",
    scenarioDate: "2067-01-01",
    depth: "standard",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("behavioralDisposition")));
  assert.ok(result.errors.some((error) => error.includes("politicalPressures")));
});

test("non-electoral generated systems cannot fake party polling", () => {
  const result = validatePoliticalGenerationProposal({
    schemaVersion: 1,
    polityKey: "Emirate X",
    scenarioDate: "2067-01-01",
    depth: "rich",
    provenance: { source: "generated", confidence: "moderate" },
    actorPatch: {
      politicalSystem: { type: "absolute_monarchy", representation: "court_factions" },
      government: { form: "Absolute monarchy" },
      parties: [{ id: "kings-party", name: "King's Party", support: { percent: 99 } }],
      powerBlocs: [{ id: "royal-court", name: "Royal Court", influence: { label: "Dominant" } }],
    },
  }, {
    polityKey: "Emirate X",
    scenarioDate: "2067-01-01",
    depth: "rich",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("may not invent party polling")));
});

test("generated government references must resolve to stable party ids", () => {
  const result = validatePoliticalGenerationProposal({
    schemaVersion: 1,
    polityKey: "Republic X",
    scenarioDate: "2067-01-01",
    depth: "standard",
    provenance: { source: "generated", confidence: "moderate" },
    actorPatch: {
      politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
      government: { form: "Parliamentary republic", rulingPartyIds: ["imaginary-party"] },
      parties: [{ id: "real-party", name: "Real Party" }],
    },
  }, {
    polityKey: "Republic X",
    scenarioDate: "2067-01-01",
    depth: "standard",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("unknown party id imaginary-party")));
});


test("scenario-date contract rejects impossible calendar dates", () => {
  assert.throws(() => buildPoliticalGenerationPlan({ scenarioDate: "1867-02-31", polities: ["Russian Empire"] }), /scenarioDate/);
  const leap = buildPoliticalGenerationPlan({ scenarioDate: "2068-02-29", polities: ["Republic X"] });
  assert.equal(leap.scenarioDate, "2068-02-29");
});

test("an unknown political system requests the full depth-appropriate shape instead of pretending representation=none is settled", () => {
  const rich = assessPoliticalGenerationNeeds(null, "rich");
  assert.deepEqual(rich, [
    POLITICAL_GENERATION_NEEDS.POLITICAL_SYSTEM,
    POLITICAL_GENERATION_NEEDS.GOVERNING_STRUCTURE,
    POLITICAL_GENERATION_NEEDS.REPRESENTATION_ENTITIES,
    POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE,
    POLITICAL_GENERATION_NEEDS.LEADERSHIP_TRAITS,
    POLITICAL_GENERATION_NEEDS.RESPONSE_PROFILES,
    POLITICAL_GENERATION_NEEDS.STRATEGIC_CONTEXT,
  ]);
});

test("rich generation requires response profiles for every represented entity without inventing polling", () => {
  const needs = assessPoliticalGenerationNeeds({
    polityKey: "Republic X",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: { form: "Parliamentary republic", ideology: "Pluralist", headOfGovernment: "A" },
    parties: [
      { id: "a", name: "A", support: { percent: 45 }, politicalResponse: { organization: 60 } },
      { id: "b", name: "B" },
    ],
    traits: { riskTolerance: 50 },
    goals: ["Maintain order"],
  }, "rich");
  assert.ok(needs.includes(POLITICAL_GENERATION_NEEDS.RESPONSE_PROFILES));
});


test("party-state representation may be carried by ruling parties, power blocs, or both", () => {
  const needs = assessPoliticalGenerationNeeds({
    polityKey: "People's Republic of China",
    politicalSystem: { type: "one_party_state", representation: "party_state" },
    government: { form: "One-party socialist republic", ideology: "Socialism with Chinese characteristics", headOfGovernment: "Li Keqiang" },
    parties: [{
      id: "chinese-communist-party",
      name: "Chinese Communist Party",
      politicalResponse: { organization: 95 },
    }],
    traits: { pragmatism: 80 },
    goals: ["Maintain party rule"],
  }, "rich");

  assert.ok(!needs.includes(POLITICAL_GENERATION_NEEDS.REPRESENTATION_ENTITIES));
  assert.ok(!needs.includes(POLITICAL_GENERATION_NEEDS.RESPONSE_PROFILES));
});

test("existing roster enrichment may identify an entity by stable id without repeating its display name", () => {
  const existingActor = {
    polityKey: "Republic of Poland",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: { form: "Parliamentary republic", ideology: "Liberal-conservative coalition" },
    parties: [{ id: "civic-platform", name: "Platforma Obywatelska" }],
  };
  const result = validatePoliticalGenerationProposal({
    schemaVersion: 1,
    polityKey: "Republic of Poland",
    scenarioDate: "2014-03-22",
    depth: "rich",
    provenance: { source: "generated", confidence: "high" },
    actorPatch: {
      parties: [{ id: "civic-platform", politicalResponse: { organization: 80 } }],
    },
  }, {
    polityKey: "Republic of Poland",
    scenarioDate: "2014-03-22",
    depth: "rich",
    existingActor,
  });

  assert.equal(result.ok, true, result.errors?.join("\n"));
  assert.equal(result.actor.parties[0].name, "Platforma Obywatelska");
  assert.equal(result.actor.parties[0].politicalResponse.organization, 80);
});


// party_state was refused unless politicalSystem.type or government.form said
// "one-party" in English: "Parti unique" failed, "dominant-party" failed, and
// each refusal bought a retry. A representation is the model's structured
// answer and is taken as written, whatever the form's words, in any language.
test("a party_state representation is taken as written, whatever its form's words, in any language", () => {
  for (const [polityKey, type, governmentForm] of [
    ["Republic X", "presidential_republic", "Dominant-party presidential republic"],
    ["Dominant Party X", "dominant_party_state", "Presidential republic (dominant-party state)"],
    ["Party State X", "one_party_state", "One-party socialist republic"],
    ["République X", "one_party_state", "République socialiste à parti unique"],
    ["Республика X", "one_party_state", "Социалистическая республика с однопартийной системой"],
  ]) {
    const result = validatePoliticalGenerationProposal({
      schemaVersion: 1,
      polityKey,
      scenarioDate: "2014-03-22",
      depth: "standard",
      provenance: { source: "generated", confidence: "high" },
      actorPatch: {
        politicalSystem: { type, representation: "party_state" },
        government: { form: governmentForm, headOfState: "Leader X", headOfGovernment: "Leader X" },
        parties: [{ id: "ruling-party", name: "Ruling Party" }],
      },
    }, {
      polityKey,
      scenarioDate: "2014-03-22",
      depth: "standard",
    });
    assert.equal(result.ok, true, `${polityKey}: ${result.errors?.join("\n")}`);
    assert.equal(result.actor.politicalSystem.representation, "party_state", polityKey);
  }
});

test("Political Actor stable ids are unique across parties and powerBlocs", () => {
  const result = validatePoliticalGenerationProposal({
    schemaVersion: 1,
    polityKey: "Ethiopia",
    scenarioDate: "2014-03-22",
    depth: "standard",
    provenance: { source: "generated", confidence: "high" },
    actorPatch: {
      politicalSystem: { type: "republic", representation: "electoral" },
      government: { form: "Federal parliamentary republic", headOfState: "Mulatu Teshome", headOfGovernment: "Hailemariam Desalegn" },
      parties: [{ id: "eprdf", name: "Ethiopian Peoples' Revolutionary Democratic Front" }],
      powerBlocs: [{ id: "eprdf", name: "EPRDF governing coalition" }],
    },
  }, {
    polityKey: "Ethiopia",
    scenarioDate: "2014-03-22",
    depth: "standard",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("entity id eprdf may not exist in both parties and powerBlocs")));
});


test("quantitative landscape is a baseline need even when electoral identity is already complete", () => {
  const needs = assessPoliticalGenerationNeeds({
    polityKey: "Federal Republic of Germany",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: { form: "Federal parliamentary republic", headOfGovernment: "Angela Merkel" },
    parties: [
      { id: "cdu-csu", name: "CDU/CSU" },
      { id: "spd", name: "SPD" },
    ],
  }, "standard");
  assert.deepEqual(needs, [POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE]);
});

test("PWV2 generated electoral coverage reopens a shallow roster while leaving authored support alone", () => {
  const shallowGenerated = {
    polityKey: "Republic X",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: { form: "Parliamentary republic", rulingPartyIds: ["a"] },
    parties: [
      { id: "a", name: "Party A", support: { percent: 50, basis: "generated-estimate" } },
      { id: "b", name: "Party B", support: { percent: 15, basis: "generated-estimate" } },
    ],
  };
  const coverage = assessPoliticalRepresentationCoverage(shallowGenerated, { requireGeneratedCoverage: true });
  assert.equal(POLITICAL_GENERATED_ELECTORAL_NAMED_COVERAGE_MIN, 75);
  assert.equal(coverage.complete, false);
  assert.equal(coverage.reliableNamedCoverage, 65);
  assert.equal(coverage.residual, 35);
  assert.ok(assessPoliticalGenerationNeeds(shallowGenerated, "standard", { requireRepresentationCoverage: true })
    .includes(POLITICAL_GENERATION_NEEDS.REPRESENTATION_ENTITIES));

  const authored = {
    ...shallowGenerated,
    parties: shallowGenerated.parties.map((party) => ({ ...party, support: { percent: party.support.percent } })),
  };
  assert.equal(assessPoliticalRepresentationCoverage(authored, { requireGeneratedCoverage: true }).complete, true);
  assert.equal(assessPoliticalGenerationNeeds(authored, "standard", { requireRepresentationCoverage: true })
    .includes(POLITICAL_GENERATION_NEEDS.REPRESENTATION_ENTITIES), false);
});

test("native fallback arithmetic cannot fake generated electoral roster coverage", () => {
  const actor = {
    polityKey: "Republic X",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: { form: "Parliamentary republic", rulingPartyIds: ["a"] },
    parties: [
      { id: "a", name: "Party A", support: { percent: 45, basis: "native-fallback-estimate" } },
      { id: "b", name: "Party B", support: { percent: 45, basis: "native-fallback-estimate" } },
    ],
  };
  const coverage = assessPoliticalRepresentationCoverage(actor, { requireGeneratedCoverage: true });
  assert.equal(coverage.namedCoverage, 90);
  assert.equal(coverage.reliableNamedCoverage, 0);
  assert.equal(coverage.complete, false);
});

test("party-state and non-electoral influence structures are not forced through electoral support coverage", () => {
  const partyState = {
    politicalSystem: { type: "one_party_state", representation: "party_state" },
    government: { form: "One-party state", rulingPartyIds: ["workers"] },
    parties: [{ id: "workers", name: "Workers Party", influence: { percent: 100, basis: "generated-estimate" } }],
  };
  const court = {
    politicalSystem: { type: "absolute_monarchy", representation: "court_factions" },
    government: { form: "Absolute monarchy" },
    powerBlocs: [{ id: "court", name: "Royal Court", influence: { percent: 55, basis: "generated-estimate" } }],
  };
  assert.equal(assessPoliticalRepresentationCoverage(partyState, { requireGeneratedCoverage: true }).complete, true);
  assert.equal(assessPoliticalRepresentationCoverage(court, { requireGeneratedCoverage: true }).complete, true);
});

test("authored quantitative landscape is complete and is never regenerated", () => {
  const needs = assessPoliticalGenerationNeeds({
    polityKey: "Republic X",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: { form: "Parliamentary republic", headOfGovernment: "Leader" },
    parties: [
      { id: "a", name: "A", support: { percent: 55 } },
      { id: "b", name: "B", support: { percent: 35 } },
    ],
  }, "standard");
  assert.equal(needs.includes(POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE), false);
});

test("native landscape completion preserves authored shares and scales only generated estimates", () => {
  const existing = {
    polityKey: "Republic X",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: { form: "Parliamentary republic", rulingPartyIds: ["a"] },
    parties: [
      { id: "a", name: "A", support: { percent: 60 } },
      { id: "b", name: "B" },
      { id: "c", name: "C" },
    ],
  };
  const completed = completeGeneratedPoliticalLandscapePatch(existing, {
    parties: [
      { id: "b", support: { percent: 35, basis: "generated-estimate" } },
      { id: "c", support: { percent: 25, basis: "generated-estimate" } },
    ],
  });
  const b = completed.patch.parties.find((party) => party.id === "b");
  const c = completed.patch.parties.find((party) => party.id === "c");
  assert.equal(existing.parties[0].support.percent, 60);
  assert.equal(Math.round((b.support.percent + c.support.percent) * 10) / 10, 40);
  assert.equal(b.support.basis, "generated-estimate");
  assert.ok(completed.warnings.some((warning) => warning.includes("Normalized generated support estimates")));
});

test("party-state parties receive influence baselines rather than fake voter support", () => {
  const existing = {
    polityKey: "People's Republic X",
    politicalSystem: { type: "one_party_state", representation: "party_state" },
    government: { form: "One-party socialist republic", rulingPartyIds: ["workers-party"] },
    parties: [{ id: "workers-party", name: "Workers Party" }],
  };
  const completed = completeGeneratedPoliticalLandscapePatch(existing, { parties: [{ id: "workers-party" }] });
  assert.deepEqual(completed.patch.parties[0].influence, { percent: 100, basis: "native-fallback-estimate" });
  assert.equal(completed.patch.parties[0].support, undefined);
});

test("representation none still requests quantitative influence when canonical power blocs exist", () => {
  const actor = {
    polityKey: "Brunei-like",
    politicalSystem: { type: "absolute_monarchy", representation: "none" },
    government: { form: "Absolute monarchy", headOfState: "Sultan" },
    powerBlocs: [{ id: "royal-house", name: "Royal House" }],
  };
  const needs = assessPoliticalGenerationNeeds(actor, POLITICAL_GENERATION_DEPTHS.STANDARD);
  assert.deepEqual(needs, [POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE]);

  const completed = completeGeneratedPoliticalLandscapePatch(actor, {
    powerBlocs: [{ id: "royal-house", influence: { percent: 100, basis: "generated-estimate" } }],
  });
  assert.equal(completed.patch.powerBlocs[0].influence.percent, 100);
});

test("governing-alignment repair may fill normalized empty government party refs only when explicitly enabled", () => {
  const existing = {
    polityKey: "Federal Republic of Germany",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: {
      form: "Federal parliamentary republic",
      headOfGovernment: "Angela Merkel",
      rulingPartyIds: [],
      coalitionPartyIds: [],
    },
    parties: [
      { id: "cdu-csu", name: "CDU/CSU" },
      { id: "spd", name: "SPD" },
    ],
  };
  const patch = { government: { rulingPartyIds: ["cdu-csu"], coalitionPartyIds: ["spd"] } };

  const ordinary = mergeMissingPoliticalActor(existing, patch);
  assert.deepEqual(ordinary.actor.government.rulingPartyIds, []);
  assert.deepEqual(ordinary.actor.government.coalitionPartyIds, []);
  assert.deepEqual(ordinary.appliedPaths, []);

  const repair = mergeMissingPoliticalActor(existing, patch, { fillEmptyGovernmentPartyRefs: true });
  assert.deepEqual(repair.actor.government.rulingPartyIds, ["cdu-csu"]);
  assert.deepEqual(repair.actor.government.coalitionPartyIds, ["spd"]);
  assert.deepEqual(repair.appliedPaths, ["government.rulingPartyIds", "government.coalitionPartyIds"]);
});

test("governing-alignment repair never overwrites existing non-empty canonical party refs", () => {
  const existing = {
    polityKey: "Republic X",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: {
      form: "Parliamentary republic",
      rulingPartyIds: ["incumbent"],
      coalitionPartyIds: ["partner"],
    },
    parties: [
      { id: "incumbent", name: "Incumbent" },
      { id: "partner", name: "Partner" },
      { id: "opposition", name: "Opposition" },
    ],
  };
  const repair = mergeMissingPoliticalActor(existing, {
    government: { rulingPartyIds: ["opposition"], coalitionPartyIds: ["opposition"] },
  }, { fillEmptyGovernmentPartyRefs: true });
  assert.deepEqual(repair.actor.government.rulingPartyIds, ["incumbent"]);
  assert.deepEqual(repair.actor.government.coalitionPartyIds, ["partner"]);
  assert.deepEqual(repair.appliedPaths, []);
});

test("external reference dates obey an exclusive divergence authority instead of the later target date", () => {
  const result = validatePoliticalGenerationProposal({
    schemaVersion: 1,
    polityKey: "Polity X",
    scenarioDate: "2014-03-22",
    depth: "standard",
    provenance: {
      source: "generated",
      confidence: "high",
    },
    sourceAsOf: "2008-01-01",
    referenceDates: ["1963-11-21"],
    actorPatch: {
      politicalSystem: { type: "republic", representation: "none" },
      government: { form: "Republic", headOfState: "Leader X" },
    },
  }, {
    polityKey: "Polity X",
    scenarioDate: "2014-03-22",
    historyAuthority: {
      referenceAllowed: true,
      cutoffDate: "1963-11-22",
      cutoffInclusive: false,
    },
  });

  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("reference date 2008-01-01") && error.includes("before 1963-11-22")));
  assert.equal(result.errors.some((error) => error.includes("1963-11-21")), false);
});


test("generated estimates may upgrade native fallback landscape metrics without overwriting authored support", () => {
  const existing = {
    polityKey: "Republic X",
    parties: [
      { id: "fallback", name: "Fallback Party", support: { percent: 20, basis: "native-fallback-estimate" } },
      { id: "authored", name: "Authored Party", support: { percent: 45, basis: "authored" } },
    ],
  };
  const merged = mergeMissingPoliticalActor(existing, {
    parties: [
      { id: "fallback", support: { percent: 30, basis: "generated-estimate" } },
      { id: "authored", support: { percent: 55, basis: "generated-estimate" } },
    ],
  }, { allowEntityExpansion: true });

  assert.deepEqual(merged.actor.parties.find((party) => party.id === "fallback").support, {
    percent: 30,
    basis: "generated-estimate",
  });
  assert.deepEqual(merged.actor.parties.find((party) => party.id === "authored").support, {
    percent: 45,
    basis: "authored",
  });
  assert.ok(merged.appliedPaths.some((path) => path.includes("parties[fallback].support")));
});

test("a BC scenario date is a valid generation date, in its canonical form only", () => {
  const plan = buildPoliticalGenerationPlan({ scenarioDate: "-0218-03-01", polities: ["Carthage"] });
  assert.equal(plan.scenarioDate, "-0218-03-01");
  assert.throws(() => buildPoliticalGenerationPlan({ scenarioDate: "218-03-01 BC", polities: ["Carthage"] }), /scenarioDate/);
});

test("a BC proposal keeps to its scenario-date boundary by the calendar", () => {
  const validate = (referenceDates) => validatePoliticalGenerationProposal({
    schemaVersion: 1,
    polityKey: "Carthage",
    scenarioDate: "-0218-03-01",
    depth: "standard",
    provenance: { source: "generated", confidence: "moderate" },
    referenceDates,
    actorPatch: {
      politicalSystem: { type: "oligarchic_republic", representation: "court_factions" },
      government: { form: "Oligarchic republic" },
    },
  }, {
    polityKey: "Carthage",
    scenarioDate: "-0218-03-01",
    depth: "standard",
  });
  const before = validate(["-0219-11-01"]);
  assert.ok(!before.errors.some((error) => /scenario start date|scenarioDate|boundary/.test(error)), before.errors.join("\n"));
  const after = validate(["-0217-06-21"]);
  assert.ok(after.errors.some((error) => error.includes("reference date -0217-06-21 crosses the scenario-date boundary")));
});

test("B3 existing mixed electoral rosters require independent bloc baseline and response coverage",()=>{
  const actor={
    polityKey:"Mixed", politicalSystem:{type:"parliamentary_republic",representation:"electoral"}, government:{form:"Republic"},
    parties:[{id:"p",name:"Party",support:{percent:60},politicalResponse:{issues:{security:{position:80}}}}],
    powerBlocs:[{id:"a",name:"Army",influence:{percent:90}},{id:"b",name:"Bureaucracy"}],
  };
  assert.ok(assessPoliticalGenerationNeeds(actor,"standard").includes(POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE));
  assert.ok(assessPoliticalGenerationNeeds(actor,"rich").includes(POLITICAL_GENERATION_NEEDS.RESPONSE_PROFILES));
  const result=completeGeneratedPoliticalLandscapePatch(actor,{powerBlocs:[{id:"b",influence:{percent:85,basis:"generated-estimate"}}]});
  assert.equal(result.patch.powerBlocs[0].influence.percent,85);
  assert.equal(result.patch.parties,undefined);
});

test("B3 independent generated bloc strengths may total above 100 and fallback does not consume other blocs' capacity",()=>{
  const actor={polityKey:"Court",politicalSystem:{type:"absolute_monarchy",representation:"court_factions"},government:{form:"Monarchy"},
    powerBlocs:[{id:"a",name:"Army",influence:{percent:95}},{id:"b",name:"Court"},{id:"c",name:"Church",status:"strong"}]};
  const result=completeGeneratedPoliticalLandscapePatch(actor,{powerBlocs:[{id:"b",influence:{percent:90,basis:"generated-estimate"}}]});
  assert.equal(result.patch.powerBlocs.find(b=>b.id==="b").influence.percent,90);
  assert.ok(result.patch.powerBlocs.find(b=>b.id==="c").influence.percent>5);
  assert.equal(result.patch.powerBlocs.find(b=>b.id==="c").influence.basis,"native-fallback-estimate");
});

test("B3 null and boolean estimates are missing, while explicit zero survives competitive normalization",()=>{
  const existing={polityKey:"Republic",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Republic"},
    parties:[{id:"a",name:"A",support:{percent:60}},{id:"b",name:"B"},{id:"c",name:"C"},{id:"d",name:"D",support:{percent:null}}]};
  assert.ok(assessPoliticalGenerationNeeds(existing,"standard").includes(POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE));
  const result=completeGeneratedPoliticalLandscapePatch(existing,{parties:[{id:"b",support:{percent:0,basis:"generated-estimate"}},{id:"c",support:{percent:70,basis:"generated-estimate"}}]});
  assert.equal(result.patch.parties.find(p=>p.id==="b").support.percent,0);
  assert.equal(result.patch.parties.find(p=>p.id==="c").support.percent,40);
});

test("PW-G2 additive V2 depths cover each named party and independent bloc without touching legacy depth contracts", () => {
  const actor={politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Republic",ideology:"Pragmatic",rulingPartyIds:["a"]},
    parties:[{id:"a",name:"Party A",support:{percent:90},ideology:"Agrarian",goals:["Defend rural schools"],politicalResponse:{issues:{reform:{position:30}}}}],
    powerBlocs:[{id:"b",name:"Civil service",influence:{percent:70},politicalResponse:{issues:{reform:{position:-20}}}}],
    traits:{pragmatism:60},goals:["Secure energy"],fears:["Isolation"],ambitions:["Trade"],perceptions:{B:{threat:25}},domesticPressures:["Prices"]};
  const flags={behaviorallyCompleteStandard:true,requireRepresentationCoverage:true};
  const need=POLITICAL_GENERATION_NEEDS.ENTITY_PUBLIC_CONTEXT;
  assert.deepEqual(assessPoliticalGenerationNeeds(actor,"standard",flags),[]);
  assert.deepEqual(assessPoliticalGenerationNeeds(actor,"rich",flags),[need]);
  assert.deepEqual(assessPoliticalGenerationNeeds(actor,"full",flags),[need]);
  assert.ok(!assessPoliticalGenerationNeeds(actor,"full").includes(need));
  for (const entity of [...actor.parties,...actor.powerBlocs]) {
    entity.publicDescription="Existing authored description";
    entity.publicPriorities=["Protect existing rural services"];
  }
  assert.deepEqual(assessPoliticalGenerationNeeds(actor,"rich",flags),[]);
  assert.deepEqual(assessPoliticalGenerationNeeds(actor,"full",flags),[need]);
  for (const entity of [...actor.parties,...actor.powerBlocs]) entity.publicForeignPolicy=["No independent external mandate is established in the scenario."];
  assert.deepEqual(assessPoliticalGenerationNeeds(actor,"full",flags),[]);
  assert.ok(assessPoliticalGenerationNeeds(null,"full",flags).includes(need));
});

test("PW-G2 public context targets exclude residual rows, never named minority forces",()=>{
  const actor={parties:[{id:"other",name:"Other",residual:true},{id:"minor",name:"Minor party",publicDescription:"Party",publicPriorities:["Domestic issue"]}],powerBlocs:[{id:"army",name:"Military"}]};
  assert.deepEqual(politicalPublicContextTargets(actor,"rich"),[{collection:"powerBlocs",id:"army",fields:["publicDescription","publicPriorities"]}]);
  assert.deepEqual(politicalPublicContextTargets(actor,"full"),[{collection:"parties",id:"minor",fields:["publicForeignPolicy"]},{collection:"powerBlocs",id:"army",fields:["publicDescription","publicPriorities","publicForeignPolicy"]}]);
});

test("PW-G2 generated non-text public fields cannot pass via normalizer string coercion",()=>{
  const existingActor={polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Republic"},parties:[{id:"a",name:"Party A"}]};
  for(const patch of [{publicDescription:{}},{publicPriorities:[false]},{publicForeignPolicy:42},{publicForeignPolicy:[{}]}]){
    const result=validatePoliticalGenerationProposal({schemaVersion:1,polityKey:"A",scenarioDate:"2026-01-01",depth:"full",provenance:{source:"generated",confidence:"high"},actorPatch:{parties:[{id:"a",...patch}]}},{polityKey:"A",scenarioDate:"2026-01-01",depth:"full",existingActor});
    assert.equal(result.ok,false);
    assert.ok(result.errors.some(error=>error.includes(Object.keys(patch)[0])),JSON.stringify(result.errors));
  }
});

test("PW-G3 seat accounting is independent of polling, preserves zero and reports unknown allocations",()=>{
  const actor={government:{legislatureSeats:100},parties:[{id:"a",seats:73,support:{percent:90}},{id:"b",seats:0,support:{percent:8}},{id:"c",seats:null}]};
  assert.deepEqual(assessPoliticalLegislativeCoverage(actor),{status:"unaccounted",capacity:100,recorded:73,unaccounted:27,unknownPartyIds:["c"]});
  actor.parties[2].seats=27;
  assert.equal(assessPoliticalLegislativeCoverage(actor).status,"accounted");
  actor.parties[2].seats=28;
  assert.equal(assessPoliticalLegislativeCoverage(actor).status,"overallocated");
  delete actor.government.legislatureSeats;
  assert.equal(assessPoliticalLegislativeCoverage(actor).status,"unknown");
});

test("PW-G3 generator rejects malformed seats and new over-allocation, preserves authored partial state",()=>{
  const existingActor={polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Republic",legislatureSeats:100},parties:[{id:"a",name:"Party A",seats:73,support:{percent:90}}]};
  const run=patch=>validatePoliticalGenerationProposal({schemaVersion:1,polityKey:"A",scenarioDate:"2026-01-01",depth:"full",provenance:{source:"generated",confidence:"high"},actorPatch:patch},{polityKey:"A",scenarioDate:"2026-01-01",depth:"full",existingActor,allowEntityExpansion:true});
  for(const seats of [28,27.5,false,null,"",{}])assert.equal(run({parties:[{id:"b",name:"Party B",seats}]}).ok,false,String(seats));
  const result=run({parties:[{id:"b",name:"Party B",seats:27}]});
  assert.equal(result.ok,true,JSON.stringify(result.errors));
  assert.equal(result.actor.parties[0].seats,73);
  assert.equal(result.actor.parties[0].support.percent,90);
  assert.equal(assessPoliticalLegislativeCoverage(result.actor).status,"accounted");
  const unrelated=run({parties:[{id:"a",publicDescription:"Existing party"}]});
  assert.equal(unrelated.ok,true);
  assert.ok(unrelated.warnings.some(w=>w.includes("27 legislature seats unaccounted")));
});

test("PW-G3 an authorized legislative review reopens a sufficient polling roster and requests new-entity profiles",()=>{
  const actor={politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Republic",legislatureSeats:100,ideology:"Pragmatic",rulingPartyIds:["a"]},parties:[{id:"a",name:"Party A",seats:73,support:{percent:90},ideology:"Agrarian",publicDescription:"Party A",publicPriorities:["Defend rural schools"],publicForeignPolicy:["Regional trade"],politicalResponse:{issues:{reform:{position:30}}}}],traits:{pragmatism:60},goals:["Energy"],fears:["Isolation"],ambitions:["Trade"],perceptions:{B:{threat:25}},domesticPressures:["Prices"]};
  const flags={behaviorallyCompleteStandard:true,requireRepresentationCoverage:true};
  assert.deepEqual(assessPoliticalGenerationNeeds(actor,"full",flags),[]);
  const needs=assessPoliticalGenerationNeeds(actor,"full",{...flags,reviewLegislativeCoverage:true});
  for(const need of [POLITICAL_GENERATION_NEEDS.REPRESENTATION_ENTITIES,POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE,POLITICAL_GENERATION_NEEDS.RESPONSE_PROFILES,POLITICAL_GENERATION_NEEDS.ENTITY_PUBLIC_CONTEXT])assert.ok(needs.includes(need),need);
});

test("PW-G3 generated competitive allocation never exceeds the remaining capacity through rounding",()=>{
  const existing={polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Republic"},parties:[{id:"fixed",name:"Fixed",support:{percent:90}},...Array.from({length:18},(_,i)=>({id:"p"+i,name:"Party "+i}))]};
  const result=completeGeneratedPoliticalLandscapePatch(existing,{parties:existing.parties.slice(1).map(p=>({id:p.id,support:{percent:5,basis:"generated-estimate"}}))});
  const units=result.patch.parties.reduce((sum,p)=>sum+Math.round(p.support.percent*10),0);
  assert.equal(units,100);
  assert.equal(existing.parties[0].support.percent,90);
});

test("PW-G3 generation cannot introduce or increase an overfull competitive roster",()=>{
  const existingActor={polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Republic"},parties:[{id:"a",name:"Party A",support:{percent:90}}]};
  const run=patch=>validatePoliticalGenerationProposal({schemaVersion:1,polityKey:"A",scenarioDate:"2026-01-01",depth:"full",provenance:{source:"generated",confidence:"high"},actorPatch:patch},{polityKey:"A",scenarioDate:"2026-01-01",depth:"full",existingActor,allowEntityExpansion:true});
  assert.equal(run({parties:[{id:"b",name:"Party B",support:{percent:15}}]}).ok,false);
  assert.equal(run({parties:[{id:"b",name:"Party B",support:{percent:10}}]}).ok,true);
  existingActor.parties.push({id:"legacy",name:"Legacy party",support:{percent:20}});
  assert.equal(run({parties:[{id:"a",publicDescription:"Authored legacy shares preserved"}]}).ok,true);
  assert.equal(run({parties:[{id:"b",name:"Party B",support:{percent:1}}]}).ok,false);
});
