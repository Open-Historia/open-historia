// Open Historia — the forces engine's arena: how stable is the search's judgement?
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/stability.mjs <repo>
//
// At looks of real wars the search (planner.js rehearsePlans) is asked twice, its fortune drawn again the second
// time: how often it names the same best plan, and how alike its two rankings are. Once with each plan tried under
// a fortune of its own, once with every plan under the same one (`common`).
import path from "node:path";
import { pathToFileURL } from "node:url";
const repo = process.argv[2];
const arena = await import(pathToFileURL(path.join(repo, "tools/forces-arena/arena.mjs")).href);
const planner = await import(pathToFileURL(path.join(repo, "src/runtime/forces/planner.js")).href);
const { theatreOf, HABITS, PAIRS } = arena;
const { rehearsePlans } = planner;
const { armyAtHome, stationsOf } = await import(pathToFileURL(path.join(repo, "src/runtime/forces/muster.js")).href);
const { createForcesRun } = await import(pathToFileURL(path.join(repo, "src/runtime/forces/run.js")).href);
const { createStaff } = await import(pathToFileURL(path.join(repo, "src/runtime/forces/staff.js")).href);
const { emptyForces, withFormations } = await import(pathToFileURL(path.join(repo, "src/runtime/forces/state.js")).href);
const best = (tried) => tried.reduce((b, e) => (!b || e.value > b.value + 1e-9 ? e : b), null).name;
const spearman = (a, b) => {
  const rank = (xs) => { const order = xs.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]); const r = new Array(xs.length); order.forEach(([, i], k) => { r[i] = k; }); return r; };
  const ra = rank(a); const rb = rank(b); const n = a.length; let d = 0; for (let i = 0; i < n; i += 1) d += (ra[i] - rb[i]) ** 2; return 1 - (6 * d) / (n * (n * n - 1));
};
const stats = { per: { same: 0, rho: 0 }, common: { same: 0, rho: 0 }, n: 0 };
for (const pair of [["Poland", "Belarus"], ["Iran", "Iraq"], ["Spain", "Portugal"], ["Egypt", "Libya"], ["India", "Pakistan"], ["Ukraine", "Romania"]]) {
  const theatre = theatreOf(pair);
  if (!theatre) continue;
  const { a, b, atlas, owners, cities } = theatre;
  const holderOf = (region) => owners.get(atlas.regions[region].id) ?? "";
  let forces = emptyForces();
  [a, b].forEach((owner) => {
    const stations = stationsOf(atlas, owner, { cities, holderOf });
    [forces] = withFormations(forces, armyAtHome(atlas, owner, 12, { stations, era: 3 }).map((f) => ({ ...f, strength: 100, stock: 12 })));
  });
  const run = createForcesRun({ atlas, forces, wars: [{ id: "x", status: "active", sideA: [a], sideB: [b] }], seed: "stab", era: 3, cities, dateOf: (d) => `day ${d}`, controllerOf: (id) => owners.get(id) ?? "", sovereignOf: (id) => owners.get(id) ?? "", staff: createStaff({ command: HABITS.plain }) });
  for (let day = 1; day <= 40; day += 1) {
    run.step();
    if (day % 10 !== 0) continue;
    const seed = run.seed;
    for (const common of [false, true]) {
      run.seed = `${seed}|one`;
      const one = rehearsePlans(run, a, "attack", { days: 8, common });
      run.seed = `${seed}|two`;
      const two = rehearsePlans(run, a, "attack", { days: 8, common });
      run.seed = seed;
      const key = common ? "common" : "per";
      if (best(one) === best(two)) stats[key].same += 1;
      stats[key].rho += spearman(one.map((e) => e.value), two.map((e) => e.value));
    }
    stats.n += 1;
    console.log(`${pair.join("-")} day ${day}: per-plan same best ${stats.per.same}/${stats.n}, common same best ${stats.common.same}/${stats.n}`);
  }
}
console.log(`looks ${stats.n}: the best plan the same with its fortune drawn again: per plan ${(100 * stats.per.same / stats.n).toFixed(0)}% (rank agreement ${(stats.per.rho / stats.n).toFixed(2)}); common ${(100 * stats.common.same / stats.n).toFixed(0)}% (rank agreement ${(stats.common.rho / stats.n).toFixed(2)})`);
