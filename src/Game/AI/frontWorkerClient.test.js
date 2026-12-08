import test from "node:test";
import assert from "node:assert/strict";

test("aborted page requests do not reply into later runs; unreadable messages release pending callers", async()=>{
  const prior=globalThis.Worker;
  let worker, release;
  globalThis.Worker=class {
    constructor(){worker=this;this.sent=[];}
    postMessage(m){this.sent.push(m);}
    terminate(){this.terminated=true;}
  };
  try {
    const {fightOffPage,offPageAvailable}=await import("./frontWorkerClient.js");
    const controller=new AbortController();
    const first=fightOffPage({readMap:()=>new Promise(resolve=>{release=resolve;})},{signal:controller.signal});
    const r=worker.sent.find(m=>m.kind==="run");
    const answer=worker.onmessage({data:{kind:"ask",run:r.id,id:1,name:"readMap"}});
    const rejected=assert.rejects(first,{name:"AbortError"});
    controller.abort();
    await rejected;
    release(null);
    await answer;
    assert.ok(!worker.sent.some(m=>m.kind==="answer"));
    const next=fightOffPage({});
    const failed=assert.rejects(next,e=>e.offPage===true);
    worker.onmessageerror({});
    await failed;
    assert.equal(worker.terminated,true);
    assert.equal(offPageAvailable(),false);
  } finally {if(prior===undefined)delete globalThis.Worker;else globalThis.Worker=prior;}
});
