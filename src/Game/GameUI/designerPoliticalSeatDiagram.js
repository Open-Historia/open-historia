/*! Display-only projection of an already checked legislature composition. */
export const POLITICAL_SEAT_DIAGRAM_LIMIT = 240;
export function politicalSeatDiagram(parties, composition) {
  const total = composition?.totalSeats;
  if (composition?.error || !Number.isInteger(total) || total < 1 || total > POLITICAL_SEAT_DIAGRAM_LIMIT) return null;
  const counts = parties.map(p => p.seats === "" || p.seats == null ? 0 : Number(p.seats));
  if (counts.some(n => !Number.isInteger(n) || n < 0)) return null;
  const assigned = counts.reduce((sum,n)=>sum+n,0);
  const vacant = composition.vacantSeats ?? 0;
  const independent = composition.independentSeats ?? 0;
  if (![vacant, independent].every(n=>Number.isSafeInteger(n)&&n>=0) || assigned !== composition.assignedSeats || assigned+vacant+independent > total || composition.unlistedSeats !== total-assigned-vacant-independent) return null;
  const rings = Math.min(6, Math.max(1, Math.ceil(Math.sqrt(total/3))));
  const weights = Array.from({length:rings},(_,i)=>i+rings);
  const weightTotal=weights.reduce((s,n)=>s+n,0);
  let previous=0, cumulative=0;
  const points=[];
  for(let ring=0;ring<rings;ring++){
    cumulative+=weights[ring];
    const end=Math.round(total*cumulative/weightTotal);
    const count=end-previous;
    previous=end;
    const radius=rings===1?105:55+ring*85/(rings-1);
    for(let i=0;i<count;i++){
      const angle=Math.PI-(count===1?.5:i/(count-1))*Math.PI;
      points.push({x:160+radius*Math.cos(angle),y:153-radius*Math.sin(angle),angle,radius});
    }
  }
  points.sort((a,b)=>b.angle-a.angle||b.radius-a.radius);
  const owners=counts.flatMap((n,i)=>Array(n).fill(i)).concat(Array(total-assigned).fill(null));
  return points.map(({x,y},i)=>({x,y,partyIndex:owners[i],...(i>=assigned && i<assigned+independent?{seatKind:"independent"}:i>=assigned+independent && i<assigned+independent+vacant?{seatKind:"vacant"}:{})}));
}
