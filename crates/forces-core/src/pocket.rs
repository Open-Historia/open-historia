/*! Open Historia — forces core: the rule pockets fall by © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of what taking.js narrowReader's fallsAs (whether ground shut in falls, and to whom) and landOf (what a side
// holds in all, in square kilometres, as the ground has it) were. Their JavaScript is gone: the narrow reading's door
// (taking.js) hands the core what a look found (its side, the round of those about it, its regions, its middle and
// span, what it was closed round, who closed it today) and names the taker the core gives back.
//
// What the rule reads, told once an evening (`tell`): the run's formations as they stand (place, region, owner, gone),
// those conquering as the evening's reading began (their places read as they now stand), LINK_KM, and each owner's
// rank by name as names compare (the round's ties). The rest is the run's own in the core: the rules' rows and columns
// (whom each is with, takeable, the story's word, lawful owners), the ground (who holds a place, the shares of a
// region), and the map's regions' areas.
//
// Sum for sum as taking.js was: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::globe::{km_between, Measure};
use crate::ground::{Ground, Within};
use crate::rules::{Rules, SAID_NOTHING};
use crate::supply::owner_at;

#[derive(Default)]
pub struct Pockets {
    lng: Vec<f64>,
    lat: Vec<f64>,
    region: Vec<i32>,
    owner: Vec<u32>,
    gone: Vec<bool>,
    conquering: Vec<u32>,
    link_km: f64,
    rank: Vec<u32>,
    lands: HashMap<u32, f64>,
}

/// What a look found that may fall: its side, the round of those about it ([owner, count, took today]), its regions,
/// its middle, how far across it is, what it was closed round, and who closed it today (0 nobody).
pub struct Found<'a> {
    pub side: u32,
    pub round: &'a [(u32, f64, bool)],
    pub regions: &'a [u32],
    pub middle: [f64; 2],
    pub span: f64,
    pub within: &'a Within,
    pub by: u32,
}

impl Pockets {
    /// The evening's: [LINK_KM, formations, then each (lng, lat, region, owner, gone), conquering, then each one's place
    /// in the list, owners, then each one's rank by name].
    pub fn tell(&mut self, numbers: &[f64]) {
        self.link_km = numbers[0];
        let count = numbers[1] as usize;
        let mut at = 2;
        self.lng.clear();
        self.lat.clear();
        self.region.clear();
        self.owner.clear();
        self.gone.clear();
        for _ in 0..count {
            self.lng.push(numbers[at]);
            self.lat.push(numbers[at + 1]);
            self.region.push(numbers[at + 2] as i32);
            self.owner.push(numbers[at + 3] as u32);
            self.gone.push(numbers[at + 4] == 1.0);
            at += 5;
        }
        let conquering = numbers[at] as usize;
        at += 1;
        self.conquering = numbers[at..at + conquering].iter().map(|at| *at as u32).collect();
        at += conquering;
        let owners = numbers[at] as usize;
        at += 1;
        self.rank = numbers[at..at + owners].iter().map(|rank| *rank as u32).collect();
        self.lands.clear();
    }

    fn rank_of(&self, owner: u32) -> u32 {
        self.rank.get(owner as usize).copied().unwrap_or(u32::MAX)
    }

    /// What a side holds in all, in square kilometres, as the ground has it (a region half taken counts half), kept for
    /// the evening the first time it is asked (taking.js landOf).
    pub fn land_of(&mut self, ground: &mut Ground, world: &mut World, rules: &Rules, side: u32) -> f64 {
        if let Some(kept) = self.lands.get(&side) {
            return *kept;
        }
        let ours = |name: u32| name != 0 && rules.together(name, side);
        let mut all = 0.0;
        for region in 0..world.regions.facts.len() {
            let area = world.regions.facts[region].area_km2;
            let share = if ground.has(world, region as u16) { share_of(ground, rules, region, &ours) } else if ours(rules.holder[region]) { 1.0 } else { 0.0 };
            all += area * share;
        }
        self.lands.insert(side, all);
        all
    }

    /// Whoever ground shut in falls to, by the rule pockets fall by (taking.js fallsAs): 0 where it does not fall. Nobody
    /// of its side stands on its side's ground inside it; it is the taker's own land given back, or it was closed by his
    /// advance today, or formations of his conquering stand near it; and it is his to take, and the story has not given
    /// any of it to another.
    #[allow(clippy::too_many_arguments)]
    pub fn falls_as(&self, ground: &mut Ground, world: &mut World, rules: &Rules, measure: &Measure, found: &Found) -> u32 {
        let side = found.side;
        for at in 0..self.owner.len() {
            if self.gone[at] || !rules.together(self.owner[at], side) || self.region[at] < 0 {
                continue;
            }
            if rules.together(owner_at(ground, self.lng[at], self.lat[at], self.region[at]), side) && found.within.holds(self.lng[at], self.lat[at]) {
                return 0;
            }
        }
        let Some(first) = found.round.first() else { return 0 };
        let mut to = *first;
        for entry in &found.round[1..] {
            // (The most about it, ties by name as names compare.)
            if entry.1 > to.1 || (entry.1 == to.1 && self.rank_of(entry.0) < self.rank_of(to.0)) {
                to = *entry;
            }
        }
        let to = to.0;
        let homecoming = found.regions.iter().all(|region| rules.together(to, rules.sovereign[*region as usize]));
        let advanced = found.by != 0 && rules.together(found.by, to) && found.round.iter().any(|entry| entry.2 && rules.together(entry.0, to));
        if !homecoming && !advanced {
            let near = self.conquering.iter().any(|at| {
                let at = *at as usize;
                rules.together(self.owner[at], to) && km_between(self.lng[at], self.lat[at], found.middle[0], found.middle[1], measure) <= self.link_km + found.span
            });
            if !near {
                return 0;
            }
        }
        for region in found.regions {
            let region = *region as usize;
            if !rules.takeable(ground, world, to, region) || (rules.said[region] != SAID_NOTHING && !rules.together(to, rules.said_to[region])) {
                return 0;
            }
        }
        to
    }
}

/// What a flood read must pass before the rule is asked of it (taking.js fallsTo): not its side's seat (the capital town
/// on the region its seat is in, where its side holds that region in the records: `capital`, its place and region), or,
/// with no seat it holds there, no more than half of what its side holds in all (`cells` points of the net, `net` km
/// apart).
pub struct Seat {
    pub capital: Option<([f64; 2], i32)>,
    pub cells: f64,
    pub net: f64,
}

impl Pockets {
    /// Whoever a flood read falls to (taking.js fallsTo, past its open and empty-round tests): 0 where it does not fall.
    pub fn falls_to(&mut self, ground: &mut Ground, world: &mut World, rules: &Rules, measure: &Measure, found: &Found, seat: &Seat) -> u32 {
        let side = found.side;
        let town = seat.capital.filter(|(place, region)| rules.together(owner_at(ground, place[0], place[1], *region), side));
        if let Some((place, _)) = town {
            if found.within.holds(place[0], place[1]) {
                return 0;
            }
        }
        if town.is_none() && seat.cells * seat.net * seat.net >= 0.5 * self.land_of(ground, world, rules, side) {
            return 0;
        }
        self.falls_as(ground, world, rules, measure, found)
    }

    /// The places of a region (its samples) where a pocket falls (taking.js fall): within what was closed round, held
    /// by its side, by those of it hostile to its taker. Their indexes, in order.
    pub fn places_in(&self, ground: &mut Ground, world: &mut World, rules: &Rules, side: u32, to: u32, region: usize, within: &Within) -> Vec<u32> {
        let places = world.samples_of(region).to_vec();
        let mut out = Vec::new();
        for at in 0..places.len() / 2 {
            let (lng, lat) = (places[at * 2], places[at * 2 + 1]);
            if !within.holds(lng, lat) {
                continue;
            }
            let holder = owner_at(ground, lng, lat, region as i32);
            if rules.together(holder, side) && rules.hostile(to, holder) {
                out.push(at as u32);
            }
        }
        out
    }
}

/// The share of a region those `wanted` hold (ground.js sharesOf, then shareOf): its holder's unpainted share first, then
/// each hold's in the tree's order, an owner's summed where met again; summed over those wanted in that order.
pub fn share_of(ground: &Ground, rules: &Rules, region: usize, wanted: &dyn Fn(u32) -> bool) -> f64 {
    let tree = &ground.tree;
    let holder = rules.holder[region];
    let whole = if tree.any_painted(region as u16) { tree.region_cells[region] } else { 0 };
    let held = &tree.held[region];
    let mut painted = 0i64;
    for (_, cells) in held {
        painted += *cells;
    }
    let all = whole.max(painted);
    let mut shares: Vec<(u32, f64)> = Vec::new();
    let mut add = |owner: u32, share: f64| {
        if let Some(entry) = shares.iter_mut().find(|entry| entry.0 == owner) {
            entry.1 += share;
        } else {
            shares.push((owner, share));
        }
    };
    if all > painted {
        add(holder, (all - painted) as f64 / all as f64);
    }
    for (code, cells) in held {
        add(ground.names[*code as usize], if all > 0 { *cells as f64 / all as f64 } else { 0.0 });
    }
    if shares.is_empty() {
        shares.push((holder, 1.0));
    }
    let mut total = 0.0;
    for (owner, share) in shares {
        if wanted(owner) {
            total += share;
        }
    }
    total
}
