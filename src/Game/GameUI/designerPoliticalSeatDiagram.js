/*! Display-only projection of an already checked legislature composition. */
export const POLITICAL_SEAT_DIAGRAM_LIMIT = 240;

// Presentation only. Never assign a historical or authored party colour
// when none is recorded. Keep the two seat views and directory in sync.
const previewPalette=["#ce8b35","#36a7c7","#bd5261","#64a36a","#9780c8","#c99a62","#5793c5","#be78b1","#68a8a0","#a4a65a","#db7757","#8494b3","#b59a79","#7390a0","#bd9acc","#7ba86b"];
const recordedColour=p=>/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(p?.color??"")?p.color:null;
const colourKey=c=>c.length===4?"#"+[...c.slice(1).toLowerCase()].map(x=>x+x).join(""):c.toLowerCase();
export function politicalPartyDisplayColour(p){
  return recordedColour(p)||p?._reviewDisplayColour||"var(--oh-ui-accent)";
}
export function politicalReviewDisplayDraft(draft){
  const parties=draft.parties??[];
  const used=new Set(parties.map(recordedColour).filter(Boolean).map(colourKey));
  const colours=new Map();
  const missing=parties.map((p,i)=>({p,i})).filter(({p})=>!recordedColour(p))
    .sort((a,b)=>String(a.p._sourceId||a.p.id||a.p._editorKey||a.i).localeCompare(String(b.p._sourceId||b.p.id||b.p._editorKey||b.i)));
  let extra=0;
  for(const {i} of missing){
    const c=previewPalette.find(x=>!used.has(x))||"hsl("+((extra++*137.508)%360).toFixed(2)+" 52% 58%)";
    used.add(c);colours.set(i,c);
  }
  return {...draft,parties:parties.map((p,i)=>colours.has(i)?{...p,_reviewDisplayColour:colours.get(i)}:p)};
}
export function politicalSeatDiagram(parties, composition, {expanded=false} = {}) {
  const total = composition?.totalSeats;
  if (composition?.error || !Number.isInteger(total) || total < 1 || total > (expanded ? 1200 : POLITICAL_SEAT_DIAGRAM_LIMIT)) return null;
  const counts = parties.map(p => p.seats === "" || p.seats == null ? 0 : Number(p.seats));
  if (counts.some(n => !Number.isInteger(n) || n < 0)) return null;
  const assigned = counts.reduce((sum,n)=>sum+n,0);
  const vacant = composition.vacantSeats ?? 0;
  const independent = composition.independentSeats ?? 0;
  if (![vacant, independent].every(n=>Number.isSafeInteger(n)&&n>=0) || assigned !== composition.assignedSeats || assigned+vacant+independent > total || composition.unlistedSeats !== total-assigned-vacant-independent) return null;
  const rings = Math.min(expanded ? 14 : 6, Math.max(1, Math.ceil(Math.sqrt(total/3))));
  const radii = Array.from({length:rings},(_,i)=>rings===1?105:(expanded && total>240?40+100*i/(rings-1):55+i*85/(rings-1)));
  const weights = expanded && total>240 ? radii : Array.from({length:rings},(_,i)=>i+rings);
  const weightTotal=weights.reduce((s,n)=>s+n,0);
  let previous=0, cumulative=0;
  const points=[];
  for(let ring=0;ring<rings;ring++){
    cumulative+=weights[ring];
    const end=Math.round(total*cumulative/weightTotal);
    const count=end-previous;
    previous=end;
    const radius=radii[ring];
    for(let i=0;i<count;i++){
      const angle=Math.PI-(count===1?.5:i/(count-1))*Math.PI;
      points.push({x:160+radius*Math.cos(angle),y:153-radius*Math.sin(angle),angle,radius});
    }
  }
  points.sort((a,b)=>b.angle-a.angle||b.radius-a.radius);
  const owners=counts.flatMap((n,i)=>Array(n).fill(i)).concat(Array(total-assigned).fill(null));
  return points.map(({x,y},i)=>({x,y,partyIndex:owners[i],...(i>=assigned && i<assigned+independent?{seatKind:"independent"}:i>=assigned+independent && i<assigned+independent+vacant?{seatKind:"vacant"}:{})}));
}
