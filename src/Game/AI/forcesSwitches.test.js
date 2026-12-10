// Run: node --test src/Game/AI/forcesSwitches.test.js
// The scenario designer's switches as the forces engine reads them: each does what it says, and with each at its
// default the war is the one it always was.
import test from "node:test";
import assert from "node:assert/strict";
import { createForcesRun } from "../../runtime/forces/run.js";
import { plainStaff } from "../../runtime/forces/staff.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { forcesInput, menOfPeople, runTurnForces } from "./forcesTurn.js";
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

// ---- the muster switch ----------------------------------------------------------------------------------------

// A country at war calling up over a long curve: how many of its call-up have come in after the period.
const levy = async (mechanics) => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  kit.stand("Aland", 0, 0);
  kit.stand("Borduria", 0, 2);
  // (Its curve: a tenth on the 50th day, all of it on the 400th.)
  const table = Array.from({ length: 400 }, (_, day) => Math.min(1, ((day + 1) / 400) ** 2));
  const result = await runTurnForces(turnOf(kit, { players: ["Aland"], readers: { peopleOf: () => 4e7, strengthOf: () => 2, musterOf: () => ({ table }) }, mechanics }));
  return { came: ownedBy(result, "Borduria").length - 1, coming: result.forces.callups.filter((callup) => callup.owner === "Borduria").reduce((sum, callup) => sum + callup.want - callup.raised, 0) };
};

test("the muster switch: on, a call-up comes in over its curve; off, all of it at once", async () => {
  const on = await levy({ muster: true });
  assert.ok(on.coming > 0, "on, most of it is still to come");
  assert.deepEqual(await levy(null), on, "on is the switch's default");
  const off = await levy({ muster: false });
  assert.equal(off.coming, 0, "off, nothing is still to come");
  assert.equal(off.came, on.came + on.coming, "all of it is there");
});

test("the setting reads the muster switch from the scenario's war settings", () => {
  const kit = worldOf({ layout: ["AB"], legend });
  const setting = (warSettings) => settingFrom({ world: { forces: kit.forces, wars: [], unitTypes: [], warSettings }, game: { gameDate: "1941-06-22" }, front: { baseOwners: kit.map.owners, map: { cities: [] } }, atlas: kit.atlas });
  assert.equal(setting(undefined).mechanics.muster, true);
  assert.equal(setting({ mechanics: { muster: false } }).mechanics.muster, false);
});

// ---- the fatigue switch ---------------------------------------------------------------------------------------

// Aland's army sent to take Borduria's ground, one of its formations come to the period tired.
const invasion = () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  const troops = [kit.stand("Aland", 0, 0, { north: 0.1 }), kit.stand("Aland", 0, 0, { north: -0.1 })];
  kit.forces = { ...kit.forces, formations: kit.forces.formations.map((formation, at) => (at === 0 ? { ...formation, tired: 0.6 } : formation)) };
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  return kit;
};

test("the fatigue switch: on, troops tire as they march and fight; off, nobody tires, and one that came tired is fresh", async () => {
  const tiredness = (result) => result.forces.formations.filter((formation) => formation.owner === "Aland").map((formation) => formation.tired);
  const on = await runTurnForces(turnOf(invasion(), { players: ["Aland", "Borduria"], toDate: "1941-06-25", mechanics: { fatigue: true } }));
  assert.ok(tiredness(on).some((tired) => tired > 0), "on, they are tired");
  const plain = await runTurnForces(turnOf(invasion(), { players: ["Aland", "Borduria"], toDate: "1941-06-25" }));
  assert.deepEqual(plain.forces, on.forces, "on is the switch's default");
  const off = await runTurnForces(turnOf(invasion(), { players: ["Aland", "Borduria"], toDate: "1941-06-25", mechanics: { fatigue: false } }));
  assert.ok(tiredness(off).length > 0 && tiredness(off).every((tired) => tired === 0), "off, nobody is");
});

// ---- the walls switch -----------------------------------------------------------------------------------------

// Aland's army sent east across a line Borduria drew, one nobody passes (level 10).
const walled = () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  kit.fortifications = [{ id: "wall-1", name: "the Line", owner: "Borduria", level: 10, points: [[kit.place(0, 1)[0] - 0.05, 52.2], [kit.place(0, 1)[0] - 0.05, 51.3]], breaches: [], wear: [] }];
  const troops = [0, 1, 2].map((index) => kit.stand("Aland", 0, 0, { east: 0.3, north: (index - 1) * 0.02, mode: "attack" }));
  kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: kit.place(0, 2) });
  return kit;
};

test("the walls switch: on, a drawn line bars the way; off, it counts for nothing, and the world keeps it as it was", async () => {
  const kit = walled();
  const wall = kit.place(0, 1)[0] - 0.05;
  const east = (result) => result.forces.formations.filter((formation) => formation.owner === "Aland").map((formation) => formation.lng > wall);
  const on = await runTurnForces(turnOf(kit, { players: ["Aland", "Borduria"], toDate: "1941-07-02" }));
  assert.ok(east(on).every((past) => !past), "on, nobody is past it");
  const off = await runTurnForces(turnOf(walled(), { players: ["Aland", "Borduria"], toDate: "1941-07-02", mechanics: { walls: false } }));
  assert.ok(east(off).some((past) => past), "off, they march through where it stands");
  assert.deepEqual(off.fortifications, kit.fortifications, "the line itself is handed back as it came");
});

// ---- the attrition switch -------------------------------------------------------------------------------------

test("the attrition switch reaches the run from the scenario's war settings, as fatigue and walls do", () => {
  const kit = worldOf({ layout: ["AB"], legend });
  const setting = (warSettings) => settingFrom({ world: { forces: kit.forces, wars: [], unitTypes: [], warSettings }, game: { gameDate: "1941-06-22" }, front: { baseOwners: kit.map.owners, map: { cities: [] } }, atlas: kit.atlas });
  const input = (warSettings) => forcesInput(turnOf(kit, { mechanics: setting(warSettings).mechanics }));
  const on = input(undefined);
  assert.deepEqual([on.attrition, on.fatigue, on.walls], [true, true, true]);
  const off = input({ mechanics: { attrition: false, fatigue: false, walls: false } });
  assert.deepEqual([off.attrition, off.fatigue, off.walls], [false, false, false]);
});

// ---- the air transport switch ---------------------------------------------------------------------------------

test("the air transport switch reaches the run: read on the page, sent as data, and gating every airlift there", () => {
  const kit = worldOf({ layout: ["AB"], legend });
  const setting = (more) => settingFrom({ world: { forces: kit.forces, wars: [], unitTypes: [] }, game: { gameDate: "1941-06-22" }, front: { baseOwners: kit.map.owners, map: { cities: [] } }, atlas: kit.atlas, ...more });
  assert.equal(setting({}).airTransport, true, "on unless it is switched off");
  assert.equal(setting({ airTransport: false }).airTransport, false);
  assert.equal(forcesInput(turnOf(kit, {})).airTransport, true);
  assert.equal(forcesInput(turnOf(kit, { airTransport: setting({ airTransport: false }).airTransport })).airTransport, false);
});

// ---- the same war, every time -----------------------------------------------------------------------------------

test("with every switch off the war is the same every time, and a run gone on with from a checkpoint is the run fought whole", () => {
  const kit = walled();
  kit.forces = { ...kit.forces, formations: kit.forces.formations.map((formation, at) => (at === 0 ? { ...formation, tired: 0.6 } : formation)) };
  kit.stand("Borduria", 0, 2);
  const zones = [{ id: "steppe", name: "Steppe", rings: [[[18, 49], [26, 49], [26, 54], [18, 54], [18, 49]]], blendKm: 0, transitionDays: 0, seasons: [{ name: "Long winter", start: "01-01", end: "12-31", weather: { blizzard: 1 }, effects: {} }] }];
  const inputOf = () => forcesInput(turnOf(kit, {
    readers: { peopleOf: () => 4e7, strengthOf: () => 2, militaryOf: (name) => (name === "Borduria" ? { land: 0 } : null), musterOf: () => ({ table: [0.1, 0.2, 0.5, 1] }) },
    weather: { seed: "campaign", zones },
    manpowerShare: 20,
    mechanics: { muster: false, fatigue: false, walls: false, attrition: false },
    airTransport: false,
  }));
  const whole = createForcesRun(inputOf());
  let checkpoint = null;
  for (let day = 0; day < 12; day += 1) {
    if (day === 5) checkpoint = whole.checkpoint();
    whole.step();
  }
  const again = createForcesRun(inputOf());
  for (let day = 0; day < 12; day += 1) again.step();
  assert.equal(JSON.stringify(again.result()), JSON.stringify(whole.result()), "the same war twice");
  const resumed = createForcesRun(inputOf(), checkpoint);
  for (let day = 5; day < 12; day += 1) resumed.step();
  assert.equal(JSON.stringify(resumed.result()), JSON.stringify(whole.result()), "gone on with from the sixth morning");
});
