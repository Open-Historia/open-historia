/*! Open Historia — forces core: the way overland from one place to another © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of what atlas.js findRoute was, with what it reads (placesOutside, wayAcross, crossingPlace, spanOf): the way
// overland from one place to another, from crossing to crossing, each leg inside one region, the shortest by the
// kilometres each region's ground makes of a kilometre walked. atlas.js findRoute and march.js's routes are its doors.
//
// What the mover may go into crosses as data (the owner's ruling: mods change war rules through data alone): every
// region, a table by region, where an owner may stand (rules.rs may_stand, by whether it falls back and whether its
// order lets it trespass), or where an owner's side holds the region (rules.rs together, of its holder) and the region it
// is in. What a region's ground makes of a kilometre is a table by region.
//
// A route found where an owner may stand is kept with the map, by where it was from and to, with every answer its search
// was given (whether the mover might go into each region it asked of, and what each region's ground weighed): asked
// again where every one of those regions gives the same answer, it is the same route (march.js kept it so).
//
// Sum for sum as atlas.js was: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::globe::{km_between, unwrap_lng, Measure};
use crate::rules::Rules;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

// Whether the straight way between two places of a region keeps to it: tried at so many places along it.
const WAY_SAMPLES: usize = 7;
// A leg no longer than this keeps to its region.
const SHORT_LEG_KM: f64 = 15.0;
// How many of a region's own places a way round is looked for by.
const ROUND_TRIES: usize = 24;
// What crossing a strait costs a route, as kilometres of road: the wait for the ferry.
pub const STRAIT_COST_KM: f64 = 40.0;
// How many ways across, and routes, the map keeps at most: past them, all are let go and found again.
const WAYS_KEPT_MOST: usize = 65536;
const ROUTES_KEPT_MOST: usize = 32768;

/// A way across one region from one place of it to another: its kilometres, and the place it goes by, if any.
#[derive(Clone, Copy)]
pub struct Across {
    pub km: f64,
    pub via: Option<[f64; 2]>,
}

/// A route: its places, the region of each leg (-1 a strait's crossing), and its length.
#[derive(Clone)]
pub struct Route {
    pub points: Vec<[f64; 2]>,
    pub regions: Vec<i32>,
    pub km: f64,
}

/// What the mover may go into.
#[derive(Clone, Copy)]
pub enum Enter<'a> {
    All,
    /// 1 where it may, by region.
    Table(&'a [u8]),
    /// Where an owner may stand (falling back, trespassing).
    Stands(u32, bool, bool),
    /// Where an owner's side holds the region in the records, and the region given.
    Together(u32, i32),
}

/// What the map keeps for routes: the ways across regions, and the routes found where an owner may stand.
#[derive(Default)]
pub struct Kept {
    spans: HashMap<u64, Across>,
    ways: HashMap<(u32, u64, u64, u64, u64), Across>,
    routes: HashMap<(u64, u64, i32, u64, u64, i32), KeptRoute>,
}

struct KeptRoute {
    entered: Vec<(u32, bool)>,
    weighed: Vec<(u32, f64)>,
    route: Option<Route>,
}

#[inline]
fn bits(value: f64) -> u64 {
    (value + 0.0).to_bits()
}

/// A heap entry: the least cost first, and the lower node first of equals (as atlas.js heapPush and heapPop were; the
/// supply nets and the sea's ways keep the same order: nets.rs, sea.rs).
#[derive(PartialEq)]
pub(crate) struct Entry(pub f64, pub i64);

impl Eq for Entry {}

impl Ord for Entry {
    fn cmp(&self, other: &Self) -> Ordering {
        // (Reversed: std's heap gives the greatest first.)
        other.0.partial_cmp(&self.0).unwrap_or(Ordering::Equal).then_with(|| other.1.cmp(&self.1))
    }
}

impl PartialOrd for Entry {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// What a route's search reads: the map, the rules, and what each region's ground makes of a kilometre.
pub struct Ask<'a> {
    pub world: &'a mut World,
    pub rules: Option<&'a Rules>,
    pub enter: Enter<'a>,
    pub weights: Option<&'a [f64]>,
    pub straits: bool,
    pub measure: &'a Measure,
    // (The answers given, each region's first.)
    entered: Vec<(u32, bool)>,
    weighed: Vec<(u32, f64)>,
    asked_in: HashMap<u32, bool>,
    asked_of: HashMap<u32, f64>,
}

impl<'a> Ask<'a> {
    pub fn new(world: &'a mut World, rules: Option<&'a Rules>, enter: Enter<'a>, weights: Option<&'a [f64]>, straits: bool, measure: &'a Measure) -> Ask<'a> {
        Ask { world, rules, enter, weights, straits, measure, entered: Vec::new(), weighed: Vec::new(), asked_in: HashMap::default(), asked_of: HashMap::default() }
    }

    fn may_enter(&mut self, region: u32) -> bool {
        if let Some(known) = self.asked_in.get(&region) {
            return *known;
        }
        let r = region as usize;
        let answer = match self.enter {
            Enter::All => true,
            Enter::Table(table) => table.get(r).copied().unwrap_or(0) == 1,
            Enter::Stands(owner, back, trespass) => self.rules.is_some_and(|rules| r >= rules.holder.len() || rules.may_stand(owner, back, trespass, r)),
            Enter::Together(owner, here) => region as i32 == here || self.rules.is_some_and(|rules| r < rules.holder.len() && rules.together(owner, rules.holder[r])),
        };
        self.asked_in.insert(region, answer);
        self.entered.push((region, answer));
        answer
    }

    fn weigh(&mut self, region: u32) -> f64 {
        if let Some(known) = self.asked_of.get(&region) {
            return *known;
        }
        let own = self.weights.map_or(1.0, |weights| weights.get(region as usize).copied().unwrap_or(1.0));
        let answer = if own > 0.0 { own } else { 1.0 };
        self.asked_of.insert(region, answer);
        self.weighed.push((region, own));
        answer
    }

    fn km(&self, a: [f64; 2], b: [f64; 2]) -> f64 {
        km_between(a[0], a[1], b[0], b[1], self.measure)
    }
}

impl World {
    /// How many of the places along the straight way between two places of a region lie outside it (atlas.js
    /// placesOutside): none for a short leg.
    fn places_outside(&mut self, measure: &Measure, region: usize, a: [f64; 2], b: [f64; 2]) -> usize {
        if region >= self.count {
            return WAY_SAMPLES;
        }
        if km_between(a[0], a[1], b[0], b[1], measure) <= SHORT_LEG_KM {
            return 0;
        }
        let bx = if measure.flat { b[0] } else { unwrap_lng(b[0], a[0]) };
        let mut outside = 0;
        for sample in 1..=WAY_SAMPLES {
            let share = sample as f64 / (WAY_SAMPLES + 1) as f64;
            if !self.places.in_region(region, a[0] + (bx - a[0]) * share, a[1] + (b[1] - a[1]) * share) {
                outside += 1;
            }
        }
        outside
    }

    /// Whether the straight way between two places of a region keeps to it: all but one of the places along it lie in it
    /// (a border follows rivers and ridges, and a straight way beside one crosses it and comes back many times, which is
    /// no leaving).
    pub fn stays_inside(&mut self, measure: &Measure, region: usize, a: [f64; 2], b: [f64; 2]) -> bool {
        self.places_outside(measure, region, a, b) <= 1
    }

    /// The way across one region from one place of it to another (atlas.js wayAcross): straight where that keeps to
    /// it; else by the one of the region's own places that lengthens the way least with both its legs keeping to it,
    /// of the ROUND_TRIES that lengthen it least; and where none does, by the region's middle place where that leaves
    /// it less.
    pub fn way_across(&mut self, measure: &Measure, region: usize, from: [f64; 2], to: [f64; 2]) -> Across {
        let km = |a: [f64; 2], b: [f64; 2]| km_between(a[0], a[1], b[0], b[1], measure);
        let straight = km(from, to);
        let left = self.places_outside(measure, region, from, to);
        if left <= 1 {
            return Across { km: straight, via: None };
        }
        let places = self.samples_of(region).to_vec();
        let mut round: Vec<([f64; 2], f64, usize)> = Vec::with_capacity(places.len() / 2);
        let mut at = 0;
        while at + 1 < places.len() {
            let place = [places[at], places[at + 1]];
            round.push((place, km(from, place) + km(place, to), at));
            at += 2;
        }
        round.sort_by(|one, other| one.1.partial_cmp(&other.1).unwrap_or(Ordering::Equal).then(one.2.cmp(&other.2)));
        for (place, through, _) in round.iter().take(ROUND_TRIES) {
            if self.places_outside(measure, region, from, *place) <= 1 && self.places_outside(measure, region, *place, to) <= 1 {
                return Across { km: *through, via: Some(*place) };
            }
        }
        let inside = self.regions.facts[region].at;
        if self.places_outside(measure, region, from, inside) + self.places_outside(measure, region, inside, to) < left {
            return Across { km: km(from, inside) + km(inside, to), via: Some(inside) };
        }
        Across { km: straight, via: None }
    }

    /// The place of a border a way crosses it at (atlas.js crossingPlace): of the places along it, the one that
    /// lengthens the way least from where it comes to where it goes next; a strait's, or a border's with one place,
    /// its place on that side.
    pub fn crossing_place(&self, measure: &Measure, link: usize, region: u32, from: [f64; 2], toward: [f64; 2]) -> [f64; 2] {
        let links = &self.links;
        if !links.land[link] || links.places[link].len() < 2 {
            return links.place(link, region);
        }
        let mut best = links.places[link][0];
        let mut least = f64::INFINITY;
        for place in &links.places[link] {
            let km = km_between(from[0], from[1], place[0], place[1], measure) + km_between(place[0], place[1], toward[0], toward[1], measure);
            if km < least {
                least = km;
                best = *place;
            }
        }
        best
    }

    /// The way across a region between two of its crossings, kept with the map (atlas.js spanOf).
    fn span_of(&mut self, measure: &Measure, region: u32, one: u32, other: u32) -> Across {
        let key = if one < other { ((region as u64 * 65536) + one as u64) * 65536 + other as u64 } else { ((region as u64 * 65536) + other as u64) * 65536 + one as u64 };
        if let Some(span) = self.kept.spans.get(&key) {
            return *span;
        }
        let (from, to) = (self.links.place(one as usize, region), self.links.place(other as usize, region));
        let span = self.way_across(measure, region as usize, from, to);
        self.kept.spans.insert(key, span);
        span
    }

    /// The way across a region between two places of it, kept with the map by the very places (atlas.js keptWayAcross).
    fn kept_way_across(&mut self, measure: &Measure, region: u32, from: [f64; 2], to: [f64; 2]) -> Across {
        let key = (region, bits(from[0]), bits(from[1]), bits(to[0]), bits(to[1]));
        if let Some(way) = self.kept.ways.get(&key) {
            return *way;
        }
        let way = self.way_across(measure, region as usize, from, to);
        if self.kept.ways.len() >= WAYS_KEPT_MOST {
            self.kept.ways.clear();
        }
        self.kept.ways.insert(key, way);
        way
    }
}

/// The way overland from one place to another (atlas.js findRoute), `start` and `goal` their regions where the caller
/// knows them (else -1): from crossing to crossing, each leg inside one region. None where there is no way.
pub fn find_route(ask: &mut Ask, from: [f64; 2], start: i32, to: [f64; 2], goal: i32) -> Option<Route> {
    let start = if start >= 0 { start } else { ask.world.places.region_at(from[0], from[1]) };
    let goal = if goal >= 0 { goal } else { ask.world.places.region_at(to[0], to[1]) };
    if start < 0 || goal < 0 {
        return None;
    }
    let (start, goal) = (start as u32, goal as u32);
    let (a, b) = (from, to);
    let measure = ask.measure;
    let finish = |points: Vec<[f64; 2]>, regions: Vec<i32>| {
        let mut km = 0.0;
        for leg in 0..points.len().saturating_sub(1) {
            km += km_between(points[leg][0], points[leg][1], points[leg + 1][0], points[leg + 1][1], measure);
        }
        Route { points, regions, km }
    };
    if start == goal {
        let across = ask.world.way_across(measure, start as usize, a, b);
        return Some(match across.via {
            Some(via) => finish(vec![a, via, b], vec![start as i32, start as i32]),
            None => finish(vec![a, b], vec![start as i32]),
        });
    }
    // A node is a link taken one way: 2 * link for coming into its `b`, + 1 for coming into its `a`; each weighed as
    // crossed at one place of it (`entered`), the first and the last borders where the way itself will cross them.
    const GOAL: i64 = -1;
    const NOWHERE: i64 = -2;
    let mut best: HashMap<i64, f64> = HashMap::default();
    let mut came_by: HashMap<i64, i64> = HashMap::default();
    let mut entered: HashMap<i64, [f64; 2]> = HashMap::default();
    let mut heap: BinaryHeap<Entry> = BinaryHeap::new();
    let relax = |best: &mut HashMap<i64, f64>, came_by: &mut HashMap<i64, i64>, entered: &mut HashMap<i64, [f64; 2]>, heap: &mut BinaryHeap<Entry>, node: i64, total: f64, by: i64, place: Option<[f64; 2]>| {
        if best.get(&node).is_some_and(|known| *known <= total) {
            return;
        }
        best.insert(node, total);
        came_by.insert(node, by);
        match place {
            Some(place) => {
                entered.insert(node, place);
            }
            None => {
                entered.remove(&node);
            }
        }
        heap.push(Entry(total, node));
    };
    macro_rules! leave {
        ($region:expr, $link:expr, $so_far:expr, $by:expr, $place:expr) => {{
            let (region, link): (u32, usize) = ($region, $link);
            let into = ask.world.links.across(link, region);
            let strait = ask.world.links.strait[link];
            if !(strait && !ask.straits) && ask.may_enter(into) {
                let node = 2 * link as i64 + if ask.world.links.a[link] == into { 1 } else { 0 };
                let total = $so_far + if strait { STRAIT_COST_KM + ask.world.links.gap[link] } else { 0.0 };
                relax(&mut best, &mut came_by, &mut entered, &mut heap, node, total, $by, $place);
            }
        }};
    }
    let start_weight = ask.weigh(start);
    let count = ask.world.links.of_region[start as usize].len();
    for k in 0..count {
        let link = ask.world.links.of_region[start as usize][k] as usize;
        let place = ask.world.crossing_place(measure, link, start, a, b);
        leave!(start, link, ask.km(a, place) * start_weight, NOWHERE, Some(place));
    }
    while let Some(Entry(total, node)) = heap.pop() {
        if node == GOAL {
            break;
        }
        if best.get(&node) != Some(&total) {
            continue;
        }
        let link = (node >> 1) as usize;
        let region = if node & 1 == 1 { ask.world.links.a[link] } else { ask.world.links.b[link] };
        let at = entered.get(&node).copied();
        if region == goal {
            let place = at.unwrap_or_else(|| ask.world.links.place(link, goal));
            let weight = ask.weigh(goal);
            relax(&mut best, &mut came_by, &mut entered, &mut heap, GOAL, total + ask.km(place, b) * weight, node, None);
            continue;
        }
        let weight = ask.weigh(region);
        let count = ask.world.links.of_region[region as usize].len();
        for k in 0..count {
            let index = ask.world.links.of_region[region as usize][k] as usize;
            if index == link {
                continue;
            }
            // Into the region it goes to: at the place of that border on its way there.
            if ask.world.links.across(index, region) == goal {
                let from = at.unwrap_or_else(|| ask.world.links.place(link, region));
                let place = ask.world.crossing_place(measure, index, region, from, b);
                leave!(region, index, total + ask.km(from, place) * weight, node, Some(place));
                continue;
            }
            // From a border crossed elsewhere than its middle, the straight way on.
            if let Some(at) = at {
                let place = ask.world.links.place(index, region);
                leave!(region, index, total + ask.km(at, place) * weight, node, None);
                continue;
            }
            let span = ask.world.span_of(measure, region, link as u32, index as u32);
            leave!(region, index, total + span.km * weight, node, None);
        }
    }
    if !best.contains_key(&GOAL) {
        return None;
    }
    // Back along the links taken, then forward as places.
    let mut taken = Vec::new();
    let mut node = came_by.get(&GOAL).copied();
    while let Some(each) = node {
        if each == NOWHERE {
            break;
        }
        taken.push(each);
        node = came_by.get(&each).copied();
    }
    taken.reverse();
    let mut points = vec![a];
    let mut regions: Vec<i32> = Vec::new();
    let walk = |points: &mut Vec<[f64; 2]>, regions: &mut Vec<i32>, region: u32, across: Across, place: [f64; 2]| {
        if let Some(via) = across.via {
            points.push(via);
            regions.push(region as i32);
        }
        points.push(place);
        regions.push(region as i32);
    };
    let mut region = start;
    let mut here = a;
    for (at, node) in taken.iter().enumerate() {
        let link = (*node >> 1) as usize;
        let into = if node & 1 == 1 { ask.world.links.a[link] } else { ask.world.links.b[link] };
        let toward = if at + 1 < taken.len() { ask.world.links.place((taken[at + 1] >> 1) as usize, into) } else { b };
        let out = ask.world.crossing_place(measure, link, region, here, toward);
        let across = if at > 0 { ask.world.kept_way_across(measure, region, here, out) } else { ask.world.way_across(measure, region as usize, here, out) };
        walk(&mut points, &mut regions, region, across, out);
        here = out;
        if ask.world.links.strait[link] {
            here = ask.world.links.place(link, into);
            points.push(here);
            regions.push(-1);
        }
        region = into;
    }
    let across = ask.world.way_across(measure, region as usize, here, b);
    walk(&mut points, &mut regions, region, across, b);
    Some(finish(points, regions))
}

/// A route where an owner may stand, kept with the map by where it was from and to (march.js overland): the one kept
/// where every region its search asked of gives the same answer today, else found again and kept.
pub fn route_kept(ask: &mut Ask, from: [f64; 2], start: i32, to: [f64; 2], goal: i32) -> Option<Route> {
    let key = (bits(from[0]), bits(from[1]), start, bits(to[0]), bits(to[1]), goal);
    if let Some(kept) = ask.world.kept.routes.remove(&key) {
        let mut same = true;
        for (region, answer) in &kept.entered {
            if !same {
                break;
            }
            same = ask.may_enter(*region) == *answer;
        }
        for (region, answer) in &kept.weighed {
            if !same {
                break;
            }
            let own = ask.weights.map_or(1.0, |weights| weights.get(*region as usize).copied().unwrap_or(1.0));
            same = own == *answer;
        }
        let route = kept.route.clone();
        ask.world.kept.routes.insert(key, kept);
        if same {
            return route;
        }
    }
    ask.entered.clear();
    ask.weighed.clear();
    ask.asked_in.clear();
    ask.asked_of.clear();
    let route = find_route(ask, from, start, to, goal);
    if ask.world.kept.routes.len() >= ROUTES_KEPT_MOST {
        ask.world.kept.routes.clear();
    }
    ask.world.kept.routes.insert(key, KeptRoute { entered: std::mem::take(&mut ask.entered), weighed: std::mem::take(&mut ask.weighed), route: route.clone() });
    route
}
