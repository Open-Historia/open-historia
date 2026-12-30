/*! Open Historia — orders at the end of a war. AGPL-3.0-or-later (see LICENSE). */
import { compareGameDates } from "../gameDates.js";
import { leftAlone } from "./advised.js";
import { nameKey, pressingModes } from "./parties.js";
import { isStaffOffensive } from "./state.js";
import { closeOrder } from "./tasks.js";
import { retirePeaceMissions } from "./peaceMissions.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";

const live = order => order.state === "standing" || order.state === "under-way";
const offensive = order => order.kind === "attack" || order.kind === "take";
const list = value => Array.isArray(value) ? value : [];

// Peace can be signed between turns, when there is no running battle to
// receive setWars. A treaty also remembers a side that left a coalition.
export const peaceOpponents = (run, before) => {
  const pairs = new Map();
  const add = (a, b, date) => {
    if (!a || !b || a === b || run.warRelations.hostile(a, b)) return;
    if (!pairs.has(a)) pairs.set(a, new Map());
    const set = pairs.get(a);
    if (!set.has(b) || !date || compareGameDates(set.get(b), date) < 0) set.set(b, date);
  };
  const connect = (a, b, date, left) => {
    const leavers = new Set(list(left).map(nameKey));
    const other = list(b).map(nameKey);
    for (const owner of list(a).map(nameKey)) for (const foe of other) {
      if (leavers.size && !leavers.has(owner) && !leavers.has(foe)) continue;
      add(owner, foe, date);
      add(foe, owner, date);
    }
  };
  if (before) {
    for (const war of before.fought) connect(war.sideA, war.sideB, "");
  } else {
    for (const war of list(run.wars)) {
      if (war.status === "ended" || war.status === "ceasefire") {
        connect(war.sideA, war.sideB, war.endedDate || war.lastUpdatedDate || "");
      }
    }
    for (const treaty of list(run.input.peaceTreaties)) {
      connect(treaty.sides?.[0], treaty.sides?.[1], treaty.date, treaty.left);
    }
  }
  return pairs;
};

const concerned = (run, names, order, issued) => {
  const matches = name => {
    const key = nameKey(name);
    return names.has(key) && (!issued || !names.get(key) || compareGameDates(issued, names.get(key)) <= 0);
  };
  const regionOf = (i, point) => {
    if (!(i >= 0)) return false;
    const holders = [run.holders.holder(i), run.holders.land(i)];
    if (point) holders.push(run.ground.holderAt(...point, i));
    if (holders.some(name => run.warRelations.hostile(order.owner, name))) return false;
    return holders.some(matches) || matches(run.holders.sovereign(i));
  };
  const at = point => {
    if (!Array.isArray(point)) return false;
    const i = run.atlas.regionAt(...point);
    return regionOf(i, point);
  };
  if (order.target) return matches(order.target);
  return (order.shape === "border" && matches(order.shapeAt))
    || list(order.against).some(matches) || list(order.regions).some(id => regionOf(run.atlas.indexOf.get(id)))
    || at(order.to) || list(order.path).some(at) || list(order.via).some(at)
    || Object.values(order.slots ?? {}).some(at) || Object.values(order.arrows ?? {}).some(path => path.some(at));
};

// A wartime march to a position abroad may still be set to 'defend'.
// When every destination belonged to the former enemy and has become
// inaccessible, keeping the old order sends them at a closed border
// every day. Never cancel a return route, a mixed order or agreed access.
const closedByTreaty = (run, order, names, issued) => {
  if (order.kind !== "move" || order.trespass || !order.troops.length) return false;
  return order.troops.every(t => {
    const point = order.slots?.[t.id] ?? order.to;
    if (!point || t.orderId !== order.id) return false;
    const region = run.atlas.regionAt(...point);
    if (region < 0) return false;
    const holder = run.ground.holderAt(...point, region) || run.holders.holder(region);
    const key = nameKey(holder);
    return names.has(key) && (!issued || !names.get(key) || compareGameDates(issued, names.get(key)) <= 0)
      && !run.warRelations.mayEnter(order.owner, holder);
  });
};

// Clear only the old offensive orders. A later explicit incursion, other
// wars, orders to hold the line and the route home all remain in force.
export const standDownAfterWar = (run, before) => {
  const pairs = peaceOpponents(run, before);
  if (!pairs.size) return;
  const empty = new Map();
  const ended = owner => pairs.get(nameKey(owner)) ?? empty;
  const manual = leftAlone(run.input.players, run.input.advised, "land");
  const orders = new Map(run.orders.filter(live).map(order => [order.id, order]));
  for (const order of orders.values()) {
    const names = ended(order.owner);
    if (!names.size) continue;
    // A formation's stance can be changed independently of its order. An
    // old front still set to attack was reopening the conflict every morning
    // from the far side of the border, pinning both armies after peace.
    // Keep its defensive line and stations, only retiring that stale stance.
    const defensive = ["hold", "dig", "man"].includes(order.kind);
    const issued = before ? "" : order.issued;
    const pressing = (defensive || order.kind === "move") &&
      order.troops.some(t => t.orderId === order.id && pressingModes([t.mode]));
    if (offensive(order) || pressing) {
      if (!concerned(run, names, order, issued)) continue;
    } else if (!closedByTreaty(run, order, names, issued)) continue;
    for (const t of order.troops) if (t.orderId === order.id && pressingModes([t.mode])) t.mode = "defend";
    if (!defensive) closeOrder(run, order, "stopped", ORDER_REASON_TEXTS.warOver);
    run.wake(order.owner);
  }
  for (const t of run.troops) {
    if (t.gone || !pressingModes([t.mode])) continue;
    const names = pairs.get(t.key);
    if (!names) continue;
    const order = orders.get(t.orderId);
    if (order && order.kind !== "withdraw") continue;
    // Older saves can have unattached formations still pressing a staff
    // counterattack. Include a player's delegated army, while preserving
    // fresh manual stances and formations still fighting on another front.
    const orphan = !order && !manual.has(t.key) && run.staffs.has(t.key) && !run.warRelations.atWar(t.owner);
    const onTheirs = before && t.region >= 0 && [run.ground.holderAt(t.lng, t.lat, t.region),
      run.holders.holder(t.region), run.holders.land(t.region)].some(name => names.has(nameKey(name)));
    if (order || orphan || onTheirs) {
      t.mode = "defend";
      run.wake(t.owner);
    }
  }
  retirePeaceMissions(run, ended);
};

// An automatic counterattack needs a current enemy. Read real incursions
// first so that a country can still defend itself between declared wars.
export const finishStaffAttacks = run => {
  for (const order of run.orders) {
    if (!isStaffOffensive(order) || !live(order) || run.relations.fights(order.owner)) continue;
    closeOrder(run, order, "stopped", ORDER_REASON_TEXTS.warOver);
    run.wake(order.owner);
  }
};
