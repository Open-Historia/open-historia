/*! Open Historia — forces: who fights whom, who may go where, and who holds what © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The old engine seated every war at a table for two: a battlefield had a side
// A and a side B, and a third party's land was a wall. Here there are no
// sides. Two formations are enemies when their owners are on opposite sides of
// a war that is being fought, and that is asked of each pair, so any number of
// countries and groups can fight in the same place, each against its own
// enemies.
//
//   relationsOf({ wars, access, kinOf, incursion })
//     hostile(a, b)     at war with each other, the war being fought; or one
//                       making an incursion on the other (below)
//     together(a, b)    one and the same, kin (a group and the country whose
//                       force it is), or on the same side of a war still open
//     feeds(a, host)    whether host's ground and supply lines feed a's troops:
//                       its own side's, or a host that has given it leave
//     mayEnter(a, host) whether a's troops may go onto host's ground: its own,
//                       its kin's, an enemy's (that is what an invasion is), a
//                       co-belligerent's, or one that has given it leave
//     atWar(name), enemiesOf(name), fought   the wars alone
//
//   incursionsOf(order, { owner, relations, atlas, holders, holderAt })
//                       the countries at peace with an order's owner whose
//                       ground or troops it sends troops to take or attack
//
// AN INCURSION. "annexing a region or taking territory shouldnt by default
// start war, that should be something the ai is asked if they declare war
// because of it" (the owner, 2026-11-26). An order to take or attack what a
// country at peace holds is carried out: while it stands, its owner and that
// country are hostile to each other on the ground (their troops fight where
// they meet, and the ground the order's troops walk over is taken), and they
// are at war with nobody for it. A war is only ever the ledger's: whether the
// country the ground was taken from goes to war over it is the story's to say
// (Game/AI/incursionsPrompt.js).
//
// And one reading of who holds what, for everything that asks:
//
//   holdersOf(atlas, { controllerOf, sovereignOf, groupOf, isGroup })
//     holder(region)    who holds it: the group in whose area it lies, else its controller
//     land(region)      the country whose land it is on the map (its controller)
//     sovereign(region) its lawful owner
//     set...            the engine's own changes of hands during a run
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
//               the run's own reading of the orders that stand (run.js)
export const relationsOf = ({ wars = [], access = null, kinOf = null, incursion = null } = {}) => {
  const enemies = new Map();
  const partners = new Map();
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
    if (status !== FOUGHT) continue;
    fought.push({ id: clean(war?.id), sideA, sideB });
    for (const one of sideA) {
      for (const other of sideB) {
        if (one === other) continue;
        add(enemies, one, other);
        add(enemies, other, one);
      }
    }
  }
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
  const hostile = (a, b) => {
    const one = nameKey(a);
    const other = nameKey(b);
    if (!one || !other || one === other) return false;
    if (enemies.get(one)?.has(other) === true) return true;
    return typeof incursion === "function" && (incursion(one, other) === true || incursion(other, one) === true);
  };
  const together = (a, b) => {
    const one = nameKey(a);
    const other = nameKey(b);
    if (!one || !other) return false;
    if (one === other) return true;
    if (enemies.get(one)?.has(other)) return false;
    return kin(a) === other || kin(b) === one || partners.get(one)?.has(other) === true;
  };
  const mayEnter = (a, host) => {
    if (!nameKey(host)) return true;
    return together(a, host) || hostile(a, host) || (typeof access === "function" && access(a, host) === true);
  };
  // Whether a host's ground and lines feed a's troops: one of its own side's, or one that has given it leave
  // to be there (a base in an ally's country) and is not its enemy.
  const feeds = (a, host) => together(a, host) || (typeof access === "function" && Boolean(nameKey(host)) && !hostile(a, host) && access(a, host) === true);
  // The wars being fought in which a name is on one side, and those it fights in them.
  const enemiesOf = (name) => [...(enemies.get(nameKey(name)) ?? [])];
  const atWar = (name) => (enemies.get(nameKey(name))?.size ?? 0) > 0;
  return { hostile, together, feeds, mayEnter, enemiesOf, atWar, fought };
};

// The incursions an order makes: the countries at peace with its owner whose ground it sends troops to take, or
// whose troops or ground it sends them to attack. While it stands its owner and each of them are hostile on the
// ground (run.js), and the engine carries it out; a person is told first (GameUI/forcesRoom.jsx). An order to move,
// hold or fall back makes none: going onto a country's ground without its leave is asked about as that.
//   order      { kind, regions, to, target } as the war room gives it (ops.js)
//   relations  relationsOf, of the wars alone
//   atlas      the engine's map (atlas.js): indexOf, regions, regionAt
//   holders    holdersOf: who holds each region
//   holderAt   (place, region) => who holds that place, inside the region (the ground the troops have taken), where
//              it is known
// Returns [{ name, regions }]: each holder once, as the order first names it, with the names of the regions of its
// that the order names. [] where the order makes none.
export const incursionsOf = (order, { owner = "", relations, atlas, holders, holderAt = null } = {}) => {
  if (!nameKey(owner) || !relations || !atlas || !holders) return [];
  if (order?.kind !== "take" && order?.kind !== "attack") return [];
  const found = new Map();
  // A holder at peace with the owner: not its own side's, and not an enemy already (on whose ground, or the
  // country's whose land it is, the engine goes on as it always did).
  const meets = (holder, land, regionName) => {
    if (!nameKey(holder) || relations.together(owner, holder)) return;
    if (relations.hostile(owner, holder) || (nameKey(land) && relations.hostile(owner, land))) return;
    const key = nameKey(holder);
    if (!found.has(key)) found.set(key, { name: clean(holder), regions: [] });
    const entry = found.get(key);
    if (regionName && !entry.regions.includes(regionName)) entry.regions.push(regionName);
  };
  for (const id of list(order.regions)) {
    const region = atlas.indexOf.get(id);
    if (region === undefined) continue;
    meets(holders.holder(region), holders.land(region), clean(atlas.regions[region]?.name));
  }
  if (order.kind === "attack" && list(order.regions).length === 0) {
    if (clean(order.target)) meets(order.target, "", "");
    else if (Array.isArray(order.to)) {
      const region = atlas.regionAt(order.to[0], order.to[1]);
      if (region >= 0) {
        const at = typeof holderAt === "function" ? clean(holderAt(order.to, region)) : "";
        meets(at || holders.holder(region), holders.land(region), clean(atlas.regions[region]?.name));
      }
    }
  }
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
  return {
    holder: (region) => group[region] || land[region] || "",
    land: (region) => land[region] ?? "",
    sovereign: (region) => sovereign[region] ?? "",
    group: (region) => group[region] ?? "",
    isGroup: (name) => groups.has(nameKey(name)) || (typeof isGroup === "function" && isGroup(clean(name)) === true),
    // A group the run itself founded (a country's force on another's land).
    found: (name) => groups.add(nameKey(name)),
    setLand: (region, name) => {
      land[region] = clean(name);
    },
    setGroup: (region, name) => {
      group[region] = clean(name);
    },
  };
};
