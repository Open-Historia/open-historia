/*! Scenario-owned assets, label presentation and 3D buildings, using existing library save doors. */
import React,{useId,useRef} from "react";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import {LABEL_FONT_SUGGESTIONS} from "../../runtime/mapSettings.js";
import {acceptFor} from "../../runtime/fileAccept.js";
import {uiString} from "../../runtime/translator.js";
import {BUILDINGS_DATE_PLACEHOLDER,BUILDINGS_DATE_TITLE,BUILDINGS_SHOWN_NOTE,BUILDING_SOURCE_OPTIONS,buildingsSourceNote,datedBuildingsSource,shownBuildingsSource} from "./buildingSources.js";
import "./designerScenarioPresentation.css";

export const SCENARIO_ASSETS=Object.freeze([
 {key:"cover",label:"Cover Image",accept:".avif,.gif,.jpeg,.jpg,.png,.webp",description:"Library card and scenario presentation."},
 {key:"cities",label:"Cities PMTiles",accept:".pmtiles",description:"City point tile archive."},
 {key:"countries",label:"Countries PMTiles",accept:".pmtiles",description:"Country boundary tile archive."},
 {key:"regions",label:"Regions PMTiles",accept:".pmtiles",description:"Region boundary tile archive."},
 {key:"colors",label:"Colors JSON",accept:".json",description:"Scenario country colour definitions."},
].map(Object.freeze));

export function DesignerAssets({details,coverUrl,busy,onSelect,onReset}){
 return <div className="oh-ad-overview oh-presentation">
  <header className="oh-presentation-heading"><h1>Assets</h1><p>Manage the files stored with this scenario. Uploads and resets are saved immediately; other draft fields are unaffected.</p></header>
  <div className="oh-ad-overview-grid">
   <section className="oh-ad-card oh-presentation-assets"><header><div><h2>Scenario files</h2><p>Files not supplied by the scenario use the default or base asset.</p></div></header>
    {SCENARIO_ASSETS.map(asset=><AssetRow key={asset.key} {...{asset,details,busy,onSelect,onReset}}/>)}
   </section>
   <aside className="oh-ad-stack"><section className="oh-ad-card"><header><div><h2>Cover Image</h2><p>Current saved cover.</p></div></header>
    <div className="oh-ad-cover">{coverUrl&&<img src={coverUrl} alt=""/>}</div>
   </section><section className="oh-ad-card"><h2>Map assets</h2><p>Use the Map Editor for geography, ownership and basemaps. These controls replace the underlying scenario files.</p></section></aside>
  </div>
 </div>;
}
function AssetRow({asset,details,busy,onSelect,onReset}){
 const input=useRef(null),own=Boolean(details?.assetStatus?.[asset.key]);
 return <div className="oh-presentation-asset"><div><strong>{uiString(asset.label)}</strong><p>{uiString(asset.description)}</p><small>{own?"Stored in this scenario.":"Using default/base asset"}</small></div>
  <div className="oh-ad-action-row"><button type="button" className="oh-ad-back" disabled={busy} aria-label={uiString("Upload")+" "+uiString(asset.label)} onClick={()=>input.current?.click()}>Upload</button><input ref={input} type="file" hidden disabled={busy} accept={acceptFor(asset.accept)} onChange={event=>onSelect?.(asset.key,event)}/>
   <button type="button" className="oh-ad-back" disabled={busy||!own} aria-label={uiString("Reset")+" "+uiString(asset.label)} onClick={()=>{if(window.confirm(uiString("Reset this scenario asset to its default?")))onReset?.(asset.key);}}>Reset</button></div>
 </div>;
}
export function DesignerMapAppearance({form,onChange,busy}){
 const list=useId();
 const colors=[["labelTextColor","Label Letter Color","#ffffff"],["labelHaloColor","Label Border Color","#000000"]];
 return <div className="oh-ad-overview oh-presentation">
  <header className="oh-presentation-heading"><h1>Map appearance</h1><p>Scenario defaults for country names on the map.</p></header>
  <div className="oh-ad-overview-grid"><section className="oh-ad-card"><header><div><h2>Country labels on the map</h2><p>Players may override the font in their own map settings.</p></div></header>
   <div className="oh-ad-fields"><label className="oh-ad-field oh-ad-wide"><span>Country Label Font</span><input list={list} placeholder="Georgia (default)" value={form.labelFont??""} disabled={busy} onChange={e=>onChange("labelFont",e.target.value)}/><datalist id={list}>{LABEL_FONT_SUGGESTIONS.map(font=><option key={font} value={font}/>)}</datalist></label>
   {colors.map(([key,label,fallback])=><div key={key} className="oh-ad-field"><span>{label}</span><div className="oh-ad-color"><ColorPicker aria-label={uiString(label)} disabled={busy} value={/^#[0-9a-f]{6}$/i.test(form[key]??"")?form[key]:fallback} onChange={v=>onChange(key,v)}/><code data-no-translate>{form[key]||uiString("Default")}</code></div></div>)}
   </div><div className="oh-ad-action-row">{[["labelFont","Country Label Font"],...colors].map(([key,label])=><button type="button" key={key} disabled={busy||!form[key]} className="oh-ad-back" onClick={()=>onChange(key,"")}>{uiString("Reset")} {uiString(label)}</button>)}</div>
  </section><aside className="oh-ad-card"><header><div><h2>Label preview</h2><p>Illustrative preview, not a live map.</p></div></header><div className="oh-presentation-map-preview"><strong data-no-translate style={{fontFamily:form.labelFont||"Georgia",color:form.labelTextColor||"#ffffff",textShadow:"0 1px 3px "+(form.labelHaloColor||"#000000")+", 1px 0 2px "+(form.labelHaloColor||"#000000")}}>{form.country||"Country"}</strong></div></aside></div>
  <DesignerBuildings form={form} onChange={onChange} busy={busy}/>
 </div>;
}
// Which 3D buildings the scenario shows (Map/BuildingLayers.jsx), and for the dated ones, on which date.
function DesignerBuildings({form,onChange,busy}){
 const note=buildingsSourceNote(form.buildingsSource);
 return <section className="oh-ad-card oh-presentation-buildings"><header><div><h2>Buildings on the map</h2><p>{BUILDINGS_SHOWN_NOTE}</p></div></header>
  <div className="oh-ad-fields"><label className="oh-ad-field"><span>3D buildings</span><select value={shownBuildingsSource(form.buildingsSource)} disabled={busy} onChange={e=>onChange("buildingsSource",e.target.value,{discrete:true})}>{BUILDING_SOURCE_OPTIONS.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
   {datedBuildingsSource(form.buildingsSource)&&<label className="oh-ad-field"><span>Buildings standing on</span><input value={form.buildingsDate??""} disabled={busy} placeholder={BUILDINGS_DATE_PLACEHOLDER} title={BUILDINGS_DATE_TITLE} onChange={e=>onChange("buildingsDate",e.target.value)}/></label>}
  </div>
  {note&&<p className="oh-ad-note">{note}</p>}
 </section>;
}
