/*! Open Historia - page-bound actor epoch. AGPL-3.0-or-later. */
const epochs=new Map();
let active=null;
// An already-open page cannot adopt another epoch of the same active campaign,
// but leaving and re-opening a campaign adopts its current revision.
export const bindControlSession=(gameId,revision)=>{
  if (!gameId || !Number.isSafeInteger(revision) || revision<0) {active=null;return;}
  if (!epochs.has(gameId) || (active && active.gameId !== gameId)) epochs.set(gameId,revision);
  active={gameId,revision:epochs.get(gameId)};
};
export const controlSessionUrl=url=>{
  if (!active) return url;
  return url+(String(url).includes("?")?"&":"?")+"controlSession="+encodeURIComponent(JSON.stringify(active));
};
export const controlSessionUrlForGame=(url,gameId)=>{
  const session=gameId&&epochs.has(gameId)?{gameId,revision:epochs.get(gameId)}:(active&&(!gameId||active.gameId===gameId)?active:null);
  if (!session) return url;
  return url+(String(url).includes("?")?"&":"?")+"controlSession="+encodeURIComponent(JSON.stringify(session));
};
export const controlSessionIsCurrent=(gameId,revision)=>Boolean(active&&active.gameId===gameId&&active.revision===revision);
