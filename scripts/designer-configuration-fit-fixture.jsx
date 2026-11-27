import React,{useLayoutEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {flushSync} from "react-dom";
import DesignerSimulationWorkspace from "../src/Game/GameUI/DesignerSimulationWorkspace.jsx";
import DesignerRulesAIWorkspace from "../src/Game/GameUI/DesignerRulesAIWorkspace.jsx";
import {normalizeFeatureSettings} from "../server/gameFeatures.js";
import {editablePromptPack,PROMPT_EDITOR_SECTIONS} from "../src/Game/AI/gameplayPrompts.js";
import {guidanceSegmentsFor} from "../src/Game/AI/promptGuidance.js";
import "../src/Game/GameUI/advancedScenarioDesigner.css";
import "../src/Game/GameUI/designerMilitaryConfiguration.css";

const groups=["World dynamics","Political simulation","Military systems","Economic simulation","Campaign behaviour","Public communications"];
const initial={name:"Synthetic layout fixture",gameDate:"2026-01-01",country:"Example",language:"English",simulationRules:"Respect historical evidence.",features:normalizeFeatureSettings({}),projectFundingMode:"gdp-proxy",prompts:editablePromptPack({})};
const details={scenario:{id:"synthetic-layout"}};
const root=createRoot(document.getElementById("root"));
let snapshot;
const noop=()=>{};
function Fixture(){
 const [page,setPage]=useState("simulation"),[form,setForm]=useState(initial);
 useLayoutEffect(()=>{snapshot=()=>form;},[form]);
 const change=(key,value)=>setForm(old=>({...old,[key]:value}));
 return <div className="oh-ad-shell"><div className="oh-ad-top">Advanced Scenario Designer</div><div className="oh-ad-body"><nav className="oh-ad-nav"><button onClick={()=>setPage("simulation")}>Simulation</button><button onClick={()=>setPage("rules")}>Rules &amp; AI</button></nav><main className="oh-ad-main">{page==="simulation"?<DesignerSimulationWorkspace form={form} onChange={change} busy={false} onWorld={noop} onWarfare={noop} onStatistics={noop} onPrompts={noop} onStartingConditions={noop} onHistory={noop}/>:<DesignerRulesAIWorkspace form={form} details={details} onChange={change} busy={false}/>}</main></div></div>;
}
flushSync(()=>root.render(<Fixture/>));
const main=()=>document.querySelector(".oh-ad-main");
const wait=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
const rect=e=>e.getBoundingClientRect();
const failures=[],measurements=[];let tested=0;
const check=(condition,where,detail)=>{if(!condition)failures.push({where,detail});};
const label=e=>e.textContent.trim().slice(0,80);
const select=(scope,text)=>[...scope.querySelectorAll("button")].find(b=>b.textContent.trim()===text);
const click=async(el)=>{if(!el)throw Error("Missing control");el.click();await wait();};
const contains=(a,b)=>a.left>=b.left-2&&a.right<=b.right+2&&a.top>=b.top-2&&a.bottom<=b.bottom+2;
const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>2&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2;
const visible=e=>e.getClientRects().length&&rect(e).width>0&&rect(e).height>0;
function inspect(where){
 tested++;
 check(main().scrollWidth<=main().clientWidth+2,where,"outer horizontal overflow");
 for(const row of main().querySelectorAll(".oh-sim-related")){
  const copy=row.firstElementChild,action=row.lastElementChild,a=rect(copy),b=rect(action),r=rect(row),paragraph=copy.querySelector("p");
  measurements.push({where,width:r.width,description:a.width,button:b.width,height:r.height});
  check(a.width>=Math.min(180,r.width*.45),where,"description crushed to "+a.width+" of "+r.width);
  check(contains(a,r)&&contains(b,r)&&!overlap(a,b),where,"related action escapes or overlaps its row");
  check(paragraph.scrollWidth<=paragraph.clientWidth+2,where,"prose overflows own content box");
  check(action.scrollWidth<=action.clientWidth+2,where,"action label clips");
  // Check actual rendered text, not just the zero-width flex item rectangle.
  const range=document.createRange();range.selectNodeContents(paragraph);
  check([...range.getClientRects()].every(line=>contains(line,r)&&!overlap(line,b)),where,"description text protrudes into action");
 }
 for(const e of main().querySelectorAll(".oh-sim-toggle,.oh-sim-card header,.oh-rules-toolbar,.oh-rules-contract label,.oh-rules-comparison")){
  if(e.children.length!==2||!visible(e))continue;
  const a=rect(e.children[0]),b=rect(e.children[1]),r=rect(e);
  const control=e.children[0].matches("input[type=checkbox]");
  check(a.width>=(control?10:Math.min(36,r.width*.12))&&b.width>=Math.min(24,r.width*.08),where,"collapsed sibling: "+label(e));
  check(!overlap(a,b),where,"sibling overlap: "+label(e));
 }
 for(const e of main().querySelectorAll("button,.oh-ad-card p,.oh-rules-editor small,.oh-war-numeric>small")){
  if(!visible(e)||e.closest("[hidden]"))continue;
  if(e.tagName==="BUTTON")check(e.scrollWidth<=e.clientWidth+3,where,"clipped button: "+label(e));
  else if(e.textContent.trim().length>45)check(rect(e).width>=Math.min(100,main().clientWidth*.35),where,"narrow prose: "+label(e));
 }
}
window.mockPromptWriting=async()=>({toolInput:{proposal:"Respect historical evidence, and retain established canon.",notes:["Review evidence."]}});
async function run(){
 const initialText=JSON.stringify(snapshot());
 inspect("Simulation overview");
 for(const [i,name] of groups.entries()){
  const action=i===0?main().querySelector('[aria-label="Configure '+name+'"]'):[...main().querySelectorAll(".oh-sim-nav")].find(e=>e.textContent.includes(name));
  await click(action);inspect("Simulation "+name);
 }
 await click(select(document.querySelector(".oh-ad-nav"),"Rules & AI"));
 const directory=main().querySelector(".oh-rules-directory");
 inspect("Simulation Rules");
 await click(select(main(),"Generate proposal"));
 for(let i=0;i<100&&!main().querySelector(".oh-rules-review");i++)await wait();
 if(!main().querySelector(".oh-rules-review"))throw Error("Mock proposal was not rendered");
 inspect("Simulation Rules proposal");
 for(const section of PROMPT_EDITOR_SECTIONS){
  await click(select(directory,section.label));inspect(section.label);
  const segments=guidanceSegmentsFor(section.key);
  for(const segment of segments){await click(select(main().querySelector(".oh-rules-passages"),segment.label));inspect(section.label+" / "+segment.label);}
 }
 check(JSON.stringify(snapshot())===initialText,"shared draft","layout navigation or proposal mutated draft");
 document.getElementById("result").textContent=JSON.stringify({tested,failures,measurements});
}
run().catch(error=>{document.getElementById("result").textContent=JSON.stringify({tested,failures,measurements,error:String(error),stack:error.stack});});
