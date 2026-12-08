import test from "node:test";
import assert from "node:assert/strict";
import { playerActionsFor, scopedActionBundle, settleActorActions, assertActorActionReferences } from "./playerControlActions.js";
import { heldTurnOutdated } from "./turnCommit.js";
import { actorStamp, assertActorTransitionRequest } from "../../server/runtimeActorTransition.js";

const game={country:"Luxembourg",round:3,gameDate:"2026-02-01",playerControl:{version:1,revision:1,formerCountries:["Latvia"]}};
const rows=[
 {id:"a",ownerCode:"Latvia",title:"Latvian pending",status:"planned"},
 {id:"b",ownerCode:"Luxembourg",title:"Luxembourg pending",status:"planned"},
 {id:"c",ownerCode:"Luxembourg",title:"Another Luxembourg order",status:"planned"},
 {id:"d",ownerCode:"Latvia",title:"Latvian historical",status:"resolved"},
];
const event=id=>({id:"e",impacts:{actionIds:[id]}});
test("only the controlling government's pending and historical orders are in its action context",()=>{
 const bundle={game,world:{},actions:rows};
 assert.deepEqual(scopedActionBundle(bundle).actions,[rows[1],rows[2]]);
 assert.equal(bundle.actions,rows);
 assert.deepEqual(playerActionsFor(rows,{...game,playerControl:undefined},{}),rows);
 assert.deepEqual(playerActionsFor(rows,{...game,humanCountries:["Latvia","Luxembourg"]},{}),rows);
});
test("settlement preserves inactive orders without overdue marks and refuses a foreign citation",()=>{
 const next=settleActorActions(rows,[event("b")],game,{}, {round:4});
 assert.equal(next[0],rows[0]);
 assert.equal(next[3],rows[3]);
 assert.equal(next[1].status,"resolved");
 assert.equal(next[2].overdue,true);
 assert.throws(()=>assertActorActionReferences(rows,[event("a")],game,{}),/another government/);
 assert.throws(()=>settleActorActions(rows,[event("a")],game,{}, {round:4}),/another government/);
});
test("same-date return to a government does not revive its held turn",()=>{
 const returned={...game,playerControl:{...game.playerControl,revision:3}};
 assert.equal(heldTurnOutdated(returned,game),true);
 assert.equal(heldTurnOutdated(game,game),false);
 const payload={expectedGameId:"save",expectedTurnActor:actorStamp(game),game:{...game,round:4}};
 assert.throws(()=>assertActorTransitionRequest(payload,returned),/clock changed/);
 assert.doesNotThrow(()=>assertActorTransitionRequest(payload,game));
 assert.throws(()=>assertActorTransitionRequest({...payload,game:{...payload.game,playerControl:{...game.playerControl,revision:2}}},game),/epoch/);
});
