/*! Open Historia — advance news reservations. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { createPressDesk } from "./pressDesk.js";

const start = { id:"slot1", language:"ru", country:"Home", date:"2016-01-31", months:3, enabled:true, ready:true };
const plan = () => [{date:"2016-02-02"}, {date:"2016-04-30"}];
const finish = () => new Promise(resolve => setImmediate(resolve));
const reply = async list => list.map(assignment => ({ assignment, article:{ date:assignment.date } }));
function store(overrides = {}) {
  const values = new Map(), calls = [], progress = [];
  const options = {
    load: id => structuredClone(values.get(id)),
    save: (id, value) => values.set(id,structuredClone(value)),
    request: (...args) => { calls.push(args); return reply(...args); },
    publish: value => progress.push(value),
    ...overrides,
  };
  return { values, calls, progress, open: () => createPressDesk(options) };
}

test("reserve before requesting and reuse a whole quarter across pauses, reloads, settings and a rewind", async () => {
  const { open, calls, values, progress } = store();
  const desk = open();
  desk.refresh(start, plan);
  desk.refresh(start, plan);
  assert.equal(desk.due(start.id,"2016-02-02"),null);
  await finish();
  assert.equal(calls.length,1);
  assert.equal(values.get(start.id).end,"2016-04-30");
  assert.deepEqual(progress,["preparing","ready"]);
  assert.equal(desk.due(start.id,"2016-04-30").language,"ru");
  assert.equal(desk.due("other","2016-04-30"),null);
  desk.close();
  const again = open();
  for (const date of ["2016-03-10","2016-01-01","2016-02-02","2016-02-01"]) {
    again.refresh({...start,date,months:1},plan);
    await finish();
    assert.equal(calls.length,1);
    assert.equal(!!again.due(start.id,"2016-02-02"),date==="2016-02-01");
  }
  again.refresh({...start,date:"2016-04-30",months:1},()=>[{date:"2016-05-04"}]);
  await finish();
  assert.equal(calls.length,2);
  assert.equal(values.get(start.id).end,"2016-05-30");
  assert.ok(again.due(start.id,"2016-05-04"));
});

test("cancel the departing campaign and never publish an old response into the next game", async () => {
  const waiting = [];
  const { open, values } = store({request:(rows,language,signal) => new Promise(resolve =>
    waiting.push({signal, finish:()=>resolve(reply(rows))}))});
  const desk = open();
  desk.refresh(start,plan);
  await finish();
  assert.equal(values.get(start.id).items.length,0);
  desk.refresh({...start,id:"slot2"},plan);
  assert.equal(waiting[0].signal.aborted,true);
  await finish();
  waiting[0].finish();
  await finish();
  assert.equal(desk.due("slot2","2016-02-02"),null);
  waiting[1].finish();
  await finish();
  assert.ok(desk.due("slot2","2016-02-02"));
  desk.refresh({...start,id:"slot2",enabled:false},plan);
  assert.equal(desk.due("slot2","2016-02-02"),null);
  assert.equal(values.get(start.id).items.length,0);
});

test("disabled news, no provider, no assignments, no persistent storage and a transient mount cost nothing", async () => {
  const first = store({save:()=>{throw new Error("storage full");}});
  for (const flags of [{enabled:false},{months:0},{ready:false},{date:"bad"},{country:""},{}]) {
    const desk = first.open();
    desk.refresh({...start,...flags},plan);
    await finish();
    assert.equal(first.calls.length,0);
  }
  const {open,calls} = store();
  const desk = open();
  desk.refresh(start,plan);
  desk.close();
  await finish();
  desk.refresh(start,()=>[]);
  await finish();
  assert.equal(calls.length,0);
});

test("a failure or a concurrent window cannot start another paid attempt", async () => {
  let attempts = 0, lock = Promise.resolve();
  const { open, progress } = store({
    request:async()=>{attempts++; throw new Error("offline");},
    lock:(_, fn) => (lock = lock.then(fn,fn)),
  });
  const a = open(), b = open();
  a.refresh(start,plan);
  b.refresh(start,plan);
  await finish();
  open().refresh({...start,language:"fr"},plan);
  a.refresh({...start,date:"2016-02-01"},plan);
  await finish();
  assert.equal(attempts,1);
  assert.equal(progress.at(-1),"local");
  assert.equal(a.due(start.id,"2016-02-02"),null);
});
