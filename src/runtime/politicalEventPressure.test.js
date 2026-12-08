import test from "node:test";
import assert from "node:assert/strict";
import { readEventPressureRows, validateEventPressure, collectPoliticalEventPulses, eventPressureSignalsAt } from "./politicalEventPressure.js";
import { normalizePoliticalActors } from "./politicalActors.js";
import { normalizeEvents } from "./gameState.js";
import { advancePoliticalBackgroundSimulation } from "./politicalBackground.js";
import { advancePoliticalBackgroundKernel } from "./politicalBackgroundKernel.js";

const row = { polityKey: "A", issue: "reform", direction: "positive", intensity: "major", contentious: true };
const event = (round = 3, date = "2026-01-01", rows = [row], sequence = 1) => ({
  id: "event-ai-r" + String(round).padStart(4, "0") + "-" + date.replace(/[^0-9]/g, "") + "-" + String(sequence).padStart(3, "0"),
  date, title: "Public reform demonstration", description: "Public demonstration for reform.",
  concerns: ["A", "B"], impacts: { politicalPressureSignals: rows },
});
const world = () => ({
  politicalActors: normalizePoliticalActors({ byPolity: {
    A: { polityKey: "A", politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
      government: { form: "Parliamentary republic", rulingPartyIds: ["gov"] },
      parties: [
        { id: "gov", name: "Government", support: { percent: 55 }, politicalResponse: { issues: { reform: { position: -100, sensitivity: 100 } } } },
        { id: "opp", name: "Opposition", support: { percent: 35 }, politicalResponse: { issues: { reform: { position: 100, sensitivity: 100 } } } },
      ] },
    B: { polityKey: "B" },
  } }),
  polityOverrides: { A: { name: "A", aliases: ["Old A"], status: "active" }, B: { name: "B", status: "active" } },
  ownerCodes: ["A", "B"], countryStats: {}, relations: [], wars: [],
  politicalSimulation: { lastProcessedRound: 2, lastProcessedDate: "2026-01-01" },
});
const backgroundAdvance = async payload => advancePoliticalBackgroundKernel(payload);
const pressure = result => result.world.politicalActors.byPolity.A.politicalPressures.issues.reform;

test("packed evidence normalizes to canonical qualitative rows and rejects malformed families", () => {
  assert.deepEqual(readEventPressureRows(["A~reform~positive~major~true"]), { rows: [row], error: "" });
  assert.equal(readEventPressureRows(["A~reform~neutral~minor~false"]).rows[0].contentious, false);
  for (const bad of [null, [row, row], [{...row, issue:"cost_of_living"}], [{...row, salience:100}], [{...row, contentious:0}], ["A~reform~positive~major~TRUE"], Array(5).fill(row)]) {
    const result = readEventPressureRows(bad);
    assert.ok(result.error);
    assert.deepEqual(result.rows, []);
  }
  assert.deepEqual(normalizeEvents([event()])[0].impacts.politicalPressureSignals, [row]);
  assert.deepEqual(normalizeEvents(normalizeEvents([event()]))[0].impacts.politicalPressureSignals, [row]);
  assert.deepEqual(normalizeEvents([{...event(), audience:["A"]}])[0].impacts.politicalPressureSignals, []);
});

test("evidence requires public dated events and an existing concerned actor", () => {
  const w = world();
  assert.deepEqual(validateEventPressure(event(3, "2026-01-01", [{...row, polityKey:"Old A"}]), w).rows, [row]);
  for (const bad of [
    {...event(), audience:["A"]}, {...event(), date:"unknown"},
    {...event(), concerns:["B"]}, event(3, "2026-01-01", [{...row, polityKey:"Unknown"}]),
    event(3, "2026-01-01", [row, {...row, polityKey:"Old A"}]),
    {...event(), impacts:{politicalPressureSignals:[row], polityChanges:[{operation:"dissolve", code:"A"}]}},
  ]) assert.ok(validateEventPressure(bad,w).error);
  w.polityOverrides.A.status = "dissolved";
  const b = {...row, polityKey:"B"};
  assert.deepEqual(validateEventPressure(event(3,"2026-01-01",[row,b]),w,{skipInactive:true}).rows,[b]);
});

test("only unconsumed canonical round IDs inside the window are read", () => {
  const w = world();
  const same = event();
  const duplicate = event(3,"2026-01-01",[row],2);
  const pulses = collectPoliticalEventPulses({world:w, clock:w.politicalSimulation, round:3, toDate:"2026-01-01",
    events:[event(2), same, event(4), {...same,id:"arbitrary"}, event(3,"2026-01-02"), duplicate, duplicate]});
  assert.equal(pulses.A.length,1);
  assert.equal(pulses.A[0].source.id,same.id);
  assert.equal(pulses.A[0].ageMonths,0);
  assert.deepEqual(collectPoliticalEventPulses({world:w,clock:{lastProcessedRound:3},round:3,toDate:same.date,events:[same]}),{});
});

test("event pulses decay from their actual date and are bounded without structural overlap", () => {
  const w = world();
  const events = Array.from({length:11}, (_,i)=>event(3,"2026-01-01",[row],i+1));
  const {A:pulses} = collectPoliticalEventPulses({world:w,events,clock:w.politicalSimulation,round:3,toDate:"2026-01-01"});
  assert.deepEqual(eventPressureSignalsAt(pulses,1),[]);
  const signals = eventPressureSignalsAt(pulses);
  assert.ok(signals.reduce((sum,s)=>sum+s.salience,0)<=24.00001);
  assert.ok(signals.reduce((sum,s)=>sum+s.strain,0)<=24.00001);
  assert.ok(eventPressureSignalsAt([{...pulses[0],ageMonths:4}])[0].salience < 14);
});

test("same-day accepted events apply once without advancing monthly response", async () => {
  const w=world(), events=[event()];
  const result=await advancePoliticalBackgroundSimulation({world:w,events,fromDate:"2026-01-01",toDate:"2026-01-01",round:3,backgroundAdvance});
  assert.equal(result.skipped,false);
  assert.equal(result.plan.responseTicks,0);
  assert.equal(pressure(result).salience,14);
  assert.equal(result.world.politicalSimulation.lastProcessedRound,3);
  assert.equal(w.politicalActors.byPolity.A.politicalPressures,undefined);
  assert.deepEqual(result.world.politicalActors.byPolity.A.parties,w.politicalActors.byPolity.A.parties);
  const repeat=await advancePoliticalBackgroundSimulation({world:result.world,events,fromDate:"2026-01-01",toDate:"2026-01-01",round:4,backgroundAdvance});
  assert.equal(repeat.skipped,true);
  assert.equal(pressure(repeat).salience,14);
});

test("failed worker preserves cursor and persisted evidence catches up exactly once", async () => {
  const w=world(), events=[event()];
  const failed=await advancePoliticalBackgroundSimulation({world:w,events,fromDate:"2026-01-01",toDate:"2026-01-01",round:3,backgroundAdvance:async()=>({skipped:true,reason:"worker-unavailable"})});
  assert.equal(failed.world,w);
  const next=await advancePoliticalBackgroundSimulation({world:failed.world,events,fromDate:"2026-01-01",toDate:"2026-02-01",round:4,backgroundAdvance});
  assert.ok(pressure(next).salience>0 && pressure(next).salience<14);
  const repeat=await advancePoliticalBackgroundSimulation({world:next.world,events,fromDate:"2026-02-01",toDate:"2026-02-01",round:5,backgroundAdvance});
  assert.equal(repeat.skipped,true);
  assert.deepEqual(pressure(repeat),pressure(next));
});

test("dated evidence cannot change support at monthly ticks before it exists", () => {
  const w=world();
  const {A:pulses}=collectPoliticalEventPulses({world:w,events:[event(3,"2026-07-01")],clock:w.politicalSimulation,round:3,toDate:"2026-07-01"});
  const run = (ageMonths,remainder) => advancePoliticalBackgroundKernel({actorsByPolity:w.politicalActors.byPolity,
    eventPulsesByPolity:{A:[{...pulses[0],ageMonths}]},months:6.5,responseTicks:6,responseRemainderMonths:remainder,round:3,updatedAt:"2026-07-01"});
  const late=run(0,0.5);
  assert.equal(late.pressurePatchesByPolity.A.issues.reform.salience,14);
  assert.equal(late.responseOperations.length,0);
  const early=run(5,0.5);
  assert.ok(early.responseOperations.length>0);
  assert.ok(early.pressurePatchesByPolity.A.issues.reform.salience<14);
});
