/*! Open Historia - atomic unit order transaction. AGPL-3.0-or-later. */
import { assertActorStamp } from "./runtimeActorTransition.js";
import { nameKey } from "./nameKey.js";

const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const fail = message => { throw new Error("Unit order: " + message); };
const keys = ["actions", "units", "pendingUnitOrders"];
const exact = (value, wanted) => record(value) && Object.keys(value).length === wanted.length && wanted.every(key => Object.hasOwn(value,key));
const array = (value, name) => {
  if (!Array.isArray(value)) fail("invalid " + name);
  return value;
};
export const unitOrderFields = (actions, world) => {
  if (!record(world)) fail("invalid world");
  return {
    actions:array(actions,"actions"),
    units:array(world.units === undefined ? [] : world.units,"units"),
    pendingUnitOrders:array(world.pendingUnitOrders === undefined ? [] : world.pendingUnitOrders,"standing orders"),
  };
};
export const isUnitOrderCommit = payload => record(payload) && Object.hasOwn(payload,"unitOrderMutation");

// Compare exactly the domains this native operation read, inside the store's
// writer lock. Unrelated world changes survive, and a competing unit or queue
// edit is refused rather than silently replaced. The actor clock is exact
// because immediate map changes may not land on a later turn.
export const applyUnitOrderCommit = (payload, activeGameId, game, actions, world, resolveOwner = value=>value) => {
  if (!exact(payload,["expectedGameId","expectedUnitActor","unitOrderMutation"])
      || typeof payload.expectedGameId !== "string" || !payload.expectedGameId || payload.expectedGameId !== activeGameId) fail("invalid campaign target");
  assertActorStamp(payload.expectedUnitActor,game);
  const mutation=payload.unitOrderMutation;
  if (!exact(mutation,["before","after"]) || !exact(mutation.before,keys) || !exact(mutation.after,keys)) fail("invalid paired mutation");
  const live=unitOrderFields(actions,world);
  for (const key of keys) {
    array(mutation.before[key],key);
    array(mutation.after[key],key);
    if (JSON.stringify(live[key]) !== JSON.stringify(mutation.before[key])) fail("queue or units changed; retry the order");
    const ids=mutation.after[key].map(row=>record(row) && typeof row.id==="string" && row.id.trim());
    if (ids.some(id=>!id) || new Set(ids).size!==ids.length) fail("invalid or duplicate "+key+" identity");
  }
  const after=mutation.after;
  if (game.playerControl!==undefined && !game.humanCountries?.length) {
    const actor=nameKey(resolveOwner(game.country,world));
    const own=row=>Boolean(actor) && nameKey(resolveOwner(row?.ownerCode??row?.owner??row?.code,world))===actor;
    const foreignBefore=(rows,belongs)=>rows.filter(row=>!belongs(row));
    for (const key of ["actions","units"]) {
      if (JSON.stringify(foreignBefore(live[key],own))!==JSON.stringify(foreignBefore(after[key],own))) fail("another government's "+key+" would change");
    }
    const ownedUnits=new Set([...live.units,...after.units].filter(own).map(row=>row.id));
    const ownStanding=row=>ownedUnits.has(row.unitId);
    if (JSON.stringify(foreignBefore(live.pendingUnitOrders,ownStanding))!==JSON.stringify(foreignBefore(after.pendingUnitOrders,ownStanding))) fail("another government's standing order would change");
  }
  const unitIds=new Set(after.units.map(row=>row.id));
  if (after.pendingUnitOrders.some(row=>!unitIds.has(row.unitId))) fail("standing order refers to missing unit");
  return {actions:after.actions,world:{...world,units:after.units,pendingUnitOrders:after.pendingUnitOrders}};
};
export const validateUnitOrderJournal = assets => {
  if (!exact(assets,["actions","world"])) fail("invalid paired journal");
  unitOrderFields(assets.actions,assets.world);
  return assets;
};
