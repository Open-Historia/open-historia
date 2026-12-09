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
//   fleet      its fleets nearest the place (of the kind said, where one is), so many, given the order the aim says
//              (naval.js): patrol the water there, blockade the coast of the enemy there (or of the country named),
//              attack the enemy's fleets about it, escort its troops at sea there, or put into port; or `build`: so
//              many laid down in its yards nearest the place, launched when their days are done
//   land       its formations nearest the place, so many, go by sea and land in the place's region, taking it: carried
//              by its transports where it has them free, escorted by its warships nearest them (naval.js landTroops)
//
// A country somebody plays is commanded by its player: the story raises, sends, leans on and pulls back none of its
// formations. What befalls it (lose) still befalls it.
//
// Places are found by name on the engine's own map (its regions and towns), by a region's own key, or by the key a
// scripted event's map pick carries ("region: Pomorskie #PL-22"); and a sea by the name the map knows it by ("sea: North
// Sea": the run's `seas`): placeOf. A sea is a place for fleets, wings, call-ups and losses, never for troops sent,
// pulled back, landed or flown in: those orders are refused at sea, with the reason (GROUND_OPS).
//
// Pure, the same on every machine, and runs in bare node.

import { placeKeyOf, readForceOrder } from "../forceOrders.js";
import { isWarship } from "./fleets.js";
import { harboursHeldBy, offshoreOf, opensOnSea } from "./naval.js";
import { atOpenSea, harbourNearest, harboursOf, nearestHarbour } from "./sealanes.js";
import { refugeOf } from "./combat.js";
import { deployAttack, deployDefence } from "./deploy.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { borderLine } from "./staff.js";
import { troopTypeOf } from "./troopTypes.js";
import { findUnitType, mayFieldUnitType } from "../unitTypes.js";

export const WITHDRAW_KM = 80;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// A name as two spellings of it are told to be one: case, accents and punctuation aside.
const fold = (value) => clean(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const KINDS = new Set(["city", "region", "country", "sea"]);
const LIVE = new Set(["standing", "under-way"]);
// The orders that move troops over the ground, and why each is refused a place at sea (placeOf: a sea has no region).
// A place a fleet, a wing, a call-up or a loss is told of may be at sea; these may not.
const GROUND_OPS = Object.freeze({
  send: "troops are sent over ground, not to sea",
  withdraw: "troops fall back from ground, not from the sea",
  land: "a landing is made on a coast, not at sea",
  airlift: "troops are flown to ground, not to sea",
});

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
  // A sea: open water the map names, where it lies (the run's `seas`: their names and other names). No region.
  const seaNamed = () => {
    for (const sea of Array.isArray(run.input?.seas) ? run.input.seas : []) {
      const names = [sea?.name, ...(Array.isArray(sea?.aliases) ? sea.aliases : [])].map(fold).filter(Boolean);
      const point = Array.isArray(sea?.point) ? sea.point : null;
      if (point && names.includes(key)) return { region: -1, at: [Number(point[0]), Number(point[1])], sea: clean(sea.name) };
    }
    return null;
  };
  if (kind === "sea") return seaNamed();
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
    // (Said with no kind, a sea of the name before a country of it.)
    const sea = seaNamed();
    if (sea) return sea;
  }
  // A country: its capital, where it has one, else its largest region.
  const seat = run.capitalRegionOf(name);
  if (seat >= 0) return { region: seat, at: atlas.regions[seat].at, country: clean(name) };
  let largest = -1;
  for (let region = 0; region < atlas.regions.length; region += 1) {
    if (nameKey(holders.land(region)) !== nameKey(name)) continue;
    if (largest < 0 || atlas.regions[region].areaKm2 > atlas.regions[largest].areaKm2) largest = region;
  }
  return largest >= 0 ? { region: largest, at: atlas.regions[largest].at, country: clean(name) } : null;
};

// The water off a place, for a fleet sent there: the place itself at sea, else off the harbour of its region nearest it,
// else off the harbour nearest it of any coast.
const waterOf = (run, place) => {
  if (place.region < 0 && atOpenSea(run.atlas, place.at[0], place.at[1])) return place.at;
  const sea = harboursOf(run.atlas);
  let best = null;
  let least = Infinity;
  for (const at of sea.byRegion.get(place.region) ?? []) {
    if (!opensOnSea(run.atlas, at)) continue;
    const node = sea.nodes[at];
    const km = kmBetween(node.lng, node.lat, place.at[0], place.at[1], run.atlas.measure);
    if (km < least) {
      least = km;
      best = node;
    }
  }
  // (A place inland has open water to no harbour: the nearest there is, as the crow flies.)
  const node = best ?? nearestHarbour(run.atlas, place.at[0], place.at[1]) ?? harbourNearest(run.atlas, place.at[0], place.at[1]);
  return node ? offshoreOf(run.atlas, node) : null;
};

// The sea type a fleet line names, by the scenario's own name for it (or its id), as its id: "" for none it has.
const typeNamed = (run, name, base = "naval") => {
  if (!name) return "";
  const type = findUnitType(run.arms.types.filter((entry) => entry.base === base), name);
  return type?.id ?? "";
};

// How far a country's warships hold the water about them: the furthest any of them finds ships (0 with none).
const holdOf = (run, owner) => run.fleets.reduce((most, ship) => (!ship.gone && ship.owner === owner && ship.fig.armed && ship.fig.seesShips > most ? ship.fig.seesShips : most), 0);

// Whom a blockade sent to a place closes: the country it names; else the holder of the land it names, where its
// owner is at war with it; else, at sea, of the enemies whose coast lies within a fleet's command of the place, the
// nearest. "" where there is none.
const blockadedAt = (run, owner, place) => {
  if (place.country) return run.relations.hostile(owner, place.country) ? place.country : "";
  if (place.region >= 0) {
    const holder = run.holders.holder(place.region);
    return holder && run.relations.hostile(owner, holder) ? holder : "";
  }
  // (Within as far as its warships hold the water: the furthest any of them finds ships.)
  const reach = holdOf(run, owner);
  let best = "";
  let least = Infinity;
  const sea = harboursOf(run.atlas);
  for (const [region, nodes] of sea.byRegion) {
    const holder = run.holders.holder(region);
    if (!holder || !run.relations.hostile(owner, holder)) continue;
    for (const at of nodes) {
      if (!opensOnSea(run.atlas, at)) continue;
      const node = sea.nodes[at];
      const km = kmBetween(node.lng, node.lat, place.at[0], place.at[1], run.atlas.measure);
      if (km <= reach && (km < least || (km === least && holder < best))) {
        least = km;
        best = holder;
      }
    }
  }
  return best;
};

// The story's fleet line, carried out: its fleets nearest the place sent, or ships laid down.
const fleetOrder = (run, owner, order, place) => {
  if (order.aim === "build") {
    // (The type it names, by the scenario's name for it; one the scenario has not is the navy's own choice.)
    const laid = run.layDown(owner, order.count === 0 ? 1 : order.count, { kind: typeNamed(run, order.kind), near: place?.at ?? null });
    return laid > 0 ? { done: true, laid } : { done: false, reason: "it has no coast to build ships on" };
  }
  const at = place?.at ?? null;
  // Of its fleets afloat: those of the kind said, else its warships (transports go only where they carry: land).
  const mine = run.fleets.filter((ship) => !ship.gone && ship.owner === owner && (typeNamed(run, order.kind) ? ship.unitType === typeNamed(run, order.kind) : order.aim === "mine" ? ship.fig.role === "minelayer" : isWarship(ship)))
    .map((ship) => ({ ship, km: at ? kmBetween(ship.lng, ship.lat, at[0], at[1], run.atlas.measure) : 0 }))
    .sort((one, other) => one.km - other.km || (one.ship.id < other.ship.id ? -1 : 1))
    .map((entry) => entry.ship);
  const sent = order.count === 0 ? mine : mine.slice(0, order.count);
  if (sent.length === 0) return { done: false, reason: "none of its fleets to send" };
  const ids = sent.map((ship) => ship.id);
  const seaName = place?.sea ?? "";
  let given = null;
  if (order.aim === "port") given = { kind: "port" };
  else if (!place) return { done: false, reason: "no place said for its fleets" };
  else if (order.aim === "mine") {
    // (Its minelayers lay a field on the water there: mines.js.)
    const water = waterOf(run, place);
    if (!water) return { done: false, reason: "no water there" };
    const layers = sent.filter((ship) => ship.fig.role === "minelayer").map((ship) => ship.id);
    if (layers.length === 0) return { done: false, reason: "none of its ships lays mines" };
    const took = run.orderFleets(owner, layers, { kind: "mine", to: water, by: "story" });
    return took.length > 0 ? { done: true, sent: took.length } : { done: false, reason: "the order could not be given" };
  } else if (order.aim === "bombard") {
    // (A place ashore: its ships lie off the coast nearest it and shell it, fires.js.)
    if (place.region < 0) return { done: false, reason: "a bombardment is of a place ashore" };
    given = { kind: "bombard", to: place.at };
  }
  else if (order.aim === "blockade") {
    const against = blockadedAt(run, owner, place);
    if (!against) return { done: false, reason: "it is at war with nobody whose coast is there" };
    // (From the water named, where that is within its command of the coast; else off the coast nearest each fleet.)
    const held = place.region < 0 ? harboursHeldBy(run, against) : [];
    const near = held.some((harbour) => kmBetween(harbour.lng, harbour.lat, place.at[0], place.at[1], run.atlas.measure) <= holdOf(run, owner));
    given = { kind: "blockade", against, ...(near ? { to: place.at } : {}), ...(seaName ? { sea: seaName } : {}) };
  } else if (order.aim === "escort") {
    // Its troops at sea nearest there, and its transports with troops aboard.
    const cover = [
      ...run.troops.filter((troop) => !troop.gone && troop.owner === owner && troop.region < 0 && !troop.aboard).map((troop) => troop.id),
      ...run.fleets.filter((ship) => !ship.gone && ship.owner === owner && ship.fig.lift > 0 && (ship.cargo.length > 0 || (ship.order && LIVE.has(ship.order.state) && ship.order.kind === "transport"))).map((ship) => ship.id),
    ].sort();
    const water = waterOf(run, place);
    given = cover.length > 0 ? { kind: "escort", cover } : water ? { kind: "patrol", to: water, ...(seaName ? { sea: seaName } : {}) } : null;
  } else {
    const water = waterOf(run, place);
    if (!water) return { done: false, reason: "no water there" };
    given = order.aim === "attack" || order.aim === "hunt" ? { kind: order.aim, to: water, ...(place.country ? { against: place.country } : {}), ...(seaName ? { sea: seaName } : {}) } : { kind: "patrol", to: water, ...(seaName ? { sea: seaName } : {}) };
  }
  if (!given) return { done: false, reason: "the order could not be given" };
  const took = run.orderFleets(owner, ids, { ...given, by: "story" });
  return took.length > 0 ? { done: true, sent: took.length } : { done: false, reason: "the order could not be given" };
};

// The story's air line, carried out: its wings nearest the place that reach it (of the type it names, by the
// scenario's name for it, where it names one) sent on the mission it says; or moved to the airfield nearest there.
const airOrder = (run, owner, order, place) => {
  const type = order.kind ? typeNamed(run, order.kind, "air") : "";
  if (order.kind && !type) return { done: false, reason: `it has no aircraft called ${order.kind}` };
  if (order.aim === "base") {
    if (!place) return { done: false, reason: "no place said for its wings to move to" };
    const mine = run.wings.filter((wing) => !wing.gone && wing.owner === owner && (!type || wing.fig.id === type));
    const sent = order.count === 0 ? mine : mine.slice(0, order.count);
    const moved = sent.filter((wing) => run.rebaseWing(wing, { to: place.at }));
    return moved.length > 0 ? { done: true, moved: moved.length } : { done: false, reason: "it holds no airfield there" };
  }
  if (order.aim !== "grounded" && !place) return { done: false, reason: "no place said for its wings" };
  const sent = run.sendWings(owner, { count: order.count, mission: order.aim, to: place?.at ?? null, place: place?.name ?? "", by: "story", type });
  return sent.length > 0 ? { done: true, wings: sent.length } : { done: false, reason: run.wings.some((wing) => !wing.gone && wing.owner === owner) ? "none of its wings reaches there" : "it has no air force" };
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
  // (An order that moves troops over the ground needs a place on it: a sea is none. Decided here, once, for each.)
  if (GROUND_OPS[order.op] && !place) return { done: false, reason: "no place said for its troops" };
  if (GROUND_OPS[order.op] && place.region < 0) return { done: false, reason: GROUND_OPS[order.op] };
  if (order.op === "fleet") return fleetOrder(run, owner, order, place);
  if (order.op === "air") return airOrder(run, owner, order, place);
  if (order.op === "airlift") {
    const mine = nearest(run, owner, place.at).filter((troop) => !troop.out && troop.kind !== "garrison" && troop.region >= 0 && troop.region !== place.region);
    const sent = order.count === 0 ? mine : mine.slice(0, order.count);
    if (sent.length === 0) return { done: false, reason: "none of its formations to fly" };
    return run.flyTo(owner, { troops: sent, place, by: "story" });
  }
  if (order.op === "land") {
    const mine = nearest(run, owner, place.at).filter((troop) => !troop.out && troop.kind !== "garrison" && troop.region !== place.region);
    const sent = order.count === 0 ? mine : mine.slice(0, order.count);
    if (sent.length === 0) return { done: false, reason: "none of its formations to send" };
    const landed = run.landTroops(owner, { troops: sent, region: place.region, by: "story" });
    return landed ? { done: true, sent: sent.length, carried: landed.carried, escorts: landed.escorts } : { done: false, reason: "the landing could not be made" };
  }
  if (order.op === "raise") {
    // (Of a troop type by its name: one the scenario has not, or one the country may not field, raises nobody, and
    // says so by the type's name. troopTypes.js)
    if (order.unitType) {
      // (A sea or an air type, by its name: ships laid down in its yards, aircraft in its factories, ready when their
      // type's days are done.)
      const ship = typeNamed(run, order.unitType, "naval");
      if (ship) {
        const laid = run.layDown(owner, order.count === 0 ? 1 : order.count, { kind: ship, near: place?.at ?? null });
        return laid > 0 ? { done: true, laid } : { done: false, reason: "it has no coast to build ships on" };
      }
      const plane = typeNamed(run, order.unitType, "air");
      if (plane) {
        if (!mayFieldUnitType(run.arms.types.find((entry) => entry.id === plane), owner)) return { done: false, reason: `${owner} may not field ${order.unitType}` };
        const laid = run.layDownWings(owner, order.count === 0 ? 1 : order.count, { type: plane, near: place?.at ?? null });
        return laid > 0 ? { done: true, laid } : { done: false, reason: "it has no factories" };
      }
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
