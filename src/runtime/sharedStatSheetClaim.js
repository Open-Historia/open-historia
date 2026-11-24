/*! Open Historia - shared first Stats assessment claim. AGPL-3.0-or-later. */
// This is an acknowledgement of what the guest assessed, not authority to
// write the host's continuity. Keep this module light for gameplayLazy.
import { sha256HexPure } from "./sha256.js";

const FIELDS=["assessedDate","assessedRound","stateFingerprint","territorialFingerprint","accountedEventIds","customStatFingerprint","customStatEvidenceIds","evidenceDigest"];
const stableJson = value => JSON.stringify(value, (_key,row) => row && typeof row==="object" && !Array.isArray(row) ? Object.fromEntries(Object.keys(row).sort().map(key=>[key,row[key]])) : row);
// Legacy events can acquire a wall-clock createdAt on each read. That stamp
// is not a simulation fact. Keep content, identity, chronology and effects.
export const sharedStatSheetEvidenceDigest = (events,ids,context) => {
  const wanted=new Set(ids);
  const relevant=events.filter(event=>wanted.has(event.id)).map(({createdAt:_createdAt,...event})=>event);
  return sha256HexPure(stableJson({context,events:relevant}));
};
export const sharedStatSheetClaim = continuity => Object.fromEntries(FIELDS.filter(key=>Object.hasOwn(continuity??{},key)).map(key=>[key,continuity[key]]));
export const sharedStatSheetClaimMatches = (claim,basis) => Boolean(claim) && typeof claim==="object" && !Array.isArray(claim)
  && typeof basis?.date==="string" && Number.isInteger(basis?.round)
  && claim.assessedDate===basis.date && claim.assessedRound===basis.round
  && Object.keys(claim).every(key=>FIELDS.includes(key))
  && typeof claim.evidenceDigest==="string" && /^[0-9a-f]{64}$/.test(claim.evidenceDigest)
  && JSON.stringify(sharedStatSheetClaim(claim))===JSON.stringify(basis.visibleClaim);
