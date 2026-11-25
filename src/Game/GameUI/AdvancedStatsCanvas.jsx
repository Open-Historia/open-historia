/*! Open Historia - docked national Statistics canvas. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { STATS_GRID_COLUMNS, MAX_STATS_GRID_ROWS, MAX_STATS_WIDGETS, defaultStatsLayout, validateStatsLayout, updateStatsWidget, addStatsWidget, firstStatsWidgetSlot } from "../../runtime/statIndexDefinitions.js";
import { StatsWidgetGrid, StatsWidgetReading, statsWidgetGridStyle } from "./StatsWidgetGrid.jsx";
import { uiString } from "../../runtime/translator.js";
import { moveCanvasSection, moveCanvasLayer } from "./statsCanvasLayers.js";
import { fitStatsCanvasScale } from "./statsCanvasViewport.js";
import "./advancedStatsCanvas.css";

const sampleValue = stat => {
  const n=stat.kind==="index"?67:stat.kind==="currency"?(stat.key==="gdp"||stat.nativeMetric==="gdp"?45000000000:stat.key==="gdpPerCapita"||stat.nativeMetric==="gdpPerCapita"?24500:4200):stat.kind==="percentage"?3.2:1845000;
  return Math.max(stat.minimum??-Infinity,Math.min(stat.maximum??Infinity,n));
};
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const WidgetFields=({widget,metric,sections,update,remove,duplicate,editMetric,readOnly})=>{
  return <div className="oh-asc-properties">
    <div className="oh-asc-title">{metric.icon} {metric.label}</div>
    <div className="oh-asc-prop-group">
      <span className="oh-asc-eyebrow">Reading</span>
      <div className="oh-asc-source">{metric.nativeMetric?uiString("Built-in game system"):uiString("Custom statistic")}</div>
      <button className="oh-asc-btn" type="button" onClick={()=>editMetric(metric.key)}>{uiString("Edit")} <span aria-hidden="true">&#8599;</span></button>
    </div>
    <div className="oh-asc-prop-group">
      <label className="oh-ads-field"><span>Widget presentation</span><select disabled={readOnly} value={widget.appearance} onChange={e=>update({appearance:e.target.value})}><option value="number">Number</option>{metric.kind==="index"&&<option value="meter">Progress bar</option>}</select></label>
      <label className="oh-ads-field"><span>Display section</span><select disabled={readOnly} value={widget.sectionKey} onChange={e=>update({sectionKey:e.target.value},true)}>{sections.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
    </div>
    <div className="oh-asc-prop-group">
      <span className="oh-asc-eyebrow">Position and size</span>
      <div className="oh-asc-dimensions">
        {[["x","X",0,STATS_GRID_COLUMNS-widget.w],["y","Y",0,MAX_STATS_GRID_ROWS-widget.h],["w","Widget width",3,STATS_GRID_COLUMNS-widget.x],["h","Widget height",1,4]].map(([key,label,min,max])=><label key={key} className="oh-ads-field"><span>{uiString(label)}</span><input type="number" key={widget.id+key+widget[key]} defaultValue={widget[key]} disabled={readOnly} min={min} max={max} step="1" onBlur={e=>{if(e.currentTarget.value!==String(widget[key])){const n=Number(e.currentTarget.value);if(!e.currentTarget.value.trim()||!update({[key]:n}))e.currentTarget.value=widget[key];}}} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></label>)}
      </div>
      <p className="oh-asc-hint">Drag to move. Drag the lower-right handle to resize. Arrow keys move; Shift + arrow keys resize.</p>
    </div>
    {!readOnly&&<div className="oh-asc-prop-group">
      <button className="oh-asc-btn" type="button" onClick={duplicate}>Duplicate widget</button>
      <button className="oh-asc-btn oh-asc-remove" type="button" onClick={remove}>Remove widget</button>
      <p className="oh-asc-hint">Removing a widget only hides it from the dashboard.</p>
    </div>}
  </div>;
};

export default function AdvancedStatsCanvas({sections,layout,onLayoutChange,onSectionOrder,readOnly,editMetric,editSection}) {
  const effective=useMemo(()=>layout??defaultStatsLayout(sections),[layout,sections]);
  const [selected,setSelected]=useState(null),[selectedSection,setSelectedSection]=useState(null),[collapsed,setCollapsed]=useState([]),[width,setWidth]=useState(700),[preview,setPreview]=useState(false);
  const [zoom,setZoom]=useState("fit"),[fit,setFit]=useState(1),[layerDrag,setLayerDrag]=useState(null);
  const [adding,setAdding]=useState(false),[metricKey,setMetricKey]=useState(""),[groupKey,setGroupKey]=useState("");
  const [error,setError]=useState(""),[landing,setLanding]=useState(null);
  const [history,setHistory]=useState(()=>({sections,past:[],future:[]}));
  const past=history.sections===sections?history.past:[],future=history.sections===sections?history.future:[];
  const root=useRef(null),scroll=useRef(null),session=useRef(null),layers=useRef(null),layerSession=useRef(null),skipLayerClick=useRef(false);
  const previousLayers=useRef(new Map());
  useLayoutEffect(()=>{
    const next=new Map();
    for(const node of layers.current?.querySelectorAll("[data-layer-section],[data-layer-widget]")||[]){
      const id=JSON.stringify([node.dataset.layerSection??null,node.dataset.layerWidget??null]);
      const top=node.getBoundingClientRect().top;
      const previous=previousLayers.current.get(id);
      next.set(id,top);
      if(previous!==undefined&&Math.abs(previous-top)>1&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
        node.getAnimations().forEach(animation=>animation.cancel());
        node.animate([{transform:"translateY("+(previous-top)+"px)"},{transform:"translateY(0)"}],{duration:150,easing:"ease-out"});
      }
    }
    previousLayers.current=next;
  },[effective,sections,collapsed]);
  const scale=zoom==="fit"?fit:Number(zoom);
  useLayoutEffect(()=>{
    const el=scroll.current;if(!el)return;
    const measure=()=>{
      const style=getComputedStyle(el);
      const paddingX=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight);
      const paddingY=parseFloat(style.paddingTop)+parseFloat(style.paddingBottom);
      setFit(fitStatsCanvasScale(width,el.clientWidth-paddingX,el.clientHeight-paddingY));
    };
    const observer=new ResizeObserver(measure);observer.observe(el);measure();
    return ()=>observer.disconnect();
  },[width]);
  const metrics=new Map(sections.flatMap(s=>s.stats).map(r=>[r.key,r]));
  const widget=effective.widgets.find(w=>w.id===selected),metric=widget&&metrics.get(widget.metricKey);
  const editable=!readOnly&&!preview,canDrag=editable&&width>=520;
  const applyLayout=next=>{
    onLayoutChange(next===undefined?undefined:validateStatsLayout(next,sections));
    setError("");
  };
  const change=fn=>{
    if(!editable)return false;
    try {
      const next=fn();
      if(JSON.stringify(next)===JSON.stringify(layout))return true;
      applyLayout(next);setHistory({sections,past:[...past,{sections,layout}].slice(-30),future:[]});return true;
    } catch(e){setError(String(e?.message||e));return false;}
  };
  const replay=undo=>{
    if(!editable||session.current||layerSession.current)return;
    const stack=undo?past:future;
    if(!stack.length)return;
    try {
      const previous=stack.at(-1),current={sections,layout};
      if(previous.sections===sections)applyLayout(previous.layout);
      else if(!onSectionOrder(previous.sections,previous.layout))return;
      setHistory(undo?{sections:previous.sections,past:past.slice(0,-1),future:[...future,current]}:{sections:previous.sections,past:[...past,current],future:future.slice(0,-1)});
      setSelected(null);
    } catch(e){setError(String(e?.message||e));}
  };
  const update=(patch,relocate=false)=>{
    if(!widget)return false;
    return change(()=>{
      if(relocate&&patch.sectionKey!==widget.sectionKey){
        const other=effective.widgets.filter(w=>w.id!==widget.id);
        const slot=firstStatsWidgetSlot(other,patch.sectionKey,widget.w,widget.h);
        return validateStatsLayout({version:1,widgets:[...other,{...widget,...slot,sectionKey:patch.sectionKey}]},sections);
      }
      return updateStatsWidget(effective,sections,widget.id,patch);
    });
  };
  const add=(key,group)=>{
    let result;
    if(change(()=>{result=addStatsWidget(effective,sections,key,group);return result.layout;})){setSelected(result.id);setAdding(false);}
  };
  const select=(id,scrollTo=false)=>{
    setSelected(id);setSelectedSection(null);setError("");
    if(scrollTo)root.current?.querySelector('[data-widget-id="'+id+'"]')?.scrollIntoView({block:"nearest",behavior:"auto"});
  };
  const stop=apply=>{
    const s=session.current;if(!s)return;
    session.current=null;setLanding(null);
    if(s.frame)cancelAnimationFrame(s.frame);
    if(root.current?.hasPointerCapture(s.pointerId))root.current.releasePointerCapture(s.pointerId);
    if(apply&&s.moved&&s.next&&s.layout===layout&&s.sections===sections)change(()=>s.next);
  };
  useEffect(()=>()=>{if(session.current?.frame)cancelAnimationFrame(session.current.frame);if(layerSession.current?.frame)cancelAnimationFrame(layerSession.current.frame);session.current=null;layerSession.current=null;},[]);
  const gridAt=(x,y)=>{const node=document.elementFromPoint(x,y);return node?.closest("[data-swg-section]")||node?.closest(".oh-asc-group")?.querySelector("[data-swg-section]");};
  const measure=grid=>{
    const r=grid.getBoundingClientRect(),style=getComputedStyle(grid);
    const gap=parseFloat(style.columnGap)||0,row=parseFloat(style.getPropertyValue("--sw-row"))||82;
    const factor=r.width/grid.offsetWidth;
    return {r,dx:(r.width+gap*factor)/STATS_GRID_COLUMNS,dy:(row+gap)*factor};
  };
  const aim=s=>{
    let grid=s.resize?s.grid:gridAt(s.x,s.y);
    if(!grid||!root.current?.contains(grid)){s.next=null;setLanding(null);return;}
    const {r,dx,dy}=measure(grid),base=s.widget;
    let patch;
    if(s.resize){
      patch={w:clamp(base.w+Math.round(((s.x-r.left)-(s.startX-s.gridLeft))/dx),3,STATS_GRID_COLUMNS-base.x),h:clamp(base.h+Math.round(((s.y-r.top)-(s.startY-s.gridTop))/dy),1,Math.min(4,MAX_STATS_GRID_ROWS-base.y))};
    }else{
      patch={sectionKey:grid.dataset.swgSection,x:clamp(Math.round((s.x-r.left-s.offsetX)/dx),0,STATS_GRID_COLUMNS-base.w),y:clamp(Math.round((s.y-r.top-s.offsetY)/dy),0,MAX_STATS_GRID_ROWS-base.h)};
    }
    const candidate={...base,...patch};
    try{s.next=updateStatsWidget(s.base,sections,base.id,patch);}
    catch{s.next=null;}
    setLanding({widget:candidate,valid:Boolean(s.next),id:base.id});
  };
  const tick=()=>{
    const s=session.current;if(!s?.moved)return;
    const el=scroll.current,r=el?.getBoundingClientRect();
    if(r&&s.y>=r.top&&s.y<=r.bottom){
      const delta=s.y>r.bottom-44?11:s.y<r.top+44?-11:0;
      if(delta){const before=el.scrollTop;el.scrollTop+=delta;if(before!==el.scrollTop)aim(s);}
    }
    s.frame=requestAnimationFrame(tick);
  };
  const start=(event,item,resize=false)=>{
    if(!canDrag||event.button!==0||session.current||layerSession.current)return;
    const cell=event.currentTarget.closest("[data-widget-id]"),grid=cell?.closest("[data-swg-section]");
    if(!cell||!grid)return;
    event.preventDefault();event.stopPropagation();select(item.id);
    root.current.focus({preventScroll:true});
    const rect=cell.getBoundingClientRect();
    const gridRect=grid.getBoundingClientRect();
    session.current={pointerId:event.pointerId,widget:item,resize,grid,gridTop:gridRect.top,gridLeft:gridRect.left,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,offsetX:event.clientX-rect.left,offsetY:event.clientY-rect.top,moved:false,base:effective,layout,sections,next:null};
    try{root.current.setPointerCapture(event.pointerId);}catch{session.current=null;}
  };
  const move=e=>{
    const s=session.current;if(!s||s.pointerId!==e.pointerId)return;
    s.x=e.clientX;s.y=e.clientY;
    if(!s.moved){if(Math.hypot(s.x-s.startX,s.y-s.startY)<4)return;s.moved=true;s.frame=requestAnimationFrame(tick);}
    aim(s);
  };
  const keyboard=(e,item)=>{
    if(!editable||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();e.stopPropagation();setSelected(item.id);
    const dx=e.key==="ArrowLeft"?-1:e.key==="ArrowRight"?1:0,dy=e.key==="ArrowUp"?-1:e.key==="ArrowDown"?1:0;
    change(()=>updateStatsWidget(effective,sections,item.id,e.shiftKey?{w:item.w+dx,h:item.h+dy}:{x:item.x+dx,y:item.y+dy}));
  };
  const reorderSection=next=>{
    if(next===sections)return;
    if(onSectionOrder(next,effective)){setHistory({sections:next,past:[...past,{sections,layout}].slice(-30),future:[]});setError("");}
  };
  const layerAim=(s,x,y)=>{
    const node=document.elementFromPoint(x,y),target=node?.closest("[data-layer-widget],[data-layer-section]");
    s.next=null;s.order=null;
    if(!target||!layers.current?.contains(target)){setLayerDrag({x,y,label:s.label,valid:false});return;}
    const marker=s.type==="section"?target.closest("[data-layer-block]"):target;
    const box=(marker||target).getBoundingClientRect(),after=y>box.top+box.height/2;
    const group=target.dataset.layerGroup;
    const id=target.dataset.layerWidget;
    const section=target.dataset.layerSection||group;
    try{
      if(s.type==="section"){
        s.order=moveCanvasSection(s.sections,s.id,section,after);
      }else{
        s.next=moveCanvasLayer(s.base,s.sections,s.id,group,id||null,after);
      }
      setLayerDrag({x,y,label:s.label,valid:true,section:s.type==="section"?section:undefined,group:s.type==="widget"&&!id?group:undefined,widget:s.type==="widget"?id:undefined,after,layout:s.next,order:s.order});
    }catch{setLayerDrag({x,y,label:s.label,valid:false});}
  };
  const layerStart=(event,type,id,label)=>{
    if(!editable||event.button!==0||session.current||layerSession.current)return;
    event.preventDefault();event.stopPropagation();
    layers.current?.querySelectorAll("[data-layer-section],[data-layer-widget]").forEach(node=>node.getAnimations().forEach(animation=>animation.cancel()));
    root.current.focus({preventScroll:true});
    if(type==="widget")select(id);else{setSelected(null);setSelectedSection(id);}
    layerSession.current={type,id,label,pointerId:event.pointerId,x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,base:effective,layout,sections,moved:false};
    try{root.current.setPointerCapture(event.pointerId);}catch{layerSession.current=null;}
  };
  const layerScroll=()=>{
    const s=layerSession.current;if(!s?.moved)return;
    const el=layers.current,rect=el?.getBoundingClientRect();
    if(rect&&s.x>=rect.left&&s.x<=rect.right&&s.y>=rect.top&&s.y<=rect.bottom){
      const speed=s.y>rect.bottom-30?9:s.y<rect.top+30?-9:0;
      if(speed){const before=el.scrollTop;el.scrollTop+=speed;if(el.scrollTop!==before)layerAim(s,s.x,s.y);}
    }
    s.frame=requestAnimationFrame(layerScroll);
  };
  const layerMove=e=>{
    const s=layerSession.current;if(!s||s.pointerId!==e.pointerId)return;
    if(!s.moved&&Math.hypot(e.clientX-s.startX,e.clientY-s.startY)<4)return;
    if(!s.moved){s.moved=true;s.frame=requestAnimationFrame(layerScroll);}
    s.x=e.clientX;s.y=e.clientY;layerAim(s,s.x,s.y);
  };
  const layerStop=apply=>{
    const s=layerSession.current;if(!s)return;
    layerSession.current=null;if(s.frame)cancelAnimationFrame(s.frame);setLayerDrag(null);
    if(root.current?.hasPointerCapture(s.pointerId))root.current.releasePointerCapture(s.pointerId);
    if(s.moved){skipLayerClick.current=true;setTimeout(()=>{skipLayerClick.current=false;},0);}
    if(!apply||s.layout!==layout||s.sections!==sections)return;
    if(!s.moved){
      if(s.type==="widget")select(s.id,true);
      else chooseGroup(s.id);
      return;
    }
    if(s.next&&s.next!==s.base)change(()=>s.next);
    if(s.order&&s.order!==sections)reorderSection(s.order);
  };
  const chooseGroup=id=>{
    setSelected(null);setSelectedSection(id);
    root.current?.querySelector('[data-swg-section="'+id+'"]')?.scrollIntoView({block:"nearest"});
  };
  const layerStep=(e,type,id)=>{
    if(!editable||!["ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const direction=e.key==="ArrowUp"?-1:1;
    if(type==="section"){
      const target=sections[sections.findIndex(s=>s.key===id)+direction];
      if(target)reorderSection(moveCanvasSection(sections,id,target.key,direction>0));
    }else{
      const item=effective.widgets.find(w=>w.id===id),group=sections.find(s=>s.key===item.sectionKey);
      const list=effective.widgets.filter(w=>w.sectionKey===group.key).sort((a,b)=>a.y-b.y||a.x-b.x);
      const target=list[list.findIndex(w=>w.id===id)+direction];
      if(target)change(()=>moveCanvasLayer(effective,sections,id,group.key,target.id,direction>0));
    }
  };
  const layerIndicator=(type,id)=>layerDrag?.valid&&layerDrag[type]===id?(layerDrag.after?"after":"before"):undefined;
  const artboardSections=layerDrag?.order??sections,artboardLayout=layerDrag?.layout??effective;
  const beginAdd=()=>{
    setMetricKey(widget?.metricKey||metrics.keys().next().value||"");setGroupKey(widget?.sectionKey||sections[0]?.key||"");setAdding(true);
  };
  return <div className="oh-asc" data-can-drag={canDrag||undefined} ref={root} tabIndex={-1} onPointerMove={e=>{if(layerSession.current)layerMove(e);else move(e);}} onClickCapture={e=>{if(skipLayerClick.current){e.preventDefault();e.stopPropagation();}}}
    onPointerUp={e=>{if(layerSession.current?.pointerId===e.pointerId){const l=layerSession.current;if(l.moved&&(l.x!==e.clientX||l.y!==e.clientY))layerAim(l,e.clientX,e.clientY);layerStop(true);return;}const s=session.current;if(s?.pointerId===e.pointerId){if(s.moved&&(s.x!==e.clientX||s.y!==e.clientY)){s.x=e.clientX;s.y=e.clientY;aim(s);}stop(true);}}}
    onPointerCancel={e=>{if(layerSession.current?.pointerId===e.pointerId)layerStop(false);if(session.current?.pointerId===e.pointerId)stop(false);}} onLostPointerCapture={e=>{if(layerSession.current?.pointerId===e.pointerId)layerStop(false);if(session.current?.pointerId===e.pointerId)stop(false);}}
    onKeyDownCapture={e=>{if(e.key==="Escape"&&(session.current||layerSession.current)){e.preventDefault();e.stopPropagation();if(layerSession.current)layerStop(false);else stop(false);}}}>
    <aside className="oh-asc-layers">
      <div className="oh-asc-dock-head"><strong>Widget layers</strong><button className="oh-asc-icon" type="button" disabled={!editable||effective.widgets.length>=MAX_STATS_WIDGETS} aria-label={uiString("Add widget")} onClick={beginAdd}>+</button></div>
      <div className="oh-asc-layer-list" ref={layers}>
        {sections.map(section=>{
          const items=effective.widgets.filter(w=>w.sectionKey===section.key).sort((a,b)=>a.y-b.y||a.x-b.x);
          const closed=collapsed.includes(section.key);
          return <div key={section.key} className="oh-asc-layer-block" data-layer-block={section.key} data-insertion={layerIndicator("section",section.key)}>
            <div className="oh-asc-layer-line" data-layer-section={section.key} data-layer-group={section.key} data-drop-group={layerDrag?.valid&&layerDrag.group===section.key||undefined}>
              <button className="oh-asc-layer-toggle" type="button" aria-expanded={!closed} aria-label={section.label} onClick={()=>setCollapsed(old=>closed?old.filter(k=>k!==section.key):[...old,section.key])}>{closed?"\u25b8":"\u2304"}</button>
              <button className="oh-asc-layer-group" type="button" onPointerDown={e=>layerStart(e,"section",section.key,section.label)} onKeyDown={e=>layerStep(e,"section",section.key)} aria-pressed={selectedSection===section.key} onClick={()=>chooseGroup(section.key)}><span>{section.icon} {section.label}</span><small>{items.length}</small></button>
            </div>
            {!closed&&items.map(item=><button key={item.id} className="oh-asc-layer" data-layer-widget={item.id} data-layer-group={section.key} data-insertion={layerIndicator("widget",item.id)} type="button" aria-pressed={selected===item.id} onPointerDown={e=>layerStart(e,"widget",item.id,metrics.get(item.metricKey)?.label)} onKeyDown={e=>layerStep(e,"widget",item.id)} onClick={()=>select(item.id,true)}><span className="oh-asc-layer-symbol">{item.appearance==="meter"?"\u2630":"\u25a1"}</span><span>{metrics.get(item.metricKey)?.label}</span></button>)}
          </div>;
        })}
      </div>
      <div className="oh-asc-dock-foot"><span>{effective.widgets.length} {uiString("widgets")}</span></div>
    </aside>
    <div className="oh-asc-center">
      <div className="oh-asc-tools">
        <div className="oh-asc-tool-group"><button className="oh-asc-btn" type="button" disabled={!editable||effective.widgets.length>=MAX_STATS_WIDGETS} onClick={beginAdd}>+ Add widget</button>
          <button className="oh-asc-icon" type="button" disabled={!editable||!past.length} aria-label={uiString("Undo widget edit")} title={uiString("Undo widget edit")} onClick={()=>replay(true)}>&#8630;</button>
          <button className="oh-asc-icon" type="button" disabled={!editable||!future.length} aria-label={uiString("Redo widget edit")} title={uiString("Redo widget edit")} onClick={()=>replay(false)}>&#8631;</button>{!layout&&<button className="oh-asc-btn" type="button" disabled={!editable} onClick={()=>change(()=>effective)}>Use canvas layout</button>}</div>
        <div className="oh-asc-tool-group"><label className="oh-asc-size-label"><span>Panel width</span><select value={width} onChange={e=>setWidth(Number(e.target.value))}><option value={360}>360 px</option><option value={540}>540 px</option><option value={700}>700 px</option><option value={900}>900 px</option></select></label><label className="oh-asc-size-label"><span>Zoom</span><select value={zoom} onChange={e=>setZoom(e.target.value)}><option value="fit">Fit artboard</option><option value="0.75">75%</option><option value="1">100%</option><option value="1.25">125%</option><option value="1.5">150%</option></select></label><button className="oh-asc-btn" type="button" aria-pressed={preview} onClick={()=>setPreview(v=>!v)}>{preview?uiString("Edit layout"):uiString("Preview dashboard")}</button></div>
      </div>
      {error&&<div className="oh-ad-error oh-asc-error" role="alert">{error}</div>}
      {adding&&editable&&<form className="oh-asc-add" onSubmit={e=>{e.preventDefault();add(metricKey,groupKey);}}>
        <label className="oh-ads-field"><span>Metric to display</span><select value={metricKey} onChange={e=>setMetricKey(e.target.value)}>{[...metrics.values()].map(r=><option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
        <label className="oh-ads-field"><span>Display section</span><select value={groupKey} onChange={e=>setGroupKey(e.target.value)}>{sections.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
        <button className="oh-ad-primary" type="submit" disabled={!metricKey||!groupKey}>Add</button><button className="oh-asc-btn" type="button" onClick={()=>setAdding(false)}>Cancel</button>
      </form>}
      <div className="oh-asc-stage" ref={scroll}>
        <div className="oh-asc-artboard" style={{width:width+"px",zoom:scale}}>
          <div className="oh-asc-artboard-header"><span>Country / National</span><span data-no-translate>{width} px</span></div>
          <div className="oh-asc-artboard-content">
            {artboardSections.map(section=>{
              const items=artboardLayout.widgets.filter(w=>w.sectionKey===section.key);
              if(preview&&!items.length)return null;
              return <section key={section.key} className="oh-asc-group">
                <div className="oh-asc-group-label">{section.icon} {section.label}</div>
                <StatsWidgetGrid section={section} widgets={artboardLayout.widgets} editor={!preview} extraRows={0} renderWidget={item=>{
                  const row=metrics.get(item.metricKey);
                  return <div className="oh-asc-tile" data-selected={selected===item.id&&!preview||undefined} data-moving={landing?.id===item.id||undefined}>
                    {preview?<StatsWidgetReading stat={row} value={sampleValue(row)} treasuryMinor="120000000000" appearance={item.appearance}/>:
                      <><button type="button" className="oh-asc-tile-body" aria-label={row.label} onClick={()=>select(item.id)} onPointerDown={e=>start(e,item)} onKeyDown={e=>keyboard(e,item)}><StatsWidgetReading stat={row} value={sampleValue(row)} treasuryMinor="120000000000" appearance={item.appearance}/></button>
                        {selected===item.id&&canDrag&&<button type="button" aria-label={uiString("Resize widget")} className="oh-asc-resize" onPointerDown={e=>start(e,item,true)} onKeyDown={e=>keyboard(e,item)}>&#9698;</button>}</>}
                  </div>;
                }}>
                  {landing?.widget.sectionKey===section.key&&<div className="oh-asc-landing" data-valid={landing.valid} style={{...statsWidgetGridStyle(landing.widget)}}>{metrics.get(landing.widget.metricKey)?.label}<small>{landing.valid?uiString("Drop here"):uiString("Overlaps another widget")}</small></div>}
                </StatsWidgetGrid>
                {!preview&&<div className="oh-asc-drop-space" aria-hidden="true"/>}
              </section>;
            })}
          </div>
        </div>
      </div>
      <div className="oh-asc-canvas-foot"><span>{preview?uiString("Player preview"):width<520?uiString("Narrow preview - use dimensions to edit"):uiString("12-column grid - drag or resize selected widgets")}</span><span>Illustrative values only</span></div>
    </div>
    <aside className="oh-asc-inspector">
      <div className="oh-asc-dock-head"><strong>Properties</strong>{(widget||selectedSection)&&<button className="oh-asc-icon" type="button" aria-label={uiString("Close")} onClick={()=>{setSelected(null);setSelectedSection(null);}}>&#215;</button>}</div>
      {widget&&metric?<WidgetFields key={widget.id} widget={widget} metric={metric} sections={sections} readOnly={!editable} update={update} editMetric={editMetric} duplicate={()=>add(widget.metricKey,widget.sectionKey)} remove={()=>{if(change(()=>({version:1,widgets:effective.widgets.filter(w=>w.id!==widget.id)})))setSelected(null);}}/>:selectedSection&&sections.some(s=>s.key===selectedSection)?<div className="oh-asc-properties"><div className="oh-asc-title">{sections.find(s=>s.key===selectedSection).label}</div><button type="button" className="oh-asc-btn" onClick={()=>editSection(selectedSection)}>Edit section</button><p className="oh-asc-hint">{uiString("Drag to arrange")}</p></div>:<div className="oh-asc-no-selection"><p>Select a widget to inspect its placement and appearance.</p><p>Metrics are managed separately.</p></div>}
      {!layout&&<p className="oh-asc-hint oh-asc-draft-note">Legacy layout preview. The first canvas edit creates a saved widget layout in your draft.</p>}
      {layout&&editable&&<button className="oh-asc-btn oh-asc-reset" type="button" onClick={()=>{if(window.confirm(uiString("Replace the widget arrangement with the original automatic layout?"))){if(change(()=>undefined))setSelected(null);}}}>Use automatic layout</button>}
    </aside>
    {layerDrag&&<div className="oh-ads-drag-ghost" data-valid={layerDrag.valid} style={{left:layerDrag.x+12,top:layerDrag.y+12}}>{layerDrag.label}</div>}
  </div>;
}
