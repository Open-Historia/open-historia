import test from "node:test";
import assert from "node:assert/strict";
import { acceptProjectPlanInWorld, projectStatTargetIssue, describeProjectStatTargets, projectStatSheetOf, statValueOf, normalizeProjectEffect } from "./projectEngine.js";
import { normalizeAgreementEffect } from "./agreementEffects.js";
import { normalizeWorldState, advanceProjectsInWorld, applyProjectOutcomesToWorld } from "./gameState.js";
import { militaryReadinessOf } from "./militaryStats.js";
import { militaryPower } from "./militaryPower.js";
import { seatPlanOf } from "../multiplayer/host/seatProjects.js";
const owner="France", path="military.readiness";
const stat=change=>({type:"stat",stat:path,change});
const definition={version:2,sections:[{key:"national",label:"National",stats:[{key:"militaryForces",label:"Readiness",kind:"index",nativeMetric:"militaryReadiness"}]}]};
const baseline=()=>normalizeWorldState({polityOverrides:{France:{name:owner,status:"active",military:{readiness:70}}},countryStats:{France:{population:{total:1e6},economy:{gdp:1.2e12},military:{spending:50}}}});
const plan=(change,more={})=>({durationDays:100,monthlyCost:1e8,benefitVersion:2,effects:[stat(change)],...more});
test("readiness Project admission uses inherited baseline, strict whole completion points and same host price",()=>{
 const w=baseline(), before=structuredClone(w);
 assert.equal(statValueOf(projectStatSheetOf(w,owner),path),70);
 assert.ok(Number.isNaN(statValueOf({military:{readiness:"70"}},path)));
 const accepted=acceptProjectPlanInWorld(plan(6),w,owner,definition);
 assert.deepEqual(accepted.effects,[stat(6)]);
 assert.deepEqual(seatPlanOf(plan(6),{owner,world:w,statDefinition:definition}),accepted);
 assert.throws(()=>acceptProjectPlanInWorld(plan(1.5),w,owner,definition),/whole nonzero/);
 assert.equal(normalizeProjectEffect(stat(1.5)),null);
 assert.throws(()=>acceptProjectPlanInWorld(plan(5),{...w,polityOverrides:{}},owner,definition),/assessed target baseline/);
 assert.throws(()=>acceptProjectPlanInWorld({...plan(5),benefitVersion:undefined},{...w,polityOverrides:{}},owner),/assessed target baseline/);
 const zero=structuredClone(w);zero.countryStats.France.military.readiness=0;
 assert.equal(statValueOf(projectStatSheetOf(zero,owner),path),0);
 assert.deepEqual(acceptProjectPlanInWorld(plan(1),zero,owner,definition).effects,[stat(1)]);
 assert.match(projectStatTargetIssue({effects:[{type:"stat",stat:"customStats.militaryForces",change:1}]},definition),/use military.readiness/);
 assert.match(describeProjectStatTargets(definition),/Readiness: military.readiness/);
 assert.deepEqual(w,before);
 const inheritedOnly=normalizeWorldState({polityOverrides:{France:{name:owner,status:"active",military:{readiness:60}}},projectFundingMode:"nonmonetary"});
 assert.equal(statValueOf(projectStatSheetOf(inheritedOnly,owner),path),60);
 assert.deepEqual(acceptProjectPlanInWorld(plan(2,{monthlyCost:0}),inheritedOnly,owner,definition).effects,[stat(2)]);
 const groupOnly={groups:{France:{military:{readiness:90}}}};
 assert.ok(Number.isNaN(statValueOf(projectStatSheetOf(groupOnly,owner),path)));
 assert.throws(()=>acceptProjectPlanInWorld(plan(1),groupOnly,owner,definition),/assessed target baseline/);
 const wrapper={...groupOnly,polityOverrides:{France:{name:owner,status:"active"}}};
 assert.equal(statValueOf(projectStatSheetOf(wrapper,owner),path),90);
 assert.deepEqual(acceptProjectPlanInWorld(plan(1),{...wrapper,projectFundingMode:"nonmonetary"},owner,definition).effects,[stat(1)]);
 assert.equal(normalizeAgreementEffect({...stat(4),party:owner}),null);
 assert.equal(normalizeAgreementEffect({...stat(4),party:owner},{scale:"year"}),null);
});
test("native completion reads inherited readiness, saturates and records actual gain exactly once",()=>{
 const before=baseline();
 before.polityOverrides.France.military.readiness=98;
 before.projects=[{id:"p1",name:"Training",ownerCode:owner,progress:99,plan:{durationDays:100,monthlyCost:1e8,effects:[stat(6)]}}];
 const world=normalizeWorldState(before),power=militaryPower(world,owner);
 const advanced=advanceProjectsInWorld({baseWorld:world,world,fromDate:"2026-01-01",toDate:"2026-01-03",host:owner,round:2});
 const released=applyProjectOutcomesToWorld({world:advanced.world,outcomes:advanced.outcomes,host:owner});
 assert.equal(militaryReadinessOf(released.world,owner),100);
 assert.equal(released.world.polityOverrides.France.military.readiness,98);
 assert.equal(militaryPower(released.world,owner),power);
 assert.deepEqual(released.applied.map(row=>[row.effect.stat,row.effect.change]),[[path,2]]);
 const row=released.world.projects[0].benefitReceipts.completion.rows[0];
 assert.equal(row.before,98);assert.equal(row.after,100);
 const replay=applyProjectOutcomesToWorld({world:normalizeWorldState(JSON.parse(JSON.stringify(released.world))),outcomes:advanced.outcomes,host:owner});
 assert.equal(replay.applied.length,0);assert.equal(militaryReadinessOf(replay.world,owner),100);
});
test("paid readiness yield fractions survive save and split periods without premature rounding",()=>{
 const w=baseline();
 w.projects=[{id:"p1",name:"Reserve training",ownerCode:owner,status:"active",established:true,progress:100,plan:{durationDays:30,monthlyCost:1e6,ongoing:true,yields:[stat(.5)]}}];
 const advance=(world,from,to)=>advanceProjectsInWorld({baseWorld:world,world,fromDate:from,toDate:to,host:owner,round:2});
 const release=advanced=>applyProjectOutcomesToWorld({world:advanced.world,outcomes:advanced.outcomes,host:owner}).world;
 const long=release(advance(w,"2026-01-01","2026-03-02"));
 const first=release(advance(w,"2026-01-01","2026-01-31"));
 assert.equal(militaryReadinessOf(first,owner),70);
 assert.equal(first.projects[0].yieldSettlement.carry[0].amount,.5);
 const split=release(advance(normalizeWorldState(JSON.parse(JSON.stringify(first))),"2026-01-31","2026-03-02"));
 assert.equal(militaryReadinessOf(split,owner),71);
 assert.equal(militaryReadinessOf(long,owner),71);
 assert.deepEqual(split.projects[0].yieldSettlement,long.projects[0].yieldSettlement);
});

test("a formerly assessed target with no remaining baseline receives no fabricated project benefit",()=>{
 const w=baseline();
 delete w.polityOverrides.France.military;
 w.projects=[{id:"p1",name:"Training",ownerCode:owner,progress:99,plan:{durationDays:100,monthlyCost:1e8,effects:[stat(5)]}}];
 const world=normalizeWorldState(w);
 const advanced=advanceProjectsInWorld({baseWorld:world,world,fromDate:"2026-01-01",toDate:"2026-01-03",host:owner,round:2});
 const released=applyProjectOutcomesToWorld({world:advanced.world,outcomes:advanced.outcomes,host:owner});
 assert.equal(militaryReadinessOf(released.world,owner),null);
 assert.equal(released.applied.length,0);
 const row=released.world.projects[0].benefitReceipts.completion.rows[0];
 assert.equal(row.before,null);assert.equal(row.after,null);
});

test("technology and troop quality inherit only recorded ratings for an active country with a standard sheet", () => {
  for (const field of ["quality", "technology"]) {
    const world = baseline();
    delete world.polityOverrides.France.military.readiness;
    world.polityOverrides.France.military[field] = 62;
    const before = structuredClone(world);
    const effect = { type: "stat", stat: "military." + field, change: 2 };
    const proposal = plan(2, { effects: [effect] });
    const admitted = acceptProjectPlanInWorld(proposal, world, owner);
    assert.deepEqual(admitted.effects, [effect]);
    assert.deepEqual(seatPlanOf(proposal, { owner, world }), admitted);
    assert.deepEqual(world, before);
    assert.equal(statValueOf(projectStatSheetOf(world, owner), effect.stat), 62);
    const live = structuredClone(world);
    live.countryStats.France.military[field] = 0;
    assert.equal(statValueOf(projectStatSheetOf(live, owner), effect.stat), 0);
    for (const patch of [
      { polityOverrides: {} }, { countryStats: {} },
      { polityOverrides: { France: { ...world.polityOverrides.France, status: "dormant" } } },
      { polityOverrides: { France: { ...world.polityOverrides.France, military: { [field]: "62" } } } },
      { countryStats: { France: { ...world.countryStats.France, customStats: { counter: 1 } } } },
    ]) {
      const altered = { ...world, ...patch };
      assert.ok(!Number.isFinite(statValueOf(projectStatSheetOf(altered, owner), effect.stat)));
      assert.throws(() => acceptProjectPlanInWorld(proposal, altered, owner), /assessed target baseline|requires|budget/);
    }
    const current = normalizeWorldState({ ...world, projects: [{ id: "p1", name: "Training", ownerCode: owner,
      progress: 99, plan: admitted }] });
    const advanced = advanceProjectsInWorld({ baseWorld: current, world: current, fromDate: "2026-01-01",
      toDate: "2026-02-01", host: owner, round: 2 });
    const released = applyProjectOutcomesToWorld({ world: advanced.world, outcomes: advanced.outcomes, host: owner });
    assert.equal(released.world.countryStats.France.military[field], 64);
    assert.equal(released.world.polityOverrides.France.military[field], 62);
    assert.equal(released.world.countryStats.France.military.readiness, undefined);
    const replay = applyProjectOutcomesToWorld({ world: normalizeWorldState(JSON.parse(JSON.stringify(released.world))),
      outcomes: advanced.outcomes, host: owner });
    assert.equal(replay.applied.length, 0);
    assert.equal(replay.world.countryStats.France.military[field], 64);
  }
});
