/*! Open Historia — forces: supply that has to be laid, carried and kept open © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "supplies reach areas too fast. im blitzkrieging and supplies are reaching
// everywhere despite not having time to setup those supply lines" (the owner,
// 2026-11-14). In the old engine supply was a number read off where a troop
// stood that day: how far it was, through its own side's ground, from any
// home ground or landing place. Nothing was laid, carried or stocked, so ground
// taken in the morning supplied as well as ground held for a year.
//
// Here supply is three things that each take time, and it runs only over
// ground its own side holds (ground.js):
//
//   the line    Every region has a level, 0 to 1: how far its holder's supply
//               line is laid through it. A region held all along is at 1. One
//               that changes hands in the world's records starts again at 0,
//               and its new holder lays the line forward from a neighbour
//               already laid (or in from the sea, where it has a port to bring
//               it from, on a coast its side's fleets keep open: naval.js
//               commandSea), RAILHEAD_KM a day: slower than a fast advance. Only
//               a region laid in full passes the line on to the next, and only
//               over a crossing its side holds.
//   the source  A country's lines begin on its home soil: in the part of its
//               laid ground that its capital is in (or a partner's capital),
//               and in any other part large enough to live on by itself (a
//               good share of its home towns: half a country cut off from the
//               other half fights on). Ground joined to such a part by held
//               crossings, or by sea, is supplied, and the farther from a
//               source the less arrives. A small part cut off is a pocket,
//               whatever towns it has. What comes in by sea is limited by its ports.
//   the stock   A formation carries days of supply (STOCK_DAYS). Resting,
//               marching and fighting use it; it is refilled from the nearest
//               laid ground, or the railhead of ground being laid, by cart and
//               lorry over at most HAUL_KM, by crossings and ground its side
//               holds. One standing on ground its side does not hold (sent
//               to attack, or only to move) is still reached while its side's
//               ground is close behind it (FORWARD_KM). So troops that go deep
//               without taking ground live on what they carry; a spearhead
//               whose ground behind it is retaken is cut off; and without
//               stock a formation cannot attack, wastes away, and in the end
//               surrenders.
//
// Its side, for supply, is its own country, those fighting beside it, and a
// country that has given its troops leave to be there: a base in an ally's
// country is fed by its host.
//
// Pure, and runs in bare node.

import { CORRIDOR_COST, CORRIDOR_KM, CORRIDOR_TROOPS_KM, FORCED_COST, FORWARD_KM, HAUL_KM, HOME_RELINK, TAKE_KM, LOW_STOCK_DAYS, RAILHEAD_KM, REFILL_PER_DAY, STARVING_LOSS, STOCK_DAYS, SUPPLY_FAR, SUPPLY_FULL_KM, SUPPLY_LEAST, SURRENDER_DAYS, TRIAL_FIDELITY, USE_FIGHT, USE_MARCH, USE_REST } from "./constants.js";
import { forcesCore } from "./core/forcesCoreReady.js";
import { takingFor, worldOf } from "./core/worlds.js";
import { nameKey } from "./parties.js";
import { kmBetween, pointBetween } from "./globe.js";
import { exposedStrength } from "./conditions.js";
import { linesOf, rulesFor, runTaking } from "./taking.js";

// ---- corridors: supply carried within reach of the enemy's ground -------------------------------------------------
// A road the enemy's ground lies near is a road under his guns (the old engine's, with its supply mechanic:
// fronts/supply.js): every kilometre of supply carried within CORRIDOR_KM of ground its enemy holds counts as
// CORRIDOR_COST, by the line and by the carts alike, where the enemy has troops about (one of his formations within
// CORRIDOR_TROOPS_KM). So a thrust fed down a narrow corridor between his armies is fed
// the worse the longer the corridor, cut or not, and a broad advance, whose roads run well behind its own line,
// hardly so at all; ground of his that nobody of his stands near shoots at nobody.
// A road is read at the places it is laid between: each region's own inside place and each of its crossings' (a
// stretch of it, from one to the other, is under the guns by the share of its two ends that are). Each is asked once a
// day for a side. (A copy of the war trying a plan reads no corridors: constants.js TRIAL_FIDELITY.)
//
// Worked out in the engine's core (crates/forces-core supply.rs under_guns, carried_km: the twin of what was here sum
// for sum), which keeps what it found for the day by side and place. Asked of the places round it at the corridor's
// reach, by who holds the regions near it in the records and what has been taken of them; the enemy about by the
// squares the run files its formations in (nearby.js), where each now stands, or where it files none by the regions it
// marks as those the enemy is about in (march.js markDanger). Who is whose enemy is the rules' hostile rows.
//
// A place as the core keeps it for the day: [lng, lat, kind, a, b], kind -1 nothing kept, 0 a region's inside (a the
// region), 1 a place of a border (a the link, b 0 its first side's, 1 its second's, 2 and on its places along it).
const KEPT_NONE = -1;
const KEPT_INSIDE = 0;
const KEPT_CROSSING = 1;
// What the door keeps of a run's supply in the core: the marks of the enemy about as last told, the taking they were
// told to, and whether where the run's filed formations stand is told for the morning (feedTroops: nothing moves while
// its supply is worked out).
const supplyKept = new WeakMap();
const keptOf = (run) => {
  let kept = supplyKept.get(run);
  if (!kept) {
    kept = { taking: null, danger: undefined, dangerOwners: -1, still: false };
    supplyKept.set(run, kept);
  }
  return kept;
};
// Where each of the formations the run files by place (run.nearby) now stands, and whether it is gone.
const tellLive = (run, supply) => {
  const things = run.nearby?.kept?.().things;
  if (!things) return;
  const live = supply.live(things.length);
  for (let at = 0; at < things.length; at += 1) {
    const thing = things[at];
    live[at * 3] = thing.lng;
    live[at * 3 + 1] = thing.lat;
    live[at * 3 + 2] = thing.gone ? 1 : 0;
  }
};
// The core told what supply is read with, these owners' rows of the rules among it: { taking, supply, rules, ground,
// sheet }.
const tellSupply = (run, owners) => {
  const kept = keptOf(run);
  const { taking, rules } = rulesFor(run, owners);
  const { supply } = taking;
  if (kept.taking !== taking) {
    kept.taking = taking;
    kept.danger = undefined;
    supply.ways(run.ground.core(), true);
  }
  const { era } = run;
  supply.era([CORRIDOR_KM, CORRIDOR_TROOPS_KM[era], CORRIDOR_COST, HAUL_KM[era], FORWARD_KM[era], SUPPLY_FULL_KM[era], SUPPLY_FAR, SUPPLY_LEAST, TAKE_KM[era], run.fidelity === TRIAL_FIDELITY ? 1 : 0]);
  if (!kept.still) tellLive(run, supply);
  // (Where nothing is filed by place: the regions each side has the enemy about in, told again when they are marked
  // again, or when there are owners the core was not told them for.)
  if (!run.nearby && (kept.danger !== run.danger || kept.dangerOwners !== run.ground.ownerNames().length)) {
    kept.danger = run.danger;
    kept.dangerOwners = run.ground.ownerNames().length;
    if (!run.danger) supply.danger(false);
    else {
      supply.dangerClear();
      for (const [key, marked] of run.danger) {
        const owner = run.ground.ownerOfKey(key);
        if (owner > 0) supply.danger(true, owner, marked.length).set(marked);
      }
    }
  }
  return { taking, supply, rules, ground: run.ground.core(), sheet: run.nearby?.core?.() ?? 0 };
};
// Whether a run has anybody standing for the enemy's guns to be read by: not a morning read without one (the war room's
// shading: forcesShade.js), where nobody stands and nothing is under them.
const anyGuns = (run) => Boolean(run.nearby || run.danger || Array.isArray(run.troops));
// What the guns of `side`'s enemies are read by: { at(lng, lat, kind, a, b), carried(from, to, km) }; null where nothing
// is under them.
const gunsOf = (run, side) => {
  if (!anyGuns(run)) return null;
  const owner = run.ground.ownerOf(side);
  const { supply, rules, ground, sheet } = tellSupply(run, [owner]);
  return {
    at: (lng, lat, kind, a, b) => supply.guns(rules, ground, sheet, run.day, owner, lng, lat, kind, a, b),
    carried: (from, to, km) => supply.carried(rules, ground, sheet, run.day, owner, km, from, to),
  };
};
// Whether a place is within reach of ground that `side`'s enemies hold, where they have troops about.
export const underGuns = (run, side, lng, lat) => gunsOf(run, side)?.at(lng, lat, KEPT_NONE, 0, 0) ?? false;
// What `km` of supply carried from one place to another counts as: CORRIDOR_COST times over for the share of its two
// ends under the enemy's guns. Each end is [lng, lat], or as the core keeps a place: [lng, lat, kind, a, b].
const endOf = (end) => [end[0], end[1], end[2] ?? KEPT_NONE, end[3] ?? 0, end[4] ?? 0];
export const carriedKm = (run, side, from, to, km) => {
  if (!(km > 0) || run.fidelity === TRIAL_FIDELITY) return km;
  const guns = gunsOf(run, side);
  return guns ? guns.carried(endOf(from), endOf(to), km) : km;
};
// The levels of every region as a run begins: 1 for all but those the world kept as less.
export const readLevels = (atlas, lines) => {
  const level = new Float64Array(atlas.regions.length).fill(1);
  for (const [id, share] of Object.entries(lines && typeof lines === "object" ? lines : {})) {
    const region = atlas.indexOf.get(id);
    const value = Number(share);
    if (region !== undefined && Number.isFinite(value)) level[region] = value < 0 ? 0 : value > 1 ? 1 : value;
  }
  return level;
};
export const writeLevels = (atlas, level) => {
  const out = {};
  for (let region = 0; region < level.length; region += 1) if (level[region] < 1) out[atlas.regions[region].id] = Math.round(level[region] * 1000) / 1000;
  return out;
};

// What arrives at a place of a line that far from its source, 0 to 1.
export const arrivesAt = (far, era) => {
  const full = SUPPLY_FULL_KM[era];
  if (!(far < Infinity)) return 0;
  if (far <= full) return 1;
  const most = full * SUPPLY_FAR;
  return far >= most ? SUPPLY_LEAST : 1 - ((1 - SUPPLY_LEAST) * (far - full)) / (most - full);
};

// A country's supply net today: how far every region it can use is from a source along laid ground (none where none
// reaches: a pocket), and which of them are fed across the sea. Kept for the day; made again when ground or a line
// changes, or when a coast it read as open or shut reads otherwise under the day's command of the sea (seaMoved).
//
// Worked out in the engine's core (crates/forces-core nets.rs, the twin of what was here sum for sum), which keeps the
// net by owner where supply's feed reads it:
//   the parts   its laid ground (regions it can use whose line is laid in full) falls into: each a stretch joined by
//               crossings its side holds, or by the sea, through a coast its side keeps open (one whose water its
//               enemies' fleets command brings nothing in and sends nothing out: naval.js commandSea)
//   supplied    the parts with a capital of its own or of one beside it in them, or with a good share of its home
//               towns (LIVES_ON_SHARE, LIVES_ON_LEAST); with neither, the part with the most of its home soil
//   sources     the towns of its home soil in a supplied part (all its home soil there, on a map with no towns of its)
//   the search  outward from them over held crossings, each region's way in to its crossing and out from it the dearer
//               under the enemy's guns (carriedKm), and across the sea for SEA_END_KM each end
// What the door asks itself, as the JavaScript did: whether each coast is open (run.seaOpenAt, which naval.js keeps for
// the day the first time it is asked: the core is told every coast the net may ask as it stands, keeping none, and
// hands back those it asked, in the order asked, which are kept as the JavaScript kept them) and the seats of the owner
// and the friends its reading met (run.capitalRegionOf, kept by name the first time asked).
//   { owner, number, seaAsked, ports }
//   number     the owner's number in the core
//   seaAsked   Map region -> whether its coast was open to the owner's shipping as the net was made (run.seaOpenAt,
//              naval.js commandSea); null where there was no command of the sea to ask
//   ports      how many of its coasts are fed by sea
const doors = new WeakMap();
const doorOf = (taking) => {
  let door = doors.get(taking);
  if (!door) {
    door = { cities: null, laying: false };
    doors.set(taking, door);
  }
  return door;
};
// A net made in the core, on the run's ground or (`ground` null) on the war room's morning's borders as told.
const makeNet = (morning, owner, number, { taking, rules, ground, sheet, guns, names, laying }) => {
  const { atlas, holders } = morning;
  const count = atlas.regions.length;
  const { supplyNets: nets } = taking;
  const world = worldOf(atlas);
  const door = doorOf(taking);
  if (!laying) nets.level(count).set(morning.level);
  if (door.cities !== morning.cityRegions) {
    door.cities = morning.cityRegions;
    nets.city(count, morning.anyCity).set(morning.cityRegions);
  }
  // (Home soil, for a group: its own area, each region's group as an owner's number.)
  const isGroup = holders.isGroup(owner) === true;
  if (isGroup) {
    const keys = Array.from({ length: count }, (_, region) => names.key(nameKey(holders.group(region))));
    nets.group(count).set(keys);
  }
  const sea = typeof morning.seaOpenAt === "function";
  const begun = nets.begin(world, rules, number, isGroup, sea);
  const peek = morning.seaOpenPeek ?? morning.seaOpenAt;
  const open = sea ? Array.from(begun.coasts, (region) => (peek(owner, region) === true ? 1 : 0)) : [];
  const seats = Array.from(begun.seats, (other) => morning.capitalRegionOf(other === number ? owner : names.of(other)));
  const made = nets.finish(world, rules, ground, sheet, morning.day ?? 0, number, guns, open, seats);
  const seaAsked = sea ? new Map() : null;
  for (let at = 0; at < made.asked.length; at += 2) {
    const region = made.asked[at];
    const said = made.asked[at + 1] === 1;
    morning.seaOpenKeep?.(owner, region, said);
    seaAsked.set(region, said);
  }
  return { owner, number, seaAsked, ports: made.ports };
};
export const networkOf = (run, owner) => {
  const key = nameKey(owner);
  const kept = run.networks.get(key);
  if (kept) return kept;
  // (A morning read without a run, nobody standing: the war room's.)
  if (!Array.isArray(run.troops)) return morningNet(run, owner, key);
  const number = run.ground.ownerOf(owner);
  // (The roads under the enemy's guns, asked of the core for the side: carriedKm. A copy of the war trying a plan reads
  // none.)
  const guns = run.fidelity !== TRIAL_FIDELITY && anyGuns(run);
  const told = guns ? tellSupply(run, [number]) : rulesFor(run, [number]);
  const ownerNames = run.ground.ownerNames();
  const names = { key: (name) => Math.max(0, run.ground.ownerOfKey(name)), of: (other) => ownerNames[other] };
  const net = makeNet(run, owner, number, { taking: told.taking, rules: told.rules, ground: run.ground.core(), sheet: run.nearby?.core?.() ?? 0, guns, names, laying: doorOf(told.taking).laying });
  run.networks.set(key, net);
  return net;
};

// The war room's morning (Game/Map/forcesShade.js supplyShade): no run, and its ground read from the world (tree/saved.js)
// or one of a run's not fought on. Its nets are made
// on a taking of the map's measure, who holds each place of the borders of regions with anything taken told as a table
// (`ground.holderAt`, tree/saved.js), owners numbered by the morning, the relations' feeds rows told as asked. Let go by
// releaseMorning.
const mornings = new WeakMap();
const morningOf = (morning) => {
  let kept = mornings.get(morning);
  if (kept) return kept;
  const { atlas, holders, ground, relations } = morning;
  const count = atlas.regions.length;
  const numbers = new Map();
  const names = [""];
  const numberOf = (name) => {
    const key = nameKey(name);
    if (!key) return 0;
    let number = numbers.get(key);
    if (number === undefined) {
      number = names.length;
      numbers.set(key, number);
      names.push(name);
    }
    return number;
  };
  const holder = new Uint32Array(count);
  const sovereign = new Uint32Array(count);
  for (let region = 0; region < count; region += 1) {
    holder[region] = numberOf(holders.holder(region));
    sovereign[region] = numberOf(holders.sovereign(region));
  }
  const has = new Uint8Array(count);
  for (let region = 0; region < count; region += 1) has[region] = ground.has(region) ? 1 : 0;
  const entries = [];
  atlas.links.forEach((link, index) => {
    if (!has[link.a] && !has[link.b]) return;
    if (link.kind === "land" && Array.isArray(link.places) && link.places.length > 0) {
      link.places.forEach((place, k) => entries.push(index, 2 + k, link.a, numberOf(ground.holderAt(place[0], place[1], link.a)), index, 2 + k, link.b, numberOf(ground.holderAt(place[0], place[1], link.b))));
    } else entries.push(index, 0, link.a, numberOf(ground.holderAt(link.from[0], link.from[1], link.a)), index, 1, link.b, numberOf(ground.holderAt(link.to[0], link.to[1], link.b)));
  });
  const taking = takingFor(atlas.measure);
  taking.supplyNets.clear();
  taking.supplyNets.told(has, entries);
  const rules = forcesCore().rules();
  kept = { taking, rules, numbers, names, numberOf, holder, sovereign, owners: 0, rows: new Set() };
  mornings.set(morning, kept);
  return kept;
};
const morningNet = (morning, owner, key) => {
  const kept = morningOf(morning);
  const number = kept.numberOf(owner);
  const count = morning.atlas.regions.length;
  if (kept.owners !== kept.names.length) {
    kept.owners = kept.names.length;
    const tables = kept.rules.tables(kept.owners, count);
    tables.holder.set(kept.holder);
    tables.sovereign.set(kept.sovereign);
    kept.rows.clear();
  }
  if (!kept.rows.has(number)) {
    kept.rows.add(number);
    const row = kept.rules.row(7, number, kept.owners);
    for (let other = 1; other < kept.owners; other += 1) row[other] = morning.relations.feeds(owner, kept.names[other]) ? 1 : 0;
  }
  const names = { key: (name) => kept.numbers.get(name) ?? 0, of: (other) => kept.names[other] };
  const net = makeNet(morning, owner, number, { taking: kept.taking, rules: kept.rules, ground: null, sheet: 0, guns: false, names, laying: false });
  net.far = kept.taking.supplyNets.far(number, count);
  morning.networks.set(key, net);
  return net;
};
// What the war room's morning kept in the core, let go.
export const releaseMorning = (morning) => {
  const kept = mornings.get(morning);
  if (!kept) return;
  mornings.delete(morning);
  kept.taking.supplyNets.clear();
  kept.rules.free();
};

// A day's laying of lines: every region not laid in full, whose holder has laid ground next to it across a crossing it
// holds (or a port to bring the line in by), is laid a day's work further (RAILHEAD_KM, HOME_RELINK times that on its
// lawful owner's side's land). The end of each such line, its railhead, is where troops are fed from until it is done.
// Worked out in the engine's core (nets.rs lay_lines), which keeps the railheads for supply's feed; it stops where a
// holder's net is to be made first, and the door makes it (networkOf) before it goes on.
export const layLines = (run) => {
  const { atlas, holders, level, era } = run;
  const count = atlas.regions.length;
  // (Whom each holder of a line being laid is together with: whose crossings it is laid across.)
  const owners = [];
  for (let region = 0; region < count; region += 1) if (level[region] < 1 && holders.holder(region)) owners.push(run.ground.ownerOf(holders.holder(region)));
  const { taking } = linesOf(run, owners);
  const { supplyNets: nets } = taking;
  const world = worldOf(atlas);
  const door = doorOf(taking);
  nets.level(count).set(level);
  door.laying = true;
  try {
    let start = 0;
    for (;;) {
      // (The rows told again before each call: a net made may have made the tables anew.)
      const { rules } = linesOf(run, owners);
      start = nets.lay(world, rules, run.ground.core(), start, RAILHEAD_KM[era], HOME_RELINK);
      if (start < 0) break;
      const holder = holders.holder(start);
      if (run.networks.has(nameKey(holder))) throw new Error(`The forces core has no supply net for ${holder}, and the run keeps one.`);
      networkOf(run, holder);
    }
  } finally {
    door.laying = false;
  }
  level.set(nets.level(count));
  if (nets.stale()) run.networksStale = true;
};

// Whether a region is joined to its holder's country: reached by its laid lines, or joined to ground of its side's
// that is, through regions its side holds and across crossings it holds (nets.rs joined; taking.js joinedToCountry).
export const joinedOf = (run, holder, region) => {
  const net = networkOf(run, holder);
  const { taking, rules } = rulesFor(run, [net.number]);
  return taking.supplyNets.joined(worldOf(run.atlas), rules, run.ground.core(), net.number, region);
};

// The nets the run keeps in the core, for a checkpoint (run.js): [{ owner, seaFar, ports, far, sea, usable }], owners by
// the run's ground's numbers (which a run gone on with keeps); and told back to a run gone on with from it.
export const keptNets = (run) => runTaking(run)?.supplyNets.kept(run.atlas.regions.length) ?? [];
export const resumeNets = (run, nets) => {
  if (!Array.isArray(nets) || nets.length === 0) return;
  runTaking(run, true).supplyNets.put(run.atlas.regions.length, nets);
};

// Every net the run keeps let go, or one (`key`), in the core with the run's.
const dropNets = (run, key = null) => {
  const taking = runTaking(run);
  if (key === null) {
    run.networks.clear();
    taking?.supplyNets.clear();
    return;
  }
  const net = run.networks.get(key);
  run.networks.delete(key);
  if (taking && net && Number.isInteger(net.number)) taking.supplyNets.drop(net.number);
};

// The nets kept from an earlier day that the day's command of the sea (naval.js commandSea, made again each morning)
// reads otherwise: a coast one read as open now shut, or shut now open; or one made with no command of the sea to ask
// where there now is one. Each such net is let go, to be made again as it is next asked for; the rest are kept. Which
// are let go is decided by the coasts alone, whatever order the nets were made in.
export const seaMoved = (run) => {
  if (typeof run.seaOpenAt !== "function") return;
  for (const [key, net] of run.networks) {
    if (!net.seaAsked) {
      dropNets(run, key);
      continue;
    }
    for (const [region, was] of net.seaAsked) {
      if ((run.seaOpenAt(net.owner, region) === true) !== was) {
        dropNets(run, key);
        break;
      }
    }
  }
};

// The morning: every formation's supply for the day. What comes by sea is shared out where the ports cannot bring it all.
//
// What reaches each is worked out in the engine's core (crates/forces-core supply.rs feed_of, the twin of supply.js
// feedOf sum for sum), all at once: on laid ground its own side holds, the line itself feeds it; else carts come from
// the nearest laid ground, or the railhead of ground being laid, crossing by crossing over ground its side holds and
// along the straight way to each crossing, or along the pieces of held ground its side's troops took (held.rs), the
// dearer under the enemy's guns; one standing on ground its side does not hold is reached from the nearest such ground
// while it is close behind it (FORWARD_KM). It reads each side's net and the railheads where the core keeps them
// (networkOf, layLines), and is told the lines' levels, the ways each region's troops went (as they change: ground.js
// ways_changed, told in the core), and the rules' rows of the sides (whose ground feeds whom, who is whose enemy).
export const feedTroops = (run) => {
  if (run.networksStale) {
    dropNets(run);
    run.networksStale = false;
  } else seaMoved(run);
  const kept = keptOf(run);
  const count = run.atlas.regions.length;
  // (Where the run's filed formations stand, told once: nothing moves while the morning's supply is worked out.)
  tellSupply(run, []);
  kept.still = true;
  try {
    layLines(run);
    const owners = new Map();
    const asked = [];
    const fed = [];
    for (const troop of run.troops) {
      if (troop.gone) continue;
      const net = networkOf(run, troop.owner);
      let owner = owners.get(troop.key);
      if (owner === undefined) {
        owner = run.ground.ownerOf(troop.owner);
        owners.set(troop.key, owner);
      }
      if (owner !== net.number) throw new Error(`The supply net of ${troop.owner} is kept under another owner's number.`);
      asked.push(troop.region, troop.lng, troop.lat, owner);
      fed.push([troop, net]);
    }
    const { taking, supply, rules, ground, sheet } = tellSupply(run, [...new Set(owners.values())]);
    supply.ways(ground, false);
    taking.supplyNets.level(count).set(run.level);
    const { feeds, seas } = supply.feed(rules, ground, sheet, run.day, asked);
    const bySea = new Map();
    fed.forEach(([troop, net], at) => {
      troop.feed = feeds[at];
      troop.seaFed = seas[at] === 1 && troop.feed > 0;
      if (troop.seaFed) {
        if (!bySea.has(troop.key)) bySea.set(troop.key, { troops: [], ports: Math.max(1, net.ports) });
        bySea.get(troop.key).troops.push(troop);
      }
    });
    for (const { troops, ports } of bySea.values()) {
      const room = ports * run.merchant.feeds;
      if (troops.length <= room) continue;
      for (const troop of troops) troop.feed *= room / troops.length;
    }
  } finally {
    kept.still = false;
  }
};

// What a formation's stock makes of its attack, its defence or its pace: 1 with
// LOW_STOCK_DAYS in hand, down to `least` with none.
export const stockFactor = (troop, least) => (troop.stock >= LOW_STOCK_DAYS ? 1 : least + ((1 - least) * Math.max(0, troop.stock)) / LOW_STOCK_DAYS);

// A short handoff within one column, over contiguous friendly ground. A
// nearby depot across a strait or an enemy salient cannot feed this unit.
const openHandoff = (run, troop, other, distance) => {
  const steps = Math.max(2, Math.ceil(distance / 2));
  for (let i = 0; i <= steps; i += 1) {
    const [lng, lat] = pointBetween(troop.lng, troop.lat, other.lng, other.lat, i / steps, run.atlas.measure);
    const region = run.atlas.regionAt(lng, lat);
    if (region < 0 || !run.relations.feeds(troop.owner, run.ground.holderAt(lng, lat, region))) return false;
  }
  return true;
};

const onGround = t => !t.gone && t.region >= 0 && !t.aboard && !t.flight && t.cornered !== "pocket";

const drawNearby = (run, troop, missing) => {
  if (!onGround(troop)) return missing;
  const reach = TAKE_KM[run.era];
  let nearest = reach, from = null;
  for (const other of run.nearby ? run.nearby.near(troop.lng, troop.lat, reach) : run.troops) {
    if (other === troop || other.key !== troop.key || !onGround(other) || !(other.feed > 0) ||
        other.stock <= LOW_STOCK_DAYS || other.state === "falling-back") continue;
    const km = kmBetween(troop.lng, troop.lat, other.lng, other.lat, run.atlas.measure);
    if (km > nearest || (from && km === nearest && other.id >= from.id)) continue;
    if (!openHandoff(run, troop, other, km)) continue;
    nearest = km;
    from = other;
  }
  if (!from) return missing;
  // Charge the donor for today's shortfall and at most one day's march.
  const lent = Math.min(missing + USE_MARCH, from.stock - LOW_STOCK_DAYS);
  from.stock -= lent;
  troop.stock += Math.max(0, lent - missing);
  return Math.max(0, missing - lent);
};

// Settle deliveries to every unit first. No formation can lend tomorrow's
// supply or dip into its own reserve because it came first in the roster.
export const consume = (run) => {
  const most = STOCK_DAYS[run.era];
  const modern = run.era === 3;
  const shortages = [];
  for (const troop of run.troops) {
    troop.supplyLoss = 0;
    if (troop.gone) continue;
    const use = troop.fought ? USE_FIGHT : troop.moved > 1 ? USE_MARCH * (troop.forced ? FORCED_COST : 1) : USE_REST;
    const before = troop.stock;
    // Scenario or editor stock above the usual carrying allowance is
    // consumed normally. Field supply can only refill to the usual level.
    const left = before + REFILL_PER_DAY * troop.feed - use;
    troop.stock = Math.max(0, before - use, Math.min(most, left));
    if (troop.stock > 0 || (modern && left >= 0)) troop.dry = 0;
    else shortages.push({ troop, before, use, missing: Math.max(0, -left) });
  }
  for (const { troop, before, use, missing } of shortages) {
    const unpaid = modern ? drawNearby(run, troop, missing) : use;
    if (unpaid <= 0) {
      troop.dry = 0;
      continue;
    }
    troop.dry += 1;
    if (before > 0) run.say({ k: "dry", id: troop.id, owner: troop.owner, at: troop.region });
    const strength = troop.strength;
    const share = modern ? exposedStrength(troop) * Math.min(1, troop.dry / SURRENDER_DAYS) * (unpaid / use) : 1;
    run.lose(troop, STARVING_LOSS * share);
    // Modern surrenders are decided once in wearPockets, after sustained
    // encirclement. An empty truck and an enemy in range are not a pocket.
    if (!modern && !troop.gone && troop.dry >= SURRENDER_DAYS && !(troop.feed > 0)) {
      const by = run.captorOf(troop);
      if (by) run.finish(troop, "surrendered", by);
    }
    troop.supplyLoss = strength - (troop.gone ? 0 : troop.strength);
  }
};
