import test from "node:test";
import assert from "node:assert/strict";
import { JSON_URLS, readJson, setRuntimeAssetEndpoints } from "./assets.js";
import { mutateCanonicalTurnState } from "./gameState.js";
import { actorStamp } from "../../server/runtimeActorTransition.js";
import { planPlayerControlTransition } from "./playerControlTransition.js";

const A="France", B="Spain";
const base=()=>({
  game:{country:A,gameDate:"1914-01-01",round:1},world:{projects:[{id:"p",name:"Port project"}]},
  actions:[{id:"a",title:"Order",text:"Order"}],chat:[{id:"c",countries:[{name:B}],messages:[]}],
  events:[],colors:{},advisor:[{role:"user",text:"French cabinet"}],intercepts:{Spain:{reportId:"secret"}},
});
let docs=base(),calls=0,brokenRead="",badEcho=false;
globalThis.fetch=async (url,init={})=>{
  const text=String(url);
  if(text.includes("/api/runtime/turn-commit")){
    calls++;
    const payload=JSON.parse(String(init.body));
    const {expectedActor,expectedGameId,...assets}=payload;
    assert.ok(expectedActor&&expectedGameId);
    docs=assets;
    const echo=badEcho?Object.fromEntries(Object.entries(assets).filter(([key])=>key!=="advisor"&&key!=="intercepts")):assets;
    return {ok:true,status:200,json:async()=>({assets:echo,transactionId:"actor-test"})};
  }
  const key=new URL(text,"http://local").pathname.split("/").at(-1);
  if(key===brokenRead)return new Response("broken",{status:503});
  if(Object.hasOwn(docs,key))return new Response(JSON.stringify(docs[key]),{status:200,headers:{"Content-Type":"application/json"}});
  return new Response("missing",{status:404});
};
const switchTo=(target,expectedActor=actorStamp(docs.game))=>mutateCanonicalTurnState(current=>planPlayerControlTransition(current,{
  target,expectedActor,legacyOwner:A,eligibleCountries:[A,B],
}),{expectedActor,expectedGameId:"actor-fixture"});
test("actual canonical mutation seam publishes both private caches and keeps ownership on round trip",async()=>{
  docs=base();calls=0;badEcho=false;brokenRead="";
  setRuntimeAssetEndpoints({token:"actor-fixture"});
  const old=actorStamp(docs.game);
  const committed=await switchTo(B);
  assert.equal(committed.game.country,B);
  assert.equal(committed.world.projects[0].ownerCode,A);
  assert.deepEqual(committed.advisor,[{role:"advisor-seats",seats:{France:[{role:"user",text:"French cabinet"}]}}]);
  assert.deepEqual(await readJson(JSON_URLS.advisor),committed.advisor);
  assert.deepEqual(await readJson(JSON_URLS.intercepts),committed.intercepts);
  await switchTo(A);
  assert.equal(calls,2);
  assert.equal(docs.game.playerControl.revision,2);
  assert.equal(docs.advisor[0].text,"French cabinet");
  await assert.rejects(switchTo(B,old),/clock changed/);
  assert.equal(calls,2);
});
test("failed canonical or private read never reaches the commit",async()=>{
  for(const key of ["actions","world","advisor","intercepts"]){
    docs=base();calls=0;badEcho=false;brokenRead=key;
    setRuntimeAssetEndpoints({token:"actor-fail-"+key});
    await assert.rejects(switchTo(B));
    assert.equal(calls,0,key);
  }
  brokenRead="";
});
test("an older store omitting private sidecars cannot be treated as a verified transition",async()=>{
  docs=base();calls=0;badEcho=true;brokenRead="";
  setRuntimeAssetEndpoints({token:"actor-bad-echo"});
  await assert.rejects(switchTo(B),/receipt is incomplete/);
  assert.equal(calls,1);
  badEcho=false;
});
