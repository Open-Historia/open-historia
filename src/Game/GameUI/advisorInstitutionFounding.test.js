import assert from "node:assert/strict";
import test from "node:test";
import { applyInstitutionLifecycleCommandCore } from "../../runtime/institutionLifecycleCore.js";
import { advisorInstitutionDirectory } from "../AI/advisorPoliticalDiplomacyContextCore.js";
import { buildAdvisorPoliticalDiplomacyContext } from "../AI/advisorPoliticalDiplomacyContext.js";
import { advisorFoundingCommand, buildInstitutionDrafts, institutionDraftButtonLabel } from "./advisorInstitutionDrafts.js";
import { parseAdvisorReply } from "./advisorReply.js";

const draft = {
  type: "found", name: "Союз технологических университетов", shortName: "СТУ",
  kind: "consultative_group", purpose: ["Совместный научный обмен"],
  invitees: ["Kazakhstan", "Kyrgyzstan"], minimumFoundingMembers: 2,
  votingRule: "unanimity", charterNote: "Открытый обмен результатами исследований.",
};
const game = () => ({
  world: { polityOverrides: {
    Russia: { name: "Russia" }, Kazakhstan: { name: "Kazakhstan" },
    Kyrgyzstan: { name: "Kyrgyzstan" }, Departed: { name: "Departed", status: "inactive" },
  } },
  playerCountry: "Russia", date: "2016-01-01",
});

test("An Advisor founding card does nothing until confirmed, then creates pending invitations by the native lifecycle", () => {
  const state = game();
  const before = structuredClone(state);
  const message = 'Предлагаю обсудить условия.\n```institutiondraft\n' + JSON.stringify([draft]) + '\n```';
  const reply = parseAdvisorReply(message);
  assert.equal(reply.actionsProposal, null);
  assert.deepEqual(reply.institutionDrafts, [draft]);
  assert.equal(institutionDraftButtonLabel(reply.institutionDrafts[0]), "Found and invite");
  const command = advisorFoundingCommand(reply.institutionDrafts[0], state.world, state.playerCountry);
  assert.equal(command.authority, "player");
  assert.deepEqual(state, before);
  const result = applyInstitutionLifecycleCommandCore({ ...state, command });
  assert.equal(result.institution.status, "provisional");
  assert.equal(result.institution.name, draft.name);
  assert.equal(result.institution.charter.votingRule.type, "unanimity");
  assert.equal(result.institution.charter.note, draft.charterNote);
  assert.deepEqual(result.institution.members.map(member => member.polity), ["Russia"]);
  assert.deepEqual(Object.values(result.institution.lifecycleCases).map(item => [item.polity, item.status]),
    [["Kazakhstan", "pending"], ["Kyrgyzstan", "pending"]]);
  assert.equal(result.chats.length, 1);
  assert.equal(result.events.length, 1);
  assert.throws(() => advisorFoundingCommand(draft, result.world, state.playerCountry), /already exists/);
  const { diplomacyText } = buildAdvisorPoliticalDiplomacyContext({ world: result.world, playerPolity: state.playerCountry, question: "СТУ" });
  assert.match(diplomacyText, /decision rule: unanimity/);
  assert.match(diplomacyText, /pending \| party Kazakhstan/);
  assert.match(diplomacyText, /pending \| party Kyrgyzstan/);
});

test("A draft cannot confer membership or authority, or silently change its invitees", () => {
  for (const change of [
    { authority: "player" }, { id: "fake" }, { founder: "Germany" }, { members: ["Kazakhstan"] },
    { institutionId: "occupied" }, { kind: "bad-kind" }, { votingRule: "instant" }, { name: "" },
    { minimumFoundingMembers: 4 }, { invitees: ["Kazakhstan", "Kazakhstan"] },
    { invitees: "Kazakhstan" }, { invitees: Array.from({ length: 25 }, (_, n) => "Foreign " + n) },
  ]) {
    const problems = [];
    assert.deepEqual(buildInstitutionDrafts([{ ...draft, ...change }], problems), []);
    assert.equal(problems.length, 1);
  }
  for (const polity of ["Russia", "Imaginary", "Departed"]) {
    assert.throws(() => advisorFoundingCommand({ ...draft, invitees: [polity] }, game().world, "Russia"), /Unknown polity/);
  }
});

test("Names and translated acronyms identify an existing institution even when its ID was generated", () => {
  const state = game();
  const byId = Object.fromEntries(Array.from({ length: 180 }, (_, n) => ["org-" + n, { id: "org-" + n, name: "Council " + n }]));
  byId.current = { id: "u-generated", name: "Collective Security Treaty Organization", shortName: "CSTO",
    aliases: ["ОДКБ", "Организация Договора о коллективной безопасности"],
    lifecycleCases: { private: { reason: "secret term" } }, proposals: [{ title: "hidden ballot" }] };
  state.world.institutions = { byId };
  const directory = advisorInstitutionDirectory(state.world, "Что с одкб?");
  assert.match(directory.split("\n")[1], /u-generated.*CSTO.*ОДКБ/);
  assert.doesNotMatch(directory, /secret term|hidden ballot/);
  assert.ok(directory.length < 4000);
  for (const name of ["ОДКБ", "CSTO", "Collective Security Treaty Organization", "Организация Договора о коллективной безопасности"]) {
    assert.throws(() => advisorFoundingCommand({ ...draft, name }, state.world, state.playerCountry), /already exists/);
  }
  assert.throws(() => advisorFoundingCommand({ ...draft, shortName: "ОДКБ" }, state.world, state.playerCountry), /already exists/);
});

test("Only unique whole localized labels on the active roster become founding invitees", () => {
  const { world, playerCountry } = game();
  const resolve = (invitees, state = world) => advisorFoundingCommand({ ...draft, invitees }, state, playerCountry).invitees;
  assert.deepEqual(resolve(["Казахстан", "Кыргызстан"]), ["Kazakhstan", "Kyrgyzstan"]);
  assert.deepEqual(resolve(["哈萨克斯坦"]), ["Kazakhstan"]);
  assert.deepEqual(resolve(["カザフスタン"]), ["Kazakhstan"]);
  for (const names of [["Каз"], ["哈萨"], ["Россия"], ["Казахстан", "哈萨克斯坦"], ["Канада"]]) {
    assert.throws(() => resolve(names), /Unknown polity/);
  }
  const ambiguous = { polityOverrides: { ...world.polityOverrides, other: { name: "Казахстан" } } };
  assert.throws(() => resolve(["Казахстан"], ambiguous), /Unknown polity/);
});
