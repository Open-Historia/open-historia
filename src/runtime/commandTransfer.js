/*! Open Historia — handing an arm of the forces between the player and the staff. AGPL-3.0-or-later. */
import { autopilotRecordOf, commanderLeads, withAutopilotOp } from "../Game/AI/advisorAutopilot.js";
import { nameKey } from "./forces/parties.js";
import { normalizeForces } from "./forces/state.js";
import { ORDER_REASON_TEXTS } from "./forces/orderWords.js";

const branches = { land: "army", sea: "navy", air: "air" };
const ledBy = (game, owner) => commanderLeads({ advisorAutopilot: autopilotRecordOf(game, owner) });
const live = order => order && (order.state === "standing" || order.state === "under-way");
const personal = order => order.by === "player" || order.by === "general";

// A mode describes how to fight, not which order is being carried out.
// Count actual references on divisions. An older order can retain hundreds
// of unit IDs that are now under a newer one.
export function divisionAssignments(divisions, orders) {
  const groups = { hold: [], take: [], attack: [], other: [] };
  let conflicting = 0, manual = 0;
  for (const unit of divisions) {
    const order = orders.get(unit.order);
    if (!live(order) || order.owner !== unit.owner) { groups.other.push(unit.id); continue; }
    if (personal(order)) manual++;
    if (["hold","dig","man"].includes(order.kind)) {
      groups.hold.push(unit.id);
      if (unit.mode === "conquer" || unit.mode === "attack") conflicting++;
    } else if (order.kind === "take" || (order.kind === "move" && unit.mode === "conquer" &&
        (order.shape !== "border" || order.arrows?.[unit.id]))) groups.take.push(unit.id);
    else if (order.kind === "attack") groups.attack.push(unit.id);
    else groups.other.push(unit.id);
  }
  return { groups, manual, conflicting };
}

// Only a command takes back control. A name, a recruitment, a new army
// or a building contract is not an instruction to abandon a campaign.
export function manualBranches(op) {
  switch (op.op) {
    case "order": case "mode": case "release": case "cancel": case "rally": return ["land"];
    case "fleet": return ["sea"];
    case "wing": case "rebase": return ["air"];
    case "landing": case "airborne":
      return ["land", ...(op.op === "landing" || op.bombard?.length ? ["sea"] : []),
        ...(op.op === "airborne" || op.cover?.length ? ["air"] : [])];
    default: return [];
  }
}

// Return a game patch only when necessary. The caller must commit it
// alongside the accepted world change, never before validation.
export function takingCommand(game, arms, owner = game.country) {
  const led = ledBy(game, owner);
  let next = game;
  for (const arm of new Set(arms)) {
    const kind = branches[arm];
    if (kind && led[kind]) next = withAutopilotOp(next, { kind, value: false }, owner);
  }
  return next === game ? {} : { game: next };
}

export const handsOver = op => op?.war === true || (Object.values(branches).includes(op?.kind) && op?.value === true);

// Handing over from the war room is deliberate. Do not silently erase
// orders on opening a save, on switching the advisor on, or every tick.
// The regular staff makes the new plans against the actual war ledger.
// At peace it never starts a war merely because command changed hands.
export function transferCommand({ game, world }, op, owner = game.country) {
  let next = withAutopilotOp(game, op, owner);
  // A single arm can be delegated even if the country and all the other
  // branches are under direct control. A menu preference alone cannot.
  if (op?.fromRoom && op.value === true && Object.values(branches).includes(op.kind) &&
      !Object.values(ledBy(game, owner)).some(Boolean)) {
    next = withAutopilotOp(game, { war: true }, owner);
    for (const kind of Object.values(branches)) {
      if (kind !== op.kind) next = withAutopilotOp(next, { kind, value: false }, owner);
    }
  }
  if (next === game) return null;
  const patch = { game: next };
  if (!world?.forces || !owner || !handsOver(op)) return patch;
  const led = ledBy(next, owner);
  const handed = branch => led[branch] && (op.war === true || op.kind === branch);
  if (!Object.values(branches).some(handed)) return patch;
  const forces = normalizeForces(world.forces);
  const key = nameKey(owner), own = row => nameKey(row.owner) === key;
  const result = { ...forces };
  if (handed("army")) {
    const stopped = new Set();
    result.orders = forces.orders.map(order => {
      if (!own(order) || !live(order) || !personal(order)) return order;
      stopped.add(order.id);
      return { ...order, state: "stopped", reason: ORDER_REASON_TEXTS.calledOff, closed: game.gameDate };
    });
    result.formations = forces.formations.map(unit => {
      if (!own(unit) || (unit.order && !stopped.has(unit.order))) return unit;
      return { ...unit, order: "", mode: "defend" };
    });
    result.parts = forces.parts.filter(row => !own(row) || !personal(row));
    // Reconsider the front on the first day, without resetting the date
    // of the last call-up or creating another mobilization entitlement.
    result.staffs = forces.staffs.map(row => own(row) ? { ...row, looked: "" } : row);
  }
  // An embarkation already in progress must finish. Passengers cannot
  // be stranded at sea by an unrelated toggle.
  if (handed("navy")) result.fleets = forces.fleets.map(ship =>
    own(ship) && live(ship.order) && personal(ship.order) && !ship.cargo?.length && ship.order.kind !== "transport"
      ? { ...ship, order: null } : ship);
  if (handed("air")) result.wings = forces.wings.map(wing =>
    own(wing) && (live(wing.mission) || wing.mission?.clearance) && personal(wing.mission) ? { ...wing, mission: null } : wing);
  return { ...patch, world: { ...world, forces: normalizeForces(result) } };
}
