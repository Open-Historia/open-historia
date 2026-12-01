/*! Open Historia — forces: what the story tells the armies, carried out © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The story's orders (runtime/forceOrders.js: raise, send, posture, withdraw, lose), each on its event's day, made to
// happen by the engine as a staff would carry out an order: formations called up, sent, pulled back or lost. The
// story says what and where; which formations, by which way, and when they get there are the engine's.
//
//   raise      a call-up of so many (all it can still call on for "all"), forming up in its own towns nearest the
//              place where one is named; as many as its people can give, whatever the size of its peacetime army;
//              all of one of the scenario's troop types where the order names one (troopTypes.js)
//   send       its formations nearest the place, so many (all of them for "all"), given the orders the aim says:
//              take the place's region, attack the enemy in it, or dig in at the place and hold it, deployed in the
//              formation the story names where it names one the place allows (a pincer at one region goes in
//              either side of it, over the regions of the same holder beside it on the front: frontBeside), else
//              in the one the place calls for (deploy.js: a column, a blitzkrieg, a ring round a pocket; a defence
//              in depth on a border, a hedgehog round a town). One send is one formation: two sends in one event
//              are two, each laid out by itself. An order the story gives is the story's: no staff takes those
//              formations back for its own plans while it stands
//   posture    how its staff fights from then (forcesTurn.js: the staff leaning)
//   withdraw   its formations in the place's region, or within WITHDRAW_KM of the place, fall back to the nearest
//              ground of its own
//   lose       so many of its formations are lost, those nearest the place, or its weakest where none is named
//
// A country somebody plays is commanded by its player: the story raises, sends, leans on and pulls back none of its
// formations. What befalls it (lose) still befalls it.
//
// Places are found by name on the engine's own map (its regions and towns), by a region's own key, or by the key a
// scripted event's map pick carries ("region: Pomorskie #PL-22"): placeOf.
//
// Pure, the same on every machine, and runs in bare node.

import { placeKeyOf, readForceOrder } from "../forceOrders.js";
import { refugeOf } from "./combat.js";
import { deployAttack, deployDefence } from "./deploy.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { borderLine } from "./staff.js";
import { troopTypeOf } from "./troopTypes.js";
import { mayFieldUnitType } from "../unitTypes.js";

export const WITHDRAW_KM = 80;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// A name as two spellings of it are told to be one: case, accents and punctuation aside.
const fold = (value) => clean(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const KINDS = new Set(["city", "region", "country"]);

// The map's names, kept with the run: region names and town names, folded, to where they are.
const namesOf = (run) => {
  if (run.storyNames) return run.storyNames;
  const regions = new Map();
  run.atlas.regions.forEach((region, index) => {
    const key = fold(region.name);
    if (!key) return;
    if (!regions.has(key)) regions.set(key, []);
    regions.get(key).push(index);
  });
  const towns = new Map();
  for (const town of Array.isArray(run.input.cities) ? run.input.cities : []) {
    const key = fold(town?.name);
    const lng = Number(town?.lng);
    const lat = Number(town?.lat);
    if (!key || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const region = run.atlas.regionAt(lng, lat);
    if (region < 0) continue;
    if (!towns.has(key)) towns.set(key, []);
    towns.get(key).push({ at: [lng, lat], region, capital: Boolean(town.capital) });
  }
  run.storyNames = { regions, towns };
  return run.storyNames;
};

// Where a place the story names is: { region, at: [lng, lat] }, or null where the map has no such place. A region's
// own key; else the name, with its kind where it was said ("city: Kharkiv", "region: Pomorskie", "country: Poland")
// and the country it was said to be in. Of several of one name, the one in the country said, else in the country
// giving the order, else the first.
export const placeOf = (run, written, owner = "") => {
  const { atlas, holders } = run;
  const { name: said, key: picked } = placeKeyOf(written);
  // A map pick's exact key, where it is one of the map's.
  const byPick = picked ? atlas.indexOf.get(picked) : undefined;
  if (byPick !== undefined) return { region: byPick, at: atlas.regions[byPick].at };
  const text = clean(said);
  if (!text) return null;
  const byKey = atlas.indexOf.get(text);
  if (byKey !== undefined) return { region: byKey, at: atlas.regions[byKey].at };
  // A point, [lng, lat], where the story knows it (a formation the old way of raising them placed).
  const point = text.match(/^\[?\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]?$/);
  if (point) {
    const at = [Number(point[1]), Number(point[2])];
    const region = atlas.regionAt(at[0], at[1]);
    return region >= 0 ? { region, at } : null;
  }
  const parts = text.split(",").map((part) => clean(part)).filter(Boolean);
  let kind = "";
  let name = parts[0] ?? "";
  const tagged = name.match(/^([a-z]+)\s*:\s*(.+)$/i);
  if (tagged && KINDS.has(tagged[1].toLowerCase())) {
    kind = tagged[1].toLowerCase();
    name = tagged[2];
  }
  let country = "";
  for (const part of parts.slice(1)) {
    const said = part.match(/^country\s*:\s*(.+)$/i);
    country = said ? said[1] : country || part;
  }
  const key = fold(name);
  if (!key) return null;
  const prefer = [country, owner].map(nameKey).filter(Boolean);
  const rank = (region) => {
    const at = prefer.findIndex((wanted) => nameKey(holders.holder(region)) === wanted || nameKey(holders.land(region)) === wanted || nameKey(holders.sovereign(region)) === wanted);
    return at < 0 ? prefer.length : at;
  };
  const best = (list, regionOf) => [...list].sort((one, other) => rank(regionOf(one)) - rank(regionOf(other)))[0];
  const { regions, towns } = namesOf(run);
  if (kind === "" || kind === "city") {
    const found = towns.get(key);
    if (found?.length) {
      const town = best(found, (entry) => entry.region);
      return { region: town.region, at: town.at };
    }
    if (kind === "city") return null;
  }
  if (kind === "" || kind === "region") {
    const found = regions.get(key);
    if (found?.length) {
      const region = best(found, (index) => index);
      return { region, at: atlas.regions[region].at };
    }
    if (kind === "region") return null;
  }
  // A country: its capital, where it has one, else its largest region.
  const seat = run.capitalRegionOf(name);
  if (seat >= 0) return { region: seat, at: atlas.regions[seat].at };
  let largest = -1;
  for (let region = 0; region < atlas.regions.length; region += 1) {
    if (nameKey(holders.land(region)) !== nameKey(name)) continue;
    if (largest < 0 || atlas.regions[region].areaKm2 > atlas.regions[largest].areaKm2) largest = region;
  }
  return largest >= 0 ? { region: largest, at: atlas.regions[largest].at } : null;
};

// Its formations, nearest a point first (by id where two are as near): those on the map and in the field.
const nearest = (run, owner, at) => {
  const key = nameKey(owner);
  return run.troops
    .filter((troop) => !troop.gone && troop.key === key && troop.region >= 0)
    .map((troop) => ({ troop, km: at ? kmBetween(troop.lng, troop.lat, at[0], at[1], run.atlas.measure) : troop.strength }))
    .sort((one, other) => one.km - other.km || (one.troop.id < other.troop.id ? -1 : 1))
    .map((entry) => entry.troop);
};

// The regions beside one on the front, for a formation that spreads over a front (a pincer's arms, a wedge's wings):
// those joined to it by land, of the same holder, that touch the sender's own ground.
const frontBeside = (run, owner, region) => {
  const { atlas, holders } = run;
  const key = nameKey(owner);
  const holder = nameKey(holders.holder(region));
  const beside = (index) => atlas.regions[index].links.map((at) => atlas.links[at]).filter((link) => link.kind === "land").map((link) => (link.a === index ? link.b : link.a));
  return beside(region).filter((next) => next !== region && nameKey(holders.holder(next)) === holder && beside(next).some((other) => nameKey(holders.holder(other)) === key));
};

// One of the story's orders, carried out today. Returns what came of it: { done, posture? } with `done` false and a
// `reason` where nothing could be done (no such place, none of its formations, its player commands it); a send says
// the formation it was laid out in (`formation`, a kind; "" where the plain order was given).
//   played   the names of the countries people play, as compared
//   commander  the name, as compared, of the country whose player gave this very order (an order of the player's own,
//            the event that tells it resolving it: Game/AI/forcesTurn.js forcesMoments). Its troops are moved as the
//            war room moves them: given as the player's, and called up only as far as its army may grow
//            (run.js reserveOf), never past it as the story's own raise may. A posture is no player's: a staff leads
//            only the countries nobody plays
export const carryOutStoryOrder = (run, input, { played = new Set(), commander = "" } = {}) => {
  const order = typeof input === "string" || !input?.country ? readForceOrder(input) : input;
  if (!order) return { done: false, reason: "not an order" };
  const owner = clean(order.country);
  const key = nameKey(owner);
  const commanded = Boolean(commander) && commander === key && order.op !== "posture";
  if (order.op !== "lose" && played.has(key) && !commanded) return { done: false, reason: "a player commands it" };
  const by = commanded ? "player" : "story";
  if (order.op === "posture") return { done: true, posture: order.posture };
  const place = order.place ? placeOf(run, order.place, owner) : null;
  if (order.place && !place) return { done: false, reason: `no place on the map called ${placeKeyOf(order.place).name}` };
  if (order.op === "raise") {
    // (Of a troop type by its name: one the scenario has not, or one the country may not field, raises nobody, and
    // says so by the type's name. troopTypes.js)
    if (order.unitType) {
      const type = troopTypeOf(run.unitTypes, order.unitType);
      if (!type) return { done: false, reason: `the scenario has no troop type called ${order.unitType}` };
      if (!mayFieldUnitType(type, owner)) return { done: false, reason: `${owner} may not field ${type.name}` };
    }
    const raised = run.callUp(owner, order.count === 0 ? Infinity : order.count, { near: place?.at ?? null, beyond: !commanded, unitType: order.unitType ?? "" });
    return raised > 0 ? { done: true, raised } : { done: false, reason: "it has nobody left to call up" };
  }
  if (order.op === "send") {
    const mine = nearest(run, owner, place.at).filter((troop) => !troop.out && troop.kind !== "garrison");
    const sent = order.count === 0 ? mine : mine.slice(0, order.count);
    if (sent.length === 0) return { done: false, reason: "none of its formations to send" };
    // The story says where and with what aim, and may name the formation; else it is the engine's, as the place
    // calls for (deploy.js): to hold a place on a border with the enemy is to hold that border, else it is held all
    // round.
    const wanted = order.formation ?? "";
    let given = null;
    if (order.aim === "take" || order.aim === "attack") {
      const around = wanted ? frontBeside(run, owner, place.region) : [];
      given = deployAttack(run, owner, { regions: [place.region], troops: sent, by, aim: order.aim === "take" ? "attack" : "strike", wanted, around });
    } else {
      const enemys = (region) => {
        const holder = run.holders.holder(region);
        return Boolean(holder) && (run.relations.hostile(owner, holder) || run.relations.hostile(owner, run.holders.land(region)));
      };
      const ours = nameKey(run.holders.holder(place.region)) === key;
      const line = ours ? borderLine(run, place.region, enemys) : null;
      given = line
        ? deployDefence(run, owner, { entry: { region: place.region, path: line.path, km: line.km, threat: 0 }, troops: sent, by, wanted })
        : deployDefence(run, owner, { place: { region: place.region, at: place.at }, troops: sent, by, wanted });
    }
    return given && given.orders.length > 0 ? { done: true, sent: sent.length, formation: given.kind } : { done: false, reason: "the order could not be given" };
  }
  if (order.op === "withdraw") {
    const leaving = nearest(run, owner, place.at).filter((troop) => troop.region === place.region || kmBetween(troop.lng, troop.lat, place.at[0], place.at[1], run.atlas.measure) <= WITHDRAW_KM);
    let pulled = 0;
    for (const troop of leaving) {
      const refuge = refugeOf(run, troop);
      if (!refuge) continue;
      if (run.give({ owner, by, kind: "withdraw", units: [troop.id], to: refuge })) pulled += 1;
    }
    return pulled > 0 ? { done: true, pulled } : { done: false, reason: "none of its formations there" };
  }
  if (order.op === "lose") {
    const mine = nearest(run, owner, place?.at ?? null);
    const lost = order.count === 0 ? mine : mine.slice(0, order.count);
    for (const troop of lost) run.finish(troop, "destroyed");
    return lost.length > 0 ? { done: true, lost: lost.length } : { done: false, reason: "none of its formations" };
  }
  return { done: false, reason: "not an order" };
};
