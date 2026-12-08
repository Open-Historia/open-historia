// Open Historia — the forces engine's arena: fitting the commander's network.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
// The network of src/runtime/forces/mind.js as a trainer has it: one small stack of layers, told a formation and
// one of the things it could do, that gives that thing a number. It is fitted so that the number says what
// doing that thing is worth: how far short of the best the war came out with the formation doing it.
//
// What the teacher found is not one right answer a formation. It tried every plan it knows, and each plan has
// the formation do one of its candidates and came to some worth. Most mornings the plans come out within a hair
// of each other (the same plan on other dice differs by about 0.05, and the plans from each other by little
// more), and which is "best" is luck: a network fitted to the best alone learns that luck, and that most
// formations are best left as they are, which is what the best plan has most of them do. Fitted to what each
// candidate was worth (aimsOf), it learns nothing from the mornings that did not matter and the size of the
// difference from those that did.
//
// A game never loads this: it has the weights (mindWeights.js) and the few sums of mind.js scoreOf.

// A number from 0 up to 1 from a seed: the same seed, the same numbers.
export const drawer = (seed) => {
  let state = (Number(seed) >>> 0) || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
};

// A network of the sizes given ([inputs, a layer, a layer, 1]) with small weights drawn from a seed.
export const freshNet = (sizes, seed = 1) => {
  const draw = drawer(seed);
  const layers = [];
  for (let at = 0; at + 1 < sizes.length; at += 1) {
    const into = sizes[at];
    const out = sizes[at + 1];
    const reach = Math.sqrt(6 / into);
    layers.push({ into, out, w: Float64Array.from({ length: into * out }, () => (draw() * 2 - 1) * reach), b: new Float64Array(out) });
  }
  return { layers };
};

// (What a plan that was not tried has a formation do, as mind-worker.mjs writes it.)
const NOT_TRIED = 255;

// The records of many wars, laid end to end.
//   bases     a formation's own numbers, `baseSize` each; details, its candidates' numbers, `detailSize` each
//   counts    how many candidates each formation had; labels, which of them the best plan had it do
//   planLabels, planValues   for every plan (`plans` of them a formation): which candidate it had the formation
//             do (255 where the plan was not tried), and what the plan came to
//   group     a number a part (the theatre its war was fought on), carried onto each of its formations
export const joinRecords = (parts, baseSize, detailSize) => {
  let samples = 0;
  let rows = 0;
  for (const part of parts) {
    samples += part.counts.length;
    rows += part.details.length / detailSize;
  }
  const plans = parts.length > 0 ? parts[0].plans ?? 0 : 0;
  const data = {
    samples,
    rows,
    baseSize,
    detailSize,
    plans,
    bases: new Float32Array(samples * baseSize),
    details: new Float32Array(rows * detailSize),
    counts: new Uint8Array(samples),
    labels: new Uint8Array(samples),
    starts: new Uint32Array(samples),
    kinds: new Uint8Array(rows),
    groups: new Int32Array(samples),
    planLabels: new Uint8Array(samples * plans).fill(NOT_TRIED),
    planValues: new Float32Array(samples * plans),
  };
  let sample = 0;
  let row = 0;
  for (const part of parts) {
    data.bases.set(part.bases, sample * baseSize);
    data.details.set(part.details, row * detailSize);
    data.kinds.set(part.kinds, row);
    if (plans > 0 && part.planLabels) {
      data.planLabels.set(part.planLabels, sample * plans);
      data.planValues.set(part.planValues, sample * plans);
    }
    for (let at = 0; at < part.counts.length; at += 1) {
      data.counts[sample] = part.counts[at];
      data.labels[sample] = part.labels[at];
      data.starts[sample] = row;
      data.groups[sample] = part.group ?? 0;
      row += part.counts[at];
      sample += 1;
    }
  }
  return data;
};

// What each candidate of each formation was worth to the teacher: the most a plan that has the formation do it
// came to (going on as it is counted `stay` better than it came out: a staff that changes its mind for nothing
// carries nothing through), and nothing known (-Infinity) for one no plan has it do. With the most of them a
// formation (`tops`).
export const worthsOf = (data, { stay = 0 } = {}) => {
  const worths = new Float64Array(data.rows).fill(-Infinity);
  const tops = new Float64Array(data.samples).fill(-Infinity);
  for (let sample = 0; sample < data.samples; sample += 1) {
    const start = data.starts[sample];
    const count = data.counts[sample];
    for (let plan = 0; plan < data.plans; plan += 1) {
      const label = data.planLabels[sample * data.plans + plan];
      if (label === NOT_TRIED || label >= count) continue;
      const value = data.planValues[sample * data.plans + plan] + (label === 0 ? stay : 0);
      if (value > worths[start + label]) worths[start + label] = value;
      if (value > tops[sample]) tops[sample] = value;
    }
  }
  return { worths, tops };
};

// What the fitting aims at, a number a candidate (`aims`), and how much each formation counts (`heft`).
//   how      "worth" (what is fitted by default): the network's number for a candidate is to be how far short
//            of the best the war came out with the formation doing it (nought for the best, less for the
//            rest, no lower than `deep` below). A formation then does what is expected to come out best, which
//            is not always what was most often best: an attack that is now and then much the better thing and
//            otherwise no worse is worth ordering, though holding the line is "right" more often. What no plan
//            has the formation do is taken to be a little worse than the worst that was tried.
//            "chance": the network's numbers are made into chances that add up to one, and a candidate's is to
//            be large by how near the best a plan that has the formation do it came (`temper`: one that came
//            that much short gets about a third of the best one's; nought, the best plan's candidate gets
//            all). A formation where nothing came out ahead counts for little.
//   stay     see worthsOf
export const aimsOf = (data, { how = "worth", temper = 0.15, stay = 0.05, deep = 3 } = {}) => {
  const aims = new Float32Array(data.rows);
  const heft = new Float32Array(data.samples).fill(1);
  const known = data.plans > 0;
  const soft = temper > 0 && known;
  const { worths, tops } = known ? worthsOf(data, { stay }) : { worths: null, tops: null };
  if (how === "worth" && known) {
    for (let sample = 0; sample < data.samples; sample += 1) {
      const start = data.starts[sample];
      const count = data.counts[sample];
      if (tops[sample] === -Infinity) {
        // (Nothing was tried: all that is known is which it was told to do.)
        for (let at = 0; at < count; at += 1) aims[start + at] = at === data.labels[sample] ? 0 : -1;
        continue;
      }
      let worst = 0;
      for (let at = 0; at < count; at += 1) if (worths[start + at] > -Infinity) worst = Math.min(worst, worths[start + at] - tops[sample]);
      for (let at = 0; at < count; at += 1) aims[start + at] = Math.max(-deep, worths[start + at] > -Infinity ? worths[start + at] - tops[sample] : worst - 0.25);
    }
    return { how, aims, heft };
  }
  for (let sample = 0; sample < data.samples; sample += 1) {
    const start = data.starts[sample];
    const count = data.counts[sample];
    if (!soft || tops[sample] === -Infinity) {
      aims[start + data.labels[sample]] = 1;
      continue;
    }
    let total = 0;
    let named = 0;
    for (let at = 0; at < count; at += 1) {
      if (worths[start + at] === -Infinity) continue;
      aims[start + at] = Math.exp((worths[start + at] - tops[sample]) / temper);
      total += aims[start + at];
      named += 1;
    }
    let spread = 0;
    for (let at = 0; at < count; at += 1) {
      if (!(aims[start + at] > 0)) continue;
      aims[start + at] /= total;
      spread -= aims[start + at] * Math.log(aims[start + at]);
    }
    // (Where the plans had it do different things and none came out ahead, there was nothing to learn.)
    if (named > 1) heft[sample] = 0.1 + 0.9 * (1 - spread / Math.log(named));
  }
  return { how: "chance", aims, heft };
};

// What the network makes of every candidate of one formation, keeping what the layers held (for fitting).
const forward = (net, data, sample, work) => {
  const [first, second, last] = net.layers;
  const { baseSize, detailSize } = data;
  const count = data.counts[sample];
  const baseAt = sample * baseSize;
  // The first layer's sums of what is the same for every candidate: the formation's own numbers.
  for (let unit = 0; unit < first.out; unit += 1) {
    let sum = first.b[unit];
    const row = unit * first.into;
    for (let from = 0; from < baseSize; from += 1) sum += first.w[row + from] * data.bases[baseAt + from];
    work.shared[unit] = sum;
  }
  for (let candidate = 0; candidate < count; candidate += 1) {
    const detailAt = (data.starts[sample] + candidate) * detailSize;
    const h1 = work.h1[candidate];
    for (let unit = 0; unit < first.out; unit += 1) {
      let sum = work.shared[unit];
      const row = unit * first.into + baseSize;
      for (let from = 0; from < detailSize; from += 1) sum += first.w[row + from] * data.details[detailAt + from];
      h1[unit] = sum > 0 ? sum : 0;
    }
    const h2 = work.h2[candidate];
    for (let unit = 0; unit < second.out; unit += 1) {
      let sum = second.b[unit];
      const row = unit * second.into;
      for (let from = 0; from < second.into; from += 1) sum += second.w[row + from] * h1[from];
      h2[unit] = sum > 0 ? sum : 0;
    }
    let score = last.b[0];
    for (let from = 0; from < last.into; from += 1) score += last.w[from] * h2[from];
    work.scores[candidate] = score;
  }
  return count;
};

const workFor = (net) => ({
  shared: new Float64Array(net.layers[0].out),
  h1: Array.from({ length: 32 }, () => new Float64Array(net.layers[0].out)),
  h2: Array.from({ length: 32 }, () => new Float64Array(net.layers[1].out)),
  scores: new Float64Array(32),
  chances: new Float64Array(32),
  d1: new Float64Array(net.layers[0].out),
  d1all: new Float64Array(net.layers[0].out),
  d2: new Float64Array(net.layers[1].out),
});

// How the network does on some of the records:
//   right    how often its highest is what the best plan had the formation do
//   near     how often its highest is what a plan that came within `slack` of the best had it do
//   short    how far short of the best the plans that have the formation do what it chose came out, on average
//            (what no plan has it do counts as the worst of the plans); wrong, how often by more than one
//   told, chose   by kind of candidate (`kinds` names): the share the best plan had formations do, and the
//            share the network chose
export const measure = (net, data, samples, { slack = 0.15, stay = 0.05, kinds = 0 } = {}) => {
  const work = workFor(net);
  const { worths, tops } = data.plans > 0 ? worthsOf(data, { stay }) : { worths: null, tops: null };
  let right = 0;
  let near = 0;
  let short = 0;
  let wrong = 0;
  const told = new Array(kinds).fill(0);
  const chose = new Array(kinds).fill(0);
  for (const sample of samples) {
    const count = forward(net, data, sample, work);
    const start = data.starts[sample];
    let most = -Infinity;
    let best = 0;
    for (let at = 0; at < count; at += 1) {
      if (work.scores[at] > most) {
        most = work.scores[at];
        best = at;
      }
    }
    if (best === data.labels[sample]) right += 1;
    if (kinds > 0) {
      told[data.kinds[start + data.labels[sample]]] += 1;
      chose[data.kinds[start + best]] += 1;
    }
    if (!worths || tops[sample] === -Infinity) {
      if (best === data.labels[sample]) near += 1;
      continue;
    }
    let worst = Infinity;
    for (let at = 0; at < count; at += 1) if (worths[start + at] > -Infinity && worths[start + at] < worst) worst = worths[start + at];
    const got = worths[start + best] > -Infinity ? worths[start + best] : worst;
    if (tops[sample] - got <= slack) near += 1;
    if (tops[sample] - got > 1) wrong += 1;
    short += tops[sample] - got;
  }
  const all = Math.max(1, samples.length);
  return { right: right / all, near: near / all, short: short / all, wrong: wrong / all, told: told.map((value) => value / all), chose: chose.map((value) => value / all) };
};

// The network fitted to the records: so many times through them, a few formations at a time.
//   on        which of the records to fit to (their places); the rest are for measuring
//   aims      aimsOf(data, ...): what each candidate should be given, and how much each formation counts
export const fitNet = (net, data, on, { aims, epochs = 20, batch = 64, rate = 0.002, decay = 0.92, shrink = 1e-5, seed = 7, tell = null } = {}) => {
  const [first, second, last] = net.layers;
  const { baseSize, detailSize } = data;
  const aim = aims ?? aimsOf(data);
  const byWorth = aim.how === "worth";
  const work = workFor(net);
  const draw = drawer(seed);
  const grads = net.layers.map((layer) => ({ w: new Float64Array(layer.w.length), b: new Float64Array(layer.b.length) }));
  const moment = net.layers.map((layer) => ({ w: new Float64Array(layer.w.length), b: new Float64Array(layer.b.length) }));
  const second2 = net.layers.map((layer) => ({ w: new Float64Array(layer.w.length), b: new Float64Array(layer.b.length) }));
  let step = 0;
  const order = Uint32Array.from(on);
  for (let epoch = 0; epoch < epochs; epoch += 1) {
    // (Shuffled, the same way for the same seed.)
    for (let at = order.length - 1; at > 0; at -= 1) {
      const other = Math.floor(draw() * (at + 1));
      const kept = order[at];
      order[at] = order[other];
      order[other] = kept;
    }
    const pace = rate * decay ** epoch;
    for (let from = 0; from < order.length; from += batch) {
      const upTo = Math.min(order.length, from + batch);
      for (const grad of grads) {
        grad.w.fill(0);
        grad.b.fill(0);
      }
      let size = 0;
      for (let pick = from; pick < upTo; pick += 1) {
        const sample = order[pick];
        const count = forward(net, data, sample, work);
        const start = data.starts[sample];
        const weight = aim.heft[sample];
        size += weight;
        let most = -Infinity;
        for (let at = 0; at < count; at += 1) if (work.scores[at] > most) most = work.scores[at];
        let total = 0;
        for (let at = 0; at < count; at += 1) {
          work.chances[at] = Math.exp(work.scores[at] - most);
          total += work.chances[at];
        }
        work.d1all.fill(0);
        const baseAt = sample * baseSize;
        for (let candidate = 0; candidate < count; candidate += 1) {
          // How far off it is: its number from the worth it should be (pulled no harder than by one, however
          // far off), or its chance from the chance it should have.
          const off = work.scores[candidate] - aim.aims[start + candidate];
          const error = weight * (byWorth ? (off > 1 ? 1 : off < -1 ? -1 : off) : work.chances[candidate] / total - aim.aims[start + candidate]);
          if (error === 0) continue;
          const h1 = work.h1[candidate];
          const h2 = work.h2[candidate];
          grads[2].b[0] += error;
          for (let unit = 0; unit < last.into; unit += 1) {
            grads[2].w[unit] += error * h2[unit];
            work.d2[unit] = h2[unit] > 0 ? error * last.w[unit] : 0;
          }
          work.d1.fill(0);
          for (let unit = 0; unit < second.out; unit += 1) {
            const delta = work.d2[unit];
            if (delta === 0) continue;
            grads[1].b[unit] += delta;
            const row = unit * second.into;
            for (let back = 0; back < second.into; back += 1) {
              grads[1].w[row + back] += delta * h1[back];
              work.d1[back] += delta * second.w[row + back];
            }
          }
          const detailAt = (start + candidate) * detailSize;
          for (let unit = 0; unit < first.out; unit += 1) {
            const delta = h1[unit] > 0 ? work.d1[unit] : 0;
            if (delta === 0) continue;
            work.d1all[unit] += delta;
            const row = unit * first.into + baseSize;
            for (let back = 0; back < detailSize; back += 1) grads[0].w[row + back] += delta * data.details[detailAt + back];
          }
        }
        for (let unit = 0; unit < first.out; unit += 1) {
          const delta = work.d1all[unit];
          if (delta === 0) continue;
          grads[0].b[unit] += delta;
          const row = unit * first.into;
          for (let back = 0; back < baseSize; back += 1) grads[0].w[row + back] += delta * data.bases[baseAt + back];
        }
      }
      if (!(size > 0)) continue;
      step += 1;
      const fixA = 1 - 0.9 ** step;
      const fixB = 1 - 0.999 ** step;
      for (let at = 0; at < net.layers.length; at += 1) {
        for (const part of ["w", "b"]) {
          const values = net.layers[at][part];
          const grad = grads[at][part];
          const m = moment[at][part];
          const v = second2[at][part];
          for (let index = 0; index < values.length; index += 1) {
            const slope = grad[index] / size + (part === "w" ? shrink * values[index] : 0);
            m[index] = 0.9 * m[index] + 0.1 * slope;
            v[index] = 0.999 * v[index] + 0.001 * slope * slope;
            values[index] -= (pace * (m[index] / fixA)) / (Math.sqrt(v[index] / fixB) + 1e-8);
          }
        }
      }
    }
    if (typeof tell === "function") tell(epoch);
  }
  return net;
};

// The network as a game keeps it: plain lists of numbers, rounded.
export const plainNet = (net, trained) => ({
  trained,
  layers: net.layers.map((layer) => ({ into: layer.into, out: layer.out, w: Array.from(layer.w, (value) => Math.round(value * 1e5) / 1e5), b: Array.from(layer.b, (value) => Math.round(value * 1e5) / 1e5) })),
});
// And back: a network to go on fitting from what a game keeps.
export const netFrom = (plain) => ({ layers: plain.layers.map((layer) => ({ into: layer.into, out: layer.out, w: Float64Array.from(layer.w), b: Float64Array.from(layer.b) })) });

// The file a game loads the network from (src/runtime/forces/mindWeights.js), as text.
export const shippedText = (weights) => `/*! Open Historia — forces: what the commander's network has learnt © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The weights of mind.js's network: its layers, each a row of weights a unit and a number to add. Written by
// tools/forces-arena/mind-train.mjs from its training: do not edit by hand. With none trained yet (\`trained\`
// empty) the commander goes on as the plain staff would.
export const MIND_WEIGHTS = Object.freeze(${JSON.stringify(weights)});
`;
