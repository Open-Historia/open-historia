/*! Open Historia — the player's War Room sketches. AGPL-3.0-or-later (see LICENSE). */
import { compareGameDates, isGameDate } from "../../runtime/gameDates.js";

// Record the original selection once, when an order is accepted. Its
// receipt must not change as divisions recover or move the next day.
export const borderReceipt = (review, picked, mine, ground) => {
  const skipped = new Set(picked);
  for (const id of review.units) skipped.delete(id);
  if (!skipped.size) return null;
  const counts = new Map();
  for (const unit of mine) {
    if (!skipped.has(unit.id)) continue;
    const region = ground.atlas.regionAt(unit.lng, unit.lat);
    const host = region < 0 ? "" : ground.holders.holder(region);
    const reason = unit.state === "at-sea" ? "at sea" : unit.state === "falling-back" ? "falling back"
      : unit.state === "cut-off" ? "cut off" : unit.kind === "garrison" ? "Garrison"
      : unit.state === "flying" ? "In the air and at sea"
      : host && host !== unit.owner && host !== review.section.country ? "Other countries" : "no way was found";
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return { total: picked.length, accepted: review.units.length, rows: [...counts] };
};

// Only strokes, choices and the identity of a signed order live here. Rebuild
// the review from the current map and troops. An order lives in the game.
export const blankPlan = (armyId = "", ids = []) => ({
  armyId, ids, count: 0, sectionId: "", front: [], advances: [], objective: [], issued: null,
});

// Picking a different part of an army reuses its sketch, never an old list
// of troops. Signed orders keep the exact units they were given to.
export const planForSelection = (book, armyId, ids) => {
  if (!ids.length) return blankPlan();
  const saved = book.read(armyId);
  if (!saved || (saved.ids.length && !saved.ids.some(id => ids.includes(id)))) return blankPlan(armyId, ids);
  return saved.issued ? saved : { ...saved, ids, count: 0 };
};

export const sameSelection = (ids, picked) => {
  if (ids.length !== picked.length) return false;
  const selected = new Set(ids);
  return picked.every(id => selected.has(id));
};

const text = value => typeof value === "string" && value.length <= 160;
const point = p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const stroke = p => Array.isArray(p) && p.length >= 2 && p.length <= 128 && p.every(point);
const valid = row => row && text(row.armyId) && text(row.sectionId)
  && Array.isArray(row.front) && (row.front.length ? stroke(row.front) : row.sectionId)
  && Array.isArray(row.advances) && row.advances.length <= 64 && row.advances.every(stroke)
  && Array.isArray(row.objective) && (!row.objective.length || (!row.advances.length && stroke(row.objective)))
  && Number.isSafeInteger(row.count) && row.count >= 0
  && Array.isArray(row.ids) && row.ids.length <= 10000 && row.ids.every(id => text(id) && id)
  && (!row.armyId || row.ids.length) && new Set(row.ids).size === row.ids.length
  && (row.previous == null || (row.previous?.issued && !row.previous.previous
    && row.previous.armyId === row.armyId && valid(row.previous)))
  && (row.date == null || isGameDate(row.date))
  && (row.round == null || Number.isSafeInteger(row.round))
  && (row.issued === null || (row.ids.length && text(row.issued?.id) && row.issued.id && text(row.issued.country)
    && text(row.issued.issued) && text(row.issued.shapeAt) && ["border", "line"].includes(row.issued.shape)
    && ["move", "hold", "take"].includes(row.issued.kind)));

// Preserve the other divisions' paths when part of an army is detached.
// The marks use indices in the original selection, so leave a break at a gap.
const without = (sheet, released) => {
  const previous = sheet.previous && without(sheet.previous, released);
  if (previous === sheet.previous && !sheet.ids.some(id => released.has(id))) return sheet;
  const ids = [], onLine = [], breaks = [];
  const starts = new Set(Array.isArray(sheet.issued?.onLine) ? sheet.issued.onLine : []);
  const gaps = new Set(Array.isArray(sheet.issued?.breaks) ? sheet.issued.breaks : []);
  let gap = false;
  for (const [i, id] of sheet.ids.entries()) {
    if (released.has(id)) { gap = true; continue; }
    if (starts.has(i)) onLine.push(ids.length);
    if (ids.length && (gap || gaps.has(i))) breaks.push(ids.length);
    ids.push(id);
    gap = false;
  }
  if (!ids.length && sheet.ids.length) return previous;
  const issued = sheet.issued && { ...sheet.issued, onLine, breaks };
  return { ...sheet, ids, issued, previous };
};

// One sheet per army, including one for an ungrouped selection. A bounded
// in-memory copy still works when browser storage is disabled or full.
export const borderBook = ({ campaign, player, game, storage }) => {
  const key = campaign && player && !game?.humanCountries?.length
    ? "oh.fronts.v1." + JSON.stringify([campaign, player, game?.startDate || ""]) : "";
  let sheets = [];
  if (key) {
    try {
      storage ??= globalThis.localStorage;
      const saved = JSON.parse(storage?.getItem(key) || "[]");
      if (Array.isArray(saved)) sheets = saved.map(row => ({ objective: [], ...row })).filter(row => valid(row)
        && !(row.date && game?.gameDate && compareGameDates(row.date, game.gameDate) > 0)
        && !(row.round > game?.round)).slice(0, 40);
    } catch { /* A missing or unreadable local notebook starts empty. */ }
  }
  const save = () => {
    if (!key) return;
    try {
      if (sheets.length) storage?.setItem(key, JSON.stringify(sheets));
      else storage?.removeItem(key);
    } catch { /* Keep the sketch in the room. */ }
  };
  return {
    read: army => army === undefined ? sheets[0] : sheets.find(row => row.armyId === army),
    release(ids) {
      const released = new Set(ids);
      sheets = sheets.map(row => without(row, released)).filter(Boolean);
      save();
    },
    write(army, draft, current) {
      if (draft && (draft.armyId !== army || !valid(draft))) return;
      sheets = sheets.filter(row => row.armyId !== army);
      if (draft) {
        sheets.unshift({ ...draft, date: current?.gameDate, round: current?.round });
        sheets.length = Math.min(sheets.length, 40);
      }
      save();
    },
  };
};

export const validSelection = (draft, mine) => {
  if (!draft.ids.length) return !draft.armyId;
  const units = new Map(mine.map(unit => [unit.id, unit.army]));
  return draft.ids.every(id => units.has(id) && (!draft.armyId || units.get(id) === draft.armyId));
};

// Never revive a completed order or attach to a reused number after a rewind.
// A unit transferred to a different order no longer contributes a pin.
export const issuedOrder = (draft, orders) => {
  const mark = draft.issued;
  if (!mark) return null;
  const order = orders.find(item => item.id === mark.id);
  if (!order || order.issued !== mark.issued || order.shape !== mark.shape || order.kind !== mark.kind ||
      order.shapeAt !== mark.shapeAt || !["standing", "under-way"].includes(order.state) || !order.ids?.length) return null;
  const known = new Set(draft.ids);
  // Newly assigned divisions can inherit a live order. Keep the plan
  // attached as long as part of the issued selection still follows it.
  return order.ids.some(id => known.has(id)) ? order : null;
};

// Save only indices into the signed selection, never a second copy of an order.
// An automatic border can change as the map changes. Its disconnected stretches must
// stay separate, even after the original neighbour has lost that part of its border.
const breaksOf = (ids, stations, section) => {
  if (section?.manual) return [];
  const group = new Map();
  section?.lines?.forEach((line, i) => line.forEach(at => group.set(at.join(), i)));
  const breaks = [];
  let previous;
  ids.forEach((id, i) => {
    const next = group.get(stations[id]?.join());
    if (i && (next === undefined || next !== previous)) breaks.push(i);
    previous = next;
  });
  return breaks;
};

export const marchNotes = (review, order) => {
  if (!order.arrows) return {};
  const onLine = [];
  review.units.forEach((id, i) => {
    // When already stationed the engine removes the repeated first point.
    if (order.arrows[id]?.[0]?.join() === review.stations[id]?.join()) onLine.push(i);
  });
  return { onLine, breaks: breaksOf(review.units, review.stations, review.section) };
};

export const issuedInk = (draft, order, section) => {
  const stations = {}, arrows = {};
  const remaining = new Set(order.ids);
  const onLine = new Set(Array.isArray(draft.issued?.onLine) ? draft.issued.onLine : []);
  const ids = [...new Set([...draft.ids, ...order.ids])];
  for (const [i, id] of ids.entries()) {
    if (!remaining.has(id)) continue;
    const route = order.arrows?.[id];
    if (route?.length > 1) arrows[id] = route;
    const first = route?.length === 2 || onLine.has(i) ? 0 : 1;
    stations[id] = route?.[first] ?? order.slots?.[id];
  }
  // An order stores just one path, while a shared border can have several
  // disjoint stretches. Never join separate stretches with a straight line.
  const lines = draft.front.length ? [draft.front] : section?.lines ??
    (order.path?.length ? [order.path] : []);
  const moving = Object.keys(arrows).length > 0;
  const breaks = draft.issued?.breaks;
  return { section: { lines }, stations, arrows, advances: moving ? draft.advances : [], objective: moving ? draft.objective : [],
    issued: order.id, passed: order.passed, ids, ...(order.kind === "take" && { countrywide: true }),
    breaks: !moving || draft.front.length ? [] : Array.isArray(breaks) ? breaks : breaksOf(draft.ids, stations, section), mode: "" };
};
