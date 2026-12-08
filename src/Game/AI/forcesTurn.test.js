// Run: node --test src/Game/AI/forcesTurn.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createCommander } from "../../runtime/forces/planner.js";
import { plainStaff } from "../../runtime/forces/staff.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { FORCES_MARK, forcesMoments, forcesOnEvents, forcesSpan, runTurnForces, stripForcesOps } from "./forcesTurn.js";
import { wingsFromUnits } from "../../runtime/forces/airForces.js";
import { withWings } from "../../runtime/forces/state.js";
import { carriedOverSet } from "../../runtime/unitTypeSets.js";
import { normalizeUnits } from "../../runtime/gameState.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland" };
const atWar = [war("Aland", "Borduria", { startedDate: "1941-06-01" })];

// A world as a turn finds it, and what the engine is told of it. (Countries nobody plays are led here by the
// plain staff, so that these tests are of the turn and not of what the commander has learnt: planner.test.js.)
const turnOf = (kit, { wars = kit.wars, players = [], ...more } = {}) => ({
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
  },
  fromDate: "1941-06-22",
  toDate: "1941-07-22",
  seed: "campaign|4|1941-06-22",
  era: 2,
  players,
  ...more,
});

const invasion = () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  const troops = [kit.stand("Aland", 0, 0, { north: 0.1 }), kit.stand("Aland", 0, 0, { north: -0.1 })];
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  return kit;
};

test("a turn's span: its days, their dates, and the day each event falls on", () => {
  const span = forcesSpan({ fromDate: "1941-06-22", toDate: "1941-07-22", events: [] });
  assert.equal(span.days, 30);
  assert.equal(span.dateOf(0), "1941-06-22");
  assert.equal(span.dateOf(9), "1941-07-01");
  assert.equal(span.dayOf({ date: "1941-07-01" }), 9);
  assert.equal(span.daysSince("1941-06-12"), 10);
  // A calendar the game cannot read: as long as the skip asked for, the events spread through it in order.
  const events = [{ date: "3rd of Rain" }, { date: "9th of Rain" }];
  const own = forcesSpan({ fromDate: "1st of Rain", toDate: "?", requestedDays: 30, events });
  assert.equal(own.days, 30);
  assert.deepEqual(events.map(own.dayOf), [10, 20]);
});

test("the run made before the story and the run that applies it are the same run when the story changes nothing", async () => {
  // (Borduria, which has no army here, is played too: a country nobody plays at war calls up its reserve, staff.js.)
  const forecast = await runTurnForces(turnOf(invasion(), { players: ["Aland", "Borduria"] }));
  const applied = await runTurnForces(turnOf(invasion(), { players: ["Aland", "Borduria"], events: [{ id: "e1", date: "1941-07-01", title: "Harvest fails", impacts: {} }], warsAfter: atWar }));
  assert.deepEqual(applied.forces, forecast.forces);
  assert.deepEqual(applied.flips, forecast.flips);
  assert.equal(forecast.days, 30);
  assert.equal(forecast.flips.length, 1);
  assert.equal(forecast.flips[0].date, forecast.dates[forecast.flips[0].day]);
});

test("a war the ledger begins part way through the turn is fought from its own day", async () => {
  const kit = invasion();
  const started = [war("Aland", "Borduria", { startedDate: "1941-07-10" })];
  const result = await runTurnForces(turnOf(kit, { wars: [], warsAfter: started, players: ["Aland"] }));
  // Until the 10th of July Aland is at peace with Borduria: the order to take its ground is carried out all the same,
  // as an incursion (runtime/forces/parties.js), and no war begins of it. ("annexing a region or taking territory
  // shouldnt by default start war", the owner, 2026-11-26: it was stopped, "not at war with Borduria".)
  assert.deepEqual(result.forces.orders[0].against, ["Borduria"]);
  assert.doesNotMatch(result.forces.orders[0].reason, /not at war/);
  assert.deepEqual(result.incursions.map((entry) => [entry.by, entry.on, entry.date]), [["Aland", "Borduria", "1941-06-22"]]);
  // The war is the ledger's, from its own day.
  const moments = forcesMoments({ warsBefore: [], warsAfter: started, fromDate: "1941-06-22", days: 30 });
  assert.deepEqual(moments.map((moment) => [moment.day, moment.wars.length]), [[18, 1]]);
  // At war from the first, the same order makes no incursion.
  assert.deepEqual((await runTurnForces(turnOf(invasion(), { players: ["Aland"] }))).incursions, []);
});

test("ground the story itself hands over is so from its event's day, and the engine fights on from there", async () => {
  const kit = invasion();
  // A treaty on the turn's first day gives Borduria's first region to Cisland, with whom Aland is at peace.
  const events = [{ id: "e1", date: "1941-06-22", title: "The Treaty of Mid", impacts: { regionTransfers: [{ regionId: kit.id(0, 1), toCode: "Cisland" }] } }];
  const result = await runTurnForces(turnOf(kit, { events, warsAfter: atWar, players: ["Aland"] }));
  // It is Cisland's now, and Aland is at peace with Cisland: the order to take it goes on as an incursion on Cisland.
  assert.deepEqual(result.forces.orders[0].against, ["Cisland"]);
  assert.deepEqual(result.incursions.map((entry) => [entry.by, entry.on]), [["Aland", "Cisland"]]);
  assert.ok(result.flips.every((flip) => flip.from === "Cisland" && flip.to === "Aland"));
});

test("the story may lean on a country's staff: told to defend, it does not attack", async () => {
  const build = () => {
    const kit = worldOf({ layout: ["AAB", "AAB"], legend, wars: atWar });
    for (const row of [0, 1]) for (const north of [-0.3, -0.1, 0.1, 0.3]) kit.stand("Aland", row, 0, { north });
    kit.stand("Borduria", 0, 2);
    return kit;
  };
  const attacking = await runTurnForces(turnOf(build(), { toDate: "1941-09-20" }));
  const defending = await runTurnForces(turnOf(build(), { toDate: "1941-09-20", postures: [{ owner: "Aland", posture: "defend" }] }));
  // (Every order it gave: those still open, and those closed in the run, as the log tells them; a world keeps only
  // so many closed orders.)
  const tookGround = (result) => result.forces.orders.some((order) => order.owner === "Aland" && order.kind === "take") || result.log.some((entry) => entry.k === "order" && entry.owner === "Aland" && entry.what === "take");
  assert.ok(tookGround(attacking));
  assert.ok(!tookGround(defending));
  assert.ok(defending.forces.orders.some((order) => order.owner === "Aland" && order.kind === "dig"));
});

test("a change of hands rides on the event that tells that place, and the engine tells the rest itself", async () => {
  const kit = worldOf({ layout: ["ABB", "ABB"], legend, wars: atWar });
  const north = [kit.stand("Aland", 0, 0, { north: 0.1 }), kit.stand("Aland", 0, 0, { north: -0.1 })];
  const south = [kit.stand("Aland", 1, 0, { north: 0.1 }), kit.stand("Aland", 1, 0, { north: -0.1 })];
  kit.order({ owner: "Aland", kind: "take", units: north.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  kit.order({ owner: "Aland", kind: "take", units: south.map((troop) => troop.id), regions: [kit.id(1, 1)] });
  const cities = [{ name: "Brod", lng: kit.place(1, 1)[0], lat: kit.place(1, 1)[1], population: 500000, capital: true }];
  const told = { id: "e1", date: "1941-07-15", title: "Aland's Summer Offensive", places: [{ kind: "region", name: kit.atlas.regions[kit.region(0, 1)].name, regionId: kit.id(0, 1) }], impacts: { relationOps: [{ op: "worsen" }] } };
  const elsewhere = { id: "e2", date: "1941-06-30", title: "Harvest fails in Cisland", places: [{ kind: "region", name: "Cisland 9-9", regionId: "C9-9" }], impacts: {} };
  // (Borduria, which has no army here, is played too: a country nobody plays at war calls up its reserve, staff.js.)
  const turn = turnOf(kit, { cities, events: [elsewhere, told], warsAfter: atWar, players: ["Aland", "Borduria"] });
  const result = await runTurnForces(turn);
  assert.equal(result.flips.length, 2);
  const span = forcesSpan(turn);
  const { events, reports, untold } = forcesOnEvents(turn.events, result.flips, { dayOf: span.dayOf, players: ["Aland"], warOf: () => atWar[0].id, captures: result.captures });
  // The northern region is told by the story's own event, which now carries its change of hands.
  const carrier = events.find((event) => event.id === "e1");
  assert.deepEqual(carrier.impacts.regionControlOps, [{ op: "control", regionId: kit.id(0, 1), fromCode: "Borduria", toCode: "Aland", basis: "occupation", note: kit.atlas.regions[kit.region(0, 1)].name, by: FORCES_MARK }]);
  assert.deepEqual(carrier.impacts.relationOps, [{ op: "worsen" }], "what the event already did is kept");
  assert.equal(events.find((event) => event.id === "e2").impacts.regionControlOps, undefined);
  // The southern one, with the capital in it, no event told: the engine tells it, by its town.
  assert.equal(untold.length, 1);
  assert.equal(reports.length, 1);
  const [report] = reports;
  assert.equal(report.title, "Aland takes Brod");
  assert.equal(report.source, FORCES_MARK);
  assert.equal(report.importance, "major");
  assert.equal(report.playerRelated, true);
  assert.equal(report.warId, atWar[0].id);
  assert.deepEqual(report.combatants, ["Aland", "Borduria"]);
  assert.equal(report.impacts.regionControlOps[0].regionId, kit.id(1, 1));
  // Its date as the game shows an in-game date, never the stored ISO day (runtime/forcesNewsWords.js).
  assert.match(report.description, /^Aland's troops took the region of .+ from Borduria on \d{1,2} (June|July) 1941\.$/);
  assert.doesNotMatch(JSON.stringify(reports.map((entry) => [entry.title, entry.description])), /\d{4}-\d\d-\d\d/);
  // Applied a second time, the turn takes out what the engine added and what it wrote.
  const stripped = stripForcesOps(events);
  assert.deepEqual(stripped.map((event) => event.id), ["e2", "e1"]);
  assert.deepEqual(stripped.find((event) => event.id === "e1").impacts.regionControlOps, []);
});

test("what the turn takes off the countries' people is what they called up and replaced", async () => {
  const kit = worldOf({ layout: ["AAB"], legend, wars: atWar });
  kit.stand("Aland", 0, 0, { strength: 60 });
  // (Borduria, which has no army here, is played too: a country nobody plays at war calls up its reserve, staff.js.)
  const result = await runTurnForces(turnOf(kit, { players: ["Aland", "Borduria"] }));
  assert.equal(result.manpower.length, 1);
  assert.equal(result.manpower[0].name, "Aland");
  assert.ok(result.manpower[0].drawn > 0 && result.manpower[0].returned === 0);
});

// "if the ai wants something to happen, the engine should make that happen" (the owner, 2026-11-15).
test("what the story says is to be so is made to happen: a region it puts in a country's hands on a date is taken by that country's armies by that date", async () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  // Nobody has ordered Aland's army anywhere, and Borduria holds the region, dug in.
  [0.2, 0, -0.2].forEach((north) => kit.stand("Aland", 0, 0, { north }));
  kit.stand("Borduria", 0, 1, { mode: "defend" });
  // The story says only this: on 21 July, the period's last day, the region is Aland's.
  const events = [{ id: "e1", date: "1941-07-21", title: "Mid falls", impacts: { regionControlOps: [{ op: "control", regionId: kit.id(0, 1), fromCode: "Borduria", toCode: "Aland", basis: "occupation" }] } }];
  const span = forcesSpan({ fromDate: "1941-06-22", toDate: "1941-07-22", events });
  assert.deepEqual(forcesMoments({ events, fromDate: "1941-06-22", days: span.days, dayOf: span.dayOf }), [{ day: 29, script: { regionId: kit.id(0, 1), land: "Aland" } }]);
  const result = await runTurnForces(turnOf(kit, { events, warsAfter: atWar }));
  // The engine sent Aland's formations, and they stand in the region as the period ends.
  assert.ok(result.forces.orders.some((order) => order.by === "story" && order.kind === "take" && order.owner === "Aland"));
  assert.ok(result.forces.formations.some((formation) => formation.owner === "Aland" && kit.atlas.regionAt(formation.lng, formation.lat) === kit.region(0, 1)));
  assert.ok(!result.forces.formations.some((formation) => formation.owner === "Borduria" && formation.state !== "falling-back" && kit.atlas.regionAt(formation.lng, formation.lat) === kit.region(0, 1)), "Borduria's troops are out of it, or leaving");
  // The change of hands is the story's own event's to tell: the engine adds none of its own for it.
  assert.equal(result.flips.length, 0);
  assert.equal(kit.id(0, 1) in result.forces.tree.regions, false, "and no half-taken ground is left behind in it");
  // All the land of a country in one entry of the story.
  const whole = forcesMoments({ events: [{ date: "1941-06-30", impacts: { regionControlOps: [{ op: "control", regionId: "Borduria", fromCode: "Borduria", toCode: "Aland", wholeCountry: true }] } }], fromDate: "1941-06-22", days: 30, dayOf: () => 8 });
  assert.deepEqual(whole, [{ day: 8, script: { from: "Borduria", land: "Aland" } }]);
  // One holder's part of a region held in parts (runtime/dividedRegions.js): that part, to the taker, on the date.
  const part = forcesMoments({ events: [{ date: "1941-06-30", impacts: { regionControlOps: [{ op: "control", regionId: kit.id(0, 1), fromCode: "Borduria", toCode: "Aland", heldBy: "Borduria" }], regionTransfers: [{ regionId: kit.id(0, 2), fromCode: "Borduria", toCode: "Aland", heldBy: "Borduria" }] } }], fromDate: "1941-06-22", days: 30, dayOf: () => 8 });
  assert.deepEqual(part, [{ day: 8, script: { regionId: kit.id(0, 1), land: "Aland", heldBy: "Borduria" } }, { day: 8, script: { regionId: kit.id(0, 2), land: "Aland", heldBy: "Borduria" } }]);
});

test("an event's troop orders are carried out on its day: one line each, by the story, never for a played country", async () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  const home = [kit.stand("Aland", 0, 0, { north: 0.2 }), kit.stand("Aland", 0, 0, { north: -0.2 })];
  kit.stand("Borduria", 0, 2);
  // Aland's staff is told to defend; the story alone sends its army to take the region beside it, ten days in.
  const events = [{
    id: "e1",
    date: "1941-07-02",
    title: "The order to cross",
    impacts: { forces: ["posture~Aland~defend", `send~Aland~all~${kit.id(0, 1)}~take`, "raise~Borduria~2", "send~Aland~1~city: Atlantis~hold"] },
  }];
  const span = forcesSpan({ fromDate: "1941-06-22", toDate: "1941-07-22", events });
  const moments = forcesMoments({ events, fromDate: "1941-06-22", days: span.days, dayOf: span.dayOf });
  assert.deepEqual(moments.map((moment) => [moment.day, moment.order.op]), [[10, "posture"], [10, "send"], [10, "raise"], [10, "send"]]);
  const result = await runTurnForces(turnOf(kit, { events, warsAfter: atWar }));
  const take = result.forces.orders.find((order) => order.by === "story" && order.kind === "take" && order.owner === "Aland");
  assert.ok(take, "Aland's army was sent by the story");
  // (Deployed in the formation the place calls for, runtime/forces/deploy.js: its parts are the story's orders, each
  // marked with the formation, and all of the army is in one of them.)
  const sent = result.forces.orders.filter((order) => order.by === "story" && order.owner === "Aland" && order.shape === take.shape);
  assert.ok(take.shape, "marked with the formation it was deployed in");
  assert.ok(home.every((troop) => sent.some((order) => order.units.includes(troop.id))), "all of it: those it stood with and those called up since");
  assert.deepEqual(result.storyOrders.map((entry) => [entry.day, entry.done]), [[10, true], [10, true], [10, true], [10, false]]);
  assert.match(result.storyOrders[3].reason, /Atlantis/, "an order that could not be carried out says why");
  assert.equal(result.storyOrders[2].raised, 2, "Borduria's call-up");
  // A played country's army is its player's: the story's send is refused.
  const played = await runTurnForces(turnOf(kit, { events, warsAfter: atWar, players: ["Aland"] }));
  assert.ok(!played.forces.orders.some((order) => order.by === "story" && order.owner === "Aland"));
  assert.equal(played.storyOrders[1].reason, "a player commands it");
});

test("one story line the engine fails at fails by itself: it is told not done, and the rest of the period's war goes on", async () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  kit.stand("Aland", 0, 0, { north: 0.2 });
  kit.stand("Aland", 0, 0, { north: -0.2 });
  kit.stand("Borduria", 0, 2);
  // A sea the map names whose record the engine cannot read: any line whose place is looked for among the seas fails.
  const broken = { name: "Mare Nostrum", point: [0, 0] };
  Object.defineProperty(broken, "aliases", { enumerable: true, get: () => { throw new Error("unreadable"); } });
  const events = [{ id: "e1", date: "1941-07-02", title: "Orders", impacts: { forces: ["send~Aland~1~Mare Nostrum~hold", `send~Aland~all~${kit.id(0, 1)}~take`, "raise~Borduria~2"] } }];
  const warned = console.warn;
  console.warn = () => {};
  try {
    const result = await runTurnForces(turnOf(kit, { events, warsAfter: atWar, seas: [broken] }));
    assert.deepEqual(result.storyOrders.map((entry) => entry.done), [false, true, true]);
    assert.equal(result.storyOrders[0].reason, "the order could not be carried out");
    assert.ok(result.forces.orders.some((order) => order.by === "story" && order.kind === "take" && order.owner === "Aland"), "the next line was carried out");
    assert.equal(result.days, 30, "the whole period was fought");
  } finally {
    console.warn = warned;
  }
});


test("an old save's air units are carried over once as wings, at their country's airfield nearest where they stood, names and strength kept", () => {
  const kit = worldOf({ layout: ["AAAABBBB"], legend: { A: "Aland", B: "Borduria" }, step: 1 });
  const units = normalizeUnits([
    { id: "u1", type: "air", ownerCode: "Aland", name: "1st Air Wing", lng: 20.6, lat: 51.7, strength: 90, mission: "grounded" },
    { id: "u2", type: "air", ownerCode: "Aland", lng: 22.6, lat: 51.7, strength: 70 },
    { id: "u3", type: "land", ownerCode: "Aland", lng: 21, lat: 51.7, strength: 90 },
  ]);
  const cities = [{ name: "West", lng: 20.2, lat: 51.75, population: 10 }, { name: "East", lng: 23.2, lat: 51.75, population: 5 }];
  const [forces, count] = wingsFromUnits(kit.forces, { atlas: kit.atlas, units, cities, holderOf: (region) => kit.map.owners.get(kit.atlas.regions[region].id), unitTypes: carriedOverSet(2).types });
  assert.equal(count, 2);
  assert.deepEqual(forces.wings.map((wing) => [wing.name, wing.strength, wing.base, wing.mission?.kind ?? null]), [["1st Air Wing", 90, [20.2, 51.75], "grounded"], ["Unit", 70, [23.2, 51.75], null]]);
});

test("the air over a turn: the story's bombing runs are flown by the country's wings that reach the place, and hit what is there", async () => {
  const kit = worldOf({ layout: ["AAAABBBB", "AAAABBBB"], legend: { A: "Aland", B: "Borduria" }, step: 1, wars: atWar });
  const target = kit.stand("Borduria", 0, 4);
  const [lng, lat] = kit.place(0, 1);
  const events = [{ id: "e1", date: "1941-06-22", impacts: { strikes: [`Aland~bombing run~~${kit.id(0, 4)}~3`, `Aland~missile strike~~${kit.id(0, 4)}~3`] } }];
  const moments = forcesMoments({ events, fromDate: "1941-06-22", days: 5, dayOf: () => 1 });
  assert.deepEqual(moments.filter((moment) => moment.bomb).map((moment) => [moment.day, moment.bomb.owner, moment.bomb.count]), [[1, "Aland", 3]]);
  const given = turnOf(kit, { events, air: true, toDate: "1941-06-27" });
  const [winged] = withWings(kit.forces, [{ owner: "Aland", kind: "fighter", base: [lng, lat], strength: 100 }]);
  const ran = await runTurnForces({ ...given, world: { ...given.world, forces: winged, airs: ["Aland", "Borduria"] } });
  const struck = ran.forces.formations.find((formation) => formation.id === target.id);
  assert.ok(!struck || struck.strength < 100, "the bombing run hit Borduria's formation");
  assert.ok(ran.forces.paths.some((path) => path.k === "strike" && path.o === "Aland"), "and its path is kept for the map");
});

// Theatres fought on this thread are called off as a core's are: one let go where it is joined to another stops at the
// end of its day. (They had no abort: the two let go on the first day fought on to the last beside those fought.)
test("a theatre fought on this thread that is let go at a join stops, and is not fought on to its last day", async () => {
  const two = { A: "Aland", B: "Borduria", C: "Carpathia", D: "Dalmatia" };
  const wars = [war("Aland", "Borduria", { startedDate: "1941-06-22" }), war("Carpathia", "Dalmatia", { startedDate: "1941-06-22" })];
  const kit = worldOf({ layout: ["AAABBBCCCDDD", "AAABBBCCCDDD", "AAABBBCCCDDD"], legend: two, wars });
  for (const [owner, col] of [["Aland", 2], ["Borduria", 5], ["Carpathia", 7], ["Dalmatia", 9]]) {
    for (const row of [0, 1, 2]) for (const north of [-0.35, -0.2, -0.05, 0.1, 0.25, 0.4]) kit.stand(owner, row, col, { north });
  }
  // (A Borduria formation taking ground of Carpathia's: the two wars' theatres reach into each other on the first day.)
  kit.stand("Borduria", 1, 6, { mode: "conquer" });
  let theatreDays = 0;
  const pause = async () => {
    if (/fightTurnRun/.test(new Error().stack)) theatreDays += 1;
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const out = await runTurnForces({ ...turnOf(kit, { wars, toDate: "1941-07-12" }), pause, theatres: {} });
  assert.deepEqual(out.theatres.map((entry) => (entry.theatre.rest ? "rest" : entry.theatre.keys.join("+"))), ["aland+borduria+carpathia+dalmatia", "rest"]);
  // (The two theatres fought to the end, every day; the two let go, a day or two each before they hear it.)
  assert.ok(theatreDays <= 2 * out.days + 2 * 2, `${theatreDays} days fought for ${out.days} days of two theatres`);
});

// A war that is, or comes to be, one theatre is fought as the one run: what the theatres' cores kept of their runs is
// let go first, not held beside the one run's checkpoints.
test("a war fought as the one run where it might have been fought in theatres has the cores let go of what they kept first", async () => {
  const kit = invasion();
  const told = [];
  const out = await runTurnForces({ ...turnOf(kit), checkpointEvery: 5, pause: async () => told.push("day"), theatres: { forget: () => told.push("forget"), execute: () => assert.fail("one theatre is never sent to a core") } });
  assert.equal(out.theatres, undefined, "fought as the one run");
  assert.equal(told[0], "forget", "the cores let go before its first day");
  assert.ok(out.checkpoints.length > 0);
});
