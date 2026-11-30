import test from "node:test";
import assert from "node:assert/strict";

import { getPoliticalProfile, normalizePoliticalActors } from "../../runtime/politicalActors.js";
import { advancePoliticalActorPreview } from "../../runtime/politicalEventPreview.js";
import {
  bindScriptedPoliticalClaims,
  politicalImpactCompletenessFailure,
  preparePoliticalClaimContext,
  scriptedPoliticalImpactRequirements,
  validatePoliticalImpactCompleteness,
} from "./politicalImpactCompleteness.js";
import {
  applyPoliticalClaimRepairResponse,
  buildPoliticalClaimRepairRequest,
  collectPoliticalClaimRepairTargets,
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
