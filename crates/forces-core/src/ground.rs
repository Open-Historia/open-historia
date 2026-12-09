/*! Open Historia — forces core: ground painted into the tree, a band along the way troops went © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of the part of src/runtime/forces/ground.js that changes the tree when ground is
// taken: a band as the flat world has it (bandOf, lieOf), a band painted leaf by leaf (paint,
// paintBand), the specks a day's bands left shut in (closeSpecks), a claim (claim) and the
// evening's joining (tick).
//
// Who holds what is told in numbers, never names. A country or group is a whole number the
// caller gives it (its `owner`, 0 for nobody), and the two questions the JavaScript asks of
// names are asked of those numbers: whether two are the same holder, and whether a painter may
// take another's ground (`takes`, a list of yes and no by owner, given with the claim). So no
// text crosses into the core, and nothing here depends on how a language compares letters.
//
// What the JavaScript keeps beside the tree for its own readers (the days kept for the map,
// the ways carts go, which squares are quiet) is not here yet: a claim tells the caller which
// regions it changed and which leaves it painted, and those stay the caller's to note
// (docs/forces-rust-core.md, the seam).

use crate::bintree::{FRONT_DEPTH, MIXED, ROOTS, SEA, Tree, World};
use crate::globe::{Measure, home_lng};
use crate::num::{max, max3, min, min3, sqrt};
use crate::project::{X_TURN, km_per_unit_on, to_x, to_y};
use std::collections::{HashMap, HashSet};

// ---- a band as the flat world has it ---------------------------------------------------------------------------------

#[inline]
fn off_stretch(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let ex = bx - ax;
    let ey = by - ay;
    let length = ex * ex + ey * ey;
    let mut share = if length > 0.0 { ((px - ax) * ex + (py - ay) * ey) / length } else { 0.0 };
    if share < 0.0 {
        share = 0.0;
    } else if share > 1.0 {
        share = 1.0;
    }
    let dx = px - (ax + ex * share);
    let dy = py - (ay + ey * share);
    sqrt(dx * dx + dy * dy)
}

#[inline(always)]
fn turn_of(ax: f64, ay: f64, bx: f64, by: f64, px: f64, py: f64) -> f64 {
    (bx - ax) * (py - ay) - (by - ay) * (px - ax)
}

#[inline]
fn crosses(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, dx: f64, dy: f64) -> bool {
    let d1 = turn_of(cx, cy, dx, dy, ax, ay);
    let d2 = turn_of(cx, cy, dx, dy, bx, by);
    let d3 = turn_of(ax, ay, bx, by, cx, cy);
    let d4 = turn_of(ax, ay, bx, by, dx, dy);
    ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0))
}

/// A band: the way it covers and its breadth, in kilometres east and north of its first end as the map measures them
/// where it lies; its box in units (ground.js bandOf). `shift` moves it a turn of the world.
pub struct Band {
    pub x0: f64,
    pub y0: f64,
    pub sx: f64,
    pub sy: f64,
    pub ex: f64,
    pub ey: f64,
    pub length: f64,
    pub point: bool,
    pub r: f64,
    pub west: f64,
    pub east: f64,
    pub south: f64,
    pub north: f64,
}

impl Band {
    pub fn new(from: [f64; 2], to: [f64; 2], km: f64, measure: &Measure, shift: f64) -> Band {
        let lng0 = from[0];
        let lat0 = from[1];
        let lng1 = lng0 + home_lng(to[0] - lng0);
        let lat1 = to[1];
        let [sx, sy] = km_per_unit_on(measure, (lat0 + lat1) / 2.0);
        let x0 = to_x(home_lng(lng0)) + shift;
        let y0 = to_y(lat0);
        let ex = (to_x(lng1) - to_x(lng0)) * sx;
        let ey = (to_y(lat1) - y0) * sy;
        Band {
            x0,
            y0,
            sx,
            sy,
            ex,
            ey,
            length: ex * ex + ey * ey,
            point: ex == 0.0 && ey == 0.0,
            r: km,
            west: x0 + (min(0.0, ex) - km) / sx,
            east: x0 + (max(0.0, ex) + km) / sx,
            south: y0 + (min(0.0, ey) - km) / sy,
            north: y0 + (max(0.0, ey) + km) / sy,
        }
    }

    /// How far a place (kilometres from the band's first end) is from the way the band covers (ground.js offCore).
    #[inline]
    fn off_core(&self, px: f64, py: f64) -> f64 {
        if self.point {
            return sqrt(px * px + py * py);
        }
        let (ex, ey, length) = (self.ex, self.ey, self.length);
        let mut share = if length > 0.0 { (px * ex + py * ey) / length } else { 0.0 };
        if share < 0.0 {
            share = 0.0;
        } else if share > 1.0 {
            share = 1.0;
        }
        let dx = px - ex * share;
        let dy = py - ey * share;
        sqrt(dx * dx + dy * dy)
    }

    /// How a triangle (its corners in units) lies to the band: 0 apart, 1 partly under it, 2 wholly under it.
    pub fn lie_of(&self, v: &[f64; 6]) -> u8 {
        let r = self.r;
        let mut km = [0.0f64; 6];
        let mut at = 0;
        while at < 6 {
            km[at] = (v[at] - self.x0) * self.sx;
            km[at + 1] = (v[at + 1] - self.y0) * self.sy;
            at += 2;
        }
        let d0 = self.off_core(km[0], km[1]);
        let d1 = self.off_core(km[2], km[3]);
        let d2 = self.off_core(km[4], km[5]);
        if d0 <= r && d1 <= r && d2 <= r {
            return 2;
        }
        if d0 <= r || d1 <= r || d2 <= r {
            return 1;
        }
        let ends = if self.point { 1 } else { 2 };
        for at in 0..ends {
            let px = if at == 0 { 0.0 } else { self.ex };
            let py = if at == 0 { 0.0 } else { self.ey };
            let one = turn_of(km[0], km[1], km[2], km[3], px, py);
            let two = turn_of(km[2], km[3], km[4], km[5], px, py);
            let three = turn_of(km[4], km[5], km[0], km[1], px, py);
            if (one >= 0.0 && two >= 0.0 && three >= 0.0) || (one <= 0.0 && two <= 0.0 && three <= 0.0) {
                return 1;
            }
            let mut edge = 0;
            while edge < 6 {
                if off_stretch(px, py, km[edge], km[edge + 1], km[(edge + 2) % 6], km[(edge + 3) % 6]) <= r {
                    return 1;
                }
                edge += 2;
            }
        }
        if ends == 2 {
            let mut edge = 0;
            while edge < 6 {
                if crosses(0.0, 0.0, self.ex, self.ey, km[edge], km[edge + 1], km[(edge + 2) % 6], km[(edge + 3) % 6]) {
                    return 1;
                }
                edge += 2;
            }
        }
        0
    }

    #[inline]
    fn middle_under(&self, v: &[f64; 6]) -> bool {
        self.off_core((((v[0] + v[2] + v[4]) / 3.0) - self.x0) * self.sx, (((v[1] + v[3] + v[5]) / 3.0) - self.y0) * self.sy) <= self.r
    }
}

// ---- the ground ------------------------------------------------------------------------------------------------------

/// A list kept in the order things were first added to it, each once (what the JavaScript keeps a Set for where it
/// goes through it).
#[derive(Clone, Default)]
pub struct Ordered {
    pub list: Vec<i32>,
    has: HashSet<i32>,
}

impl Ordered {
    #[inline]
    pub fn add(&mut self, value: i32) {
        if self.has.insert(value) {
            self.list.push(value);
        }
    }

    pub fn clear(&mut self) {
        self.list.clear();
        self.has.clear();
    }
}

/// A set of leaves' ground of regions, (leaf, region) pairs, kept by leaf, each marked with the round it was kept in
/// (ground.js pairMarks): `begin` starts a round, empty. Made once and used round after round.
#[derive(Clone, Default)]
pub struct PairMarks {
    marked: Vec<u32>,
    first: Vec<u16>,
    more: HashMap<i32, Vec<u16>>,
    round: u32,
}

impl PairMarks {
    pub fn begin(&mut self, size: usize) {
        if self.marked.len() < size {
            self.marked.resize(size, 0);
            self.first.resize(size, 0);
        }
        self.round = self.round.wrapping_add(1);
        if self.round == 0 {
            self.marked.fill(0);
            self.round = 1;
        }
        if !self.more.is_empty() {
            self.more.clear();
        }
    }

    #[inline]
    pub fn has(&self, n: i32, region: u16) -> bool {
        let at = n as usize;
        if self.marked[at] != self.round {
            return false;
        }
        if self.first[at] == region {
            return true;
        }
        self.more.get(&n).is_some_and(|others| others.contains(&region))
    }

    #[inline]
    pub fn add(&mut self, n: i32, region: u16) {
        let at = n as usize;
        if self.marked[at] != self.round {
            self.marked[at] = self.round;
            self.first[at] = region;
            return;
        }
        if self.first[at] == region {
            return;
        }
        let others = self.more.entry(n).or_default();
        if !others.contains(&region) {
            others.push(region);
        }
    }
}

/// Small ground shut in (speck_from): no more leaves than this, and none coarser than this many halvings above the
/// depth fronts are painted to.
const SPECK_LEAVES_MOST: usize = 64;
const SPECK_DEPTH_UNDER: u8 = 4;

/// What a claim wants: who paints, where he may, and whose ground he may take.
struct Want<'a> {
    owner: u32,
    code: u16,
    allowed: &'a [i32],
    takes: Option<&'a [u8]>,
}

#[derive(Clone)]
pub struct Ground {
    pub tree: Tree,
    /// Of each hold of the tree, the owner it stands for (0: the region's holder in the records).
    pub names: Vec<u32>,
    codes: HashMap<u32, u16>,
    /// Of each region, its holder in the records (0 for none).
    pub base: Vec<u32>,
    pub pending: Ordered,
    /// Of each painter, the leaves his bands lay partly under today and did not take.
    edges: HashMap<u16, HashSet<i32>>,
    /// The leaves painted today, each with its painter: [leaf, hold, ...].
    pub today_laid: Vec<i32>,
    pub clock: u32,
    pub trial: bool,
    paint_depth: u8,
    /// What the last claim painted, and the regions it changed (in the order it changed them).
    pub painted: Vec<i32>,
    pub changed: Vec<i32>,
    regions_a: Vec<u16>,
    regions_b: Vec<u16>,
    stack: Vec<i32>,
    speck_seen: PairMarks,
    speck: Vec<(i32, u16)>,
}

impl Ground {
    /// `base`: who holds each region in the records. `trial`: a copy of the war trying a plan, painted four halvings
    /// coarser and joined never.
    pub fn new(world: &mut World, base: Vec<u32>, trial: bool) -> Ground {
        Ground {
            tree: world.base_tree(),
            names: vec![0],
            codes: HashMap::new(),
            base,
            pending: Ordered::default(),
            edges: HashMap::new(),
            today_laid: Vec::new(),
            clock: 0,
            trial,
            paint_depth: if trial { FRONT_DEPTH - 4 } else { FRONT_DEPTH },
            painted: Vec::new(),
            changed: Vec::new(),
            regions_a: Vec::new(),
            regions_b: Vec::new(),
            stack: Vec::new(),
            speck_seen: PairMarks::default(),
            speck: Vec::new(),
        }
    }

    /// The hold an owner's ground is kept under, made the first time he holds any.
    pub fn code_for(&mut self, owner: u32) -> u16 {
        if let Some(code) = self.codes.get(&owner) {
            return *code;
        }
        let code = self.names.len();
        assert!(code < SEA as usize, "The ground keeps no more holders.");
        self.names.push(owner);
        self.codes.insert(owner, code as u16);
        code as u16
    }

    #[inline]
    fn base_of(&self, region: u16) -> u32 {
        if region == SEA { 0 } else { self.base.get(region as usize).copied().unwrap_or(0) }
    }

    /// Who holds a leaf's ground of a region.
    #[inline]
    pub fn owner_in(&self, n: i32, region: u16) -> u32 {
        let hold = self.tree.hold_in(n, region);
        if hold != 0 { self.names[hold as usize] } else { self.base_of(region) }
    }

    #[inline]
    fn hold_for(&self, region: u16, code: u16) -> u16 {
        if code != 0 && self.names[code as usize] == self.base_of(region) { 0 } else { code }
    }

    fn regions_of(&mut self, world: &mut World, n: i32, out: &mut Vec<u16>) {
        if self.tree.flag[n as usize] & MIXED != 0 {
            self.tree.regions_in(world, n, out);
        } else {
            out.clear();
            let reg = self.tree.reg[n as usize];
            if reg != SEA {
                out.push(reg);
            }
        }
    }

    fn reaches_into(&mut self, world: &mut World, n: i32, region: u16) -> bool {
        if self.tree.reg[n as usize] == region {
            return true;
        }
        if self.tree.flag[n as usize] & MIXED == 0 || (self.tree.uncut(n) && self.tree.cut.get(region as usize).copied().unwrap_or(false)) {
            return false;
        }
        let mut regions = std::mem::take(&mut self.regions_b);
        self.tree.regions_in(world, n, &mut regions);
        let found = regions.contains(&region);
        self.regions_b = regions;
        found
    }

    fn give(&mut self, world: &mut World, n: i32, region: u16, hold: u16) -> bool {
        if self.tree.hold_in(n, region) == hold {
            return false;
        }
        self.tree.set_hold_in(world, n, region, hold);
        self.pending.add(self.tree.up[n as usize]);
        true
    }

    /// What a leaf's ground of a region takes under a claim, by the hold it has: its new hold, or -1 for none.
    #[inline]
    fn want_of(&self, want: &Want, region: u16, held: u16) -> i32 {
        if region == SEA || !want.allowed.contains(&(region as i32)) {
            return -1;
        }
        let hold = self.hold_for(region, want.code);
        if hold == held {
            return -1;
        }
        let now = if held != 0 { self.names[held as usize] } else { self.base_of(region) };
        if now == want.owner {
            return hold as i32;
        }
        if let Some(takes) = want.takes {
            if now != 0 && takes.get(now as usize).copied().unwrap_or(0) == 0 {
                return -1;
            }
        }
        hold as i32
    }

    #[inline]
    fn want(&self, want: &Want, n: i32, region: u16) -> i32 {
        if region == SEA || !want.allowed.contains(&(region as i32)) {
            return -1;
        }
        self.want_of(want, region, self.tree.hold_in(n, region))
    }

    #[inline]
    fn is_mine(&self, want: &Want, n: i32, region: u16) -> bool {
        region != SEA && self.owner_in(n, region) == want.owner
    }

    fn paint(&mut self, world: &mut World, band: &Band, want: &Want) {
        let mut stack = std::mem::take(&mut self.stack);
        stack.clear();
        let top = self.tree.node_holding(band.west, band.south, band.east, band.north);
        if top >= 0 {
            stack.push(top);
        } else {
            stack.extend((0..ROOTS as i32).rev());
        }
        let mut regions = std::mem::take(&mut self.regions_a);
        while let Some(n) = stack.pop() {
            let at = n as usize;
            let v = self.tree.corners_of(n);
            if max3(v[0], v[2], v[4]) < band.west || min3(v[0], v[2], v[4]) > band.east || max3(v[1], v[3], v[5]) < band.south || min3(v[1], v[3], v[5]) > band.north {
                continue;
            }
            let lie = band.lie_of(&v);
            if lie == 0 {
                continue;
            }
            let kid = self.tree.kid[at];
            if kid >= 0 {
                stack.push(kid + 1);
                stack.push(kid);
                continue;
            }
            if self.tree.reg[at] == SEA && self.tree.flag[at] & MIXED == 0 {
                continue;
            }
            if self.tree.uncut(n) {
                continue;
            }
            self.regions_of(world, n, &mut regions);
            if lie == 1 && self.tree.depth[at] < self.paint_depth {
                if !regions.iter().any(|region| self.want(want, n, *region) >= 0) {
                    continue;
                }
                self.tree.split_log.clear();
                self.tree.split(world, n, true);
                for at in 0..self.tree.split_log.len() {
                    self.pending.add(self.tree.split_log[at]);
                }
                let kid = self.tree.kid[at];
                stack.push(kid + 1);
                stack.push(kid);
                continue;
            }
            if lie == 1 && !band.middle_under(&v) {
                if regions.iter().any(|region| self.want(want, n, *region) >= 0) {
                    self.edges.entry(want.code).or_default().insert(n);
                }
                continue;
            }
            let mut any = false;
            for region in &regions {
                let hold = self.want(want, n, *region);
                if hold < 0 || !self.give(world, n, *region, hold as u16) {
                    continue;
                }
                if !self.changed.contains(&(*region as i32)) {
                    self.changed.push(*region as i32);
                }
                any = true;
            }
            if any {
                self.painted.push(n);
            }
        }
        self.regions_a = regions;
        self.stack = stack;
    }

    fn on_edge(&self, code: u16, n: i32) -> bool {
        let Some(edge) = self.edges.get(&code) else { return false };
        let mut k = n;
        while k >= 0 {
            if edge.contains(&k) {
                return true;
            }
            k = self.tree.up[k as usize];
        }
        false
    }

    /// The small ground shut in round a leaf's ground of a region (ground.js speckFrom): it runs on over a region's
    /// border into ground of the next region that is as much his to take. `takes(ground, n, region)`: whether the
    /// leaf's ground of the region is his to take; `mine` whether it is his; `edge` whether it lay under a band's edge
    /// today (None: not asked). Fills `self.speck`; returns (shut, edged).
    fn speck_from<T, M, E>(&mut self, world: &mut World, first: i32, region: u16, takes: T, mine: M, edge: Option<E>) -> (bool, bool)
    where
        T: Fn(&Ground, i32, u16) -> bool,
        M: Fn(&Ground, i32, u16) -> bool,
        E: Fn(&Ground, i32) -> bool,
    {
        let least = self.paint_depth - SPECK_DEPTH_UNDER;
        let mut speck = std::mem::take(&mut self.speck);
        speck.clear();
        speck.push((first, region));
        let mut seen = std::mem::take(&mut self.speck_seen);
        seen.begin(self.tree.kid.len());
        seen.add(first, region);
        let mut shut = true;
        let mut edged = match &edge {
            Some(test) => test(self, first),
            None => false,
        };
        let mut others: Vec<u16> = Vec::new();
        let mut at = 0;
        while at < speck.len() && shut {
            let (n, here) = speck[at];
            let mut across = 0;
            while across < 3 && shut {
                let next = self.tree.nb[n as usize * 3 + across];
                across += 1;
                let join = |ground: &Ground, seen: &mut PairMarks, speck: &mut Vec<(i32, u16)>, shut: &mut bool, edged: &mut bool, at: u16| {
                    if seen.has(next, at) || mine(ground, next, at) {
                        return;
                    }
                    let small = ground.tree.kid[next as usize] < 0 && ground.tree.depth[next as usize] >= least && speck.len() < SPECK_LEAVES_MOST;
                    if !takes(ground, next, at) || !small {
                        *shut = false;
                        return;
                    }
                    seen.add(next, at);
                    speck.push((next, at));
                    if !edge.as_ref().is_some_and(|test| test(ground, next)) {
                        *edged = false;
                    }
                };
                if next < 0 {
                    shut = false;
                } else if self.reaches_into(world, next, here) {
                    join(self, &mut seen, &mut speck, &mut shut, &mut edged, here);
                } else {
                    // (The sea beside it: it is the coast, open.)
                    self.regions_of(world, next, &mut others);
                    if others.is_empty() {
                        shut = false;
                    }
                    for other in &others {
                        if shut {
                            join(self, &mut seen, &mut speck, &mut shut, &mut edged, *other);
                        }
                    }
                }
            }
            at += 1;
        }
        self.speck = speck;
        self.speck_seen = seen;
        (shut, edged)
    }

    /// Specks: ground a painter may take that the day's bands left shut in by his own ground on every side, every
    /// leaf of it partly under the edge of one of them, is his. Looked for beside the leaves just painted.
    fn close_specks(&mut self, world: &mut World, want: &Want) {
        let mut tried: HashSet<i32> = HashSet::new();
        let mut regions: Vec<u16> = Vec::new();
        let code = want.code;
        let on_edge = |ground: &Ground, n: i32| ground.on_edge(code, n);
        for index in 0..self.painted.len() {
            let n = self.painted[index];
            if self.tree.kid[n as usize] >= 0 {
                continue;
            }
            for side in 0..3 {
                let first = self.tree.nb[n as usize * 3 + side];
                if first < 0 || tried.contains(&first) || !self.on_edge(code, first) {
                    continue;
                }
                self.regions_of(world, first, &mut regions);
                for at in 0..regions.len() {
                    let region = regions[at];
                    if self.want(want, first, region) < 0 {
                        continue;
                    }
                    let (shut, edged) = self.speck_from(world, first, region, |ground, leaf, at| ground.want(want, leaf, at) >= 0, |ground, leaf, at| ground.is_mine(want, leaf, at), Some(on_edge));
                    for entry in &self.speck {
                        tried.insert(entry.0);
                    }
                    if !shut || !edged {
                        continue;
                    }
                    for k in 0..self.speck.len() {
                        let (leaf, at) = self.speck[k];
                        let hold = self.want(want, leaf, at);
                        if hold >= 0 && self.give(world, leaf, at, hold as u16) && !self.changed.contains(&(at as i32)) {
                            self.changed.push(at as i32);
                        }
                    }
                }
            }
        }
    }

    /// A band taken: from one place to another (with `more`, the shape those corners make), so many kilometres to
    /// each side, in the regions given; with `takes`, only of those owners it says yes to (a yes or no by owner).
    /// `painted` and `changed` say what it did.
    pub fn claim(&mut self, world: &mut World, owner: u32, from: [f64; 2], to: [f64; 2], breadth: f64, regions: &[i32], takes: Option<&[u8]>) {
        self.painted.clear();
        self.changed.clear();
        if owner == 0 || !(breadth > 0.0) {
            return;
        }
        let code = self.code_for(owner);
        let mut allowed: Vec<i32> = Vec::with_capacity(regions.len());
        for region in regions {
            if !allowed.contains(region) {
                allowed.push(*region);
            }
        }
        if allowed.is_empty() {
            return;
        }
        for region in &allowed {
            self.tree.cut_region(world, *region);
        }
        let want = Want { owner, code, allowed: &allowed, takes };
        let measure = world.places.measure.clone();
        let band = Band::new(from, to, breadth, &measure, 0.0);
        self.paint(world, &band, &want);
        if band.west < 0.0 {
            self.paint(world, &Band::new(from, to, breadth, &measure, X_TURN), &want);
        }
        if band.east > X_TURN {
            self.paint(world, &Band::new(from, to, breadth, &measure, -X_TURN), &want);
        }
        for at in 0..self.painted.len() {
            self.today_laid.push(self.painted[at]);
            self.today_laid.push(code as i32);
        }
        if !self.painted.is_empty() {
            self.close_specks(world, &want);
        }
    }

    /// The evening: halves alike joined again, and the day turns. Returns how many were joined.
    pub fn tick(&mut self, world: &mut World) -> usize {
        let joined = if self.trial { 0 } else { self.tree.merge_all(world, &self.pending.list) };
        self.pending.clear();
        self.edges.clear();
        self.today_laid.clear();
        self.clock += 1;
        joined
    }

    /// The leaf a place lies in.
    #[inline]
    pub fn leaf_at(&self, lng: f64, lat: f64) -> i32 {
        self.tree.locate(to_x(home_lng(lng)), to_y(lat))
    }

    /// Who holds a place (0: nobody, the sea).
    pub fn holder_at(&self, world: &mut World, lng: f64, lat: f64) -> u32 {
        let region = world.places.region_at(lng, lat);
        if region < 0 {
            return 0;
        }
        let region = region as u16;
        if !self.tree.any_painted(region) {
            return self.base_of(region);
        }
        let n = self.leaf_at(lng, lat);
        if n < 0 {
            return self.base_of(region);
        }
        self.owner_in(n, region)
    }
}
