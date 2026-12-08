import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import {flushSync} from "react-dom";
import {StatsWidgetGrid, StatsWidgetReading, StatsSystemWidgetPreview} from "../src/Game/GameUI/StatsWidgetGrid.jsx";
import StatsCanvasTile from "../src/Game/GameUI/StatsCanvasTile.jsx";
import AdvancedStatsCanvas from "../src/Game/GameUI/AdvancedStatsCanvas.jsx";
import StatAssessmentHistory from "../src/Game/GameUI/StatAssessmentHistory.jsx";
import StatsFinanceSummary from "../src/Game/GameUI/StatsFinanceSummary.jsx";
import {ClassifiedTreasuryReading} from "../src/Game/GameUI/NationalTreasuryCard.jsx";
import {sampleValue} from "../src/Game/GameUI/statsWidgetLibrary.js";
import {statsWidgetAppearances,validateStatsLayout} from "../server/statWidgetLayout.js";
import "../src/Game/GameUI/advancedStatsCanvas.css";
import "../src/Game/GameUI/countryDossier.css";

const root=createRoot(document.getElementById("root"));
const categories=n=>Array.from({length:n},(_,i)=>({key:"group"+i,label:n===3?["Industry","Agriculture","Services"][i]:"Category "+(i+1)+" with an extended name",color:["#64748b","#84cc16","#3b82f6"][i%3]}));
const scalar={key:"stat",kind:"percentage",label:"Inflation",icon:"",minimum:-100,maximum:100,decimals:2,suffix:"%"};
const composition={key:"mix",kind:"composition",label:"Economy share",icon:"",composition:{mode:"fixed",categories:categories(3)}};
const largeComposition={...composition,label:"Detailed economic sector composition",composition:{mode:"fixed",categories:categories(64),totalStatKey:"total"}};
const total={key:"total",kind:"currency",label:"Output",prefix:"$",decimals:2};
const longStat={...scalar,kind:"currency",minimum:undefined,maximum:undefined,label:"An unusually long but entirely legitimate metric label",prefix:"USD ",suffix:"accounting units",decimals:4};
const treasury={...total,key:"cash",nativeMetric:"treasuryCash",label:"National Treasury (liquid cash)"};
const specs=[
 ...statsWidgetAppearances(scalar).map(appearance=>({name:appearance,stat:scalar,appearance,value:3.2,options:{showChange:true,showAxes:true}})),
 ...statsWidgetAppearances(composition).map(appearance=>({name:appearance,stat:composition,appearance,value:sampleValue(composition),count:3})),
 ...statsWidgetAppearances(largeComposition).map(appearance=>({name:appearance+"-64-amounts",stat:largeComposition,appearance,value:sampleValue(largeComposition),count:64,denominator:{stat:total,status:"ready",value:45000000000},options:{textSize:"large"}})),
 {name:"long-number",stat:longStat,appearance:"number",value:987654321012345.125,options:{textSize:"large"}},
 {name:"long-history",stat:longStat,appearance:"line",value:987654321012345.125,options:{textSize:"large",showChange:true,showAxes:true}},
 {name:"missing-value",stat:scalar,appearance:"line",value:null},
 {name:"source-review",stat:scalar,appearance:"number",value:null,sourceReview:true},
 {name:"treasury",stat:treasury,appearance:"number",treasuryMinor:"123456789012345678901234567890",options:{textSize:"large"}},
 {name:"classified",stat:treasury,appearance:"number",classified:true},
 {name:"finances",system:"finances",appearance:"finances",minW:6,minH:3},
 {name:"assessmentHistory",system:"assessmentHistory",appearance:"history",minW:6,minH:1}
];
const historySheet={statAssessmentReceipts:[{version:1,id:"stat-assessment-v1:1",date:"2026-01-08",round:2,kind:"manual-custom",shownCount:0,evidenceRefs:[],changes:[{metric:"customStats.mix",before:sampleValue(composition),after:sampleValue(composition)},{metric:"customStats.stat",before:3.1,after:3.2}]}]};
function Reading({spec,editor,mode}){
 if(spec.system==="assessmentHistory"&&mode==="player")return <StatAssessmentHistory sheet={historySheet} own shared={false} definition={{custom:false,sections:[{stats:[composition,scalar]}]}} layoutWidget/>;
 if(spec.system==="finances")return editor?<StatsSystemWidgetPreview system={spec.system}/>:<StatsFinanceSummary view={{liquidCashMinor:"123456789012345678901234567890",asOfDate:"2026-01-01",owner:true,monthlyCashFlows:{revenueMinor:"123456789012345678901234567890",ordinaryExpenditureMinor:"90000000000000000000000000000"},ordinaryArrearsMinor:"1234567890000000"}} fiscal={{fromDate:"2025-12-01",toDate:"2026-01-01",modeledNetMinor:"2500000000"}} status="Settled cash" onReview={()=>{}}/>;
 if(spec.system)return <StatsSystemWidgetPreview system={spec.system}/>;
 if(spec.classified)return <ClassifiedTreasuryReading stat={spec.stat} options={spec.options}/>;
 return <StatsWidgetReading stat={spec.stat} appearance={spec.appearance} value={spec.value} options={spec.options} treasuryMinor={spec.treasuryMinor} denominator={spec.denominator} illustrative>{spec.sourceReview&&<div className="oh-swg-note">{editor?"Review statistic source":<button className="oh-stat-source-review-link" type="button">Review statistic source</button>}</div>}{spec.name==="treasury"&&<div className="oh-swg-note">Available cash</div>}</StatsWidgetReading>;
}
function Case({spec,w,h,width,mode}){
 const editor=mode==="edit";
 const [open,setOpen]=useState(false);
 const section={key:"national",label:"National",stats:[...(spec.stat?[spec.stat]:[]),total]};
 const item={id:"test",sectionKey:section.key,x:0,y:0,w,h,appearance:spec.appearance,...(spec.system?{system:spec.system}:{metricKey:spec.stat.key})};
 const widgets=validateStatsLayout({version:1,widgets:[item,...(w<=9?[{id:"neighbor",sectionKey:section.key,x:w,y:0,w:12-w,h:1,metricKey:"total",appearance:"number"}]:[]),{id:"following",sectionKey:section.key,x:0,y:h,w:12,h:1,metricKey:"total",appearance:"number"}]},[section]).widgets;
 return <div className={mode==="player"?"oh-country-dossier":"oh-asc-artboard"} style={{width}} data-case={spec.name+":"+w+"x"+h} data-count={spec.count||0} data-mode={mode}><div className="fixture-inner">
  <StatsWidgetGrid section={section} widgets={widgets} editor={editor} renderWidget={widget=>{
    if(widget.id!=="test")return <div className="oh-swg-reading"><div className="oh-swg-label">Following row</div><div className="oh-swg-value">123</div></div>;
    const reading=<Reading spec={spec} editor={editor} mode={mode}/>;
    if(editor)return <StatsCanvasTile label={spec.stat?.label||spec.name} onSelect={()=>{}} onDrag={()=>{}} onDetails={()=>setOpen(v=>!v)} detailsOpen={open}>{reading}</StatsCanvasTile>;
    return mode==="preview"?<div className="oh-asc-tile">{reading}</div>:reading;
  }}/>
  {open&&<div className="oh-asc-widget-details"><Reading spec={spec} editor/></div>}
 </div></div>;
}
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const settle=async()=>{await frame();await frame();await frame();};
const EPS=2;
function contained(child,parent){
 const a=child.getBoundingClientRect(),b=parent.getBoundingClientRect();
 return a.top>=b.top-EPS&&a.bottom<=b.bottom+EPS&&a.left>=b.left-EPS&&a.right<=b.right+EPS;
}
function checkReading(reading,cell,expected,problems){
 if(!reading){problems.push("missing reading");return;}
 if(!contained(reading,cell))problems.push("reading outside cell "+reading.offsetHeight+"/"+cell.offsetHeight);
 if(reading.scrollWidth>reading.clientWidth+EPS||reading.scrollHeight>reading.clientHeight+EPS)problems.push("reading overflow "+reading.scrollWidth+"/"+reading.clientWidth+" "+reading.scrollHeight+"/"+reading.clientHeight);
 const rows=[...reading.querySelectorAll(".oh-swg-composition-entry")];
 if(rows.length!==expected)problems.push("category count "+rows.length+"/"+expected);
 for(const child of reading.querySelectorAll(".oh-swg-label,.oh-swg-value,.oh-swg-note,.oh-swg-composition-entry,.oh-swg-composition-entry>*,.oh-swg-composition-bar,.oh-swg-composition-chart,.oh-swg-meter,.oh-swg-gauge,.oh-swg-chart-frame,.oh-swg-change,.oh-swg-finance-heading,.oh-swg-finance-cash,.oh-swg-finance-rates,.oh-swg-finance-review")){
   if(!contained(child,reading))problems.push("child outside reading "+(child.className?.baseVal??child.className));
   // Ink can exceed its own line-height without being clipped. Check actual
   // text ranges against the reading and the fixed/auto cell instead.
   if(child.scrollWidth>child.clientWidth+EPS)problems.push("child horizontal overflow "+(child.className?.baseVal??child.className)+" "+child.scrollWidth+"/"+child.clientWidth);
   if(child.scrollHeight>child.clientHeight+EPS&&["hidden","clip","scroll","auto"].includes(getComputedStyle(child).overflowY))problems.push("clipped child "+(child.className?.baseVal??child.className));
 }
 const walker=document.createTreeWalker(reading,NodeFilter.SHOW_TEXT);
 for(let node=walker.nextNode();node;node=walker.nextNode()){
   if(!node.textContent.trim()||node.parentElement.closest("svg"))continue;
   const range=document.createRange();range.selectNodeContents(node);
   for(const r of range.getClientRects()){
     const b=reading.getBoundingClientRect();
     if(r.left<b.left-EPS||r.right>b.right+EPS||r.top<b.top-EPS||r.bottom>b.bottom+EPS)problems.push("text outside reading "+node.textContent.slice(0,45));
   }
 }
 for(const graph of reading.querySelectorAll(".oh-swg-chart-frame,.oh-swg-composition-chart,.oh-swg-gauge")){
   if(graph.getBoundingClientRect().height<22||graph.getBoundingClientRect().width<12)problems.push("collapsed graph");
 }
 if(reading.querySelector(".oh-swg-chart-frame")&&!reading.querySelector(".oh-swg-chart"))problems.push("missing historical plot");
 for(const svg of reading.querySelectorAll(".oh-swg-chart")){
   const bounds=svg.getBoundingClientRect();
   for(const t of svg.querySelectorAll("text")){
     const b=t.getBoundingClientRect();
     if(b.left<bounds.left-EPS||b.right>bounds.right+EPS||b.top<bounds.top-EPS||b.bottom>bounds.bottom+EPS)problems.push("chart label outside plot "+t.textContent);
   }
 }
}
const params=new URLSearchParams(location.hash.slice(1));
const width=Number(params.get("width")||540),mode=params.get("mode")||"player";
async function run(){
 const failures=[],fallbacks={},counts={};let tested=0;
 for(const spec of specs){
  const sizes=[];for(let w=spec.minW||3;w<=12;w++)for(let h=spec.minH||1;h<=4;h++)sizes.push({w,h});
  flushSync(()=>root.render(<React.Fragment key={spec.name}>{sizes.map(({w,h})=><Case key={w+"x"+h} {...{spec,w,h,width,mode}}/>)}</React.Fragment>));
  await settle();
  const cases=[...document.querySelectorAll("[data-case]")],expanded=[];
  for(const el of cases){
   const cell=el.querySelector("[data-widget-id=test]"),next=el.querySelector("[data-widget-id=following]"),tile=cell.querySelector(".oh-asc-tile"),problems=[];
   const reading=cell.querySelector(".oh-swg-reading,.oh-stat-history");
   if(cell.getBoundingClientRect().bottom>next.getBoundingClientRect().top+EPS)problems.push("following row overlap");
   const neighbor=el.querySelector("[data-widget-id=neighbor]");
   if(neighbor){
    const a=cell.getBoundingClientRect(),b=neighbor.getBoundingClientRect();
    if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>EPS&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>EPS)problems.push("neighbor overlap");
   }
   if(mode==="edit"&&width>=520&&Math.abs(cell.clientHeight-(82*Number(el.dataset.case.split("x").at(-1))+6*(Number(el.dataset.case.split("x").at(-1))-1)))>EPS)problems.push("authored track height changed");
   const details=cell.querySelector(".oh-asc-tile-details");
   if(details){
    fallbacks[spec.name]=(fallbacks[spec.name]||0)+1;
    if(!tile.hasAttribute("data-overflow")||getComputedStyle(reading).visibility!=="hidden"||!contained(details,cell))problems.push("invalid fallback");
    expanded.push([el,details]);
   }else checkReading(reading,cell,spec.count||0,problems);
   if(problems.length)failures.push({id:el.dataset.case,problems});
   tested++;counts[spec.name]=(counts[spec.name]||0)+1;
  }
  if(spec.system==="assessmentHistory"&&mode==="player"){
   flushSync(()=>cases.forEach(el=>el.querySelector(".oh-stat-history>summary")?.click()));
   await settle();
   flushSync(()=>cases.forEach(el=>el.querySelector(".oh-stat-history-receipt>summary")?.click()));
   await settle();
   for(const el of cases){
    const cell=el.querySelector("[data-widget-id=test]"),next=el.querySelector("[data-widget-id=following]"),problems=[];
    const history=cell.querySelector(".oh-stat-history");
    if(!history?.open||!history.querySelector(".oh-stat-history-receipt[open]"))problems.push("history details not expanded");
    checkReading(history,cell,0,problems);
    if(cell.getBoundingClientRect().bottom>next.getBoundingClientRect().top+EPS)problems.push("expanded history overlaps following row");
    if(problems.length)failures.push({id:el.dataset.case+":history",problems});
   }
  }
  if(expanded.length){
   flushSync(()=>expanded.forEach(([,button])=>button.click()));
   await settle();
   for(const [el,button] of expanded){
    const panel=el.querySelector(".oh-asc-widget-details"),problems=[];
    if(!panel||button.getAttribute("aria-expanded")!=="true")problems.push("details did not open");
    else checkReading(panel.querySelector(".oh-swg-reading"),panel,spec.count||0,problems);
    if(problems.length)failures.push({id:el.dataset.case+":details",problems});
   }
  }
 }
 let integrated=null;
 if(width===700&&mode==="edit"){
  const section={key:"national",label:"National",stats:[largeComposition,total]};
  const layout=validateStatsLayout({version:1,widgets:[{id:"tiny",sectionKey:section.key,metricKey:largeComposition.key,x:0,y:0,w:3,h:1,appearance:"stacked"},{id:"next",sectionKey:section.key,metricKey:total.key,x:0,y:1,w:12,h:1,appearance:"number"}]},[section]);
  let mutations=0;
  flushSync(()=>root.render(<div style={{width:1200,height:720,display:"flex"}}><AdvancedStatsCanvas sections={[section]} layout={layout} onLayoutChange={()=>{mutations++}} onSectionOrder={()=>{mutations++}} editMetric={()=>{}} editSection={()=>{}} editorHistory={{canUndo:false,canRedo:false,replay:()=>{}}} clipboardRef={{current:null}} onDraftChange={()=>{mutations++}}/></div>));
  await settle();
  const button=document.querySelector('[data-widget-id="tiny"] .oh-asc-tile-details');
  if(!button)failures.push({id:"integrated",problems:["missing actual canvas fallback"]});
  else {
   flushSync(()=>button.click());await settle();
   const panel=document.querySelector("[data-asc-widget-details]"),problems=[];
   if(!panel||document.activeElement!==panel||button.getAttribute("aria-expanded")!=="true")problems.push("actual canvas details did not open/focus");
   else{
    checkReading(panel.querySelector(".oh-swg-reading"),panel,64,problems);
    flushSync(()=>panel.querySelector("header button").click());await settle();
    if(document.querySelector("[data-asc-widget-details]")||document.activeElement!==button)problems.push("actual canvas close/focus did not work");
   }
   if(mutations)problems.push("details altered the authored draft");
   if(problems.length)failures.push({id:"integrated",problems});
   integrated={opened:true,closed:!document.querySelector("[data-asc-widget-details]"),mutations};
  }
 }
 document.getElementById("result").textContent=JSON.stringify({width,mode,tested,counts,fallbacks,integrated,failures});
}
run().catch(error=>{document.getElementById("result").textContent=JSON.stringify({width,mode,error:String(error),stack:error.stack});});
