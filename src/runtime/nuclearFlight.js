/*! Open Historia — one-day War Room review. AGPL-3.0-or-later. */
import { diffGameDays } from "./gameDates.js";
import { wingRecord } from "./forces/wings.js";
import { pointOf } from "./forces/state.js";

// The wing order itself is the record, including after reload. A new task,
// a transfer of command or the loss of that wing invalidates the review.
export function assignedFlight(world, actor) {
  const found = world?.forces?.wings?.find(wing => wing.owner === actor && wing.mission?.clearance?.actor === actor);
  const wing = found && wingRecord(found);
  return wing?.mission?.clearance ? wing : null;
}

export function flightStatus(wing, game) {
  const order = wing?.mission;
  if (!order?.clearance) return "";
  const elapsed = diffGameDays(order.issued, game.gameDate);
  if (order.clearance.revision !== (game.playerControl?.revision ?? 0)) return "expired";
  if (order.state === "standing" && elapsed === 0) return "pending";
  if (order.state === "done" && elapsed === 1) return "ready";
  return order.state === "stopped" ? "failed" : "expired";
}

// air comes from the current map and force ledger, never from a saved
// proposal. It is rebuilt inside the turn write before accepting anything.
export function reviewFlight(world, game, request, air, war) {
  const actor = game.country;
  const { action, target = "", warId = "", area = "", region = "", wingId } = request;
  const assigned = assignedFlight(world, actor);
  if (action === "recall") {
    if (!assigned || assigned.id !== wingId || target || warId || area || region) return null;
    return { id: assigned.id, area: "", order: assigned.mission };
  }
  if (!air || air.air === false || request.fleetId || request.post || !war || !area || !wingId || !target || !warId ||
      air.actor !== actor || !air.enemies.includes(target)) return null;
  const picked = air.region(region);
  if (!picked?.held || picked.country !== target || picked.area !== area) return null;
  const zone = air.zones.find(row => row.key === area && row.country === target && !row.water);
  if (zone?.band !== "strong" || !zone.ids.length || zone.ids.includes(wingId)) return null;
  const to = pointOf(picked.at);
  const wing = air.wings.find(item => item.id === wingId);
  if (!to || !wing || wing.owner !== actor || !air.canFly(wing, to)) return null;
  const mark = request.mark ?? 1;
  const clearance = { actor, warId, started: war.startedDate || "", area, region, revision: game.playerControl?.revision ?? 0,
    ...(mark > 1 && { mark }) };
  if (action === "dispatch") {
    if (assigned || (wing.mission?.state === "standing" && wing.mission.kind !== "grounded")) return null;
  } else {
    if (action !== "use" || assigned?.id !== wing.id || flightStatus(assigned, game) !== "ready") return null;
    const mission = assigned.mission;
    if ((mission.clearance.mark ?? 1) !== mark || mission.against !== target || !mission.to?.every((n, i) => n === to[i]) ||
        Object.entries(clearance).some(([key, value]) => mission.clearance[key] !== value)) return null;
  }
  return { id: wing.id, name: wing.name, kind: wing.kind, type: wing.unitType, strength: wing.strength, ready: wing.ready,
    base: wing.base, deck: wing.deck, order: wing.mission, area, region, nameOfArea: picked.name, to, clearance,
    cover: [...zone.ids].sort(), balance: zone.balance };
}
