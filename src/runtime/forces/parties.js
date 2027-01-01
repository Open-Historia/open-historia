/*! Open Historia — forces: who fights whom, who may go where, and who holds what © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The old engine seated every war at a table for two: a battlefield had a side
// A and a side B, and a third party's land was a wall. Here there are no
// sides. Two formations are enemies when their owners are on opposite sides of
// a war that is being fought, and that is asked of each pair, so any number of
// countries and groups can fight in the same place, each against its own
// enemies.
//
//   relationsOf({ wars, access, kinOf, incursion, incursionFoes })
//     hostile(a, b)     at war with each other, the war being fought; or one
//                       making an incursion on the other (below)
//     foesOf(name), fights(name)   those it is hostile to on the ground, and
//                       whether there are any: its enemies in the wars, and
//                       those an incursion sets against it. What the ground
//                       goes by (where a march is an advance, who stands in a
//                       line, what falls cut off or surrounded)
//     together(a, b)    one and the same, kin (a group and the country whose
//                       force it is), or on the same side of a war still open
//     feeds(a, host)    whether host's ground and supply lines feed a's troops:
//                       its own side's, or a host that has given it leave
//     hostileKeys(name), leaves(a, host)   the same as tables are told them
//                       (taking.js, the engine's core): the keys of the names
//                       hostile(name, ·) says yes to, and whether host has
//                       given a's troops leave (what feeds asks besides)
//     togetherKeys(name), kinKey(name)   together's table the same way: the
//                       keys of itself, its kin and its partners, and the key
//                       of its kin (whose kin it is is asked of the others)
//     mayEnter(a, host) whether a's troops may go onto host's ground: its own,
//                       its kin's, an enemy's (that is what an invasion is), a
//                       co-belligerent's, or one that has given it leave
//     atWar(name), enemiesOf(name), fought   the wars alone: what a staff's
//                       campaign and the story go by
//
//   incursionsOf(order, { owner, modes, relations, atlas, holders, holderAt })
//                       the countries at peace with an order's owner that its
//                       formations, conquering or attacking, are sent against
//   incursionsWhere(places, { owner, relations, atlas, holders, holderAt })
//                       those on whose ground such formations stand
//
// AN INCURSION. "annexing a region or taking territory shouldnt by default
// start war, that should be something the ai is asked if they declare war
// because of it" (the owner, 2026-11-26). Troops that go conquering or
// attacking against a country at peace with their own (the rule is below,
// over incursionsOf) are let do it: while they do, their owner and that
// country are hostile to each other on the ground (their troops fight where
// they meet, and the ground the conquering troops walk over is taken), and
// they are at war with nobody for it. A war is only ever the ledger's: whether
// the country the ground was taken from goes to war over it is the story's to
// say (Game/AI/incursionsPrompt.js). "I sent my troops to invade mexico in
// conqour mode but no territory was taken ... mexico didnt even react" (the
// owner, 2026-11-26): it was an order to move, of troops conquering, and only
// an order to take or attack was counted.
//
// And one reading of who holds what, for everything that asks:
//
//   holdersOf(atlas, { controllerOf, sovereignOf, groupOf, isGroup })
//     holder(region)    who holds it: the group in whose area it lies, else its controller
//     land(region)      the country whose land it is on the map (its controller)
//     sovereign(region) its lawful owner
//     set...            the engine's own changes of hands during a run
//     version()         a number that changes whenever who holds any region does (the ground's core is told then)
//
// Names are compared without regard to case or spacing, and are otherwise
// exact: nothing is guessed from a name.
//
// Pure, and runs in bare node.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// A name as it is compared. (Kept for each name once: the engine asks who is whose enemy of every pair of
// formations near each other, every day, and a world has a few hundred names.)
const keys = new Map();
export const nameKey = (value) => {
  if (typeof value !== "string") return clean(value).toLowerCase();
  let key = keys.get(value);
  if (key === undefined) {
    key = clean(value).toLowerCase();
    if (keys.size > 20000) keys.clear();
    keys.set(value, key);
  }
  return key;
};
const list = (value) => (Array.isArray(value) ? value : []);

// A war's standing: only one being fought makes enemies; a ceasefire keeps its sides apart and at peace.
const FOUGHT = "active";
const OPEN = new Set(["active", "ceasefire"]);

//   incursion   (one, other) => whether one is making an incursion on other, by their names as compared (nameKey):
//               the run's own reading of what its formations do (run.js)
//   incursionFoes  (name) => the names (as compared) of those making an incursion on it, or it on them
//   incursionStamp () => a number that changes whenever the incursions do: what was asked of a pair is kept until then
export const relationsOf = ({ wars = [], access = null, kinOf = null, incursion = null, incursionFoes = null, incursionStamp = null } = {}) => {
  const enemies = new Map();
  const partners = new Map();
  const armistices = new Map();
  const add = (map, a, b) => {
    if (!map.has(a)) map.set(a, new Set());
    map.get(a).add(b);
  };
  const fought = [];
  for (const war of list(wars)) {
    const status = clean(war?.status) || FOUGHT;
    if (!OPEN.has(status)) continue;
    const sideA = list(war?.sideA).map(nameKey).filter(Boolean);
    const sideB = list(war?.sideB).map(nameKey).filter(Boolean);
    for (const side of [sideA, sideB]) for (const one of side) for (const other of side) if (one !== other) add(partners, one, other);
    if (status !== FOUGHT) {
      // A force already beyond the line is not a new hostile incursion
      // every morning of an agreed pause.
      if (war.ceasefireUntil) for (const one of sideA) for (const other of sideB) {
        add(armistices, one, other);
        add(armistices, other, one);
      }
      continue;
    }
    fought.push({ id: clean(war?.id), sideA, sideB });
    for (const one of sideA) {
      for (const other of sideB) {
        if (one === other) continue;
        add(enemies, one, other);
        add(enemies, other, one);
      }
    }
  }
  const paused = (a, b) => armistices.size > 0 && armistices.get(nameKey(a))?.has(nameKey(b)) === true
    && !enemies.get(nameKey(a))?.has(nameKey(b));
  const kins = new Map();
  const kin = (name) => {
    if (typeof kinOf !== "function") return "";
    let known = kins.get(name);
    if (known === undefined) {
      known = nameKey(kinOf(name));
      kins.set(name, known);
    }
    return known;
  };
  // What was asked of a pair of names (two names deep: no text is made to ask it by), kept while the incursions
  // stand as they were when it was asked (`incursionStamp`). Asked of every pair of formations near each other and
  // at every place of a spiral a formation is set apart on, a day of a war asked the same few pairs a million times.
  const pairsOf = () => {
    const outer = new Map();
    return {
      get: (a, b) => outer.get(a)?.get(b),
      set: (a, b, value) => {
        let inner = outer.get(a);
        if (!inner) {
          inner = new Map();
          outer.set(a, inner);
        }
        inner.set(b, value);
        return value;
      },
      clear: () => outer.clear(),
    };
  };
  const stamped = typeof incursionStamp === "function";
  let stamp = stamped ? incursionStamp() : 0;
  const struck = pairsOf();
  const entering = pairsOf();
  // (Whether two names, as they were written, are hostile or together: asked of the same few hundred names written
  // the same few ways a million times a day, each pair is told once, by the very texts asked, and kept while what it
  // turns on stands: the wars, for as long as these relations do; the incursions, while their stamp is the same.)
  const hostileKept = pairsOf();
  const togetherKept = pairsOf();
  const fresh = () => {
    const now = incursionStamp();
    if (now === stamp) return;
    stamp = now;
    struck.clear();
    entering.clear();
    hostileKept.clear();
  };
  const hostileOf = (a, b) => {
    const one = nameKey(a);
    const other = nameKey(b);
    if (!one || !other || one === other) return false;
    if (enemies.get(one)?.has(other) === true) return true;
    if (typeof incursion !== "function" || paused(one, other)) return false;
    if (!stamped) return incursion(one, other) === true || incursion(other, one) === true;
    fresh();
    const known = struck.get(one, other);
    return known !== undefined ? known : struck.set(one, other, incursion(one, other) === true || incursion(other, one) === true);
  };
  // (Kept only where what it turns on is known to stand: no incursions read, or read with a stamp.)
  const keepsHostile = typeof incursion !== "function" || stamped;
  const hostile = (a, b) => {
    if (!keepsHostile || typeof a !== "string" || typeof b !== "string") return hostileOf(a, b);
    if (stamped) fresh();
    const known = hostileKept.get(a, b);
    return known !== undefined ? known : hostileKept.set(a, b, hostileOf(a, b));
  };
  const togetherOf = (a, b) => {
    const one = nameKey(a);
    const other = nameKey(b);
    if (!one || !other) return false;
    if (one === other) return true;
    if (enemies.get(one)?.has(other)) return false;
    return kin(a) === other || kin(b) === one || partners.get(one)?.has(other) === true;
  };
  const together = (a, b) => {
    if (typeof a !== "string" || typeof b !== "string") return togetherOf(a, b);
    const known = togetherKept.get(a, b);
    return known !== undefined ? known : togetherKept.set(a, b, togetherOf(a, b));
  };
  // Whether a host has let a's troops onto its ground: what `access` says, asked once a pair for as long as these
  // relations stand (it is the world's, and does not change within them). Keeping formations apart asks it at every
  // place of a spiral, and the alliances it reads were a tenth of what a day of the owner's war in Mexico took.
  const leaves = pairsOf();
  const leave = (a, host) => {
    if (typeof access !== "function") return false;
    if (typeof a !== "string" || typeof host !== "string") return access(a, host) === true;
    const known = leaves.get(a, host);
    return known !== undefined ? known : leaves.set(a, host, access(a, host) === true);
  };
  const mayEnter = (a, host) => {
    if (!nameKey(host)) return true;
    if (typeof a !== "string" || typeof host !== "string" || (typeof incursion === "function" && !stamped)) return together(a, host) || hostile(a, host) || leave(a, host);
    if (stamped) fresh();
    const known = entering.get(a, host);
    return known !== undefined ? known : entering.set(a, host, together(a, host) || hostile(a, host) || leave(a, host));
  };
  // Whether a host's ground and lines feed a's troops: one of its own side's, or one that has given it leave
  // to be there (a base in an ally's country) and is not its enemy.
  const feeds = (a, host) => together(a, host) || (typeof access === "function" && Boolean(nameKey(host)) && !hostile(a, host) && leave(a, host));
  // A foreign front needs more than a supply route. A partner in another
  // conflict is not automatically a base against this particular target.
  const mayStage = (guest, host, target = "") => {
    const one = nameKey(guest), other = nameKey(host);
    if (!one || !other || other === nameKey(target)) return false;
    if (one === other) return true;
    if (hostile(guest, host)) return false;
    if (together(guest, host) && (!target || hostile(host, target))) return true;
    return leave(guest, host) && access?.mayStage?.(guest, host) === true;
  };
  // The wars being fought in which a name is on one side, and those it fights in them.
  const enemiesOf = (name) => [...(enemies.get(nameKey(name)) ?? [])];
  const atWar = (name) => (enemies.get(nameKey(name))?.size ?? 0) > 0;
  // Those it is hostile to on the ground: its enemies in the wars, and those an incursion sets against it either way.
  const foesOf = (name) => {
    const set = typeof incursionFoes === "function" ? incursionFoes(nameKey(name)) : [];
    if (set.length === 0) return enemiesOf(name);
    return [...new Set([...enemiesOf(name), ...set])].filter(foe => !paused(name, foe));
  };
  const fights = (name) => atWar(name) || (typeof incursionFoes === "function"
    && incursionFoes(nameKey(name)).some(foe => !paused(name, foe)));
  // Whether names are hostile to one owner, as one test: the same test for him while what it turns on stands (the
  // incursions' stamp), so that what is asked of it may be kept by the test (ground.js keeps a table of it by owner).
  const hostileTos = new Map();
  let hostileToStamp = stamp;
  const hostileTo = (owner) => {
    if (!keepsHostile || typeof owner !== "string") return (name) => hostile(owner, name);
    if (stamped) fresh();
    if (hostileToStamp !== stamp) {
      hostileTos.clear();
      hostileToStamp = stamp;
    }
    let made = hostileTos.get(owner);
    if (!made) {
      made = (name) => hostile(owner, name);
      hostileTos.set(owner, made);
    }
    return made;
  };
  // The keys of the names hostile(name, ·) says yes to: its enemies in the wars, and those an incursion sets against it
  // either way (hostileOf, a pair at a time; one of its own key never). For a table by owner told at once.
  const hostileKeys = (name) => {
    const one = nameKey(name);
    if (!one) return [];
    const keys = new Set(enemies.get(one) ?? []);
    if (typeof incursion === "function") {
      if (typeof incursionFoes === "function") {
        for (const key of incursionFoes(one)) if (!paused(one, key)) keys.add(key);
      }
      else return null;
    }
    keys.delete(one);
    keys.delete("");
    return [...keys];
  };
  // The keys of the names together(name, ·) says yes to as far as its own name tells them (itself, its kin, its
  // partners in an open war), its enemies in the wars not yet taken out; and the key of its kin. Those whose kin it is
  // are found by asking each other name's kinKey, and its enemies (enemiesOf) are taken out last: togetherOf, as a
  // table by owner told at once.
  const togetherKeys = (name) => {
    const one = nameKey(name);
    if (!one) return [];
    const keys = new Set(partners.get(one) ?? []);
    keys.add(one);
    keys.add(kin(name));
    keys.delete("");
    return [...keys];
  };
  const kinKey = (name) => kin(name);
  return { hostile, hostileTo, hostileKeys, paused, togetherKeys, kinKey, leaves: leave, together, feeds, mayEnter, mayStage, enemiesOf, atWar, foesOf, fights, fought };
};

// THE RULE. What troops do on the ground is set by their mode (state.js), not by the order they are under: a
// formation that is conquering makes its own the ground it covers, and one that is attacking goes for the troops
// it meets. Such a formation makes an incursion on a country at peace with its owner (not its own side's, not
// already its enemy in a war) when
//   it stands on that country's ground, or is sent onto it (the places its order sends it to: the one place, each
//   place on the way there, each place of a line or a formation drawn), without leave to be there; or
//   its order names that country's regions or troops for it to take or attack (no leave covers that).
// An order to take or attack is a case of it: it puts its formations in that mode (state.js modeForOrder) and names
// what they go against. A formation at ease, stationed or defending makes none wherever it goes: going onto a
// country's ground without leave in a peaceful mode is a trespass, asked first and told (march.js, run.js entered),
// and nothing is taken. One falling back or withdrawing is leaving, and makes none either (run.js).
const pressing = (mode) => mode === "conquer" || mode === "attack";
// Whether formations in these modes take ground or seek a fight wherever they go (the modes they are in under an
// order: state.js modeForOrder).
export const pressingModes = (modes) => list(modes).some(pressing);

// The countries at peace with `owner` that a reading finds: each once, as first met, with the names of the regions
// of its it was met in. `leave`: whether a host that has let the owner's troops onto its ground is passed over.
//   nameOf   (region) => what it is called (run.js regionName: never its id); its own name where not given
const finder = ({ owner, relations, atlas, holders, holderAt, nameOf = null }) => {
  const named = (region) => clean(typeof nameOf === "function" ? nameOf(region) : atlas.regions[region]?.name);
  const found = new Map();
  const meets = (holder, land, regionName, { leave = true } = {}) => {
    if (!nameKey(holder) || relations.together(owner, holder)) return;
    // (Not an enemy already: on whose ground, or the country's whose land it is, the engine goes on as it always did.)
    if (relations.hostile(owner, holder) || (nameKey(land) && relations.hostile(owner, land))) return;
    if (leave && (relations.mayEnter(owner, holder) || (nameKey(land) && nameKey(land) !== nameKey(holder) && relations.mayEnter(owner, land)))) return;
    const key = nameKey(holder);
    if (!found.has(key)) found.set(key, { name: clean(holder), regions: [] });
    const entry = found.get(key);
    if (regionName && !entry.regions.includes(regionName)) entry.regions.push(regionName);
  };
  // A place on the map: whoever holds the ground there (taken inside a region, where it is known), else the region's holder.
  const meetsAt = (place) => {
    if (!Array.isArray(place) || !Number.isFinite(Number(place[0])) || !Number.isFinite(Number(place[1]))) return;
    const region = atlas.regionAt(Number(place[0]), Number(place[1]));
    if (region < 0) return;
    const at = typeof holderAt === "function" ? clean(holderAt(place, region)) : "";
    const name = named(region);
    meets(at || holders.holder(region), holders.land(region), name);
    // (Ground it has taken inside a region still the other's in the records is on that country's land.)
    if (at && nameKey(at) !== nameKey(holders.holder(region))) meets(holders.holder(region), holders.land(region), name);
  };
  return { found, meets, meetsAt, named };
};
const readyFor = ({ owner, relations, atlas, holders }) => Boolean(nameKey(owner) && relations && atlas && holders);

// The incursions an order makes, by the rule above: the countries at peace with its owner whose regions or troops
// it names to be taken or attacked, or onto whose ground it sends its formations without leave, while those
// formations are conquering or attacking. While it stands its owner and each of them are hostile on the ground
// (run.js), and the engine carries it out; a person is told first (GameUI/forcesRoom.jsx).
//   order      { kind, regions, to, via, path, slots, target } as the war room gives it (ops.js)
//   modes      the modes its formations are in under it (state.js modeForOrder): none of them conquering or
//              attacking, it makes none
//   relations  relationsOf, of the wars alone
//   atlas      the engine's map (atlas.js): indexOf, regions, regionAt
//   holders    holdersOf: who holds each region
//   holderAt   (place, region) => who holds that place, inside the region (the ground the troops have taken), where
//              it is known
// Returns [{ name, regions }]: each holder once, as the order first names it, with the names of the regions of its
// that the order names or sends its formations to. [] where the order makes none.
export const incursionsOf = (order, { owner = "", modes = [], relations, atlas, holders, holderAt = null, nameOf = null } = {}) => {
  if (!readyFor({ owner, relations, atlas, holders }) || !order || order.kind === "withdraw" || !pressingModes(modes)) return [];
  const { found, meets, meetsAt, named } = finder({ owner, relations, atlas, holders, holderAt, nameOf });
  // What it names to be taken or attacked.
  for (const id of list(order.regions)) {
    const region = atlas.indexOf.get(id);
    if (region === undefined) continue;
    meets(holders.holder(region), holders.land(region), named(region), { leave: false });
  }
  if (clean(order.target)) meets(order.target, "", "", { leave: false });
  // Where it sends them: each place on the way, the one place, a line's places and each formation's own place in one drawn.
  for (const place of list(order.via)) meetsAt(place);
  meetsAt(order.to);
  for (const place of list(order.path)) meetsAt(place);
  for (const place of Object.values(order.slots && typeof order.slots === "object" ? order.slots : {})) meetsAt(place);
  return [...found.values()];
};

// The incursions formations make where they stand, by the rule above: the countries at peace with their owner on
// whose ground (each place of `places`, [lng, lat]) they stand without leave. The caller asks it only of formations
// that are conquering or attacking (run.js), or are about to be put in such a mode (GameUI/forcesRoom.jsx).
// Returns [{ name, regions }] as incursionsOf does.
export const incursionsWhere = (places, { owner = "", relations, atlas, holders, holderAt = null, nameOf = null } = {}) => {
  if (!readyFor({ owner, relations, atlas, holders })) return [];
  const { found, meetsAt } = finder({ owner, relations, atlas, holders, holderAt, nameOf });
  for (const place of list(places)) meetsAt(place);
  return [...found.values()];
};

// Who holds each region as a run begins, and as the run changes it.
//   controllerOf(id)  whose land it is on the map
//   sovereignOf(id)   its lawful owner (its controller where nobody says otherwise)
//   groupOf(id)       the group in whose area it lies, or ""
//   isGroup(name)     whether a name is a group's
export const holdersOf = (atlas, { controllerOf = null, sovereignOf = null, groupOf = null, isGroup = null } = {}) => {
  const count = atlas.regions.length;
  const land = new Array(count);
  const sovereign = new Array(count);
  const group = new Array(count);
  for (let region = 0; region < count; region += 1) {
    const id = atlas.regions[region].id;
    land[region] = clean(typeof controllerOf === "function" ? controllerOf(id) : "");
    sovereign[region] = clean(typeof sovereignOf === "function" ? sovereignOf(id) : "") || land[region];
    group[region] = clean(typeof groupOf === "function" ? groupOf(id) : "");
  }
  const groups = new Set();
  let version = 0;
  return {
    // What a checkpoint keeps (run.js), and the same put back: who holds each region now, and the groups founded.
    kept: () => ({ land, sovereign, group, groups }),
    resume: (was) => {
      for (let region = 0; region < count; region += 1) {
        land[region] = was.land[region];
        sovereign[region] = was.sovereign[region];
        group[region] = was.group[region];
      }
      groups.clear();
      for (const name of was.groups) groups.add(name);
      version += 1;
    },
    holder: (region) => group[region] || land[region] || "",
    land: (region) => land[region] ?? "",
    sovereign: (region) => sovereign[region] ?? "",
    group: (region) => group[region] ?? "",
    isGroup: (name) => groups.has(nameKey(name)) || (typeof isGroup === "function" && isGroup(clean(name)) === true),
    // A group the run itself founded (a country's force on another's land).
    found: (name) => groups.add(nameKey(name)),
    setLand: (region, name) => {
      land[region] = clean(name);
      version += 1;
    },
    setGroup: (region, name) => {
      group[region] = clean(name);
      version += 1;
    },
    version: () => version,
  };
};
