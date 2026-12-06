import test from "node:test";
import assert from "node:assert/strict";
import {createFeaturedSpotlight, curatedFeaturedPosts, FEATURED_STORAGE_KEY} from "./featuredSpotlight.js";
const posts = n => Array.from({length:n}, (_,i)=>({id:i+1,pinned:true,bundleUrl:"checked-source",releaseUrl:"checked-release"}));
const storage = () => { const data=new Map(); return {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}; };
for(const n of [1,2,3,4,5]) test("featured rotation supports "+n+" curated scenarios",()=>{
  const store=storage(), p=posts(n), seen=[];
  for(let i=0;i<n*3;i++){
    const launch=createFeaturedSpotlight({storage:store,random:()=>0.23});
    const result=launch(p);
    assert.equal(result.length,n);assert.equal(new Set(result.map(x=>x.id)).size,n);
    assert.equal(launch([...p].reverse())[0].id,result[0].id);
    assert.equal(launch(p)[0].id,result[0].id);
    seen.push(result[0].id);
  }
  for(let i=0;i<seen.length;i+=n)assert.equal(new Set(seen.slice(i,i+n)).size,n);
  if(n>1)for(let i=1;i<seen.length;i++)assert.notEqual(seen[i-1],seen[i]);
});
test("refresh preserves a still-available spotlight; removal and changing pins reconcile safely",()=>{
  const store=storage(),launch=createFeaturedSpotlight({storage:store,random:()=>0});
  const first=launch(posts(3))[0].id;
  assert.equal(launch(posts(5))[0].id,first);
  assert.deepEqual(launch([]),[]);
  assert.equal(launch(posts(5))[0].id,first);
  const rest=posts(5).filter(p=>p.id!==first);
  const replacement=launch(rest);
  assert.equal(replacement.length,4);assert.notEqual(replacement[0].id,first);
  assert.notEqual(createFeaturedSpotlight({storage:store,random:()=>0})(rest)[0].id,replacement[0].id);
});
test("only checked unique pins are featured; cap at five, tolerate corrupt or unavailable storage",()=>{
  const p=posts(7);
  assert.deepEqual(curatedFeaturedPosts([{...p[0],releaseUrl:null},{...p[1],pinned:false},p[2],p[2],...p]).map(x=>x.id),[3,1,2,4,5]);
  const store=storage();store.setItem(FEATURED_STORAGE_KEY,'{"ids":[1,2],"last":1,"remaining":[999]}');
  const launch=createFeaturedSpotlight({storage:store,random:()=>0.5});
  assert.equal(launch(p).length,5);
  const unavailable={getItem(){throw Error("denied")},setItem(){throw Error("denied")}};
  const local=createFeaturedSpotlight({storage:unavailable,random:()=>0.5});
  assert.equal(local(p)[0].id,local(p)[0].id);
});
