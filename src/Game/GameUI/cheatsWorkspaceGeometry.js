// Window layout is presentation state, never campaign state.
export const CHEATS_WINDOW_KEY = "oh_cheats_workspace_geometry_v1";
export const CHEATS_MIN_WIDTH = 640;
export const CHEATS_MIN_HEIGHT = 420;
const INSET = 8;
const clamp = (n, min, max) => Math.min(Math.max(n, min), Math.max(min, max));
export const validCheatsGeometry = value => Boolean(value && ["x", "y", "width", "height"].every(k => typeof value[k] === "number" && Number.isFinite(value[k])) && value.width >= CHEATS_MIN_WIDTH && value.height >= CHEATS_MIN_HEIGHT);
export const compactCheatsViewport = (viewport, mobile = false) => mobile || viewport.width < CHEATS_MIN_WIDTH + 2 * INSET || viewport.height < CHEATS_MIN_HEIGHT + 2 * INSET;
export const defaultCheatsGeometry = ({width, height}) => {
  const w = Math.round(clamp(960 + (width - 1920) * .375, 800, 1600));
  const h = Math.round(clamp(740 + (height - 1080) * .55, 520, 1200));
  return {x: width - w - 12, y: Math.min(76, height - h - INSET), width: w, height: h};
};
export const fitCheatsGeometry = (preferred, viewport) => {
  const {width:vw,height:vh} = viewport;
  const raw = validCheatsGeometry(preferred) ? preferred : defaultCheatsGeometry(viewport);
  const insetX=Math.min(INSET,Math.max(0,(vw-1)/2)), insetY=Math.min(INSET,Math.max(0,(vh-1)/2));
  const width = clamp(raw.width, Math.min(CHEATS_MIN_WIDTH, vw - insetX*2), vw - insetX*2);
  const height = clamp(raw.height, Math.min(CHEATS_MIN_HEIGHT, vh - insetY*2), vh - insetY*2);
  return {x:clamp(raw.x,insetX,vw-width-insetX), y:clamp(raw.y,insetY,vh-height-insetY), width,height};
};
export const changeCheatsGeometry = (start, handle, dx, dy, viewport) => {
  if (handle === "move") return fitCheatsGeometry({...start,x:start.x+dx,y:start.y+dy}, viewport);
  let left=start.x,right=start.x+start.width,top=start.y,bottom=start.y+start.height;
  if(handle.includes("w")) left=clamp(left+dx,INSET,right-CHEATS_MIN_WIDTH);
  if(handle.includes("e")) right=clamp(right+dx,left+CHEATS_MIN_WIDTH,viewport.width-INSET);
  if(handle.includes("n")) top=clamp(top+dy,INSET,bottom-CHEATS_MIN_HEIGHT);
  if(handle.includes("s")) bottom=clamp(bottom+dy,top+CHEATS_MIN_HEIGHT,viewport.height-INSET);
  return fitCheatsGeometry({x:left,y:top,width:right-left,height:bottom-top},viewport);
};
export const readCheatsGeometry = storage => {
  try { const value=JSON.parse(storage?.getItem(CHEATS_WINDOW_KEY) || "null"); return validCheatsGeometry(value) ? value : null; } catch { return null; }
};
export const saveCheatsGeometry = (storage, value) => {
  try { if(value === null) storage?.removeItem(CHEATS_WINDOW_KEY); else if(validCheatsGeometry(value)) storage?.setItem(CHEATS_WINDOW_KEY, JSON.stringify(value)); } catch { /* storage unavailable: keep current in-memory layout */ }
};
