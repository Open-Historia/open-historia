// Run: node --test src/runtime/forces/navalScenario.test.js
// A war across the North Sea, fought by the forces engine alone: Germany means to land in Britain, Britain's fleet
// means to stop it, and both blockade each other. Told twice: once with the Royal Navy at sea, once without it. The
// numbers are said as the run's diagnostics (node --test prints them), and the test holds what must follow from them.
import test from "node:test";
import assert from "node:assert/strict";
import { carryOutStoryOrder } from "./storyOrders.js";
import { war, worldOf } from "./testKit.js";

const legend = { U: "United Kingdom", G: "Germany", D: "Denmark" };
// Britain in the west, the North Sea between (seven degrees: some 470 km at 54 north), Germany in the east, Denmark north of it.
const layout = [
  "UUU~~~~~~~DDDD",
  "UUU~~~~~~~DDDD",
  "UUU~~~~~~~GGGG",
  "UUU~~~~~~~GGGG",
  "UUU~~~~~~~GGGG",
];
const seas = [{ name: "North Sea", aliases: [], point: [26.5, 55.5] }];

const northSea = ({ royalNavy = true } = {}) => {
  const world = worldOf({ layout, legend, step: 1, west: 20, north: 57, wars: [war("Germany", "United Kingdom")], seas, era: 2, stock: 10 });
  for (let row = 0; row < 5; row += 1) for (const col of [0, 1]) world.stand("United Kingdom", row, col);
  for (let row = 2; row < 5; row += 1) for (const col of [11, 12, 13]) world.stand("Germany", row, col);
  for (let row = 2; row < 5; row += 1) world.stand("Germany", row, 10, { east: 0.2 });
  const port = (row, col) => world.place(row, col);
  if (royalNavy) {
    world.fleet("United Kingdom", 1, 3, { name: "Grand Fleet", port: port(1, 3) });
    world.fleet("United Kingdom", 3, 3, { name: "Channel Fleet", port: port(3, 3) });
    world.fleet("United Kingdom", 2, 3, { kind: "escorts", name: "Harwich Force", port: port(2, 3) });
    world.fleet("United Kingdom", 4, 3, { kind: "escorts", name: "Dover Patrol", port: port(4, 3) });
  }
  world.fleet("Germany", 3, 9, { name: "High Seas Fleet", port: port(3, 9) });
  world.fleet("Germany", 2, 9, { kind: "escorts", name: "Scouting Group", port: port(2, 9) });
  world.fleet("Germany", 4, 9, { kind: "submarines", name: "U-boat Flotilla", port: port(4, 9) });
  world.fleet("Germany", 4, 9, { kind: "submarines", name: "U-boat Flotilla II", port: port(4, 9), north: -0.2 });
  world.fleet("Germany", 2, 9, { kind: "transports", name: "Invasion Transports", port: port(2, 9), north: 0.2 });
  const run = world.begin();
  // The story: the U-boats go after Britain's trade, and Germany lands six formations in Britain.
  const said = [
    carryOutStoryOrder(run, "fleet~Germany~all~country: United Kingdom~blockade~Submarines"),
    carryOutStoryOrder(run, "land~Germany~6~region: United Kingdom 2-2"),
  ];
  for (let day = 0; day < 60; day += 1) run.step();
  return { world, run, said, result: run.result() };
};

const tell = (t, name, { run, result }) => {
  const seas = result.seas ?? { battles: [], blockades: [], log: [] };
  const fleetsOf = (owner) => result.forces.fleets.filter((fleet) => fleet.owner === owner);
  const landed = run.log.filter((entry) => entry.k === "landed" && entry.owner === "Germany").length;
  const sunk = run.log.filter((entry) => entry.k === "sunk").map((entry) => `${entry.owner} ${entry.kind}`);
  const lostAtSea = run.troops.filter((troop) => troop.owner === "Germany" && troop.gone && troop.region < 0).length;
  const ashore = run.troops.filter((troop) => troop.owner === "Germany" && !troop.gone && troop.region >= 0 && run.atlas.regions[troop.region].id.startsWith("U")).length;
  const facts = {
    battles: seas.battles.map((battle) => `${battle.date} ${battle.place}: winner ${battle.winner === -1 ? "none" : battle.sides[battle.winner].join("/")}`),
    sunk,
    blockades: seas.blockades.map((entry) => `${entry.country} by ${entry.by.join("/")}: pressure ${entry.pressure}, covered ${entry.covered}, ${entry.days} days`),
    germanLandings: landed,
    germanTroopsLostAtSea: lostAtSea,
    germanFormationsInBritain: ashore,
    britishRegionsTaken: result.flips.filter((flip) => flip.to === "Germany").map((flip) => flip.name),
    britishFleets: fleetsOf("United Kingdom").map((fleet) => `${fleet.name} ${Math.round(fleet.strength)}%`),
    germanFleets: fleetsOf("Germany").map((fleet) => `${fleet.name} ${Math.round(fleet.strength)}%`),
    losses: result.losses.map((loss) => `${loss.owner} ${loss.men} men, ${loss.destroyed} formations destroyed`),
  };
  t.diagnostic(`${name}: ${JSON.stringify(facts)}`);
  return facts;
};

test("the North Sea, with the Royal Navy and without it: who holds the sea decides whether the landing comes ashore and whose trade is cut", (t) => {
  const withNavy = northSea({ royalNavy: true });
  const without = northSea({ royalNavy: false });
  assert.ok(withNavy.said.every((entry) => entry.done), JSON.stringify(withNavy.said));
  const one = tell(t, "with the Royal Navy", withNavy);
  const two = tell(t, "without it", without);
  // Without a British fleet the U-boats' blockade bites, and the landing comes ashore whole.
  const pressure = (facts) => Number(/pressure ([\d.]+)/.exec(facts.blockades.find((line) => line.startsWith("United Kingdom")) ?? "")?.[1] ?? 0);
  assert.ok(pressure(two) > 0.2, `blockade without the Royal Navy: ${pressure(two)}`);
  assert.ok(two.germanLandings >= 6, `landed without the Royal Navy: ${two.germanLandings}`);
  // With it, the sea is fought for: battles, ships lost, and the blockade and the landing the worse for it.
  assert.ok(one.battles.length > 0, "the fleets met");
  assert.ok(pressure(one) < pressure(two), `${pressure(one)} with the Royal Navy against ${pressure(two)} without`);
  assert.ok(one.germanLandings + one.germanTroopsLostAtSea <= two.germanLandings + two.germanTroopsLostAtSea || one.germanTroopsLostAtSea > 0 || one.germanLandings < two.germanLandings, JSON.stringify([one.germanLandings, two.germanLandings]));
  // The same war twice is the same war.
  assert.deepEqual(northSea({ royalNavy: true }).result.seas, withNavy.result.seas);
});
