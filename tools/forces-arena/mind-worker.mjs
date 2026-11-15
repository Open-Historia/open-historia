// Open Historia — the forces engine's arena: one war fought on a thread of its own, for the network commander.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
// A job is one duel (arena.mjs):
//   { type: "collect", pair, learner, habit, sizes, days, era, seed, follow, share, lookDays, weights }
//       the learner's country is led with a teacher looking on. At a look the teacher tries every plan it knows
//       (planner.js PLANS) on a copy of the war, for `lookDays` days (planner.js LOOK_DAYS where none is given),
//       and says, for every free formation and every plan, which of the things that formation could do (mind.js
//       candidatesOf) is what that plan has it do, and what the plan came to. `follow` says what the war then
//       goes by:
//         "teacher"   the best plan's own orders
//         "labels"    what the best plan has each formation do, given as the network's commander would give it
//         "mind"      what the network decides (the teacher only looks on); with `share` under 1 the teacher
//                     looks on at only that share of the looks, picked the same way every time
//       What every formation was told, and what each plan would have had it do and was worth, comes back as the
//       records a network is fitted to.
//   { type: "duel", pair, learner, who, rival | habit, sizes, days, era, seed, weights, policy }
//       no teacher: `who` ("mind" or "linear") leads the learner's country against a habit, or against `rival`
//       ("mind" or "linear", with `rivalWeights` for a network other than the learner's). Only how the war
//       ended comes back.

import path from "node:path";
import { parentPort } from "node:worker_threads";
import { pathToFileURL } from "node:url";
import { HABITS, PLANS, REPO, createCommander, duel, standingOf, theatreOf } from "./arena.mjs";

const load = (file) => import(pathToFileURL(path.join(REPO, file)).href);
const mind = await load("src/runtime/forces/mind.js");
const { LOOK_DAYS, copyOf, valueOf } = await load("src/runtime/forces/planner.js");
const { PLANNER_WEIGHTS } = await load("src/runtime/forces/plannerWeights.js");
const { createStaff, plainStaff, readWar } = await load("src/runtime/forces/staff.js");
const { nameKey } = await load("src/runtime/forces/parties.js");
const { kmBetween } = await load("src/runtime/forces/globe.js");

// (What a plan that was not tried has a formation do: nothing is known.)
const NOT_TRIED = 255;

// Everybody a country's war touches (as planner.js reads it: the helper is its own).
const everybodyIn = (run, owner) => {
  const names = new Map([[nameKey(owner), owner]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const troop of run.troops) {
      if (troop.gone || names.has(troop.key)) continue;
      for (const name of names.values()) {
        if (!run.relations.hostile(name, troop.owner) && !run.relations.together(name, troop.owner)) continue;
        names.set(troop.key, troop.owner);
        grew = true;
        break;
      }
    }
  }
  return names;
};

// The teacher: every plan tried on a copy of the war for so many days. For each, what it orders each formation
// to do and what the war came to under it; and which of them came out best (the first of equals, as planner.js
// has it).
const teach = (run, owner, posture, lookDays) => {
  const everybody = everybodyIn(run, owner);
  const before = standingOf(run, owner);
  const key = nameKey(owner);
  const tried = [];
  PLANS.forEach((plan, at) => {
    if (posture === "defend" && plan.attacks) return;
    const copy = copyOf(run, everybody, { staff: createStaff({ players: [owner] }), seed: `${run.seed}|look|${run.day}|${key}|${plan.name}` });
    plan.give(copy, owner, readWar(copy, owner), posture);
    const orders = new Map(copy.orders.map((order) => [order.id, order]));
    const given = new Map();
    for (const troop of copy.troops) if (troop.key === key) given.set(troop.id, { orderId: troop.orderId, order: orders.get(troop.orderId) ?? null });
    for (let day = 0; day < lookDays; day += 1) copy.step();
    tried.push({ at, plan, given, value: valueOf(PLANNER_WEIGHTS, before, standingOf(copy, owner)) });
  });
  let best = null;
  for (const entry of tried) if (!best || entry.value > best.value + 1e-9) best = entry;
  return { tried, best };
};

// Which of a formation's candidates is what a plan has it do: the first of them (going on as it is) where the
// plan leaves it be or sends it to what it is doing already.
const labelOf = (look, entry, given) => {
  const { run, borders, home } = look;
  const { atlas } = run;
  const { measure } = atlas;
  const { candidates, troop } = entry;
  if (!given || !given.order || given.orderId === troop.orderId) return 0;
  const { order } = given;
  const doing = mind.doingOf(look, troop);
  // Where a candidate of a key is: nowhere (-1), or the first where that is what it is doing already.
  const keyed = (key) => (key === doing ? 0 : candidates.findIndex((candidate) => candidate.key === key));
  const kindOf = (...kinds) => {
    for (const kind of kinds) {
      const at = candidates.findIndex((candidate) => candidate.kind === kind);
      if (at >= 0) return at;
    }
    return 0;
  };
  if (order.kind === "dig" || order.kind === "hold" || order.kind === "man") {
    const at = order.path ? order.path[0] : order.to;
    if (!at) return Math.max(0, keyed("dig"));
    // Along a border's line: the candidate that is that line, else the nearest line it is offered.
    const border = borders.find((line) => line.head && line.head[0] === at[0] && line.head[1] === at[1]);
    if (border) {
      const found = keyed(border.key);
      if (found >= 0) return found;
      let best = 0;
      let least = Infinity;
      candidates.forEach((candidate, index) => {
        if (!candidate.border) return;
        const km = kmBetween(candidate.place[0], candidate.place[1], border.middle[0], border.middle[1], measure);
        if (km < least) {
          least = km;
          best = index;
        }
      });
      return best;
    }
    if (home && kmBetween(at[0], at[1], home[0], home[1], measure) <= 60) return Math.max(0, keyed("fallback"));
    return kindOf("line", "cover", "dig");
  }
  if (order.kind === "attack") {
    const found = keyed(`strike|${atlas.indexOf.get(order.regions[0])}`);
    return found >= 0 ? found : kindOf("intruder", "nearest", "weakest");
  }
  if (order.kind === "take") {
    const regions = order.regions.map((id) => atlas.indexOf.get(id)).filter((region) => region !== undefined);
    if (regions.length === 0) return 0;
    const exact = keyed(`take|${regions.join(",")}`);
    if (exact >= 0) return exact;
    // Not one it is offered as it stands: the one that begins where it does and names most of the same regions.
    const wanted = new Set(regions);
    let best = 0;
    let most = 0;
    candidates.forEach((candidate, index) => {
      if (!candidate.regions) return;
      let same = 0;
      for (const region of candidate.regions) if (wanted.has(region)) same += 1;
      const like = same / Math.max(candidate.regions.length, regions.length) + (candidate.regions[0] === regions[0] ? 1 : 0);
      if (like > most) {
        most = like;
        best = index;
      }
    });
    if (most > 0) return best;
    // None of them names any of it: the nearest ground it is offered to where the order begins.
    let least = Infinity;
    const there = atlas.regions[regions[0]].at;
    candidates.forEach((candidate, index) => {
      if (!candidate.regions) return;
      const km = kmBetween(candidate.place[0], candidate.place[1], there[0], there[1], measure);
      if (km < least) {
        least = km;
        best = index;
      }
    });
    return best;
  }
  return 0;
};

// A number from 0 up to 1 made from a text, the same for the same text (which looks the teacher looks on at).
const shareOf = (text) => {
  let hash = 2166136261;
  for (let at = 0; at < text.length; at += 1) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
};

// What the network scores highest of a formation's candidates.
const pickOf = (weights, entry) => {
  let chosen = 0;
  let most = -Infinity;
  for (let at = 0; at < entry.candidates.length; at += 1) {
    const score = mind.scoreOf(weights, mind.inputOf(entry.base, entry.details[at]));
    if (score > most) {
      most = score;
      chosen = at;
    }
  }
  return chosen;
};

// The learner's command while it is taught.
const taught = ({ weights, follow, share, lookDays, records }) => {
  const alone = mind.createMindCommander({ weights });
  return (run, owner, posture = "attack") => {
    if (run.copied) {
      plainStaff(run, owner, posture);
      return;
    }
    if (!run.troops.some((troop) => !troop.gone && troop.key === nameKey(owner) && troop.region >= 0)) return;
    const own = follow === "mind" && mind.learnt(weights);
    // (A look the teacher is not looking on at: the network decides alone, as it will in a game.)
    if (own && share < 1 && shareOf(`${run.seed}|${run.day}|${nameKey(owner)}`) >= share) {
      alone(run, owner, posture);
      return;
    }
    if (run.reserveOf(owner) > 0) run.callUp(owner, run.reserveOf(owner));
    // (Nobody free to decide for: nothing to teach, and nothing the teacher's word would change.)
    if (follow !== "teacher" && readWar(run, owner).free.length === 0) return;
    const { tried, best } = teach(run, owner, posture, lookDays);
    if (!best) return;
    const look = mind.lookOf(run, owner, posture);
    const decisions = mind.decideAll(look, weights, (entry) => {
      const labels = new Array(PLANS.length).fill(NOT_TRIED);
      const values = new Array(PLANS.length).fill(0);
      for (const plan of tried) {
        labels[plan.at] = labelOf(look, entry, plan.given.get(entry.troop.id));
        values[plan.at] = plan.value;
      }
      records.bases.push(...entry.base);
      for (const detail of entry.details) records.details.push(...detail);
      records.counts.push(entry.candidates.length);
      records.labels.push(labels[best.at]);
      records.planLabels.push(...labels);
      records.planValues.push(...values);
      for (const candidate of entry.candidates) records.kinds.push(mind.CANDIDATES.indexOf(candidate.kind));
      return own ? pickOf(weights, entry) : labels[best.at];
    });
    // By the teacher's own plan; or by what it has each formation do, or what the network decided, given as
    // the network's commander gives it.
    if (follow === "teacher") best.plan.give(run, owner, readWar(run, owner), posture);
    else mind.giveDecisions(look, decisions);
  };
};

const commanderOf = (who, weights, policy) => (who === "mind" ? mind.createMindCommander({ weights }) : createCommander({ policy }));

parentPort.on("message", (job) => {
  try {
    const theatre = theatreOf(job.pair);
    if (!theatre) {
      parentPort.postMessage({ id: job.id, skipped: true });
      return;
    }
    if (job.type === "collect") {
      const records = { bases: [], details: [], counts: [], labels: [], kinds: [], planLabels: [], planValues: [] };
      const learner = taught({ weights: job.weights, follow: job.follow, share: Number(job.share ?? 1), lookDays: Number(job.lookDays) > 0 ? Number(job.lookDays) : LOOK_DAYS, records });
      const habit = HABITS[job.habit];
      const fought = duel({ theatre, commands: job.learner === 0 ? [learner, habit] : [habit, learner], sizes: job.sizes, days: job.days, era: job.era, seed: job.seed });
      const bases = Float32Array.from(records.bases);
      const details = Float32Array.from(records.details);
      const counts = Uint8Array.from(records.counts);
      const labels = Uint8Array.from(records.labels);
      const kinds = Uint8Array.from(records.kinds);
      const planLabels = Uint8Array.from(records.planLabels);
      const planValues = Float32Array.from(records.planValues);
      parentPort.postMessage({ id: job.id, margin: job.learner === 0 ? fought.margin : -fought.margin, plans: PLANS.length, bases, details, counts, labels, kinds, planLabels, planValues },
        [bases.buffer, details.buffer, counts.buffer, labels.buffer, kinds.buffer, planLabels.buffer, planValues.buffer]);
      return;
    }
    const learner = commanderOf(job.who, job.weights, job.policy);
    const other = job.rival ? commanderOf(job.rival, job.rivalWeights ?? job.weights, job.policy) : HABITS[job.habit];
    const fought = duel({ theatre, commands: job.learner === 0 ? [learner, other] : [other, learner], sizes: job.sizes, days: job.days, era: job.era, seed: job.seed });
    parentPort.postMessage({ id: job.id, margin: job.learner === 0 ? fought.margin : -fought.margin });
  } catch (error) {
    parentPort.postMessage({ id: job.id, error: String(error?.stack || error) });
  }
});
