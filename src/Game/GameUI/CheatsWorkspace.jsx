import React, { useEffect, useRef, useState } from "react";
import { changeCheatsGeometry, compactCheatsViewport, fitCheatsGeometry, readCheatsGeometry, saveCheatsGeometry } from "./cheatsWorkspaceGeometry.js";
import "./cheatsWorkspace.css";

const viewportNow = () => ({width:Math.max(1,window.innerWidth),height:Math.max(1,window.innerHeight)});
const localStore = () => { try { return window.localStorage; } catch { return null; } };
const handles = ["n","ne","e","se","s","sw","w","nw"];
export const CheatsWorkspace = ({ mobile, hidden, onClose, navigation, children }) => {
    const [viewport,setViewport] = useState(viewportNow);
    const [preferred,setPreferred] = useState(() => readCheatsGeometry(localStore()));
    const [draft,setDraft] = useState(null);
    const gesture = useRef(null);
    const compact = compactCheatsViewport(viewport,mobile);
    const geometry = fitCheatsGeometry(draft || preferred,viewport);
    useEffect(() => {
        const resize = () => { gesture.current = null; setDraft(null); setViewport(viewportNow()); };
        window.addEventListener("resize",resize);
        return () => window.removeEventListener("resize",resize);
    },[]);
    const commit = value => { setPreferred(value); saveCheatsGeometry(localStore(),value); };
    const begin = (event,handle) => {
        if(compact || event.button !== 0 || !event.isPrimary || gesture.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current={pointerId:event.pointerId,handle,x:event.clientX,y:event.clientY,start:geometry};
    };
    const move = event => {
        const g=gesture.current;
        if(!g || g.pointerId!==event.pointerId) return;
        setDraft(changeCheatsGeometry(g.start,g.handle,event.clientX-g.x,event.clientY-g.y,viewport));
    };
    const finish = (event, cancelled=false) => {
        const g=gesture.current;
        if(!g || g.pointerId!==event.pointerId) return;
        gesture.current=null;
        if(!cancelled) {
            const dx=event.clientX-g.x,dy=event.clientY-g.y;
            if(dx || dy) commit(changeCheatsGeometry(g.start,g.handle,dx,dy,viewport));
        }
        setDraft(null);
    };
    const bindings = handle => ({
        onPointerDown:event=>begin(event,handle), onPointerMove:move,
        onPointerUp:finish, onPointerCancel:event=>finish(event,true),
        onLostPointerCapture:event=>finish(event,true),
    });
    const onTitleKey = event => {
        if(compact || !["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const dx=event.key==="ArrowLeft"?-16:event.key==="ArrowRight"?16:0;
        const dy=event.key==="ArrowUp"?-16:event.key==="ArrowDown"?16:0;
        commit(changeCheatsGeometry(geometry,event.shiftKey?"se":"move",dx,dy,viewport));
    };
    return (
        <section data-oh-part="cheats.window" className="oh-cheats-workspace oh-hud-panel" data-oh-cheats-workspace="" data-compact={compact?"true":"false"} data-moving={draft?"true":"false"} hidden={hidden}
            aria-label="Cheats" style={compact?undefined:{left:geometry.x,top:geometry.y,width:geometry.width,height:geometry.height}}>
            <header data-oh-part="cheats.header" className="oh-cheats-titlebar">
                <div data-oh-part="cheats.titleBar" className="oh-cheats-drag" tabIndex={compact?-1:0} onKeyDown={onTitleKey} {...bindings("move")}>
                    <span className="oh-cheats-emblem" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 3 8v2h18V8L12 3ZM5 20h14M7 10v7m5-7v7m5-7v7M3 20h18"/></svg>
                    </span>
                    <div><strong>Cheats</strong><small>Game Master, world editing, and simulation administration</small></div>
                </div>
                <div className="oh-cheats-window-actions">
                    {!compact && <button data-oh-part="cheats.resetLayout" type="button" className="oh-cheats-window-button" onClick={()=>{gesture.current=null;setDraft(null);commit(null);}} aria-label="Reset layout" title="Reset layout"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10a9 9 0 1 1 2.7 8.5M3 10V4m0 6h6"/></svg></button>}
                    <button data-oh-part="cheats.close" type="button" className="oh-cheats-window-button" aria-label="Close cheats" title="Close cheats" onClick={onClose}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
                </div>
            </header>
            <div className="oh-cheats-workspace-body">{navigation}<main data-oh-part="cheats.page" className="oh-cheats-content">{children}</main></div>
            {!compact && handles.map(handle=><div data-oh-part="cheats.resize" key={handle} className="oh-cheats-resize" data-oh-cheats-resize={handle} aria-hidden="true" {...bindings(handle)}/>)}
        </section>
    );
};
