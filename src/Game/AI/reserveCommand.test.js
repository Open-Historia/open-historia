/*! Open Historia — service postings and personal decisions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { addGameDays } from "../../runtime/gameDates.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { transferCommand } from "../../runtime/commandTransfer.js";
import { commanderLeads } from "./advisorAutopilot.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { postOf, readyMark, travelling } from "../../runtime/nuclearArsenal.js";
import { advanceReservePosts, unitPosition } from "../../runtime/reservePosts.js";
import { changeNuclearNames, deterrentOf, normalizeNuclearPolicy, withNuclearPolicy } from "../../runtime/nuclearPolicy.js";
import { nuclearReview } from "../../runtime/nuclearReview.js";
import { flightPicture } from "./flightOrder.js";
import { confirmPersonalUse, nuclearPatch } from "./nuclearDecision.js";

const game = { country: "Amber", gameDate: "2016-03-01", startDate: "2016-03-01", round: 7 };
const later = { ...game, gameDate: addGameDays(game.gameDate, 1) };
const actor = game.country;
const war = { id: "dispute", status: "active", startedDate: game.startDate, sideA: [actor], sideB: ["Teal"] };
const square = (name, x) => ({ id: name, name, geometry: {
  type: "Polygon", coordinates: [[[x,0],[x+1,0],[x+1,1],[x,1],[x,0]]],
} });
const regions = [square("Park",0), square("Brook",1), square("Court",2), square("Forest",3), square("South",4)];
const owner = id => ["Park", "Brook"].includes(id) ? actor : id === "South" ? "Olive" : "Teal";
const atlas = buildAtlas(regions);
const catalog = regions.map(({ id }) => ({ id, bakedOwner: owner(id) }));
const map = { atlas, air: false, navies: true, readers: { sovereignOf: owner, controllerOf: owner } };
const all = { ...map, air: true };
const t = s => s;
const fleet = id => ({ id, owner: actor, kind: "escort", name: "Group " + id, lng: .2, lat: -.2 });
const wing = { id: "w", owner: actor, kind: "bomber", name: "Dawn", base: [.5,.5] };
const forces = normalizeForces({ fleets: [fleet("A"), fleet("B"), { ...fleet("C"), owner: "Teal" },
  { ...fleet("D"), kind: "transport" }], wings: [wing, { ...wing, id: "v" }, { ...wing, id: "x", owner: "Teal" }] });
const base = withNuclearPolicy({ wars: [war], forces }, game, "test", { Amber: ["nuclear"] });
function start(pledged = false) {
  const members = base.nuclearPolicy.members.map(row => ({ ...row, pledged, capacity: 6, reserve: 6, arsenal: null }));
  return { ...base, nuclearPolicy: normalizeNuclearPolicy({ members, incidents: [] }) };
}
const own = world => deterrentOf(world, actor);
const land = { action: "use", region: "Court", target: "Teal", warId: war.id, service: "land", mark: 1 };
const sea = { ...land, service: "sea", fleetId: "A" };
const move = (service, post, mark = 1) => ({ action: "move", service, post, mark });
const quote = (world, args, current = game, setting = map) =>
  nuclearReview(world, current, "test", args, flightPicture(world, current, setting, args.service));
const apply = (world, request, current = game, setting = map, approval) =>
  nuclearPatch({ world, game: current, chats: [], events: [] }, request, "test", t, t, setting, approval);
const confirm = (world, request, current = game, setting = map) =>
  apply(world, request, current, setting, confirmPersonalUse(request));
const loaded = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const staff = (world, led = { army: true, navy: true, air: true }, more = {}) =>
  advanceReservePosts(world, later, { from: game.gameDate, led, catalog, air: true, navies: true, ...more });

test("land and sea select the clicked region with air disabled, debit only the chosen mark and publish that place", () => {
  for (const order of [land, sea]) {
    const world = start();
    const choice = quote(world, order);
    assert.ok(choice);
    const patch = confirm(world, choice);
    assert.ok(patch);
    const after = loaded(patch.world);
    assert.deepEqual(own(after).arsenal.stock, { air: 2, land: 2, sea: 2, [order.service]: 1 });
    assert.equal(after.nuclearPolicy.incidents[0].region, "Court");
    assert.equal(after.nuclearPolicy.incidents[0].service, order.service);
    assert.equal(patch.events[0].places[0].regionId, "Court");
    assert.equal(patch.world.forces, world.forces);
    assert.doesNotMatch(JSON.stringify(patch.events), /Group A|clearance|fleetId/);
    assert.equal(quote(after, order), null);
  }
  assert.ok(quote({ ...start(), forces: normalizeForces({}) }, land, game, { ...map, navies: false }));
});

test("a single-use permission cannot be supplied by a draft, serialised, replayed or switched to another region", () => {
  const world = start(), a = quote(world, land), b = quote(world, { ...land, region: "Forest" });
  assert.equal(apply(world, a), null);
  assert.equal(apply(world, a, game, map, a), null);
  const approval = confirmPersonalUse(a);
  assert.equal(apply(world, a, game, map, structuredClone(approval)), null);
  assert.equal(apply(world, b, game, map, approval), null);
  assert.equal(apply(world, a, game, map, approval), null);
  const single = confirmPersonalUse(a);
  assert.ok(apply(world, a, game, map, single));
  assert.equal(apply(world, a, game, map, single), null);
  assert.equal(confirm(world, { ...a, service: "sea", fleetId: "A" }), null);
  assert.equal(confirm(world, { ...a, mark: 2 }), null);
  assert.equal(confirm(world, a, later), null);
  assert.equal(confirm(world, a, { ...game, playerControl: { revision: 1 } }), null);
  assert.equal(confirm({ ...world, wars: [{ ...war, status: "ended" }] }, a), null);
  assert.equal(confirm(world, a, game, { ...map, readers: { ...map.readers, controllerOf: () => actor } }), null);
});

test("neither service bypasses ordinary sovereignty, eligibility, treaties, crisis or no-first-use rules", () => {
  const world = start();
  for (const order of [land, sea]) {
    for (const change of [{ mark: 0 }, { mark: 3 }, { mark: 1.5 }, { region: "Water" }, { region: "Brook" },
      { region: "South" }, { wingId: "w" }, { action: "dispatch" }, { warId: "other" }, { area: "unrelated" }]) {
      assert.equal(quote(world, { ...order, ...change }), null);
    }
    assert.equal(quote(start(true), order), null);
    assert.equal(quote({ ...world, agreements: [{ type: "other", id: "nuclear-restraint-a", parties: [actor, "Teal"],
      status: "active", effects: { months: 6 } }] }, order), null);
    assert.equal(quote(world, order, { ...game, humanCountries: [actor, "Teal"] }), null);
    const held = apply(start(true), quote(start(true), { action: "standDown", service: order.service })).world;
    const ready = apply(held, quote(held, { action: "withdraw" }, later), later).world;
    assert.equal(quote(ready, order, later), null);
  }
  for (const fleetId of ["", "C", "D", "missing"]) assert.equal(quote(world, { ...sea, fleetId }), null);
  assert.equal(quote(world, sea, game, { ...map, navies: false }), null);
  const moved = { ...world, forces: normalizeForces({ fleets: [{ ...fleet("A"), lng: .9 }] }) };
  assert.equal(confirm(moved, quote(world, sea)), null);
  assert.equal(confirm({ ...world, forces: normalizeForces({}) }, quote(world, sea)), null);
});

test("only the chosen mark travels and its posting survives a save, transfer, reduction and rename", () => {
  const world = start();
  const patch = apply(world, quote(world, move("land", "Brook", 2)));
  assert.deepEqual(Object.keys(patch), ["world"]);
  const after = loaded(patch.world);
  const item = postOf(own(after), "land", 2);
  assert.equal(item.post, "Brook");
  assert.ok(travelling(item, game.gameDate));
  assert.equal(travelling(item, later.gameDate), false);
  assert.equal(quote(after, { ...land, mark: 2 }), null);
  assert.ok(quote(after, land));
  assert.equal(quote(after, move("land", "Park", 2)), null);
  assert.ok(quote(after, { ...land, mark: 2 }, later));
  const retitled = changeNuclearNames(after.nuclearPolicy, actor, "Pearl");
  assert.deepEqual(postOf(retitled.members[0], "land", 2), item);
  const next = apply(after, quote(after, move("land", "Park", 2), later), later).world;
  assert.equal(postOf(own(next), "land", 2).from, "Brook");
  const delivered = confirm(after, quote(after, land, later), later);
  assert.deepEqual(postOf(own(loaded(delivered.world)), "land", 1), { ...item, mark: 1 });
  for (const to of ["Forest", "South", "Water", ""]) assert.equal(quote(world, move("land", to)), null);
});

test("a fleet carries its own mark, losing it blocks the posting and a new destination restores it", () => {
  const world = start(true);
  for (const id of ["C", "D", "missing"]) assert.equal(quote(world, move("sea", id)), null);
  const moved = apply(world, quote(world, move("sea", "B"))).world;
  const free = apply(moved, quote(moved, { action: "withdraw" }, later), later).world;
  assert.equal(quote(free, sea, later), null);
  assert.ok(quote(free, { ...sea, fleetId: "B" }, later));
  const left = { ...free, forces: normalizeForces({ fleets: [fleet("A")] }) };
  assert.equal(quote(left, { ...sea, fleetId: "B" }, later), null);
  assert.ok(quote(left, move("sea", "A"), later));
  assert.ok(quote(left, move("sea", ""), later));
  const ship = { ...fleet("B"), lng: 1.5 };
  assert.deepEqual(unitPosition(free.forces, ship, "sea"), [1.5, -.2]);
  assert.deepEqual(unitPosition(free.forces, { ...wing, base: [1,2] }, "air"), [1,2]);
});

test("a handover can distribute marks but cannot clear commitments, start a flight, use stock or start a war", () => {
  const world = start(), snap = JSON.stringify(world);
  const handed = transferCommand({ world, game }, { war: true }).game;
  const after = staff(world, commanderLeads(handed));
  assert.equal(JSON.stringify(world), snap);
  assert.equal(after.forces, world.forces);
  assert.equal(after.wars, world.wars);
  assert.equal(own(after).pledged, false);
  assert.equal(own(after).reserve, 6);
  assert.equal(own(after).arsenal.posts.length, 6);
  assert.equal(after.nuclearPolicy.incidents.length, 0);
  assert.deepEqual(own(after).arsenal.posts.map(item => item.post), ["w","v","Park","Brook","A","B"]);
  assert.ok(own(after).arsenal.posts.every(row => row.by === "staff"));
  assert.equal(staff(after), after);
  const lost = { ...after, regionOwnershipOverrides: { Park: "Teal" }, forces: normalizeForces({ fleets: [fleet("B")] }) };
  const replaced = staff(lost, { navy: true }, { from: game.startDate });
  assert.equal(postOf(own(replaced), "land", 1).post, "Park");
  assert.equal(staff(world, {}), world);
  const today = { ...later, gameDate: addGameDays(later.gameDate, 1) };
  const resettled = advanceReservePosts(lost, today, { from: later.gameDate, led: { army: true, navy: true }, catalog, navies: true });
  assert.equal(postOf(own(resettled), "land", 1).post, "Brook");
  assert.equal(postOf(own(resettled), "sea", 1).post, "B");
  const partial = staff(world, { army: true, navy: true }, { navies: false });
  assert.equal(own(partial).arsenal.posts.length, 2);
  assert.equal(readyMark(own(partial), "land", game.gameDate), 0);
  assert.equal(readyMark(own(partial), "land", later.gameDate), 1);
  assert.equal(quote(world, move("air", "w")), null);
  assert.equal(quote(world, move("air", "x"), game, all), null);
  for (const [service, destination, arm] of [["land", "Brook", "army"], ["sea", "A", "navy"], ["air", "w", "air"]]) {
    const order = quote(world, move(service, destination), handed, all);
    const patch = apply(world, order, handed, all);
    assert.deepEqual(commanderLeads(patch.game), { army: true, navy: true, air: true, [arm]: false });
    assert.equal(postOf(own(patch.world), service, 1).by, "player");
    assert.equal(patch.world.nuclearPolicy.incidents.length, 0);
  }
});

test("an open decision follows its service's handover, without binding unrelated branches", () => {
  const world = start();
  const delegated = kind => transferCommand({ world, game },{ kind, value:true, fromRoom:true }).game;
  const old = quote(world, move("sea","A")), order = quote(world,sea);
  assert.ok(old && order);
  const navy = delegated("navy"), army = delegated("army");
  assert.equal(apply(world,old,navy),null);
  const permission = confirmPersonalUse(order);
  assert.equal(apply(world,order,navy,map,permission),null);
  assert.equal(apply(world,order,game,map,permission),null);
  assert.ok(apply(world,old,army));
  assert.ok(confirm(world,order,army));
  assert.equal(world.nuclearPolicy.incidents.length,0);
});

test("a wing changing base keeps its own posting but cannot receive a second one during transit", () => {
  const opening = staff(start());
  const changes = normalizeForces({ ...opening.forces, wings: [
    { ...wing, rebase:[.75,.75] }, { ...wing, id:"v" },
  ] });
  const travelling = { ...opening, forces:changes };
  const day = { ...later, gameDate:addGameDays(later.gameDate,1) };
  const lead = world => advanceReservePosts(world, day,
    { from:later.gameDate, led:{air:true}, catalog, navies:true, air:true });
  assert.equal(lead(travelling), travelling);
  const added = lead({ ...start(), forces:changes });
  assert.deepEqual(own(added).arsenal.posts.map(row=>row.post),["v","v"]);
  assert.equal(quote(travelling,move("air","w",2),later,all),null);
  const landed = { ...travelling, forces:normalizeForces({ ...changes, wings:[
    { ...wing, base:[.75,.75] }, { ...wing,id:"v" },
  ] }) };
  assert.equal(lead(landed),landed);
  assert.deepEqual(unitPosition(landed.forces,landed.forces.wings[0],"air"),[.75,.75]);
  assert.equal(postOf(own(landed),"air",1).post,"w");
  assert.deepEqual(landed.nuclearPolicy.incidents,[]);
});
