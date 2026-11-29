/*! Open Historia — what the story tells the armies to do, one line an order © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make sure for the story stuff, it needs to be possible for scripted events to direct forces in war properly and
// well and for the ai to direct what happens if it wants (it must be very simple for the ai and for scripted events to
// operate)" (the owner, 2026-11-24).
//
// Where the land war is the forces engine's, the story moves no troop itself: it says what is to happen, and the
// engine makes it happen (runtime/forces/storyOrders.js). An event says it in its impacts, `forces`, one line an
// order, on the event's own date:
//
//   raise~Germany~8~city: Berlin             8 formations called up, forming up near Berlin (the place may be left
//                                            out: at home)
//   raise~Germany~8~city: Berlin~Panzer Grenadiers
//                                            all of them of one of the scenario's own troop types, by its name
//                                            (runtime/forces/troopTypes.js); with no place, the place's field is left
//                                            empty: raise~Germany~8~~Panzer Grenadiers. Left out, they are raised as
//                                            the country's army is
//   send~Germany~6~region: Pomorskie~take    its 6 formations nearest there go to it: `take` its ground, `attack`
//                                            the enemy there, or `hold` it (the default)
//   send~Germany~6~region: Pomorskie~take~pincer
//                                            and how they go: one of the formations (forces/formationNames.js), by
//                                            its name ("column", "defence in depth") or its kind, the field read
//                                            whole as one of them. Left out, or one the engine has not, the engine
//                                            chooses as the place calls for; one that does not suit the aim (a
//                                            hedgehog sent to take) is the engine's choice too. An aim and a
//                                            formation are each known by being one, so either may stand first, and
//                                            a formation with no aim said goes as it would: to take, or to hold
//   posture~Poland~defend                    how its staff fights from then: defend, attack or all-out
//   withdraw~Germany~region: Pomorskie       its formations there fall back to its own ground
//   lose~Germany~3~city: Kyiv                3 of its formations, those nearest there, are lost (the place may be
//                                            left out: its weakest)
//
// A count may be "all". A place is any name the map has, said as everything is said (nameRefs.js: "city: Kharkiv,
// country: Ukraine"), or a region's own key. A scripted event's author picks regions on the map, and they are kept
// by name with the key after " #" ("region: Pomorskie #PL-22"): the key finds it exactly; the name is what the
// model and the player are shown (placeNameOf, forceOrderWords). What a region IS to be by a date is not said here
// but as ever: a regionControlOps control entry (forces/director.js).
//
// The same lines for the time skip's model, for a scripted event's author (server/scriptedImpacts.js) and for the
// stored event. Pure; it imports only the formations' names.

import { ATTACKING_KINDS, formationKindNamed, formationLineName } from "./forces/formationNames.js";

export const FORCE_ORDER_OPS = Object.freeze(["raise", "send", "posture", "withdraw", "lose"]);
export const FORCE_POSTURES = Object.freeze(["defend", "attack", "all-out"]);
export const FORCE_SEND_AIMS = Object.freeze(["hold", "attack", "take"]);
// The most of them an event carries, and the most formations one line may name.
export const FORCE_ORDERS_MOST = 12;
export const FORCE_ORDER_COUNT_MOST = 240;

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLowerCase();

// A count as written: a whole number from 1, or "all" (0 here: as many as there are).
const countOf = (value) => {
  const word = fold(value);
  if (word === "all") return 0;
  const number = Math.round(Number(word));
  return Number.isFinite(number) && number >= 1 ? Math.min(FORCE_ORDER_COUNT_MOST, number) : null;
};

// One order, from a line or from its parts: { op, country, count?, place?, aim?, formation?, posture?, unitType? }, or
// null where it says nothing the engine can do. `count` 0 is all of them; `formation` a kind (formationNames.js);
// `unitType` the troop type a raise is of, as it was written (the engine finds it by its name or its id).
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
    // What follows the place: an aim and a formation, each known by being one.
    const after = rest ? rest.slice(2, 4) : [source.aim, source.formation];
    const aim = after.map(fold).find((word) => FORCE_SEND_AIMS.includes(word));
    const formation = after.map(formationKindNamed).find(Boolean) ?? "";
    return { op, country, count, place, aim: aim ?? (ATTACKING_KINDS.includes(formation) ? "take" : "hold"), ...(formation ? { formation } : {}) };
  }
  // (A raise's troop type: the field after the place.)
  const unitType = op === "raise" ? clean(rest ? rest[2] : source.unitType, 64) : "";
  return { op, country, count, ...(place ? { place } : {}), ...(unitType ? { unitType } : {}) };
};

// The line of an order, as it is kept and as the model is shown it.
export const forceOrderLine = (order) => {
  const count = order.count === 0 ? "all" : String(order.count ?? "");
  if (order.op === "posture") return `posture~${order.country}~${order.posture}`;
  if (order.op === "withdraw") return `withdraw~${order.country}~${order.place}`;
  if (order.op === "send") {
    const formation = formationLineName(order.formation);
    return `send~${order.country}~${count}~${order.place}~${order.aim}${formation ? `~${formation}` : ""}`;
  }
  if (order.op === "raise" && order.unitType) return ["raise", order.country, count, order.place ?? "", order.unitType].join("~");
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
