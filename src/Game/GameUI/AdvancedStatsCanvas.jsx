/*! Open Historia - docked national Statistics canvas. */
import ColorPicker from "../../runtime/ColorPicker.jsx";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { STATS_GRID_COLUMNS, MAX_STATS_GRID_ROWS, MAX_STATS_WIDGETS, defaultStatsLayout, validateStatsLayout, updateStatsWidget, addStatsWidget, firstStatsWidgetSlot, swapStatsWidgets, editStatsWidget, setStatsSectionLimit, statsSectionLimit, assertWidgetLocks, statsWidgetAppearances, STATS_HISTORY_APPEARANCES, statsSystemWidgetSpec, compositionHasDenominator } from "../../runtime/statIndexDefinitions.js";
import { StatsWidgetGrid, StatsWidgetReading, StatsSystemWidgetPreview, statsWidgetAppearanceLabel, statsWidgetGridStyle } from "./StatsWidgetGrid.jsx";
import { uiString } from "../../runtime/translator.js";
import { motionReduced } from "../../runtime/motion.js";
import { moveCanvasSection, moveCanvasLayer } from "./statsCanvasLayers.js";
import { singleWidgetSelection, selectCanvasWidget, groupWidgetCandidates, moveCanvasWidgets } from "./statsCanvasSelection.js";
import { fitStatsCanvasScale } from "./statsCanvasViewport.js";
import { copyStatsDefinition,pasteStatsDefinition,pasteCutStatsWidget } from "./advancedStatsDraft.js";
import StatsWidgetLibrary from "./StatsWidgetLibrary.jsx";
import StatsCanvasTile from "./StatsCanvasTile.jsx";
import { systemWidgetInfo,addLibraryWidget,sampleValue,sampleCompositionDenominator } from "./statsWidgetLibrary.js";
import { designerShortcut,isDesignerTextInput } from "./designerEditHistory.js";
import { editorShortcutBlocked } from "../../runtime/editorShortcutKey.js";
import "./advancedStatsCanvas.css";

const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));

const PresentationIcon=({kind,color})=><svg viewBox="0 0 76 38" aria-hidden="true">
  {kind==="number"||kind==="delta"?<><rect x="9" y="8" width="28" height="3" rx="1" fill="currentColor" opacity=".45"/><rect x="9" y="15" width="45" height="8" rx="2" fill={color}/>{kind==="delta"&&<path d="M10 33 L16 27 L21 30 L28 24" fill="none" stroke={color} strokeWidth="2"/>}</>:
    kind==="meter"?<><rect x="9" y="8" width="32" height="8" rx="2" fill={color}/><rect x="9" y="24" width="58" height="5" rx="2" fill="currentColor" opacity=".2"/><rect x="9" y="24" width="39" height="5" rx="2" fill={color}/></>:
    kind==="gauge"?<><path d="M16 32 A22 22 0 0 1 60 32" fill="none" stroke="currentColor" opacity=".2" strokeWidth="5"/><path d="M16 32 A22 22 0 0 1 60 32" fill="none" stroke={color} strokeWidth="5" pathLength="100" strokeDasharray="67 100"/></>:
    ["pie","donut"].includes(kind)?<><circle cx="38" cy="19" r="13" fill="none" stroke={color} strokeWidth={kind==="pie"?13:7} pathLength="100" strokeDasharray="62 38"/><circle cx="38" cy="19" r="13" fill="none" stroke="currentColor" opacity=".5" strokeWidth={kind==="pie"?13:7} pathLength="100" strokeDasharray="38 62" strokeDashoffset="-62"/></>:
    kind==="stacked"?<><rect x="8" y="14" width="35" height="10" fill={color}/><rect x="43" y="14" width="25" height="10" fill="currentColor" opacity=".5"/></>:
    kind==="table"?<>{[9,18,27].map(y=><g key={y}><rect x="9" y={y} width="5" height="5" fill={color}/><rect x="18" y={y} width="29" height="4" fill="currentColor" opacity=".5"/><rect x="53" y={y} width="14" height="4" fill="currentColor"/></g>)}</>:
    kind==="bars"?<>{[10,17,13,25,22,30].map((h,i)=><rect key={i} x={8+i*10} y={34-h} width="7" height={h} rx="1" fill={color} opacity={.6+i*.08}/>)}</>:
    <>{kind==="line"&&[8,20,32].map(y=><line key={y} x1="8" x2="68" y1={y} y2={y} stroke="currentColor" opacity=".18"/>)}<path d="M8 29 L20 22 L30 26 L40 15 L51 19 L68 6" fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round"/></>}
</svg>;
function PresentationControls({widget,metric,update,readOnly}){
  const options=widget.options??{},history=STATS_HISTORY_APPEARANCES.includes(widget.appearance),chart=history&&widget.appearance!=="delta";
  const option=(key,value)=>update({options:{...options,[key]:value}});
  const check=(key,label,fallback)=><label className="oh-ads-check"><input type="checkbox" disabled={readOnly} checked={options[key]??fallback} onChange={e=>option(key,e.target.checked)}/>{label}</label>;
  return <>
    <span className="oh-asc-eyebrow">Widget presentation</span>
    <div className="oh-asc-presentation-picker">{statsWidgetAppearances(metric).map(kind=><button type="button" key={kind} disabled={readOnly} aria-pressed={widget.appearance===kind} onClick={()=>update({appearance:kind})}><PresentationIcon kind={kind} color={options.color||metric.color||"var(--oh-ui-accent)"}/><span>{statsWidgetAppearanceLabel(kind)}</span></button>)}</div>
    <div className="oh-asc-appearance-options">
      {metric.kind!=="composition"&&<label className="oh-ads-field"><span>Colour</span><ColorPicker disabled={readOnly} value={options.color||metric.color||"#94a3b8"} onChange={nextColor =>option("color",nextColor)}/></label>}
      <label className="oh-ads-field"><span>Text size</span><select disabled={readOnly} value={options.textSize??"normal"} onChange={e=>option("textSize",e.target.value)}><option value="small">Small</option><option value="normal">Normal</option><option value="large">Large</option></select></label>
      <label className="oh-ads-field"><span>Alignment</span><select disabled={readOnly} value={options.align??"left"} onChange={e=>option("align",e.target.value)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
      {(metric.kind!=="composition"||compositionHasDenominator(metric.composition))&&check("showValue",uiString("Show current value"),true)}
      {metric.kind!=="index"&&metric.kind!=="composition"&&check("compact",uiString("Compact K/M/B/T"),Boolean(metric.compact))}
      {history&&<>
        <label className="oh-ads-field"><span>History range</span><select disabled={readOnly} value={options.range??"all"} onChange={e=>option("range",e.target.value)}><option value="all">All history</option><option value="1y">1 year</option><option value="5y">5 years</option><option value="10y">10 years</option></select></label>
        {check("showChange",uiString("Show change"),widget.appearance==="delta"||widget.appearance==="line")}
        <label className="oh-ads-field"><span>Change display</span><select disabled={readOnly} value={options.changeMode??"absolute"} onChange={e=>option("changeMode",e.target.value)}><option value="absolute">Absolute change</option><option value="relative">Percentage change</option></select></label>
      </>}
      {chart&&<>{check("showAxes",uiString("Show axes"),widget.appearance==="line"||widget.appearance==="bars")}
        <label className="oh-ads-field"><span>Fill opacity</span><input type="range" min="0" max="1" step=".05" disabled={readOnly} value={options.opacity??(widget.appearance==="bars"?.85:.15)} onChange={e=>option("opacity",Number(e.target.value))}/></label>
        {widget.h===1&&<small className="oh-asc-hint">Resize the widget for a larger chart.</small>}
      </>}
    </div>
  </>;
}

const WidgetFields=({widget,metric,sections,update,remove,duplicate,duplicateWidget,editMetric,readOnly})=>{
  return <div className="oh-asc-properties">
    <div className="oh-asc-title">{metric.icon} {metric.label}</div>
    {!widget.system&&<div className="oh-asc-prop-group">
      <span className="oh-asc-eyebrow">Reading</span>
      <div className="oh-asc-source">{metric.nativeMetric?uiString("Built-in game system"):uiString("Custom statistic")}</div>
      <button className="oh-asc-btn" type="button" onClick={()=>editMetric(metric.key)}>{uiString("Edit")} <span aria-hidden="true">&#8599;</span></button>
    </div>}
    <div className="oh-asc-prop-group">
      {widget.system?<p className="oh-asc-hint">{uiString(systemWidgetInfo(widget.system).description)}</p>:<PresentationControls widget={widget} metric={metric} update={update} readOnly={readOnly}/>}
      <label className="oh-ads-field"><span>Display section</span><select disabled={readOnly||widget.constraints?.lockPosition} value={widget.sectionKey} onChange={e=>update({sectionKey:e.target.value},true)}>{sections.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
    </div>
    <div className="oh-asc-prop-group">
      <span className="oh-asc-eyebrow">Position and size</span>
      <div className="oh-asc-dimensions">
        {[["x","X",0,STATS_GRID_COLUMNS-widget.w],["y","Y",0,MAX_STATS_GRID_ROWS-widget.h],["w","Widget width",statsSystemWidgetSpec(widget.system)?.minW??3,STATS_GRID_COLUMNS-widget.x],["h","Widget height",statsSystemWidgetSpec(widget.system)?.minH??1,4]].map(([key,label,min,max])=><label key={key} className="oh-ads-field"><span>{uiString(label)}</span><input type="number" key={widget.id+key+widget[key]} defaultValue={widget[key]} disabled={readOnly||(key==="x"||key==="y"?widget.constraints?.lockPosition:widget.constraints?.lockSize)} min={min} max={max} step="1" onBlur={e=>{if(e.currentTarget.value!==String(widget[key])){const n=Number(e.currentTarget.value);if(!e.currentTarget.value.trim()||!update({[key]:n}))e.currentTarget.value=widget[key];}}} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></label>)}
      </div>
      <p className="oh-asc-hint">Drag to move. Drag the lower-right handle to resize. Arrow keys move; Shift + arrow keys resize.</p>
      <span className="oh-asc-eyebrow">{uiString("Widget constraints")}</span>
      {[["lockPosition","Lock position"],["lockSize","Lock size"],["newRow","Start on new row"]].map(([key,label])=><label key={key} className="oh-ads-check"><input type="checkbox" disabled={readOnly} checked={Boolean(widget.constraints?.[key])} onChange={e=>update({constraints:{...widget.constraints,[key]:e.target.checked}})}/>{uiString(label)}</label>)}
      <p className="oh-asc-hint">{uiString("Locks protect authored geometry, not responsive screen size.")}</p>
    </div>
    {!readOnly&&<div className="oh-asc-prop-group">
      {!widget.system&&<><button className="oh-asc-btn" type="button" onClick={duplicate}>Duplicate statistic</button><button className="oh-asc-btn" type="button" onClick={duplicateWidget}>Duplicate widget</button></>}
      <button className="oh-asc-btn oh-asc-remove" type="button" onClick={remove}>Remove widget</button>
      <p className="oh-asc-hint">Removing a widget only hides it from the dashboard.</p>
    </div>}
  </div>;
};

export default function AdvancedStatsCanvas({sections,layout,onLayoutChange,onSectionOrder,readOnly,editMetric,editSection,editorHistory,clipboardRef,onDraftChange}) {
  const effective=useMemo(()=>layout??defaultStatsLayout(sections),[layout,sections]);
  const [selection,setSelection]=useState(()=>singleWidgetSelection(null)),[selectedSection,setSelectedSection]=useState(null),[collapsed,setCollapsed]=useState([]),[width,setWidth]=useState(700),[preview,setPreview]=useState(false);
  const [detailWidget,setDetailWidget]=useState(null);
  const [zoom,setZoom]=useState("fit"),[fit,setFit]=useState(1),[layerDrag,setLayerDrag]=useState(null);
  const [adding,setAdding]=useState(false),[libraryError,setLibraryError]=useState("");
  const [error,setError]=useState(""),[landing,setLanding]=useState(null),[message,setMessage]=useState("");
  const {canUndo,canRedo,replay}=editorHistory;
  const root=useRef(null),scroll=useRef(null),session=useRef(null),layers=useRef(null),layerSession=useRef(null),skipLayerClick=useRef(false);
  const skipTileClick=useRef(false);
  const previousLayers=useRef(new Map());
  useEffect(()=>{
    if(!detailWidget||preview)return;
    const panel=root.current?.querySelector("[data-asc-widget-details]");
    panel?.scrollIntoView({block:"nearest"});
    panel?.focus({preventScroll:true});
  },[detailWidget,preview]);
  const closeWidgetDetails=()=>{
    const id=detailWidget;
    setDetailWidget(null);
    Array.from(root.current?.querySelectorAll("[data-widget-id]")??[]).find(node=>node.dataset.widgetId===id)?.querySelector(".oh-asc-tile-details")?.focus({preventScroll:true});
  };
  useLayoutEffect(()=>{
    const next=new Map();
    for(const node of layers.current?.querySelectorAll("[data-layer-section],[data-layer-widget]")||[]){
      const id=JSON.stringify([node.dataset.layerSection??null,node.dataset.layerWidget??null]);
      const top=node.getBoundingClientRect().top;
      const previous=previousLayers.current.get(id);
      next.set(id,top);
      if(previous!==undefined&&Math.abs(previous-top)>1&&!motionReduced("interface")){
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
  const rowFor=w=>w?.system?{key:":"+w.system,label:uiString(systemWidgetInfo(w.system).label),kind:"system"}:metrics.get(w?.metricKey);
  const readingFor=(item,row=rowFor(item))=>item.system?<StatsSystemWidgetPreview system={item.system}/>:<StatsWidgetReading stat={row} value={sampleValue(row)} denominator={sampleCompositionDenominator(row,[...metrics.values()])} treasuryMinor="120000000000" appearance={item.appearance} options={item.options} illustrative/>;
  const selectedIds=selection.ids.filter(id=>effective.widgets.some(w=>w.id===id));
  const selected=selectedIds.length===1?selectedIds[0]:null;
  const multiple=selectedIds.length>1;
  const setSelected=id=>setSelection(singleWidgetSelection(id));
  const widget=effective.widgets.find(w=>w.id===selected),metric=widget&&rowFor(widget);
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
      applyLayout(next);return true;
    } catch(e){setError(String(e?.message||e));return false;}
  };
  const duplicateDefinition=(payload)=>{
    if(!editable)return;
    try{
      const snapshot=payload??(widget&&!widget.system?copyStatsDefinition(sections,widget):null);
      if(!snapshot)return;
      const result=pasteStatsDefinition(sections,effective,snapshot,widget?.id);
      if(onDraftChange(result.sections,result.layout)){setSelected(result.id);setError("");setMessage(uiString("Statistic pasted"));requestAnimationFrame(()=>root.current?.querySelector('[data-widget-id="'+result.id+'"]')?.scrollIntoView({block:"nearest"}));}
    }catch(e){setError(String(e.message));}
  };
  const removeDisplay=()=>{
    if(!widget)return false;
    if(!change(()=>({...effective,widgets:effective.widgets.filter(w=>w.id!==widget.id)})))return false;
    setSelected(null);setSelectedSection(widget.sectionKey);root.current?.focus({preventScroll:true});return true;
  };
  const shortcuts=e=>{
    if(editorShortcutBlocked(e)||isDesignerTextInput(e.target)||e.altKey)return;
    const action=designerShortcut(e), consume=()=>{e.preventDefault();e.stopPropagation();};
    if(session.current||layerSession.current){if(action||e.key.startsWith("Arrow"))consume();return;}
    if(action==="fit"){consume();setZoom("fit");return;}
    if(action==="zoomIn"||action==="zoomOut"){
      consume();const levels=[0.75,1,1.25,1.5], next=action==="zoomIn"?levels.find(n=>n>scale+0.001):[...levels].reverse().find(n=>n<scale-0.001);
      setZoom(String(next??(action==="zoomIn"?levels.at(-1):levels[0])));return;
    }
    if(action==="escape"&&(selectedIds.length||selectedSection)){consume();setSelected(null);setSelectedSection(null);return;}
    if(!editable)return;
    if(multiple){
      if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
        consume();
        const anchor=effective.widgets.find(w=>w.id===selectedIds[0]);
        const dx=e.key==="ArrowLeft"?-1:e.key==="ArrowRight"?1:0,dy=e.key==="ArrowUp"?-1:e.key==="ArrowDown"?1:0;
        change(()=>moveCanvasWidgets(effective,sections,selectedIds,anchor.id,{sectionKey:anchor.sectionKey,x:anchor.x+dx,y:anchor.y+dy}));
      }else if(["copy","cut","delete","duplicate","lock","paste"].includes(action)||e.key.startsWith("Arrow"))consume();
      return;
    }
    if(widget&&!e.ctrlKey&&!e.metaKey&&e.key.startsWith("Arrow")){keyboard(e,widget);return;}
    if(action==="copy"&&widget&&!widget.system&&!window.getSelection()?.toString()){consume();clipboardRef.current=copyStatsDefinition(sections,widget);setMessage(uiString("Statistic copied"));}
    if(action==="cut"&&widget){consume();const snapshot=structuredClone(widget);if(removeDisplay()){clipboardRef.current={kind:"cut-widget",widget:snapshot};setMessage(uiString("Widget cut"));}}
    if(action==="delete"&&widget){consume();removeDisplay();}
    if(action==="duplicate"&&widget&&!widget.system){consume();duplicateDisplay();}
    if(action==="lock"&&widget){consume();update({constraints:{...widget.constraints,lockPosition:!widget.constraints?.lockPosition}});}
    if(action==="paste"&&clipboardRef.current){
      consume();const payload=clipboardRef.current;
      if(payload.kind==="cut-widget"){
        if(change(()=>pasteCutStatsWidget(sections,effective,payload.widget,selectedSection??widget?.sectionKey??payload.widget.sectionKey))){
          clipboardRef.current=null;setSelected(payload.widget.id);setSelectedSection(null);setMessage(uiString("Widget pasted"));
        }
      }else if(!payload.kind)duplicateDefinition(payload);
      else setError(uiString("Paste this statistic in the Statistics tab."));
    }
  };
  const update=(patch,relocate=false)=>{
    if(!widget)return false;
    return change(()=>{
      if(relocate&&patch.sectionKey!==widget.sectionKey){
        const other=effective.widgets.filter(w=>w.id!==widget.id);
        const slot=firstStatsWidgetSlot(other,patch.sectionKey,widget.w,widget.h,statsSectionLimit(effective,patch.sectionKey),widget.constraints);
        const next={...widget,...slot,sectionKey:patch.sectionKey};assertWidgetLocks(widget,next);
        return validateStatsLayout({...effective,widgets:[...other,next]},sections);
      }
      return editStatsWidget(effective,sections,widget.id,patch);
    });
  };
  const add=(entry,group)=>{
    if(!editable)return;
    try{
      const result=addLibraryWidget(effective,sections,entry,group);
      if(!onDraftChange(result.sections,result.layout))throw new Error(uiString("Cannot add widget"));
      setSelected(result.id);setSelectedSection(null);setError("");setLibraryError("");
      requestAnimationFrame(()=>root.current?.querySelector('[data-widget-id="'+result.id+'"]')?.scrollIntoView({block:"nearest"}));
      return true;
    }catch(e){setLibraryError(String(e.message));return false;}
  };
  const duplicateDisplay=()=>{
    if(!widget||widget.system)return;
    let result;
    if(change(()=>{
      result=addStatsWidget(effective,sections,widget.metricKey,widget.sectionKey);
      const others=result.layout.widgets.filter(w=>w.id!==result.id),slot=firstStatsWidgetSlot(others,widget.sectionKey,widget.w,widget.h,statsSectionLimit(effective,widget.sectionKey));
      return updateStatsWidget(result.layout,sections,result.id,{...slot,appearance:widget.appearance,options:widget.options});
    })){setSelected(result.id);setMessage(uiString("Widget duplicated"));}
  };
  const select=(id,scrollTo=false)=>{
    setSelected(id);setSelectedSection(null);setError("");setMessage("");
    if(scrollTo)root.current?.querySelector('[data-widget-id="'+id+'"]')?.scrollIntoView({block:"nearest",behavior:"auto"});
  };
  const selectTile=(event,id)=>{
    const modifiers={shiftKey:event.shiftKey,ctrlKey:event.ctrlKey,metaKey:event.metaKey};
    setSelection(old=>selectCanvasWidget(effective,old,id,modifiers));
    setSelectedSection(null);setError("");setMessage("");
    root.current?.focus({preventScroll:true});
  };
  const stop=apply=>{
    const s=session.current;if(!s)return;
    session.current=null;setLanding(null);
    if(s.frame)cancelAnimationFrame(s.frame);
    if(s.moved){skipTileClick.current=true;setTimeout(()=>{skipTileClick.current=false;},0);}
    if(root.current?.hasPointerCapture(s.pointerId))root.current.releasePointerCapture(s.pointerId);
    if(apply&&s.moved&&s.layout===layout&&s.sections===sections){if(s.next)change(()=>s.next);else if(s.reason)setError(s.reason);}
    if(apply&&!s.moved&&!s.resize&&s.layout===layout&&s.sections===sections)select(s.widget.id);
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
      patch={w:clamp(base.w+Math.round(((s.x-r.left)-(s.startX-s.gridLeft))/dx),statsSystemWidgetSpec(base.system)?.minW??3,STATS_GRID_COLUMNS-base.x),h:clamp(base.h+Math.round(((s.y-r.top)-(s.startY-s.gridTop))/dy),statsSystemWidgetSpec(base.system)?.minH??1,Math.min(4,MAX_STATS_GRID_ROWS-base.y))};
    }else{
      patch={sectionKey:grid.dataset.swgSection,x:clamp(Math.round((s.x-r.left-s.offsetX)/dx),0,STATS_GRID_COLUMNS-base.w),y:clamp(Math.round((s.y-r.top-s.offsetY)/dy),0,MAX_STATS_GRID_ROWS-base.h)};
    }
    if(s.ids.length>1&&!s.resize){
      const group=groupWidgetCandidates(s.base,s.ids,base.id,patch);
      try{s.next=moveCanvasWidgets(s.base,sections,s.ids,base.id,patch);s.reason="";}
      catch(e){s.next=null;s.reason=String(e.message);}
      setLanding({widget:group.find(w=>w.id===base.id),group:group.filter(w=>w.x>=0&&w.y>=0&&w.x+w.w<=STATS_GRID_COLUMNS&&w.y+w.h<=MAX_STATS_GRID_ROWS),valid:Boolean(s.next),id:base.id,reason:s.reason});
      return;
    }
    let candidate={...base,...patch},swap=null,reason="";
    const hit=!s.resize&&document.elementFromPoint(s.x,s.y)?.closest("[data-widget-id]")?.dataset.widgetId;
    try{
      if(hit&&hit!==base.id){
        s.next=swapStatsWidgets(s.base,sections,base.id,hit);
        candidate=s.next.widgets.find(w=>w.id===base.id);
        swap=s.next.widgets.find(w=>w.id===hit);
      }else s.next=editStatsWidget(s.base,sections,base.id,patch);
      candidate=s.next.widgets.find(w=>w.id===base.id);
    }catch(e){s.next=null;reason=String(e.message);}
    s.reason=reason;
    setLanding({widget:candidate,valid:Boolean(s.next),id:base.id,swap,reason,layout:s.resize?s.next:null});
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
    if(!canDrag||event.button!==0||session.current||layerSession.current||event.ctrlKey||event.metaKey||event.shiftKey)return;
    const ids=!resize&&selectedIds.includes(item.id)?selectedIds:[item.id];
    if(resize?item.constraints?.lockSize:ids.length===1&&item.constraints?.lockPosition)return;
    const cell=event.currentTarget.closest("[data-widget-id]"),grid=cell?.closest("[data-swg-section]");
    if(!cell||!grid)return;
    event.preventDefault();event.stopPropagation();if(ids.length===1)select(item.id);
    root.current.focus({preventScroll:true});
    const rect=cell.getBoundingClientRect();
    const gridRect=grid.getBoundingClientRect();
    session.current={pointerId:event.pointerId,widget:item,ids,resize,grid,gridTop:gridRect.top,gridLeft:gridRect.left,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,offsetX:event.clientX-rect.left,offsetY:event.clientY-rect.top,moved:false,base:effective,layout,sections,next:null};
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
    change(()=>editStatsWidget(effective,sections,item.id,e.shiftKey?{w:item.w+dx,h:item.h+dy}:{x:item.x+dx,y:item.y+dy}));
  };
  const reorderSection=next=>{
    if(next===sections)return;
    if(onSectionOrder(next,effective))setError("");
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
  const artboardSections=layerDrag?.order??sections,artboardLayout=landing?.layout??layerDrag?.layout??effective;
  const beginAdd=()=>{
    setLibraryError("");setAdding(true);
  };
  return <div className="oh-asc" data-can-drag={canDrag||undefined} ref={root} tabIndex={-1} onKeyDown={shortcuts} onPointerMove={e=>{if(layerSession.current)layerMove(e);else move(e);}} onClickCapture={e=>{if(skipLayerClick.current||skipTileClick.current){e.preventDefault();e.stopPropagation();}}}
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
            {!closed&&items.map(item=><button key={item.id} className="oh-asc-layer" data-layer-widget={item.id} data-layer-group={section.key} data-insertion={layerIndicator("widget",item.id)} type="button" aria-pressed={selectedIds.includes(item.id)} onPointerDown={e=>layerStart(e,"widget",item.id,rowFor(item)?.label)} onFocus={()=>select(item.id)} onClick={()=>select(item.id,true)}><span className="oh-asc-layer-symbol">{item.appearance==="meter"?"\u2630":"\u25a1"}</span><span className="oh-asc-layer-name">{rowFor(item)?.label}</span>{(item.constraints?.lockPosition||item.constraints?.lockSize)&&<small title={uiString("Locked widget")} aria-label={uiString("Locked widget")}>&#128274;</small>}</button>)}
          </div>;
        })}
      </div>
      <div className="oh-asc-dock-foot"><span>{effective.widgets.length} {uiString("widgets")}</span></div>
    </aside>
    <div className="oh-asc-center">
      <div className="oh-asc-tools">
        <div className="oh-asc-tool-group"><button className="oh-asc-btn" type="button" disabled={!editable||effective.widgets.length>=MAX_STATS_WIDGETS} onClick={beginAdd}>+ Add widget</button>
          <button className="oh-asc-icon" type="button" disabled={!editable||!canUndo} aria-label={uiString("Undo widget edit")} title={uiString("Undo widget edit")} onClick={()=>replay(true)}>&#8630;</button>
          <button className="oh-asc-icon" type="button" disabled={!editable||!canRedo} aria-label={uiString("Redo widget edit")} title={uiString("Redo widget edit")} onClick={()=>replay(false)}>&#8631;</button>{!layout&&<button className="oh-asc-btn" type="button" disabled={!editable} onClick={()=>change(()=>effective)}>Use canvas layout</button>}</div>
        <div className="oh-asc-tool-group"><label className="oh-asc-size-label"><span>Panel width</span><select value={width} onChange={e=>setWidth(Number(e.target.value))}><option value={360}>360 px</option><option value={540}>540 px</option><option value={700}>700 px</option><option value={900}>900 px</option></select></label><label className="oh-asc-size-label"><span>Zoom</span><select value={zoom} onChange={e=>setZoom(e.target.value)}><option value="fit">Fit artboard</option><option value="0.75">75%</option><option value="1">100%</option><option value="1.25">125%</option><option value="1.5">150%</option></select></label><button className="oh-asc-btn" type="button" aria-pressed={preview} onClick={()=>{setDetailWidget(null);setPreview(v=>!v);}}>{preview?uiString("Edit layout"):uiString("Preview dashboard")}</button></div>
      </div>
      {error&&<div className="oh-ad-error oh-asc-error" role="alert">{error}</div>}
      {adding&&editable&&<StatsWidgetLibrary sections={sections} layout={effective} initialGroup={selectedSection||widget?.sectionKey||sections[0]?.key} error={libraryError} onAdd={add} onClose={()=>{setAdding(false);setLibraryError("");requestAnimationFrame(()=>root.current?.focus({preventScroll:true}));}}/>}
      <div className="oh-asc-stage" ref={scroll}>
        <div className="oh-asc-artboard" style={{width:width+"px",zoom:scale}}>
          <div className="oh-asc-artboard-header"><span>Country / National</span><span data-no-translate>{width} px</span></div>
          <div className="oh-asc-artboard-content">
            {artboardSections.map(section=>{
              const items=artboardLayout.widgets.filter(w=>w.sectionKey===section.key);
              if(preview&&!items.length)return null;
              return <section key={section.key} className="oh-asc-group">
                <div className="oh-asc-group-label">{section.icon} {section.label}</div>
                <StatsWidgetGrid section={section} widgets={artboardLayout.widgets} maxPerRow={statsSectionLimit(artboardLayout,section.key)} editor={!preview} extraRows={multiple&&canDrag?Math.min(4,MAX_STATS_GRID_ROWS-Math.max(0,...items.map(w=>w.y+w.h))):0} renderWidget={item=>{
                  const row=rowFor(item);
                  const contents=readingFor(item,row);
                  if(preview)return <div className="oh-asc-tile">{contents}</div>;
                  return <StatsCanvasTile label={row.label} selected={selectedIds.includes(item.id)} moving={landing?.id===item.id||landing?.swap?.id===item.id||landing?.group?.some(w=>w.id===item.id)} onSelect={e=>selectTile(e,item.id)} onDrag={e=>start(e,item)} onResize={selected===item.id&&canDrag&&!item.constraints?.lockSize?e=>start(e,item,true):undefined} detailsOpen={detailWidget===item.id} onDetails={()=>setDetailWidget(old=>old===item.id?null:item.id)}>{contents}</StatsCanvasTile>;
                }}>
                  {landing?.swap?.sectionKey===section.key&&<div className="oh-asc-landing" data-valid="true" style={statsWidgetGridStyle(landing.swap)}>{rowFor(landing.swap)?.label}</div>}
                  {landing?.group?.filter(w=>w.sectionKey===section.key).map(w=><div key={w.id} className="oh-asc-landing" data-valid={landing.valid} style={statsWidgetGridStyle(w)}>{rowFor(w)?.label}{w.id===landing.id&&<small>{landing.valid?uiString("Drop here"):landing.reason}</small>}</div>)}
                  {!landing?.group&&landing?.widget.sectionKey===section.key&&<div className="oh-asc-landing" data-valid={landing.valid} style={{...statsWidgetGridStyle(landing.widget)}}>{rowFor(landing.widget)?.label}<small>{landing.valid?(landing.swap?uiString("Swap widgets"):landing.layout?uiString("Make space"):uiString("Drop here")):(landing.reason||uiString("Overlaps another widget"))}</small></div>}
                </StatsWidgetGrid>
                {!preview&&items.some(item=>item.id===detailWidget)&&(()=>{
                  const item=items.find(item=>item.id===detailWidget),row=rowFor(item);
                  return <div className="oh-asc-widget-details" data-asc-widget-details role="region" aria-label={uiString("Details")+": "+row.label} tabIndex={-1}><header><strong>{uiString("Details")}</strong><button type="button" className="oh-asc-btn" onClick={closeWidgetDetails}>{uiString("Close")}</button></header>{readingFor(item,row)}</div>;
                })()}
                {!preview&&<div className="oh-asc-drop-space" aria-hidden="true"/>}
              </section>;
            })}
          </div>
        </div>
      </div>
      <div className="oh-asc-canvas-foot"><span role="status" aria-live="polite">{message||(preview?uiString("Player preview"):width<520?uiString("Narrow preview - use dimensions to edit"):uiString("Ctrl-click or Shift-click to select multiple widgets"))}</span><span>Illustrative values only</span></div>
    </div>
    <aside className="oh-asc-inspector">
      <div className="oh-asc-dock-head"><strong>Properties</strong>{(selectedIds.length>0||selectedSection)&&<button className="oh-asc-icon" type="button" aria-label={uiString("Close")} onClick={()=>{setSelected(null);setSelectedSection(null);}}>&#215;</button>}</div>
      {multiple?<div className="oh-asc-properties">
        <div className="oh-asc-title"><span data-no-translate>{selectedIds.length}</span> {uiString("widgets")}</div>
        <p className="oh-asc-hint">{uiString("Drag to arrange")}</p>
        <button type="button" className="oh-asc-btn" onClick={()=>setSelected(null)}>{uiString("Clear selection")}</button>
      </div>:widget&&metric?<WidgetFields key={widget.id} widget={widget} metric={metric} sections={sections} readOnly={!editable} update={update} editMetric={editMetric} duplicate={()=>duplicateDefinition()} duplicateWidget={duplicateDisplay} remove={removeDisplay}/>:selectedSection&&sections.some(s=>s.key===selectedSection)?<div className="oh-asc-properties"><div className="oh-asc-title">{sections.find(s=>s.key===selectedSection).label}</div><div className="oh-asc-prop-group">
        <label className="oh-ads-field"><span>{uiString("Maximum widgets per row")}</span><select disabled={!editable} value={statsSectionLimit(effective,selectedSection)} onChange={e=>change(()=>setStatsSectionLimit(effective,sections,selectedSection,Number(e.target.value)))}><option value={4}>{uiString("Auto")}</option>{[1,2,3].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
        <p className="oh-asc-hint">{uiString("Limit widgets per row without changing their sizes. Resizing moves later unlocked widgets.")}</p>
        <button type="button" className="oh-asc-btn" onClick={()=>editSection(selectedSection)}>Edit section</button><p className="oh-asc-hint">{uiString("Drag to arrange")}</p></div></div>:<div className="oh-asc-no-selection"><p>Select a widget to inspect its placement and appearance.</p><p>Metrics are managed separately.</p></div>}
      {!layout&&<p className="oh-asc-hint oh-asc-draft-note">Legacy layout preview. The first canvas edit creates a saved widget layout in your draft.</p>}
      {layout&&editable&&<button className="oh-asc-btn oh-asc-reset" type="button" onClick={()=>{if(window.confirm(uiString("Replace the widget arrangement with the original automatic layout?"))){if(change(()=>undefined))setSelected(null);}}}>Use automatic layout</button>}
    </aside>
    {layerDrag&&<div className="oh-ads-drag-ghost" data-valid={layerDrag.valid} style={{left:layerDrag.x+12,top:layerDrag.y+12}}>{layerDrag.label}</div>}
  </div>;
}
