/*! Open Historia - fixed editing tile; overflowing readings remain accessible. */
import React, {useLayoutEffect,useRef,useState} from "react";
import {uiString} from "../../runtime/translator.js";

export default function StatsCanvasTile({label,selected,moving,children,onSelect,onDrag,onResize,onDetails,detailsOpen=false}){
  const body=useRef(null),measure=useRef(null);
  const [overflow,setOverflow]=useState(false);
  // Observe the natural reading as well as its fixed viewport. Visibility,
  // not display:none, keeps the measurement stable after the fallback opens.
  useLayoutEffect(()=>{
    const viewport=body.current,content=measure.current,reading=content?.firstElementChild;
    if(!viewport||!content)return;
    const check=()=>{
      const available=content.clientHeight;
      const required=reading?.getBoundingClientRect().height??0;
      const scale=content.getBoundingClientRect().height/Math.max(1,available);
      const clipped=content.scrollHeight>available+1||content.scrollWidth>content.clientWidth+1||
        required>(available+1)*scale;
      setOverflow(old=>old===clipped?old:clipped);
    };
    const observer=new ResizeObserver(check);
    observer.observe(content);
    if(reading)observer.observe(reading);
    check();
    return ()=>observer.disconnect();
  },[children]);
  return <div className="oh-asc-tile" data-selected={selected||undefined} data-moving={moving||undefined} data-overflow={overflow||undefined}>
    <button ref={body} type="button" className="oh-asc-tile-body" aria-label={label} aria-pressed={selected} onClick={onSelect} onPointerDown={onDrag}>
      <div ref={measure} className="oh-asc-tile-measure" aria-hidden={overflow||undefined}>{children}</div>
      {overflow&&<span className="oh-asc-tile-summary" title={label}><span>{label}</span></span>}
    </button>
    {overflow&&<button type="button" className="oh-asc-tile-details" aria-label={uiString("Details")+": "+label} aria-expanded={detailsOpen} onClick={onDetails}>{uiString("Details")} <span aria-hidden="true">{detailsOpen?"\u25be":"\u203a"}</span></button>}
    {onResize&&<button type="button" aria-label={uiString("Resize widget")} className="oh-asc-resize" onPointerDown={onResize}>&#9698;</button>}
  </div>;
}
