import test from "node:test";
import assert from "node:assert/strict";

import { getPoliticalProfile, normalizePoliticalActors } from "../../runtime/politicalActors.js";
import { advancePoliticalActorPreview } from "../../runtime/politicalEventPreview.js";
import { createJumpBudget, SKIP_SPENDERS } from "./requestBudget.js";
import { ensureScriptedEventsWithImpacts, scriptedEventsCarryingImpacts } from "./scriptedEventImpacts.js";
import { normalizeGameplayPayload, validateGameplayPayload } from "./gameplaySchemas.js";
import {
  bindScriptedPoliticalClaims,
  politicalImpactCompletenessFailure,
  preparePoliticalClaimContext,
  scriptedPoliticalImpactRequirements,
  validatePoliticalImpactCompleteness,
} from "./politicalImpactCompleteness.js";
import {
  applyPoliticalClaimRepairResponse,
  applyPoliticalClaimRepairWireResponse,
  buildPoliticalClaimRepairRequest,
  collectPoliticalClaimRepairTargets,
  collectElectionResolutionGaps,
  completeGeneratedElectionReason,
  settleGeneratedPoliticalEvent,
  createPoliticalClaimCorrection,
  politicalClaimRepairHoldError,
  shouldPreventDeterministicFallback,
} from "./politicalClaimRepair.js";

const packed = (op, polityKey, args) => ({ op, polityKey, argsJson: JSON.stringify(args) });
const event = (title, description) => ({
  date: "2026-07-06",
  title,
  description,
  impacts: { politicalActorOps: [] },
});

const latviaWorld = () => ({
  politicalActors: normalizePoliticalActors({
    byPolity: {
      Latvia: {
        polityKey: "Latvia",
        politicalSystem: { type: "parliamentary_republic", representation: "electoral", regimeCharacter: "democratic" },
        government: {
          form: "Parliamentary Republic",
          status: "caretaker",
          headOfState: { name: "Edgars Rinkēvičs" },
          rulingPartyIds: [],
          coalitionPartyIds: [],
        },
        parties: [
          { id: "new-unity", name: "New Unity", ideology: "centre-right", support: { percent: 28 } },
          { id: "union-greens-farmers", name: "Union of Greens and Farmers", ideology: "agrarian", support: { percent: 17 } },
          { id: "progressives", name: "The Progressives", ideology: "social democratic", support: { percent: 15 } },
          { id: "national-alliance", name: "National Alliance", ideology: "national conservative", support: { percent: 12 } },
        ],
        goals: ["Maintain democratic stability"],
        fears: ["Coalition collapse"],
        ambitions: ["Strengthen Baltic security"],
        traits: { pragmatism: 74, consensusDriven: 68 },
      },
    },
  }),
});

const repair = ({ candidate, world, payload }) => {
  const claimContext = preparePoliticalClaimContext(candidate);
  const targets = collectPoliticalClaimRepairTargets(candidate, claimContext);
  return {
    claimContext,
    targets,
    outcome: applyPoliticalClaimRepairResponse({ candidate, world, claimContext, targets, payload }),
  };
};

test("bounded repair can canonically complete a democratic coalition/government transition using stable existing party ids", () => {
  const world = latviaWorld();
  const transition = event(
    "Latvia Concludes Caretaker Period with Formal Swearing-In of Permanent Cabinet",
    "Following coalition negotiations, the president swears in a permanent government led by Prime Minister Arvils Ašeradens. The cabinet comprises New Unity, the Union of Greens and Farmers, and The Progressives.",
  );
  const candidate = {
    events: [transition],
    politicalClaims: "1~Latvia~government,coalition,leadership",
  };
  const before = preparePoliticalClaimContext(candidate);
  assert.match(validatePoliticalImpactCompleteness(candidate, { world, claimContext: before }), /no matching government/i);

  const { outcome, claimContext } = repair({
    candidate,
    world,
    payload: {
      eventRepairs: [{
        eventNumber: 1,
        reason: "Complete the permanent coalition already established by the event.",
        politicalActorOps: [
          packed("set-government", "Latvia", { patch: { status: "permanent", form: "Parliamentary Republic" } }),
          // Deliberately use names here. The native repair canonicalizes existing
          // entities to stable ids before attaching the operation to the event.
          packed("form-coalition", "Latvia", {
            rulingPartyIds: ["New Unity"],
            coalitionPartyIds: ["Union of Greens and Farmers", "The Progressives"],
            coalitionName: "Ašeradens Cabinet",
          }),
          packed("replace-leader", "Latvia", { office: "headOfGovernment", leader: { name: "Arvils Ašeradens" } }),
        ],
      }],
      summary: "Permanent Latvian coalition encoded canonically.",
    },
  });

  assert.equal(outcome.applied, true);
  assert.equal(outcome.added, 3);
  assert.equal(validatePoliticalImpactCompleteness(candidate, { world, claimContext }), "");

  const coalition = candidate.events[0].impacts.politicalActorOps.find((entry) => entry.op === "form-coalition");
  assert.deepEqual(JSON.parse(coalition.argsJson), {
    rulingPartyIds: ["new-unity"],
    coalitionPartyIds: ["union-greens-farmers", "progressives"],
    coalitionName: "Ašeradens Cabinet",
  });
});

test("repair AI may choose a plausible democratic coalition from canonical parties when the fixed event leaves composition open", () => {
  const world = latviaWorld();
  const transition = event(
    "Latvia Concludes Caretaker Period with a Permanent Coalition Government",
    "Coalition talks conclude and a permanent parliamentary government is sworn in, ending the caretaker period.",
  );
  const candidate = { events: [transition], politicalClaims: "1~Latvia~government,coalition,leadership" };
  const { outcome, claimContext } = repair({
    candidate,
    world,
    payload: {
      eventRepairs: [{
        eventNumber: 1,
        reason: "Choose a viable coalition from the supplied live Political World and establish its prime minister.",
        politicalActorOps: [
          packed("set-government", "Latvia", { patch: { status: "permanent", form: "Parliamentary Republic" } }),
          packed("form-coalition", "Latvia", {
            rulingPartyIds: ["new-unity"],
            coalitionPartyIds: ["union-greens-farmers", "progressives"],
          }),
          packed("replace-leader", "Latvia", { office: "headOfGovernment", leader: { name: "Arvils Ašeradens" } }),
        ],
      }],
      summary: "The repair AI completed the under-specified governing outcome from canonical actors.",
    },
  });

  assert.equal(outcome.applied, true);
  assert.equal(validatePoliticalImpactCompleteness(candidate, { world, claimContext }), "");
});

test("repair may introduce a newly simulated authoritarian successor when the event establishes that named successor", () => {
  const world = {
    politicalActors: normalizePoliticalActors({
      byPolity: {
        Russia: {
          polityKey: "Russia",
          politicalSystem: { type: "presidential_republic", representation: "managed", regimeCharacter: "authoritarian" },
          government: {
            form: "Presidential Administration",
            status: "stable",
            headOfState: { name: "Incumbent President" },
          },
          parties: [{ id: "ruling-party", name: "Ruling Party", influence: { percent: 78 } }],
          powerBlocs: [{ id: "security-elite", name: "Security Elite", kind: "security", influence: { percent: 82 } }],
        },
      },
    }),
  };
  const transition = event(
    "Sergei Volkov Takes Office as President After Kremlin Succession",
    "After an elite succession struggle, Sergei Volkov is sworn in as president and a new administration takes office.",
  );
  const candidate = { events: [transition], politicalClaims: "1~Russia~government,leadership" };
  const { outcome, claimContext } = repair({
    candidate,
    world,
    payload: {
      eventRepairs: [{
        eventNumber: 1,
        reason: "The fixed event explicitly establishes the new officeholder.",
        politicalActorOps: [
          packed("set-government", "Russia", { patch: { status: "new administration" } }),
          packed("replace-leader", "Russia", { office: "headOfState", leader: { name: "Sergei Volkov" } }),
        ],
      }],
      summary: "Named successor encoded.",
    },
  });

  assert.equal(outcome.applied, true);
  assert.equal(validatePoliticalImpactCompleteness(candidate, { world, claimContext }), "");
  const replacement = candidate.events[0].impacts.politicalActorOps.find((entry) => entry.op === "replace-leader");
  assert.equal(JSON.parse(replacement.argsJson).leader.name, "Sergei Volkov");
  assert.equal(getPoliticalProfile(world, "Russia")?.government?.headOfState?.name, "Incumbent President", "repair validation never mutates the live world");
});

test("repair AI may choose a previously unnamed authoritarian successor when the fixed event establishes succession but leaves identity open", () => {
  const world = {
    politicalActors: normalizePoliticalActors({
      byPolity: {
        Russia: {
          polityKey: "Russia",
          politicalSystem: { type: "presidential_republic", representation: "managed", regimeCharacter: "authoritarian" },
          government: { form: "Presidential Administration", headOfState: { name: "Incumbent President" } },
          parties: [{ id: "ruling-party", name: "Ruling Party", influence: { percent: 78 } }],
          powerBlocs: [{ id: "security-elite", name: "Security Elite", kind: "security", influence: { percent: 82 } }],
        },
      },
    }),
  };
  const transition = event(
    "Kremlin Succession Concludes with a New President",
    "An elite succession struggle concludes and a new president is sworn in, beginning a new administration.",
  );
  const candidate = { events: [transition], politicalClaims: "1~Russia~government,leadership" };
  const { outcome, claimContext } = repair({
    candidate,
    world,
    payload: {
      eventRepairs: [{
        eventNumber: 1,
        reason: "The repair AI selects the successor from the supplied regime context; native code only validates and records the choice.",
        politicalActorOps: [
          packed("set-government", "Russia", { patch: { status: "new administration" } }),
          packed("replace-leader", "Russia", { office: "headOfState", leader: { name: "Sergei Volkov" } }),
        ],
      }],
      summary: "Under-specified succession completed by the bounded AI repair.",
    },
  });

  assert.equal(outcome.applied, true);
  assert.equal(validatePoliticalImpactCompleteness(candidate, { world, claimContext }), "");
  const replacement = candidate.events[0].impacts.politicalActorOps.find((entry) => entry.op === "replace-leader");
  assert.equal(JSON.parse(replacement.argsJson).leader.name, "Sergei Volkov");
});

test("ambiguous structural claim with no repair decision remains fail-closed and native code invents no successor", () => {
  const world = latviaWorld();
  const transition = event(
    "Latvia Forms a New Government",
    "Coalition talks conclude and a new permanent government takes office, but the announcement does not identify its composition or prime minister.",
  );
  const candidate = { events: [transition], politicalClaims: "1~Latvia~government,coalition,leadership" };
  const claimContext = preparePoliticalClaimContext(candidate);
  const original = structuredClone(candidate);
  const targets = collectPoliticalClaimRepairTargets(candidate, claimContext);
  const outcome = applyPoliticalClaimRepairResponse({
    candidate,
    world,
    claimContext,
    targets,
    payload: { eventRepairs: [{ eventNumber: 1, politicalActorOps: [], reason: "Insufficient evidence." }], summary: "" },
  });

  assert.equal(outcome.applied, false);
  assert.match(outcome.error, /no new canonical operations|remained incomplete/i);
  assert.deepEqual(candidate.events[0].impacts.politicalActorOps, original.events[0].impacts.politicalActorOps);
  assert.match(validatePoliticalImpactCompleteness(candidate, { world, claimContext }), /no matching government/i);
});

test("repair rejects invented party references instead of minting a government around them", () => {
  const world = latviaWorld();
  const transition = event(
    "Latvia Swears In Permanent Coalition Cabinet",
    "A permanent coalition cabinet takes office after negotiations.",
  );
  const candidate = { events: [transition], politicalClaims: "1~Latvia~government,coalition" };
  const { outcome } = repair({
    candidate,
    world,
    payload: {
      eventRepairs: [{
        eventNumber: 1,
        reason: "Bad repair",
        politicalActorOps: [packed("form-coalition", "Latvia", {
          rulingPartyIds: ["totally-invented-party"],
          coalitionPartyIds: [],
        })],
      }],
      summary: "",
    },
  });

  assert.equal(outcome.applied, false);
  assert.match(outcome.error, /Unknown canonical party reference/i);
  assert.deepEqual(candidate.events[0].impacts.politicalActorOps, []);
});

test("repair cannot mutate an unrelated polity or use operation families outside the declared effects", () => {
  const world = latviaWorld();
  const transition = event("Latvia Swears In Cabinet", "A permanent Latvian cabinet takes office.");
  const candidate = { events: [transition], politicalClaims: "1~Latvia~government" };
  const claimContext = preparePoliticalClaimContext(candidate);
  const targets = collectPoliticalClaimRepairTargets(candidate, claimContext);

  const unrelated = applyPoliticalClaimRepairResponse({
    candidate,
    world,
    claimContext,
    targets,
    payload: {
      eventRepairs: [{ eventNumber: 1, reason: "", politicalActorOps: [packed("set-government", "Estonia", { patch: { status: "new" } })] }],
      summary: "",
    },
  });
  assert.equal(unrelated.applied, false);
  assert.match(unrelated.error, /outside that event's Political World claim/i);

  const strategy = applyPoliticalClaimRepairResponse({
    candidate,
    world,
    claimContext,
    targets,
    payload: {
      eventRepairs: [{ eventNumber: 1, reason: "", politicalActorOps: [packed("set-strategy", "Latvia", { patch: { goals: ["Unrelated"] } })] }],
      summary: "",
    },
  });
  assert.equal(strategy.applied, false);
  assert.match(strategy.error, /outside the event's declared Political World effects/i);
});

test("repair request targets only the event that actually failed Political World completeness", () => {
  const world = latviaWorld();
  const alreadyCanonical = event(
    "Latvia Extends Caretaker Administration",
    "The existing caretaker administration continues under the same governing arrangement.",
  );
  // (A caretaker cabinet says it has no party in its own op, rulingPartyIds: [];
  // the word "caretaker" in its form was what exempted it.)
  alreadyCanonical.impacts.politicalActorOps = [packed("set-government", "Latvia", { patch: { status: "caretaker", form: "Caretaker Government", rulingPartyIds: [] } })];
  const missing = event(
    "Latvia Swears In Permanent Cabinet",
    "A permanent coalition cabinet takes office under Prime Minister Arvils Ašeradens.",
  );
  const candidate = {
    events: [alreadyCanonical, missing],
    politicalClaims: "1~Latvia~government\n2~Latvia~government,coalition,leadership",
  };
  const claimContext = preparePoliticalClaimContext(candidate);
  const failure = politicalImpactCompletenessFailure(candidate, { world, claimContext });
  assert.equal(failure?.eventIndex, 1);

  const request = buildPoliticalClaimRepairRequest({
    candidate,
    world,
    claimContext,
    validationError: failure?.issue?.message,
    validationFailure: failure,
  });
  assert.deepEqual(request.targets.map((target) => target.eventNumber), [2]);
  assert.doesNotMatch(request.userMessage, /EVENT 1\n/);
  assert.match(request.userMessage, /EVENT 2\n/);
});

test("repair request carries bounded current Political World evidence and exact stable entity registry", () => {
  const world = latviaWorld();
  const transition = event("Latvia Forms Permanent Cabinet", "A coalition government takes office under a new prime minister.");
  const candidate = { events: [transition], politicalClaims: "1~Latvia~government,coalition,leadership" };
  const claimContext = preparePoliticalClaimContext(candidate);
  const request = buildPoliticalClaimRepairRequest({
    candidate,
    world,
    claimContext,
    validationError: "missing politicalActorOps",
  });

  assert.equal(request.targets.length, 1);
  assert.match(request.systemPrompt, /AI simulation/i);
  assert.match(request.systemPrompt, /stable ids/i);
  assert.match(request.userMessage, /new-unity/);
  assert.match(request.userMessage, /The Progressives/);
  assert.match(request.userMessage, /missing politicalActorOps/);
});

test("unresolved political repair emits a tagged no-canned-fallback error", () => {
  const error = politicalClaimRepairHoldError("claim is still inconsistent");
  assert.equal(error.preventDeterministicFallback, true);
  assert.equal(error.canonicalIntegrity, "political-world");
  assert.equal(shouldPreventDeterministicFallback(error), true);
  assert.equal(shouldPreventDeterministicFallback(new Error("ordinary failure")), false);
  assert.match(error.message, /held instead of advancing on a canned fallback/i);
});

test("one bounded repair request can reconcile multiple remaining structured political events", () => {
  const world = latviaWorld();
  world.politicalActors.byPolity.Russia = normalizePoliticalActors({
    byPolity: {
      Russia: {
        polityKey: "Russia",
        politicalSystem: { type: "presidential_republic", representation: "managed", regimeCharacter: "authoritarian" },
        government: { form: "Presidential Administration", headOfState: { name: "Incumbent President" } },
        parties: [{ id: "ruling-party", name: "Ruling Party", influence: { percent: 78 } }],
        powerBlocs: [{ id: "security-elite", name: "Security Elite", kind: "security", influence: { percent: 82 } }],
      },
    },
  }).byPolity.Russia;

  const latvia = event(
    "Latvia Swears In Permanent Coalition Cabinet",
    "A permanent coalition cabinet takes office under Prime Minister Arvils Ašeradens.",
  );
  const russia = event(
    "Sergei Volkov Takes Office as President",
    "Sergei Volkov is sworn in as president and a new administration takes office.",
  );
  const candidate = {
    events: [latvia, russia],
    politicalClaims: "1~Latvia~government,coalition,leadership\n2~Russia~government,leadership",
  };
  const claimContext = preparePoliticalClaimContext(candidate);
  const failure = politicalImpactCompletenessFailure(candidate, { world, claimContext });
  assert.equal(failure?.eventIndex, 0);

  const request = buildPoliticalClaimRepairRequest({
    candidate,
    world,
    claimContext,
    validationError: failure?.issue?.message,
    validationFailure: failure,
  });
  assert.deepEqual(request.targets.map((target) => target.eventNumber), [1, 2]);

  const outcome = applyPoliticalClaimRepairResponse({
    candidate,
    world,
    claimContext,
    targets: request.targets,
    payload: {
      eventRepairs: [
        {
          eventNumber: 1,
          reason: "Complete the fixed Latvian cabinet outcome.",
          politicalActorOps: [
            packed("set-government", "Latvia", { patch: { status: "permanent", form: "Parliamentary Republic" } }),
            packed("form-coalition", "Latvia", {
              rulingPartyIds: ["New Unity"],
              coalitionPartyIds: ["Union of Greens and Farmers", "The Progressives"],
            }),
            packed("replace-leader", "Latvia", { office: "headOfGovernment", leader: { name: "Arvils Ašeradens" } }),
          ],
        },
        {
          eventNumber: 2,
          reason: "Encode the named successor already established by the fixed event.",
          politicalActorOps: [
            packed("set-government", "Russia", { patch: { status: "new administration" } }),
            packed("replace-leader", "Russia", { office: "headOfState", leader: { name: "Sergei Volkov" } }),
          ],
        },
      ],
      summary: "Both fixed political outcomes reconciled.",
    },
  });

  assert.equal(outcome.applied, true);
  assert.equal(validatePoliticalImpactCompleteness(candidate, { world, claimContext }), "");
});

// A scripted beat's authored claims are bound to the event that tells it, and
// ride the repair's staged clones: a beat whose impacts give Latvia a new
// leader keeps its event held to the matching ops while another event is
// repaired. (They were a set of "legacy" events checked by English prose.)
test("repair transaction keeps a scripted beat's authored claims on staged event clones", () => {
  const world = latviaWorld();
  const structured = event(
    "Latvia Swears In Permanent Cabinet",
    "A permanent cabinet takes office under Prime Minister Arvils Ašeradens.",
  );
  const scripted = {
    ...event("Valsts prezidents ieceļ jaunu valdību", "Ministru prezidente atkāpjas."),
    impacts: { politicalActorOps: [], polityChanges: [{ operation: "update", code: "Latvia", stats: { leader: "Kristaps Kalns" } }] },
  };
  const requirements = scriptedPoliticalImpactRequirements([{
    id: "latvia-beat", date: "2026-07-06", title: scripted.title, text: scripted.description,
    impacts: { polityChanges: [{ operation: "update", code: "Latvia", stats: { leader: "Kristaps Kalns" } }] },
  }]);
  const candidate = {
    events: [structured, scripted],
    politicalClaims: "1~Latvia~government,leadership",
  };
  const claimContext = preparePoliticalClaimContext(candidate);
  assert.equal(bindScriptedPoliticalClaims([scripted], requirements), 1);
  const targets = collectPoliticalClaimRepairTargets(candidate, claimContext);

  const outcome = applyPoliticalClaimRepairResponse({
    candidate,
    world,
    claimContext,
    targets,
    payload: {
      eventRepairs: [{
        eventNumber: 1,
        reason: "Repair only the structured event.",
        politicalActorOps: [
          packed("set-government", "Latvia", { patch: { status: "permanent" } }),
          packed("form-coalition", "Latvia", { rulingPartyIds: ["New Unity"], coalitionPartyIds: ["The Progressives"] }),
          packed("replace-leader", "Latvia", { office: "headOfGovernment", leader: { name: "Arvils Ašeradens" } }),
        ],
      }],
      summary: "",
    },
  });

  assert.equal(outcome.applied, false);
  assert.match(outcome.error, /remained incomplete.*Valsts prezidents ieceļ jaunu valdību/i);
  assert.deepEqual(structured.impacts.politicalActorOps, [], "failed staged validation must not partially commit the earlier repair");
});

test("repair cannot overwrite a structural political decision already encoded by the main simulator", () => {
  const world = latviaWorld();
  const transition = event(
    "Latvia Confirms Prime Minister",
    "The permanent government takes office and Prime Minister Arvils Ašeradens is sworn in.",
  );
  transition.impacts.politicalActorOps = [
    packed("set-government", "Latvia", { patch: { status: "permanent", form: "Parliamentary Republic" } }),
  ];
  const candidate = { events: [transition], politicalClaims: "1~Latvia~government,leadership" };
  const claimContext = preparePoliticalClaimContext(candidate);
  const targets = collectPoliticalClaimRepairTargets(candidate, claimContext);
  const original = structuredClone(transition.impacts.politicalActorOps);

  const outcome = applyPoliticalClaimRepairResponse({
    candidate,
    world,
    claimContext,
    targets,
    payload: {
      eventRepairs: [{
        eventNumber: 1,
        reason: "Bad repair attempts to replace an existing government decision.",
        politicalActorOps: [
          packed("set-government", "Latvia", { patch: { status: "different government" } }),
          packed("replace-leader", "Latvia", { office: "headOfGovernment", leader: { name: "Arvils Ašeradens" } }),
        ],
      }],
      summary: "",
    },
  });

  assert.equal(outcome.applied, false);
  assert.match(outcome.error, /overwrite an already-valid set-government decision/i);
  assert.deepEqual(transition.impacts.politicalActorOps, original);
});

test("native founding government obligation is repairable even without a model claim ledger", () => {
  const polity = "Republic of New Coast";
  const world = latviaWorld();
  const founded = event("Provisional council takes legal sovereignty", "The council becomes the governing authority.");
  founded.impacts.polityChanges = [{ operation: "create", code: polity }];
  founded.impacts.regionTransfers = [{ regionId: "42", fromCode: "Latvia", toCode: polity, basis: "independence" }];
  const candidate = { events: [founded] };
  const claimContext = preparePoliticalClaimContext(candidate);
  const failure = politicalImpactCompletenessFailure(candidate, { world, claimContext });
  assert.equal(failure.issue.kind, "founding-government");
  const request = buildPoliticalClaimRepairRequest({ candidate, world, claimContext, validationFailure: failure });
  assert.deepEqual(request.targets.map(t => t.allowedPolities), [[polity]]);
  const bad = applyPoliticalClaimRepairResponse({ candidate, world, claimContext, targets: request.targets, payload: {
    eventRepairs: [{ eventNumber: 1, politicalActorOps: [packed("set-government", polity, { patch: { status: "provisional" } })], reason: "Status alone" }], summary: "",
  } });
  assert.equal(bad.applied, false);
  assert.deepEqual(founded.impacts.politicalActorOps, []);
  const good = applyPoliticalClaimRepairResponse({ candidate, world, claimContext, targets: request.targets, payload: {
    eventRepairs: [{ eventNumber: 1, politicalActorOps: [packed("set-government", polity, { patch: { form: "Provisional Council", rulingPartyIds: [] } })], reason: "Record established council" }], summary: "",
  } });
  assert.equal(good.applied, true);
  assert.equal(validatePoliticalImpactCompleteness(candidate, { world, claimContext }), "");
  assert.equal(getPoliticalProfile(world, polity), null);
});

test("native founding repair scope follows earlier government operations and includes every missing recipient", () => {
  const world = latviaWorld();
  const already = "First Council";
  const second = "Second Council";
  const third = "Third Council";
  const established = event("First council governs", "The council assumes office.");
  established.impacts.politicalActorOps = [packed("set-government", already, { patch: { form: "Council" } })];
  const transfer = event("Three territories acquire independence", "The administrations are established.");
  transfer.impacts.polityChanges = [already, second, third].map(code => ({ operation: "create", code }));
  transfer.impacts.regionTransfers = [already, second, third].map((toCode, index) => ({ regionId: String(index + 1), fromCode: "Latvia", toCode, basis: "independence" }));
  const candidate = { events: [established, transfer] };
  const claimContext = preparePoliticalClaimContext(candidate);
  const targets = collectPoliticalClaimRepairTargets(candidate, claimContext, { world });
  assert.deepEqual(targets.map(t => [t.eventNumber, t.allowedPolities]), [[2, [second, third]]]);
});

test("bounded repair can dissolve a declared party using the stable existing identity", () => {
  const world = latviaWorld();
  const candidate = { events: [event("Progressives dissolve", "The party has formally dissolved.")],
    politicalClaims: "1~Latvia~parties" };
  const { outcome, claimContext } = repair({ candidate, world, payload: {
    eventRepairs: [{ eventNumber: 1, reason: "Record the established dissolution.",
      politicalActorOps: [packed("dissolve-party", "Latvia", { partyId: "The Progressives" })] }],
    summary: "Dissolution encoded."
  } });
  assert.equal(outcome.applied, true, outcome.error);
  assert.equal(validatePoliticalImpactCompleteness(candidate, { world, claimContext }), "");
  assert.equal(JSON.parse(candidate.events[0].impacts.politicalActorOps[0].argsJson).partyId, "progressives");
  assert.equal(getPoliticalProfile(world, "Latvia").parties.some(p => p.id === "progressives"), true, "repair is a staged proposal, not a live write");
});

const linkedWorld=()=>({politicalActors:normalizePoliticalActors({byPolity:{Latvia:{
  politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
  government:{headOfState:"Outgoing Person",headOfGovernment:"Outgoing Person",rulingPartyIds:["incumbent"],coalitionPartyIds:[],legislatureSeats:100},
  parties:[{id:"incumbent",name:"Incumbent",leader:"Outgoing Person",seats:60},{id:"opposition",name:"Opposition",leader:"Incoming Person",role:"opposition",seats:40}],
  powerBlocs:[{id:"linked",name:"Linked bloc",leader:"Outgoing Person",publicForeignPolicy:["Independent outlook"]},{id:"unrelated",name:"Unrelated bloc",leader:"Other"}],
}}})});
const linkedOp=(op,args)=>packed(op,"Latvia",args);
const linkedCandidate=()=>({events:[{...event("Succession",""),impacts:{politicalActorOps:[linkedOp("set-government",{patch:{headOfGovernment:"Incoming Person",ideology:"New government"}})]}}]});
const linkedRepair=(candidate,world,ops)=>{
  const claimContext=preparePoliticalClaimContext(candidate);
  const targets=collectPoliticalClaimRepairTargets(candidate,claimContext,{world});
  const outcome=applyPoliticalClaimRepairResponse({candidate,world,claimContext,targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:ops,reason:"Complete linked roles"}],summary:"Repair"}});
  return {outcome,targets};
};
const completeLinked=[
  linkedOp("set-government",{patch:{headOfState:null}}),
  linkedOp("update-party",{partyId:"incumbent",patch:{leader:null}}),
  linkedOp("update-power-bloc",{blocId:"linked",patch:{leader:"New figure"}}),
  linkedOp("form-coalition",{rulingPartyIds:["opposition"],coalitionPartyIds:[]}),
];

test("native leadership continuity repair is available even without a transient provider claim, preserves authored ops and commits exact roles",()=>{
  const candidate=linkedCandidate(),world=linkedWorld(),before=JSON.stringify(world);
  const {outcome,targets}=linkedRepair(candidate,world,completeLinked);
  assert.equal(outcome.applied,true,outcome.error);
  assert.equal(outcome.added,4);
  assert.deepEqual(targets[0].continuity[0].missingBlocs,["linked"]);
  assert.equal(JSON.stringify(world),before,"repair operates on scratch world");
  assert.equal(candidate.events[0].impacts.politicalActorOps[0].argsJson,linkedCandidate().events[0].impacts.politicalActorOps[0].argsJson);
  const final=getPoliticalProfile(advancePoliticalActorPreview(world,candidate.events),"Latvia");
  // The existing canonical normalizer encodes an explicit vacancy as absence.
  assert.equal(final.government.headOfState,undefined);
  assert.equal(final.government.headOfGovernment,"Incoming Person");
  assert.equal(final.government.ideology,"New government");
  assert.deepEqual(final.government.rulingPartyIds,["opposition"]);
  assert.equal(final.parties.find(p=>p.id==="incumbent").leader,undefined);
  assert.equal(final.parties.find(p=>p.id==="incumbent").seats,60);
  assert.equal(final.powerBlocs.find(b=>b.id==="linked").leader,"New figure");
  assert.deepEqual(final.powerBlocs.find(b=>b.id==="linked").publicForeignPolicy,["Independent outlook"]);
  assert.equal(final.powerBlocs.find(b=>b.id==="unrelated").leader,"Other");
});

test("linked-role repair cannot silently alter authored government fields, unrelated bloc leaders, or dissolve a party",()=>{
  for(const bad of [
    linkedOp("set-government",{patch:{headOfState:null,ideology:"Overwrite"}}),
    linkedOp("update-power-bloc",{blocId:"unrelated",patch:{leader:"Wrong"}}),
    linkedOp("dissolve-party",{partyId:"incumbent"}),
    linkedOp("update-party",{partyId:"incumbent",patch:{leader:null,seats:0}}),
  ]){
    const candidate=linkedCandidate(),world=linkedWorld(),before=JSON.stringify(candidate);
    const {outcome}=linkedRepair(candidate,world,[bad,...completeLinked]);
    assert.equal(outcome.applied,false);
    assert.equal(JSON.stringify(candidate),before);
  }
  const candidate=linkedCandidate(),world=linkedWorld();
  const {outcome}=linkedRepair(candidate,world,completeLinked.slice(0,3));
  assert.equal(outcome.applied,false,"omitting governing alignment still holds the transaction");
});

const p0Polity="Test Republic";
const p0World=()=>({politicalActors:normalizePoliticalActors({byPolity:{[p0Polity]:{
 polityKey:p0Polity,politicalSystem:{type:"personalist_regime",representation:"elite_factions"},
 government:{form:"Presidential republic",headOfState:"Outgoing Person",headOfGovernment:"Outgoing Person"},
 leader:{name:"Outgoing Person",office:"headOfState"},
 powerBlocs:[{id:"governing-core",name:"Governing core",leader:"Outgoing Person",publicForeignPolicy:["Existing position"]},{id:"military-command",name:"Military",leader:"Other Leader"}],
}}})});
const p0Fixture=(structured=false)=>{
 const beat={id:"scripted-succession",date:"2026-01-03",title:"Succession",text:"A new president takes office.",impacts:{polityChanges:[{operation:"update",code:p0Polity,stats:{leader:"Incoming Person"}}]}};
 const events=[{date:beat.date,title:"Succession",description:"Incoming Person assumes the presidency.",scriptedBeat:beat.id},{date:"2026-01-04",title:"Unrelated event",description:"Trade talks continue.",scriptedBeat:""}];
 const raw={summary:"A period.",stopDate:"2026-01-12",events,...(structured?{politicalClaims:""}:{})};
 const candidate=normalizeGameplayPayload("jumpForward",raw);
 assert.equal(validateGameplayPayload("jumpForward",candidate).valid,true);
 const context=preparePoliticalClaimContext(candidate);
 candidate.events=ensureScriptedEventsWithImpacts(candidate.events,[beat]).events;
 assert.equal(bindScriptedPoliticalClaims(scriptedEventsCarryingImpacts(candidate.events),scriptedPoliticalImpactRequirements([beat])),1);
 const world=p0World(),failure=politicalImpactCompletenessFailure(candidate,{world,claimContext:context});
 assert.equal(failure.issue.kind,"leadership");
 const request=buildPoliticalClaimRepairRequest({candidate,world,claimContext:context,validationError:failure.issue.message,validationFailure:failure});
 return {candidate,world,context,request};
};
const p0Ops=[
 packed("replace-leader",p0Polity,{office:"headOfState",leader:{name:"Incoming Person"}}),
 packed("replace-leader",p0Polity,{office:"headOfGovernment",leader:{name:"Incoming Person"}}),
 packed("update-power-bloc",p0Polity,{blocId:"governing-core",patch:{leader:"Incoming Person"}}),
];
const p0Apply=(f,ops)=>applyPoliticalClaimRepairResponse({candidate:f.candidate,world:f.world,claimContext:f.context,targets:f.request.targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:ops,reason:"Complete fixed succession"}],summary:"Reconciled"}});
test("P0: missing scripted succession can be repaired on first last-chance validation within the real skip budget",async()=>{
 for(const structured of [false,true]){
  const f=p0Fixture(structured),before=JSON.stringify(f.world),original=structuredClone(f.candidate.events);
  assert.equal(f.request.targets.length,1);
  assert.deepEqual(f.request.targets[0].allowedPolities,[p0Polity]);
  assert.match(f.request.userMessage,/Incoming Person/);
  const budget=createJumpBudget({cap:3,only:SKIP_SPENDERS});
  assert.equal(budget.take("jump"),true);
  assert.equal(budget.allows("repair"),false);
  budget.reserve("institutionBallots",1);
  const correction=createPoliticalClaimCorrection();let calls=0;
  const result=await correction.run({request:f.request,budget,execute:async()=>{calls++;return p0Apply(f,p0Ops)}});
  assert.equal(result.applied,true,result.error);
  assert.equal(correction.attempted,true);
  assert.equal(calls,1);
  assert.equal(budget.spent,2);
  assert.equal(budget.free,0);
  assert.equal(budget.take("institutionBallots"),true);
  assert.deepEqual(budget.log.map(x=>x.spender),["jump","jumpRetry","institutionBallots"]);
  assert.equal((await correction.run({request:f.request,budget,execute:async()=>{calls++;throw Error("must not call")}})).applied,false);
  assert.equal(calls,1);
  assert.equal(validatePoliticalImpactCompleteness(f.candidate,{world:f.world,claimContext:f.context}),"");
  assert.equal(JSON.stringify(f.world),before);
  assert.deepEqual(f.candidate.events[1],original[1]);
  assert.equal(f.candidate.events[0].description,original[0].description);
  const final=getPoliticalProfile(advancePoliticalActorPreview(f.world,f.candidate.events),p0Polity);
  assert.equal(final.government.headOfState.name,"Incoming Person");
  assert.equal(final.government.headOfGovernment.name,"Incoming Person");
  assert.equal(final.powerBlocs.find(b=>b.id==="governing-core").leader,"Incoming Person");
  assert.equal(final.powerBlocs.find(b=>b.id==="military-command").leader,"Other Leader");
 }
});
test("P0: a primary replacement does not authorize unrelated bloc edits or omit linked roles",()=>{
 for(const ops of [
  p0Ops.slice(0,1),
  [...p0Ops.slice(0,2),packed("update-power-bloc",p0Polity,{blocId:"military-command",patch:{leader:"Other"}})],
  [...p0Ops.slice(0,2),packed("update-power-bloc",p0Polity,{blocId:"governing-core",patch:{leader:"Other",publicForeignPolicy:["Invented"]}})],
 ]){
  const f=p0Fixture(),before=JSON.stringify(f.candidate);
  const outcome=p0Apply(f,ops);
  assert.equal(outcome.applied,false);
  assert.equal(JSON.stringify(f.candidate),before);
 }
});
test("P0: denied budget, incomplete correction and non-cannable hold retain the original safeguards",async()=>{
 const f=p0Fixture(),budget=createJumpBudget({cap:1,only:SKIP_SPENDERS});
 budget.take("jump");
 let calls=0;
 const correction=createPoliticalClaimCorrection();
 const denied=await correction.run({request:f.request,budget,execute:async()=>{calls++;}});
 assert.equal(denied.applied,false);assert.equal(calls,0);assert.equal(budget.spent,1);
 const open=createJumpBudget({cap:3,only:SKIP_SPENDERS});open.take("jump");
 const fail=await correction.run({request:f.request,budget:open,execute:async()=>{calls++;return p0Apply(f,p0Ops.slice(0,1))}});
 assert.equal(fail.applied,false);assert.equal(calls,1);
 assert.equal((await correction.run({request:f.request,budget:open,execute:async()=>{calls++;}})).applied,false);
 assert.equal(calls,1);
 const hold=politicalClaimRepairHoldError(fail.error,{correctionExhausted:true});
 assert.equal(hold.correctionExhausted,true);
 assert.equal(shouldPreventDeterministicFallback(hold),true);
 assert.equal(politicalImpactCompletenessFailure(f.candidate,{world:f.world,claimContext:f.context}).issue.kind,"leadership");
});

const electionPolity="Test Federation";
const electionWorld=()=>({politicalActors:normalizePoliticalActors({byPolity:{[electionPolity]:{
 polityKey:electionPolity,politicalSystem:{type:"presidential_republic",representation:"electoral"},
 government:{form:"Republic",headOfState:"President",headOfGovernment:"Premier",nextElection:"2026-09-20"},
}}})});
const electionGapFixture=(withSuccession=false)=>{
 const world=withSuccession?{politicalActors:normalizePoliticalActors({byPolity:{...electionWorld().politicalActors.byPolity,...p0World().politicalActors.byPolity}})}:electionWorld();
 const snap={date:"2026-01-02",title:"Snap legislative election scheduled",description:"The president announces an early legislative election on 31 January. The incumbent cabinet stays in caretaker capacity.",impacts:{politicalActorOps:[packed("set-government",electionPolity,{patch:{status:"caretaker",nextElection:"2026-01-31",coalitionName:"Existing  Cabinet"}})]}};
 const candidate=withSuccession?p0Fixture().candidate:{events:[],summary:"A period.",stopDate:"2026-01-12"};
 candidate.events.unshift(snap);
 // p0Fixture binds native claim rows before the list is re-ordered.
 const context=preparePoliticalClaimContext(candidate);
 const gaps=collectElectionResolutionGaps(candidate,world);
 assert.equal(gaps.length,1);
 assert.equal(gaps[0].eventNumber,1);
 assert.equal(gaps[0].operationNumber,1);
 assert.equal(gaps[0].obligation.id,"election:unspecified:2026-09-20..2026-09-20");
 const request=buildPoliticalClaimRepairRequest({candidate,world,claimContext:context,validationError:"Missing election resolution",validationFailure:{eventIndex:0,electionGaps:gaps}});
 return {candidate,world,context,request,gaps};
};
const completeElection=f=>({eventNumber:1,operationNumber:1,argsJson:JSON.stringify({
 nextElection:{status:"scheduled",kind:"legislative",earliestDate:"2026-01-31",latestDate:"2026-01-31",reason:"Snap election announced"},
 electionResolution:{id:f.gaps[0].obligation.id,outcome:"superseded",kind:"legislative",reason:"Snap election announced"},
})});
const applyElectionRepair=(f,payload)=>applyPoliticalClaimRepairResponse({candidate:f.candidate,world:f.world,claimContext:f.context,targets:f.request.targets,payload});
test("P0 GLM: native dry-run gap for a snap election can be completed without rewriting the turn",async()=>{
 const f=electionGapFixture(),before=JSON.stringify(f.world),original=structuredClone(f.candidate.events[0]);
 assert.equal(f.request.targets.length,1);
 assert.match(f.request.userMessage,/election:unspecified:2026-09-20/);
 assert.match(f.request.systemPrompt,/ELECTION RESOLUTION COMPLETION/);
 const budget=createJumpBudget({cap:2,only:SKIP_SPENDERS});assert.equal(budget.take("jump"),true);
 const correction=createPoliticalClaimCorrection();
 const result=await correction.run({request:f.request,budget,execute:async()=>applyElectionRepair(f,{eventRepairs:[],electionRepairs:[completeElection(f)],summary:"Completed resolution"})});
 assert.equal(result.applied,true,result.error);assert.equal(result.correctedElections,1);assert.equal(result.added,0);assert.equal(budget.spent,2);
 const corrected=f.candidate.events[0],args=JSON.parse(corrected.impacts.politicalActorOps[0].argsJson);
 assert.equal(corrected.title,original.title);assert.equal(corrected.description,original.description);
 assert.equal(args.patch.status,"caretaker");assert.equal(args.patch.coalitionName,"Existing  Cabinet");
 assert.equal(args.electionResolution.outcome,"superseded");
 assert.equal(collectElectionResolutionGaps(f.candidate,f.world).length,0);
 const next=getPoliticalProfile(advancePoliticalActorPreview(f.world,f.candidate.events),electionPolity);
 assert.equal(next.government.nextElection.earliestDate,"2026-01-31");
 assert.deepEqual(next.government.headOfGovernment,getPoliticalProfile(f.world,electionPolity).government.headOfGovernment);assert.equal(JSON.stringify(f.world),before);
});
test("P0: election resolution and missing scripted leadership can share one correction",async()=>{
 const f=electionGapFixture(true);
 assert.equal(f.request.targets.length,2);
 const budget=createJumpBudget({cap:2,only:SKIP_SPENDERS});budget.take("jump");
 const outcome=await createPoliticalClaimCorrection().run({request:f.request,budget,execute:async()=>applyElectionRepair(f,{eventRepairs:[{eventNumber:2,politicalActorOps:p0Ops,reason:"Complete scripted succession"}],electionRepairs:[completeElection(f)],summary:"Completed both"})});
 assert.equal(outcome.applied,true,outcome.error);assert.equal(outcome.correctedElections,1);assert.equal(outcome.added,3);assert.equal(budget.spent,2);
 assert.equal(validatePoliticalImpactCompleteness(f.candidate,{world:f.world,claimContext:f.context}),"");
});
test("P0: election repair is exact, atomic and limited to native target addresses",()=>{
 for(const bad of [
  (f,row)=>({...row,eventNumber:2}),
  (f,row)=>({...row,operationNumber:2}),
  (f,row)=>({...row,argsJson:JSON.stringify({...JSON.parse(row.argsJson),patch:{headOfState:"Someone else"}})}),
  (f,row)=>{const a=JSON.parse(row.argsJson);a.nextElection.earliestDate=a.nextElection.latestDate="2026-02-01";return {...row,argsJson:JSON.stringify(a)}},
  (f,row)=>{const a=JSON.parse(row.argsJson);a.electionResolution.id="invented";return {...row,argsJson:JSON.stringify(a)}},
  (f,row)=>{const a=JSON.parse(row.argsJson);a.electionResolution.outcome="deferred";return {...row,argsJson:JSON.stringify(a)}},
  (f,row)=>{const a=JSON.parse(row.argsJson);a.electionResolution.reason="Inconsistent reason";return {...row,argsJson:JSON.stringify(a)}},
 ]){
  const f=electionGapFixture(),before=JSON.stringify(f.candidate),worldBefore=JSON.stringify(f.world),row=completeElection(f);
  const outcome=applyElectionRepair(f,{eventRepairs:[],electionRepairs:[bad(f,row)],summary:"Invalid"});
  assert.equal(outcome.applied,false);assert.equal(JSON.stringify(f.candidate),before);assert.equal(JSON.stringify(f.world),worldBefore);
 }
 for(const rows of [[],null,[{},{}]]){
  const f=electionGapFixture(),before=JSON.stringify(f.candidate);
  assert.equal(applyElectionRepair(f,{eventRepairs:[],electionRepairs:rows,summary:"Invalid"}).applied,false);
  assert.equal(JSON.stringify(f.candidate),before);
 }
 const f=electionGapFixture(),before=JSON.stringify(f.candidate);
 const extra={eventNumber:1,politicalActorOps:[packed("replace-leader",electionPolity,{office:"headOfState",leader:{name:"Someone else"}})],reason:"Unrelated"};
 assert.equal(applyElectionRepair(f,{eventRepairs:[extra],electionRepairs:[completeElection(f)],summary:"Invalid"}).applied,false);
 assert.equal(JSON.stringify(f.candidate),before);
});
test("P0: vague schedules, unrelated invalid operations and repeated unresolved changes are not silently repaired",()=>{
 for(const v of [null,"sometime later"]){
  const f=electionGapFixture(),op=f.candidate.events[0].impacts.politicalActorOps[0],args=JSON.parse(op.argsJson);args.patch.nextElection=v;op.argsJson=JSON.stringify(args);
  assert.deepEqual(collectElectionResolutionGaps(f.candidate,f.world),[]);
 }
 const f=electionGapFixture();f.candidate.events[0].impacts.politicalActorOps.push(packed("replace-leader",electionPolity,{office:"not-a-real-office",leader:"Invalid"}));assert.deepEqual(collectElectionResolutionGaps(f.candidate,f.world),[]);
 const twice=electionGapFixture();twice.candidate.events.push({...twice.candidate.events[0],date:"2026-01-03",impacts:{politicalActorOps:[packed("set-government",electionPolity,{patch:{nextElection:"2026-02-02"}})]}});assert.deepEqual(collectElectionResolutionGaps(twice.candidate,twice.world),[]);
});

test("GLM repair projection preserves only the exact authorized linked bloc leader",()=>{
 const setup=()=>{
  const f=p0Fixture();
  f.candidate.events[0].impacts.politicalActorOps=p0Ops.slice(0,2);
  const failure=politicalImpactCompletenessFailure(f.candidate,{world:f.world,claimContext:f.context});
  assert.equal(failure.issue.kind,"leadership-continuity");
  f.request=buildPoliticalClaimRepairRequest({candidate:f.candidate,world:f.world,claimContext:f.context,validationError:failure.issue.message,validationFailure:failure});
  return f;
 };
 const op=packed("update-power-bloc",p0Polity,{blocId:"governing-core",patch:{leader:"Incoming Person",publicDescription:"Unsolicited",publicForeignPolicy:["Invented"]}});
 const args=(f,ops)=>({candidate:f.candidate,world:f.world,claimContext:f.context,targets:f.request.targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:ops,reason:"Complete succession"}],summary:"Reconciled"}});
 const f=setup(),before=JSON.stringify(f.candidate),worldBefore=JSON.stringify(f.world);
 assert.equal(applyPoliticalClaimRepairResponse(args(f,[op])).applied,false);
 assert.equal(JSON.stringify(f.candidate),before);
 const result=applyPoliticalClaimRepairWireResponse(args(f,[op]));
 assert.equal(result.applied,true,result.error);
 assert.deepEqual(result.projectedFields,[{eventNumber:1,polityKey:p0Polity,fields:["publicDescription","publicForeignPolicy"]}]);
 const original=getPoliticalProfile(f.world,p0Polity).powerBlocs.find(b=>b.id==="governing-core");
 const final=getPoliticalProfile(advancePoliticalActorPreview(f.world,f.candidate.events),p0Polity).powerBlocs.find(b=>b.id==="governing-core");
 assert.equal(final.leader,"Incoming Person");
 assert.deepEqual(final.publicForeignPolicy,original.publicForeignPolicy);
 assert.deepEqual(final.publicDescription,original.publicDescription);
 assert.equal(JSON.stringify(f.world),worldBefore);
 for(const ops of [
  [packed("update-power-bloc",p0Polity,{blocId:"military-command",patch:{leader:"Incoming Person",publicDescription:"Unrelated"}})],
  [packed("update-power-bloc",p0Polity,{blocId:"governing-core",patch:{publicDescription:"Unrelated"}})],
  [op,packed("update-power-bloc",p0Polity,{blocId:"military-command",patch:{leader:"Wrong"}})]
 ]){
  const bad=setup(),snapshot=JSON.stringify(bad.candidate);
  assert.equal(applyPoliticalClaimRepairWireResponse(args(bad,ops)).applied,false);
  assert.equal(JSON.stringify(bad.candidate),snapshot);
 }
});

test("live GLM correction: carry an explicit non-held resolution reason into a missing successor reason without inventing anything",()=>{
 const f=electionGapFixture(true);
 const row=completeElection(f),a=JSON.parse(row.argsJson);
 delete a.nextElection.reason;
 const reason=a.electionResolution.reason;
 row.argsJson=JSON.stringify(a);
 const payload={eventRepairs:[{eventNumber:2,politicalActorOps:p0Ops,reason:"Complete scripted succession"}],electionRepairs:[row],summary:"Completed both"};
 const original=JSON.stringify(payload),before=JSON.stringify(f.world);
 const result=applyPoliticalClaimRepairWireResponse({candidate:f.candidate,world:f.world,claimContext:f.context,targets:f.request.targets,payload});
 assert.equal(result.applied,true,result.error);assert.equal(result.correctedElections,1);assert.equal(result.added,3);
 const op=JSON.parse(f.candidate.events[0].impacts.politicalActorOps[0].argsJson);
 assert.equal(op.patch.nextElection.reason,reason);assert.equal(op.electionResolution.reason,reason);
 assert.equal(op.patch.nextElection.earliestDate,"2026-01-31");
 assert.equal(JSON.stringify(payload),original);assert.equal(JSON.stringify(f.world),before);
 assert.equal(validatePoliticalImpactCompleteness(f.candidate,{world:f.world,claimContext:f.context}),"");
});
test("generated election reason carry is idempotent and refuses to replace explicit or invalid reasons",()=>{
 const f=electionGapFixture(),args=JSON.parse(completeElection(f).argsJson);
 const valid={...args,patch:{nextElection:args.nextElection}};delete valid.nextElection;
 delete valid.patch.nextElection.reason;
 const source=packed("set-government",electionPolity,valid),snapshot=JSON.stringify(source);
 const carried=completeGeneratedElectionReason(source);
 assert.notEqual(carried,source);assert.equal(JSON.stringify(source),snapshot);
 assert.deepEqual(JSON.parse(carried.argsJson),{...valid,patch:{nextElection:{...valid.patch.nextElection,reason:valid.electionResolution.reason}}});
 assert.equal(completeGeneratedElectionReason(carried),carried);
 for(const reason of ["",null,"Contradictory explanation"]){
  const op=packed("set-government",electionPolity,{...valid,patch:{nextElection:{...valid.patch.nextElection,reason}}});
  assert.equal(completeGeneratedElectionReason(op),op);
 }
 for(const resolution of [null,{...valid.electionResolution,reason:""},{...valid.electionResolution,reason:"a".repeat(501)},{...valid.electionResolution,outcome:"held"},{...valid.electionResolution,outcome:"invalid"}]){
  const op=packed("set-government",electionPolity,{...valid,electionResolution:resolution});
  assert.equal(completeGeneratedElectionReason(op),op);
 }
 const malformed=packed("set-government",electionPolity,{...valid,patch:{nextElection:{...valid.patch.nextElection,earliestDate:"not a date"}}});
 assert.equal(completeGeneratedElectionReason(malformed),malformed);
 const wrong=packed("update-party",electionPolity,valid);assert.equal(completeGeneratedElectionReason(wrong),wrong);
});

test("leadership wire recovery withholds only surplus same-polity strategy and redundant government fields",()=>{
 const f=p0Fixture(), before=JSON.stringify(f.world);
 const bloc=packed("update-power-bloc",p0Polity,{blocId:"governing-core",patch:{leader:"Incoming Person",publicDescription:"Unsolicited"}});
 const government=packed("set-government",p0Polity,{patch:{headOfState:{name:"Incoming Person",title:"President"},headOfGovernment:{name:"Incoming Person",title:"President"},status:"unstable",stability:35}});
 const strategy=packed("set-strategy",p0Polity,{patch:{goals:["Unrelated"],fears:["Unrelated"],ambitions:["Unrelated"],domesticPressures:["Unrelated"]}});
 const payload={eventRepairs:[{eventNumber:1,politicalActorOps:[...p0Ops.slice(0,2),bloc,government,strategy],reason:"Complete fixed succession"}],summary:"Reconciled"};
 const options={candidate:f.candidate,world:f.world,claimContext:f.context,targets:f.request.targets,payload};
 const snapshot=JSON.stringify(payload),candidateBefore=JSON.stringify(f.candidate);
 assert.equal(applyPoliticalClaimRepairResponse(options).applied,false);
 assert.equal(JSON.stringify(f.candidate),candidateBefore);
 const result=applyPoliticalClaimRepairWireResponse(options);
 assert.equal(result.applied,true,result.error);
 assert.equal(result.added,4);
 assert.equal(JSON.stringify(payload),snapshot);
 assert.equal(JSON.stringify(f.world),before);
 const final=getPoliticalProfile(advancePoliticalActorPreview(f.world,f.candidate.events),p0Polity),original=getPoliticalProfile(f.world,p0Polity);
 assert.equal(final.government.headOfState.name,"Incoming Person");
 assert.equal(final.government.headOfGovernment.name,"Incoming Person");
 assert.equal(final.government.headOfState.title,"President");
 assert.equal(final.government.status,original.government.status);
 assert.equal(final.government.stability,original.government.stability);
 for(const field of ["goals","fears","ambitions","domesticPressures"]) assert.deepEqual(final[field],original[field]);
 assert.equal(final.powerBlocs.find(b=>b.id==="governing-core").leader,"Incoming Person");
 assert.deepEqual(final.powerBlocs.find(b=>b.id==="military-command"),original.powerBlocs.find(b=>b.id==="military-command"));
 assert.equal(validatePoliticalImpactCompleteness(f.candidate,{world:f.world,claimContext:f.context}),"");
 assert.ok(!f.candidate.events[0].impacts.politicalActorOps.some(op=>op.op==="set-strategy"));
 assert.deepEqual(result.projectedFields.map(p=>p.fields),[["publicDescription"],["status","stability"],["set-strategy"]]);
});

test("leadership wire recovery refuses wrong polity, incomplete or malformed strategy, and conflicting office assignments",()=>{
 const strategy=packed("set-strategy",p0Polity,{patch:{goals:["Unrelated"]}});
 const cases=[
  [strategy],
  [...p0Ops.slice(0,1),strategy],
  [...p0Ops,{...strategy,polityKey:"Other polity"}],
  [...p0Ops,{...strategy,argsJson:"not JSON"}],
  [...p0Ops,packed("set-strategy",p0Polity,{patch:{goals:["Unrelated"],unexpected:"wrong"}})],
  [...p0Ops,packed("set-government",p0Polity,{patch:{headOfState:{name:"Conflicting Person"},status:"unstable"}}),strategy],
  [...p0Ops,packed("update-power-bloc",p0Polity,{blocId:"military-command",patch:{leader:"Wrong"}}),strategy],
 ];
 for(const ops of cases){
  const f=p0Fixture(),before=JSON.stringify(f.candidate),worldBefore=JSON.stringify(f.world);
  const result=applyPoliticalClaimRepairWireResponse({candidate:f.candidate,world:f.world,claimContext:f.context,targets:f.request.targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:ops,reason:"Complete succession"}],summary:"Reconciled"}});
  assert.equal(result.applied,false,JSON.stringify(ops));
  assert.equal(JSON.stringify(f.candidate),before);
  assert.equal(JSON.stringify(f.world),worldBefore);
 }
});

test("leadership repair cannot broaden a narrow office claim into unrelated government changes",()=>{
 for(const ops of [
  [packed("set-government",p0Polity,{patch:{headOfState:"Incoming Person",headOfGovernment:"Incoming Person",status:"unstable"}}),p0Ops[2]],
  [...p0Ops,packed("set-government",p0Polity,{patch:{ideology:"Unrelated"}})],
  [...p0Ops,packed("set-government",p0Polity,{patch:{headOfState:{name:"Incoming Person"},headOfGovernment:{name:"Incoming Person"},nextElection:"2027-01-01"}})],
 ]){
  const f=p0Fixture(),before=JSON.stringify(f.candidate);
  const result=applyPoliticalClaimRepairWireResponse({candidate:f.candidate,world:f.world,claimContext:f.context,targets:f.request.targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:ops,reason:"Complete succession"}],summary:"Repair"}});
  assert.equal(result.applied,false,JSON.stringify(ops));assert.equal(JSON.stringify(f.candidate),before);
 }
 // An explicitly head-of-state-only claim is not permission to change
 // a separately held premiership. No outgoing-person continuity binds them.
 const world2=latviaWorld();
 const candidate={events:[event("New president","A president takes office.")],politicalClaims:"1~Latvia~head-of-state"};
 const {outcome}=repair({world:world2,candidate,payload:{eventRepairs:[{eventNumber:1,reason:"President elected",politicalActorOps:[
  packed("replace-leader","Latvia",{office:"headOfState",leader:"New President"}),
  packed("replace-leader","Latvia",{office:"headOfGovernment",leader:"Unrelated Premier"})
 ]}],summary:"Repair"}});
 assert.equal(outcome.applied,false);assert.equal(candidate.events[0].impacts.politicalActorOps.length,0);
});

test("repair cannot overwrite an original office assignment through another operation kind",()=>{
 const candidate=linkedCandidate(),world=linkedWorld();
 const context=preparePoliticalClaimContext(candidate);
 const targets=collectPoliticalClaimRepairTargets(candidate,context,{world});
 const snapshot=JSON.stringify(candidate),worldBefore=JSON.stringify(world);
 // Original set-government already establishes the premiership. A generic
 // leadership/government claim does not authorize contradicting that fact.
 const bad=linkedOp("replace-leader",{office:"headOfGovernment",leader:"Other Premier"});
 const result=applyPoliticalClaimRepairResponse({candidate,world,claimContext:context,targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:[bad,...completeLinked],reason:"Repair"}],summary:"Repair"}});
 assert.equal(result.applied,false);assert.equal(JSON.stringify(candidate),snapshot);assert.equal(JSON.stringify(world),worldBefore);
 const f=p0Fixture();
 f.candidate.events[0].impacts.politicalActorOps=[p0Ops[0]];
 const failure=politicalImpactCompletenessFailure(f.candidate,{world:f.world,claimContext:f.context});
 const request=buildPoliticalClaimRepairRequest({candidate:f.candidate,world:f.world,claimContext:f.context,validationFailure:failure,validationError:failure.issue.message});
 const before=JSON.stringify(f.candidate);
 const bad2=packed("set-government",p0Polity,{patch:{headOfState:"Different President",headOfGovernment:"Incoming Person"}});
 const result2=applyPoliticalClaimRepairResponse({candidate:f.candidate,world:f.world,claimContext:f.context,targets:request.targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:[bad2,p0Ops[2]],reason:"Repair"}],summary:"Repair"}});
 assert.equal(result2.applied,false);assert.equal(JSON.stringify(f.candidate),before);
});

test("surplus-repair receipt does not report discarded strategy as applied",()=>{
 const f=p0Fixture(),strategy=packed("set-strategy",p0Polity,{patch:{goals:["Unrelated"]}});
 const result=applyPoliticalClaimRepairWireResponse({candidate:f.candidate,world:f.world,claimContext:f.context,targets:f.request.targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:[...p0Ops,strategy],reason:"Complete succession"}],summary:"All strategy rewritten"}});
 assert.equal(result.applied,true,result.error);assert.doesNotMatch(result.summary,/All strategy rewritten/);
 assert.match(result.summary,/withheld/i);
});

test("repair membership canonicalization agrees with native partial government writes",()=>{
  for(const [patch,expected] of [
    [{coalition:"Renamed Alliance",rulingPartyIds:["New Unity"]},["union-greens-farmers"]],
    [{rulingParty:"New Unity",coalitionParties:["The Progressives"]},["progressives"]],
  ]){
    const world=latviaWorld();
    const gov=getPoliticalProfile(world,"Latvia").government;
    gov.rulingPartyIds=["new-unity"];gov.coalitionPartyIds=["union-greens-farmers"];
    const candidate={events:[event("Government adjustment","The coalition changes.")],politicalClaims:"1~Latvia~government"};
    const {outcome}=repair({candidate,world,payload:{eventRepairs:[{eventNumber:1,reason:"Record government adjustment",politicalActorOps:[packed("set-government","Latvia",{patch})]}],summary:"Government adjusted"}});
    assert.equal(outcome.applied,true,outcome.error);
    const final=getPoliticalProfile(advancePoliticalActorPreview(world,candidate.events),"Latvia").government;
    assert.deepEqual(final.rulingPartyIds,["new-unity"]);
    assert.deepEqual(final.coalitionPartyIds,expected);
    if(patch.coalition)assert.equal(final.coalitionName,patch.coalition);
  }
  for(const patch of [{rulingPartyIds:"new-unity",coalitionPartyIds:["progressives"]},{rulingPartyIds:["new-unity"],coalitionPartyIds:null}]){
    const world=latviaWorld(),candidate={events:[event("Government adjustment","The coalition changes.")],politicalClaims:"1~Latvia~government"};
    const before=JSON.stringify(candidate);
    const {outcome}=repair({candidate,world,payload:{eventRepairs:[{eventNumber:1,reason:"Record government adjustment",politicalActorOps:[packed("set-government","Latvia",{patch})]}],summary:"Government adjusted"}});
    assert.equal(outcome.applied,false);
    assert.equal(JSON.stringify(candidate),before);
  }
});

test("generated shorthand election address expands only to the uniquely current obligation before strict validation",async()=>{
 const {completeGeneratedElectionAddresses}=await import("./politicalClaimRepair.js");
 const {applyPoliticalActorOperation}=await import("../../runtime/politicalActorOps.js");
 const f=electionGapFixture(),worldBefore=JSON.stringify(f.world);
 const args={patch:{nextElection:{status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31",reason:"Snap election announced"}},electionResolution:{id:"election:unspecified",kind:"head-of-state",outcome:"superseded",reason:"Snap election announced"}};
 const op=packed("set-government",electionPolity,args);
 f.candidate.events[0].impacts.politicalActorOps=[op];
 const before=JSON.stringify(f.candidate.events[0]);
 assert.equal(applyPoliticalActorOperation(structuredClone(f.world),{...args,op:"set-government",polityKey:electionPolity},{strictElectionTransitions:true,eventDate:f.candidate.events[0].date}).applied,false);
 const fixed=completeGeneratedElectionAddresses(f.candidate,f.world);
 assert.equal(fixed.length,1);
 assert.equal(fixed[0].eventIndex,0);
 assert.equal(fixed[0].operationIndex,0);
 assert.equal(JSON.stringify(f.candidate.events[0]),before);
 assert.equal(JSON.stringify(f.world),worldBefore);
 const canonical=JSON.parse(fixed[0].packed.argsJson);
 assert.deepEqual(canonical,{...args,electionResolution:{...args.electionResolution,id:f.gaps[0].obligation.id}});
 f.candidate.events[0].impacts.politicalActorOps=[fixed[0].packed];
 assert.equal(getPoliticalProfile(advancePoliticalActorPreview(f.world,f.candidate.events),electionPolity).government.nextElection.kind,"head-of-state");
 assert.deepEqual(completeGeneratedElectionAddresses(f.candidate,f.world),[]);
 for(const resolution of [
  {...args.electionResolution,id:"election:unspecified:2025-01-01..2025-01-01"},
  {...args.electionResolution,id:"election:legislative"},
  {...args.electionResolution,outcome:"held"},
  {...args.electionResolution,reason:"Inconsistent reason"},
 ]){
  f.candidate.events[0].impacts.politicalActorOps=[packed("set-government",electionPolity,{...args,electionResolution:resolution})];
  assert.deepEqual(completeGeneratedElectionAddresses(f.candidate,f.world),[]);
 }
 f.candidate.events[0].impacts.politicalActorOps=[packed("set-government",electionPolity,{...args,patch:{nextElection:{...args.patch.nextElection,earliestDate:"2026-01-01",latestDate:"2026-01-01"}}})];
 assert.deepEqual(completeGeneratedElectionAddresses(f.candidate,f.world),[]);
});

test("wire repair decodes complete encoded arrays and spilled envelopes without discarding fields", () => {
  const rows = [{eventNumber:1,reason:"Record the announced government.",politicalActorOps:[packed("set-government","Latvia",{patch:{status:"permanent"}}),packed("form-coalition","Latvia",{rulingPartyIds:["new-unity"],coalitionPartyIds:["progressives"]})]}];
  const summary="Government confirmed.";
  const run = payload => {
    const world=latviaWorld();
    const candidate={events:[event("Permanent cabinet","The permanent cabinet is confirmed.")],politicalClaims:"1~Latvia~government"};
    const claimContext=preparePoliticalClaimContext(candidate);
    const targets=collectPoliticalClaimRepairTargets(candidate,claimContext);
    const before=JSON.stringify(candidate);
    const outcome=applyPoliticalClaimRepairWireResponse({candidate,world,claimContext,targets,payload});
    if(!outcome.applied) assert.equal(JSON.stringify(candidate),before);
    return {outcome,candidate};
  };
  const expected=run({eventRepairs:rows,summary});
  assert.equal(expected.outcome.applied,true,expected.outcome.error);
  for(const payload of [
    {eventRepairs:JSON.stringify(rows),summary},
    {eventRepairs:JSON.stringify({eventRepairs:rows,summary}).slice('{"eventRepairs":'.length)}
  ]) assert.deepEqual(run(payload),expected);
  for(const payload of [
    {eventRepairs:JSON.stringify({eventRepairs:rows,summary}).slice('{"eventRepairs":'.length),summary:"conflicting"},
    {eventRepairs:JSON.stringify(rows).replace('"eventNumber":1','"eventNumber":2,"eventNumber":1'),summary},
    {eventRepairs:JSON.stringify(rows)+",broken",summary},
    {eventRepairs:JSON.stringify({eventRepairs:rows,summary,unknown:true}).slice('{"eventRepairs":'.length)},
    {eventRepairs:JSON.stringify([{...rows[0],eventNumber:2}]),summary}
  ]) assert.equal(run(payload).outcome.applied,false);
});

test("wire repair withholds compatible restatements of original offices but never changes their assignments",()=>{
 for(const mode of ["compatible","different-name","different-title","missing-office","unrelated-field"]){
  const f=p0Fixture();
  const original=structuredClone(p0Ops.slice(0,mode==="missing-office"?1:2));
  if(mode==="different-title") original[0]=packed("replace-leader",p0Polity,{office:"headOfState",leader:{name:"Incoming Person",title:"Original Title"}});
  f.candidate.events[0].impacts.politicalActorOps=original;
  const failure=politicalImpactCompletenessFailure(f.candidate,{world:f.world,claimContext:f.context});
  const request=buildPoliticalClaimRepairRequest({candidate:f.candidate,world:f.world,claimContext:f.context,validationFailure:failure,validationError:failure.issue.message});
  const patch={headOfState:{name:mode==="different-name"?"Different Person":"Incoming Person",title:"President"},headOfGovernment:{name:"Incoming Person",title:"President"}};
  if(mode==="unrelated-field") patch.status="unstable";
  const payload={eventRepairs:[{eventNumber:1,politicalActorOps:[p0Ops[2],packed("set-government",p0Polity,{patch})],reason:"Resolve the linked bloc"}],summary:"Repair"};
  const before=JSON.stringify(f.candidate),worldBefore=JSON.stringify(f.world);
  const options={candidate:f.candidate,world:f.world,claimContext:f.context,targets:request.targets,payload};
  assert.equal(applyPoliticalClaimRepairResponse(options).applied,false);
  const result=applyPoliticalClaimRepairWireResponse(options);
  assert.equal(result.applied,mode==="compatible",mode+": "+result.error);
  assert.equal(JSON.stringify(f.world),worldBefore);
  if(mode==="compatible"){
    assert.equal(result.added,1);
    assert.deepEqual(f.candidate.events[0].impacts.politicalActorOps.slice(0,2),original);
    assert.deepEqual(result.projectedFields.map(row=>row.fields),[["headOfState","headOfGovernment"]]);
    assert.equal(validatePoliticalImpactCompleteness(f.candidate,{world:f.world,claimContext:f.context}),"");
  }else assert.equal(JSON.stringify(f.candidate),before);
 }
});

test("early typed election replacement completes only redundant native bookkeeping, including presidential wire alias",async()=>{
 const {completeGeneratedElectionAddresses}=await import("./politicalClaimRepair.js");
 const f=electionGapFixture(),worldBefore=JSON.stringify(f.world);
 const base={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
 for(const kind of ["head-of-state","presidential"]){
  const args={patch:{nextElection:{...base,kind},status:"caretaker"}};
  const op=packed("set-government",electionPolity,args);
  f.candidate.events[0].impacts.politicalActorOps=[op];
  const before=JSON.stringify(f.candidate);
  const fixed=completeGeneratedElectionAddresses(f.candidate,f.world);
  assert.equal(fixed.length,1,kind);
  const canonical=JSON.parse(fixed[0].packed.argsJson);
  assert.equal(canonical.patch.nextElection.kind,"head-of-state");
  assert.equal(canonical.patch.nextElection.earliestDate,base.earliestDate);
  assert.equal(canonical.patch.status,"caretaker");
  assert.equal(canonical.electionResolution.id,f.gaps[0].obligation.id);
  assert.equal(canonical.electionResolution.outcome,"superseded");
  assert.equal(canonical.electionResolution.reason,canonical.patch.nextElection.reason);
  assert.equal(JSON.stringify(f.candidate),before);
  assert.equal(JSON.stringify(f.world),worldBefore);
  f.candidate.events[0].impacts.politicalActorOps=[fixed[0].packed];
  assert.equal(collectElectionResolutionGaps(f.candidate,f.world).length,0);
  assert.equal(getPoliticalProfile(advancePoliticalActorPreview(f.world,f.candidate.events),electionPolity).government.nextElection.kind,"head-of-state");
  assert.deepEqual(completeGeneratedElectionAddresses(f.candidate,f.world),[]);
 }
 for(const nextElection of [
  {...base,earliestDate:"2026-10-01",latestDate:"2026-10-01"},
  {...base,earliestDate:"2026-01-01",latestDate:"2026-01-01"},
  {...base,earliestDate:"2026-01-31",latestDate:"2026-09-20"},
  {...base,kind:"unspecified"},
  {...base,kind:"presidential",reason:""},
  {...base,kind:"parliamentary"},
  {...base,status:"unknown"},null,"2026-01-31"
 ]){
  f.candidate.events[0].impacts.politicalActorOps=[packed("set-government",electionPolity,{patch:{nextElection}})];
  assert.deepEqual(completeGeneratedElectionAddresses(f.candidate,f.world),[],JSON.stringify(nextElection));
 }
 f.candidate.events[0].impacts.politicalActorOps=[packed("set-government",electionPolity,{patch:{nextElection:base},electionResolution:null})];
 assert.deepEqual(completeGeneratedElectionAddresses(f.candidate,f.world),[]);
});

test("STATS9 P05: presidential alias in both typed schedule and resolution carries reason before strict native validation",()=>{
 const f=electionGapFixture(),old=f.gaps[0].obligation;
 const schedule={status:"scheduled",kind:"presidential",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
 const resolution={id:old.id,outcome:"superseded",kind:"presidential",reason:"Snap election announced by the President"};
 const source=packed("set-government",electionPolity,{patch:{nextElection:schedule},electionResolution:resolution});
 const e={...f.candidate.events[0],impacts:{politicalActorOps:[source]}};
 const before=JSON.stringify(f.world),sourceBefore=JSON.stringify(source);
 const settled=settleGeneratedPoliticalEvent(f.world,e);
 assert.equal(settled.refused.length,0,JSON.stringify(settled.refused));
 assert.equal(settled.operations.length,1);
 const args=JSON.parse(settled.operations[0].argsJson);
 assert.equal(args.patch.nextElection.kind,"head-of-state");
 assert.equal(args.electionResolution.kind,"head-of-state");
 assert.equal(args.electionResolution.id,old.id);
 assert.equal(args.patch.nextElection.reason,resolution.reason);
 assert.equal(args.patch.nextElection.earliestDate,schedule.earliestDate);
 assert.equal(JSON.stringify(f.world),before);
 assert.equal(JSON.stringify(source),sourceBefore);
 for(const invalid of [
  {...resolution,id:"election:head-of-state:1999-01-01..1999-01-01"},
  {...resolution,kind:"legislative"}
 ]){
  const op=packed("set-government",electionPolity,{patch:{nextElection:schedule},electionResolution:invalid});
  const result=settleGeneratedPoliticalEvent(f.world,{...e,impacts:{politicalActorOps:[op]}});
  // A legacy unspecified obligation can legitimately be superseded by a
  // differently typed successor. The strict writer, not this transport, decides.
  if(invalid.id!==old.id)assert.equal(result.operations.length,0);
  else if(old.kind!=="unspecified"&&old.kind!==invalid.kind)assert.equal(result.operations.length,0);
 }
 const conflict=packed("set-government",electionPolity,{patch:{nextElection:{...schedule,reason:"Contradictory explanation"}},electionResolution:resolution});
 assert.equal(settleGeneratedPoliticalEvent(f.world,{...e,impacts:{politicalActorOps:[conflict]}}).operations.length,0);
});

test("STATS9 P05 live: reaffirming the same typed schedule preserves its omitted historical reason, never an explicit change",()=>{
 const f=electionGapFixture(),gov=getPoliticalProfile(f.world,electionPolity).government;
 const prior={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31",reason:"Snap election announced by the President"};
 gov.nextElection=prior;
 const {reason,...same}=prior;
 const event={date:"2026-01-23",impacts:{politicalActorOps:[]}};
 const attempt=nextElection=>settleGeneratedPoliticalEvent(f.world,{...event,impacts:{politicalActorOps:[packed("set-government",electionPolity,{patch:{nextElection}})]}});
 const before=JSON.stringify(f.world);
 const result=attempt(same);
 assert.equal(result.refused.length,0,JSON.stringify(result.refused));
 assert.deepEqual(getPoliticalProfile(result.world,electionPolity).government.nextElection,prior);
 assert.deepEqual(JSON.parse(result.operations[0].argsJson).patch.nextElection,prior);
 for(const bad of [{...same,reason:"Different reason"},{...same,reason:null},{...same,kind:"legislative"},{...same,earliestDate:"2026-02-01",latestDate:"2026-02-01"},{...same,unknown:true}]){
  assert.equal(attempt(bad).operations.length,0,JSON.stringify(bad));
 }
 assert.equal(JSON.stringify(f.world),before);
});

test("STATS9 P05 live: an explicit held resolution of the exact current obligation with omitted successor records unknown, not an invented date",()=>{
 const f=electionGapFixture(),gov=getPoliticalProfile(f.world,electionPolity).government;
 gov.nextElection={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31",reason:"Snap election announced"};
 const res={id:"election:head-of-state:2026-01-31..2026-01-31",outcome:"held",kind:"head-of-state",reason:"Regular snap election process completed"};
 const patch={form:"Republic",ideology:"Existing policy"};
 const leader=packed("replace-leader",electionPolity,{office:"headOfState",leader:"Incumbent"});
 const make=(resolution,providedPatch=patch,date="2026-01-31")=>({date,title:"Incumbent wins scheduled election",description:"The scheduled presidential election was held and the incumbent won.",impacts:{politicalActorOps:[leader,packed("set-government",electionPolity,{patch:providedPatch,electionResolution:resolution})]}});
 const before=JSON.stringify(f.world),event=make(res),original=JSON.stringify(event);
 const result=settleGeneratedPoliticalEvent(f.world,event);
 assert.equal(result.refused.length,0,JSON.stringify(result.refused));
 assert.equal(result.operations.length,2);
 const fixed=JSON.parse(result.operations[1].argsJson);
 assert.deepEqual(fixed.electionResolution,res);
 assert.equal(fixed.patch.form,patch.form);
 assert.equal(fixed.patch.ideology,patch.ideology);
 assert.equal(fixed.patch.nextElection.status,"unknown");
 assert.equal(fixed.patch.nextElection.kind,"unspecified");
 assert.ok(fixed.patch.nextElection.reason);
 assert.equal(Object.hasOwn(fixed.patch.nextElection,"earliestDate"),false);
 assert.equal(getPoliticalProfile(result.world,electionPolity).government.nextElection.status,"unknown");
 assert.equal(validatePoliticalImpactCompleteness({events:[{...event,impacts:{politicalActorOps:result.operations}}]},{world:f.world}),"");
 for(const bad of [
  {...res,id:"election:head-of-state:2030-01-01..2030-01-01"},
  {...res,kind:"legislative"},{...res,kind:"unspecified"},
  {...res,outcome:"superseded"},{...res,reason:""}
 ]){
  assert.equal(settleGeneratedPoliticalEvent(f.world,make(bad)).operations.length,1,JSON.stringify(bad));
 }
 for(const bad of [null,{status:"unknown",kind:"unspecified"}, "2030-01-01"]){
  assert.equal(settleGeneratedPoliticalEvent(f.world,make(res,{...patch,nextElection:bad})).operations.length,1);
 }
 assert.equal(settleGeneratedPoliticalEvent(f.world,make(res,patch,"2026-01-23")).operations.length,1);
 assert.equal(JSON.stringify(f.world),before);
 assert.equal(JSON.stringify(event),original);
});

test("STATS9 live: snap is only a timing label for an explicit supersession of a legacy obligation",()=>{
 const f=electionGapFixture(),old=f.gaps[0].obligation;
 const schedule={status:"scheduled",kind:"presidential",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
 const resolution={id:old.id,outcome:"superseded",kind:"snap",reason:"Presidential decree"};
 const attempt=(nextElection,electionResolution,world=f.world)=>settleGeneratedPoliticalEvent(world,{...f.candidate.events[0],impacts:{politicalActorOps:[packed("set-government",electionPolity,{patch:{nextElection},electionResolution})]}});
 const before=JSON.stringify(f.world);
 for(const kind of ["presidential","head-of-state","legislative"]){
  const out=attempt({...schedule,kind},resolution);
  assert.equal(out.refused.length,0,JSON.stringify(out.refused));
  const result=JSON.parse(out.operations[0].argsJson);
  assert.deepEqual(result.electionResolution,{...resolution,kind:kind==="legislative"?"legislative":"head-of-state"});
  assert.deepEqual(result.patch.nextElection,{...schedule,kind:result.electionResolution.kind,reason:resolution.reason});
 }
 for(const [s,r] of [
  [schedule,{...resolution,id:"election:unspecified:2031-01-01..2031-01-01"}],
  [schedule,{...resolution,outcome:"held"}],
  [schedule,{...resolution,outcome:"deferred"}],
  [{...schedule,kind:"unspecified"},resolution],
  [{...schedule,kind:"snap"},resolution],
  [{...schedule,reason:"Conflicting reason"},resolution],
  [{...schedule,earliestDate:"2026-02-31"},resolution],
 ])assert.equal(attempt(s,r).operations.length,0,JSON.stringify({s,r}));
 const typed=structuredClone(f.world);
 getPoliticalProfile(typed,electionPolity).government.nextElection={status:"scheduled",kind:"legislative",earliestDate:"2026-09-20",latestDate:"2026-09-20"};
 assert.equal(attempt(schedule,{...resolution,id:"election:legislative:2026-09-20..2026-09-20"},typed).operations.length,0);
 assert.equal(JSON.stringify(f.world),before);
});

test("STATS9 final: strategy-only wire recovery withholds only well-formed surplus domestic pressure",()=>{
 const trial=(patch,existing=[],polityKey="Latvia",extra={})=>{
  const world=latviaWorld(),a=getPoliticalProfile(world,"Latvia");
  a.domesticPressures=["Existing pressure"];
  const e=event("National priorities revised","The cabinet established a new long-term national priority.");
  e.impacts.politicalActorOps=existing;
  const candidate={events:[e],politicalClaims:"1~Latvia~strategy"};
  const claimContext=preparePoliticalClaimContext(candidate),targets=collectPoliticalClaimRepairTargets(candidate,claimContext,{world});
  const payload={eventRepairs:[{eventNumber:1,reason:"Complete strategy",politicalActorOps:[packed("set-strategy",polityKey,{patch,...extra})]}],summary:"Repair"};
  const options={candidate,world,claimContext,targets,payload};
  const before=JSON.stringify(candidate),worldBefore=JSON.stringify(world),payloadBefore=JSON.stringify(payload);
  const strict=applyPoliticalClaimRepairResponse(options);
  assert.equal(strict.applied,false);
  assert.equal(JSON.stringify(candidate),before);
  const out=applyPoliticalClaimRepairWireResponse(options);
  assert.equal(JSON.stringify(world),worldBefore);
  assert.equal(JSON.stringify(payload),payloadBefore);
  if(!out.applied)assert.equal(JSON.stringify(candidate),before);
  else {
   const after=getPoliticalProfile(advancePoliticalActorPreview(world,candidate.events),"Latvia");
   assert.deepEqual(after.domesticPressures,["Existing pressure"]);
   assert.deepEqual(after.goals,patch.goals);
   assert.deepEqual(out.projectedFields,[{eventNumber:1,polityKey:"Latvia",fields:["domesticPressures"]}]);
   assert.deepEqual(JSON.parse(e.impacts.politicalActorOps.at(-1).argsJson),{patch:{goals:patch.goals}});
  }
  return out.applied;
 };
 assert.equal(trial({goals:["New goal"],domesticPressures:["Unauthorized pressure"]}),true);
 for(const patch of [
  {domesticPressures:["Pressure only"]},{goals:["Goal"],domesticPressures:"Wrong shape"},
  {goals:["Goal"],domesticPressures:["Pressure"],unknown:["Unrelated"]},
  {goals:[{text:"Malformed"}],domesticPressures:["Pressure"]}
 ])assert.equal(trial(patch),false);
 assert.equal(trial({goals:["Goal"],domesticPressures:["Pressure"]},[],"Estonia"),false);
 assert.equal(trial({goals:["Goal"],domesticPressures:["Pressure"]},[],"Latvia",{other:true}),false);
});
