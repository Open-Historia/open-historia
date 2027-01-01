/*! Open Historia — orders followed by reinforcements. AGPL-3.0-or-later. */
import { FORMATIONS_PER_OWNER_MOST, MARCH_KM } from "./constants.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";

export const MODES = Object.freeze(["ease", "station", "defend", "attack", "conquer"]);
export const modeOf = (formation) => (MODES.includes(formation?.mode) ? formation.mode : "ease");
// The mode an order of a kind puts a formation in, from the one it is in.
export const modeForOrder = (kind, mode) => {
  if (kind === "withdraw" && (mode === "attack" || mode === "conquer")) return "defend";
  if (kind === "take") return "conquer";
  if (kind === "attack") return mode === "conquer" ? "conquer" : "attack";
  if (kind === "hold" || kind === "dig" || kind === "man") return mode === "station" ? "station" : "defend";
  return mode;
};
// Whether a formation in a mode can stay under an order of a kind (one whose mode is changed leaves an order it no longer fits).
export const modeFitsOrder = (mode, kind) => {
  if (kind === "take") return mode === "conquer";
  if (kind === "attack") return mode === "attack" || mode === "conquer";
  return true;
};
// The country order and a hand-drawn route share the same checks for
// hostilities, peace and release. A regular regional take stays local.
export const isCountryOffensive = order => order?.by === "player" && order.kind === "take" &&
  order.shape === "border" && !!order.shapeAt && order.target === order.shapeAt;
export const isBorderAdvance = order => isCountryOffensive(order) || (order?.by === "player" && order.kind === "move"
  && order.shape === "border" && Boolean(order.shapeAt && order.arrows));

// What cannot move is given no order to: whether formations of a kind march at all (a garrison does not: MARCH_KM; a
// troop type's speed is a share of its base kind's pace, so one based on a garrison does not either), and whether an
// order sends those under it anywhere (all do but a hold or a dig given no place, which stand where they are). One
// rule, wherever an order is given (withOrder, run.js give): a formation that does not march is left out of an order
// that sends it anywhere, and an order left with none is not given.
export const marches = (formation) => (MARCH_KM[formation?.kind] ?? MARCH_KM.infantry).some((km) => km > 0);
export const sendsAway = (order) => !((order?.kind === "hold" || order?.kind === "dig") && !order.to && !order.path && !order.slots);

// The map usually sends a set of unit IDs, even if an entire army was
// selected. Remember its scope at issue time. Losing or detaching another
// unit later must never promote a personal instruction to an army command.
const usable = order => (order.by === "player" || order.by === "general") && !order.operation;
const follows = (f, order) => (f.orderId ?? f.order) === order.id;
const mobile = (f, order) => !sendsAway(order) || marches(f);
const open = order => !order.closed && (order.state === "standing" || order.state === "under-way");
const same = (left, right) => nameKey(left) === nameKey(right);
const commandScope = order => order.commands ?? (order.army ? [order.army] : []);
export function markArmyCommand(order, formations) {
  if (!usable(order)) return;
  const units = new Set(order.units);
  const scope = new Set(), partial = new Set();
  for (const f of formations) {
    if (!f.army || f.gone || !same(f.owner, order.owner) || !mobile(f, order)) continue;
    (units.has(f.id) ? scope : partial).add(f.army);
  }
  order.commands = [...scope].filter(id => !partial.has(id));
}

// A garrison may still hold its post when everyone else has marched
// away. Cancelling that march must not revive the old army-wide hold.
export function supersedeCommand(previous, next) {
  if (!next.commands?.length || !open(previous)) return previous;
  const scope = commandScope(previous);
  if (!scope.some(id => next.commands.includes(id))) return previous;
  return { ...previous, commands: scope.filter(id => !next.commands.includes(id)) };
}

// Legacy saves know an explicitly named army, or have a single order
// shared by the entire formation. Never use a division as a tie breaker.
export function armyCommand(forces, army) {
  const members = forces.formations.filter(f => !f.gone && f.army === army.id && same(f.owner, army.owner));
  if (!members.length) return null;
  for (let i = forces.orders.length - 1; i >= 0; i--) {
    const order = forces.orders[i];
    if (!open(order) || !usable(order) || !same(order.owner, army.owner)) continue;
    if (!commandScope(order).includes(army.id)) {
      if (order.army || order.commands || members.length < 2 ||
          !members.every(f => !mobile(f, order) || follows(f, order))) continue;
    }
    const units = new Set(order.units);
    const body = members.filter(f => follows(f, order) && units.has(f.id));
    if (body.length) return { order, body };
  }
  return null;
}

// A new army has no history. A detachment may keep its shared order when
// reorganised. Mixed assignments and a lone personal order do not qualify.
function detachment(forces, picked, army) {
  const body = forces.formations.filter(f => picked.has(f.id) && same(f.owner, army.owner) && f.order);
  if (!body.length || !body.every(f => f.order === body[0].order)) return null;
  const order = forces.orders.find(o => o.id === body[0].order && same(o.owner, army.owner));
  if (!order || !open(order) || !usable(order) || !body.every(f => order.units.includes(f.id))) return null;
  const wasArmy = body.every(f => f.army && commandScope(order).includes(f.army));
  return wasArmy || (body.length >= 2 && body.length === order.units.length) ? { order, body } : null;
}

// Reuse the approved destinations on a drawn front. Balance the new units
// across the existing posts without relocating a single incumbent. A new
// march starts at its own position with none of the bends already passed.
function postFor(order, body, f) {
  const counts = new Map(), posts = new Map();
  for (const member of body) {
    const slot = order.slots[member.id];
    if (!slot) continue;
    const key = slot.join(",");
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!posts.has(key)) posts.set(key, member.id);
  }
  let best = "", fewest = Infinity, distance = Infinity;
  for (const [key, id] of posts) {
    const [lng, lat] = order.slots[id];
    const km = kmBetween(f.lng, f.lat, lng, lat);
    const count = counts.get(key);
    if (count < fewest || (count === fewest && km < distance)) {
      best = id;
      fewest = count;
      distance = km;
    }
  }
  return best;
}

// Both the immutable roster edit and the daily run work on a private copy
// of the approved order. Never use a staff manoeuvre, a pending transport,
// or permission to trespass as authority for a new offensive march.
export function enlistUnder(order, body, f, atWar) {
  if (!mobile(f, order) || order.trespass || f.gone || f.pocket || f.beach ||
      !["ready", "moving"].includes(f.state) || (order.units.length >= FORMATIONS_PER_OWNER_MOST && !order.units.includes(f.id))) return null;
  if (order.against?.some(country => !atWar?.(country, true))) return null;
  const front = isBorderAdvance(order) && order.kind === "move";
  if (front || order.kind === "take" || order.kind === "attack") {
    const foe = front ? order.shapeAt : order.target;
    if (!atWar?.(foe, true)) return null;
  }
  const previous = modeOf(f);
  // Cancelling a take order can leave a loose troop in conquer mode.
  // Never bring that stance along on an ordinary march.
  const leavingAttack = (f.order || order.kind === "move") && (previous === "attack" || previous === "conquer");
  let mode = modeForOrder(order.kind, leavingAttack ? "defend" : previous);
  if (order.slots) {
    const post = postFor(order, body, f);
    if (!post) return null;
    order.slots = { ...order.slots, [f.id]: order.slots[post] };
    const arrow = order.arrows?.[post];
    if (arrow) order.arrows = { ...order.arrows, [f.id]: [[f.lng, f.lat], ...arrow.slice(1)] };
    else if (order.arrows?.[f.id]) {
      order.arrows = { ...order.arrows };
      delete order.arrows[f.id];
    }
    if (front) {
      // The player can change the stance after drawing the arrows.
      const stance = modeOf(body.find(member => member.id === post));
      mode = arrow && (stance === "conquer" || stance === "attack") ? stance : "defend";
    }
  }
  if (!order.units.includes(f.id)) order.units = [...order.units, f.id];
  for (const field of ["passed", "lanes"]) {
    if (!Object.hasOwn(order[field] ?? {}, f.id)) continue;
    order[field] = { ...order[field] };
    delete order[field][f.id];
  }
  return mode;
}

// Membership and orders change atomically. Read authority from the previous
// roster, so removing the last incumbent in one edit still has a clear result.
export function inheritOrders(before, next, picked, { date = "", atWar = null, resume = false } = {}) {
  const armies = new Map(next.armies.map(a => [a.id, a]));
  const previous = new Map(before.formations.map(f => [f.id, f]));
  const existing = new Map(before.armies.map(a => [a.id, a]));
  const commands = new Map();
  const updated = new Map(), replaced = new Map();
  const reserved = new Set([...(before.drops ?? []), ...(before.parts ?? [])]
    .flatMap(p => [...(p.units ?? []), ...(p.when?.units ?? [])]));
  const find = id => {
    if (!commands.has(id)) commands.set(id, existing.has(id)
      ? armyCommand(before, existing.get(id)) : detachment(before, picked, armies.get(id)));
    return commands.get(id);
  };
  next.formations = next.formations.map(f => {
    if (!picked.has(f.id) || !f.army || !same(armies.get(f.army)?.owner, f.owner)) return f;
    const old = previous.get(f.id);
    if (old?.army === f.army && (!resume || f.order)) return f;
    const command = find(f.army);
    if (!command) return f;
    const { order, body } = command;
    const fresh = updated.get(order.id) ?? { ...order };
    if (!existing.has(f.army) && !fresh.commands?.includes(f.army)) {
      fresh.commands = [...commandScope(fresh), f.army];
      updated.set(order.id, fresh);
    }
    if (f.order === order.id || reserved.has(f.id)) return f;
    // Keep an individual assignment. Only a command of the previous army
    // can be superseded by a command of the new one.
    if (f.order && (!old?.army || !existing.has(old.army) || find(old.army)?.order.id !== f.order)) return f;
    const mode = enlistUnder(fresh, body, f, atWar);
    if (!mode) return f;
    updated.set(order.id, fresh);
    if (f.order) {
      if (!replaced.has(f.order)) replaced.set(f.order, new Set());
      replaced.get(f.order).add(f.id);
    }
    const { stalled: _stalled, heldByEnemy: _held, mode: _mode, ...rest } = f;
    const joined = { ...rest, order: order.id, ...(mode !== "ease" && { mode }) };
    body.push(joined);
    return joined;
  });
  if (!updated.size) return;
  const followed = new Set(next.formations.map(f => f.order));
  next.orders = next.orders.map(order => {
    const left = replaced.get(order.id);
    if (!left) return updated.get(order.id) ?? order;
    if (!followed.has(order.id)) return { ...order, state: "stopped", reason: ORDER_REASON_TEXTS.superseded, closed: date };
    // A click on the old, still active order must not select transferred
    // troops or project their previous arrows. A closed order keeps history.
    const trimmed = { ...order, units: order.units.filter(id => !left.has(id)) };
    for (const field of ["arrows", "slots", "lanes", "passed"]) {
      if (!order[field]) continue;
      trimmed[field] = Object.fromEntries(Object.entries(order[field]).filter(([id]) => !left.has(id)));
      if (!Object.keys(trimmed[field]).length) delete trimmed[field];
    }
    return trimmed;
  });
}
