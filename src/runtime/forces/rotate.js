/*! Open Historia — rotate exhausted forces out of staff offensives. AGPL-3.0-or-later. */
import { ATTACK_STOP, LINK_KM } from "./constants.js";
import { enlistUnder } from "./armyCommand.js";
import { kmBetween } from "./globe.js";

// Rests or handovers happen in the field. Nobody teleports, fills a
// strength bar for free, or draws personnel outside the replacement ledger.
// The commander can borrow a reserve, never a pending deployment, personal
// instruction, fortified position or division pinned down in a fight.
export function rotateColumns(run, played, orders, waiting) {
  const commands = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.out || troop.region < 0 || played.has(troop.key) || troop.cornered ||
        troop.held || troop.pinned || troop.fought || troop.detour || troop.drive || troop.flight ||
        troop.kind === "garrison" || !run.relations.atWar(troop.owner)) continue;
    const order = orders.get(troop.orderId);
    if (order && (order.by !== "staff" || order.operation || order.trespass || waiting.has(order.id))) continue;
    const spent = order && (order.kind === "take" || order.kind === "attack") &&
      (troop.strength < ATTACK_STOP || troop.tired >= 0.94);
    const fresh = (!order || order.kind === "dig" && !order.to && !order.slots && !order.path)
      && !troop.lineLevel && troop.strength >= 82 && troop.tired < 0.42 && troop.stock > 0;
    if (!(spent || fresh) || !(troop.feed > 0)) continue;
    if (!run.relations.together(troop.owner, run.ground.holderAt(troop.lng, troop.lat, troop.region))) continue;
    if (!commands.has(troop.key)) commands.set(troop.key, { owner: troop.owner, tired: [], ready: new Set() });
    const body = commands.get(troop.key);
    if (spent) body.tired.push(troop);
    else body.ready.add(troop);
  }
  for (const key of [...commands.keys()].sort()) {
    const { owner, tired, ready } = commands.get(key);
    if (!tired.length) continue;
    const rest = [];
    let relieved = 0;
    const touched = new Set();
    tired.sort((a, b) => a.strength - b.strength || b.tired - a.tired || a.at - b.at);
    for (const troop of tired) {
      const current = orders.get(troop.orderId);
      // A fighting formation that can still press on rests only if
      // relieved. Understrength troops can no longer attack in any case.
      let nearest = null, least = LINK_KM[run.era];
      for (const next of ready) {
        if (current.army && next.army !== current.army) continue;
        const km = kmBetween(troop.lng, troop.lat, next.lng, next.lat, run.atlas.measure);
        if (km > least) continue;
        if (troop.region !== next.region && run.atlas.linkOf(troop.region, next.region)?.kind !== "land") continue;
        nearest = next;
        least = km;
      }
      const mode = nearest && enlistUnder(current, current.troops, nearest, foe => foe
        ? run.relations.hostile(owner, foe) : run.relations.atWar(owner));
      if (mode) {
        const previous = orders.get(nearest.orderId);
        if (previous) {
          previous.troops = previous.troops.filter(member => member !== nearest);
          touched.add(previous);
        }
        nearest.orderId = current.id;
        nearest.mode = mode;
        nearest.stand = current.stand;
        nearest.route = null;
        nearest.sweepGoal = null;
        delete nearest.awaiting;
        current.troops.push(nearest);
        ready.delete(nearest);
        relieved++;
      }
      if (!mode && troop.strength >= ATTACK_STOP) continue;
      touched.add(current);
      rest.push(troop.id);
    }
    if (!rest.length) continue;
    // Reuse a plain reserve order. Repeated handovers should not fill
    // the war room with one new hold for each day of the campaign.
    let order = [...orders.values()].find(record => record.owner === owner && record.by === "staff"
      && record.kind === "dig" && !record.to && !record.path && !record.slots && !record.army
      && !record.shape && !record.operation && !waiting.has(record.id) && !record.closed);
    if (order) {
      const ids = new Set(rest);
      run.setMode(owner, rest, "defend");
      for (const troop of tired) {
        if (!ids.has(troop.id)) continue;
        troop.orderId = order.id;
        troop.route = null;
        troop.sweepGoal = null;
        troop.stand = order.stand;
        order.troops.push(troop);
      }
      touched.add(order);
    } else order = run.give({ owner, by: "staff", kind: "dig", units: rest });
    if (order) {
      for (const changed of touched) {
        changed.troops = changed.troops.filter(troop => troop.orderId === changed.id);
        if (changed.troops.length) changed.units = changed.troops.map(troop => troop.id);
      }
      orders.set(order.id, order);
      waiting.add(order.id);
      run.say({ k: "rotation", owner, count: rest.length, relieved });
    }
  }
}
