// Run: node --test src/runtime/politicalPresentation.test.js
//
// politicalPresentation.js decides what the political landscape chart in a
// country's overview draws (PoliticalOverview in stats.jsx): which mode, which
// parties get a slice of their own, what folds into "Other", and how a profile
// whose numbers add up past 100 is still drawn as one whole pie.

import test from "node:test";
import assert from "node:assert/strict";
import {
  buildExecutiveOfficePresentation,
  buildGovernmentPartyPresentation,
  buildPoliticalLandscape,
  buildPoliticalLandscapeViews,
  buildPoliticalPartyLandscape,
  buildPoliticalPowerStructure,
  getPoliticalLandscapeMeta,
} from "./politicalPresentation.js";

const party = (name, percent, extra = {}) => ({ name, support: { percent }, ...extra });
const sliceNames = (landscape) => landscape.slices.map((slice) => slice.name);
const sum = (values) => values.reduce((total, value) => total + value, 0);

// ---------------------------------------------------------------------------
// Which chart

test("a profile with parties and no representation is electoral", () => {
  const meta = getPoliticalLandscapeMeta({ parties: [party("A", 50)] });
  assert.equal(meta.representation, "electoral");
  assert.equal(meta.mode, "party");
  assert.equal(meta.metricLabel, "support");
});

test("a profile with nothing mapped says so", () => {
  const meta = getPoliticalLandscapeMeta({});
  assert.equal(meta.representation, "none");
  assert.equal(meta.mode, "none");
  const landscape = buildPoliticalLandscape({});
  assert.deepEqual(landscape.slices, []);
  assert.deepEqual(landscape.entries, []);
  assert.equal(landscape.hasQuantitativeValues, false);
});

test("power blocs under representation none draw a power structure", () => {
  const meta = getPoliticalLandscapeMeta({
    politicalSystem: { representation: "none" },
    powerBlocs: [{ name: "The army" }],
  });
  assert.equal(meta.mode, "power");
  assert.equal(meta.subtitle, "Political actors and institutions shaping the regime");
});

test("court, party-state and unknown representations are power structures", () => {
  for (const representation of ["court_factions", "party_state", "military_factions", "something new"]) {
    const meta = getPoliticalLandscapeMeta({ politicalSystem: { representation } });
    assert.equal(meta.mode, "power", representation);
    assert.equal(meta.representation, representation);
    assert.equal(meta.metricLabel, "influence");
  }
});

// ---------------------------------------------------------------------------
// Electoral: slices and "Other"

test("a two-percent coalition partner keeps its own slice (PWV2-007)", () => {
  const landscape = buildPoliticalLandscape({
    parties: [party("A", 40), party("B", 30), party("C", 20), party("D", 3), party("E", 2)],
    government: { rulingParty: "A", coalition: ["E"] },
  });
  assert.equal(landscape.mode, "party");
  assert.deepEqual(sliceNames(landscape), ["A", "B", "C", "E", "Other"]);
  const partner = landscape.slices.find((slice) => slice.name === "E");
  assert.equal(partner.coalition, true);
  assert.equal(landscape.slices.find((slice) => slice.name === "A").ruling, true);
  // D is small and plays no part in government, so it folds into Other with the unlisted 5%.
  const other = landscape.slices.find((slice) => slice.isOther);
  assert.deepEqual(other.members.map((member) => member.name), ["D"]);
  assert.equal(other.support, 8);
  assert.equal(other.unlistedSupport, 5);
  assert.notEqual(landscape.entries, landscape.slices);
  assert.deepEqual(landscape.entries.map((entry) => entry.name), ["A", "B", "C", "D", "E", "Other political support"]);
  assert.equal(landscape.hasQuantitativeValues, true);
});

test("a governing party is kept past the slice limit, a small outsider is not", () => {
  const parties = ["A", "B", "C", "D", "E", "F"].map((name, index) => party(name, 20 - index * 2));
  parties.push(party("Partner", 1, { coalition: true }), party("Outsider", 1));
  const landscape = buildPoliticalPartyLandscape({ parties }, { maxNamedSlices: 6 });
  assert.ok(sliceNames(landscape).includes("Partner"));
  assert.ok(!sliceNames(landscape).includes("Outsider"));
  const other = landscape.slices.find((slice) => slice.isOther);
  assert.deepEqual(other.members.map((member) => member.name), ["Outsider"]);
});

test("the three largest parties always get a slice, however small", () => {
  const landscape = buildPoliticalPartyLandscape({
    parties: [party("A", 3), party("B", 2), party("C", 1), party("D", 1)],
  });
  assert.deepEqual(sliceNames(landscape), ["A", "B", "C", "Other"]);
});

// The roster's catch-all row was found by its English name ("Others",
// "Independents"), so "Autres" or "Прочие" was charted as a party of its own.
// It is the row marked residual, in every language alike.
test("the roster's residual row merges into the one Other slice, whatever it is called", () => {
  for (const name of ["Others", "Autres", "Прочие"]) {
    const landscape = buildPoliticalPartyLandscape({
      parties: [party("A", 50), party(name, 10, { residual: true }), party("B", 30)],
    });
    assert.deepEqual(sliceNames(landscape), ["A", "B", "Other"], name);
    const other = landscape.slices.find((slice) => slice.isOther);
    assert.equal(other.support, 20);
    assert.equal(other.unlistedSupport, 10);
    assert.deepEqual(other.members.map((member) => member.name), [name]);
  }
  // A party merely named "Others" is a party like any other.
  const named = buildPoliticalPartyLandscape({ parties: [party("A", 50), party("Others", 10), party("B", 30)] });
  assert.ok(sliceNames(named).includes("Others"));
});

test("support that adds up past 100 keeps its labels but draws as one whole pie", () => {
  const landscape = buildPoliticalPartyLandscape({
    parties: [party("A", 70), party("B", 60), party("C", 150)],
  });
  assert.deepEqual(landscape.slices.map((slice) => slice.support), [100, 70, 60]);
  assert.ok(!landscape.slices.some((slice) => slice.isOther));
  assert.ok(Math.abs(sum(landscape.slices.map((slice) => slice.chartPercent)) - 100) < 1e-9);
  assert.ok(Math.abs(landscape.slices[0].chartPercent - (100 / 230) * 100) < 1e-9);
  assert.equal(landscape.totalKnownSupport, 100);
});

test("parties with no support figures are listed but not charted", () => {
  const landscape = buildPoliticalLandscape({
    parties: [{ name: "Quiet" }, party("Silent", 0), { name: "" }, "not a party"],
  });
  assert.deepEqual(landscape.slices, []);
  assert.deepEqual(landscape.entries.map((entry) => entry.name), ["Quiet", "Silent"]);
  assert.equal(landscape.hasQuantitativeValues, false);
});

test("an estimated figure marks the landscape approximate", () => {
  for (const basis of ["generated-estimate", "native-fallback-estimate"]) {
    const landscape = buildPoliticalPartyLandscape({
      parties: [party("A", 60), { name: "B", support: { percent: 30, basis } }],
    });
    assert.equal(landscape.isApproximate, true, basis);
  }
});

// The badge reads the game's own two estimate bases exactly. A basis written in words ("approximate", "estimation",
// "geschätzt") is none of them, in English as in any language, and a figure the campaign derived is exact.
test("only the game's own estimate bases mark a figure approximate, never words in a basis", () => {
  for (const basis of ["campaign-derived", "authored", "approximate", "estimate", "generated estimate", "estimation", "geschätzt", ""]) {
    const landscape = buildPoliticalPartyLandscape({
      parties: [party("A", 60), { name: "B", support: { percent: 30, basis } }],
    });
    assert.equal(landscape.isApproximate, false, basis || "(none)");
  }
});

// ---------------------------------------------------------------------------
// Power structures

test("power blocs sort by influence, then by label, and the rest is Other", () => {
  const structure = buildPoliticalPowerStructure({
    powerBlocs: [
      { name: "Clergy", influence: { label: "weak" } },
      { name: "Army", influence: { percent: 45 } },
      { name: "Court", influence: { label: "Very strong" } },
      { name: "Nobles", influence: { percent: 30 } },
    ],
  });
  assert.deepEqual(structure.blocs.map((bloc) => bloc.name), ["Army", "Nobles", "Court", "Clergy"]);
  assert.deepEqual(structure.slices.map((slice) => slice.name), ["Army", "Nobles", "Other"]);
  assert.equal(structure.slices[2].influence, 25);
  assert.equal(structure.slices[2].displayValue, "25%");
  assert.deepEqual(structure.entries.map((entry) => entry.name), ["Army", "Nobles", "Court", "Clergy", "Other"]);
  assert.equal(structure.hasQuantitativeInfluence, true);
});

test("a party state with no power blocs charts its parties' influence", () => {
  const landscape = buildPoliticalLandscape({
    politicalSystem: { representation: "party_state" },
    parties: [
      { name: "The Party", influence: { percent: 80, basis: "generated-estimate" } },
      { name: "Allied bloc", influence: { percent: 12.5 } },
    ],
  });
  assert.equal(landscape.mode, "power");
  assert.deepEqual(landscape.slices.map((slice) => slice.name), ["The Party", "Allied bloc", "Other"]);
  assert.equal(landscape.slices[1].displayValue, "12.5%");
  const other = landscape.slices[2];
  assert.equal(other.id, "__other_party_state__");
  assert.equal(other.influence, 7.5);
  assert.equal(other.influenceApproximate, true);
  assert.equal(landscape.totalKnownPercent, 92.5);
  assert.equal(landscape.isApproximate, true);
});

test("a party state that has power blocs charts the blocs instead", () => {
  const landscape = buildPoliticalLandscape({
    politicalSystem: { representation: "party_state" },
    parties: [{ name: "The Party", influence: { percent: 80 } }],
    powerBlocs: [{ name: "Security services", influence: { percent: 100 } }],
  });
  assert.deepEqual(landscape.slices.map((slice) => slice.name), ["Security services"]);
});

// ---------------------------------------------------------------------------
// Who governs

test("the government line names one party or a coalition, each once", () => {
  const single = buildGovernmentPartyPresentation({
    parties: [{ id: "p1", name: "Labour" }],
    government: { rulingParty: "Labour", rulingPartyIds: ["p1"] },
  });
  assert.deepEqual(single, { ids: ["p1"], names: ["Labour"], label: "Government" });

  const coalition = buildGovernmentPartyPresentation({
    parties: [{ id: "p1", name: "Labour" }, { id: "p2", name: "Greens", shortName: "GRN" }],
    government: { rulingPartyIds: ["p1"], coalition: ["GRN"] },
  });
  assert.deepEqual(coalition.names, ["Labour", "Greens"]);
  assert.equal(coalition.label, "Governing coalition");

  assert.deepEqual(buildGovernmentPartyPresentation({}), { ids: [], names: [], label: "" });
});

test("mixed electoral profile exposes separate party and bloc views without changing representation", () => {
  const profile = {
    politicalSystem: { representation: "electoral" },
    parties: [{ id: "p", name: "Democratic Party", support: { percent: 40 } }],
    powerBlocs: [
      { id: "tech", name: "Silicon Valley Billionaires", kind: "elite_factions", influence: { percent: 60, basis: "scenario" }, internalStrategy: "hidden" },
      { id: "army", name: "Military establishment", influence: { label: "strong" } },
    ],
  };
  const before = structuredClone(profile);
  const views = buildPoliticalLandscapeViews(profile);
  assert.equal(views.defaultView, "parties");
  assert.equal(views.canSwitch, true);
  assert.equal(views.parties.mode, "party");
  assert.deepEqual(views.parties.entries.map((entry) => entry.name), ["Democratic Party", "Other political support"]);
  assert.equal(views.blocs.mode, "power");
  assert.equal(views.blocs.source, "blocs");
  assert.deepEqual(views.blocs.entries.map((entry) => entry.name), ["Silicon Valley Billionaires", "Military establishment"]);
  assert.equal(views.blocs.entries[0].influence, 60);
  assert.equal(views.blocs.entries[1].influence, null);
  assert.equal(views.blocs.entries[1].displayValue, "strong");
  assert.ok(!("internalStrategy" in views.blocs.entries[0]), "power view must whitelist visible fields");
  assert.deepEqual(profile, before, "the view must not rewrite representation or actor state");
});

test("independent bloc strengths never synthesize a complementary Other bloc or normalized shares", () => {
  const views = buildPoliticalLandscapeViews({
    politicalSystem: { representation: "elite_factions" },
    powerBlocs: [
      { name: "Capital", influence: { percent: 80 } },
      { name: "Security", influence: { percent: 70 } },
      { name: "Church", influence: { label: "moderate" } },
    ],
  });
  assert.equal(views.defaultView, "blocs");
  assert.equal(views.canSwitch, false);
  assert.deepEqual(views.blocs.entries.map((entry) => entry.influence), [80, 70, null]);
  assert.deepEqual(views.blocs.entries.map((entry) => entry.name), ["Capital", "Security", "Church"]);
  assert.ok(!views.blocs.entries.some((entry) => entry.isOther));
});

test("electoral polity with only known blocs offers that view without fake parties", () => {
  const views = buildPoliticalLandscapeViews({
    politicalSystem: { representation: "electoral" },
    powerBlocs: [{ id: "army", name: "Army", influence: { percent: 45 } }],
  });
  assert.equal(views.defaultView, "blocs");
  assert.equal(views.parties, null);
  assert.equal(views.canSwitch, false);
});

test("party state with no bloc roster retains the canonical party-influence fallback", () => {
  const views = buildPoliticalLandscapeViews({
    politicalSystem: { representation: "party_state" },
    parties: [{ id: "vanguard", name: "Vanguard Party", influence: { percent: 75 } }],
  });
  assert.equal(views.defaultView, "blocs");
  assert.equal(views.canSwitch, false);
  assert.equal(views.blocs.source, "party-influence");
  assert.equal(views.blocs.entries[0].influence, 75);
  assert.equal(views.blocs.entries[0].name, "Vanguard Party");
});

test("no political rosters gives no fabricated view; qualitative-only blocs still appear", () => {
  const empty = buildPoliticalLandscapeViews({ politicalSystem: { representation: "none" } });
  assert.deepEqual(empty, { parties: null, blocs: null, defaultView: "", canSwitch: false });
  const qualitative = buildPoliticalLandscapeViews({
    politicalSystem: { representation: "military_factions" },
    powerBlocs: [{ name: "General Staff", influence: { label: "very strong" } }],
  });
  assert.equal(qualitative.blocs.entries.length, 1);
  assert.equal(qualitative.blocs.entries[0].influence, null);
  assert.equal(qualitative.blocs.entries[0].displayValue, "very strong");
  assert.equal(qualitative.blocs.hasQuantitativeValues, false);
});

test("all named tiny opposition parties remain inspectable outside the compact chart", () => {
  const profile = { politicalSystem: { representation: "electoral" }, parties: [
    party("Major", 70, { id: "major" }),
    party("Second", 15, { id: "second" }),
    party("Third", 7, { id: "third" }),
    party("Green Minority", 2, { id: "green", publicDescription: "Ecological reformers", politicalPosition: "Green left" }),
    party("Local Reform", 1, { id: "local", publicDescription: "Regional activists" }),
    party("Tiny", 0, { id: "tiny" }),
  ] };
  const view = buildPoliticalLandscapeViews(profile).parties;
  assert.deepEqual(view.slices.map((p) => p.name), ["Major", "Second", "Third", "Other"]);
  assert.deepEqual(view.entries.map((p) => p.name), ["Major", "Second", "Third", "Green Minority", "Local Reform", "Tiny", "Other political support"]);
  assert.equal(view.entries.find((p) => p.id === "green").publicDescription, "Ecological reformers");
  assert.equal(view.entries.find((p) => p.id === "green").politicalPosition, "Green left");
  assert.equal(view.entries.find((p) => p.id === "tiny").support, 0);
  assert.equal(view.entries.at(-1).support, 5);
});
test("authored residual party remains inspectable separately from genuinely unlisted support", () => {
  const view = buildPoliticalLandscapeViews({ parties: [
    party("Large", 75, { id: "large" }),
    party("Others", 20, { id: "other-authored", publicDescription: "Recorded independents", residual: true }),
  ] }).parties;
  assert.deepEqual(view.entries.map((p) => p.name), ["Large", "Others", "Other political support"]);
  assert.equal(view.entries[1].publicDescription, "Recorded independents");
  assert.equal(view.entries[2].support, 5);
  assert.deepEqual(view.slices.map((p) => p.name), ["Large", "Other"]);
});

test("executive office presentation never promotes a generic or stale Stats leader into a vacant office",()=>{
  assert.deepEqual(buildExecutiveOfficePresentation({government:{headOfGovernment:"New Prime Minister"},leader:{name:"New Prime Minister",office:"headOfGovernment"}},"Former President"),{headOfState:"",headOfGovernment:"New Prime Minister",leader:""});
  assert.deepEqual(buildExecutiveOfficePresentation({government:{headOfState:"President",headOfGovernment:"President"}},"Old"),{headOfState:"President",headOfGovernment:"President",leader:""});
  assert.deepEqual(buildExecutiveOfficePresentation({government:{},leader:"General"},"Old"),{headOfState:"",headOfGovernment:"",leader:"General"});
  assert.deepEqual(buildExecutiveOfficePresentation({government:{} },"Old"),{headOfState:"",headOfGovernment:"",leader:""});
  assert.deepEqual(buildExecutiveOfficePresentation(null,"Legacy"),{headOfState:"",headOfGovernment:"",leader:"Legacy"});
});
