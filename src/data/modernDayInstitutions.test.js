/*! Open Historia — Modern Day institution tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModernDayInstitutions } from "./modernDayInstitutions.js";
import { EARTH_HISTORY_2014_Q1_MEMBERSHIP_SNAPSHOT as snapshot } from "./institutionReferencePacks/earthHistory.js";
import { normalizeInstitutions, resolveInstitutionRecord, validateInstitutionTemporalBaseline } from "../runtime/institutions.js";
import { validateInstitutionCharterDraft } from "../runtime/institutionCharterAuthoring.js";
import { institutionCanTableProposal, institutionEligibleVoters } from "../runtime/institutionalGovernance.js";
import { defendersOf } from "../runtime/alliances.js";

const opening = JSON.parse(readFileSync(new URL("../../server/seed/default/world.json", import.meta.url), "utf8"));
const world = { ...opening, agreements: [], institutions: buildModernDayInstitutions(opening) };
const find = name => resolveInstitutionRecord(world, name);
const status = (name, country) => find(name).members.find(row => row.polity === country)?.status;
const voters = name => institutionEligibleVoters(find(name), find(name).charter.votingRule);

test("Modern Day opens with unique Russian and English identities and native voting rules", () => {
  const expected = [
    ["НАТО", "NATO", 28], ["ЕС", "EU", 28], ["ОДКБ", "CSTO", 6], ["СНГ", "CIS", 11],
    ["В4", "V4", 4], ["АСЕАН", "ASEAN", 10], ["АС", "AU", 54], ["ССАГПЗ", "GCC", 6],
    ["ОБСЕ", "OSCE", 55], ["ООН", "UN", 192], ["ЛАГ", "Arab League", 22],
    ["БРИКС", "BRICS", 5], ["ШОС", "SCO", 12], ["ЕАЭС", "EAEU", 5],
    ["Большая семёрка", "G7", 7], ["Большая двадцатка", "G20", 19], ["АТЭС", "APEC", 20],
    ["ОПЕК", "OPEC", 13], ["МЕРКОСУР", "MERCOSUR", 5], ["Совет Европы", "CoE", 46],
  ];
  assert.equal(Object.keys(world.institutions.byId).length, expected.length);
  for (const [ru, en, size] of expected) {
    const org = find(ru);
    assert.equal(org.shortName, en, ru);
    assert.equal(org.status, "active");
    assert.equal(find(en).id, org.id);
    assert.equal(org.members.length, size, en);
    assert.equal(validateInstitutionCharterDraft(org.charter), "");
    for (const rule of [org.charter.votingRule, org.charter.lifecycle.approvalRule]) {
      assert.notEqual(rule.type, "unspecified");
      assert.ok(institutionEligibleVoters(org, rule).length, en);
    }
    for (const member of org.members) {
      assert.ok(Object.hasOwn(world.polityOverrides, member.polity), member.polity);
      assert.ok(validateInstitutionTemporalBaseline({
        institution: org, scenarioDate: "2016-01-01", membershipDate: member.sinceDate,
      }).valid, org.name + " " + member.polity);
    }
  }
  assert.equal(find("Организация Договора о коллективной безопасности").id, find("CSTO").id);
  assert.equal(find("Warsaw Pact"), null);
  assert.deepEqual(normalizeInstitutions(world.institutions, world), world.institutions);
});

test("Only represented 2016 economies and states take seats in international forums", () => {
  assert.equal(status("G7", "Russia"), undefined);
  assert.equal(status("G20", "Russia"), "member");
  assert.equal(status("G20", "European Union"), undefined);
  assert.equal(status("APEC", "Taiwan"), "member");
  assert.equal(status("APEC", "Hong Kong"), undefined);
  assert.equal(status("OPEC", "Indonesia"), "member");
  assert.equal(status("OPEC", "Gabon"), undefined);
  assert.equal(status("MERCOSUR", "Venezuela"), "member");
  assert.equal(status("CoE", "Russia"), "member");
  assert.equal(status("CoE", "Monaco"), undefined);
  assert.equal(status("CoE", "Belarus"), undefined);
  assert.equal(status("EU", "United Kingdom"), "member");
});

test("The 2016 opening respects suspensions, non-voting observers and the OSCE participant vote", () => {
  for (const country of ["Burkina Faso", "Egypt", "Guinea-Bissau"]) assert.equal(status("AU", country), "member");
  assert.equal(status("AU", "Central African Republic"), "suspended");
  assert.equal(status("Arab League", "Syria"), "suspended");
  for (const country of ["Belarus", "India", "Pakistan"]) {
    assert.equal(status("SCO", country), "observer");
    assert.ok(!institutionCanTableProposal(find("SCO"), country));
  }
  assert.equal(status("CIS", "Ukraine"), "participant");
  assert.equal(status("CIS", "Turkmenistan"), "associate");
  assert.equal(status("UN", "Palestine"), "observer");
  assert.equal(voters("UN").length, 191);
  assert.equal(voters("OSCE").length, 55);
  assert.ok(institutionCanTableProposal(find("OSCE"), "Russia"));
  assert.deepEqual(voters("EAEU"), ["Armenia", "Belarus", "Kazakhstan", "Kyrgyzstan", "Russia"]);
  assert.deepEqual(voters("CSTO"), [...voters("EAEU"), "Tajikistan"]);
  assert.deepEqual(defendersOf(world, "Russia").map(row => row.ally).sort(), voters("CSTO").filter(name => name !== "Russia"));
  assert.equal(defendersOf(world, "Poland").length, 27);
});

test("Opening records do not mutate a campaign or the reference pack and cannot add missing states", () => {
  const copy = structuredClone(opening);
  delete copy.polityOverrides.Armenia;
  const before = structuredClone(copy);
  const institutions = buildModernDayInstitutions(copy);
  assert.ok(!Object.values(institutions.byId).some(org => org.members.some(row => row.polity === "Armenia")));
  assert.deepEqual(copy, before);
  assert.equal(snapshot.memberships["african-union"]["Arab Republic of Egypt"].status, "suspended");
  assert.equal(snapshot.memberships["shanghai-cooperation-organisation"]["Republic of Belarus"], undefined);
  assert.deepEqual(buildModernDayInstitutions(opening), world.institutions);
});
