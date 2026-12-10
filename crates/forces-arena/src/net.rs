/*! Open Historia — forces arena: the commander's network, taught © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of tools/forces-arena/plan-net.mjs: the network that decides the commander's plan (what a game reads:
// planner.js worthOf, kind "net"; the engine's core, planner.rs Policy) and how the arena teaches it. A look's reading
// (FEATURE_NAMES then DETAIL_NAMES), scaled, through a layer of units that are nothing below nothing, to a worth for
// every plan at once; taught the search's ranking of the plans at each look (its values turned into how likely each
// plan is to be the best, the clearer the best the more the look counts), by Adam.
//
// Training is a tool and need not be the same to the bit on every machine (plan-net.mjs says so): its draws are the
// same (mulberry32 from the same seed), its sums are the JavaScript's in the same order, but the logarithm and cosine of
// its first weights and the exponentials of its targets are the machine's, not V8's. What a game reads (the network
// written) is the same on every machine once written.

use crate::json::{self, Json};

/// A random number generator that is the same for the same seed (mulberry32, plan-net.mjs seeded).
pub struct Seeded(u32);

impl Seeded {
    pub fn new(seed: u32) -> Seeded {
        Seeded(seed)
    }

    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
}

/// A look to learn from: the reading, and the search's value of each plan in the network's order.
pub struct Look {
    pub x: Vec<f64>,
    pub values: Vec<f64>,
}

#[derive(Clone)]
pub struct Net {
    pub plans: Vec<String>,
    pub mean: Vec<f64>,
    pub scale: Vec<f64>,
    pub hidden: Vec<Vec<f64>>,
    pub hidden_bias: Vec<f64>,
    pub out: Vec<Vec<f64>>,
    pub out_bias: Vec<f64>,
}

/// How a network is taught (plan-net.mjs trainNet's options).
#[derive(Clone, Copy, Debug)]
pub struct Teach {
    pub hidden: usize,
    pub epochs: usize,
    pub rate: f64,
    pub temper: f64,
    pub decay: f64,
    pub seed: u32,
    pub batch: usize,
}

impl Default for Teach {
    fn default() -> Teach {
        Teach { hidden: 32, epochs: 300, rate: 0.01, temper: 0.3, decay: 1e-4, seed: 1, batch: 64 }
    }
}

/// `Math.round(value * 1e5) / 1e5`: JavaScript's rounding, halves up.
fn round5(value: f64) -> f64 {
    (value * 1e5 + 0.5).floor() / 1e5
}

impl Net {
    /// The worth of every plan for a reading, as a game works it out.
    pub fn forward(&self, features: &[f64]) -> Vec<f64> {
        let x: Vec<f64> = features.iter().enumerate().map(|(at, value)| (value - self.mean[at]) / self.scale[at]).collect();
        let h: Vec<f64> = self
            .hidden
            .iter()
            .enumerate()
            .map(|(unit, row)| {
                let mut sum = self.hidden_bias[unit];
                for at in 0..x.len() {
                    sum += row[at] * x[at];
                }
                if sum > 0.0 { sum } else { 0.0 }
            })
            .collect();
        self.out
            .iter()
            .enumerate()
            .map(|(plan, row)| {
                let mut sum = self.out_bias[plan];
                for unit in 0..h.len() {
                    sum += row[unit] * h[unit];
                }
                sum
            })
            .collect()
    }

    /// The plan it puts first (the first of the most worth).
    pub fn choose(&self, features: &[f64]) -> usize {
        first_most(&self.forward(features))
    }

    /// As plannerPolicy.js and plan-net.mjs write it: { kind, plans, margin, mean, scale, hidden, hiddenBias, out,
    /// outBias, trained }.
    pub fn to_json(&self, trained: &str) -> Json {
        json::object(vec![
            ("kind", Json::Text("net".into())),
            ("plans", Json::List(self.plans.iter().map(|plan| Json::Text(plan.clone())).collect())),
            ("margin", Json::Number(0.0)),
            ("mean", json::numbers(&self.mean)),
            ("scale", json::numbers(&self.scale)),
            ("hidden", Json::List(self.hidden.iter().map(|row| json::numbers(row)).collect())),
            ("hiddenBias", json::numbers(&self.hidden_bias)),
            ("out", Json::List(self.out.iter().map(|row| json::numbers(row)).collect())),
            ("outBias", json::numbers(&self.out_bias)),
            ("trained", Json::Text(trained.into())),
        ])
    }
}

pub fn first_most(values: &[f64]) -> usize {
    let mut best = 0;
    for at in 1..values.len() {
        if values[at] > values[best] {
            best = at;
        }
    }
    best
}

/// The looks to learn from, of records as forge2.mjs keeps them ({ f, d, v: { plan: value } }): the summary and the
/// detail together, and the values in `plans`' order; a record without a value for every plan is left out.
pub fn looks_of(records: &[Json], plans: &[String]) -> Vec<Look> {
    records
        .iter()
        .filter_map(|record| {
            let v = record.get("v")?;
            let values: Option<Vec<f64>> = plans.iter().map(|plan| v.get(plan).and_then(Json::number)).collect();
            let mut x = record.get("f")?.numbers();
            x.extend(record.get("d").map(Json::numbers).unwrap_or_default());
            Some(Look { x, values: values? })
        })
        .collect()
}

/// Teaching the network (plan-net.mjs trainNet).
pub fn train(looks: &[Look], plans: &[String], teach: Teach) -> Net {
    let mut random = Seeded::new(teach.seed);
    let size = looks[0].x.len();
    let count = looks.len() as f64;
    let mean: Vec<f64> = (0..size).map(|at| looks.iter().fold(0.0, |sum, look| sum + look.x[at]) / count).collect();
    let scale: Vec<f64> = (0..size)
        .map(|at| {
            let spread = (looks.iter().fold(0.0, |sum, look| sum + (look.x[at] - mean[at]).powi(2)) / count).sqrt();
            if spread > 1e-6 { spread } else { 1.0 }
        })
        .collect();
    let mut normal = || (-2.0 * (random.next() + 1e-12).ln()).sqrt() * (2.0 * std::f64::consts::PI * random.next()).cos();
    let mut net = Net { plans: plans.to_vec(), mean, scale, hidden: Vec::new(), hidden_bias: vec![0.0; teach.hidden], out: Vec::new(), out_bias: vec![0.0; plans.len()] };
    net.hidden = (0..teach.hidden).map(|_| (0..size).map(|_| normal() * (2.0 / size as f64).sqrt()).collect()).collect();
    net.out = (0..plans.len()).map(|_| (0..teach.hidden).map(|_| normal() * (1.0 / teach.hidden as f64).sqrt()).collect()).collect();
    drop(normal);
    // The targets: how likely each plan is to be the best, by the search.
    let targets: Vec<(Vec<f64>, f64)> = looks
        .iter()
        .map(|look| {
            let most = look.values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let least = look.values.iter().copied().fold(f64::INFINITY, f64::min);
            let spread = (most - least).max(1e-3);
            let t = teach.temper * spread;
            let weights: Vec<f64> = look.values.iter().map(|value| ((value - most) / t).exp()).collect();
            let total: f64 = weights.iter().fold(0.0, |sum, value| sum + value);
            (weights.iter().map(|value| value / total).collect(), spread.min(1.0))
        })
        .collect();
    // Adam, over the four groups of weights: hidden rows, hidden biases, out rows, out biases.
    let rows_of = |net: &Net| -> Vec<Vec<usize>> { vec![net.hidden.iter().map(Vec::len).collect(), vec![net.hidden_bias.len()], net.out.iter().map(Vec::len).collect(), vec![net.out_bias.len()]] };
    let shape = rows_of(&net);
    let zeros = || shape.iter().map(|group| group.iter().map(|length| vec![0.0; *length]).collect::<Vec<_>>()).collect::<Vec<_>>();
    let mut m = zeros();
    let mut v = zeros();
    let mut step = 0i32;
    let mut order: Vec<usize> = (0..looks.len()).collect();
    let plans_count = plans.len();
    for _ in 0..teach.epochs {
        for at in (1..order.len()).rev() {
            let other = (random.next() * (at + 1) as f64).floor() as usize;
            order.swap(at, other);
        }
        let mut start = 0;
        while start < order.len() {
            let chunk = &order[start..(start + teach.batch).min(order.len())];
            let mut grads = zeros();
            for index in chunk {
                let look = &looks[*index];
                let (p, weight) = &targets[*index];
                let x: Vec<f64> = look.x.iter().enumerate().map(|(i, value)| (value - net.mean[i]) / net.scale[i]).collect();
                let pre: Vec<f64> = net.hidden.iter().enumerate().map(|(unit, row)| row.iter().enumerate().fold(net.hidden_bias[unit], |sum, (i, w)| sum + w * x[i])).collect();
                let h: Vec<f64> = pre.iter().map(|value| if *value > 0.0 { *value } else { 0.0 }).collect();
                let logits: Vec<f64> = net.out.iter().enumerate().map(|(plan, row)| row.iter().enumerate().fold(net.out_bias[plan], |sum, (unit, w)| sum + w * h[unit])).collect();
                let most = logits.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                let exps: Vec<f64> = logits.iter().map(|value| (value - most).exp()).collect();
                let total = exps.iter().fold(0.0, |sum, value| sum + value);
                let d_logit: Vec<f64> = (0..plans_count).map(|plan| (weight * (exps[plan] / total - p[plan])) / chunk.len() as f64).collect();
                let mut d_h = vec![0.0; h.len()];
                for (plan, d) in d_logit.iter().enumerate() {
                    for unit in 0..h.len() {
                        grads[2][plan][unit] += d * h[unit];
                        d_h[unit] += d * net.out[plan][unit];
                    }
                    grads[3][0][plan] += d;
                }
                for unit in 0..h.len() {
                    if !(pre[unit] > 0.0) {
                        continue;
                    }
                    for i in 0..x.len() {
                        grads[0][unit][i] += d_h[unit] * x[i];
                    }
                    grads[1][0][unit] += d_h[unit];
                }
            }
            step += 1;
            let groups: [&mut [Vec<f64>]; 4] = [&mut net.hidden, std::slice::from_mut(&mut net.hidden_bias), &mut net.out, std::slice::from_mut(&mut net.out_bias)];
            for (g, group) in groups.into_iter().enumerate() {
                for (r, row) in group.iter_mut().enumerate() {
                    for i in 0..row.len() {
                        let grad = grads[g][r][i] + teach.decay * row[i];
                        m[g][r][i] = 0.9 * m[g][r][i] + 0.1 * grad;
                        v[g][r][i] = 0.999 * v[g][r][i] + 0.001 * grad * grad;
                        let m_hat = m[g][r][i] / (1.0 - 0.9f64.powf(f64::from(step)));
                        let v_hat = v[g][r][i] / (1.0 - 0.999f64.powf(f64::from(step)));
                        row[i] -= (teach.rate * m_hat) / (v_hat.sqrt() + 1e-8);
                    }
                }
            }
            start += teach.batch;
        }
    }
    let round = |values: &[f64]| values.iter().map(|value| round5(*value)).collect::<Vec<f64>>();
    Net {
        plans: net.plans,
        mean: round(&net.mean),
        scale: round(&net.scale),
        hidden: net.hidden.iter().map(|row| round(row)).collect(),
        hidden_bias: round(&net.hidden_bias),
        out: net.out.iter().map(|row| round(row)).collect(),
        out_bias: round(&net.out_bias),
    }
}

/// How well a way of choosing follows the search on looks (plan-net.mjs scoreChooser): how often it gives the search's
/// best, how often where the best is clearly best (by more than `clear`), the share of looks where it is, and how much
/// it gives up on average.
#[derive(Clone, Copy, Debug)]
pub struct Score {
    pub agree: f64,
    pub clear: f64,
    pub clear_share: f64,
    pub regret: f64,
}

pub fn score(looks: &[Look], choose: &dyn Fn(&Look) -> usize, clear: f64) -> Score {
    let (mut agree, mut clear_agree, mut clear_count, mut regret) = (0.0, 0.0, 0.0, 0.0);
    for look in looks {
        let best = first_most(&look.values);
        let chosen = choose(look);
        if chosen == best {
            agree += 1.0;
        }
        let mut sorted = look.values.clone();
        sorted.sort_by(|one, other| other.total_cmp(one));
        if sorted[0] - sorted[1] > clear {
            clear_count += 1.0;
            if chosen == best {
                clear_agree += 1.0;
            }
        }
        regret += look.values[best] - look.values[chosen];
    }
    let count = looks.len() as f64;
    Score { agree: agree / count, clear: if clear_count > 0.0 { clear_agree / clear_count } else { 0.0 }, clear_share: clear_count / count, regret: regret / count }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_draws_are_the_javascripts() {
        // plan-net.mjs seeded(1): the first three draws, as node gives them.
        let mut random = Seeded::new(1);
        let drawn: Vec<f64> = (0..3).map(|_| random.next()).collect();
        assert_eq!(drawn, vec![0.6270739405881613, 0.002735721180215478, 0.5274470399599522]);
    }

    #[test]
    fn a_network_learns_which_plan_is_best() {
        // Two readings; the first plan is best where the first reading is high, the second where it is low.
        let mut random = Seeded::new(7);
        let looks: Vec<Look> = (0..400)
            .map(|_| {
                let a = random.next();
                Look { x: vec![1.0, a], values: if a > 0.5 { vec![1.0, 0.0] } else { vec![0.0, 1.0] } }
            })
            .collect();
        let plans = vec!["one".to_string(), "two".to_string()];
        let net = train(&looks, &plans, Teach { hidden: 8, epochs: 60, ..Teach::default() });
        let found = score(&looks, &|look| net.choose(&look.x), 0.15);
        assert!(found.agree > 0.95, "{found:?}");
    }
}
