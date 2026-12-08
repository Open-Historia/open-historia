/*! Shared draggable mobilisation editor; native curve and validation. */
import React,{useState,useRef} from "react";
import {musterTable} from "../../runtime/mustering.js";
import {MUSTER_DAYS_MOST} from "../../runtime/warSettings.js";
import {militaryProfileDraft,readMilitaryProfileDraft,moveMilitaryMusterPoint} from "./designerMilitaryDraft.js";
import {AcceptedNumber} from "./DesignerMilitaryControls.jsx";
import "./designerMilitaryForces.css";
const pointDraft=points=>points.map(([share,days])=>[String(Math.round(share*1000)/10),String(days)]);
export function DesignerMusterCurve({draft,defaults,change,editing,validOnly=false,ownLabel="Its own curve",overrideLabel="Override scenario curve"}){
 const [preview,setPreview]=useState(null);
 const gesture=useRef(null);
 const parsed=readMilitaryProfileDraft({...militaryProfileDraft(null),muster:draft.muster});
 const nativePoints=parsed.error?null:parsed.military?.muster??defaults.muster;
 const points=editing?(preview?.points??nativePoints):nativePoints;
 const table=points?musterTable(points):[];
 if(table.length&&table.at(-1)<1)table.push(1);
 // Leave room to drag the last point rightwards; include authored points beyond
 // the engine's daily table limit. Hold the axis fixed throughout each gesture.
 const extent=Math.max(1,table.length-1,points?.[1][1]??0);
 const max=editing&&preview?preview.max:Math.min(MUSTER_DAYS_MOST,Math.ceil(extent*1.25));
 const x=d=>40+450*d/max,y=p=>158-140*p;
 const path=table.map((v,d)=>[d,v]).filter(([d])=>d<=max).map(([d,v],i)=>(i?"L":"M")+x(d).toFixed(2)+" "+y(v).toFixed(2)).join(" ");
 const end=Math.min(max,table.length-1);
 const line=path+(end<max&&table.at(-1)===1?" L"+x(max)+" "+y(1):"");
 const displayedMuster=editing&&preview?pointDraft(preview.points):draft.muster;
 const local=(event,svg)=>{
  const matrix=svg.getScreenCTM();
  if(!matrix)return null;
  const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;
  return point.matrixTransform(matrix.inverse());
 };
 const grab=(index,event)=>{
  if(!editing||!points||gesture.current||event.button!==0)return;
  const svg=event.currentTarget.ownerSVGElement,at=local(event,svg);
  if(!at)return;
  event.preventDefault();event.stopPropagation();if(validOnly)document.activeElement?.blur?.();
  svg.setPointerCapture(event.pointerId);
  gesture.current={index,id:event.pointerId,origin:points,max,start:at,points};
  setPreview({points,max,index});
 };
 const move=event=>{
  const g=gesture.current;
  if(!editing||!g||g.id!==event.pointerId)return;
  const at=local(event,event.currentTarget);
  if(!at)return;
  const [share,days]=g.origin[g.index];
  g.points=moveMilitaryMusterPoint(g.origin,g.index,days+(at.x-g.start.x)*g.max/450,share-(at.y-g.start.y)/140,g.max);
  setPreview({points:g.points,max:g.max,index:g.index});
 };
 const finish=(event,commit)=>{
  const g=gesture.current;
  if(!g||g.id!==event.pointerId)return;
  gesture.current=null;
  setPreview(null);
  if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  if(editing&&commit&&JSON.stringify(g.points)!==JSON.stringify(g.origin))change("muster",pointDraft(g.points));
 };
 return <div className="oh-military-muster">
   <div className="oh-military-plot">
     {points?<svg viewBox="0 0 510 185" width="100%" role="img" aria-label="Mustering curve" data-editing={editing||undefined} onPointerMove={move} onPointerUp={event=>finish(event,true)} onPointerCancel={event=>finish(event,false)} onLostPointerCapture={event=>finish(event,false)}>
       {[0,.25,.5,.75,1].map(p=><g key={p}><line x1="40" x2="490" y1={y(p)} y2={y(p)} stroke="var(--oh-grey-border)" strokeDasharray="4 4"/><text x="34" y={y(p)+3} textAnchor="end" fill="var(--oh-grey-muted)" fontSize="10">{p*100}%</text></g>)}
       <path d={line+" L"+x(end<max&&table.at(-1)===1?max:end)+" 158 L40 158 Z"} fill="var(--oh-ui-accent)" opacity=".07"/><path d={line} fill="none" stroke="var(--oh-ui-accent)" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
       {editing&&points.map(([share,days],index)=><g key={index} data-muster-point={index} data-dragging={preview?.index===index||undefined} onPointerDown={event=>grab(index,event)}>
         <title>{index===0?"First point: drag it":"Second point: drag it"}</title>
         <circle cx={x(days)} cy={y(share)} r="13" fill="transparent"/>
         <circle className="oh-military-muster-handle" cx={x(days)} cy={y(share)} r="5.5" fill="var(--oh-ui-accent)" stroke="var(--oh-grey-bg)" strokeWidth="2"/>
       </g>)}
       {[0,Math.round(max/2),max].filter((v,i,arr)=>arr.indexOf(v)===i).map(d=><text key={d} x={x(d)} y="176" textAnchor={d===0?"start":d===max?"end":"middle"} fontSize="10" fill="var(--oh-grey-muted)">{d}</text>)}
     </svg>:<p role="alert">Invalid mobilisation curve.</p>}
     <small>Army mustered, by days since the call-up</small>{editing&&<small className="oh-military-muster-hint">Drag either point to adjust the curve.</small>}
   </div>
   <div className="oh-military-muster-controls">
     <small>{draft.muster===null?(defaults.scenarioMuster?"The scenario's curve":"The game's default"):ownLabel}</small>
     {(displayedMuster??pointDraft(defaults.muster)).map(([share,days],i)=><div className="oh-military-muster-point" key={i}><strong>{i===0?"First point":"Second point"}</strong>{editing?<div><label><span>Mustered (%)</span>{validOnly?<AcceptedNumber min=".1" max="100" step=".1" aria-label={"Muster share "+(i+1)} disabled={Boolean(preview)||draft.muster===null} value={share} onAccept={raw=>change("muster",draft.muster.map((p,j)=>j===i?[raw,p[1]]:p))}/>:<input type="number" min=".1" max="100" step=".1" aria-label={"Muster share "+(i+1)} disabled={Boolean(preview)||draft.muster===null} value={share} onChange={e=>change("muster",draft.muster.map((p,j)=>j===i?[e.target.value,p[1]]:p))}/>}</label><label><span>Days</span>{validOnly?<AcceptedNumber min=".1" max="3650" step=".1" aria-label={"Muster days "+(i+1)} disabled={Boolean(preview)||draft.muster===null} value={days} onAccept={raw=>change("muster",draft.muster.map((p,j)=>j===i?[p[0],raw]:p))}/>:<input type="number" min=".1" max="3650" step=".1" aria-label={"Muster days "+(i+1)} disabled={Boolean(preview)||draft.muster===null} value={days} onChange={e=>change("muster",draft.muster.map((p,j)=>j===i?[p[0],e.target.value]:p))}/>}</label></div>:<span data-no-translate>{share}% · {days} d</span>}</div>)}
     {editing&&<button type="button" disabled={Boolean(preview)} onClick={()=>change("muster",draft.muster===null?pointDraft(defaults.muster):null)}>{draft.muster===null?overrideLabel:"Use the default"}</button>}
   </div>
 </div>;
}
