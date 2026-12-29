import test from "node:test";
import assert from "node:assert/strict";
import { JSON_URLS, readJson, primeJson, setRuntimeAssetEndpoints } from "./assets.js";
import { mutatePlayerActionsState, mutatePlayerChatsState, mutatePlayerAdvisorState, readPlayerAdvisorMessages } from "./gameState.js";
import { playerWriteOptions, mergeActorChatSnapshot } from "./playerControlActions.js";
import { assertRuntimeActorWrite } from "../../server/runtimeActorTransition.js";

const gameId="pac04-fixture";
const A="France", B="Spain";
const game=(country=A,revision=2,round=3)=>({country,round,gameDate:"1914-01-03",playerControl:{version:1,revision,formerCountries:[country===A?B:A]}});
const foreignAction={id:"b",ownerCode:B,title:"Foreign order",text:"Foreign order",extra:{retain:true}};
const foreignChat={id:"cb",player:B,countries:[{name:A}],messages:[{role:"user",text:"Private Spanish note"}],extra:42};
const envelope={role:"advisor-seats",seats:{Spain:[{role:"user",text:"Private Spanish cabinet"}]},metadata:"keep"};
let docs, puts, broken, switchOnPut, nonce=0;
const reset=()=>{
  docs={game:game(),world:{},actions:[{id:"a",ownerCode:A,title:"French order",text:"French order"},foreignAction],
    chat:[{id:"ca",player:A,countries:[{name:B}],messages:[]},foreignChat],
    advisor:[{role:"user",text:"French cabinet"},envelope]};
  puts=0;broken="";switchOnPut=false;
  setRuntimeAssetEndpoints({token:"pac04-"+(++nonce)});
};
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
globalThis.fetch=async (url,init={})=>{
  const parsed=new URL(String(url),"http://local");
  const key=parsed.pathname.split("/").at(-1);
  if(init.method==="PUT"){
    puts++;
    if(switchOnPut)docs.game=game(B,3);
    try {assertRuntimeActorWrite(key,parsed.searchParams.get("expectedGameId"),parsed.searchParams.get("expectedActor"),gameId,docs.game);}
    catch(error){return response({error:error.message},400);}
    docs[key]=JSON.parse(init.body);
    return response(docs[key]);
  }
  if(key===broken)return response({},503);
  return Object.hasOwn(docs,key)?response(docs[key]):response({},404);
};
const options=()=>playerWriteOptions(docs.game,gameId);

test("native action writer scopes edits, assigns owner, and preserves foreign raw record",async()=>{
  reset();
  const stamp=options();
  docs.game=game(A,2,4);
  const own=await mutatePlayerActionsState(rows=>{
    assert.deepEqual(rows.map(row=>row.id),["a"]);
    return [{id:"new",text:"New order",title:"New order"}];
  },stamp);
  assert.deepEqual(own.map(row=>[row.id,row.ownerCode]),[["new",A]]);
  assert.deepEqual(docs.actions.find(row=>row.id==="b"),foreignAction);
  assert.equal(puts,1);
});
test("foreign IDs, foreign owners and malformed source reads cannot mutate the queue",async()=>{
  reset();
  const before=structuredClone(docs.actions), stamp=options();
  await assert.rejects(mutatePlayerActionsState(()=>[{id:"b",text:"takeover"}],stamp),/foreign record identity/);
  await assert.rejects(mutatePlayerActionsState(()=>[{id:"new",ownerCode:B,text:"takeover"}],stamp),/reassign/);
  broken="actions";
  await assert.rejects(mutatePlayerActionsState(()=>[],stamp));
  assert.equal(puts,0);
  assert.deepEqual(docs.actions,before);
});
test("ABA and actor switch at actual PUT refuse stale writes",async()=>{
  reset();
  const stamp=options(), before=structuredClone(docs.actions);
  docs.game=game(A,4);
  await assert.rejects(mutatePlayerActionsState(()=>[],stamp),/actor changed/);
  assert.equal(puts,0);
  const current=options(); switchOnPut=true;
  await assert.rejects(mutatePlayerActionsState(()=>[],current));
  assert.equal(puts,1);
  assert.deepEqual(docs.actions,before);
});
test("diplomatic snapshot adds own chat without dropping concurrent new thread or foreign history",async()=>{
  reset();
  const snapshot=[{id:"ca",player:A,countries:[{name:B}],messages:[],status:"closed"},{id:"newchat",countries:[{name:B}],messages:[]}];
  docs.chat.push({id:"concurrent",player:A,countries:[{name:"Germany"}],messages:[]});
  const result=await mutatePlayerChatsState(rows=>mergeActorChatSnapshot(rows,snapshot),options());
  assert.deepEqual(new Set(result.map(row=>row.id)),new Set(["ca","newchat","concurrent"]));
  assert.equal(docs.chat.find(row=>row.id==="newchat").player,A);
  assert.deepEqual(docs.chat.find(row=>row.id==="cb"),foreignChat);
});
test("Advisor reads and writes only the active root, preserving reserved envelopes exactly",async()=>{
  reset();
  assert.deepEqual(await readPlayerAdvisorMessages({force:true}),[docs.advisor[0]]);
  const stamp=options();
  await mutatePlayerAdvisorState(rows=>{
    assert.equal(rows.length,1);return [...rows,{role:"user",text:"New French question"}];
  },stamp);
  assert.deepEqual(docs.advisor.at(-1),envelope);
  await assert.rejects(mutatePlayerAdvisorState(()=>[envelope],stamp),/invalid advisor transcript/);
  docs.game=game(A,4);
  await assert.rejects(mutatePlayerAdvisorState(()=>[],stamp),/actor changed/);
  assert.equal(puts,1);
});
test("an older pending runtime GET cannot overwrite a freshly primed generation",async()=>{
  reset();
  const url=JSON_URLS.game, old=docs.game, newer=game(B,3);
  const original=globalThis.fetch;
  let release;
  globalThis.fetch=()=>new Promise(resolve=>{release=()=>resolve(response(old));});
  try {
    const pending=readJson(url,{force:true});
    while(!release)await Promise.resolve();
    primeJson(url,newer);
    release();
    assert.deepEqual(await pending,newer);
    assert.deepEqual(await readJson(url),newer);
  } finally {globalThis.fetch=original;}
});

test("the chat writer stamps a delayed reply with the live date, keeping other players' records intact",async()=>{
  reset();
  const stamp=options();
  docs.game.gameDate="1914-01-04";
  docs.game.round++;
  const result=await mutatePlayerChatsState((rows,date)=>{
    assert.equal(date,"1914-01-04");
    return rows.map(row=>({...row,messages:[...row.messages,{role:"leader",speaker:B,id:"live",time:date,text:"Received."}]}));
  },stamp);
  assert.equal(result.length,1);
  assert.equal(result[0].messages.at(-1).time,"1914-01-04");
  assert.deepEqual(docs.chat.find(row=>row.id==="cb"),foreignChat);
});
