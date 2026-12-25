// Open Historia — the forces engine's arena: a small network that decides the commander's plan.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
// The student of forge.mjs was a weighted sum of the commander's reading of the war (planner.js FEATURE_NAMES)
// for each plan, each fitted by itself to what the search found that plan worth. Looking on at its wars, it gave
// what the search would have given at one look in ten: no better than choosing at random among nine plans (why.mjs,
// 2026-11-18). Each sum was fitted alone to values that are mostly near-ties, and came out "what is usually fine".
//
// This is a network instead: the reading, scaled, through a layer of units that are zero below nothing and
// straight above it, to a worth for every plan at once, so that what tells one plan from another is learnt
// together. It is taught the search's ranking of the plans at each look: the search's values turned into how
// likely each plan is to be the best (the clearer the best, the more it counts), and the network made to agree.
//
// What a game reads (planner.js worthOf, with policy.kind "net"): { kind, plans, mean, scale, hidden, hiddenBias,
// out, outBias, margin }: only sums, products and the larger of a number and nothing, so it is the same on every
// machine. Training (here, a tool) may use whatever it likes.

const list = (value) => (Array.isArray(value) ? value : []);

// A random number generator that is the same for the same seed (mulberry32).
export const seeded = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// The worth of every plan for a reading: as a game works it out (planner.js worthOfNet does the same sums).
export const forward = (net, features) => {
  const x = features.map((value, at) => (value - net.mean[at]) / net.scale[at]);
  const h = net.hidden.map((row, unit) => {
    let sum = net.hiddenBias[unit];
    for (let at = 0; at < x.length; at += 1) sum += row[at] * x[at];
    return sum > 0 ? sum : 0;
  });
  return net.out.map((row, plan) => {
    let sum = net.outBias[plan];
    for (let unit = 0; unit < h.length; unit += 1) sum += row[unit] * h[unit];
    return sum;
  });
};

// The looks to learn from: { f: features, v: { plan: value } } -> { x, values } over `plans`, in their order. A plan
// that could not be given at a look (a joint plan not offered, an attack where its staff was told to defend) has no
// value there: null, and it is left out of that look's choice (masked), as the game leaves it out (planner.js
// `allowed`). A look with fewer than two plans to choose between teaches nothing.
export const looksOf = (records, plans) => records
  .map((record) => ({ x: record.f, values: plans.map((name) => (typeof record.v?.[name] === "number" ? record.v[name] : null)) }))
  .filter((look) => look.values.filter((value) => value !== null).length >= 2);
const offered = (values) => values.map((value) => value !== null);
// The index of the most of some numbers among those offered.
const bestOf = (numbers, open) => {
  let best = -1;
  for (let at = 0; at < numbers.length; at += 1) if (open[at] && (best < 0 || numbers[at] > numbers[best])) best = at;
  return best;
};

// Teaching the network. `temper`: how sharply the search's values say which plan is best (a value this much
// better makes it e times as likely to be the one), as a share of the spread of that look's values.
export const trainNet = (looks, { plans, hidden = 32, epochs = 300, rate = 0.01, temper = 0.3, decay = 1e-4, seed = 1, batch = 64 } = {}) => {
  const random = seeded(seed);
  const size = looks[0].x.length;
  const mean = Array.from({ length: size }, (_, at) => looks.reduce((sum, look) => sum + look.x[at], 0) / looks.length);
  const scale = Array.from({ length: size }, (_, at) => {
    const spread = Math.sqrt(looks.reduce((sum, look) => sum + (look.x[at] - mean[at]) ** 2, 0) / looks.length);
    return spread > 1e-6 ? spread : 1;
  });
  // (The bias reading is always 1: kept as it is.)
  const normal = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
  const net = {
    kind: "net",
    plans,
    mean,
    scale,
    hidden: Array.from({ length: hidden }, () => Array.from({ length: size }, () => normal() * Math.sqrt(2 / size))),
    hiddenBias: Array.from({ length: hidden }, () => 0),
    out: Array.from({ length: plans.length }, () => Array.from({ length: hidden }, () => normal() * Math.sqrt(1 / hidden))),
    outBias: Array.from({ length: plans.length }, () => 0),
  };
  // The targets: how likely each plan is to be the best, by the search.
  const targets = looks.map((look) => {
    const open = offered(look.values);
    const given = look.values.filter((value) => value !== null);
    const most = Math.max(...given);
    const least = Math.min(...given);
    const spread = Math.max(1e-3, most - least);
    const t = temper * spread;
    const weights = look.values.map((value) => (value === null ? 0 : Math.exp((value - most) / t)));
    const total = weights.reduce((sum, value) => sum + value, 0);
    return { p: weights.map((value) => value / total), weight: Math.min(1, spread), open };
  });
  // Adam.
  const params = [net.hidden, [net.hiddenBias], net.out, [net.outBias]];
  const moments = params.map((group) => group.map((row) => ({ m: row.map(() => 0), v: row.map(() => 0) })));
  let step = 0;
  const order = looks.map((_, at) => at);
  for (let epoch = 0; epoch < epochs; epoch += 1) {
    for (let at = order.length - 1; at > 0; at -= 1) {
      const other = Math.floor(random() * (at + 1));
      [order[at], order[other]] = [order[other], order[at]];
    }
    for (let start = 0; start < order.length; start += batch) {
      const grads = params.map((group) => group.map((row) => row.map(() => 0)));
      const chunk = order.slice(start, start + batch);
      for (const index of chunk) {
        const look = looks[index];
        const { p, weight, open } = targets[index];
        const x = look.x.map((value, i) => (value - net.mean[i]) / net.scale[i]);
        const pre = net.hidden.map((row, unit) => row.reduce((sum, w, i) => sum + w * x[i], net.hiddenBias[unit]));
        const h = pre.map((value) => (value > 0 ? value : 0));
        const logits = net.out.map((row, plan) => row.reduce((sum, w, unit) => sum + w * h[unit], net.outBias[plan]));
        // (Of the plans offered at the look alone.)
        const most = Math.max(...logits.filter((_, plan) => open[plan]));
        const exps = logits.map((value, plan) => (open[plan] ? Math.exp(value - most) : 0));
        const total = exps.reduce((sum, value) => sum + value, 0);
        const q = exps.map((value) => value / total);
        const dLogit = q.map((value, plan) => (weight * (value - p[plan])) / chunk.length);
        const dH = h.map(() => 0);
        dLogit.forEach((d, plan) => {
          for (let unit = 0; unit < h.length; unit += 1) {
            grads[2][plan][unit] += d * h[unit];
            dH[unit] += d * net.out[plan][unit];
          }
          grads[3][0][plan] += d;
        });
        for (let unit = 0; unit < h.length; unit += 1) {
          if (!(pre[unit] > 0)) continue;
          for (let i = 0; i < x.length; i += 1) grads[0][unit][i] += dH[unit] * x[i];
          grads[1][0][unit] += dH[unit];
        }
      }
      step += 1;
      params.forEach((group, g) => group.forEach((row, r) => {
        const moment = moments[g][r];
        for (let i = 0; i < row.length; i += 1) {
          const grad = grads[g][r][i] + decay * row[i];
          moment.m[i] = 0.9 * moment.m[i] + 0.1 * grad;
          moment.v[i] = 0.999 * moment.v[i] + 0.001 * grad * grad;
          const mHat = moment.m[i] / (1 - 0.9 ** step);
          const vHat = moment.v[i] / (1 - 0.999 ** step);
          row[i] -= (rate * mHat) / (Math.sqrt(vHat) + 1e-8);
        }
      }));
    }
  }
  const round = (value) => Math.round(value * 1e5) / 1e5;
  return {
    kind: "net", plans, margin: 0,
    mean: net.mean.map(round), scale: net.scale.map(round),
    hidden: net.hidden.map((row) => row.map(round)), hiddenBias: net.hiddenBias.map(round),
    out: net.out.map((row) => row.map(round)), outBias: net.outBias.map(round),
  };
};

// How well a way of choosing follows the search on looks: how often it gives the search's best, how often on the
// looks where the best is clearly best, and how much it gives up on average (the best's value less the value of
// what it gives). `choose(look) -> index of a plan`.
export const scoreChooser = (looks, choose, { clear = 0.15 } = {}) => {
  let agree = 0;
  let clearAgree = 0;
  let clearCount = 0;
  let regret = 0;
  for (const look of looks) {
    const open = offered(look.values);
    const best = bestOf(look.values, open);
    const chosen = choose(look);
    if (chosen === best) agree += 1;
    const sorted = look.values.filter((value) => value !== null).sort((a, b) => b - a);
    if (sorted[0] - sorted[1] > clear) {
      clearCount += 1;
      if (chosen === best) clearAgree += 1;
    }
    regret += look.values[best] - look.values[chosen];
  }
  return { agree: agree / looks.length, clear: clearCount ? clearAgree / clearCount : 0, clearShare: clearCount / looks.length, regret: regret / looks.length };
};

export const netChooser = (net) => (look) => bestOf(forward(net, look.x), offered(look.values));

export { list };
