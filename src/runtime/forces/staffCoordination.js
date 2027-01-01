/*! Open Historia — cooperation between standing orders. AGPL-3.0-or-later. */
import { ATTACK_STOP, CONTACT_KM, DETOUR_SHARE_MOST, LINK_KM, LINE_GAP, SUPPORT_ODDS, TAKE_KM } from "./constants.js";
import { attackOf } from "./combat.js";
import { kmBetween } from "./globe.js";
import { ORDER_NOTE_TEXTS, orderWords } from "./orderWords.js";

// One column cannot see what another has already committed. Coordinate
// only the spare part of their existing attack. Each detachment remains
// under its original order, with the same march limits and way back as a
// local detour. Never turn a garrison or a player's order into an attack.
const at = troop => [troop.lng, troop.lat];
const nearCut = troop => troop.cornered || troop.exposed;
const urgent = troop => troop.cornered === "pocket" ? 2 : troop.cornered ? 1 : 0;
const fit = troop => !troop.gone && !troop.out && troop.region >= 0 && !troop.idle
  && !troop.drive && !troop.detour && !troop.pinned && !troop.fought && !nearCut(troop)
  && troop.kind !== "garrison" && troop.task?.kind !== "back" && !troop.task?.prey
  && troop.strength >= ATTACK_STOP && troop.stock > 0 && troop.tired < 0.8;
const active = troop => !troop.gone && !troop.out && troop.region >= 0;
const MAX_GROUPS = 8;
const MAX_SENT = 8;

// The tactical picture is rebuilt after supply and today's orders.
// A single platoon isolated last week is not a permanent objective.
export function coordinateOrders(run, staff, tools) {
  if (!staff) return;
  const { played, waiting } = staff;
  const { atlas, era, relations } = run;
  const { measure } = atlas;
  const { budget, corridor, offWay, crossingHeld, crossingOf, isIntent, note, placeName, resistanceAt,
    ringOf, troopsNear, walkable, wayOf } = tools;
  const distance = (one, other) => kmBetween(one[0], one[1], other[0], other[1], measure);
  const threatened = run.troops.filter(troop => active(troop) && nearCut(troop));
  if (!threatened.length) return;
  const groups = new Map();
  for (const order of run.orders) {
    if (order.by !== "staff" || !isIntent(order) || waiting.has(order.id)) continue;
    for (const troop of order.troops) {
      if (!active(troop) || played.has(troop.key) || troop.orderId !== order.id
          || (troop.mode !== "conquer" && troop.mode !== "attack")) continue;
      let group = groups.get(troop.key);
      if (!group) {
        const foes = new Set(relations.enemiesOf(troop.owner));
        if (!foes.size) continue;
        group = { owner: troop.owner, key: troop.key, foes, orders: new Map(), committed: [], crossings: [], spare: new Map() };
        groups.set(troop.key, group);
      }
      group.orders.set(troop.id, order);
      if (troop.detour) {
        group.committed.push(troop);
        if (troop.detour.middle) group.crossings.push(troop.detour.middle);
      } else if (fit(troop)) group.spare.set(troop.id, troop);
    }
  }
  if (!groups.size) return;
  const link = LINK_KM[era], contact = CONTACT_KM[era];
  // Each headquarters acts on the same positions, without reading its
  // opponents' orders. Fresh danger to its own forces takes precedence.
  for (const key of [...groups.keys()].sort()) {
    const { owner, foes, orders, committed, crossings, spare } = groups.get(key);
    if (!spare.size || orders.size < 2) continue;
    let left = Math.min(MAX_SENT, Math.ceil(orders.size * DETOUR_SHARE_MOST) - committed.length);
    if (left <= 0) continue;
    const probe = { owner, task: { kind: "hunt", trespass: false } };
    const away = new Set(committed.map(troop => troop.id));
    const clusters = [];
    const candidates = threatened.filter(troop => troop.key === key || foes.has(troop.key))
      .sort((a, b) => Number(b.key === key) - Number(a.key === key)
        || urgent(b) - urgent(a) || b.pocket - a.pocket || a.at - b.at);
    for (const anchor of candidates) {
      if (left < 1 || clusters.length >= MAX_GROUPS) break;
      const centre = at(anchor), relief = anchor.key === key;
      if (clusters.some(other => other.key === anchor.key && distance(at(other), centre) < link / 2)) continue;
      const near = troopsNear(run, ...centre, budget);
      const ready = near.filter(troop => spare.has(troop.id) && !away.has(troop.id));
      if (!ready.length) continue;
      clusters.push(anchor);
      const where = placeName(run, ...centre);
      const rank = (troop, goal) => distance(at(troop), goal) / Math.max(0.1, attackOf(troop));
      const choose = (goal, eligible) => ready
        .filter(troop => !away.has(troop.id) && eligible(troop)
          && offWay(measure, wayOf(troop), goal) <= corridor && distance(at(troop), goal) <= budget)
        .sort((a, b) => rank(a, goal) - rank(b, goal) || a.at - b.at);
      const send = (troop, detour, words) => {
        const order = orders.get(troop.id);
        troop.detour = { order: order.id, day: run.day, km: 0, way: wayOf(troop), passing: {},
          focus: anchor, ...detour };
        note(run, order, orderWords(ORDER_NOTE_TEXTS[words], { owner: anchor.owner, place: where }));
        away.add(troop.id);
        left--;
      };

      // An open pocket is an opportunity only if a column can cross the
      // whole gap. Two different orders can meet there. Do not send both
      // columns to the same bank, or detach more troops to a crossing
      // already covered by another order.
      if (!relief && anchor.cornered !== "pocket") {
        const ring = ringOf(run, owner, centre);
        if (!ring) continue;
        for (const gap of ring.gaps) {
          if (left < 1 || gap.km > budget * 2) continue;
          const { from, to, middle, km } = crossingOf(run, owner, gap);
          const crossing = [from, to];
          if (crossings.some(tried => distance(tried, middle) <= TAKE_KM[era] * LINE_GAP)
              || !walkable(run, probe, from, to) || crossingHeld(run, owner, crossing)) continue;
          const paths = [];
          for (const [start, end] of [[from, to], [to, from]]) {
            const first = choose(start, troop => troop.mode === "conquer" && distance(at(troop), start) <= distance(at(troop), end)
              && distance(at(troop), start) + km / 2 <= budget)
              .find(troop => walkable(run, probe, at(troop), start));
            if (first) paths.push({ first, start, end });
          }
          if (!paths.length) continue;
          const both = paths.length === 2 && left >= 2 && paths[0].first !== paths[1].first && km > TAKE_KM[era] * LINE_GAP;
          const picked = both ? paths : paths.filter(path => distance(at(path.first), path.start) + km <= budget)
            .sort((a, b) => rank(a.first, a.start) - rank(b.first, b.start)).slice(0, 1);
          if (!picked.length) continue;
          const guard = near.find(troop => foes.has(troop.key) && distance(at(troop), middle) <= contact);
          if (guard && picked.reduce((sum, path) => sum + attackOf(path.first), 0) < resistanceAt(run, owner, guard)) continue;
          for (const { first, start, end } of picked) {
            const goal = both ? middle : end;
            send(first, { kind: "ring", places: [start, goal], end: goal, middle, crossing },
              where ? "ringRound" : "ringOnWay");
          }
          crossings.push(middle);
        }
        continue;
      }

      // A trapped group can be helped from another sector. A closed
      // opposing pocket gets a limited commitment, leaving the rest of
      // the front in motion. Choose by actual resistance, not headcount.
      const prey = relief ? near.filter(troop => foes.has(troop.key)
        && distance(centre, at(troop)) <= link && !troop.out)
        .sort((a, b) => distance(centre, at(a)) - distance(centre, at(b)) || a.at - b.at)[0] : anchor;
      if (!prey) continue;
      const goal = at(prey);
      const need = SUPPORT_ODDS * resistanceAt(run, owner, prey);
      let have = 0;
      for (const other of near) {
        if (other.key === key && active(other) && (other.task?.prey === prey || other.detour?.prey === prey
          || other.fought && distance(at(other), goal) <= contact)) have += attackOf(other);
      }
      if (have >= need) continue;
      const sent = [];
      for (const troop of choose(goal, troop => offWay(measure, wayOf(troop), goal) <= corridor - contact)) {
        if (sent.length >= Math.min(left, 4)) break;
        if (!walkable(run, probe, at(troop), goal)) continue;
        sent.push(troop);
        have += attackOf(troop);
        if (have >= need) break;
      }
      if (have < need) continue;
      const words = relief ? (where ? "aidOwnNear" : "aidOwnOnWay") : (where ? "pressedNear" : "pressedOnWay");
      for (const troop of sent) send(troop, { kind: "aid", prey }, words);
    }
  }
}
