/*! Open Historia — forces core: ground surrounded, read by the regions' own places © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of taking.js fillSurrounded's reading, and of the places a region is measured at
// (atlas.js samplesOf): what the map tells of each region once (its place, its kilometres a
// degree, its area, its links and their crossings), the places themselves, which of them lie
// beside one another and what lies just across the region's outline from each (kept with the
// map, as the atlas kept them on its regions), and an evening's reading: the regions looked at
// as pieces of one holder's ground, the ground of one side joined over pieces and regions, and
// who holds what lies round it.
//
// What falls, and to whom, is the door's (taking.js: the pocket rule reads the narrow reading,
// the seat as the run caches it, the towns, the story and the troops): where the ground of a
// side is found closed round, the reading stops and says so (`found`), the door decides and lets
// it fall, and the reading goes on from the next piece. Who holds a piece is told as its hold
// (ground.rs: 0 the region's holder in the records, -1 nobody) with its region, so that the door
// names it as the ground does; its owner's number is kept as it was when the piece was read.
//
// Sum for sum as taking.js and atlas.js: read side by side.

use crate::bintree::World;
use crate::fast::{HashMap, HashSet};
use crate::globe::{home_lng, local_km};
use crate::ground::Ground;
use crate::num::{ceil, floor, max, min, round, sqrt};
use crate::places::inside_shape;
use crate::rules::Rules;

// (atlas.js / constants.js)
const SAMPLE_KM2: f64 = 120.0;
const SAMPLES_LEAST: f64 = 24.0;
const SAMPLES_MOST: f64 = 300.0;
// (taking.js)
const PIECE_NEAR: f64 = 1.8;
const CROSSING_NEAR_KM: f64 = 30.0;
const SURROUNDED_MOST: usize = 40;

/// What the map tells of a region once (worlds.js regionFacts): its place (atlas.js `at`), its kilometres a degree
/// across and up (`kx`, `ky`), its area, and its links in their order: the region across, and the crossings of it, each
/// a place on this side and the place across.
#[derive(Clone, Default)]
pub struct Facts {
    pub at: [f64; 2],
    pub kx: f64,
    pub ky: f64,
    pub area_km2: f64,
    pub links: Vec<(u16, Vec<[f64; 4]>)>,
}

/// What the map keeps of its regions for the reading: told (`facts`), and worked out once each as asked.
#[derive(Default)]
pub struct Regions {
    pub facts: Vec<Facts>,
    samples: Vec<Option<Vec<f64>>>,
    beside: Vec<Option<Vec<Vec<u32>>>>,
    edges: Vec<Option<Vec<Option<(f64, f64, i32)>>>>,
}

/// The `index`th of a sequence spread evenly over [0, 1) (atlas.js evenly).
fn evenly(index: u32, base: u32) -> f64 {
    let mut share = 1.0;
    let mut value = 0.0;
    let mut rest = index;
    while rest > 0 {
        share /= base as f64;
        value += share * (rest % base) as f64;
        rest /= base;
    }
    value
}

impl World {
    /// The map's word on its regions (worlds.js regionFacts), [at lng, at lat, kx, ky, area, links, then each link as
    /// (the region across, crossings, then each crossing's place and the place across)] for each region in order.
    pub fn tell_regions(&mut self, numbers: &[f64]) {
        let count = self.count;
        let mut facts = Vec::with_capacity(count);
        let mut at = 0;
        for _ in 0..count {
            let mut fact = Facts { at: [numbers[at], numbers[at + 1]], kx: numbers[at + 2], ky: numbers[at + 3], area_km2: numbers[at + 4], links: Vec::new() };
            let links = numbers[at + 5] as usize;
            at += 6;
            for _ in 0..links {
                let other = numbers[at] as u16;
                let crossings = numbers[at + 1] as usize;
                at += 2;
                let mut each = Vec::with_capacity(crossings);
                for _ in 0..crossings {
                    each.push([numbers[at], numbers[at + 1], numbers[at + 2], numbers[at + 3]]);
                    at += 4;
                }
                fact.links.push((other, each));
            }
            facts.push(fact);
        }
        self.regions.facts = facts;
        self.regions.samples = vec![None; count];
        self.regions.beside = vec![None; count];
        self.regions.edges = vec![None; count];
    }

    /// The places a region is measured at (atlas.js samplesOf): spread over its shapes by a sequence even over
    /// their boxes, as many to a shape as its share of the region's area, [lng, lat, ...]; its place where none is.
    pub fn samples_of(&mut self, region: usize) -> &[f64] {
        if self.regions.samples[region].is_none() {
            let places = &self.places;
            let fact = &self.regions.facts[region];
            let flat = places.measure.flat;
            let (first, last) = places.shapes_of[region];
            let shapes = &places.shapes[first as usize..last as usize];
            let area = fact.area_km2;
            let wanted = max(SAMPLES_LEAST, min(SAMPLES_MOST, round(area / SAMPLE_KM2)));
            let mut out = Vec::new();
            for shape in shapes {
                let count = round(wanted * (if area > 0.0 { shape.area_km2 / area } else { 1.0 / shapes.len() as f64 }));
                let mut found = 0.0;
                let mut turn = 1u32;
                while (turn as f64) <= count * 40.0 && found < count {
                    let x = shape.west + (shape.east - shape.west) * evenly(turn, 2);
                    let y = shape.south + (shape.north - shape.south) * evenly(turn, 3);
                    turn += 1;
                    if !inside_shape(shape, x, y) {
                        continue;
                    }
                    out.push(if flat { x } else { home_lng(x) });
                    out.push(y);
                    found += 1.0;
                }
            }
            if out.is_empty() {
                out.push(fact.at[0]);
                out.push(fact.at[1]);
            }
            self.regions.samples[region] = Some(out);
        }
        self.regions.samples[region].as_deref().unwrap()
    }

    /// Of each of a region's places, those of its places near enough to be one piece of ground with it (taking.js
    /// record.beside): no farther than PIECE_NEAR of their spacing.
    fn beside_of(&mut self, region: usize) -> &Vec<Vec<u32>> {
        if self.regions.beside[region].is_none() {
            let area = self.regions.facts[region].area_km2;
            self.samples_of(region);
            let places = self.regions.samples[region].as_deref().unwrap();
            let measure = &self.places.measure;
            let count = places.len() / 2;
            let spacing = sqrt(area / max(1.0, count as f64));
            let near = PIECE_NEAR * spacing;
            let mut beside: Vec<Vec<u32>> = vec![Vec::new(); count];
            for one in 0..count {
                for other in one + 1..count {
                    let [x, y] = local_km(places[other * 2], places[other * 2 + 1], places[one * 2], places[one * 2 + 1], measure);
                    if x * x + y * y > near * near {
                        continue;
                    }
                    beside[one].push(other as u32);
                    beside[other].push(one as u32);
                }
            }
            self.regions.beside[region] = Some(beside);
        }
        self.regions.beside[region].as_ref().unwrap()
    }

    /// Of each of a region's places that lies near its outline, a place a kilometre across the outline from it and
    /// the region there; the rest none (taking.js edgesOf).
    fn edges_of(&mut self, region: usize) -> &Vec<Option<(f64, f64, i32)>> {
        if self.regions.edges[region].is_none() {
            self.samples_of(region);
            let fact = &self.regions.facts[region];
            let (kx, ky, area) = (fact.kx, fact.ky, fact.area_km2);
            let places = self.regions.samples[region].as_deref().unwrap();
            let count = places.len() / 2;
            let spacing = sqrt(area / max(1.0, count as f64));
            let near = PIECE_NEAR * spacing * 0.75;
            // (A long outline is looked at a few hundred points of it at a time: the places are kilometres apart.)
            let (first, last) = self.places.shapes_of[region];
            let mut outline: Vec<Vec<[f64; 2]>> = Vec::new();
            for shape in &self.places.shapes[first as usize..last as usize] {
                for ring in &shape.rings {
                    let stride = max(1.0, ceil(ring.xs.len() as f64 / 400.0)) as usize;
                    let mut points = Vec::new();
                    let mut at = 0;
                    while at < ring.xs.len() {
                        points.push([ring.xs[at], ring.ys[at]]);
                        at += stride;
                    }
                    outline.push(points);
                }
            }
            let mut across: Vec<Option<(f64, f64)>> = vec![None; count];
            for (at, edge) in across.iter_mut().enumerate() {
                let px = places[at * 2];
                let py = places[at * 2 + 1];
                let mut least = near * near;
                let mut best: Option<[f64; 4]> = None;
                for ring in &outline {
                    for point in 0..ring.len() {
                        let [ax, ay] = ring[point];
                        let [bx, by] = ring[(point + 1) % ring.len()];
                        let ex = (bx - ax) * kx;
                        let ey = (by - ay) * ky;
                        let length = ex * ex + ey * ey;
                        let mut share = if length > 0.0 { ((px - ax) * kx * ex + (py - ay) * ky * ey) / length } else { 0.0 };
                        share = if share < 0.0 { 0.0 } else if share > 1.0 { 1.0 } else { share };
                        let qx = ax + (bx - ax) * share;
                        let qy = ay + (by - ay) * share;
                        let dx = (qx - px) * kx;
                        let dy = (qy - py) * ky;
                        if dx * dx + dy * dy < least {
                            least = dx * dx + dy * dy;
                            best = Some([qx, qy, dx, dy]);
                        }
                    }
                }
                let Some([qx, qy, dx, dy]) = best else { continue };
                // A kilometre past the outline, the way from the place to it.
                let mut far = sqrt(dx * dx + dy * dy);
                if !(far != 0.0) {
                    far = 1.0;
                }
                *edge = Some((qx + dx / far / kx, qy + dy / far / ky));
            }
            // (And the region across there, which the map never changes.)
            let edges = across.into_iter().map(|edge| edge.map(|(lng, lat)| (lng, lat, self.places.region_at(lng, lat)))).collect();
            self.regions.edges[region] = Some(edges);
        }
        self.regions.edges[region].as_ref().unwrap()
    }
}

/// A piece of a region looked at: the places of it one holder holds, beside one another (all of it, for a region
/// nobody has taken any of). `hold` as the ground tells it of its first place, `owner` its holder's number then.
#[derive(Clone)]
pub struct Node {
    pub region: u16,
    pub index: u32,
    pub hold: i32,
    pub owner: u32,
    pub members: Option<Vec<u32>>,
}

/// What lies beside a piece: a piece of a region looked at, or the holder of a place beyond them.
#[derive(Clone, Copy)]
enum Next {
    Node(u16, u32),
    Holder { hold: i32, region: u16, owner: u32 },
}

struct Read {
    whole: bool,
    nodes: Vec<Node>,
    piece: Vec<i32>,
    places: Vec<f64>,
    spacing: f64,
    origin: [f64; 2],
    filed: HashMap<i64, Vec<u32>>,
    crossings: Option<Vec<(i32, u16, [f64; 2])>>,
}

/// Ground found closed round: its pieces (the first the one it was looked for from), who holds what lies round it (in
/// the order first met: an owner, the hold and region it was first met as, how many times), and whether anybody of
/// its side stands on it.
pub struct Found {
    pub area: Vec<(u16, u32)>,
    pub round: Vec<(u32, i32, u16, u32)>,
    pub held: bool,
}

/// One evening's reading (taking.js fillSurrounded).
#[derive(Default)]
pub struct Surround {
    looked: Vec<bool>,
    reads: Vec<Option<Read>>,
    beside: HashMap<u64, Vec<Next>>,
    done: HashSet<u64>,
    standing: HashMap<u16, Vec<(f64, f64, u32, bool)>>,
    starts: Vec<u16>,
    at_start: usize,
    at_node: usize,
    pub found: Option<Found>,
}

#[inline]
fn key(region: u16, index: u32) -> u64 {
    ((region as u64) << 32) | index as u64
}

#[inline]
fn owner_of(ground: &Ground, hold: i32, region: u16) -> u32 {
    if hold < 0 {
        0
    } else if hold == 0 {
        ground.base_of(region)
    } else {
        ground.names[hold as usize]
    }
}

impl Surround {
    /// Where it is looked for: round the formations conquering (their places, `reach` about them), and in every region
    /// with ground taken in it; and where a ring is looked for from: those regions and the regions `painted` as the
    /// evening began, with the regions beside them looked at. `standing`: the run's formations filed by region
    /// (run.byRegion), as (region, lng, lat, owner, gone). False where nothing is looked at.
    pub fn begin(&mut self, ground: &mut Ground, world: &mut World, reach: f64, painted: &[i32], conquering: &[f64], standing: &[f64]) -> bool {
        let count = world.count;
        self.looked = vec![false; count];
        self.reads = (0..count).map(|_| None).collect();
        self.beside.clear();
        self.done.clear();
        self.standing.clear();
        self.found = None;
        self.at_start = 0;
        self.at_node = 0;
        let mut any = false;
        let mut regions_now = Vec::new();
        for region in 0..count {
            if !ground.tree.held[region].is_empty() || ground.tree.sides[region] > 0 {
                regions_now.push(region);
                self.looked[region] = true;
                any = true;
            }
        }
        let mut near = Vec::new();
        for at in 0..conquering.len() / 2 {
            world.places.regions_near(conquering[at * 2], conquering[at * 2 + 1], reach, &mut near);
            for &region in &near {
                self.looked[region as usize] = true;
                any = true;
            }
        }
        if !any {
            return false;
        }
        for each in standing.chunks_exact(5) {
            self.standing.entry(each[0] as u16).or_default().push((each[1], each[2], each[3] as u32, each[4] != 0.0));
        }
        let mut starts = vec![false; count];
        for region in regions_now.into_iter().chain(painted.iter().map(|region| *region as usize)) {
            if region >= count || !self.looked[region] {
                continue;
            }
            starts[region] = true;
            for (other, _) in &world.regions.facts[region].links {
                if self.looked[*other as usize] {
                    starts[*other as usize] = true;
                }
            }
        }
        self.starts = (0..count).filter(|region| starts[*region]).map(|region| region as u16).collect();
        true
    }

    /// Each region looked at as its pieces (taking.js readRegion), read when first asked of.
    fn read(&mut self, ground: &mut Ground, world: &mut World, region: u16) {
        let r = region as usize;
        if self.reads[r].is_some() {
            return;
        }
        let read = if !ground.has(world, region) {
            Read { whole: true, nodes: vec![Node { region, index: 0, hold: 0, owner: ground.base_of(region), members: None }], piece: Vec::new(), places: Vec::new(), spacing: 0.0, origin: [0.0, 0.0], filed: HashMap::default(), crossings: None }
        } else {
            let places = world.samples_of(r).to_vec();
            let count = places.len() / 2;
            let fact = &world.regions.facts[r];
            let (kx, ky) = (fact.kx, fact.ky);
            let spacing = sqrt(fact.area_km2 / max(1.0, count as f64));
            let holds: Vec<i32> = (0..count).map(|at| ground.hold_at(places[at * 2], places[at * 2 + 1], region as i32)).collect();
            let owners: Vec<u32> = holds.iter().map(|hold| owner_of(ground, *hold, region)).collect();
            let beside = world.beside_of(r);
            let mut piece = vec![-1i32; count];
            let mut nodes = Vec::new();
            for at in 0..count {
                if piece[at] >= 0 {
                    continue;
                }
                let owner = owners[at];
                let mut members = vec![at as u32];
                piece[at] = nodes.len() as i32;
                let mut turn = 0;
                while turn < members.len() {
                    for &next in &beside[members[turn] as usize] {
                        if piece[next as usize] >= 0 || owners[next as usize] != owner {
                            continue;
                        }
                        piece[next as usize] = nodes.len() as i32;
                        members.push(next);
                    }
                    turn += 1;
                }
                nodes.push(Node { region, index: nodes.len() as u32, hold: holds[at], owner, members: Some(members) });
            }
            // (Its places filed by squares a spacing across, so that the nearest to a place is looked for only round it.)
            let origin = [places[0], places[1]];
            let mut filed: HashMap<i64, Vec<u32>> = HashMap::default();
            for at in 0..count {
                let column = floor(((places[at * 2] - origin[0]) * kx) / spacing) as i64;
                let row = floor(((places[at * 2 + 1] - origin[1]) * ky) / spacing) as i64;
                filed.entry(square_key(column, row)).or_default().push(at as u32);
            }
            Read { whole: false, nodes, piece, places, spacing, origin, filed, crossings: None }
        };
        self.reads[r] = Some(read);
    }

    /// The piece of a region a place is in: the nearest of its places, near enough (taking.js nodeAt). -1 for none.
    pub fn node_at(&mut self, ground: &mut Ground, world: &mut World, region: u16, lng: f64, lat: f64) -> i32 {
        self.read(ground, world, region);
        let fact = &world.regions.facts[region as usize];
        let read = self.reads[region as usize].as_ref().unwrap();
        if read.whole {
            return 0;
        }
        let (kx, ky) = (fact.kx, fact.ky);
        let near = max(PIECE_NEAR * read.spacing, CROSSING_NEAR_KM);
        let cx = floor(((lng - read.origin[0]) * kx) / read.spacing) as i64;
        let cy = floor(((lat - read.origin[1]) * ky) / read.spacing) as i64;
        let steps = (ceil(near / read.spacing) + 1.0) as i64;
        let mut best: i64 = -1;
        let mut least = near * near;
        for dx in -steps..=steps {
            for dy in -steps..=steps {
                let Some(bucket) = read.filed.get(&square_key(cx + dx, cy + dy)) else { continue };
                for &at in bucket {
                    let x = (read.places[at as usize * 2] - lng) * kx;
                    let y = (read.places[at as usize * 2 + 1] - lat) * ky;
                    let far = x * x + y * y;
                    if far < least || (far == least && (at as i64) < best) {
                        least = far;
                        best = at as i64;
                    }
                }
            }
        }
        if best >= 0 { read.piece[best as usize] } else { -1 }
    }

    /// What lies across a place of a region's border: the piece there where it is looked at, else who holds it.
    fn across_at(&mut self, ground: &mut Ground, world: &mut World, other: u16, lng: f64, lat: f64, found: &mut Vec<Next>) {
        if self.looked[other as usize] {
            let there = self.node_at(ground, world, other, lng, lat);
            if there >= 0 {
                found.push(Next::Node(other, there as u32));
            }
        } else {
            let hold = ground.hold_at(lng, lat, other as i32);
            found.push(Next::Holder { hold, region: other, owner: owner_of(ground, hold, other) });
        }
    }

    /// What lies beside a piece (taking.js besideOf): the other pieces of its region next to it, across each border at
    /// the crossings it holds and all along it from its places near the outline, the piece there or its holder; for a
    /// region nobody has taken any of, the pieces of the regions round it along its border. Kept once worked out.
    fn beside_of(&mut self, ground: &mut Ground, world: &mut World, region: u16, index: u32) -> Vec<Next> {
        if let Some(kept) = self.beside.get(&key(region, index)) {
            return kept.clone();
        }
        let mut found: Vec<Next> = Vec::new();
        let r = region as usize;
        let whole = self.reads[r].as_ref().unwrap().whole;
        if !whole {
            let read = self.reads[r].as_ref().unwrap();
            let beside = world.beside_of(r);
            let mut seen: HashSet<i32> = HashSet::default();
            seen.insert(index as i32);
            for &at in read.nodes[index as usize].members.as_ref().unwrap() {
                for &next in &beside[at as usize] {
                    let other = read.piece[next as usize];
                    if !seen.insert(other) {
                        continue;
                    }
                    found.push(Next::Node(region, other as u32));
                }
            }
        }
        // (Each border, crossing by crossing: the piece of it on this side and what lies across, worked out once.)
        if self.reads[r].as_ref().unwrap().crossings.is_none() {
            let mut crossings = Vec::new();
            let links = world.regions.facts[r].links.clone();
            for (other, places) in &links {
                for place in places {
                    let mine = self.node_at(ground, world, region, place[0], place[1]);
                    crossings.push((mine, *other, [place[2], place[3]]));
                }
            }
            self.reads[r].as_mut().unwrap().crossings = Some(crossings);
        }
        let crossings = self.reads[r].as_ref().unwrap().crossings.clone().unwrap();
        for (mine, other, across) in crossings {
            if mine == index as i32 {
                self.across_at(ground, world, other, across[0], across[1], &mut found);
            }
        }
        if !whole {
            // And all along the border, not at its crossings alone: from each of its places near the region's outline,
            // what lies just across it there (the sea, where nothing does)...
            let members = self.reads[r].as_ref().unwrap().nodes[index as usize].members.clone().unwrap();
            let edges = world.edges_of(r).clone();
            for at in members {
                let Some((lng, lat, other)) = edges[at as usize] else { continue };
                if other >= 0 && other != region as i32 {
                    self.across_at(ground, world, other as u16, lng, lat, &mut found);
                }
            }
        } else {
            // ...and for a region nobody has taken any of, the pieces of the regions round it that lie along its border.
            let links = world.regions.facts[r].links.clone();
            for (other, _) in &links {
                let other = *other;
                if !self.looked[other as usize] || !ground.has(world, other) {
                    continue;
                }
                self.read(ground, world, other);
                let edges = world.edges_of(other as usize).clone();
                let there = self.reads[other as usize].as_ref().unwrap();
                // (A region read whole earlier in the evening has no pieces: the JavaScript would have failed here.)
                if there.whole {
                    continue;
                }
                let mut seen: HashSet<i32> = HashSet::default();
                for (at, edge) in edges.iter().enumerate() {
                    if !matches!(edge, Some((_, _, across)) if *across == region as i32) || seen.contains(&there.piece[at]) {
                        continue;
                    }
                    seen.insert(there.piece[at]);
                    found.push(Next::Node(other, there.piece[at] as u32));
                }
            }
        }
        self.beside.insert(key(region, index), found.clone());
        found
    }

    /// Whether anybody of a piece's holder's side stands on it (taking.js standing).
    fn standing_on(&mut self, ground: &mut Ground, world: &mut World, rules: &Rules, region: u16, index: u32) -> bool {
        let Some(troops) = self.standing.get(&region).cloned() else { return false };
        let read = self.reads[region as usize].as_ref().unwrap();
        let owner = read.nodes[index as usize].owner;
        let whole = read.nodes[index as usize].members.is_none();
        for (lng, lat, troop, gone) in troops {
            if gone || !rules.together(troop, owner) {
                continue;
            }
            if whole || self.node_at(ground, world, region, lng, lat) == index as i32 {
                return true;
            }
        }
        false
    }

    /// The reading gone on with, from the next piece: true where ground was found closed round (`found`), for the door
    /// to decide; false when every piece is done.
    pub fn go_on(&mut self, ground: &mut Ground, world: &mut World, rules: &Rules) -> bool {
        self.found = None;
        while self.at_start < self.starts.len() {
            let region = self.starts[self.at_start];
            self.read(ground, world, region);
            let count = self.reads[region as usize].as_ref().unwrap().nodes.len();
            while self.at_node < count {
                let index = self.at_node as u32;
                self.at_node += 1;
                let side = self.reads[region as usize].as_ref().unwrap().nodes[index as usize].owner;
                if self.done.contains(&key(region, index)) || side == 0 || !rules.fights(side) {
                    continue;
                }
                // The ground of its side joined to it, and who holds what lies round it.
                let mut area = vec![(region, index)];
                let mut in_area: HashSet<u64> = HashSet::default();
                in_area.insert(key(region, index));
                let mut round: Vec<(u32, i32, u16, u32)> = Vec::new();
                let mut open = false;
                let mut held = false;
                let mut turn = 0;
                while turn < area.len() && !open {
                    let (at_region, at_index) = area[turn];
                    turn += 1;
                    self.done.insert(key(at_region, at_index));
                    if self.standing_on(ground, world, rules, at_region, at_index) {
                        held = true;
                    }
                    for next in self.beside_of(ground, world, at_region, at_index) {
                        let (owner, hold, of) = match next {
                            Next::Node(r, i) => {
                                let node = &self.reads[r as usize].as_ref().unwrap().nodes[i as usize];
                                (node.owner, node.hold, r)
                            }
                            Next::Holder { hold, region, owner } => (owner, hold, region),
                        };
                        if let Next::Node(r, i) = next {
                            if rules.together(owner, side) {
                                if !in_area.insert(key(r, i)) {
                                    continue;
                                }
                                area.push((r, i));
                                if area.len() > SURROUNDED_MOST {
                                    open = true;
                                }
                                continue;
                            }
                        }
                        // A country outside the war is a wall like the sea, unless it lets the ground's side through.
                        if owner == 0 || !rules.hostile(owner, side) {
                            if owner != 0 && rules.feeds(side, owner) {
                                open = true;
                                break;
                            }
                            continue;
                        }
                        match round.iter_mut().find(|entry| entry.0 == owner) {
                            Some(entry) => entry.3 += 1,
                            None => round.push((owner, hold, of, 1)),
                        }
                    }
                }
                for (r, i) in &area {
                    self.done.insert(key(*r, *i));
                }
                if open || round.is_empty() {
                    continue;
                }
                self.found = Some(Found { area, round, held });
                return true;
            }
            self.at_start += 1;
            self.at_node = 0;
        }
        false
    }

    /// A piece of a region looked at.
    pub fn node(&self, region: u16, index: u32) -> &Node {
        &self.reads[region as usize].as_ref().unwrap().nodes[index as usize]
    }
}

/// A square of a region's places by its column and row, as one number (taking.js squareKey).
#[inline]
fn square_key(column: i64, row: i64) -> i64 {
    column.wrapping_mul(1 << 32).wrapping_add(row)
}

#[cfg(test)]
mod tests {
    use super::evenly;

    #[test]
    fn the_even_sequence_is_the_index_written_in_its_base_and_mirrored() {
        assert_eq!([1, 2, 3, 4, 5].map(|index| evenly(index, 2)), [0.5, 0.25, 0.75, 0.125, 0.625]);
        assert_eq!([1, 2, 3, 4].map(|index| evenly(index, 3)), [1.0 / 3.0, 2.0 / 3.0, 1.0 / 9.0, 1.0 / 3.0 + 1.0 / 9.0]);
        assert_eq!(evenly(0, 2), 0.0);
    }
}
