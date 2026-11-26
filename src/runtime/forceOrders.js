/*! Open Historia — what the story tells the armies to do, one line an order © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make sure for the story stuff, it needs to be possible for scripted events to direct forces in war properly and
// well and for the ai to direct what happens if it wants (it must be very simple for the ai and for scripted events to
// operate)" (the owner, 2026-11-24).
//
// Where the land war is the forces engine's, the story moves no troop itself: it says what is to happen, and the
// engine makes it happen (runtime/forces/storyOrders.js). An event says it in its impacts, `forces`, one line an
// order, on the event's own date:
//
//   raise~Germany~120~city: Berlin           120 formations called up, forming up near Berlin (the place may be left
//                                            out: at home)
//   send~Germany~90~region: Pomorskie~take   its 90 formations nearest there go to it: `take` its ground, `attack`
//                                            the enemy there, or `hold` it (the default)
//   posture~Poland~defend                    how its staff fights from then: defend, attack or all-out
//   withdraw~Germany~region: Pomorskie       its formations there fall back to its own ground
//   lose~Germany~30~city: Kyiv               30 of its formations, those nearest there, are lost (the place may be
//                                            left out: its weakest)
//
// A count may be "all". A place is any name the map has, said as everything is said (nameRefs.js: "city: Kharkiv,
// country: Ukraine"), or a region's own key. A scripted event's author picks regions on the map, and they are kept
// by name with the key after " #" ("region: Pomorskie #PL-22"): the key finds it exactly; the name is what the
// model and the player are shown (placeNameOf, forceOrderWords). What a region IS to be by a date is not said here
// but as ever: a regionControlOps control entry (forces/director.js).
//
// The same lines for the time skip's model, for a scripted event's author (server/scriptedImpacts.js) and for the
// stored event. Pure and import-free.

export const FORCE_ORDER_OPS = Object.freeze(["raise", "send", "posture", "withdraw", "lose"]);
export const FORCE_POSTURES = Object.freeze(["defend", "attack", "all-out"]);
export const FORCE_SEND_AIMS = Object.freeze(["hold", "attack", "take"]);
// The most of them an event carries, and the most formations one line may name.
export const FORCE_ORDERS_MOST = 12;
export const FORCE_ORDER_COUNT_MOST = 960;

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();

// A count as written: a whole number from 1, or "all" (0 here: as many as there are).
const countOf = (value) => {
  const word = fold(value);
  if (word === "all") return 0;
  const number = Math.round(Number(word));
  return Number.isFinite(number) && number >= 1 ? Math.min(FORCE_ORDER_COUNT_MOST, number) : null;
};

// One order, from a line or from its parts: { op, country, count?, place?, aim?, posture? }, or null where it says
// nothing the engine can do. `count` 0 is all of them.
export const readForceOrder = (input) => {
  const fields = typeof input === "string" ? input.split("~").map((field) => clean(field)) : null;
  const source = fields
    ? { op: fields[0], country: fields[1], rest: fields.slice(2) }
    : { op: input?.op, country: input?.country, rest: null, ...input };
  const op = fold(source.op);
  const country = clean(source.country, 120);
  if (!FORCE_ORDER_OPS.includes(op) || !country) return null;
  const rest = source.rest;
  if (op === "posture") {
    const posture = fold(rest ? rest[0] : source.posture);
    return FORCE_POSTURES.includes(posture) ? { op, country, posture } : null;
  }
  if (op === "withdraw") {
    const place = clean(rest ? rest[0] : source.place);
    return place ? { op, country, place } : null;
  }
  const count = countOf(rest ? rest[0] : source.count);
  if (count === null) return null;
  const place = clean(rest ? rest[1] : source.place);
  if (op === "send") {
    if (!place) return null;
    const written = fold(rest ? rest[2] : source.aim);
    const aim = FORCE_SEND_AIMS.includes(written) ? written : "hold";
    return { op, country, count, place, aim };
  }
  return { op, country, count, ...(place ? { place } : {}) };
};

// The line of an order, as it is kept and as the model is shown it.
export const forceOrderLine = (order) => {
  const count = order.count === 0 ? "all" : String(order.count ?? "");
  if (order.op === "posture") return `posture~${order.country}~${order.posture}`;
  if (order.op === "withdraw") return `withdraw~${order.country}~${order.place}`;
  if (order.op === "send") return `send~${order.country}~${count}~${order.place}~${order.aim}`;
  return [order.op, order.country, count, ...(order.place ? [order.place] : [])].join("~");
};

// A place as it is written: its name, and the exact key a map pick carried after " #" (or "").
export const placeKeyOf = (place) => {
  const text = clean(place);
  const at = text.lastIndexOf(" #");
  return at > 0 ? { name: text.slice(0, at).trim(), key: text.slice(at + 2).trim() } : { name: text, key: "" };
};
export const placeNameOf = (place) => placeKeyOf(place).name;

// An order's line in words, for the model and the player: its places by name only, never a key.
export const forceOrderWords = (input) => {
  const order = typeof input === "string" ? readForceOrder(input) : input;
  if (!order) return "";
  return forceOrderLine(order.place ? { ...order, place: placeNameOf(order.place) } : order);
};

// An event's orders as they are kept: lines, each as forceOrderLine writes it, those that say nothing left out. A
// string of lines is read as its lines; parts given as objects are read too.
export const normalizeForceOrders = (value) => (Array.isArray(value) ? value : String(value ?? "").split(/\r?\n/))
  .map((entry) => readForceOrder(entry))
  .filter(Boolean)
  .slice(0, FORCE_ORDERS_MOST)
  .map(forceOrderLine);
