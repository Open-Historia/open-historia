/*! Open Historia — muster destinations and first orders. AGPL-3.0-or-later. */
import { armyCommand, inheritOrders, isBorderAdvance, marches, supersedeCommand } from "./armyCommand.js";
import { nameKey } from "./parties.js";

export const samePosting = (callup, destination, near) => (callup.destination ?? "") === (destination || "") &&
  callup.near?.[0] === near?.[0] && callup.near?.[1] === near?.[1];

const free = f => !f.order && !f.gone && !f.pocket && !f.beach && f.state === "ready" && marches(f);
const standing = order => !order.closed && ["standing", "under-way"].includes(order.state);
const reserved = forces => new Set([...(forces.drops ?? []), ...(forces.parts ?? [])]
  .flatMap(p => [...(p.units ?? []), ...(p.when?.units ?? [])]));

// Choosing a receiver after the call-up also collects new drafts still
// waiting for their first assignment. A deliberate reserve never opts in.
export function receiveDrafts(forces, army, context) {
  const key = nameKey(army.owner), busy = reserved(forces);
  const picked = new Set();
  const formations = forces.formations.map(f => {
    if (!f.awaiting || f.army || !free(f) || busy.has(f.id) || nameKey(f.owner) !== key) return f;
    picked.add(f.id);
    const { awaiting: _awaiting, ...rest } = f;
    return { ...rest, army: army.id };
  });
  if (!picked.size) return forces;
  const next = { ...forces, formations };
  inheritOrders(forces, next, picked, context);
  return next;
}

// A whole army can be selected even though only its reachable divisions
// receive arrows. Remember the selection, without moving excluded units.
export function commandSelection(result, selection) {
  const { order, forces } = result;
  const sent = new Set(order.units), selected = new Set(selection);
  const included = new Set(order.commands), partial = new Set();
  for (const f of forces.formations) {
    if (!f.army || f.owner !== order.owner || !marches(f)) continue;
    if (sent.has(f.id)) included.add(f.army);
    else if (!selected.has(f.id)) partial.add(f.army);
  }
  const commands = [...included].filter(id => !partial.has(id));
  const current = { ...order, commands, frontSelection: true };
  const orders = forces.orders.map(o => o.id === order.id ? current : supersedeCommand(o, current));
  return { order: current, orders };
}

// Older saves lost the army link when a border deployment split into a
// holding line and a later push or repositioning. Recover only the same
// front, with an overlapping majority and no competing orders. A modern
// partial selection must never become an army order this way.
function splitFront(forces, army) {
  const members = forces.formations.filter(f => f.army === army.id && f.owner === army.owner && marches(f));
  const active = new Set(members.map(f => f.order).filter(Boolean));
  if (active.size !== 2) return null;
  const [line, push] = forces.orders.filter(o => active.has(o.id));
  if (!line || !push || line.kind !== "hold" || !push.issued || !line.issued || line.issued > push.issued ||
      (push.kind !== "hold" && !isBorderAdvance(push)) || !push.shapeAt || line.shapeAt !== push.shapeAt ||
      [line, push].some(o => o.frontSelection || !standing(o) || o.owner !== army.owner ||
        o.by !== "player" || o.shape !== "border" || !o.slots || o.trespass || o.operation || o.army)) return null;
  const body = members.filter(f => f.order === push.id);
  const served = members.filter(f => f.order || f.mode !== "station");
  if (body.length < 2 || body.length <= served.length / 2) return null;
  const prior = new Set(line.units);
  if (!body.every(f => prior.has(f.id) && push.slots[f.id])) return null;
  return { line, push };
}

export function recoverFront(forces, army, atWar) {
  if (!army.reinforce || !forces.orders.some(o => o.owner === army.owner && o.kind === "hold" && o.shape === "border" &&
      o.by === "player" && !o.frontSelection && standing(o)) || armyCommand(forces, army)) return forces;
  const pair = splitFront(forces, army);
  if (!pair) return forces;
  const { line, push } = pair;
  if ((isBorderAdvance(push) && !atWar(push.shapeAt, true)) ||
      push.against?.some(country => !atWar(country, true))) return forces;
  const command = { ...push, commands: [...(push.commands ?? []), army.id], frontSelection: true };
  const orders = forces.orders.map(o => o === push ? command : supersedeCommand(o, command));
  const next = { ...forces, orders };
  // Older saves have no "awaiting" marker. Only pick unattended recruits
  // already received by this army *after* the front order. Formation and
  // order numbers share a counter. Never take unrelated loose divisions.
  const after = /^o(\d+)$/.exec(line.id)?.[1];
  if (!after) return next;
  const busy = reserved(forces);
  const picked = new Set(forces.formations.filter(f => f.army === army.id && f.owner === army.owner &&
    f.mode === "station" && !f.name && free(f) && !busy.has(f.id) &&
    Number(/^f(\d+)$/.exec(f.id)?.[1]) > Number(after)).map(f => f.id));
  if (picked.size) inheritOrders({ ...forces, orders }, next, picked, { atWar, resume: true });
  return next;
}

// An explicit rally also covers older saves without recruitment history.
// The same check supplies the count, the preview and the committed order.
export function deploymentOf(forces, army, atWar) {
  if (!forces || !army) return null;
  const command = armyCommand(forces, army);
  const order = command?.order;
  if (!order || order.trespass || order.against?.some(country => !atWar?.(country, true))) return null;
  if ((isBorderAdvance(order) || order.kind === "take" || order.kind === "attack") &&
      !atWar?.(order.target || order.shapeAt, true)) return null;
  const busy = reserved(forces);
  const idle = forces.formations.filter(f => f.army === army.id && f.owner === army.owner &&
    free(f) && !busy.has(f.id)).map(f => f.id);
  return { order, idle };
}

export function rallyIdle(forces, army, sent, context) {
  const available = deploymentOf(forces, army, context.atWar);
  if (!available || available.order.id !== sent.order || !sent.units.length) return null;
  const idle = new Set(available.idle);
  if (sent.units.some(id => !idle.has(id))) return null;
  const next = { ...forces };
  const joined = new Set(sent.units);
  inheritOrders(forces, next, joined, { ...context, resume: true });
  if (next.formations.some(f => joined.has(f.id) && f.order !== sent.order)) return null;
  return next;
}
