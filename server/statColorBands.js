/*! Authored scalar display metadata, never a simulation modifier. */
export const STAT_COLOR_THRESHOLD_LIMIT=1e18;
export const supportsStatColorBands=stat=>Boolean(stat&&["number","currency","percentage","index"].includes(stat.kind)&&stat.nativeMetric!=="treasuryCash");
export const supportsStatChangeColor=stat=>supportsStatColorBands(stat)&&!["intelligenceService","militaryPower","militaryReadiness"].includes(stat.nativeMetric)&&!(stat.key==="intelligenceService"&&!stat.nativeMetric);
export const statColorChangeRelative=stat=>stat.kind==="number"||stat.kind==="currency";
const finite=n=>typeof n==="number"&&Number.isFinite(n);
export function normalizeStatColorBands(raw,stat){
 if(raw===undefined)return undefined;
 if(!supportsStatColorBands(stat)||!raw||typeof raw!=="object"||Array.isArray(raw)
   ||Object.keys(raw).length!==3||Object.keys(raw).some(k=>!["mode","thresholds","colors"].includes(k))
   ||!["value","change"].includes(raw.mode)||(raw.mode==="change"&&!supportsStatChangeColor(stat))
   ||!Array.isArray(raw.thresholds)||raw.thresholds.length!==2
   ||!raw.thresholds.every(n=>finite(n)&&Math.abs(n)<=STAT_COLOR_THRESHOLD_LIMIT)
   ||!(raw.thresholds[0]<raw.thresholds[1])
   ||!Array.isArray(raw.colors)||raw.colors.length!==3||!raw.colors.every(c=>typeof c==="string"&&/^#[0-9a-f]{6}$/i.test(c)))
  throw new Error("Invalid statistic colour bands. Use two increasing finite thresholds and three hex colours on a supported scalar statistic.");
 return {mode:raw.mode,thresholds:[...raw.thresholds],colors:raw.colors.map(c=>c.toLowerCase())};
}
export function statColorBandMagnitude(stat,current,previous){
 if(!finite(current))return null;
 if(stat.colorBands?.mode==="value")return current;
 if(stat.colorBands?.mode!=="change"||!finite(previous))return null;
 if(statColorChangeRelative(stat)&&previous===0)return null;
 const delta=statColorChangeRelative(stat)?(current-previous)/Math.abs(previous)*100:current-previous;
 return finite(delta)?delta:null;
}
export function statColorBandColor(stat,current,previous){
 const magnitude=statColorBandMagnitude(stat,current,previous),rule=stat.colorBands;
 if(magnitude===null||!rule)return undefined;
 return rule.colors[magnitude<rule.thresholds[0]?0:magnitude<rule.thresholds[1]?1:2];
}
