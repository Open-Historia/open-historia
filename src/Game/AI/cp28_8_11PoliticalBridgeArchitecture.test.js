/*! Open Historia Continuum CP28.8.11 — recovered PWv2 bridge architecture guard. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { EVENT_IMPACT_KEYS } from "../../runtime/eventImpactKeys.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

test("generated events expose a compact politicalActorOps bridge and apply it after same-event rename", () => {
  const schemas = read("src/Game/AI/gameplaySchemas.js");
  const state = read("src/runtime/gameState.js");
  assert.match(schemas, /const politicalActorImpactOpSchema = \{/);
  assert.match(schemas, /politicalActorOps:\s*\{/);
  assert.match(schemas, /argsJson/);
  assert.match(schemas, /"replace-leader"/);
  assert.doesNotMatch(schemas.slice(schemas.indexOf("const politicalActorImpactOpSchema"), schemas.indexOf("const impactsSchema")), /"set-political-pressures"|"set-behavioral-disposition"/);

  const renameIndex = state.indexOf("if (renamedHere.length)");
  const actorOpsIndex = state.indexOf("if (event.impacts.politicalActorOps?.length)");
  const unitOpsIndex = state.indexOf("if (event.impacts.unitOps?.length)", actorOpsIndex);
  assert.ok(renameIndex >= 0 && actorOpsIndex > renameIndex, "Political Actor mutation must follow polity rename in the same event");
  assert.ok(unitOpsIndex > actorOpsIndex, "Political Actor mutation remains inside the canonical event application sequence");
  assert.match(state, /applyPoliticalActorOperation\(nextWorld, decoded\.operation, \{ eventDate: event\?\.date \}\)/);
});

test("idle and event-triggered diplomacy both consume bounded PWv2 context without adding a request", () => {
  const gameplay = read("src/Game/AI/gameplay.js");
  const helper = read("src/Game/AI/idlePoliticalDiplomacyContext.js");
  assert.match(gameplay, /from "\.\/idlePoliticalDiplomacyContext\.js"/);
  assert.ok((gameplay.match(/buildIdleDiplomacyPoliticalDecisionSet\(/g) || []).length >= 2, "both idle diplomacy paths must build PWv2 context");
  assert.ok((gameplay.match(/idleDiplomacySpeakerHasContext\(/g) || []).length >= 2, "both paths validate the speaker against supplied capsules");
  assert.match(helper, /buildBoundedPoliticalDecisionContextSet/);
  assert.doesNotMatch(helper, /runJsonTask|callProvider|requestBudget/, "the context builder is native-only and may not buy another AI request");
});

test("polity rename re-keys Political Actors and the pre-existing 28k schema guard is untouched", () => {
  const rename = read("server/polityRename.js");
  const schemaGuard = read("src/Game/AI/projectOpSchema.test.js");
  assert.match(rename, /put\("politicalActors", rekeyPoliticalActors\(world\?\.politicalActors, fromKey, to\)\)/);
  assert.match(rename, /a rename cannot merge two political ledgers/i);
  // (Raised by 200 on purpose by Wars and Fronts Pt.2, for polityChanges[].military: projectOpSchema.test.js says so.)
  // Raised once on purpose, with its reason beside it, for spiesOnPlayer (2026-10-28).
  // And by 100 for events[].audience, secrets in shared games (2026-10-26).
  // And by about 230 for a chat's `to`, each shared game's letter reaching its own player.
  // And by about 560 for a letter's peaceOffer and the peaceTreaties lines: peace when the skip says so (2026-10-30).
  // And by about 400 for Rostra's socialPosts: the period's posts in the skip's one answer (2026-11-02).
  // And by about 190 for an event's strikes: missiles and bombing runs drawn in every game, not only on a battlefield (2026-11-05).
  // And by about 140 for an event's one-line digest: later skips read an older event by it (2026-11-07).
  // Lowered to 28,400 by the description audit of 2026-11-07 (docs/prompt-budget.md).
  // Upstream 5ba77816 intentionally raised it to 28,450 for regionControlOps[].part;
  // the actual projectOpSchema test still enforces this bounded schema limit.
  assert.match(schemaGuard, /assert\.ok\(jumpChars < 28450,/);
  assert.doesNotMatch(schemaGuard, /jumpChars < 3[01]000|jumpChars < 32000/, "CP28.8.11 must not silently raise the separate pre-existing schema-size guard");
});

test("PWv2 event mutations preserve endogenous player politics while screening fresh sovereign choices", () => {
  const integrity = read("src/Game/AI/nativeWorldIntegrity.js");
  const agencyTests = read("src/Game/AI/playerAgencyAuthority.test.js");
  // Which operations are the government's own choice is structured (its
  // strategy, its behaviour), never read from the event's wording.
  assert.match(integrity, /SOVEREIGN_CHOICE_POLITICAL_OPS = new Set\(\["set-strategy", "set-behavioral-disposition"\]\)/);
  assert.match(integrity, /for \(const target of politicalChoiceTargets\(event, resolver\)\)/);
  assert.doesNotMatch(integrity, /eventCrossesFreshSovereignPolicyBoundary/);
  assert.match(integrity, /politicalActorOps encodes a fresh sovereign-policy choice for the human-controlled polity/);
  assert.match(integrity, /\["player-order", "player-commitment"\]\.includes\(authority\)/);
  assert.match(agencyTests, /politicalActorOps may apply an endogenous canonical political consequence to the human polity/);
  assert.match(agencyTests, /politicalActorOps cannot smuggle a fresh human sovereign-policy choice through non-player provenance/);
  assert.match(agencyTests, /politicalActorOps may encode a fresh human sovereign-policy choice when bound to the exact current player order/);
});

test("Political Actor mutations are treated as canonical consequences across curation, GM and receipts", () => {
  const gameplay = read("src/Game/AI/gameplay.js");
  const gmPrompt = read("src/Game/AI/gameplayPrompts.js");
  const receipt = read("src/runtime/applicationReceipt.js");
  // Curation, the GM chronology check and the receipt all read the shared list.
  assert.ok(EVENT_IMPACT_KEYS.includes("politicalActorOps"));
  assert.match(gameplay, /const OWN_CONSEQUENCE_IMPACTS = EVENT_IMPACT_KEYS\.filter/);
  assert.match(read("src/Game/AI/gameMasterValidation.js"), /gameMasterEventHasCanonicalEffects[\s\S]*?EVENT_IMPACT_KEYS/);
  assert.match(gameplay, /\["politicalActorOps", "political-actor"\]/);
  assert.match(gmPrompt, /impacts\.politicalActorOps = canonical political-state mutations/);
  assert.match(gmPrompt, /do NOT write leader or government through polityChanges\.stats or countryStatPatches/);
  assert.match(receipt, /\.\.\.EVENT_IMPACT_KEYS\.filter/);
  assert.match(receipt, /politicalActorOps: \["political actor operation", "political actor operations"\]/);
});
