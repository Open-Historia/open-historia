import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCountryStatSheet, firstStatAssessmentBasisMatches } from "./countryStats.js";
import { applyCountryStatPatchToWorld } from "./gameState.js";
import {
  standardStatsMutationError,
  standardStatsPreviousSummary,
  standardGameMasterPatchForApply,
} from "./countryStatsOwnership.js";

test("Brazil GM inflation regression: rejects standard inflation stored as customStats", () => {
  const wrong = { countryStatPatches: [{
    country: "Brazil",
    patch: { customStats: { inflation: 7 } },
    eventIndexes: [],
  }] };
  assert.match(standardStatsMutationError("gameMaster", wrong),
    /countryStatPatches\[0\]\.patch\.customStats.*inflation.*economy/i);
  assert.deepEqual(wrong.countryStatPatches[0].patch, { customStats: { inflation: 7 } },
    "validation must not move or silently reinterpret a GM transaction");
  assert.equal(standardStatsMutationError("gameMaster", { countryStatPatches: [{
    country: "Brazil", patch: { economy: { inflation: 7 } },
  }] }), "");
});

test("GM standard/custom ownership: only legacy live intelligence alias survives standard GM validation", () => {
  const intelligence = { countryStatPatches: [{ patch: { customStats: { intelligenceService: 67 } } }] };
  assert.equal(standardStatsMutationError("gameMaster", intelligence), "");
  for (const value of [-1, 101, 40.5, "45", null]) {
    assert.match(standardStatsMutationError("gameMaster", { countryStatPatches: [{
      patch: { customStats: { intelligenceService: value } },
    }] }), /intelligenceService/);
  }
  assert.match(standardStatsMutationError("gameMaster", { countryStatPatches: [{
    patch: { customStats: { intelligenceService: 40, inflation: 7 } },
  }] }), /inflation/);
  assert.match(standardStatsMutationError("gameMaster", { countryStatPatches: [{
    patch: { customStats: {} },
  }] }), /customStats/);
  assert.match(standardStatsMutationError("gameMaster", { events: [{
    impacts: { polityChanges: [{ stats: { customStats: { inflation: 7 } } }] },
  }] }), /events\[0\].*customStats.*inflation/);
  assert.match(standardStatsMutationError("jumpForward", { events: [{
    impacts: { polityChanges: [{ stats: { customStats: { inflation: 7 } } }] },
  }] }), /customStats.*inflation/);
});

test("standard GM Apply routes intelligence alias exclusively to native capability owner", () => {
  const standard = { economy: { inflation: 7 }, customStats: { intelligenceService: 65 }, stability: 45 };
  assert.deepEqual(standardGameMasterPatchForApply(standard), {
    economy: { inflation: 7 }, stability: 45,
  });
  assert.deepEqual(standard.customStats, { intelligenceService: 65 });
  assert.deepEqual(standardGameMasterPatchForApply({ customStats: { intelligenceService: 65 } }), {});
  assert.throws(() => standardGameMasterPatchForApply({ customStats: { inflation: 7 } }), /inflation/);
  assert.deepEqual(standardGameMasterPatchForApply({ economy: { inflation: 7 } }), { economy: { inflation: 7 } });
});

test("standard Stats previous context omits invalid sidecar without changing persisted save or its economy", () => {
  const legacy = {
    capital: "Brasilia", economy: { inflation: 8.5, gdp: 1935000000000 },
    customStats: { inflation: 7 }, territorialComponents: [{ id: "BR-1", population: 200 }],
    continuity: { stateFingerprint: "keep" }, indices: { foodAutonomy: 80 },
  };
  const previous = structuredClone(legacy);
  const summary = standardStatsPreviousSummary(legacy);
  assert.deepEqual(summary.economy, previous.economy);
  assert.deepEqual(summary.continuity, previous.continuity);
  assert.equal("customStats" in summary, false);
  assert.equal("territorialComponents" in summary, false);
  assert.deepEqual(legacy, previous, "normalizing prompt context must not mutate or repair a live save");
});

test("first national assessment can land after independent military initialization without rerolling or losing ratings",()=>{
 const country="Latvia",patch={backend:{population:1800000,gdp:42000000000,budgetBalance:0},customStats:{nationalStability:64}};
 for(const initial of [undefined,{population:{total:1800000}},{population:{total:1800000},military:{quality:61}}]){
  const world={countryStats:initial?{[country]:structuredClone(initial)}:{}};
  const previous=normalizeCountryStatSheet(world.countryStats[country]);
  applyCountryStatPatchToWorld(world,country,{military:{technology:75,readiness:0}});
  const now=normalizeCountryStatSheet(world.countryStats[country]);
  assert.notDeepEqual(now,previous,"the previous whole-sheet guard would reject this first reading");
  assert.equal(firstStatAssessmentBasisMatches(previous,now,patch,{allowMilitaryInitialization:true}),true);
  assert.equal(firstStatAssessmentBasisMatches(previous,now,patch),false,"other assessments retain exact matching");
  const final=applyCountryStatPatchToWorld(world,country,patch);
  assert.equal(final.population.total,1800000);
  assert.equal(final.economy.gdp,42000000000);
  assert.equal(final.economy.budgetBalance,0);
  assert.equal(final.customStats.nationalStability,64);
  assert.equal(final.military.technology,75);
  assert.equal(final.military.readiness,0);
  if(initial?.military)assert.equal(final.military.quality,61);
 }
});

test("first assessment reconciliation never accepts changed, removed, or overlapping canonical data",()=>{
 const previous=normalizeCountryStatSheet({population:{total:1800000},economy:{gdp:42000000000},customStats:{nationalStability:64},military:{quality:61},continuity:{assessedDate:"2026-01-01"}});
 const good=normalizeCountryStatSheet({...previous,military:{quality:61,readiness:0}});
 const options={allowMilitaryInitialization:true};
 assert.equal(firstStatAssessmentBasisMatches(previous,good,{economy:{inflation:7},military:{quality:61}},options),true);
 assert.equal(firstStatAssessmentBasisMatches(previous,good,{military:{readiness:0}},options),false);
 assert.equal(firstStatAssessmentBasisMatches(previous,good,{military:{quality:62}},options),false);
 for(const changed of [
   {...good,population:{total:1790000}},
   {...good,economy:{gdp:43000000000}},
   {...good,customStats:{nationalStability:65}},
   {...good,continuity:{assessedDate:"2026-01-02"}},
   {...good,military:{quality:62,readiness:0}},
   {...good,military:{readiness:0}},
   {...good,territorialScope:"nonterritorial"},
 ]){
  assert.equal(firstStatAssessmentBasisMatches(previous,normalizeCountryStatSheet(changed),{},options),false);
 }
 assert.equal(firstStatAssessmentBasisMatches(null,normalizeCountryStatSheet({population:{total:1800000},military:{quality:61}}),{},options),false,"an overlapping first population estimate is a genuine conflict");
 assert.equal(firstStatAssessmentBasisMatches(previous,previous,{},options),true);
});
