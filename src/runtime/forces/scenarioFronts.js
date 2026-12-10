/*! Open Historia — forces: the fronts a scenario begins with, stood up on the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A scenario's author lists the fronts its game begins with (the Workshop's
// Fronts tab; runtime/fronts/scenarioFronts.js keeps the list): who faces whom,
// whether they are at war, how many formations each side stands there, and
// what each side is told. The old engine built battlefields of them. The
// forces engine has none: here a front is formations standing on the border,
// where the two sides' ground meets, dug in, under the orders their stance
// says, from the first day.
//
//   the line       each member of a side holds its own stretch of the border
//                  with the other side: the places that border may be crossed
//                  at, a little back from it on its own ground (staff.js
//                  borderLine), region by region
//   the troops     as many as the author said for a member, where he said;
//                  the rest of the side as many as he said for the side, shared
//                  among them by the length of their stretches, or, where he
//                  said none, as many as hold the line as one (staff.js
//                  lineWants). A member's own formations nearest the line go
//                  first; where it has too few, more are raised on the line
//                  itself, as the old engine raised them for a front. Save for
//                  a member whose author placed its army (EXACTLY AS PLACED:
//                  runtime/startingForces.js), or that keeps none: it stands
//                  only its own, and nothing is raised for it
//   the order      "hold" holds the line, "dig in" digs in along it, "advance"
//                  takes the other side's regions on the border. A country
//                  somebody plays is given it as his own order, to change as he
//                  likes; one nobody plays as the story's, which its staff
//                  does not take back for plans of its own
//   the stance     of a country nobody plays at war: the posture its staff
//                  fights under from the game's first day (defend for "dig
//                  in", attack for "advance"), kept with the forces as the
//                  story's postures are (state.js `postures`). It stands until
//                  an event changes it: a posture the story gives that
//                  country, or its being at war no more (forcesTurn.js).
//                  "hold", the Workshop's own for a front not yet told
//                  otherwise, is the opening order only: its staff then
//                  fights by its own judgement (staff.js judgedPosture), so
//                  that a front left as it was added does not keep both sides
//                  passive for the whole war
//   the war        a front at war with no war between its sides in the ledger
//                  has one written (fronts/scenarioFronts.js scenarioFrontWars)
//   the generals   the names the author gave a side's generals, in the order
//                  of their commands (the northernmost or westernmost first):
//                  the side's formations on the front, taken along it from
//                  that end, are shared out among them in as many stretches,
//                  and each stretch is an army of its country's named for the
//                  front (or as the author named that army), under its
//                  general (state.js withArmy; the war room shows them by
//                  these names). A command left unnamed is left as loose
//                  formations
//   groups         a side's member may be a group: its stretch is the border of
//                  the area it controls (`holderOf` says a region in its area is
//                  its), and its formations stand there as a country's do
//
// Done once, when a game made from the scenario is first opened, with no
// request to any model (Game/AI/gameplay.js maybeOpenScenarioFronts).
//
// Pure, the same on every machine, and runs in bare node.

import { memberCount, normalizeScenarioFronts, scenarioFrontWars } from "../fronts/scenarioFronts.js";
import { FIELD_WORKS_MOST, STOCK_DAYS } from "./constants.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { borderLine, lineWants } from "./staff.js";
import { PATH_POINTS_MOST, formationRecord, normalizeForces, withArmy, withFormations, withOrder } from "./state.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// The stance a staff fights under, for what a front's side is told: none for "hold", the opening order only.
export const STANCE_POSTURES = Object.freeze({ hold: "", "dig in": "defend", advance: "attack" });
// The stances a scenario's author gave the sides of its fronts (world.scenarioFronts), as a staff's stance (staff.js
// createStaff `stanceOf`): (name) => the posture of its side's stance (STANCE_POSTURES), "" for a country no front names.
// The first front that names a country says. A staff fights under it where the story has told it nothing that stands
// (the world's postures, among them the ones stood up with the fronts on the game's first day: scenarioFrontsOnForces).
export const scenarioStances = (fronts) => {
  const told = new Map();
  for (const front of normalizeScenarioFronts(fronts)) {
    for (const side of [0, 1]) {
      const posture = STANCE_POSTURES[front.stance[side]] ?? "";
      if (!posture) continue;
      for (const name of front.sides[side]) if (nameKey(name) && !told.has(nameKey(name))) told.set(nameKey(name), posture);
    }
  }
  return (name) => told.get(nameKey(name)) ?? "";
};
// The orders a front's side stands under, for what it is told.
const ORDER_OF_STANCE = Object.freeze({ hold: "hold", "dig in": "dig", advance: "take" });

// Shared out by weights, whole numbers that add up to the count.
const shareBy = (count, weights) => {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0)) return weights.map(() => 0);
  const shares = weights.map((weight) => Math.floor((count * weight) / total));
  let left = count - shares.reduce((sum, share) => sum + share, 0);
  const order = weights.map((weight, at) => [(count * weight) / total - shares[at], at]).sort((one, other) => other[0] - one[0] || one[1] - other[1]);
  for (const [, at] of order) {
    if (left <= 0) break;
    shares[at] += 1;
    left -= 1;
  }
  return shares;
};

// A member's stretch of the border with the other side: { places, km, theirs, paths } (its line's places in the order
// of its regions, the length of the border, the other side's regions on it by their indices, and each region's own
// part of the line), or null where the member holds no region on a border with the other side: then that member
// stands nobody on this front. `others`: the other side's names, as nameKey keys them. (Exported for the Workshop's
// opening preview, which draws each stretch and names a pair that shares no border: Editor/warPreview.js.)
export const stretchOf = (atlas, era, holderOf, member, others) => {
  const key = nameKey(member);
  const enemys = (region) => others.has(nameKey(holderOf(region)));
  const places = [];
  const paths = [];
  const theirs = new Set();
  let km = 0;
  atlas.regions.forEach((region, index) => {
    if (nameKey(holderOf(index)) !== key) return;
    const line = borderLine({ atlas, era }, index, enemys);
    if (!line) return;
    places.push(...line.path);
    paths.push(line.path);
    km += line.km;
    for (const at of region.links) {
      const link = atlas.links[at];
      const other = link.a === index ? link.b : link.a;
      if (link.kind === "land" && enemys(other)) theirs.add(other);
    }
  });
  return places.length > 0 ? { places, km, theirs: [...theirs].sort((one, other) => one - other), paths } : null;
};

// So many places along a stretch, spread evenly over it.
const spread = (places, count) => Array.from({ length: count }, (_, at) => places[Math.min(places.length - 1, Math.floor(((at + 0.5) * places.length) / count))]);

// At most PATH_POINTS_MOST of a stretch's places, for a line to hold.
const lineOf = (places) => (places.length <= PATH_POINTS_MOST ? places : spread(places, PATH_POINTS_MOST));

// A side's formations on a front made the armies of its generals (`names`, in the order of their commands: the
// northernmost or westernmost body first): taken along the front from that end (west to east where the front runs
// wider east and west than north and south, else north to south), shared out in as many stretches as there are names,
// and each stretch an army of each country in it, named for the front, under that general. A stretch whose general has
// no name is left as it is. `armies`: what the author called each command's army, in the same order ("" the front's name).
const withGenerals = (forces, units, names, frontName, atlas, armies = []) => {
  if (!names.some(Boolean) || units.length === 0) return forces;
  const wanted = new Set(units);
  const mine = forces.formations.filter((formation) => wanted.has(formation.id));
  if (mine.length === 0) return forces;
  const lngs = mine.map((formation) => formation.lng);
  const lats = mine.map((formation) => formation.lat);
  const middle = (Math.min(...lats) + Math.max(...lats)) / 2;
  const wide = kmBetween(Math.min(...lngs), middle, Math.max(...lngs), middle, atlas.measure);
  const tall = kmBetween(lngs[0], Math.min(...lats), lngs[0], Math.max(...lats), atlas.measure);
  const along = [...mine].sort((one, other) => (wide >= tall ? one.lng - other.lng : other.lat - one.lat) || (one.id < other.id ? -1 : 1));
  const commands = Math.min(names.length, along.length);
  const shares = shareBy(along.length, Array.from({ length: commands }, () => 1));
  let next = forces;
  let from = 0;
  shares.forEach((share, command) => {
    const stretch = along.slice(from, from + share);
    from += share;
    const general = clean(names[command]);
    if (!general) return;
    const owners = [...new Set(stretch.map((formation) => formation.owner))];
    const name = clean(armies[command]) || frontName;
    for (const owner of owners) [next] = withArmy(next, { owner, name, general, units: stretch.filter((formation) => formation.owner === owner).map((formation) => formation.id) });
  });
  return next;
};

// A new game's forces with its scenario's fronts stood up on them, and the wars they are fought in.
//   forces    the forces as the game first finds them (begin.js: every country's army at home)
//   fronts    the scenario's fronts, read (fronts/scenarioFronts.js normalizeScenarioFronts)
//   atlas     the map as the engine knows it
//   holderOf  (region index) => who holds it
//   wars      the war ledger
//   players   the countries people play
//   date      the game's first day
//   era       the era of the game's date
//   menOf     (name) => all the men its people can give under arms (Game/AI/forcesTurn.js menOfPeople): a member that
//             keeps no army (none at all: land 0) has none raised on the line, only its own formations stood there
//   asPlaced  (name) => whether the scenario's author placed its army (begin.js placedArmsOf): likewise, only its own
// Returns { forces, wars, stood: [{ front, owner, count, raised, stance }] }: `wars` the ledger with the fronts' wars
// written into it.
export const scenarioFrontsOnForces = ({ forces, fronts = [], atlas, holderOf, wars = [], players = [], date = "", era = 2, menOf = null, asPlaced = null } = {}) => {
  const played = new Set(list(players).map(nameKey));
  const keepsNone = (name) => (typeof menOf === "function" && !(Number(menOf(name)) > 0)) || (typeof asPlaced === "function" && asPlaced(name) === true);
  let next = normalizeForces(forces);
  const postures = [];
  const stood = [];
  const ledger = [...list(wars), ...scenarioFrontWars(fronts, wars, date)];
  for (const front of list(fronts)) {
    for (const side of [0, 1]) {
      const others = new Set(front.sides[1 - side].map(nameKey));
      const stance = front.stance[side];
      const stretches = front.sides[side].map((member) => ({ member, stretch: stretchOf(atlas, era, holderOf, member, others) })).filter((entry) => entry.stretch);
      if (stretches.length === 0) continue;
      const before = stood.length;
      // (A member its author gave a count of its own stands that many; the rest of the side share the side's.)
      const said = stretches.map(({ member }) => memberCount(front, side, member));
      const rest = stretches.filter((_, at) => !(said[at] > 0));
      const asked = front.troops[side] > 0 ? front.troops[side] : rest.reduce((sum, entry) => sum + lineWants({ era }, entry.stretch.km), 0);
      const shared = shareBy(asked, rest.map((entry) => entry.stretch.places.length));
      const counts = stretches.map((entry, at) => (said[at] > 0 ? said[at] : shared[rest.indexOf(entry)]));
      stretches.forEach(({ member, stretch }, at) => {
        const count = counts[at];
        if (!(count > 0)) return;
        const key = nameKey(member);
        const middle = stretch.places[Math.floor(stretch.places.length / 2)];
        const spelled = next.formations.find((formation) => nameKey(formation.owner) === key)?.owner ?? clean(member);
        // Its own nearest the line first, and those already on a front of the scenario's left where they stand.
        const taken = new Set(stood.flatMap((entry) => entry.units));
        const own = next.formations
          .filter((formation) => nameKey(formation.owner) === key && formation.kind !== "garrison" && !taken.has(formation.id))
          .map((formation) => [kmBetween(formation.lng, formation.lat, middle[0], middle[1], atlas.measure), formation])
          .sort((one, other) => one[0] - other[0] || (one[1].id < other[1].id ? -1 : 1))
          .slice(0, count)
          .map(([, formation]) => formation);
        const places = spread(stretch.places, count);
        const moved = new Map(own.map((formation, index) => [formation.id, places[index]]));
        next = normalizeForces({
          ...next,
          formations: next.formations.map((formation) => (moved.has(formation.id)
            ? formationRecord({ ...formation, lng: moved.get(formation.id)[0], lat: moved.get(formation.id)[1], works: Math.max(formation.works, FIELD_WORKS_MOST), mode: "defend", state: "ready" })
            : formation)),
        });
        // (Too few of its own: the rest raised on the line.)
        const [raisedForces, raised] = withFormations(next, (keepsNone(member) ? [] : places.slice(own.length)).map((place) => ({ owner: spelled, kind: "infantry", lng: place[0], lat: place[1], strength: 100, stock: STOCK_DAYS[era] ?? STOCK_DAYS[2], works: FIELD_WORKS_MOST, mode: "defend" })));
        next = raisedForces;
        const units = [...own.map((formation) => formation.id), ...raised.map((formation) => formation.id)];
        if (units.length === 0 && keepsNone(member)) return;
        const kind = front.war ? ORDER_OF_STANCE[stance] ?? "hold" : stance === "dig in" ? "dig" : "hold";
        const by = played.has(key) ? "player" : "story";
        const given = kind === "take"
          ? { owner: spelled, by, kind, units, regions: stretch.theirs.map((region) => atlas.regions[region].id) }
          : { owner: spelled, by, kind, units, path: lineOf(stretch.places) };
        const [ordered] = withOrder(next, given, { date });
        next = ordered;
        if (front.war && !played.has(key) && STANCE_POSTURES[stance]) postures.push({ owner: spelled, posture: STANCE_POSTURES[stance], since: clean(date) });
        stood.push({ front: front.name, owner: spelled, count: units.length, raised: raised.length, stance, units });
      });
      // (Its generals: the armies its formations there are put in.)
      next = withGenerals(next, stood.slice(before).flatMap((entry) => entry.units), list(front.generals?.[side]), clean(front.name), atlas, list(front.armies?.[side]));
    }
  }
  next = normalizeForces(postures.length > 0 ? { ...next, postures: [...next.postures, ...postures] } : next);
  return { forces: next, wars: ledger, stood: stood.map(({ units: _units, ...entry }) => entry) };
};
