/*! Open Historia — stats-after-pregame ordering tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/pregameStatsOrdering.test.js
//
// Issue #724: opening the Stats pane on a fresh game while its pregame
// backstory was still generating ran a second AI call alongside it — an error
// for players whose provider refuses concurrent requests — and computed the
// national baseline from a world with no history in it yet, which then
// persisted as campaign canon.
//
// Two orderings fix it, and each is one misplaced line from coming undone, so
// both are pinned here:
//
//   1. generateCountryStatSheet waits for the simulation to go idle before it
//      reads the world or calls the model. The Stats pane calls it DIRECTLY,
//      not through ensureCountryStatSheet, so the wait has to live inside it.
//   2. maybeGeneratePregameHistory takes the lock before its first read. It
//      used to check the lock, read a whole bundle, and only then take it — so
//      anything that looked in between saw "idle" while the backstory was
//      already under way.
//
// gameplay.js pulls in the whole JSX chain and cannot be imported by
// `node --test`, so these read its source instead — the same trade
// server/desktopPortProbe.test.js makes with electron/main.cjs.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const source = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");

// One top-level function's CODE: from its declaration to the next declaration
// at column 0, with whole-line comments removed. Without that, the comment
// explaining this very fix — which says "first await" — sat above
// beginSimulation() and failed the ordering check it was describing.
const bodyOf = (name) => {
  const start = source.indexOf(`export const ${name} = async`);
  assert.notEqual(start, -1, `${name} is no longer in gameplay.js`);
  const rest = source.slice(start + 1);
  const next = rest.search(/\n(?:export )?const [A-Za-z_$][\w$]* = /);
  const text = next === -1 ? source.slice(start) : source.slice(start, start + 1 + next);
  return text.split(/\r?\n/).filter((line) => !line.trim().startsWith("//")).join("\n");
};

test("the idle wait exists at all", () => {
  // Main never had it; this is the port. Everything below relies on it.
  assert.match(source, /const waitForSimulationIdle = async/);
});

test("a stat sheet waits for the simulation before reading or asking anything", () => {
  const body = bodyOf("generateCountryStatSheet");
  const wait = body.indexOf("await waitForSimulationIdle(");
  assert.notEqual(wait, -1, "generateCountryStatSheet no longer waits for the simulation to go idle");

  // The world it reads is the world the sheet is built from. Read before the
  // wait and the sheet describes the game as it was before the backstory.
  const firstRead = body.search(/await read[A-Za-z]+\(/);
  assert.notEqual(firstRead, -1, "could not find the world read in generateCountryStatSheet");
  assert.ok(wait < firstRead, "the world is read before the idle wait — the sheet would describe a stale world");

  const ask = body.indexOf("runJsonTask(");
  assert.notEqual(ask, -1, "could not find the model call in generateCountryStatSheet");
  assert.ok(wait < ask, "the model is asked before the idle wait — two AI calls would run at once");

  // Exactly once. Twice is harmless at runtime but means a patch was applied
  // over itself, which is exactly how the first attempt at this fix went wrong.
  assert.equal(body.split("await waitForSimulationIdle(").length - 1, 1, "the idle wait appears more than once");
});

test("pregame history takes the lock before its first await", () => {
  const body = bodyOf("maybeGeneratePregameHistory");
  const check = body.indexOf("if (isSimulationBusy()) return null;");
  const take = body.indexOf("beginSimulation();");
  const queued = body.indexOf("await enterSimulation({ signal });");
  const firstRead = body.indexOf("await readGameStateBundle(");
  assert.notEqual(check, -1, "pregame no longer refuses to start while something else is running");
  assert.notEqual(take, -1, "pregame no longer takes the simulation lock");
  assert.ok(queued >= 0 && firstRead > queued, "the UI queues its lock before reading");
  assert.ok(check < take && take < firstRead, "the nonwaiting path checks and takes the lock before reading");
  assert.match(body, /if \(waitForIdle\) \{\s*await enterSimulation\(\{ signal \}\);\s*\} else \{\s*if \(isSimulationBusy\(\)\) return null;\s*beginSimulation\(\);\s*\}/);
});

test("every way out of pregame history releases the lock", () => {
  // Taking the lock earlier moved the "nothing to do" returns inside the try.
  // They are only safe because the finally releases it; without one, the first
  // game opened with no backstory to write would lock the simulation for good.
  const body = bodyOf("maybeGeneratePregameHistory");
  const take = body.indexOf("beginSimulation();");
  const tryAt = body.indexOf("try {", take);
  assert.notEqual(tryAt, -1, "no try follows beginSimulation()");
  assert.ok(
    body.slice(take, tryAt).trim() === "beginSimulation();\n  }",
    "code runs between taking the lock and the try that guarantees its release",
  );
  assert.match(body.slice(tryAt), /finally\s*\{\s*endSimulation\(\);\s*\}/, "the lock is not released in a finally");
});

test("N049: a busy-first UI bootstrap waits on the existing lock before reading or applying the stored record", async () => {
  const { beginSimulation, endSimulation, enterSimulation, isSimulationBusy } = await import("./simulationStatus.js");
  const start = source.indexOf("export const maybeGeneratePregameHistory = async");
  const end = source.indexOf("\nexport const ", start + 1);
  // Execute the actual entry through its stored-record path, with the
  // production lock and a detached persistence fixture. No provider.
  const text = source.slice(start, end).replace(/^export const maybeGeneratePregameHistory = /, "const entry = ");
  let campaign = "fixture", reads = 0, applied = 0, startAllowed = true;
  const urls = { game: "fixture/game" };
  const bundle = { game: { round: 1, startDate: "1944-08-13" }, world: { prehistory: { facts: ["manual-f1"] } }, events: [] };
  const deps = {
    beginSimulation, endSimulation, enterSimulation, isSimulationBusy,
    activeCampaignId: () => campaign, JSON_URLS: urls,
    readGameStateBundle: async () => { assert.ok(isSimulationBusy()); reads++; return bundle; },
    normalizeScenarioPrehistory: value => value, normalizeString: v => String(v ?? ""),
    normalizeEvents: v => v, normalizeWorldState: v => v,
    prehistoryPayload: v => v,
    applyScenarioPrehistory: async value => { assert.ok(isSimulationBusy()); assert.deepEqual(value,bundle.world.prehistory); applied++; return true; },
    isActiveFeatureEnabled: () => { throw Error("Stored record must not ask the model"); },
  };
  const entry = Function(...Object.keys(deps), text + "\nreturn entry;")(...Object.values(deps));
  beginSimulation();
  const first = entry({waitForIdle:true,canStart:()=>startAllowed});
  try { await Promise.resolve(); assert.equal(reads,0); assert.equal(applied,0); }
  finally { endSimulation(); }
  assert.equal(await first,true);
  assert.equal(reads,1); assert.equal(applied,1); assert.equal(isSimulationBusy(),false);
  beginSimulation();
  const stale = entry({waitForIdle:true,canStart:()=>startAllowed});
  campaign="other";urls.game="other/game";endSimulation();
  assert.equal(await stale,null);assert.equal(reads,1);assert.equal(applied,1);
  beginSimulation();
  const menu = entry({waitForIdle:true,canStart:()=>startAllowed});
  startAllowed=false;endSimulation();
  assert.equal(await menu,"later");assert.equal(reads,1);assert.equal(applied,1);
  startAllowed=true;
  const controller=new AbortController();
  beginSimulation();
  const canceled=entry({waitForIdle:true,signal:controller.signal,canStart:()=>startAllowed});
  controller.abort();
  try { await assert.rejects(canceled,{name:"AbortError"}); }
  finally { endSimulation(); }
  assert.equal(reads,1);assert.equal(applied,1);assert.equal(isSimulationBusy(),false);
});

test("N049: UI uses a campaign-scoped, cancelable deferred attempt",()=>{
 const panel=fs.readFileSync(new URL("../GameUI/time.jsx",import.meta.url),"utf8");
 assert.match(panel,/pregameAttemptedRef\.current\?\.abort\(\);[\s\S]*?\}, \[flagGameId\]\)/);
 assert.match(panel,/maybeGeneratePregameHistory\(\{\s*waitForIdle: true,\s*signal: controller\.signal,\s*canStart: \(\) => !isMainMenuOpen\(\) && String\(getLibraryState\(\)\?\.activeGame\?\.id \|\| ""\) === flagGameId/);
 assert.match(panel,/outcome === "later" && pregameAttemptedRef\.current === controller/);
});
test("N049: report-derived 12-party authored agreement compiles without guessing Fuso identity, and survives a genuinely unknown relation",async()=>{
 const {compilePregameBootstrapCandidate,PREGAME_BOOTSTRAP_CONTRACT_VERSION}=await import("./pregameBootstrapCompiler.js");
 const {normalizeWorldState}=await import("../../runtime/gameState.js");
 const parties=["Liberion","Fuso","Karlsland","Britannia","Suomus","Ostmark","Ostman Empire","South Africa","Britannian Raj","Gallia","Orussia","Faraway Land"];
 const names=[...parties,"Neuroi Hive"];
 const w=normalizeWorldState({customRegions:true,polityOverrides:Object.fromEntries(names.map(name=>[name,{name,status:"active"}])),regionOwnershipOverrides:Object.fromEntries(names.map((name,i)=>["r"+i,name]))});
 const facts=[
  {ref:"f1",kind:"war",title:"Second Neuroi War",status:"active",sideA:["Karlsland"],sideB:["Neuroi Hive"],startedDate:"1939-09-01",sourceEventRefs:["e2"]},
  {ref:"f2",kind:"relation",a:"Japan",b:"Karlsland",score:15,sourceEventRefs:["e1"]},
  {ref:"manual-f1",kind:"agreement",type:"alliance",title:"Allied Powers, Pact of Defence",parties,terms:"if One was attacked, others come to their defense.",startedDate:"1939-09-01"}
 ];
 const a=source.indexOf("const compileScenarioPrehistoryFacts ="),b=source.indexOf("\nconst applyScenarioPrehistory =",a);
 assert.ok(a>=0&&b>a);
 const compile=Function("normalizeArray","normalizeString","compilePregameBootstrapCandidate","buildPregameSemanticCandidate",source.slice(a,b)+"\nreturn compileScenarioPrehistoryFacts;")(
  v=>Array.isArray(v)?v:[],v=>String(v??"").trim(),compilePregameBootstrapCandidate,payload=>({contractVersion:PREGAME_BOOTSTRAP_CONTRACT_VERSION,facts:payload.canonicalUpdates})
 );
 const before=JSON.stringify(w),result=compile({facts,world:w,eventIdsByRef:new Map([["e1","pregame-1"],["e2","pregame-2"]]),startDate:"1944-08-13"});
 assert.ok(result.compilation?.ok,JSON.stringify(result));
 assert.equal(result.compilation.projectedWorld.agreements.length,1);
 assert.deepEqual(new Set(result.compilation.projectedWorld.agreements[0].parties),new Set(parties));
 assert.equal(result.compilation.projectedWorld.wars.length,1);
 assert.deepEqual(result.leftOut,[]);
 assert.ok(result.compilation.projectedWorld.relations.some(r=>[r.a,r.b].includes("Japan")&&[r.a,r.b].includes("Karlsland")&&r.score===15));
 assert.ok(!result.compilation.projectedWorld.relations.some(r=>[r.a,r.b].includes("Fuso")));
 const unknown=compile({facts:facts.map(f=>f.ref==="f2"?{...f,a:"Definitely Unknown Fictional Identity"}:f),world:w,eventIdsByRef:new Map([["e1","pregame-1"],["e2","pregame-2"]]),startDate:"1944-08-13"});
 assert.ok(unknown.compilation?.ok,JSON.stringify(unknown));
 assert.deepEqual(new Set(unknown.compilation.projectedWorld.agreements[0].parties),new Set(parties));
 assert.equal(unknown.compilation.projectedWorld.wars.length,1);
 assert.deepEqual(unknown.leftOut.map(f=>f.ref),["f2"]);
 assert.equal(JSON.stringify(w),before);
});
