import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  INSTITUTION_KINDS, INSTITUTION_LIFECYCLE_CASE_KINDS, INSTITUTION_LIFECYCLE_CASE_STATUSES,
  INSTITUTION_MEMBER_ROLES, INSTITUTION_MEMBER_STATUSES,
} from "../../runtime/institutions.js";
import {
  institutionCaseLabel, institutionKindLabel, institutionMembershipDisplayLabel, institutionPortfolioStatus,
} from "./institutionMembershipPresentation.js";

const catalog = new Set(JSON.parse(readFileSync(new URL("../../../public/lang/catalog-en.json", import.meta.url), "utf8")));

test("specific membership status takes precedence over a generic institution role", () => {
  assert.equal(institutionMembershipDisplayLabel({ status: "observer", role: "member" }), "observer");
  assert.equal(institutionMembershipDisplayLabel({ status: "candidate", role: "member" }), "candidate");
  assert.equal(institutionMembershipDisplayLabel({ status: "associate", role: "member" }), "associate");
  assert.equal(institutionMembershipDisplayLabel({ status: "participant", role: "member" }), "participant");
  assert.equal(institutionMembershipDisplayLabel({ status: "suspended", role: "leader" }), "suspended");
});

test("full members still display their canonical role", () => {
  assert.equal(institutionMembershipDisplayLabel({ status: "member", role: "member" }), "member");
  assert.equal(institutionMembershipDisplayLabel({ status: "member", role: "leader" }), "leader");
  assert.equal(institutionMembershipDisplayLabel({ status: "member", role: "leading-member" }), "leading member");
  assert.equal(institutionMembershipDisplayLabel({}), "member");
});

test("every organization, case and standing maps to a whole catalog phrase", () => {
  const labels = INSTITUTION_KINDS.map(institutionKindLabel);
  assert.equal(new Set(labels).size, INSTITUTION_KINDS.length);
  assert.equal(institutionKindLabel("international_organization"), "International organization");
  assert.equal(institutionKindLabel("defense_pact"), "Defence pact");
  assert.equal(institutionKindLabel("constructor"), "Other");
  assert.equal(institutionKindLabel(), "Other");
  assert.equal(institutionCaseLabel("pending-approval"), "Awaiting approval");
  assert.equal(institutionCaseLabel("application"), "Membership application");
  const terms = [
    ...labels,
    ...INSTITUTION_LIFECYCLE_CASE_KINDS.map(institutionCaseLabel),
    ...INSTITUTION_LIFECYCLE_CASE_STATUSES.map(institutionCaseLabel),
    ...INSTITUTION_MEMBER_STATUSES.map(status => institutionMembershipDisplayLabel({ status }, value => value)),
    ...INSTITUTION_MEMBER_ROLES.map(role => institutionMembershipDisplayLabel({ role }, value => value)),
  ];
  for (const term of terms) {
    assert.match(term, /^[A-Z][a-z ]+$/);
    assert.ok(catalog.has(term), term);
  }
});

test("country cards show the current standing first and distinguish former members from applicants", () => {
  const calls = [];
  const t = (key, params = {}) => {
    calls.push(key);
    return "[" + key.replace("{{action}}", params.action) + "]";
  };
  const entry = { history: [{ action: "left" }, { action: "expelled" }] };
  assert.equal(institutionPortfolioStatus({ ...entry, member: { status: "observer", role: "leader" } }, t), "[Observer]");
  assert.equal(institutionPortfolioStatus({ ...entry, member: { status: "member", role: "leading-member" } }, t), "[Leading member]");
  assert.equal(institutionPortfolioStatus(entry, t), "[former member · [Expulsion]]");
  assert.equal(institutionPortfolioStatus({ history: [{ action: "left" }] }, t), "[former member · [Withdrawal]]");
  assert.equal(institutionPortfolioStatus({ history: [{ action: "applied" }] }, t), "[Membership application]");
  assert.equal(institutionPortfolioStatus({}, t), "[History]");
  for (const term of calls) assert.ok(catalog.has(term), term);
});
