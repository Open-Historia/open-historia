/*! Open Historia - shared RGB/HSV color picker math, AGPL-3.0-or-later. */
export const clampColor = (n, max=1) => Math.max(0, Math.min(max, n));
export function normalizePickerHex(value) {
  if(typeof value!=="string")return null;
  const m=/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if(!m)return null;
  return "#"+(m[1].length===3?[...m[1]].map(c=>c+c).join(""):m[1]).toLowerCase();
}
export const pickerHexToRgb = value => {
  const hex=normalizePickerHex(value);
  return hex?[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)):null;
};
export const pickerRgbToHex = rgb => {
  if(!Array.isArray(rgb)||rgb.length!==3||rgb.some(n=>!Number.isInteger(n)||n<0||n>255))return null;
  return "#"+rgb.map(n=>n.toString(16).padStart(2,"0")).join("");
};
export function pickerRgbToHsv(rgb, previousHue=0) {
  const [r,g,b]=rgb.map(n=>n/255),max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
  let h=previousHue;
  if(d) {
    h=60*(max===r?((g-b)/d+6)%6:max===g?(b-r)/d+2:(r-g)/d+4);
  }
  return {h,s:max?d/max:0,v:max};
}
export function pickerHsvToRgb({h,s,v}) {
  const hue=((h%360)+360)%360,c=v*s,x=c*(1-Math.abs(hue/60%2-1)),m=v-c;
  const channels=hue<60?[c,x,0]:hue<120?[x,c,0]:hue<180?[0,c,x]:hue<240?[0,x,c]:hue<300?[x,0,c]:[c,0,x];
  return channels.map(n=>Math.round(clampColor(n+m)*255));
}
export function pickerDraftFromHsv(hsv) {
  const rgb=pickerHsvToRgb(hsv),hex=pickerRgbToHex(rgb);
  return {hsv,hex,rgb:rgb.map(String),value:hex,valid:true};
}
export function pickerDraftFromHex(value,previousHue=0) {
  const hex=normalizePickerHex(value)||"#000000",rgb=pickerHexToRgb(hex);
  return {hsv:pickerRgbToHsv(rgb,previousHue),hex,rgb:rgb.map(String),value:hex,valid:true};
}
export function editPickerHex(draft,text) {
  const hex=normalizePickerHex(text);
  // Keep the input exactly as typed, including partial or invalid text.
  // Only valid complete RGB/HEX values can be committed.
  return hex?{...pickerDraftFromHex(hex,draft.hsv.h),hex:text}:{...draft,hex:text,valid:false};
}
export function editPickerRgb(draft,index,text) {
  const rgb=draft.rgb.map((v,i)=>i===index?text:v);
  const hex=rgb.every(v=>/^\d{1,3}$/.test(v))?pickerRgbToHex(rgb.map(Number)):null;
  return hex?{...pickerDraftFromHex(hex,draft.hsv.h),rgb}:{...draft,rgb,valid:false};
}

// Local UI preference, deliberately outside scenario/game save data.
export const RECENT_COLOR_LIMIT=8;
export const RECENT_COLOR_KEY="oh.colorPicker.recent.v1";
let recentInMemory=[];
export function normalizeRecentColors(values){
  if(!Array.isArray(values))return [];
  const colors=[];
  for(const value of values){
    const hex=normalizePickerHex(value);
    if(hex&&!colors.includes(hex))colors.push(hex);
    if(colors.length===RECENT_COLOR_LIMIT)break;
  }
  return colors;
}
export function readRecentColors(){
  try{
    const raw=globalThis.localStorage.getItem(RECENT_COLOR_KEY);
    return normalizeRecentColors(raw===null?[]:JSON.parse(raw));
  }catch{return [...recentInMemory];}
}
export function rememberRecentColor(value){
  const hex=normalizePickerHex(value);
  if(!hex)return readRecentColors();
  const colors=normalizeRecentColors([hex,...readRecentColors()]);
  recentInMemory=colors;
  try{globalThis.localStorage.setItem(RECENT_COLOR_KEY,JSON.stringify(colors));}catch{/* Picker remains usable without storage. */}
  return colors;
}
