import assert from "node:assert/strict";
import test from "node:test";

import { createPoliticalWorldV2Checkpoint } from "./checkpoint.js";
import {
  clearPoliticalWorldV2Checkpoint,
  clearPoliticalWorldV2CheckpointMemoryForTests,
  loadPoliticalWorldV2Checkpoint,
  savePoliticalWorldV2Checkpoint,
} from "./storage.js";

test("checkpoint persistence falls back to memory without touching scenario canon", async () => {
  clearPoliticalWorldV2CheckpointMemoryForTests();
  const checkpoint = createPoliticalWorldV2Checkpoint({
    scenarioId: "scenario-a",
    inputFingerprint: "pw2-test",
    stagedWorld: { politicalActors: { byPolity: { Alpha: { id: "alpha" } } } },
  });
  await savePoliticalWorldV2Checkpoint(checkpoint);
  const loaded = await loadPoliticalWorldV2Checkpoint("scenario-a");
  assert.equal(loaded.inputFingerprint, "pw2-test");
  assert.equal(loaded.stagedWorld.politicalActors.byPolity.Alpha.id, "alpha");

  await clearPoliticalWorldV2Checkpoint("scenario-a");
  assert.equal(await loadPoliticalWorldV2Checkpoint("scenario-a"), null);
});

test("legacy run listing migrates only matching records and never reads heavy payloads on a warm list",async()=>{
  const {installFakeIndexedDb}=await import("../../../runtime/web/fakeIndexedDb.js");
  const {listPoliticalActorReviewCheckpoints,deletePoliticalActorReviewCheckpoints}=await import("./storage.js");
  const db=installFakeIndexedDb(),dbName="oh-political-world-v2";
  clearPoliticalWorldV2CheckpointMemoryForTests();
  const make=(scenarioId,actorReviewOnly=true)=>({...createPoliticalWorldV2Checkpoint({scenarioId,scenarioDate:"2026-01-01",inputFingerprint:"pw2-test",stagedWorld:{marker:"preserved",politicalActors:{byPolity:{}}}}),actorReviewOnly});
  const first="actor-review:alpha:one",second="actor-review:alpha:two",other="actor-review:alphabet:three",normal="normal-workspace";
  const a=make(first),b=make(second),c=make(other),d=make(normal,false);
  await savePoliticalWorldV2Checkpoint(a);await savePoliticalWorldV2Checkpoint(b);await savePoliticalWorldV2Checkpoint(c);await savePoliticalWorldV2Checkpoint(d);
  await savePoliticalWorldV2Checkpoint({...a,modelCalls:2});
  const primary=db.rows(dbName,"checkpoints"),backups=db.rows(dbName,"checkpointBackups"),index=db.rows(dbName,"actorReviewIndex");
  // Old version had no summary; second survives only through its JSON mirror.
  index.clear();primary.delete(second);
  clearPoliticalWorldV2CheckpointMemoryForTests();
  let primaryReads=[],backupReads=[];
  const primaryGet=primary.get.bind(primary),backupGet=backups.get.bind(backups);
  primary.get=k=>{primaryReads.push(k);return primaryGet(k);};
  backups.get=k=>{backupReads.push(k);return backupGet(k);};
  const rows=await listPoliticalActorReviewCheckpoints("alpha");
  assert.deepEqual(rows.map(x=>x.reviewId).sort(),[first,second].sort());
  assert.equal(rows.find(x=>x.reviewId===first).modelCalls,2);
  assert.deepEqual(primaryReads,[first]);
  assert.deepEqual(backupReads,["latest:"+second]);
  assert.equal(index.size,2);
  primaryReads=[];backupReads=[];
  assert.deepEqual(await listPoliticalActorReviewCheckpoints("alpha"),rows);
  assert.deepEqual(primaryReads,[]);
  assert.deepEqual(backupReads,[]);
  // Date-based recovery must not load detached review payloads either.
  const recovered=await loadPoliticalWorldV2Checkpoint("changed-id",{scenarioDate:"2026-01-01"});
  assert.equal(recovered.stagedWorld.marker,"preserved");
  assert.ok(primaryReads.every(k=>!String(k).startsWith("actor-review:")));
  assert.ok(backupReads.every(k=>!String(k).includes("actor-review:")));
  await assert.rejects(deletePoliticalActorReviewCheckpoints("alpha",[first,other]),/scope/);
  assert.ok(primary.has(first));assert.ok(primary.has(other));assert.ok(primary.has(normal));
  assert.equal(await deletePoliticalActorReviewCheckpoints("alpha",[first]),1);
  assert.equal(await loadPoliticalWorldV2Checkpoint(first),null);
  assert.ok(!primary.has(first)&&!backups.has("latest:"+first)&&!backups.has("previous:"+first)&&!index.has(first));
  assert.deepEqual((await listPoliticalActorReviewCheckpoints("alpha")).map(x=>x.reviewId),[second]);
  assert.equal(await deletePoliticalActorReviewCheckpoints("alpha",[second]),1);
  assert.deepEqual(await listPoliticalActorReviewCheckpoints("alpha"),[]);
  assert.equal(await loadPoliticalWorldV2Checkpoint(second),null);
  assert.ok(primary.has(other)&&primary.has(normal)&&backups.has("latest:"+normal));
  clearPoliticalWorldV2CheckpointMemoryForTests();
});
