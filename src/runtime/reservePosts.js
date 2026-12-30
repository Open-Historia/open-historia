/*! Open Historia — moving campaign reserve marks. AGPL-3.0-or-later. */
import { diffGameDays } from "./gameDates.js";
import { isSharedGame } from "./humanPolities.js";
import { isWarship } from "./forces/fleets.js";
import { pointOf } from "./forces/state.js";
import { arsenalTypes, availableReserve, postOf, postReserve, travelling } from "./nuclearArsenal.js";

export const reserveBranch = { land: "army", sea: "navy", air: "air" };
export function reserveUnits(forces, owner, service) {
  const ours = row => row?.owner === owner && row.id && row.strength > 0;
  if (service === "sea") return (forces?.fleets ?? []).filter(row => ours(row) && isWarship(row) && !row.cargo?.length);
  if (service !== "air") return [];
  return (forces?.wings ?? []).filter(row => ours(row) && ["bomber", "strike"].includes(row.kind) &&
    (!row.deck || forces.fleets?.some(ship => ship.id === row.deck && ours(ship))));
}

// The record keeps only a reference. A fleet's or wing's ordinary move
// changes its position without giving the staff a new kind of order.
export function unitPosition(forces, unit, service) {
  if (!unit) return null;
  if (service === "sea") return pointOf(unit);
  if (!unit.deck) return pointOf(unit.base);
  return pointOf(forces?.fleets?.find(ship => ship.id === unit.deck && ship.owner === unit.owner));
}

export function reserveLocation(desk, service, id) {
  if (!id || !desk) return null;
  if (service === "land") {
    const region = desk.region(id);
    return region?.held && region.country === desk.actor ? region : null;
  }
  return (service === "air" ? desk.wings : desk.ships)?.find(unit => unit.id === id) || null;
}

export const reserveEnabled = (desk, service) => !!desk && (service === "land" ||
  (service === "air" ? desk.air !== false : service === "sea" && desk.navies === true));

export function reviewPosting(member, request, desk, date) {
  const { service, mark, post } = request;
  if (!reserveEnabled(desk, service) || desk.actor !== member?.country || typeof post !== "string" ||
      post.length > 180 || post !== post.trim() || request.region || request.area || request.wingId || request.fleetId ||
      !Number.isInteger(mark) || mark < 1 || mark > availableReserve(member, service)) return null;
  const previous = postOf(member, service, mark);
  const from = previous?.post || "";
  if (from === post || travelling(previous, date)) return null;
  const next = reserveLocation(desk, service, post);
  if (post && (!next || next.rebase || next.board || next.mission?.clearance)) return null;
  return { service, mark, post, date, by: "player", ...(from && { from }), name: next?.name || "" };
}

// A regional decision must bind to the exact held region in the live war.
// Neither a country selection nor the flight's clearance grants permission.
export function reviewRegionalUse(member, request, desk) {
  const { target, service, mark, region, fleetId } = request;
  if (!desk || desk.actor !== member.country || !desk.enemies.includes(target) || !region ||
      !reserveEnabled(desk, service) || request.wingId || request.area || request.post) return null;
  const place = desk.region(region);
  if (!place?.held || place.country !== target || !place.name) return null;
  const post = postOf(member, service, mark)?.post || "";
  const result = { region, nameOfArea: place.name, post };
  if (service === "land") {
    if (fleetId || (post && !reserveLocation(desk, service, post))) return null;
    return result;
  }
  if (service !== "sea" || !fleetId || (post && post !== fleetId)) return null;
  const fleet = reserveLocation(desk, service, fleetId);
  if (!fleet) return null;
  return { ...result, fleetId, name: fleet.name || "", state: fleet.state, strength: fleet.strength, at: pointOf(fleet) };
}

// End of a campaign day or skip. The commander only distributes stock.
// No enemy list, decision, release, spending, diplomacy or flight routine
// is available here. Never touch another country or an unassigned arm.
export function advanceReservePosts(world, game, { from, led, catalog, air, navies }) {
  const actor = game?.country;
  const member = world.nuclearPolicy?.members.find(row => row.country === actor);
  if (!member?.reserve || !world.forces || !led || game.humanCountries?.length || isSharedGame(game) ||
      !(diffGameDays(from, game.gameDate) > 0) || (world.polityOverrides?.[actor]?.status ?? "active") !== "active") return world;
  let next = member;
  for (const service of arsenalTypes) {
    const count = availableReserve(member, service);
    if (!count || !led[reserveBranch[service]] || (service === "sea" && !navies) ||
        (service === "air" && (!air || world.forces.wings?.some(unit => unit.owner === actor && unit.mission?.clearance)))) continue;
    const valid = [];
    const moving = new Set();
    if (service === "land") {
      if (!Array.isArray(catalog) || !catalog.length) continue;
      for (const row of catalog) {
        const holder = world.regionOwnershipOverrides?.[row.id] ?? row.bakedOwner;
        if (row.id && holder === actor && (world.regionSovereigntyOverrides?.[row.id] ?? holder) === actor) valid.push(row.id);
      }
    } else {
      for (const unit of reserveUnits(world.forces, actor, service)) {
        // A change of base moves the existing assignment with the
        // wing. Wait for arrival before offering it any additional stock.
        if (unit.rebase || unit.board) moving.add(unit.id);
        else valid.push(unit.id);
      }
    }
    // Leave every valid assignment in place. Distribute new assignments
    // evenly, in roster order, so a save and reload cannot shuffle them.
    const counts = new Map(valid.map(id => [id, 0]));
    for (let mark = 1; mark <= count; mark++) {
      const current = postOf(member, service, mark)?.post;
      if (counts.has(current)) counts.set(current, counts.get(current) + 1);
    }
    for (let mark = 1; mark <= count; mark++) {
      const row = postOf(member, service, mark);
      if (counts.has(row?.post) || moving.has(row?.post) || travelling(row, from)) continue;
      const post = valid.reduce((best, id) => !best || counts.get(best) > counts.get(id) ? id : best, "");
      if (!post && !row?.post) continue;
      if (post) counts.set(post, counts.get(post) + 1);
      next = postReserve(next, { service, mark, post, by: "staff", date: from, from: row?.post });
    }
  }
  if (next === member) return world;
  const members = world.nuclearPolicy.members.map(row => row === member ? next : row);
  return { ...world, nuclearPolicy: { ...world.nuclearPolicy, members } };
}
