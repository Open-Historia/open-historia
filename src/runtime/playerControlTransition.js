/*! Open Historia - transactional player control candidate. AGPL-3.0-or-later. */
import { assertActorStamp } from "../../server/runtimeActorTransition.js";
import { actorOwnerResolver, pinLegacyActorOwnership, recordsOwnedByActor } from "./playerControlOwnership.js";
import { ownerIdentityKey } from "./ownerNames.js";
import { advisorOfSeat, SEAT_ADVISORS_ROLE, withSeatAdvisor } from "./seatAdvisors.js";
import { interceptTableOf, SEAT_INTERCEPTS, withInterceptTable } from "./spycraft.js";
import { isSeal } from "./spySeal.js";
import { recordGmChange } from "./gmChanges.js";

const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = value => typeof value === "string" ? value.trim() : "";
const same = (left,right) => Boolean(ownerIdentityKey(left)) && ownerIdentityKey(left)===ownerIdentityKey(right);
const fail = message => { throw new Error("Player control: "+message); };

// The active root sidecars have the same legacy contract as the multiplayer
// host. Reuse its per-seat envelopes without treating NPCs as human seats.
// A saved duplicate root/seat identity is ambiguous, not permission to
// overwrite one of the two documents.
const assertUniqueSeats = (entries, from, resolve, validate) => {
  if (!record(entries)) fail("malformed private actor envelope");
  const seen=new Set();
  for (const [owner,value] of Object.entries(entries)) {
    const key=ownerIdentityKey(resolve(owner));
    if (!key || seen.has(key) || same(resolve(owner),from) || !validate(value)) {
      fail("ambiguous or invalid private actor record for "+owner);
    }
    seen.add(key);
  }
};

// Alias-aware lookup for sidecar keys; do not silently create a duplicate
// seat when a country has changed its display name.
const existingKey = (entries, owner, resolve) =>
  Object.keys(entries).find(key=>same(resolve(key),owner)) ?? owner;

const rotatePrivateState = ({world,advisor,intercepts},from,to,resolve) => {
  if (!Array.isArray(advisor) || !record(intercepts)) fail("private documents must be loaded");
  const envelopes=advisor.filter(row=>row?.role===SEAT_ADVISORS_ROLE);
  if (envelopes.length>1) fail("multiple adviser seat envelopes");
  const counsel=envelopes.length ? envelopes[0].seats : {};
  const reports=Object.hasOwn(intercepts,SEAT_INTERCEPTS) ? intercepts[SEAT_INTERCEPTS] : {};
  const seals=Object.hasOwn(world,"seatSeals") ? world.seatSeals : {};
  assertUniqueSeats(counsel,from,resolve,value=>Array.isArray(value)&&value.every(row=>record(row)&&row.role!==SEAT_ADVISORS_ROLE));
  assertUniqueSeats(reports,from,resolve,value=>record(value)&&!Object.hasOwn(value,SEAT_INTERCEPTS));
  assertUniqueSeats(seals,from,resolve,isSeal);
  if (world.spySeal && !isSeal(world.spySeal)) fail("invalid current intelligence seal");
  const advisorKey=existingKey(counsel,to,resolve);
  const interceptKey=existingKey(reports,to,resolve);
  const sealKey=existingKey(seals,to,resolve);
  const previousCounsel=advisorOfSeat(advisor,"");
  const incomingCounsel=advisorOfSeat(advisor,advisorKey);
  const previousTable=interceptTableOf(intercepts,"");
  const incomingTable=interceptTableOf(intercepts,interceptKey);
  // A sealed report must retain the exact seal with which it was written.
  // Some older tables are plaintext; they legitimately have no seal.
  const nextSeals={...seals};
  delete nextSeals[sealKey];
  if (world.spySeal) nextSeals[from]=world.spySeal;
  if (Object.keys(nextSeals).length>64) fail("intelligence seal capacity would be exceeded");
  return {
    advisor:withSeatAdvisor(withSeatAdvisor(withSeatAdvisor(advisor,from,previousCounsel),advisorKey,[]),"",incomingCounsel),
    intercepts:withInterceptTable(withInterceptTable(withInterceptTable(intercepts,from,previousTable),interceptKey,{}),"",incomingTable),
    world:{...world,spySeal:seals[sealKey]??"",seatSeals:nextSeals},
  };
};

// This planner is not the public switch button. The caller must enforce
// busy/AI/draft guards, ownership provenance and fiscal/visibility readiness.
// Neither the selection of a country nor the old GM log is proof of legacy
// attribution. The initial caller must explicitly supply the original owner.
export const planPlayerControlTransition = (docs,{target,eligibleCountries,expectedActor,legacyOwner}={}) => {
  const {game,world}=docs??{};
  if (!record(game)||!record(world)) fail("canonical state is required");
  const before=assertActorStamp(expectedActor,game);
  const resolve=actorOwnerResolver(world);
  const from=resolve(before.country), to=resolve(clean(target));
  if (!from||!to||same(from,to)) fail("choose a different live polity");
  if (!Array.isArray(eligibleCountries)||!eligibleCountries.some(name=>same(resolve(name),to))) fail("target is not a live polity");
  if (Object.entries(world.polityOverrides??{}).some(([key,value])=>same(resolve(key),to)&&clean(value?.status).toLowerCase()==="dissolved")) fail("target polity is dissolved");
  if (Array.isArray(game.humanCountries)&&game.humanCountries.length) fail("shared games use seat transitions");
  if (before.revision>=Number.MAX_SAFE_INTEGER) fail("actor revision capacity reached");
  const previous=game.playerControl;
  const former=previous?.formerCountries??[];
  if (!Array.isArray(former)||former.some(name=>typeof name!=="string"||!clean(name))) fail("invalid prior controlled polities");
  const known=new Map();
  for (const name of [...former,from]) {
    const owner=resolve(name);
    if (!owner) fail("unresolved prior controlled polity");
    known.set(ownerIdentityKey(owner),owner);
  }
  known.delete(ownerIdentityKey(to));
  // Existing seat boards can contain work and private reports of real shared
  // seats. They cannot be blindly flattened into the solo world project board.
  if (Object.keys(world.seatBoards??{}).some(name=>same(resolve(name),to))) fail("target has an unreconciled seat project board");
  if (before.revision>0) {
    if (!Array.isArray(docs.actions) || !Array.isArray(docs.chats)
        || (world.projects !== undefined && !Array.isArray(world.projects))
        || (world.spies !== undefined && !Array.isArray(world.spies))
        || (world.projectRecoveryArchive !== undefined && !Array.isArray(world.projectRecoveryArchive))) {
      fail("unattributed records require repair before changing country again");
    }
    if (docs.actions.some(row=>!clean(row?.ownerCode))||docs.chats.some(row=>!clean(row?.player))
        || (world.projects??[]).some(row=>!clean(row?.ownerCode)&&!clean(row?.owner)&&!clean(row?.code))
        || (world.spies??[]).some(row=>!clean(row?.owner))
        || (world.projectRecoveryArchive??[]).some(entry=>(!clean(entry?.board)||clean(entry?.board)==="world")&&!clean(entry?.project?.ownerCode)&&!clean(entry?.project?.owner)&&!clean(entry?.project?.code))) {
      fail("unattributed records require repair before changing country again");
    }
  }
  const pinned=pinLegacyActorOwnership({...docs,legacyOwner:before.revision===0?legacyOwner:from});
  // An immediate deploy/disband already changed the canonical map. Resolve or
  // withdraw its queued justification before handing control to another actor.
  if (pinned.actions.some(row=>row?.unitRevert && (row.status??"planned")==="planned"
      && same(resolve(row.ownerCode),from))) fail("resolve or withdraw pending unit orders before changing country");
  // The pending outreach queue predates actor attribution. Drain or cancel
  // it under its original government rather than retargeting its dispatch.
  if (world.pendingEventOutreach!==undefined && (!Array.isArray(world.pendingEventOutreach)||world.pendingEventOutreach.length)) fail("resolve pending event outreach before changing country");
  const rotated=rotatePrivateState({...docs,world:pinned.world},from,to,resolve);
  return {
    actions:pinned.actions,chats:pinned.chats,
    advisor:rotated.advisor,intercepts:rotated.intercepts,
    game:{...game,country:to,playerControl:{version:1,revision:before.revision+1,formerCountries:[...known.values()]}},
    // The global project board and financial state remain canonical. Clear
    // transient generated suggestions rather than showing the old cabinet's.
    world:recordGmChange({...rotated.world,actionSuggestions:[]},{
      kind:"setting",summary:"Player control changed from "+from+" to "+to+". Government ownership and world history are unchanged.",
      round:before.round,date:before.gameDate,
    }),
  };
};

// A strict actor projection for the UI, not a substitute for the whole
// canonical documents used by the simulation. Mutations can replace only
// the actor's own projection and must retain unrelated rows exactly.
export const actorRecords = (rows,game,world,field) =>
  recordsOwnedByActor(rows,game.country,field,world);

export const replaceActorRecords = (rows,replacement,game,world,field) => {
  if (!Array.isArray(replacement)) fail("actor replacement must be an array");
  const resolve=actorOwnerResolver(world);
  const actor=resolve(game.country);
  if (!actor) fail("active actor required");
  if (!Array.isArray(rows) || rows.some(row=>!record(row)||!clean(row.id)) || new Set(rows.map(row=>clean(row.id))).size!==rows.length) fail("stored actor record identities are invalid");
  const mine=new Set(actorRecords(rows,game,world,field).map(row=>clean(row.id)));
  const others=new Set(rows.filter(row=>!mine.has(clean(row.id))).map(row=>clean(row.id)));
  const seen=new Set();
  const next=replacement.map(row=>{
    const id=clean(row?.id);
    if (!record(row)||!id||seen.has(id)||others.has(id)) fail("invalid, duplicate or foreign record identity");
    seen.add(id);
    if (row[field]!==undefined&&row[field]!==""&&(!clean(row[field])||!same(resolve(row[field]),actor))) fail("cannot reassign another actor's record");
    return {...row,id,[field]:actor};
  });
  const byId=new Map(next.map(row=>[row.id,row]));
  return [...rows.flatMap(row=>{const id=clean(row.id); return mine.has(id)?(byId.has(id)?[byId.get(id)]:[]):[row];}),...next.filter(row=>!mine.has(row.id))];
};
