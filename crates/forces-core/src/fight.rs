/*! Open Historia — forces core: a day's fighting © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of combat.js fightDay's fight: every pair in contact of which one means to fight (and those barred at the
// enemy's line, and those assaulting a fortified line), no more than FRONTAGE on one, which way each faces (faceUp),
// every blow and what each costs (dayLosses, fortune, the story's tilt). One call a day.
//
// What it reads crosses as data (the owner's ruling: data, never callbacks):
//   - the run's formations as columns: place, region, owner, id, flags (gone, broken, idle, rested, driven, presses:
//     combat.js presses, the rule the commanders read too), strength, the way it faced and the day it last did; and what
//     it fights with as numbers made by the formulae the planning reads as well (combat.js attackOf, the base of
//     defenceOf, its readiness, its works and its ground: one formula each, in JavaScript until the planner moves);
//   - the run's formations by region as it filed them (run.byRegion), the day's lines (the taking's link columns), each
//     one barred at the enemy's line (the one it meets, and how thin he is there: combat.js thinOf), each fortified
//     line's garrison where one is assaulted, and the sky's attack by region.
// What it hands back: the pairs fought, each formation's pairs, pressed, odds and front, the blows by the one struck in
// the order they fell, the day's toll in the order it was taken, and what each pair cost each side. What follows (the
// toll taken, breaking, the battles told, ground given, the lines worn) is the door's.
//
// Sum for sum as combat.js was: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::globe::{draw_from, km_apart_at_least, km_between, local_km, offset_by, Measure};
use crate::num::{ceil, max, min, sqrt};
use crate::rules::Rules;

/// A formation's `flags`.
pub const GONE: u8 = 1;
pub const OUT: u8 = 2;
pub const IDLE: u8 = 4;
pub const RESTED: u8 = 8;
pub const DRIVEN: u8 = 16;
pub const PRESSES: u8 = 32;

// Coming into a fight from several ways at once, a formation faces them all where what they bring comes from one way
// more than this share; else the strongest of them.
const FACE_HELD: f64 = 0.25;

/// The era's numbers and the rules' constants (constants.js), told with each day.
#[derive(Default, Clone, Copy)]
pub struct Numbers {
    pub reach: f64,
    pub frontage: f64,
    pub still_edge: f64,
    pub strait_attack: f64,
    pub fight_loss: f64,
    pub attack_cost: f64,
    pub odds_least: f64,
    pub odds_most: f64,
    pub luck: f64,
    pub drive_tilt: f64,
    pub pursuit_share: f64,
    pub flank_rear_cos: f64,
    pub flank_side_cos: f64,
    pub flanked_defence: f64,
    pub surrounded_defence: f64,
    pub day: f64,
}

impl Numbers {
    pub fn of(n: &[f64]) -> Numbers {
        Numbers {
            reach: n[0],
            frontage: n[1],
            still_edge: n[2],
            strait_attack: n[3],
            fight_loss: n[4],
            attack_cost: n[5],
            odds_least: n[6],
            odds_most: n[7],
            luck: n[8],
            drive_tilt: n[9],
            pursuit_share: n[10],
            flank_rear_cos: n[11],
            flank_side_cos: n[12],
            flanked_defence: n[13],
            surrounded_defence: n[14],
            day: n[15],
        }
    }

    /// The odds a fight is weighed at, held between ODDS_LEAST and ODDS_MOST.
    #[inline]
    fn held(&self, odds: f64) -> f64 {
        if odds < self.odds_least { self.odds_least } else if odds > self.odds_most { self.odds_most } else { odds }
    }

    /// What a day's fight at these odds costs (combat.js dayLosses): the one pressed, and those that pressed it.
    pub fn day_losses(&self, odds: f64) -> (f64, f64) {
        (self.fight_loss * sqrt(self.held(odds)), self.fight_loss * self.attack_cost * sqrt(self.held(1.0 / odds)))
    }
}

struct Pair {
    a: usize,
    b: usize,
    a_wants: bool,
    b_wants: bool,
    /// The one that holds a stretch of the line struck between two of its formations, and how thin he is there.
    thin: Option<(usize, f64)>,
    order: [f64; 3],
}

struct Blow {
    from: usize,
    pair: usize,
    odds: f64,
    back: bool,
}

#[derive(Default)]
pub struct Fight {
    pub count: usize,
    pub lng: Vec<f64>,
    pub lat: Vec<f64>,
    pub region: Vec<i32>,
    pub owner: Vec<u32>,
    pub id: Vec<u32>,
    pub flags: Vec<u8>,
    pub strength: Vec<f64>,
    pub attack: Vec<f64>,
    pub defence: Vec<f64>,
    pub ready: Vec<f64>,
    pub works: Vec<f64>,
    pub ground: Vec<f64>,
    pub front_x: Vec<f64>,
    pub front_y: Vec<f64>,
    pub front_day: Vec<f64>,
    /// The sky's attack by region (conditions.js skyOn).
    pub sky: Vec<f64>,
    pub out: Vec<f64>,
    text: Vec<u16>,
    numbers: Numbers,
    pairs: Vec<Pair>,
    // ---- what giving ground reads (give) ----
    /// Of those struck, the blows in their order, and the odds against each; how many each pressed.
    blows: Vec<(usize, Vec<Blow>)>,
    odds: Vec<f64>,
    pressed: Vec<f64>,
    /// GIVE_* below, told after the toll: whether it is gone, broken, told to stand, driven, conquering, fed, falling
    /// back, trespassing, behind a fortified line; how far it went today; its kind's advance in the era; its speed.
    pub give_flags: Vec<u16>,
    pub moved: Vec<f64>,
    pub advance: Vec<f64>,
    pub speed: Vec<f64>,
}

/// A formation's `give_flags`.
pub const GIVE_GONE: u16 = 1;
pub const GIVE_OUT: u16 = 2;
pub const GIVE_STAND: u16 = 4;
pub const GIVE_DRIVEN: u16 = 8;
pub const GIVE_CONQUERS: u16 = 16;
pub const GIVE_FED: u16 = 32;
pub const GIVE_BACK: u16 = 64;
pub const GIVE_TRESPASS: u16 = 128;
pub const GIVE_LINE: u16 = 256;
// How far apart the places are that ground given is walked over: each one's region is asked of.
const GIVE_STEP_KM: f64 = 1.0;

/// What the fight reads of the run and the map, borrowed for a call.
pub struct Reads<'a> {
    pub world: &'a mut World,
    pub rules: &'a Rules,
    pub measure: &'a Measure,
    pub seed: &'a [u16],
    pub ids: &'a [Vec<u16>],
    pub link_a: &'a [i32],
    pub link_b: &'a [i32],
}

impl Fight {
    pub fn size(&mut self, count: usize, regions: usize) {
        self.count = count;
        for column in [&mut self.attack, &mut self.defence, &mut self.ready, &mut self.works, &mut self.ground, &mut self.front_x, &mut self.front_y, &mut self.front_day] {
            column.resize(count, 0.0);
        }
        self.flags.resize(count, 0);
        self.sky.resize(regions, 1.0);
        self.give_flags.resize(count, 0);
        for column in [&mut self.moved, &mut self.advance, &mut self.speed] {
            column.resize(count, 0.0);
        }
    }

    /// The run's store's columns of where each formation stands, whose it is, its strength and its id's number, lent to
    /// the fight for a call (swapped, never copied): lent again, they go back. Ground given moves the store's own, and
    /// the toll takes its losses there.
    pub fn lend(&mut self, forces: &mut crate::forces::Forces) {
        std::mem::swap(&mut self.lng, &mut forces.lng);
        std::mem::swap(&mut self.lat, &mut forces.lat);
        std::mem::swap(&mut self.region, &mut forces.region);
        std::mem::swap(&mut self.owner, &mut forces.owner);
        std::mem::swap(&mut self.strength, &mut forces.strength);
        std::mem::swap(&mut self.id, &mut forces.id);
    }

    #[inline]
    fn has(&self, t: usize, flag: u8) -> bool {
        self.flags[t] & flag != 0
    }

    /// Which side of a formation one at a place comes at (combat.js sideOf): 1 its front, else what it is worth there.
    fn side_of(&self, n: &Numbers, measure: &Measure, t: usize, lng: f64, lat: f64) -> f64 {
        let front = [self.front_x[t], self.front_y[t]];
        if front[0].is_nan() {
            return 1.0;
        }
        let [x, y] = local_km(lng, lat, self.lng[t], self.lat[t], measure);
        let apart = sqrt(x * x + y * y);
        if !(apart > 0.0) {
            return 1.0;
        }
        let toward = (x * front[0] + y * front[1]) / apart;
        if toward < n.flank_rear_cos {
            n.surrounded_defence
        } else if toward < n.flank_side_cos {
            n.flanked_defence
        } else {
            1.0
        }
    }

    /// What it takes to hurt a formation struck from a place (combat.js defenceOf): standing its ground, or in the open;
    /// the less where that one has come round beside or behind it, where its works count for nothing.
    fn defence_of(&self, n: &Numbers, measure: &Measure, t: usize, standing: bool, from: usize) -> f64 {
        let turned = self.side_of(n, measure, t, self.lng[from], self.lat[from]);
        let base = self.defence[t] * turned;
        if !standing {
            return base;
        }
        base * self.ready[t] * (if turned == 1.0 { self.works[t] } else { 1.0 }) * self.ground[t]
    }

    /// Whether the map has a land link between two regions (atlas.js linkOf(a, b).kind === "land").
fn land_between(world: &World, a: i32, b: i32) -> bool {
    let links = &world.links;
    a >= 0 && links.of_region.get(a as usize).is_some_and(|list| list.iter().any(|link| links.across(*link as usize, a as u32) == b as u32 && links.land[*link as usize]))
}

/// The region a link across joins two regions by is a strait (atlas.js linkOf).
    fn strait_between(world: &World, a: i32, b: i32) -> bool {
        let links = &world.links;
        links.of_region.get(a as usize).is_some_and(|list| list.iter().any(|link| links.across(*link as usize, a as u32) == b as u32 && links.strait[*link as usize]))
    }

    /// Fortune for a blow: 1 + LUCK * (2 * drawFrom(`${seed}|${date}|${from}|${upon}`) - 1).
    fn fortune(&mut self, r: &Reads, n: &Numbers, date: &[u16], from: usize, upon: usize) -> f64 {
        let text = &mut self.text;
        text.clear();
        text.extend_from_slice(r.seed);
        text.push(b'|' as u16);
        text.extend_from_slice(date);
        text.push(b'|' as u16);
        text.extend_from_slice(&r.ids[self.id[from] as usize]);
        text.push(b'|' as u16);
        text.extend_from_slice(&r.ids[self.id[upon] as usize]);
        1.0 + n.luck * (2.0 * draw_from(text) - 1.0)
    }

    /// The day's pairs (combat.js fightDay's first half): `n` the numbers; `by_offsets`, `by_list` the formations by region
    /// as the run filed them; `barred` [one barred, the one it meets, his thinness] each; `walls` [one assaulting a line,
    /// how many man the stretch, then each] each. Only place, region, owner and flags are read. `out` is [those in a
    /// pair, then each], in the order first met: what they fight with is told of them alone before the blows.
    pub fn pairs(&mut self, r: &mut Reads, n: &Numbers, by_offsets: &[i32], by_list: &[i32], barred: &[f64], walls: &[f64]) {
        self.numbers = *n;
        let count = self.count;
        let measure = r.measure;
        let rules = r.rules;
        let reach = n.reach;
        let in_region = |region: i32| -> &[i32] {
            let at = region as usize;
            if region >= 0 && at + 1 < by_offsets.len() { &by_list[by_offsets[at] as usize..by_offsets[at + 1] as usize] } else { &[] }
        };
        // Every pair in contact of which one means to fight. `a` comes before `b` in the list.
        let mut pairs: Vec<Pair> = Vec::new();
        let add = |pairs: &mut Vec<Pair>, a: usize, b: usize, a_wants: bool, b_wants: bool, thin: Option<(usize, f64)>| -> Option<usize> {
            if !a_wants && !b_wants {
                return None;
            }
            pairs.push(Pair { a, b, a_wants, b_wants, thin, order: [0.0; 3] });
            Some(pairs.len() - 1)
        };
        // (A formation idle today looks for nobody: one that has come within contact of it since is found by his own
        // looking, and the pair put where the idle one's looking would have put it, had it looked.)
        let mut behind = false;
        let mut regions = Vec::new();
        let mut round = Vec::new();
        for t in 0..count {
            if self.has(t, GONE) || self.region[t] < 0 || self.has(t, IDLE) {
                continue;
            }
            r.world.places.regions_near(self.lng[t], self.lat[t], reach, &mut regions);
            for (near, region) in regions.iter().enumerate() {
                let here = in_region(*region);
                for (slot, other) in here.iter().enumerate() {
                    let o = *other as usize;
                    if self.has(o, GONE) || o == t || self.owner[o] == self.owner[t] || (o <= t && !self.has(o, IDLE)) || !rules.hostile(self.owner[t], self.owner[o]) {
                        continue;
                    }
                    if km_apart_at_least(self.lat[t], self.lat[o], measure) > reach || km_between(self.lng[t], self.lat[t], self.lng[o], self.lat[o], measure) > reach {
                        continue;
                    }
                    if o > t {
                        if let Some(p) = add(&mut pairs, t, o, self.has(t, PRESSES), self.has(o, PRESSES), None) {
                            pairs[p].order = [t as f64, near as f64, slot as f64];
                        }
                        continue;
                    }
                    // (An idle one before him in the list: found where its own looking would have found him, if it would.)
                    r.world.places.regions_near(self.lng[o], self.lat[o], reach, &mut round);
                    let Some(rank) = round.iter().position(|region| *region == self.region[t]) else {
                        continue;
                    };
                    if let Some(p) = add(&mut pairs, o, t, self.has(o, PRESSES), self.has(t, PRESSES), None) {
                        let slot = in_region(self.region[t]).iter().position(|one| *one as usize == t).map_or(-1.0, |at| at as f64);
                        pairs[p].order = [o as f64, rank as f64, slot];
                        behind = true;
                    }
                }
            }
        }
        if behind {
            pairs.sort_by(|one, other| {
                for k in 0..3 {
                    let by = one.order[k] - other.order[k];
                    if by != 0.0 {
                        return if by < 0.0 { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater };
                    }
                }
                std::cmp::Ordering::Equal
            });
        }
        let key = |a: usize, b: usize| a as i64 * 65536 + b as i64;
        let mut known: crate::fast::HashSet<i64> = pairs.iter().map(|pair| key(pair.a, pair.b)).collect();
        // One stopped at the enemy's line fights the nearer of the two that hold that stretch of it, who is the thinner
        // there the longer the stretch.
        for each in barred.chunks_exact(3) {
            let t = each[0] as usize;
            let holder = each[1] as usize;
            if self.has(t, GONE) || !self.has(t, PRESSES) {
                continue;
            }
            if self.has(holder, GONE) || self.has(holder, OUT) || !rules.hostile(self.owner[t], self.owner[holder]) {
                continue;
            }
            let (first, second) = if t < holder { (t, holder) } else { (holder, t) };
            if !known.insert(key(first, second)) {
                continue;
            }
            add(&mut pairs, first, second, first == t || self.has(holder, PRESSES), second == t || self.has(holder, PRESSES), Some((holder, each[2])));
        }
        // One assaulting a stretch of a fortified line fights whoever mans it, however far along it they stand.
        let mut k = 0;
        while k < walls.len() {
            let t = walls[k] as usize;
            let manning = walls[k + 1] as usize;
            let garrison = &walls[k + 2..k + 2 + manning];
            k += 2 + manning;
            if self.has(t, GONE) || !self.has(t, PRESSES) {
                continue;
            }
            for defender in garrison {
                let d = *defender as usize;
                if self.has(d, GONE) || self.has(d, OUT) || !rules.hostile(self.owner[t], self.owner[d]) {
                    continue;
                }
                let (first, second) = if t < d { (t, d) } else { (d, t) };
                if !known.insert(key(first, second)) {
                    continue;
                }
                add(&mut pairs, first, second, first == t, second == t, None);
            }
        }
        let mut seen = vec![false; count];
        self.out.clear();
        self.out.push(0.0);
        for pair in &pairs {
            for t in [pair.a, pair.b] {
                if !seen[t] {
                    seen[t] = true;
                    self.out.push(t as f64);
                }
            }
        }
        self.out[0] = (self.out.len() - 1) as f64;
        self.pairs = pairs;
    }

    /// The day's blows (combat.js fightDay's second half, to the toll), of the pairs found, what those in them fight
    /// with told: `date` the day's date as text. `out` is what it did (below).
    pub fn strike(&mut self, r: &mut Reads, date: &[u16]) {
        let n = &self.numbers.clone();
        let mut pairs = std::mem::take(&mut self.pairs);
        let count = self.count;
        let measure = r.measure;
        // No more than FRONTAGE press on one: the strongest do, and the rest wait.
        let mut pressing: Vec<(usize, Vec<usize>)> = Vec::new();
        let mut slot_of: HashMap<usize, usize> = HashMap::default();
        for (p, pair) in pairs.iter().enumerate() {
            for (wants, defender) in [(pair.a_wants, pair.b), (pair.b_wants, pair.a)] {
                if !wants {
                    continue;
                }
                let slot = *slot_of.entry(defender).or_insert_with(|| {
                    pressing.push((defender, Vec::new()));
                    pressing.len() - 1
                });
                pressing[slot].1.push(p);
            }
        }
        for (defender, upon) in &mut pressing {
            if upon.len() as f64 <= n.frontage {
                continue;
            }
            let attacker_of = |p: usize| if pairs[p].a == *defender { pairs[p].b } else { pairs[p].a };
            upon.sort_by(|one, other| {
                let (x, y) = (attacker_of(*one), attacker_of(*other));
                let by = self.attack[y] - self.attack[x];
                if by != 0.0 && !by.is_nan() {
                    return if by < 0.0 { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater };
                }
                x.cmp(&y)
            });
            for p in upon.iter().skip(n.frontage as usize) {
                if pairs[*p].a == *defender {
                    pairs[*p].b_wants = false;
                } else {
                    pairs[*p].a_wants = false;
                }
            }
        }
        let live: Vec<usize> = (0..pairs.len()).filter(|p| pairs[*p].a_wants || pairs[*p].b_wants).collect();
        let mut fights = vec![0.0f64; count];
        let mut pressed = vec![0.0f64; count];
        for p in &live {
            let pair = &pairs[*p];
            fights[pair.a] += 1.0;
            fights[pair.b] += 1.0;
            if pair.a_wants {
                pressed[pair.a] += 1.0;
            }
            if pair.b_wants {
                pressed[pair.b] += 1.0;
            }
        }
        let fronts = self.face_up(r, n, &pairs, &live);
        // Every blow of the day, by the one it falls on, in the order each was first struck.
        let mut blows: Vec<(usize, Vec<Blow>)> = Vec::new();
        let mut blows_of: HashMap<usize, usize> = HashMap::default();
        let mut struck = vec![false; live.len()];
        for (at, p) in live.iter().enumerate() {
            let pair = &pairs[*p];
            for (from, upon, wants, back) in [(pair.a, pair.b, pair.a_wants, pair.b_wants), (pair.b, pair.a, pair.b_wants, pair.a_wants)] {
                if !wants || self.has(from, OUT) {
                    continue;
                }
                // (One that did not advance yesterday comes at it, or stands, the stronger for it: STILL_EDGE.)
                let mut weight = (self.attack[from] / pressed[from]) * (if self.has(from, RESTED) { 1.0 + n.still_edge } else { 1.0 });
                // (Its weather blunts it.)
                if self.region[from] >= 0 {
                    weight *= self.sky[self.region[from] as usize];
                }
                if self.region[from] != self.region[upon] && self.region[from] >= 0 && self.region[upon] >= 0 && Self::strait_between(r.world, self.region[from], self.region[upon]) {
                    weight *= n.strait_attack;
                }
                // (Where the line was struck between two of its formations, the one that answers for that stretch is spread
                // along it.)
                if let Some((of, share)) = pair.thin {
                    if of == from {
                        weight *= share;
                    }
                }
                // (A blow of no weight is no blow.)
                if !(weight > 0.0) {
                    continue;
                }
                let thin_upon = match pair.thin {
                    Some((of, share)) if of == upon => share,
                    _ => 1.0,
                };
                let stands = (self.strength[upon] / 100.0) * self.defence_of(n, measure, upon, !back && !self.has(upon, OUT), from) * thin_upon * (if self.has(upon, RESTED) { 1.0 + n.still_edge } else { 1.0 });
                let slot = *blows_of.entry(upon).or_insert_with(|| {
                    blows.push((upon, Vec::new()));
                    blows.len() - 1
                });
                blows[slot].1.push(Blow { from, pair: at, odds: weight / max(1e-6, stands), back });
                struck[at] = true;
            }
        }
        // What a blow does: a day's loss at even odds, by the square root of the odds; fortune moves each a little, and
        // what the story has said is to happen tilts it.
        let tilt = |this: &Fight, from: usize, upon: usize| {
            let (a, b) = (this.has(from, DRIVEN), this.has(upon, DRIVEN));
            if a && !b { n.drive_tilt } else if b && !a { 1.0 / n.drive_tilt } else { 1.0 }
        };
        let mut toll: Vec<(usize, f64)> = Vec::new();
        let mut toll_of: HashMap<usize, usize> = HashMap::default();
        let mut noted = vec![[0.0f64; 2]; live.len()];
        let mut odds_of: Vec<(usize, f64)> = Vec::with_capacity(blows.len());
        for (upon, list) in &blows {
            let upon = *upon;
            let mut odds = 0.0;
            for blow in list {
                odds += blow.odds;
            }
            odds_of.push((upon, odds));
            let (hurt, cost) = n.day_losses(odds);
            for blow in list {
                let mut take = |troop: usize, lost: f64| {
                    let slot = *toll_of.entry(troop).or_insert_with(|| {
                        toll.push((troop, 0.0));
                        toll.len() - 1
                    });
                    toll[slot].1 += lost;
                    noted[blow.pair][if troop == pairs[live[blow.pair]].a { 0 } else { 1 }] += lost;
                };
                let lost = hurt * (if self.has(upon, OUT) { n.pursuit_share } else { 1.0 }) * (blow.odds / odds) * self.fortune(r, n, date, blow.from, upon) * tilt(self, blow.from, upon);
                take(upon, lost);
                // (Two that press each other meet in the open: each loses by the odds against it, and neither pays for an
                // assault.)
                if !blow.back && !self.has(upon, OUT) {
                    let paid = cost * (blow.odds / odds) * self.fortune(r, n, date, upon, blow.from) * tilt(self, upon, blow.from);
                    take(blow.from, paid);
                }
            }
        }
        // Handed back: [live pairs, then each (a, b, a wants, b wants, struck, on a, on b)], [formations, then each (at,
        // pairs, pressed, front: 0 let go, 1 faced, 2 none found, x, y)], [those struck, then each (upon, odds, blows,
        // then each (from, its pair among the live, odds, struck back))], [the toll, then each (at, lost)].
        let out = &mut self.out;
        out.clear();
        out.push(live.len() as f64);
        for (at, p) in live.iter().enumerate() {
            let pair = &pairs[*p];
            out.extend_from_slice(&[pair.a as f64, pair.b as f64, pair.a_wants as u8 as f64, pair.b_wants as u8 as f64, struck[at] as u8 as f64, noted[at][0], noted[at][1]]);
        }
        out.push(fronts.len() as f64);
        for (t, front) in &fronts {
            let (kind, x, y) = match front {
                Front::LetGo => (0.0, 0.0, 0.0),
                Front::Faced(x, y) => (1.0, *x, *y),
                Front::None => (2.0, 0.0, 0.0),
            };
            out.extend_from_slice(&[*t as f64, fights[*t], pressed[*t], kind, x, y]);
        }
        out.push(blows.len() as f64);
        for ((upon, list), (_, odds)) in blows.iter().zip(&odds_of) {
            out.extend_from_slice(&[*upon as f64, *odds, list.len() as f64]);
            for blow in list {
                out.extend_from_slice(&[blow.from as f64, blow.pair as f64, blow.odds, blow.back as u8 as f64]);
            }
        }
        out.push(toll.len() as f64);
        for (t, lost) in &toll {
            out.extend_from_slice(&[*t as f64, *lost]);
        }
        // (Kept for the ground given, after the toll is taken at the door.)
        self.odds = vec![0.0; count];
        for (upon, odds) in &odds_of {
            self.odds[*upon] = *odds;
        }
        self.pressed = pressed;
        self.blows = blows;
    }

    /// A formation moved by a day's fight a way ([east, north] as a share of a kilometre) as far as `km`, over the ground
    /// as a march goes over it (combat.js walkGiven): a kilometre at a time, onto land only, over a border only where the
    /// map has a land link between the two regions, and only onto a region `may` says it may go into. Each region it
    /// crosses into is noted (`entered`: [at, from, to]). Returns how far it went.
    fn walk<F: Fn(i32) -> bool>(&mut self, world: &mut World, measure: &Measure, t: usize, way: [f64; 2], km: f64, may: F, entered: &mut Vec<f64>) -> f64 {
        let pieces = max(1.0, ceil(km / GIVE_STEP_KM));
        let mut gone = 0.0;
        let mut piece = 1.0;
        while piece <= pieces {
            let up_to = (km * piece) / pieces;
            let place = offset_by(self.lng[t], self.lat[t], way[0] * (up_to - gone), way[1] * (up_to - gone), measure);
            let region = world.places.region_at(place[0], place[1]);
            if region < 0 {
                break;
            }
            if region != self.region[t] && (!Self::land_between(world, self.region[t], region) || !may(region)) {
                break;
            }
            // (Moved there: its region, and the run's lists kept with it. combat.js shift)
            self.lng[t] = place[0];
            self.lat[t] = place[1];
            self.moved[t] += up_to - gone;
            if region != self.region[t] {
                entered.extend_from_slice(&[t as f64, self.region[t] as f64, region as f64]);
                self.region[t] = region;
            }
            gone = up_to;
            piece += 1.0;
        }
        gone
    }

    /// Ground given by the odds (combat.js giveGround), of the blows the day's fight struck: `numbers` [GIVE_FROM_ODDS,
    /// GIVE_GAIN, GIVE_SOFTNESS, STRETCH_KM, then the fortified lines as march.rs works_of reads them]. `out` is [those
    /// moved, then each (at, lng, lat, region, moved, gave)], [regions entered, then each (at, from, to)], [those
    /// shifted, then each], in the order the JavaScript met them.
    pub fn give(&mut self, world: &mut World, rules: &Rules, measure: &Measure, numbers: &[f64]) {
        let (from_odds, gain_of, softness, stretch_km) = (numbers[0], numbers[1], numbers[2], numbers[3]);
        let works = crate::march::works_of(&numbers[4..]);
        let blows = std::mem::take(&mut self.blows);
        let struck_upon: crate::fast::HashSet<usize> = blows.iter().map(|(upon, _)| *upon).collect();
        let flag = |this: &Fight, t: usize, which: u16| this.give_flags[t] & which != 0;
        let mut shifted: Vec<usize> = Vec::new();
        let mut gave_by: Vec<(usize, f64)> = Vec::new();
        let mut entered: Vec<f64> = Vec::new();
        let mut touched: Vec<usize> = Vec::new();
        let note = |list: &mut Vec<usize>, t: usize| {
            if !list.contains(&t) {
                list.push(t);
            }
        };
        for (upon, list) in &blows {
            let upon = *upon;
            let odds = self.odds[upon];
            if flag(self, upon, GIVE_GONE) || flag(self, upon, GIVE_OUT) || flag(self, upon, GIVE_STAND) || flag(self, upon, GIVE_DRIVEN) || flag(self, upon, GIVE_LINE) || self.region[upon] < 0 || !(odds > from_odds) {
                continue;
            }
            let (lng, lat) = (self.lng[upon], self.lat[upon]);
            let (mut east, mut north, mut pace, mut driving) = (0.0, 0.0, 0.0, 0.0);
            let mut ways: Vec<(usize, [f64; 2])> = Vec::new();
            let land = rules.land[self.region[upon] as usize];
            for blow in list {
                let [x, y] = local_km(self.lng[blow.from], self.lat[blow.from], lng, lat, measure);
                let apart = sqrt(x * x + y * y);
                if !(apart > 0.0) {
                    continue;
                }
                ways.push((blow.from, [-x / apart, -y / apart]));
                // Ground is given to those that mean to take it: conquering, or taking back their own side's land.
                if !flag(self, blow.from, GIVE_CONQUERS) && !rules.together(self.owner[blow.from], land) {
                    continue;
                }
                east -= (blow.odds * x) / apart;
                north -= (blow.odds * y) / apart;
                pace += blow.odds * self.advance[blow.from] * self.speed[blow.from];
                driving += blow.odds;
            }
            let length = sqrt(east * east + north * north);
            if !(length > 0.0) {
                continue;
            }
            let gain = min(1.0, (gain_of * (odds - from_odds)) / (odds + softness));
            let km = gain * (pace / driving) * (length / odds);
            if km < 0.05 {
                continue;
            }
            let away = [east / length, north / length];
            // (Only with supply reaching it: one cut off has its enemy's ground behind it.)
            if !flag(self, upon, GIVE_FED) {
                continue;
            }
            let owner = self.owner[upon];
            let (back, trespass) = (flag(self, upon, GIVE_BACK), flag(self, upon, GIVE_TRESPASS));
            let gave = self.walk(world, measure, upon, away, km, |region| rules.may_stand(owner, back, trespass, region as usize) && rules.together(owner, rules.holder[region as usize]), &mut entered);
            note(&mut touched, upon);
            if !(gave > 0.0) {
                continue;
            }
            gave_by.push((upon, gave));
            note(&mut shifted, upon);
            // Those that pressed it alone, and are pressed by nobody, come on after it, as far as it gave; never through a
            // standing stretch of a fortified line of the enemy's.
            for blow in list {
                let from = blow.from;
                let Some(way) = ways.iter().find(|(one, _)| *one == from).map(|(_, way)| *way) else {
                    continue;
                };
                if flag(self, from, GIVE_GONE) || flag(self, from, GIVE_OUT) || self.pressed[from] != 1.0 || struck_upon.contains(&from) || self.region[from] < 0 {
                    continue;
                }
                let owner = self.owner[from];
                let (back, trespass, conquers) = (flag(self, from, GIVE_BACK), flag(self, from, GIVE_TRESPASS), flag(self, from, GIVE_CONQUERS));
                let onto = |region: i32| rules.may_stand(owner, back, trespass, region as usize) && (conquers || rules.together(owner, rules.holder[region as usize]));
                let after = offset_by(self.lng[from], self.lat[from], way[0] * gave, way[1] * gave, measure);
                if !onto(self.region[from]) {
                    continue;
                }
                if !works.is_empty() && crate::march::barrier_between(&works, stretch_km, rules, measure, owner, [self.lng[from], self.lat[from]], after).is_some() {
                    continue;
                }
                let went = self.walk(world, measure, from, way, gave, onto, &mut entered);
                note(&mut touched, from);
                if went > 0.0 {
                    note(&mut shifted, from);
                }
            }
        }
        let out = &mut self.out;
        out.clear();
        out.push(touched.len() as f64);
        for t in &touched {
            let gave = gave_by.iter().find(|(one, _)| one == t).map_or(0.0, |(_, gave)| *gave);
            out.extend_from_slice(&[*t as f64, self.lng[*t], self.lat[*t], self.region[*t] as f64, self.moved[*t], gave]);
        }
        out.push((entered.len() / 3) as f64);
        out.extend_from_slice(&entered);
        out.push(shifted.len() as f64);
        out.extend(shifted.iter().map(|t| *t as f64));
    }

    /// Which way each formation in a fight today faces (combat.js faceUp), in the order each was first met among the
    /// live pairs. The new fronts are kept in the columns, as the blows' sides read them.
    fn face_up(&mut self, r: &Reads, n: &Numbers, pairs: &[Pair], live: &[usize]) -> Vec<(usize, Front)> {
        let measure = r.measure;
        let mut enemies: Vec<(usize, Vec<usize>)> = Vec::new();
        let mut slot_of: HashMap<usize, usize> = HashMap::default();
        for p in live {
            let pair = &pairs[*p];
            for (troop, enemy) in [(pair.a, pair.b), (pair.b, pair.a)] {
                let slot = *slot_of.entry(troop).or_insert_with(|| {
                    enemies.push((troop, Vec::new()));
                    enemies.len() - 1
                });
                enemies[slot].1.push(enemy);
            }
        }
        let mut partners: Option<HashMap<usize, Vec<usize>>> = None;
        let mut fronts = Vec::with_capacity(enemies.len());
        for (troop, them) in &enemies {
            let t = *troop;
            if self.has(t, OUT) {
                self.front_x[t] = f64::NAN;
                self.front_y[t] = f64::NAN;
                fronts.push((t, Front::LetGo));
                continue;
            }
            let (lng, lat) = (self.lng[t], self.lat[t]);
            let local = |x: f64, y: f64| local_km(x, y, lng, lat, measure);
            let mut face = if !self.front_x[t].is_nan() && self.front_day[t] == n.day - 1.0 { Some([self.front_x[t], self.front_y[t]]) } else { None };
            if face.is_none() {
                let (mut east, mut north, mut total) = (0.0, 0.0, 0.0);
                let mut strongest: Option<(f64, f64, f64)> = None;
                for enemy in them {
                    let [x, y] = local(self.lng[*enemy], self.lat[*enemy]);
                    let apart = sqrt(x * x + y * y);
                    if !(apart > 0.0) {
                        continue;
                    }
                    let weight = self.attack[*enemy] + 1e-3;
                    east += (weight * x) / apart;
                    north += (weight * y) / apart;
                    total += weight;
                    if strongest.is_none_or(|(most, _, _)| weight > most) {
                        strongest = Some((weight, x / apart, y / apart));
                    }
                }
                let length = sqrt(east * east + north * north);
                // (Come at from all round at once, it faces the strongest of them.)
                face = if length > FACE_HELD * total { Some([east / length, north / length]) } else { strongest.map(|(_, x, y)| [x, y]) };
            }
            if let Some(found) = face {
                let partners = partners.get_or_insert_with(|| {
                    let mut by: HashMap<usize, Vec<usize>> = HashMap::default();
                    for link in 0..r.link_a.len() {
                        let (a, b) = (r.link_a[link] as usize, r.link_b[link] as usize);
                        by.entry(a).or_default().push(b);
                        by.entry(b).or_default().push(a);
                    }
                    by
                });
                // The way its line runs through it, each neighbour's way turned to run with the first's; and straight out.
                let mut along: Option<[f64; 2]> = None;
                for other in partners.get(&t).map(|list| list.as_slice()).unwrap_or(&[]) {
                    if self.has(*other, GONE) {
                        continue;
                    }
                    let [x, y] = local(self.lng[*other], self.lat[*other]);
                    let apart = sqrt(x * x + y * y);
                    if !(apart > 0.0) {
                        continue;
                    }
                    let way = match along {
                        Some(run) if run[0] * x + run[1] * y < 0.0 => [-x / apart, -y / apart],
                        _ => [x / apart, y / apart],
                    };
                    along = Some(match along {
                        Some(run) => [run[0] + way[0], run[1] + way[1]],
                        None => way,
                    });
                }
                let length = along.map_or(0.0, |run| sqrt(run[0] * run[0] + run[1] * run[1]));
                if length > 0.0 {
                    let run = along.unwrap();
                    let out = [-run[1] / length, run[0] / length];
                    face = Some(if out[0] * found[0] + out[1] * found[1] >= 0.0 { out } else { [-out[0], -out[1]] });
                }
            }
            match face {
                Some([x, y]) => {
                    self.front_x[t] = x;
                    self.front_y[t] = y;
                    fronts.push((t, Front::Faced(x, y)));
                }
                None => {
                    self.front_x[t] = f64::NAN;
                    self.front_y[t] = f64::NAN;
                    fronts.push((t, Front::None));
                }
            }
            self.front_day[t] = n.day;
        }
        fronts
    }
}

enum Front {
    /// Broken: it faces nowhere (the day it last faced kept).
    LetGo,
    Faced(f64, f64),
    /// Faced nobody it could tell the way of.
    None,
}

impl Fight {
    /// The day's toll taken, in the order the door has it (the fight's, then those assaulting a fortified line: combat.js
    /// fightDay), with what follows of it: what each really loses (run.lose: never more than it has), whether it is gone
    /// (at GONE_AT or less: destroyed where supply reaches it, else made prisoner), and whether it breaks (below BREAK_AT,
    /// not told to stand, not broken already) and where for (refuge_of: one with nowhere to go stands). A formation gone
    /// earlier in the toll no longer stands in the way of a later one's refuge. `numbers` [BREAK_AT, GONE_AT, regions, then
    /// each region's offset into the filing and one more, then the filing (run.byRegion: each its place in the run's list),
    /// then entries, each (its place, the points it loses, told to stand (1 or 0), fed (1 or 0))]. `out` each
    /// entry's [place, lost, 0 standing / 1 destroyed / 2 surrendered, broke (1 or 0), its refuge's lng and lat (NaN none)].
    pub fn take_toll(&mut self, world: &mut World, rules: &Rules, measure: &Measure, numbers: &[f64]) {
        let (break_at, gone_at) = (numbers[0], numbers[1]);
        let regions = numbers[2] as usize;
        let offsets: Vec<usize> = numbers[3..3 + regions + 1].iter().map(|n| *n as usize).collect();
        let filed_from = 3 + regions + 1;
        let filed: Vec<usize> = numbers[filed_from..filed_from + offsets[regions]].iter().map(|n| *n as usize).collect();
        let mut at = filed_from + offsets[regions];
        let entries = numbers[at] as usize;
        at += 1;
        let mut out = std::mem::take(&mut self.out);
        out.clear();
        for _ in 0..entries {
            let (t, points, stand, fed) = (numbers[at] as usize, numbers[at + 1], numbers[at + 2] == 1.0, numbers[at + 3] == 1.0);
            at += 4;
            if self.flags[t] & GONE != 0 {
                out.extend_from_slice(&[t as f64, 0.0, 0.0, 0.0, f64::NAN, f64::NAN]);
                continue;
            }
            // (run.lose)
            // (Of the strength the run's store holds, and taken there: run.took, run.finish.)
            let strength = self.strength[t];
            let lost = if points > 0.0 { min(strength, points) } else { 0.0 };
            let left = strength - lost;
            let fate = if points > 0.0 && left <= gone_at { if fed { 1.0 } else { 2.0 } } else { 0.0 };
            if points > 0.0 {
                self.strength[t] = if fate > 0.0 { 0.0 } else { left };
            }
            let mut refuge = [f64::NAN, f64::NAN];
            let mut broke = 0.0;
            if fate > 0.0 {
                self.flags[t] |= GONE;
            } else if self.flags[t] & OUT == 0 && left < break_at && !stand {
                let (owners, flags) = (&self.owner, &self.flags);
            let enemy_at = |k: usize| flags[filed[k]] & GONE == 0 && rules.hostile(self.owner[t], owners[filed[k]]);
            if let Some(place) = refuge_of(world, rules, measure, self.lng[t], self.lat[t], self.region[t], self.owner[t], &offsets, enemy_at) {
                    refuge = place;
                    broke = 1.0;
                    self.flags[t] |= OUT;
                }
            }
            out.extend_from_slice(&[t as f64, lost, fate, broke, refuge[0], refuge[1]]);
        }
        self.out = out;
    }
}

/// Where a broken formation makes for (combat.js refugeOf): the nearest ground its own side holds in the records, within
/// six links, that the enemy does not stand in, by the regions' own places; and only where it can get there over its
/// side's ground (route.rs find_route). None where there is none: it is cut off, and stands. `offsets` each region's
/// into the run's filing by region and one more; `enemy_at(k)` whether the `k`th filed stands and is its enemy.
#[allow(clippy::too_many_arguments)]
pub fn refuge_of(world: &mut World, rules: &Rules, measure: &Measure, lng: f64, lat: f64, region: i32, owner: u32, offsets: &[usize], enemy_at: impl Fn(usize) -> bool) -> Option<[f64; 2]> {
    if region < 0 {
        return None;
    }
    let start = region as u32;
    let friendly = |region: u32| rules.together(owner, rules.holder[region as usize]);
    let mut best: Option<[f64; 2]> = None;
    let mut least = f64::INFINITY;
    let mut seen: crate::fast::HashSet<u32> = crate::fast::HashSet::default();
    seen.insert(start);
    let mut edge = vec![start];
    let mut step = 0;
    while step < 6 && !edge.is_empty() && best.is_none() {
        let mut next = Vec::new();
        for &region in &edge {
            for &link in &world.links.of_region[region as usize] {
                let other = world.links.across(link as usize, region);
                if !seen.insert(other) || !friendly(other) {
                    continue;
                }
                next.push(other);
                // Not one with the enemy standing in it.
                if (offsets[other as usize]..offsets[other as usize + 1]).any(&enemy_at) {
                    continue;
                }
                let place = world.regions.facts[other as usize].at;
                let km = km_between(lng, lat, place[0], place[1], measure);
                if km < least {
                    least = km;
                    best = Some(place);
                }
            }
        }
        edge = next;
        step += 1;
    }
    let best = best?;
    let mut ask = crate::route::Ask::new(world, Some(rules), crate::route::Enter::Together(owner, region), None, true, measure);
    crate::route::find_route(&mut ask, [lng, lat], region, best, -1).map(|_| best)
}

/// combat.js refugeOf asked of one formation: `numbers` [lng, lat, region, owner, regions, then each region's offset into
/// the filing and one more, then each filed one's (owner, gone (1 or 0))].
pub fn refuge_asked(world: &mut World, rules: &Rules, measure: &Measure, numbers: &[f64]) -> Option<[f64; 2]> {
    let (lng, lat, region, owner) = (numbers[0], numbers[1], numbers[2] as i32, numbers[3] as u32);
    let regions = numbers[4] as usize;
    let offsets: Vec<usize> = numbers[5..5 + regions + 1].iter().map(|n| *n as usize).collect();
    let filed = &numbers[5 + regions + 1..];
    refuge_of(world, rules, measure, lng, lat, region, owner, &offsets, |k| filed[k * 2 + 1] == 0.0 && rules.hostile(owner, filed[k * 2] as u32))
}

/// The twin of works.js wearLines: each stretch of each fortified line worn by those assaulting it (the strongest
/// FRONTAGE of them, each by what it bears), the less where nobody mans it, broken through at 1 (level 10's never); and
/// one its own side mans that nobody presses mended, SEAL_SPEED as fast, sealed again at half worn. `numbers` [FRONTAGE,
/// UNMANNED_SHARE, SEAL_SPEED, lines, then each line's (days, as LINE_DAYS has it: Infinity for level 10; stretches, then
/// each stretch's (worn, open, manned, pressed, assailants, then each one's bearing))]. `out` each stretch's (worn, open),
/// line by line, then the events' count, then each (1 breached or 2 sealed, line, stretch).
pub fn wear_lines(numbers: &[f64], out: &mut Vec<f64>) {
    let (frontage, unmanned, seal) = (numbers[0], numbers[1], numbers[2]);
    let lines = numbers[3] as usize;
    let mut at = 4;
    let mut events: Vec<f64> = Vec::new();
    out.clear();
    for line in 0..lines {
        let days = numbers[at];
        let stretches = numbers[at + 1] as usize;
        at += 2;
        for stretch in 0..stretches {
            let (mut worn, mut open, manned, pressed) = (numbers[at], numbers[at + 1] == 1.0, numbers[at + 2] == 1.0, numbers[at + 3] == 1.0);
            let attackers = numbers[at + 4] as usize;
            let bearings = &numbers[at + 5..at + 5 + attackers];
            at += 5 + attackers;
            if attackers > 0 && !open {
                if days != f64::INFINITY {
                    // The strongest FRONTAGE of them are all that can come at one stretch.
                    let mut weights = bearings.to_vec();
                    weights.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
                    weights.truncate(frontage as usize);
                    let weight = weights.iter().fold(0.0, |sum, value| sum + value) / frontage;
                    worn += weight / (days * if manned { 1.0 } else { unmanned });
                    if worn >= 1.0 {
                        worn = 1.0;
                        open = true;
                        events.extend_from_slice(&[1.0, line as f64, stretch as f64]);
                    }
                }
            } else if worn > 0.0 && manned && !pressed {
                worn = max(0.0, worn - seal / (if days == f64::INFINITY { 50.0 } else { days }));
                if open && worn <= 0.5 {
                    open = false;
                    events.extend_from_slice(&[2.0, line as f64, stretch as f64]);
                }
            }
            out.extend_from_slice(&[worn, if open { 1.0 } else { 0.0 }]);
        }
    }
    out.push((events.len() / 3) as f64);
    out.extend_from_slice(&events);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::globe::offset_by;

    // works.js wearLines (works.test.js holds the door to the line's own rules): a manned stretch of a line of 20 days
    // pressed by FRONTAGE at full bearing breaks on the 20th day, not before; unmanned, UNMANNED_SHARE of that; at level
    // 10 (Infinity days) never; and one its side mans that nobody presses mends, sealed again at half worn.
    #[test]
    fn lines_wear_and_mend() {
        let (frontage, unmanned, seal) = (3.0, 0.5, 2.0);
        let day = |days: f64, worn: f64, open: f64, manned: f64, pressed: f64, bearings: &[f64]| {
            let mut numbers = vec![frontage, unmanned, seal, 1.0, days, 1.0, worn, open, manned, pressed, bearings.len() as f64];
            numbers.extend_from_slice(bearings);
            let mut out = Vec::new();
            wear_lines(&numbers, &mut out);
            out
        };
        let mut worn = 0.0;
        let mut broke = 0;
        for at in 1..=25 {
            let out = day(20.0, worn, 0.0, 1.0, 1.0, &[1.0, 1.0, 1.0, 0.2]);
            worn = out[0];
            if out[2] == 1.0 {
                broke = at;
                assert_eq!(out[3..6], [1.0, 0.0, 0.0]);
                break;
            }
        }
        assert_eq!(broke, 20);
        assert_eq!(day(20.0, 0.0, 0.0, 0.0, 1.0, &[1.0, 1.0, 1.0])[0], 1.0 / 10.0);
        assert_eq!(day(f64::INFINITY, 0.25, 0.0, 1.0, 1.0, &[1.0, 1.0, 1.0])[0..3], [0.25, 0.0, 0.0]);
        let mended = day(20.0, 0.6, 1.0, 1.0, 0.0, &[]);
        assert_eq!(mended[0..2], [0.5, 0.0]);
        assert_eq!(mended[2..6], [1.0, 2.0, 0.0, 0.0]);
    }

    /// constants.js's.
    fn numbers() -> Numbers {
        Numbers { fight_loss: 0.85, attack_cost: 1.5, odds_least: 0.3, odds_most: 3.0, flank_rear_cos: -0.7, flank_side_cos: -0.2, flanked_defence: 0.75, surrounded_defence: 0.55, ..Default::default() }
    }

    #[test]
    fn a_days_fight_goes_by_the_square_root_of_the_odds() {
        let n = numbers();
        let (hurt, cost) = n.day_losses(1.0);
        assert_eq!(hurt, 0.85);
        assert_eq!(cost, 0.85 * 1.5);
        let (hurt, cost) = n.day_losses(3.0);
        assert!((hurt - 0.85 * sqrt(3.0)).abs() < 1e-9);
        assert!((cost - 0.85 * 1.5 / sqrt(3.0)).abs() < 1e-9);
        // (Past the odds that tell, more tells nothing.)
        assert_eq!(n.day_losses(12.0).0, n.day_losses(3.0).0);
        assert_eq!(n.day_losses(1.0 / 12.0).1, n.day_losses(1.0 / 3.0).1);
    }

    #[test]
    fn works_count_only_against_a_blow_at_the_front_and_a_side_or_rear_blow_cuts_what_it_stands_with() {
        let n = numbers();
        let measure = Measure::PLAIN;
        let mut fight = Fight::default();
        fight.size(2, 1);
        fight.lng.resize(2, 0.0);
        fight.lat.resize(2, 0.0);
        let (lng, lat) = (20.0, 50.0);
        // A defender facing west, dug in (field works, level 2: 1.6), with the defender's edge (1.25), on plain ground.
        fight.lng[0] = lng;
        fight.lat[0] = lat;
        fight.front_x[0] = -1.0;
        fight.front_y[0] = 0.0;
        fight.defence[0] = 1.0;
        fight.ready[0] = 1.25;
        fight.works[0] = 1.6;
        fight.ground[0] = 1.0;
        let mut from = |east: f64, north: f64| {
            let [x, y] = offset_by(lng, lat, east, north, &measure);
            fight.lng[1] = x;
            fight.lat[1] = y;
            (fight.side_of(&n, &measure, 0, x, y), fight.defence_of(&n, &measure, 0, true, 1))
        };
        assert_eq!(from(-10.0, 0.0).0, 1.0);
        assert_eq!(from(-5.0, 9.0).0, 1.0, "60 degrees off its front is still its front");
        assert_eq!(from(0.0, 10.0).0, 1.0, "and so, just, is straight beside it");
        assert_eq!(from(4.0, 10.0).0, 0.75);
        assert_eq!(from(10.0, 0.0).0, 0.55);
        let in_front = from(-10.0, 0.0).1;
        let behind = from(10.0, 0.0).1;
        assert!((in_front - 1.25 * 1.6).abs() < 1e-9);
        assert!((behind - 1.25 * 0.55).abs() < 1e-9);
        // With no front (not yet in a fight) nothing is turned.
        fight.front_x[0] = f64::NAN;
        fight.front_y[0] = f64::NAN;
        fight.lng[1] = offset_by(lng, lat, 10.0, 0.0, &measure)[0];
        assert_eq!(fight.defence_of(&n, &measure, 0, true, 1), in_front);
    }
}
