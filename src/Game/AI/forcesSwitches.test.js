// Run: node --test src/Game/AI/forcesSwitches.test.js
// The scenario designer's switches as the forces engine reads them: each does what it says, and with each at its
// default the war is the one it always was.
import test from "node:test";
import assert from "node:assert/strict";
import { plainStaff } from "../../runtime/forces/staff.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { menOfPeople, runTurnForces } from "./forcesTurn.js";
import { settingFrom } from "./forcesTurnCore.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland" };
const atWar = [war("Aland", "Borduria", { startedDate: "1941-06-01" })];

// A world as a turn finds it, and what the engine is told of it (countries nobody plays led by the plain staff).
const turnOf = (kit, { wars = kit.wars, players = [], readers = {}, ...more } = {}) => ({
  command: plainStaff,
  world: { forces: kit.forces, wars, fortifications: kit.fortifications, unitTypes: [] },
  atlas: kit.atlas,
  cities: more.cities ?? [],
  readers: {
    controllerOf: (id) => kit.map.owners.get(id) ?? "",
    sovereignOf: (id) => kit.map.owners.get(id) ?? "",
    groupAreas: {},
    isGroup: () => false,
    groupOwnerOf: () => "",
    strengthOf: () => 0,
    militaryOf: () => null,
    ...readers,
  },
  fromDate: "1941-06-22",
  toDate: "1941-07-22",
  seed: "campaign|4|1941-06-22",
  era: 2,
  players,
  ...more,
});
const ownedBy = (result, owner) => result.forces.formations.filter((formation) => formation.owner === owner);

// ---- land 0 is no army ----------------------------------------------------------------------------------------

test("land 0 is no army: a country that keeps none can give no men at all, whatever its people", () => {
  const readers = { peopleOf: () => 4e7, militaryOf: (name) => (name === "Borduria" ? { land: 0 } : name === "Cisland" ? { land: 30 } : null) };
  const menOf = menOfPeople(readers, { military: true });
  assert.equal(menOf("Borduria"), 0);
  assert.equal(menOf("Cisland"), 4e7 * 0.12);
  assert.equal(menOf("Aland"), 4e7 * 0.12);
  // (Where the scenario does not count countries' figures, nobody's land figure is read.)
  assert.equal(menOfPeople(readers, { military: false })("Borduria"), 4e7 * 0.12);
});

test("land 0 is no army: at war, its staff calls nobody up and the story raises nobody, and its placed troops fight on", async () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  kit.stand("Aland", 0, 0);
  const placed = kit.stand("Borduria", 0, 2);
  const events = [{ id: "e1", date: "1941-07-02", title: "A levy", impacts: { forces: ["raise~Borduria~2"] } }];
  const people = { peopleOf: () => 4e7, strengthOf: () => 2 };
  const armed = await runTurnForces(turnOf(kit, { players: ["Aland"], events, warsAfter: atWar, readers: people }));
  assert.ok(ownedBy(armed, "Borduria").length > 1, "with an army, Borduria calls men up for its war");
  const none = await runTurnForces(turnOf(kit, { players: ["Aland"], events, warsAfter: atWar, readers: { ...people, militaryOf: (name) => (name === "Borduria" ? { land: 0 } : null) } }));
  assert.deepEqual(ownedBy(none, "Borduria").map((formation) => formation.id), [placed.id], "only the formation its author placed");
  assert.ok(!none.forces.callups.some((callup) => callup.owner === "Borduria"));
  assert.equal(none.storyOrders[0].done, false, "the story's levy raises nobody");
});

// ---- the scenario's manpower share ----------------------------------------------------------------------------

test("the scenario's manpower share is every country's, and a country's own counts only where it is more", () => {
  const own = { Aland: 40, Borduria: 20 };
  const readers = { peopleOf: () => 1e6, militaryOf: (name) => (own[name] ? { manpowerShare: own[name] } : null) };
  const scenario = menOfPeople(readers, { military: true, share: 30 });
  assert.equal(scenario("Cisland"), 300000, "the scenario's share, for one with none of its own");
  assert.equal(scenario("Aland"), 400000, "its own, more");
  assert.equal(scenario("Borduria"), 300000, "its own, less: the scenario's is the floor");
  // None given: the game's twelve, as always.
  assert.equal(menOfPeople(readers, { military: true })("Cisland"), 120000);
  assert.equal(menOfPeople(readers, { military: true, share: null })("Borduria"), 200000);
});

test("the scenario's manpower share reaches the war: a country with too few men under it calls nobody up", async () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  kit.stand("Aland", 0, 0);
  kit.stand("Borduria", 0, 2);
  const readers = { peopleOf: () => 1e6, strengthOf: () => 2 };
  const plenty = await runTurnForces(turnOf(kit, { players: ["Aland"], readers }));
  assert.ok(ownedBy(plenty, "Borduria").length > 1, "at the game's twelve, its people give men to call up");
  const few = await runTurnForces(turnOf(kit, { players: ["Aland"], readers, manpowerShare: 1 }));
  assert.equal(ownedBy(few, "Borduria").length, 1, "at one in a hundred they give not one formation's worth");
});

test("the setting reads the scenario's share from its war settings", () => {
  const kit = worldOf({ layout: ["AB"], legend });
  const world = { forces: kit.forces, wars: [], fortifications: [], unitTypes: [], countryStats: { Aland: { population: { total: 1e6 } } }, warSettings: { manpowerShare: 25 } };
  const setting = settingFrom({ world, game: { gameDate: "1941-06-22" }, front: { baseOwners: kit.map.owners, map: { cities: [] } }, atlas: kit.atlas });
  assert.equal(setting.manpowerShare, 25);
  assert.equal(setting.menOf("Aland"), 250000);
});
