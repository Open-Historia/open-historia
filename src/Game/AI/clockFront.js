/*! Open Historia — explicit staff hand-offs from the order queue. AGPL-3.0-or-later. */
import { clockTargets, staffEligible } from "../../runtime/clockActions.js";
import { commandDesk, issueJointOrders, jointOrders } from "../../runtime/forces/chief.js";
import { readGround } from "../../runtime/forces/report.js";

// Use the same border, access, equipment, shipping and idle-unit checks as
// the Chief of Staff. The proposer cannot name units or redefine a front.
function planFor({ game, world }, decision, setting, picked, reserved) {
  if (!setting?.atlas || game.humanCountries?.length || !["hold", "advance"].includes(decision.land) ||
      !clockTargets(game, world).includes(decision.area)) return null;
  const { atlas, cities, readers, era } = setting;
  const ground = readGround({ atlas, cities, forces: world.forces, capitalOf: readers.capitalOf,
    controllerOf: readers.controllerOf, sovereignOf: readers.sovereignOf, isGroup: readers.isGroup,
    groupOf: id => readers.groupAreas?.[id] ?? "" });
  const desk = commandDesk({ world, game, ground, era });
  if (!desk.areas.some(area => area.country === decision.area && area.enemy)) return null;
  const ids = picked ?? desk.land.map(unit => unit.id).filter(id => !reserved.has(id));
  if (!ids.length) return null;
  const rows = jointOrders(desk, { area: decision.area, land: decision.land, picked: ids, air: "off", sea: "off" });
  const row = rows[0];
  if (rows.length !== 1 || row.branch !== "land" || row.kind !== decision.land ||
      !row.ids.length || !row.plan?.ok || row.plan.section.country !== decision.area) return null;
  if (picked) {
    const current = new Set(row.ids);
    if (current.size !== ids.length || new Set(ids).size !== ids.length || ids.some(id => !current.has(id))) return null;
  }
  return { desk, rows };
}

export const previewClockFront = (state, decision, setting, reserved = new Set()) =>
  planFor(state, decision, setting, null, reserved)?.rows[0].ids ?? [];

export function assignClockFront(state, row, decision, confirmed, setting) {
  if (!staffEligible(row) || !Array.isArray(confirmed) || !confirmed.length) return null;
  const plan = planFor(state, decision, setting, confirmed);
  if (!plan) return null;
  return { ...state.world, forces: issueJointOrders(plan.desk, plan.rows) };
}

// Loading the map is only needed on a player's preview or an approved day.
// Nothing here is loaded or fetched inside the campaign write lock.
export async function clockFrontSetting({ game, world, campaignId }) {
  const { forcesOn } = await import("./frontsGate.js");
  if (!forcesOn(world)) return null;
  const { forcesSetting } = await import("./forcesApply.js");
  const { JSON_URLS, readJson } = await import("../../runtime/assets.js");
  return forcesSetting({ world, game, campaignId, loadRegions: () => readJson(JSON_URLS.regionsGeojson, { clone: false }) });
}
