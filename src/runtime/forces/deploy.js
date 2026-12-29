/*! Open Historia — forces: troops a country nobody plays deploys, laid out in a formation © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Where a country nobody plays first sends troops to a place (its staff holding
// a border, attacking, keeping a reserve; the plans of its commander; the
// story's "send ... to"), the troops are not simply pointed at it: the place,
// the enemy there and the ground are read as a scene, the formation it calls
// for is chosen and laid out (formationKinds.js), and its parts are given as
// orders, each marked with the formation it is part of and the place it was
// laid out at (state.js `shape`, `shapeAt`), so that the war room, a general's
// briefing and the story's [Forces] block can say "Mexico deploys in a defence
// in depth on the border at Tamaulipas".
//
//   deployDefence   formations to hold a border (one of readWar's threatened lines: staff.js), or a place all round
//   deployAttack    formations to take regions of the enemy's (or, striking, to go for the enemy in them)
//   deployReserve   formations held back behind a border
//
// A part of a formation that waits (a wedge's wings, the rows of a column, a
// main thrust behind its feint) stands under the order it waits under (its
// jump-off, or where it is) and is given its own when its day comes: the
// run gives it each morning (giveDueParts, from run.js), to those of
// its formations still under the order it waits under. One that has since
// been given anything else is left to that.
//
// Pure, the same on every machine, and runs in bare node.

import { attackOf } from "./combat.js";
import { WAIT_MOST_OF_DAYS, chooseFormation, layOutFormation } from "./formationKinds.js";
import { ringClosed } from "./intent.js";
import { ATTACKING_KINDS, DEFENDING_KINDS, formationKindOf } from "./formationNames.js";
import { linkPlace } from "./atlas.js";
import { bearingOf, cosine, homeLng, kmBetween, localKm, pointBetween, sine, unwrapLng } from "./globe.js";
import { incursionsOf, nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const RAD = 3.141592653589793 / 180;
const LIVE = new Set(["standing", "under-way"]);
const ids = (troops) => troops.map((troop) => troop.id);
// The most regions a drive is laid out deep, beyond what was named, where only one was.
const DEEPER_MOST = 4;

// The middle of some places (each [lng, lat]), across the date line as anywhere.
const middleOf = (places) => {
  if (places.length === 0) return null;
  const around = places[0][0];
  let x = 0;
  let y = 0;
  for (const [lng, lat] of places) {
    x += unwrapLng(lng, around);
    y += lat;
  }
  return [homeLng(x / places.length), y / places.length];
};

// Who is whose, as a scene needs it: its own regions, the enemy's, and the power of the enemy standing in a region.
const sidesOf = (run, owner, war = null) => {
  const { holders, relations } = run;
  const key = nameKey(owner);
  const mine = war?.mine ?? ((region) => nameKey(holders.holder(region)) === key);
  const enemys = war?.enemys ?? ((region) => {
    const holder = holders.holder(region);
    return Boolean(holder) && (relations.hostile(owner, holder) || relations.hostile(owner, holders.land(region)));
  });
  const kept = new Map();
  const foeIn = (regions) => {
    const wanted = regions.filter((region) => !kept.has(region));
    if (wanted.length > 0) {
      const asked = new Set(wanted);
      for (const region of wanted) kept.set(region, []);
      for (const troop of run.troops) {
        if (troop.gone || troop.out || !asked.has(troop.region) || troop.key === key || !relations.hostile(owner, troop.owner)) continue;
        kept.get(troop.region).push(troop);
      }
    }
    return regions.flatMap((region) => kept.get(region) ?? []);
  };
  return { mine, enemys, foeIn };
};

// The ground a deployment's places may be on (formationKinds.js landed). Only ground its owner may stand on: its own
// side's (or a host's that has let it in), and, for an attack, the enemy's. Never a third country's: a ring laid round a
// pocket by a border, or a hedgehog round a town near one, put a third of its places on a neutral's land, and a
// conquering ring sent there made an incursion on him and took eight of his regions; a hedgehog left those sent onto a
// neutral's ground stranded there for good. `own` is its own side's ground alone, tried first where a place has to be
// moved (formationKinds.js landed).
const ground = (run, owner, { enemy = false } = {}) => {
  const { atlas, relations } = run;
  const holderAt = (lng, lat, region) => (run.ground && typeof run.ground.holderAt === "function" ? run.ground.holderAt(lng, lat, region) : run.holders.holder(region));
  const ownAt = (lng, lat, region) => relations.feeds(owner, holderAt(lng, lat, region));
  return {
    own: (lng, lat) => {
      const region = atlas.regionAt(lng, lat);
      return region >= 0 && ownAt(lng, lat, region);
    },
    land: (lng, lat) => {
      const region = atlas.regionAt(lng, lat);
      if (region < 0) return false;
      if (ownAt(lng, lat, region)) return true;
      return enemy && (relations.hostile(owner, holderAt(lng, lat, region)) || relations.hostile(owner, run.holders.land(region)));
    },
    height: (lng, lat) => {
      const region = atlas.regionAt(lng, lat);
      return region >= 0 && run.terrain ? run.terrain[region] : 0;
    },
  };
};
const unitsOf = (troops) => troops.map((troop) => ({ id: troop.id, kind: troop.kind, lng: troop.lng, lat: troop.lat, strength: troop.strength, power: attackOf(troop) }));
const powerOf = (troops) => troops.reduce((sum, troop) => sum + attackOf(troop), 0);
const linkedOf = (atlas, region) => atlas.regions[region].links.map((at) => {
  const link = atlas.links[at];
  return { region: link.a === region ? link.b : link.a, link };
});

// The name a place is told by: its largest town, else its region's (run.js regionName: never its id).
export const placeName = (run, region) => (region >= 0 ? run.townsOf?.(region)?.[0] || run.regionName(region) : "");

// ---- the scenes ----------------------------------------------------------------------------------

// A border held (readWar's threatened entry: { region, path }), or a place held all round ({ region, at }).
export const defenceScene = (run, owner, { entry = null, place = null, troops, war = null }) => {
  const { atlas } = run;
  const sides = sidesOf(run, owner, war);
  const region = entry ? entry.region : place.region;
  const inside = atlas.regions[region].at;
  const across = linkedOf(atlas, region).filter((next) => sides.enemys(next.region));
  const facingTo = middleOf(across.map((next) => atlas.regions[next.region].at));
  const way = entry ? entry.path : [place.at];
  const from = entry ? inside : place.at;
  const facing = facingTo && kmBetween(from[0], from[1], facingTo[0], facingTo[1], atlas.measure) > 0 ? bearingOf(from[0], from[1], facingTo[0], facingTo[1], atlas.measure) : 0;
  return {
    aim: "defend",
    front: { way, facing, km: entry ? entry.km : 0, sea: across.length > 0 && across.every((next) => next.link.kind !== "land"), point: !entry },
    units: unitsOf(troops),
    foe: sides.foeIn(across.map((next) => next.region)).map((troop) => ({ lng: troop.lng, lat: troop.lat, power: attackOf(troop) })),
    ground: ground(run, owner),
    era: run.era,
    measure: atlas.measure,
  };
};

// Regions to take (or, striking, to go for the enemy in): those of them on the front first, the rest the way on.
//   focus     the index of one of them the blow is told to fall on (formationKinds.js `focus`), or -1
export const attackScene = (run, owner, { regions, troops, aim = "attack", war = null, focus = -1 }) => {
  const { atlas } = run;
  const { measure } = atlas;
  const sides = sidesOf(run, owner, war);
  const named = [...new Set(list(regions).filter((region) => region >= 0 && region < atlas.regions.length))];
  if (named.length === 0 || troops.length === 0) return null;
  const from = middleOf(troops.filter((troop) => troop.region >= 0).map((troop) => [troop.lng, troop.lat])) ?? [troops[0].lng, troops[0].lat];
  // On the front: those that touch its own ground (or that it stands in); else the first named.
  const touches = (region) => linkedOf(atlas, region).some((next) => sides.mine(next.region)) || troops.some((troop) => troop.region === region);
  let front = named.filter(touches);
  if (front.length === 0) front = [named[0]];
  const onFront = new Set(front);
  const beyond = named.filter((region) => !onFront.has(region));
  const toward = middleOf(front.map((region) => atlas.regions[region].at));
  const facing = kmBetween(from[0], from[1], toward[0], toward[1], measure) > 0 ? bearingOf(from[0], from[1], toward[0], toward[1], measure) : 0;
  // Where the front meets each: the places its borders with its own ground are crossed at, else a little short of it.
  const doorOf = (region) => {
    const places = linkedOf(atlas, region).filter((next) => sides.mine(next.region)).map((next) => linkPlace(next.link, next.region)).filter(Boolean);
    if (places.length > 0) return middleOf(places);
    const at = atlas.regions[region].at;
    return pointBetween(from[0], from[1], at[0], at[1], 0.8, measure);
  };
  const targets = front.map((region) => ({ index: region, id: atlas.regions[region].id, at: atlas.regions[region].at, door: doorOf(region), foe: powerOf(sides.foeIn([region])) }));
  // The way front to back, as the doors lie across it.
  const [rx, ry] = [cosine(facing * RAD), -sine(facing * RAD)];
  const crossOf = (place) => {
    const [east, north] = localKm(place[0], place[1], from[0], from[1], measure);
    return east * rx + north * ry;
  };
  const way = targets.map((target) => target.door).sort((one, other) => crossOf(one) - crossOf(other));
  const forward = (region) => {
    const at = atlas.regions[region].at;
    const [east, north] = localKm(at[0], at[1], from[0], from[1], measure);
    return east * sine(facing * RAD) + north * cosine(facing * RAD);
  };
  // Deeper: what was named beyond the front, in its order; else the way on through his ground, the farthest forward each step.
  const deeper = (index) => {
    if (beyond.length > 0) return beyond.map((region) => ({ index: region, id: atlas.regions[region].id }));
    const way = [];
    const used = new Set([...onFront]);
    let at = index;
    while (way.length < DEEPER_MOST) {
      const next = linkedOf(atlas, at).map((entry) => entry.region).filter((region) => !used.has(region) && sides.enemys(region) && !sides.mine(region))
        .sort((one, other) => forward(other) - forward(one) || one - other)[0];
      if (next === undefined || forward(next) <= forward(at)) break;
      used.add(next);
      way.push({ index: next, id: atlas.regions[next].id });
      at = next;
    }
    return way;
  };
  // Behind a target: a region of his beside it that is not on the front and does not touch its own ground.
  const behind = (index) => {
    const found = linkedOf(atlas, index).map((entry) => entry.region).filter((region) => !onFront.has(region) && sides.enemys(region) && !touches(region))
      .sort((one, other) => forward(other) - forward(one) || one - other)[0];
    return found === undefined ? null : { index: found, id: atlas.regions[found].id };
  };
  // A pocket: of the targets with the enemy in them, one with no ground of his own round it (its neighbours its own,
  // or other targets): the one with the most of him.
  let pocket = null;
  for (const target of targets) {
    if (!(target.foe > 0)) continue;
    const around = linkedOf(atlas, target.index).filter((next) => next.link.kind === "land");
    if (around.length === 0 || !around.every((next) => sides.mine(next.region) || onFront.has(next.region))) continue;
    if (!pocket || target.foe > pocket.foe) pocket = { index: target.index, id: target.id, at: target.at, foe: target.foe, radiusKm: Math.sqrt(atlas.regions[target.index].areaKm2 / 3.141592653589793) };
  }
  return {
    aim: aim === "strike" ? "strike" : "attack",
    front: { way, facing, sea: false, point: false },
    units: unitsOf(troops),
    foe: [],
    targets,
    rest: beyond.map((region) => ({ index: region, id: atlas.regions[region].id })),
    deeper,
    behind,
    pocket,
    ...(targets.some((target) => target.index === focus) ? { focus } : {}),
    ground: ground(run, owner, { enemy: true }),
    era: run.era,
    measure,
  };
};

// The scene of a deployment, whichever its aim: { ...scene, named } (`named`, the region it is told by where the
// formation names none of its own), or null where there is none.
export const deployScene = (run, owner, { aim = "attack", entry = null, place = null, regions = [], troops, war = null } = {}) => {
  if (aim === "defend") {
    if (!entry && !place) return null;
    return { ...defenceScene(run, owner, { entry, place, troops, war }), named: entry ? entry.region : place.region };
  }
  const scene = attackScene(run, owner, { regions, troops, aim, war });
  return scene ? { ...scene, named: list(regions)[0] ?? -1 } : null;
};

// ---- giving a layout ------------------------------------------------------------------------------

// The parts that wait for their day, kept with the run: [{ day, owner, by, units, order, marks, under: { unitId: orderId } }].
const waitingOf = (run) => run.formationParts ?? (run.formationParts = []);
// The orders formations stand under while their part waits: a staff does not take them back for something else.
export const waitingOrders = (run) => new Set(waitingOf(run).flatMap((entry) => Object.values(entry.under)));

const sameWhere = (order, part) => JSON.stringify([order.path ?? null, order.to ?? null, [...order.regions].sort(), Object.values(order.slots ?? {}).map(String).sort()])
  === JSON.stringify([part.order.path ?? null, part.order.to ?? null, [...list(part.order.regions)].sort(), Object.values(part.order.slots ?? {}).map(String).sort()]);
// The order its formations already stand under that is this part as it is: given again, it would only start them over.
const standingAs = (run, owner, by, part, marks) => {
  const troop = run.troops.find((entry) => entry.id === part.units[0]);
  const order = troop?.orderId ? run.orders.find((entry) => entry.id === troop.orderId) : null;
  if (!order || !LIVE.has(order.state) || order.by !== by || order.kind !== part.order.kind || order.shape !== marks.shape) return null;
  const under = order.troops.filter((entry) => !entry.gone && entry.orderId === order.id);
  if (under.length !== part.units.length || !part.units.every((id) => under.some((entry) => entry.id === id))) return null;
  return sameWhere(order, part) ? order : null;
};

// A layout's parts given as orders: { kind, orders } (the orders given now; those that wait are given on their day).
const giveLayout = (run, owner, layout, { by, place }) => {
  const marks = { shape: layout.kind, shapeAt: place };
  const orders = [];
  // What a part waits on (formationKinds.js later), as the run reads it: the part it follows by its formations (and,
  // to be gone so far in, where they stand now), or the pocket's place. null where there is nothing to wait on.
  const placeOf = new Map(run.troops.map((troop) => [troop.id, [troop.lng, troop.lat]]));
  const waitsOn = (when) => {
    if (!when) return null;
    if (when.kind === "ring") return Array.isArray(when.at) ? { kind: "ring", at: [when.at[0], when.at[1]] } : null;
    const lead = layout.parts.find((other) => other && other.role === when.after);
    if (!lead || lead.units.length === 0) return null;
    return when.kind === "advanced"
      ? { kind: "advanced", units: [...lead.units], from: lead.units.map((id) => placeOf.get(id) ?? null), km: Number(when.km) || 0 }
      : { kind: "drawn", units: [...lead.units] };
  };
  for (const part of layout.parts) {
    if (part.mode) run.setMode(owner, part.units, part.mode);
    if (part.after > 0) {
      const wait = part.wait ? { ...part.wait } : { kind: "hold" };
      const held = standingAs(run, owner, by, { ...part, order: wait }, marks) ?? run.give({ owner, by, ...wait, units: part.units, ...marks });
      if (!held) continue;
      orders.push(held);
      const under = {};
      for (const troop of held.troops) under[troop.id] = held.id;
      // (It goes when what it waits on is so; where nothing is, after its days; and at the latest after so many times them.)
      const when = waitsOn(part.when);
      waitingOf(run).push({ day: run.day + part.after * (when ? WAIT_MOST_OF_DAYS : 1), owner, by, units: [...part.units], order: part.order, marks, under, ...(when ? { when } : {}) });
      continue;
    }
    const given = standingAs(run, owner, by, part, marks) ?? run.give({ owner, by, ...part.order, units: part.units, ...marks });
    if (given) orders.push(given);
  }
  return { kind: layout.kind, orders };
};

// The parts whose day has come, given to those of their formations still under the order they waited under. Called
// every morning by the staffs (staff.js createStaff), before any staff looks.
export const giveDueParts = (run) => {
  const waiting = waitingOf(run);
  if (waiting.length === 0) return;
  const byId = new Map(run.troops.map((troop) => [troop.id, troop]));
  // Whether what a part waits on is so (formationKinds.js later).
  const ready = (entry) => {
    const { when } = entry;
    if (!when) return false;
    if (when.kind === "ring") return ringClosed(run, entry.owner, when.at);
    const lead = when.units.map((id) => byId.get(id)).filter((troop) => troop && !troop.gone);
    if (lead.length === 0) return true;
    if (when.kind === "drawn") return lead.some((troop) => troop.fought || troop.pinned);
    let gone = 0;
    let counted = 0;
    when.units.forEach((id, at) => {
      const troop = byId.get(id);
      const from = when.from?.[at];
      if (!troop || troop.gone || !Array.isArray(from)) return;
      gone += kmBetween(from[0], from[1], troop.lng, troop.lat, run.atlas.measure);
      counted += 1;
    });
    return counted > 0 && gone / counted >= when.km;
  };
  run.formationParts = waiting.filter((entry) => {
    // A follow-up wave may still be waiting when the sides make peace.
    // Leave it under its holding order. A war on a different front gives
    // the staff no reason to carry out yesterday's attack on a neutral.
    if (entry.by === "staff" && (entry.order.kind === "take" || entry.order.kind === "attack")) {
      const reading = {
        owner: entry.owner, modes: ["attack"], relations: run.warRelations,
        atlas: run.atlas, holders: run.holders,
      };
      if (!run.warRelations.atWar(entry.owner) || incursionsOf(entry.order, reading).length) return false;
    }
    if (entry.day > run.day && !ready(entry)) return true;
    const units = entry.units.filter((id) => {
      const troop = byId.get(id);
      return troop && !troop.gone && troop.orderId === entry.under[id];
    });
    if (units.length > 0) run.give({ owner: entry.owner, by: entry.by, ...entry.order, units, ...entry.marks });
    return false;
  });
};

// The plain order a deployment falls back on where no formation can be laid out there: what it was before formations.
const plainOrder = (run, owner, { by, aim, regions, entry, place, troops }) => {
  if (aim === "defend") {
    const where = entry ? (entry.path.length >= 2 ? { path: entry.path } : { to: entry.path[0] }) : { to: place.at };
    return run.give({ owner, by, kind: "dig", units: ids(troops), ...where });
  }
  return run.give({ owner, by, kind: aim === "strike" ? "attack" : "take", units: ids(troops), regions: regions.map((region) => run.atlas.regions[region].id) });
};

// The parts of an attack that go for the enemy: to take ground, to attack him, or to close a ring round him.
const GOING = new Set(["take", "attack", "move"]);
// The layout of a formation asked for (the story's: runtime/forceOrders.js), where the scene allows it: one of the
// aim's own, that can be laid out there, and, of an attack, with a part that goes for him (a pincer at one region
// alone has no flanks to go round, and would only dig in). Else null, and the scene's own choice is laid out.
export const askedLayout = (scene, wanted) => {
  const kind = formationKindOf(wanted);
  if (!scene || !kind) return null;
  const attacking = scene.aim !== "defend";
  if (!(attacking ? ATTACKING_KINDS : DEFENDING_KINDS).includes(kind)) return null;
  if (kind === "pincer" && list(scene.targets).length < 3) return null;
  if (["feint", "echelon-left", "echelon-right"].includes(kind) && list(scene.targets).length < 2) return null;
  const layout = layOutFormation(scene, kind);
  if (!layout) return null;
  return !attacking || layout.parts.some((part) => GOING.has(part.order.kind)) ? layout : null;
};

// Formations deployed to hold a border, or a place all round, in the formation the scene calls for.
//   entry     readWar's threatened entry ({ region, path, km, threat }); or `place` ({ region, at }) for a place
//   allowed   the formations that may be chosen (all the defending ones where none are given)
//   kind      a formation given outright, chosen by nobody (it is laid out as it is)
//   wanted    a formation asked for: laid out where the scene allows it (askedLayout), else the scene's own choice
// Returns { kind, orders } (kind "" where the plain order was given), or null where nothing could be given.
export const deployDefence = (run, owner, { entry = null, place = null, troops, by = "staff", allowed = null, kind = "", wanted = "", war = null } = {}) => {
  if (list(troops).length === 0 || (!entry && !place)) return null;
  const scene = defenceScene(run, owner, { entry, place, troops, war });
  const asked = formationKindOf(kind) ? null : askedLayout(scene, wanted);
  const layout = asked ?? layOutFormation(scene, formationKindOf(kind) || chooseFormation(scene, { allowed }).kind);
  const region = entry ? entry.region : place.region;
  if (!layout) {
    const given = plainOrder(run, owner, { by, aim: "defend", entry, place, troops });
    return given ? { kind: "", orders: [given] } : null;
  }
  return giveLayout(run, owner, layout, { by, place: place?.name || placeName(run, region) });
};

// Formations deployed to take regions (aim "attack"), or to go for the enemy in them (aim "strike"), in the formation
// the scene calls for. `regions` are the regions' indices: those on the front first, any beyond them the way on.
//   allowed   the formations that may be chosen (all the attacking ones where none are given)
//   kind      a formation given outright (a commander's pincer is a pincer): one order, marked as part of it, named
//             by the region `at` (the last named where none is given)
//   wanted    a formation asked for, laid out where the scene allows it (askedLayout); where `around` gives the
//             regions beside the first named on the front, across them too, its blow falling on that one (a pincer
//             round it goes in on either side of it, a feint draws him off along the front, a column goes through
//             it); else the scene's own choice, over those named
export const deployAttack = (run, owner, { regions, troops, by = "staff", aim = "attack", allowed = null, kind = "", wanted = "", around = [], at = -1, war = null } = {}) => {
  const named = list(regions);
  if (list(troops).length === 0 || named.length === 0) return null;
  const outright = formationKindOf(kind);
  if (outright) {
    const given = run.give({ owner, by, kind: aim === "strike" ? "attack" : "take", units: ids(troops), regions: named.map((region) => run.atlas.regions[region].id), shape: outright, shapeAt: placeName(run, at >= 0 ? at : named[named.length - 1]) });
    return given ? { kind: outright, orders: [given] } : null;
  }
  const scene = attackScene(run, owner, { regions: named, troops, aim, war });
  const wider = list(around).filter((region) => !named.includes(region));
  const asked = formationKindOf(wanted)
    ? (wider.length > 0 ? askedLayout(attackScene(run, owner, { regions: [...named, ...wider], troops, aim, war, focus: named[0] }), wanted) : null) ?? askedLayout(scene, wanted)
    : null;
  const chosen = asked || !scene ? "" : chooseFormation(scene, { allowed }).kind;
  const layout = asked ?? (scene && chosen ? layOutFormation(scene, chosen) : null);
  if (!layout) {
    const given = plainOrder(run, owner, { by, aim, regions: named, troops });
    return given ? { kind: "", orders: [given] } : null;
  }
  return giveLayout(run, owner, layout, { by, place: placeName(run, layout.at ?? named[0]) });
};

// Formations held back behind a border (readWar's threatened entry) as a reserve.
export const deployReserve = (run, owner, { entry, troops, by = "staff", war = null } = {}) => deployDefence(run, owner, { entry, troops, by, kind: "reserve", war });
