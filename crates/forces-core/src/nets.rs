/*! Open Historia — forces core: each side's supply net, the lines laid, and the regions cut off © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of what supply.js networkOf (a country's supply net today: how far every region it can use is from a source
// along laid ground, and which are fed across the sea), layLines (a day's laying of lines, and the railheads) and
// crossingHeld were, and of taking.js joinedToCountry (whether a region is joined to its holder's country). Their
// JavaScript is gone: supply.js and taking.js are the doors.
//
// The nets are kept here by owner, as supply.js kept them by name (run.networks): the door tells the core to let one go
// when it lets its own go (seaMoved, a new morning's), and supply's feed (supply.rs) reads them where they lie.
//
// What a net is made with that is not data, the door asks itself, at the one point a net is made (the core stops and
// hands back, as the march stops):
//   the coasts      whether a coast is open to the owner's shipping (run.seaOpenAt: naval.js keeps each answer for the
//                   day the first time it is asked, and seaMoved lets go the nets whose coasts read otherwise, so the
//                   coasts asked must be exactly those the JavaScript asked). `begin` hands back every coast the net
//                   could ask (its laid coastal regions); the door tells each one's answer as it stands, keeping none;
//                   `finish` hands back those it asked, in the order it asked them, and the door keeps those
//   the seats       the region of a country's capital (run.capitalRegionOf, worked out the first time it is asked and
//                   kept by name): `begin` hands back whose it asks (the owner and each friend met), the door asks them
// Everything else is data: the rules' feeds and together rows, holders and lawful owners (rules columns), each region's
// group as an owner's number, the lines' levels, the towns, each region's coast and span (worlds.js coastFacts), who
// holds the places of a border (the ground's, or told: the war room's morning has no ground of the core's), and the
// roads under the enemy's guns (supply.rs carried_km).
//
// Sum for sum as supply.js was: read side by side.

use std::collections::BinaryHeap;

use crate::fast::HashMap;
use crate::globe::{km_between, point_between, Measure};
use crate::num::{max, min};
use crate::route::Entry;
use crate::rules::Rules;
use crate::supply::{Key, Links};

// What bringing a line across the sea counts as, in kilometres of line, each end.
pub const SEA_END_KM: f64 = 150.0;
// A region with this much coast has somewhere to land supplies.
const PORT_COAST_KM: f64 = 3.0;
// A region counts as at least this far across when a line is laid through it (a city state is not linked in an hour).
const SPAN_LEAST_KM: f64 = 20.0;
// A part of a country's laid ground with no capital in it still lives on itself when it has at least this share of the
// country's home towns, and no fewer than this many.
const LIVES_ON_SHARE: f64 = 0.25;
const LIVES_ON_LEAST: f64 = 3.0;
// How many borders out a cut-off region looks for ground of its side's that its lines reach (taking.js).
const JOIN_STEPS_MOST: usize = 8;

/// What the map says of a region's coast and size (worlds.js coastFacts): its place inside, its coast in kilometres,
/// how far across it is, and the place a line brought in by sea lands at (its coast's first place, else its inside).
#[derive(Clone, Copy, Default)]
pub struct Coast {
    pub at: [f64; 2],
    pub coast_km: f64,
    pub span_km: f64,
    pub landing: [f64; 2],
}

impl Coast {
    /// [lng, lat, coastKm, spanKm, landing lng, landing lat] each.
    pub fn read(numbers: &[f64]) -> Vec<Coast> {
        numbers.chunks_exact(6).map(|each| Coast { at: [each[0], each[1]], coast_km: each[2], span_km: each[3], landing: [each[4], each[5]] }).collect()
    }
    #[inline]
    fn coastal(&self) -> bool {
        self.coast_km >= PORT_COAST_KM
    }
}

/// A side's supply net (supply.js networkOf): how far each region is from a source along laid ground (Infinity where none
/// reaches), and which are fed across the sea (far and sea one longer: the sea), which it can use, how far the sea is,
/// and how many ports it has.
#[derive(Default, Clone)]
pub struct Net {
    pub far: Vec<f64>,
    pub sea: Vec<u8>,
    pub usable: Vec<u8>,
    pub sea_far: f64,
    pub ports: u32,
}

/// The end of a line being laid, where troops are fed from until it is done.
#[derive(Clone, Copy)]
pub struct Railhead {
    pub at: [f64; 2],
    pub far: f64,
    pub sea: bool,
}

/// What a net reads of the ground: whether anything has been taken of a region, who holds a place of a border (the link,
/// which of its places: 0 its first end, 1 its other, 2 and on its places along it; and which region's side), and what a
/// stretch of road carried under the enemy's guns counts as.
pub trait Holds {
    fn has(&mut self, region: u32) -> bool;
    fn at(&mut self, link: u32, which: u32, place: [f64; 2], region: u32) -> u32;
    fn carried(&mut self, from: ([f64; 2], Key), to: ([f64; 2], Key), km: f64) -> f64;
}

/// Who holds the places of the borders as told (the war room's morning, which has no ground of the core's): `has` by
/// region, and the holder of each place of a border of a region with anything taken, by (link, which, region). Nothing
/// is under anybody's guns.
#[derive(Default)]
pub struct Told {
    pub has: Vec<u8>,
    pub at: HashMap<(u32, u32, u32), u32>,
}

impl Told {
    /// `has` by region, then [link, which, region, holder] each.
    pub fn read(count: usize, has: &[u8], entries: &[f64]) -> Told {
        let mut told = Told { has: has[..count].to_vec(), at: HashMap::default() };
        for each in entries.chunks_exact(4) {
            told.at.insert((each[0] as u32, each[1] as u32, each[2] as u32), each[3] as u32);
        }
        told
    }
}

impl Holds for Told {
    fn has(&mut self, region: u32) -> bool {
        self.has.get(region as usize) == Some(&1)
    }
    fn at(&mut self, link: u32, which: u32, _place: [f64; 2], region: u32) -> u32 {
        self.at.get(&(link, which, region)).copied().unwrap_or(0)
    }
    fn carried(&mut self, _from: ([f64; 2], Key), _to: ([f64; 2], Key), km: f64) -> f64 {
        km
    }
}

// (A net begun: what its first reading found, until the door has answered what it asks.)
#[derive(Default)]
struct Build {
    owner: u32,
    sea: bool,
    usable: Vec<u8>,
    laid: Vec<u8>,
    home: Vec<u8>,
    seats: Vec<u32>,
    coasts: Vec<u32>,
}

#[derive(Default)]
pub struct Nets {
    /// The nets made, by owner.
    pub kept: HashMap<u32, Net>,
    /// The lines' levels by region (run.level): told before a net is made, and laid further by `lay_lines`.
    pub level: Vec<f64>,
    /// 1 by region where a town stands (run.cityRegions), and whether any does.
    pub city: Vec<u8>,
    pub any_city: bool,
    /// Each region's group as an owner's number (0 none), told for a group's net.
    pub group: Vec<u32>,
    /// The railheads of the lines being laid (run.railheads), by region.
    pub rails: Vec<Option<Railhead>>,
    /// Set where a line was laid in full today: the nets are made again the next morning (run.networksStale).
    pub stale: bool,
    /// How far each region's inside place is from its side of each link, as asked (NaN not yet): [a's side, b's side].
    spokes: Vec<[f64; 2]>,
    build: Option<Build>,
    /// What a call hands back.
    pub out: Vec<f64>,
    /// The war room's morning's holders of the borders' places, where there is no ground of the core's.
    pub told: Option<Told>,
}

/// Whether a border can be crossed over ground held, on both sides of it, by those a test says yes to: at any one place
/// along it (supply.js crossingHeld). Where nothing has been taken of either region it is their holders' in the records,
/// whom the caller has already asked about.
pub fn crossing_held(links: &Links, holds: &mut dyn Holds, link: usize, friend: &dyn Fn(u32) -> bool) -> bool {
    let (a, b) = (links.a[link], links.b[link]);
    if !holds.has(a) && !holds.has(b) {
        return true;
    }
    if links.crossed[link] {
        for (k, place) in links.places[link].iter().enumerate() {
            let which = 2 + k as u32;
            if friend(holds.at(link as u32, which, *place, a)) && friend(holds.at(link as u32, which, *place, b)) {
                return true;
            }
        }
        return false;
    }
    friend(holds.at(link as u32, 0, links.from[link], a)) && friend(holds.at(link as u32, 1, links.to[link], b))
}

impl Nets {
    pub fn clear(&mut self) {
        self.kept.clear();
        self.build = None;
    }

    pub fn drop_net(&mut self, owner: u32) {
        self.kept.remove(&owner);
    }

    /// How far a region's inside place is from one of its crossings (supply.js spokeOf), kept as asked.
    fn spoke(&mut self, links: &Links, coasts: &[Coast], measure: &Measure, region: u32, link: usize) -> f64 {
        if self.spokes.len() < links.a.len() {
            self.spokes.resize(links.a.len(), [f64::NAN; 2]);
        }
        let side = if links.a[link] == region { 0 } else { 1 };
        if self.spokes[link][side].is_nan() {
            let place = links.place(link, region);
            let inside = coasts[region as usize].at;
            self.spokes[link][side] = km_between(inside[0], inside[1], place[0], place[1], measure);
        }
        self.spokes[link][side]
    }

    /// A net begun (supply.js networkOf, its first reading): which regions `owner` can use, which are laid, which are
    /// its home soil. `sea` whether coasts are asked (the run commands the sea). `out` is [coasts, then each region the net
    /// could ask the coast of, seats, then each owner whose seat it asks].
    pub fn begin(&mut self, coasts: &[Coast], rules: &Rules, owner: u32, is_group: bool, sea: bool) {
        let count = coasts.len();
        let friend = |name: u32| name != 0 && rules.feeds(owner, name);
        let mut build = Build { owner, sea, usable: vec![0; count], laid: vec![0; count], home: vec![0; count], ..Default::default() };
        // (Whose seat is asked: the owner, and each friend the reading met, as holder or as lawful owner of laid ground.)
        let mut met = vec![false; rules.owners.max(owner as usize + 1)];
        let mut meet = |name: u32, seats: &mut Vec<u32>| {
            if (name as usize) < met.len() && !met[name as usize] {
                met[name as usize] = true;
                seats.push(name);
            }
        };
        meet(owner, &mut build.seats);
        for region in 0..count {
            let holder = rules.holder[region];
            if !friend(holder) {
                continue;
            }
            meet(holder, &mut build.seats);
            build.usable[region] = 1;
            if self.level[region] < 1.0 {
                continue;
            }
            build.laid[region] = 1;
            // Home soil: its own or a partner's lawful land; for a group, its own area.
            let sovereign = rules.sovereign[region];
            if friend(sovereign) {
                meet(sovereign, &mut build.seats);
                build.home[region] = 1;
            } else if is_group && self.group.get(region) == Some(&owner) {
                build.home[region] = 1;
            }
        }
        if sea {
            for region in 0..count {
                if build.laid[region] == 1 && coasts[region].coastal() {
                    build.coasts.push(region as u32);
                }
            }
        }
        self.out.clear();
        self.out.push(build.coasts.len() as f64);
        self.out.extend(build.coasts.iter().map(|region| *region as f64));
        self.out.push(build.seats.len() as f64);
        self.out.extend(build.seats.iter().map(|owner| *owner as f64));
        self.build = Some(build);
    }

    /// The net begun, made (supply.js networkOf): `open` whether each coast `begin` handed back is open (in its order),
    /// `seats` the seat of each owner it handed back (-1 none). The parts its laid ground falls into, those supplied, its
    /// sources, and the search outward from them. Kept by owner; `out` is [ports, asked, then each (region, 1 open or 0
    /// shut)]: the coasts asked, in the order asked.
    #[allow(clippy::too_many_arguments)]
    pub fn finish(&mut self, links: &Links, coasts: &[Coast], measure: &Measure, holds: &mut dyn Holds, rules: &Rules, open: &[u8], seats: &[f64]) {
        let Some(build) = self.build.take() else { return };
        let count = coasts.len();
        let owner = build.owner;
        let sea_node = count;
        let friend = |name: u32| name != 0 && rules.feeds(owner, name);
        let laid = &build.laid;
        // (Each coast asked once, and what it said kept with the net, in the order asked: seaMoved.)
        let mut answer = vec![-1i8; count];
        for (k, region) in build.coasts.iter().enumerate() {
            answer[*region as usize] = (open.get(k) == Some(&1)) as i8;
        }
        let mut asked: Vec<(u32, bool)> = Vec::new();
        let mut was_asked = vec![false; count];
        let ask_sea = build.sea;
        let mut is_open = |region: usize, asked: &mut Vec<(u32, bool)>| -> bool {
            if !ask_sea {
                return true;
            }
            let said = answer[region] == 1;
            if !was_asked[region] {
                was_asked[region] = true;
                asked.push((region as u32, said));
            }
            said
        };
        let coastal = |region: usize| coasts[region].coastal();
        let joined = |next: usize, link: usize, holds: &mut dyn Holds| laid[next] == 1 && crossing_held(links, holds, link, &friend);

        // The parts its laid ground falls into: each a stretch joined by held crossings, or by the sea.
        let mut part = vec![-1i32; count + 1];
        let mut parts = 0i32;
        for first in 0..count {
            if laid[first] == 0 || part[first] >= 0 {
                continue;
            }
            let mut stack = vec![first];
            part[first] = parts;
            while let Some(node) = stack.pop() {
                if node == sea_node {
                    for region in 0..count {
                        if laid[region] == 1 && part[region] < 0 && coastal(region) && is_open(region, &mut asked) {
                            part[region] = parts;
                            stack.push(region);
                        }
                    }
                    continue;
                }
                if part[sea_node] < 0 && coastal(node) && is_open(node, &mut asked) {
                    part[sea_node] = parts;
                    stack.push(sea_node);
                }
                for at in &links.of_region[node] {
                    let link = *at as usize;
                    let next = links.across(link, node as u32) as usize;
                    if part[next] >= 0 || !joined(next, link, holds) {
                        continue;
                    }
                    part[next] = parts;
                    stack.push(next);
                }
            }
            parts += 1;
        }
        // The parts with a capital of its own or of one beside it in them are supplied.
        let mut core = vec![0u8; max(1.0, parts as f64) as usize];
        let mut any = false;
        for seat in seats {
            let seat = *seat;
            if seat >= 0.0 && laid[seat as usize] == 1 && part[seat as usize] >= 0 {
                core[part[seat as usize] as usize] = 1;
                any = true;
            }
        }
        if parts > 0 {
            // How much of its home soil each part has: its home towns (its home regions, on a map with no towns), and
            // its home regions in all.
            let parts = parts as usize;
            let mut weight = vec![0.0f64; parts];
            let mut soil = vec![0.0f64; parts];
            let mut all = 0.0;
            for region in 0..count {
                if build.home[region] == 0 || part[region] < 0 {
                    continue;
                }
                let index = part[region] as usize;
                soil[index] += 1.0;
                if self.any_city && self.city.get(region) != Some(&1) {
                    continue;
                }
                weight[index] += 1.0;
                all += 1.0;
            }
            let mut best = 0;
            for index in 0..parts {
                if weight[index] >= LIVES_ON_LEAST && weight[index] >= all * LIVES_ON_SHARE {
                    core[index] = 1;
                }
                if weight[index] > weight[best] || (weight[index] == weight[best] && soil[index] > soil[best]) {
                    best = index;
                }
            }
            // With no capital on laid ground (lost, or none known) and no part that large, the part with the most of its
            // home soil: a country of one region lives on that region.
            if !any && !core.contains(&1) && soil[best] > 0.0 {
                core[best] = 1;
            }
        }
        // Its sources: the towns of its home soil in a supplied part (all its home soil there, on a map with no towns of
        // its).
        let in_core: Vec<usize> = (0..count).filter(|region| build.home[*region] == 1 && part[*region] >= 0 && core[part[*region] as usize] == 1).collect();
        let mut sources: Vec<usize> = if self.any_city { in_core.iter().copied().filter(|region| self.city.get(*region) == Some(&1)).collect() } else { in_core.clone() };
        if sources.is_empty() {
            sources = in_core;
        }

        let mut far = vec![f64::INFINITY; count + 1];
        let mut sea = vec![0u8; count + 1];
        let mut heap: BinaryHeap<Entry> = BinaryHeap::new();
        for region in sources {
            far[region] = 0.0;
            heap.push(Entry(0.0, region as i64));
        }
        while let Some(Entry(d, node)) = heap.pop() {
            let node = node as usize;
            if d > far[node] {
                continue;
            }
            if node == sea_node {
                for region in 0..count {
                    if laid[region] == 0 || !coastal(region) || d + SEA_END_KM >= far[region] || !is_open(region, &mut asked) {
                        continue;
                    }
                    far[region] = d + SEA_END_KM;
                    sea[region] = 1;
                    heap.push(Entry(far[region], region as i64));
                }
                continue;
            }
            if coastal(node) && d + SEA_END_KM < far[sea_node] && is_open(node, &mut asked) {
                far[sea_node] = d + SEA_END_KM;
                heap.push(Entry(far[sea_node], sea_node as i64));
            }
            for at in &links.of_region[node] {
                let link = *at as usize;
                let next = links.across(link, node as u32) as usize;
                if !joined(next, link, holds) {
                    continue;
                }
                // (Each region's way in to its crossing and out from it, the dearer under the enemy's guns: carriedKm.)
                let inside = |region: usize| (coasts[region].at, Key::Inside(region as u32));
                let crossing = |region: usize| (links.place(link, region as u32), Key::Crossing(link as u32, if region as u32 == links.a[link] { 0 } else { 1 }));
                let out_km = self.spoke(links, coasts, measure, node as u32, link);
                let in_km = self.spoke(links, coasts, measure, next as u32, link);
                let total = d + holds.carried(inside(node), crossing(node), out_km) + holds.carried(crossing(next), inside(next), in_km) + links.gap[link];
                if total >= far[next] {
                    continue;
                }
                far[next] = total;
                sea[next] = sea[node];
                heap.push(Entry(total, next as i64));
            }
        }
        let mut ports = 0;
        for region in 0..count {
            if sea[region] == 1 && coastal(region) {
                ports += 1;
            }
        }
        self.out.clear();
        self.out.push(ports as f64);
        self.out.push(asked.len() as f64);
        for (region, said) in &asked {
            self.out.push(*region as f64);
            self.out.push(if *said { 1.0 } else { 0.0 });
        }
        let sea_far = far[sea_node];
        self.kept.insert(owner, Net { far, sea, usable: build.usable, sea_far, ports });
    }

    /// A day's laying of lines (supply.js layLines), from region `start` on (0 the day's first call: the railheads are
    /// let go): every region not laid in full, whose holder has laid ground next to it across a crossing it holds (or a
    /// port to bring the line in by), is laid a day's work further (`railhead_km` a day, `home_relink` times that on its
    /// lawful owner's side's land). Stops at a region whose holder has no net made yet, and returns it: the door makes
    /// it and goes on from there. -1 when done.
    #[allow(clippy::too_many_arguments)]
    pub fn lay_lines(&mut self, links: &Links, coasts: &[Coast], measure: &Measure, holds: &mut dyn Holds, rules: &Rules, start: usize, railhead_km: f64, home_relink: f64) -> i32 {
        let count = coasts.len();
        if start == 0 {
            self.rails.clear();
            self.rails.resize(count, None);
        }
        for region in start..count {
            if self.level[region] >= 1.0 {
                continue;
            }
            let holder = rules.holder[region];
            if holder == 0 {
                continue;
            }
            if !self.kept.contains_key(&holder) {
                return region as i32;
            }
            let friend = |name: u32| name != 0 && rules.together(holder, name);
            let mut best = f64::INFINITY;
            let mut entry: Option<[f64; 2]> = None;
            let mut by_sea = false;
            for at in &links.of_region[region] {
                let link = *at as usize;
                let next = links.across(link, region as u32) as usize;
                let (reached, level) = (self.kept[&holder].far[next], self.level[next]);
                if !(reached < f64::INFINITY) || level < 1.0 || !crossing_held(links, holds, link, &friend) {
                    continue;
                }
                let total = reached + self.spoke(links, coasts, measure, next as u32, link) + links.gap[link];
                if total < best {
                    best = total;
                    entry = Some(links.place(link, region as u32));
                    by_sea = self.kept[&holder].sea[next] == 1;
                }
            }
            let record = coasts[region];
            let sea_far = self.kept[&holder].sea_far;
            if record.coastal() && sea_far + SEA_END_KM < best {
                best = sea_far + SEA_END_KM;
                entry = Some(record.landing);
                by_sea = true;
            }
            let Some(entry) = entry else { continue };
            let rate = (railhead_km * (if rules.together(holder, rules.sovereign[region]) { home_relink } else { 1.0 })) / max(SPAN_LEAST_KM, record.span_km);
            self.level[region] = min(1.0, self.level[region] + rate);
            if self.level[region] >= 1.0 {
                self.stale = true;
                continue;
            }
            let share = min(1.0, self.level[region] * 2.0);
            let at = point_between(entry[0], entry[1], record.at[0], record.at[1], share, measure);
            self.rails[region] = Some(Railhead { at, far: best + km_between(entry[0], entry[1], at[0], at[1], measure), sea: by_sea });
        }
        -1
    }

    /// Whether a region is joined to its holder's country (taking.js joinedToCountry): reached by its laid lines (its net,
    /// made already), or joined to ground of its side's that is, through regions its side holds and across crossings it
    /// holds, within JOIN_STEPS_MOST borders.
    pub fn joined(&self, links: &Links, holds: &mut dyn Holds, rules: &Rules, holder: u32, region: u32) -> bool {
        let Some(net) = self.kept.get(&holder) else { return false };
        if net.far[region as usize] < f64::INFINITY {
            return true;
        }
        let friend = |name: u32| name != 0 && rules.feeds(holder, name);
        let mut seen = crate::fast::HashSet::default();
        seen.insert(region);
        let mut edge = vec![region];
        let mut step = 0;
        while step < JOIN_STEPS_MOST && !edge.is_empty() {
            let mut next = Vec::new();
            for from in &edge {
                for at in &links.of_region[*from as usize] {
                    let link = *at as usize;
                    let other = links.across(link, *from);
                    if seen.contains(&other) || !friend(rules.holder[other as usize]) || !crossing_held(links, holds, link, &friend) {
                        continue;
                    }
                    if net.far[other as usize] < f64::INFINITY {
                        return true;
                    }
                    seen.insert(other);
                    next.push(other);
                }
            }
            edge = next;
            step += 1;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A strip of regions 0 - 1 - 2 - 3 in a row on a plain map, one land link between each two, crossed at one place
    // each; 3 also on the coast, and 4 an island on the coast with no links.
    fn strip() -> (Links, Vec<Coast>) {
        let mut links = Links::default();
        for k in 0..3u32 {
            links.a.push(k);
            links.b.push(k + 1);
            links.crossed.push(true);
            links.land.push(true);
            links.strait.push(false);
            links.gap.push(0.0);
            let x = k as f64 + 0.5;
            links.from.push([x, 0.0]);
            links.to.push([x, 0.0]);
            links.places.push(vec![[x, 0.0]]);
        }
        links.of_region = vec![vec![0], vec![0, 1], vec![1, 2], vec![2], vec![]];
        let coasts = (0..5).map(|k| Coast { at: [k as f64, 0.0], coast_km: if k >= 3 { 10.0 } else { 0.0 }, span_km: 50.0, landing: [k as f64, 0.5] }).collect();
        (links, coasts)
    }

    struct Plain(Vec<u32>);
    impl Holds for Plain {
        fn has(&mut self, _region: u32) -> bool {
            true
        }
        fn at(&mut self, _link: u32, _which: u32, place: [f64; 2], _region: u32) -> u32 {
            self.0[place[0].round() as usize % self.0.len()]
        }
        fn carried(&mut self, _from: ([f64; 2], Key), _to: ([f64; 2], Key), km: f64) -> f64 {
            km
        }
    }

    fn rules_of(holders: &[u32]) -> Rules {
        let mut rules = Rules::default();
        rules.set_owners(3);
        rules.set_regions(holders.len());
        for (region, holder) in holders.iter().enumerate() {
            rules.holder[region] = *holder;
            rules.sovereign[region] = *holder;
        }
        for owner in 1..3 {
            rules.feeds[owner * 3 + owner] = 1;
            rules.together[owner * 3 + owner] = 1;
        }
        rules
    }

    #[test]
    fn a_net_runs_from_the_seat_over_held_crossings_and_by_sea() {
        let (links, coasts) = strip();
        let rules = rules_of(&[1, 1, 2, 1, 1]);
        // (A town in region 0 alone: the source.)
        let mut nets = Nets { level: vec![1.0; 5], city: vec![1, 0, 0, 0, 0], any_city: true, ..Default::default() };
        // Every place of a border held by owner 1, but the one between 1 and 2 (the second crossing, at x 1.5 rounds to 2).
        let mut holds = Plain(vec![1, 1, 2, 1, 1]);
        nets.begin(&coasts, &rules, 1, false, true);
        // (Coasts the net could ask: its laid coastal regions, 3 and 4. Seats asked: its own.)
        assert_eq!(nets.out, vec![2.0, 3.0, 4.0, 1.0, 1.0]);
        nets.finish(&links, &coasts, &Measure::PLAIN, &mut holds, &rules, &[1, 1], &[0.0]);
        let net = &nets.kept[&1];
        assert_eq!(net.far[0], 0.0);
        assert!(net.far[1] > 0.0 && net.far[1] < f64::INFINITY);
        assert_eq!(net.far[2], f64::INFINITY, "not its holder's: not usable, not laid");
        // 3 and 4 are cut off by land; the seat's part never reaches the sea (0 and 1 have no coast), and they make a part
        // of their own by sea with no seat and no towns.
        assert_eq!(net.far[3], f64::INFINITY);
        assert_eq!(net.usable, vec![1, 1, 0, 1, 1]);
        // (The coasts asked, in the order asked: 3's when its part's search met it, then 4's from the sea.)
        assert_eq!(&nets.out[1..], &[2.0, 3.0, 1.0, 4.0, 1.0]);
    }

    #[test]
    fn lines_are_laid_from_the_net_and_stop_for_a_net_not_made() {
        let (links, coasts) = strip();
        let rules = rules_of(&[1, 1, 1, 1, 0]);
        let mut nets = Nets { level: vec![1.0, 1.0, 0.0, 1.0, 1.0], ..Default::default() };
        let mut holds = Plain(vec![1, 1, 1, 1, 1]);
        assert_eq!(nets.lay_lines(&links, &coasts, &Measure::PLAIN, &mut holds, &rules, 0, 20.0, 2.0), 2, "owner 1's net is to be made first");
        nets.begin(&coasts, &rules, 1, false, false);
        nets.finish(&links, &coasts, &Measure::PLAIN, &mut holds, &rules, &[], &[0.0]);
        assert_eq!(nets.lay_lines(&links, &coasts, &Measure::PLAIN, &mut holds, &rules, 2, 20.0, 2.0), -1);
        // (Its own lawful land: twice as fast, 40 km a day over 50 km across.)
        assert_eq!(nets.level[2], 0.8);
        assert!(nets.rails[2].is_some_and(|head| head.far > 0.0 && !head.sea));
        assert!(nets.joined(&links, &mut holds, &rules, 1, 2));
    }
}
