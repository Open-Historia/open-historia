import assert from "node:assert/strict";
import test from "node:test";
import { applyInstitutionLifecycleCommandCore } from "../../runtime/institutionLifecycleCore.js";
import { applyInstitutionGovernanceCommand } from "../../runtime/institutionalGovernance.js";
import { advisorInstitutionReview as review, advisorMembershipCommand, buildInstitutionDrafts } from "./advisorInstitutionDrafts.js";
import { parseAdvisorReply } from "./advisorReply.js";

const date = "2016-01-01";
const setup = (invitees = []) => {
  const { world, institution } = applyInstitutionLifecycleCommandCore({
    world: { polityOverrides: {
      Russia: { name: "Russia" }, Kazakhstan: { name: "Kazakhstan" }, Kyrgyzstan: { name: "Kyrgyzstan" },
    } },
    playerCountry: "Russia", date,
    command: {
      type: "found", name: "Collective Security Treaty Organization", shortName: "CSTO",
      kind: "security_alliance", purpose: ["Exercises"], invitees, minimumFoundingMembers: 1 + invitees.length,
      authority: "player",
    },
  });
  const record = world.institutions.byId[institution.id];
  record.aliases = ["ОДКБ", "Организация Договора о коллективной безопасности"];
  return { world, record, institutionId: record.id };
};
const chat = draft => parseAdvisorReply("```institutiondraft\n" + JSON.stringify([draft]) + "\n```").institutionDrafts[0];
const commit = (draft, world, playerCountry) => {
  const preview = review(chat(draft), world, playerCountry);
  const command = advisorMembershipCommand(review(chat(draft), world, playerCountry, preview));
  return applyInstitutionLifecycleCommandCore({ world, playerCountry, command, date });
};
const invite = { type: "invite", institutionId: "ОДКБ", polity: "Казахстан", requestedStatus: "member", reason: "Учения" };

test("Existing organizations accept only exact, unique aliases and localized recipients before confirmation", () => {
  const { world, record, institutionId } = setup();
  const untouched = structuredClone(world);
  for (const id of ["одкб", "CSTO", institutionId, record.name, record.aliases[1]]) {
    const preview = review({ ...invite, institutionId: id, polity: "哈萨克斯坦" }, world, "Russia");
    assert.equal(preview.institutionId, institutionId);
    assert.equal(preview.polity, "Kazakhstan");
    assert.equal(preview.accessionMode, "approval");
  }
  assert.deepEqual(world, untouched);
  const result = commit(invite, world, "Russia");
  assert.equal(result.lifecycleCase.polity, "Kazakhstan");
  assert.equal(result.lifecycleCase.status, "pending");
  assert.equal(result.institution.members.length, 1);
  assert.throws(() => review(invite, result.world, "Russia"), /pending membership/);
  assert.throws(() => review({ ...invite, polity: "Каз" }, world, "Russia"), /Unknown polity/);
  assert.throws(() => review({ ...invite, institutionId: "ОДК" }, world, "Russia"), /Unknown institution/);
  assert.throws(() => review(invite, world, "Kyrgyzstan"), /active participant/);
  world.institutions.byId.other = { id: "other", name: "other", aliases: ["ОДКБ"] };
  assert.throws(() => review(invite, world, "Russia"), /ambiguous/);
});

test("Only the player may apply, subject to current charter, status and outstanding cases", () => {
  const { world, record } = setup();
  const apply = { type: "apply", institutionId: "CSTO", requestedStatus: "observer" };
  const preview = review(apply, world, "Kazakhstan");
  assert.equal(preview.polity, "Kazakhstan");
  const application = commit(apply, world, "Kazakhstan");
  assert.equal(application.lifecycleCase.status, "pending-approval");
  assert.equal(application.lifecycleCase.requestedStatus, "observer");
  assert.throws(() => review(apply, application.world, "Kazakhstan"), /pending membership/);
  assert.throws(() => review(apply, world, "Russia"), /charter/);
  record.charter.lifecycle.accession.mode = "direct";
  assert.throws(() => review(apply, world, "Kazakhstan", preview), /changed/);
  const direct = commit(apply, world, "Kazakhstan");
  assert.equal(direct.institution.members.find(m => m.polity === "Kazakhstan").status, "observer");
  assert.equal(review({ ...apply, requestedStatus: "member" }, direct.world, "Kazakhstan").requestedStatus, "member");
  record.charter.lifecycle.accession.allowedStatuses = ["member"];
  assert.throws(() => review(apply, world, "Kazakhstan"), /charter/);
  record.charter.lifecycle.accession.mode = "not-permitted";
  assert.throws(() => review(invite, world, "Russia"), /charter/);
  record.members[0].status = "suspended";
  assert.throws(() => review(invite, world, "Russia"), /active participant/);
});

test("Only an incoming open invitation can be answered, using current terms and real accession procedure", () => {
  const { world } = setup();
  const invited = commit(invite, world, "Russia");
  const entry = invited.world.institutions.byId[invited.institution.id].lifecycleCases[invited.lifecycleCase.id];
  entry.terms = "Совместные тренировки";
  const respond = { type: "respond", institutionId: "ОДКБ", caseId: entry.id, decision: "accept" };
  const preview = review(respond, invited.world, "Kazakhstan");
  assert.equal(preview.invitation.terms, entry.terms);
  assert.equal(preview.invitation.initiatedBy, "Russia");
  assert.throws(() => review(respond, invited.world, "Kyrgyzstan"), /no longer open/);
  assert.throws(() => review(respond, invited.world, "Russia"), /no longer open/);
  entry.terms = "Новые условия";
  assert.throws(() => review(respond, invited.world, "Kazakhstan", preview), /changed/);
  for (const [decision, status] of [["accept", "pending-approval"], ["reject", "rejected"], ["delay", "negotiating"], ["seek-observer", "pending-approval"]]) {
    const result = commit({ ...respond, decision }, invited.world, "Kazakhstan");
    assert.equal(result.lifecycleCase.status, status);
    if (decision === "seek-observer") assert.equal(result.lifecycleCase.requestedStatus, "observer");
    if (decision !== "delay") assert.throws(() => review(respond, result.world, "Kazakhstan"), /no longer open/);
  }
  const founding = setup(["Kazakhstan"]);
  const caseId = Object.keys(founding.record.lifecycleCases)[0];
  const accepted = commit({ ...respond, caseId }, founding.world, "Kazakhstan");
  assert.equal(accepted.institution.status, "active");
  assert.equal(accepted.institution.members.length, 2);
});

test("Applications and responses reject injected actors, roles, terms and unsupported operations", () => {
  const apply = { type: "apply", institutionId: "CSTO" };
  const reply = { type: "respond", institutionId: "CSTO", decision: "accept", caseId: "pending" };
  assert.deepEqual(buildInstitutionDrafts([
    { ...apply, polity: "Russia" }, { ...apply, requestedStatus: "suspended" }, { ...apply, authority: "player" },
    { ...reply, actorPolity: "Russia" }, { ...reply, terms: "replacement" }, { ...reply, caseId: "" },
    { ...reply, decision: "join" }, { ...apply, type: "dissolve" }, { ...apply, type: "expel" },
  ]), []);
  const { world } = setup();
  assert.throws(() => review({ ...apply, type: "table-proposal", title: "Test", proposalType: "expulsion" }, world, "Russia"), /unavailable/);
});

test("Proposal and ballot previews use the actual text and rights and reject stale edits, vetoes and second votes", () => {
  const { world, institutionId } = setup();
  const govern = (state, command) => applyInstitutionGovernanceCommand({ world: state, playerCountry: "Russia", institutionId, date, command });
  const table = { type: "table-proposal", institutionId: "ОДКБ", title: "Встреча", summary: "Предложение о встрече" };
  const proposal = review(chat(table), world, "Russia");
  const lodged = govern(world, { type: "lodge-proposal", proposer: "Russia", proposal: { type: proposal.proposalType, title: proposal.title, summary: proposal.summary } });
  const proposalId = lodged.proposal.id;
  const submit = { type: "submit-proposal", institutionId: "CSTO", proposalId };
  const preview = review(submit, lodged.world, "Russia");
  assert.equal(preview.proposal.title, table.title);
  assert.equal(preview.proposal.summary, table.summary);
  const changed = structuredClone(lodged.world);
  changed.institutions.byId[institutionId].proposals[proposalId].summary = "Изменённые условия";
  assert.throws(() => review(submit, changed, "Russia", preview), /changed/);
  const vote = { ...submit, type: "vote", choice: "yes" };
  assert.throws(() => review(vote, lodged.world, "Russia"), /not open/);
  const opened = govern(lodged.world, { type: "call-vote", caller: "Russia", proposalId });
  assert.throws(() => review(submit, opened.world, "Russia"), /unavailable/);
  assert.throws(() => review({ ...vote, choice: "veto" }, opened.world, "Russia"), /unavailable/);
  assert.throws(() => review(vote, opened.world, "Kazakhstan"), /active participant/);
  assert.equal(review(vote, opened.world, "Russia").proposal.ruleLabel, "simple majority");
  const cast = govern(opened.world, { type: "vote", proposalId, polity: "Russia", choice: "yes", authority: "player" });
  assert.throws(() => review(vote, cast.world, "Russia"), /already/);
});
