/*! Open Historia — canonical whole-turn commit atomicity regressions © 2026. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test, { after, before } from "node:test";

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "oh-turn-commit-test-"));
process.env.OH_DATA_DIR = DATA_DIR;

let store;
let gameId;
const readData = (key) => store.readRuntimeJsonAsset(key).data;

const generation = (n) => ({
  actions: [{ id: `action-${n}`, status: "planned", text: `Action ${n}` }],
  chat: [{ id: `chat-${n}`, countries: [], messages: [] }],
  events: [{ id: `event-${n}`, date: `2000-01-${String(n).padStart(2, "0")}`, title: `Event ${n}` }],
  game: { country: "", gameDate: `2000-01-${String(n).padStart(2, "0")}`, round: n },
  colors: { [`polity-${n}`]: [n, n, n] },
  world: { ownerSchema: 4, customRegions: true, notes: `generation-${n}` },
});

before(async () => {
  store = await import("./libraryStore.js");
  const created = store.createGame({ id: "turn-commit-atomicity", name: "Atomicity Test", setActive: true });
  gameId = created.game.id;
});

after(() => {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test("whole-turn commit publishes all six canonical assets as one generation", () => {
  const expected = generation(1);
  const result = store.writeRuntimeTurnState(expected);
  assert.ok(result.transactionId);
  for (const key of ["actions", "chat", "events", "game", "colors", "world"]) {
    assert.deepEqual(readData(key), result.assets[key], key);
  }
  const journal = path.join(DATA_DIR, "games", gameId, "storage", "turn-commit-journal.json");
  assert.equal(fs.existsSync(journal), false, "successful publication must remove the journal");
});

test("an interruption after every file stage recovers to the complete accepted generation before reads", () => {
  const journal = path.join(DATA_DIR, "games", gameId, "storage", "turn-commit-journal.json");

  for (let failAfterAssetIndex = 0; failAfterAssetIndex < 6; failAfterAssetIndex += 1) {
    store.writeRuntimeTurnState(generation(10 + failAfterAssetIndex));
    const intended = generation(20 + failAfterAssetIndex);

    assert.throws(
      () => store.writeRuntimeTurnState(intended, { failAfterAssetIndex }),
      /Injected turn-commit failure/,
      `failure stage ${failAfterAssetIndex}`,
    );
    assert.equal(fs.existsSync(journal), true, `stage ${failAfterAssetIndex} must leave recovery journal`);

    // Any canonical runtime read is a publication boundary. It must complete the
    // journal first, so callers never receive a permanently mixed generation.
    readData("game");
    assert.equal(fs.existsSync(journal), false, `stage ${failAfterAssetIndex} recovery must clear journal`);

    for (const key of ["actions", "chat", "events", "game", "colors", "world"]) {
      assert.deepEqual(
        readData(key),
        intended[key],
        `${key} must belong to generation ${20 + failAfterAssetIndex} after recovery`,
      );
    }
  }
});

test("a pending journal is recovered before a later single-asset runtime write", () => {
  const intended = generation(40);
  assert.throws(
    () => store.writeRuntimeTurnState(intended, { failAfterAssetIndex: 1 }),
    /Injected turn-commit failure/,
  );

  store.writeRuntimeJsonAsset("actions", [{ id: "after-recovery", status: "planned" }]);
  assert.deepEqual(readData("actions"), [{ id: "after-recovery", status: "planned" }]);
  // The other five domains must first have been rolled forward from the journal.
  for (const key of ["chat", "events", "game", "colors", "world"]) {
    assert.deepEqual(readData(key), intended[key], key);
  }
});

test("whole-turn commit refuses a generation stamped for a different active campaign", () => {
  const baseline = generation(50);
  store.writeRuntimeTurnState(baseline);
  assert.throws(
    () => store.writeRuntimeTurnState({ ...generation(51), expectedGameId: "some-other-campaign" }),
    /belongs to game .*some-other-campaign.*active/,
  );
  for (const key of ["actions", "chat", "events", "game", "colors", "world"]) {
    assert.deepEqual(readData(key), baseline[key], `${key} must remain on the active campaign generation`);
  }
});

test("the save catalog recovers a pending generation before exposing date/action/event metadata", () => {
  const intended = generation(60);
  assert.throws(
    () => store.writeRuntimeTurnState(intended, { failAfterAssetIndex: 0 }),
    /Injected turn-commit failure/,
  );
  const journal = path.join(DATA_DIR, "games", gameId, "storage", "turn-commit-journal.json");
  assert.equal(fs.existsSync(journal), true);

  const catalog = store.getGameCatalog();
  const entry = catalog.games.find((game) => game.id === gameId);
  assert.equal(fs.existsSync(journal), false, "catalog read must recover before reading generation files");
  assert.equal(entry.currentDate, intended.game.gameDate);
  assert.equal(entry.eventCount, intended.events.length);
  assert.equal(entry.pendingActions, intended.actions.length);
});


const actorGeneration = (country, revision = 0) => ({
  ...generation(1),
  game: { country, gameDate:"2000-01-01",round:1,...(revision?{playerControl:{version:1,revision,formerCountries:country==="France"?["Spain"]:["France"]}}:{}) },
});
const baseHashes=()=>Object.fromEntries(["actions","chat","events","game","colors","world","advisor","intercepts"].map(key=>[key,createHash("sha256").update(JSON.stringify(readData(key))).digest("hex")]));
const session=revision=>({controlSession:JSON.stringify({gameId,revision})});
const privateGeneration = (from, to, revision, expectedGameId) => ({
  ...actorGeneration(to,revision),
  expectedGameId,
  expectedTransitionBase:baseHashes(),
  expectedActor:{country:from,revision:revision-1,round:1,gameDate:"2000-01-01"},
  advisor:[{role:"user",text:"Cabinet of "+to}],
  intercepts:{Testland:{reportId:"report-"+to,exchanges:[]}},
});
let actorFixture=0;
const seedActorGeneration=(revision=0)=>{
  gameId=store.createGame({id:"actor-fixture-"+(++actorFixture),name:"Actor fixture "+actorFixture,setActive:true}).game.id;
  store.writeRuntimeTurnState(actorGeneration("France"));
  if(revision===2) {
    store.writeRuntimeTurnState(privateGeneration("France","Spain",1,gameId));
    store.writeRuntimeTurnState(privateGeneration("Spain","France",2,gameId));
  }
};
test("actor change journals both private sidecars and recovers after every file stage",()=>{
  for(let stage=0;stage<8;stage++){
    seedActorGeneration();
    store.writeRuntimeJsonAsset("advisor",[{role:"user",text:"Old cabinet"}]);
    store.writeRuntimeJsonAsset("intercepts",{Testland:{reportId:"old"}});
    const intended=privateGeneration("France","Spain",1,gameId);
    assert.throws(()=>store.writeRuntimeTurnState(intended,{failAfterAssetIndex:stage}),/Injected turn-commit failure/);
    const journal=path.join(DATA_DIR,"games",gameId,"storage","turn-commit-journal.json");
    assert.equal(fs.existsSync(journal),true);
    // A private read must also recover a complete generation.
    assert.deepEqual(readData("advisor"),intended.advisor);
    assert.equal(fs.existsSync(journal),false);
    for(const key of ["actions","chat","events","game","colors","world","advisor","intercepts"]){
      assert.deepEqual(readData(key),intended[key],key+" after stage "+stage);
    }
  }
});
test("actor transition requires complete sidecars, a matching campaign, unchanged clock and fresh revision",()=>{
  seedActorGeneration();
  const intended=privateGeneration("France","Spain",1,gameId);
  const old=Object.fromEntries(["game","advisor","intercepts"].map(key=>[key,readData(key)]));
  const {intercepts: omitted,...partial}=intended;
  assert.ok(omitted);
  for(const payload of [
    partial,
    {...intended,expectedGameId:""},
    {...intended,expectedActor:{...intended.expectedActor,revision:1}},
    {...intended,game:{...intended.game,round:2}},
    {...intended,game:{...intended.game,country:"France"}},
  ]){
    assert.throws(()=>store.writeRuntimeTurnState(payload),/Player control|Actor transition/);
    for(const [key,value] of Object.entries(old))assert.deepEqual(readData(key),value);
  }
  store.writeRuntimeTurnState(intended);
  store.writeRuntimeTurnState(privateGeneration("Spain","France",2,gameId));
  assert.throws(()=>store.writeRuntimeTurnState(intended),/controlling actor or campaign clock changed/);
  assert.equal(readData("game").playerControl.revision,2);
  assert.equal(readData("advisor")[0].text,"Cabinet of France");
  // Ordinary commits leave the separate sidecars untouched.
  store.writeRuntimeTurnState({...actorGeneration("France",2),game:{...readData("game"),round:2,gameDate:"2000-01-02"}},session(2));
  assert.equal(readData("advisor")[0].text,"Cabinet of France");
  assert.equal(readData("intercepts").Testland.reportId,"report-France");
});

test("ordinary actor-fenced turns refuse same-country ABA and leave every domain untouched",()=>{
  seedActorGeneration(2);
  const baseline=Object.fromEntries(["actions","chat","events","game","colors","world","advisor","intercepts"].map(key=>[key,readData(key)]));
  const intended={...actorGeneration("France",2),game:{...readData("game"),round:2,gameDate:"2000-01-02"},expectedGameId:gameId,
    expectedTurnActor:{country:"France",revision:0,round:1,gameDate:"2000-01-01"}};
  assert.throws(()=>store.writeRuntimeTurnState(intended),/clock changed/);
  for(const [key,value] of Object.entries(baseline))assert.deepEqual(readData(key),value,key);
  store.writeRuntimeTurnState({...intended,expectedTurnActor:{...intended.expectedTurnActor,revision:2}});
  assert.equal(readData("game").round,2);
  assert.deepEqual(readData("advisor"),baseline.advisor);
  assert.deepEqual(readData("intercepts"),baseline.intercepts);
});

test("desktop single document actor fence rejects stale, ambiguous or wrong campaign stamps",()=>{
  seedActorGeneration(2);
  const baseline=readData("actions");
  const stamp={country:"France",revision:2,round:1,gameDate:"2000-01-01"};
  const good={expectedGameId:gameId,expectedActor:JSON.stringify(stamp)};
  for(const options of [{...good,expectedActor:JSON.stringify({...stamp,revision:0})},{...good,expectedActor:[good.expectedActor,good.expectedActor]},{...good,expectedGameId:"wrong"},{expectedActor:good.expectedActor}]){
    assert.throws(()=>store.writeRuntimeJsonAsset("actions",[],options),/Player control/);
    assert.deepEqual(readData("actions"),baseline);
  }
  store.writeRuntimeTurnState({...actorGeneration("France",2),game:{...readData("game"),round:2,gameDate:"2000-01-02"}},session(2));
  store.writeRuntimeJsonAsset("actions",[],good);
  assert.deepEqual(readData("actions"),[]);
});

test("paired unit order journal recovers every file stage and preserves all other domains",()=>{
  for(let stage=0;stage<2;stage++){
    seedActorGeneration(2);
    const game=readData("game"),world=readData("world"),actions=readData("actions");
    const untouched=Object.fromEntries(["game","chat","events","colors","advisor","intercepts"].map(key=>[key,readData(key)]));
    const before={actions,units:world.units??[],pendingUnitOrders:world.pendingUnitOrders??[]};
    const after={...before,actions:[...actions,{id:"new-unit-order",ownerCode:"France",text:"Deploy"}],
      units:[...before.units,{id:"new-unit",ownerCode:"France",name:"New unit"}]};
    const payload={expectedGameId:gameId,expectedUnitActor:{country:game.country,revision:2,round:game.round,gameDate:game.gameDate},unitOrderMutation:{before,after}};
    assert.throws(()=>store.writeRuntimeTurnState(payload,{failAfterAssetIndex:stage}),/Injected turn-commit failure/);
    assert.deepEqual(readData("actions"),after.actions);
    assert.deepEqual(readData("world").units,after.units);
    for(const [key,value] of Object.entries(untouched))assert.deepEqual(readData(key),value,key);
    assert.throws(()=>store.writeRuntimeTurnState(payload),/queue or units changed/);
    assert.deepEqual(readData("actions"),after.actions);
  }
});
test("paired unit order and restore commits refuse a stale actor epoch",()=>{
  seedActorGeneration(2);
  const game=readData("game"), world=readData("world"),actions=readData("actions");
  const before={actions,units:world.units??[],pendingUnitOrders:world.pendingUnitOrders??[]};
  const old={country:"France",revision:0,round:game.round,gameDate:game.gameDate};
  assert.throws(()=>store.writeRuntimeTurnState({expectedGameId:gameId,expectedUnitActor:old,unitOrderMutation:{before,after:before}}),/clock changed/);
  const same={...old,revision:2};
  const next={...actorGeneration("France",2),game:{...game,round:2,gameDate:"2000-01-02"}};
  store.writeRuntimeTurnState(next,session(2));
  const restore={...actorGeneration("France",2),expectedGameId:gameId,expectedRestoreActor:{...same,round:2,gameDate:"2000-01-02"}};
  assert.throws(()=>store.writeRuntimeTurnState({...restore,game:actorGeneration("France").game}),/cannot cross/);
  assert.equal(readData("game").round,2);
  store.writeRuntimeTurnState(restore);
  assert.equal(readData("game").round,1);
  assert.equal(readData("game").playerControl.revision,2);
});

test("a stale page cannot write after A to B to A, even with a freshly read actor stamp",()=>{
  seedActorGeneration(2);
  const old=session(0),fresh=session(2),game=readData("game");
  const before=readData("world");
  assert.throws(()=>store.writeRuntimeJsonAsset("world",{...before,notes:"stale"},old),/reload before writing/);
  assert.throws(()=>store.writeRuntimeJsonAsset("world",{...before,notes:"old client"}),/reload before writing/);
  assert.throws(()=>store.writeRuntimeJsonAsset("world",{...before,notes:"fresh stamp old page"},{...old,expectedGameId:gameId,expectedActor:JSON.stringify({country:game.country,revision:2,round:game.round,gameDate:game.gameDate})}),/reload before writing/);
  assert.deepEqual(readData("world"),before);
  store.writeRuntimeJsonAsset("world",{...before,notes:"fresh"},fresh);
  assert.equal(readData("world").notes,"fresh");
  assert.throws(()=>store.writeRuntimeJsonAsset("game",{...game,playerControl:undefined},fresh),/cannot change actor revision/);
});
test("a country switch rejects an intervening canonical document edit",()=>{
  seedActorGeneration();
  const proposal=privateGeneration("France","Spain",1,gameId);
  store.writeRuntimeJsonAsset("advisor",[{role:"user",text:"A new cabinet message"}],session(0));
  assert.throws(()=>store.writeRuntimeTurnState(proposal,session(0)),/campaign documents changed/);
  assert.equal(readData("game").country,"France");
  assert.equal(readData("advisor")[0].text,"A new cabinet message");
  store.writeRuntimeTurnState(privateGeneration("France","Spain",1,gameId),session(0));
  assert.equal(readData("game").country,"Spain");
});

test("a closed campaign that once changed actor can still be edited from the library without a page session",()=>{
  seedActorGeneration(2);
  const closed=gameId;
  store.createGame({id:"actor-fixture-other-"+actorFixture,name:"Other",setActive:true});
  assert.doesNotThrow(()=>store.updateGame(closed,{gamePatch:{language:"French"}}));
  // The open campaign keeps its fence.
  seedActorGeneration(2);
  assert.throws(()=>store.updateGame(gameId,{gamePatch:{language:"French"}}),/campaign control changed/);
  assert.doesNotThrow(()=>store.updateGame(gameId,{gamePatch:{language:"French"}},session(2)));
});
