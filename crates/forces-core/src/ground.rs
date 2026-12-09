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
use crate::quiet::Quiet;
use crate::rules::Rules;
use crate::globe::{Measure, home_lng};
use crate::num::{floor, max, max3, min, min3, round, sqrt};
use crate::project::{X_TURN, km_per_unit_on, to_lat, to_lng, to_x, to_y};
use crate::fast::{HashMap, HashSet};
use std::cell::Cell;

// ---- a band as the flat world has it ---------------------------------------------------------------------------------

#[inline]
pub(crate) fn off_stretch(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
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
pub(crate) fn turn_of(ax: f64, ay: f64, bx: f64, by: f64, px: f64, py: f64) -> f64 {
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

/// What a leaf's ground of a region takes under a claim, by the hold it has (ground.js wantOf): its new hold, or -1.
#[inline]
fn want_fresh(names: &[u32], base: &[u32], want: &Want, region: u16, held: u16) -> i32 {
    if region == SEA || !want.allowed.contains(&(region as i32)) {
        return -1;
    }
    let base_of = base.get(region as usize).copied().unwrap_or(0);
    let hold = if want.code != 0 && names[want.code as usize] == base_of { 0 } else { want.code };
    if hold == held {
        return -1;
    }
    let now = if held != 0 { names[held as usize] } else { base_of };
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
    /// Of each node, how many painters' edges hold it (0, or past the end, where none does): on_edge asks a painter's
    /// edges only of the nodes some edge holds.
    edged: Vec<u16>,
    /// What close_specks has found of whether a node lies under an edge of its painter's today (its round · 2, and 1
    /// where it does): nothing it does changes the tree's shape or the edges, so a node's answer holds for its round.
    edge_kept: Vec<Cell<u32>>,
    edge_round: u32,
    /// The leaves painted today, each with its painter: [leaf, hold, ...].
    pub today_laid: Vec<i32>,
    pub clock: u32,
    pub trial: bool,
    pub(crate) paint_depth: u8,
    /// What the last claim painted, and the regions it changed (in the order it changed them).
    pub painted: Vec<i32>,
    pub changed: Vec<i32>,
    regions_a: Vec<u16>,
    regions_b: Vec<u16>,
    stack: Vec<i32>,
    speck_seen: PairMarks,
    speck: Vec<(i32, u16)>,
    /// Quiet ground: the squares of the world read, and kept until a leaf of them changes hands (quiet.rs).
    pub quiet: Quiet,
    /// Of each region whose ground is told each evening, its painted ground as the evening before left it.
    pub evening: HashMap<u16, Painted>,
    /// How many times a leaf was given another holder: what a copy of the tree made earlier is told by (snapshot).
    pub gave: u32,
    last_leaf: i32,
    /// Of each region, what was painted there when, and by whom (ground.js laidSince): each entry the clock it was
    /// painted at (the door's: ground.js s.clock) and the owners who painted, in the order they first did that day.
    pub laid: HashMap<u16, Vec<(u32, Vec<u32>)>>,
    /// The ways painted along (note_way), each region's in the order noted, and the regions whose ways changed since
    /// the run's supply was last told them (ways_changed).
    pub ways: HashMap<u16, Ways>,
    pub ways_dirty: HashSet<u16>,
}

/// Of the ways painted along, a place is kept for every square this many kilometres across, of each owner (supply.rs:
/// carts go the way troops went).
pub const WAY_KM: f64 = 5.0;

/// A region's ways painted along: each place kept, [its square across, its square up, its owner, lng, lat], in the
/// order noted, and the squares (with owners) it has one in.
#[derive(Default, Clone)]
pub struct Ways {
    pub list: Vec<(i64, i64, u32, f64, f64)>,
    keys: HashSet<(i64, i64, u32)>,
}

impl Ground {
    /// `base`: who holds each region in the records. `trial`: a copy of the war trying a plan, painted four halvings
    /// coarser and joined never.
    pub fn new(world: &mut World, base: Vec<u32>, trial: bool) -> Ground {
        Ground {
            tree: world.base_tree(),
            names: vec![0],
            codes: HashMap::default(),
            base,
            pending: Ordered::default(),
            edges: HashMap::default(),
            edged: Vec::new(),
            edge_kept: Vec::new(),
            edge_round: 0,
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
            quiet: Quiet::default(),
            evening: HashMap::default(),
            gave: 0,
            last_leaf: -1,
            laid: HashMap::default(),
            ways: HashMap::default(),
            ways_dirty: HashSet::default(),
        }
    }

    /// A ground on this one's tree alone, copied in the core's memory: what a ground written out and read back tree only
    /// would be (ffi.rs fc_ground_read), without the bytes between (a copy of a war trying a plan, made on the war's
    /// tree as it stood: ground.js snapshot).
    pub fn copy_tree(&self) -> Ground {
        Ground::of_tree(self.tree.copied(), self.names.clone(), self.base.clone(), self.trial)
    }

    /// A ground on a tree given whole (a copy of a war made on another's tree, or one read back): `names` its holds'
    /// owners.
    pub fn of_tree(tree: Tree, names: Vec<u32>, base: Vec<u32>, trial: bool) -> Ground {
        let mut codes = HashMap::default();
        for (code, owner) in names.iter().enumerate() {
            if code > 0 {
                codes.insert(*owner, code as u16);
            }
        }
        Ground {
            tree,
            names,
            codes,
            base,
            pending: Ordered::default(),
            edges: HashMap::default(),
            edged: Vec::new(),
            edge_kept: Vec::new(),
            edge_round: 0,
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
            quiet: Quiet::default(),
            evening: HashMap::default(),
            gave: 0,
            last_leaf: -1,
            laid: HashMap::default(),
            ways: HashMap::default(),
            ways_dirty: HashSet::default(),
        }
    }

    /// How deep fronts are painted: four halvings coarser in a copy of the war trying a plan.
    pub fn set_paint_depth(&mut self) {
        self.paint_depth = if self.trial { FRONT_DEPTH - 4 } else { FRONT_DEPTH };
    }

    /// A leaf's ground of a region given a hold, and the evening told (ground.js give): whether it changed.
    pub fn give_leaf(&mut self, world: &mut World, n: i32, region: u16, hold: u16) -> bool {
        self.give(world, n, region, hold)
    }

    /// A leaf halved, its halves waiting to be joined again in the evening.
    pub fn split_pending(&mut self, world: &mut World, n: i32) {
        self.tree.split_log.clear();
        self.tree.split(world, n, true);
        for at in 0..self.tree.split_log.len() {
            self.pending.add(self.tree.split_log[at]);
        }
    }

    /// The node a code names, made where the tree is coarser there, its halvings waiting to be joined.
    pub fn ensure_pending(&mut self, world: &mut World, code: f64, depth: u8) -> i32 {
        self.tree.split_log.clear();
        let n = self.tree.ensure(world, code, depth, true);
        for at in 0..self.tree.split_log.len() {
            self.pending.add(self.tree.split_log[at]);
        }
        n
    }

    /// A region's holder in the records, as the records now have it.
    pub fn set_base(&mut self, region: usize, owner: u32) {
        if region < self.base.len() {
            self.base[region] = owner;
        }
    }

    /// A region's leaves cut as the map's borders ask, before its ground is first painted or written (ground.js
    /// ready): the squares over it are read again.
    pub fn ready(&mut self, world: &mut World, region: i32) {
        if region >= 0 && region != SEA as i32 && (region as usize) < self.tree.cut.len() && !self.tree.cut[region as usize] {
            self.quiet.mark_region(world, region as usize);
        }
        self.tree.cut_region(world, region);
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
    pub(crate) fn base_of(&self, region: u16) -> u32 {
        if region == SEA { 0 } else { self.base.get(region as usize).copied().unwrap_or(0) }
    }

    /// Who holds a leaf's ground of a region.
    #[inline]
    pub fn owner_in(&self, n: i32, region: u16) -> u32 {
        let hold = self.tree.hold_in(n, region);
        if hold != 0 { self.names[hold as usize] } else { self.base_of(region) }
    }

    #[inline]
    pub fn hold_for(&self, region: u16, code: u16) -> u16 {
        if code != 0 && self.names[code as usize] == self.base_of(region) { 0 } else { code }
    }

    pub(crate) fn regions_of(&mut self, world: &mut World, n: i32, out: &mut Vec<u16>) {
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

    pub(crate) fn reaches_into(&mut self, world: &mut World, n: i32, region: u16) -> bool {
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

    pub(crate) fn give(&mut self, world: &mut World, n: i32, region: u16, hold: u16) -> bool {
        if self.tree.hold_in(n, region) == hold {
            return false;
        }
        self.tree.set_hold_in(world, n, region, hold);
        self.gave = self.gave.wrapping_add(1);
        self.pending.add(self.tree.up[n as usize]);
        self.quiet.mark_moved(&self.tree, n);
        true
    }

    /// What a leaf's ground of a region takes under a claim, by the hold it has: its new hold, or -1 for none.
    #[inline]
    fn want_of(&self, want: &Want, region: u16, held: u16) -> i32 {
        want_fresh(&self.names, &self.base, want, region, held)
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
                    self.note_edge(want.code, n);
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

    /// A leaf a painter's band lay partly under today and did not take.
    fn note_edge(&mut self, code: u16, n: i32) {
        if self.edges.entry(code).or_default().insert(n) {
            let at = n as usize;
            if self.edged.len() <= at {
                self.edged.resize(at + 1, 0);
            }
            self.edged[at] += 1;
        }
    }

    /// Whether a node or one above it lay under an edge of a painter's band today (what on_edge_kept keeps; the tests').
    #[cfg(test)]
    fn on_edge(&self, code: u16, n: i32) -> bool {
        let Some(edge) = self.edges.get(&code) else { return false };
        let mut k = n;
        while k >= 0 {
            if self.edged.get(k as usize).is_some_and(|count| *count > 0) && edge.contains(&k) {
                return true;
            }
            k = self.tree.up[k as usize];
        }
        false
    }

    /// A new round of on_edge_kept: what it kept before is forgotten.
    fn edge_round_begin(&mut self) {
        if self.edge_kept.len() < self.tree.size {
            self.edge_kept.resize(self.tree.size, Cell::new(0));
        }
        self.edge_round += 1;
        if self.edge_round >= 1 << 31 {
            for kept in &self.edge_kept {
                kept.set(0);
            }
            self.edge_round = 1;
        }
    }

    /// on_edge, its answers kept for the round (edge_round_begin) for each node its walk to the root went past: a node
    /// past which one under an edge was found is under it too; one past which none was found, short of a node whose
    /// answer was kept, has that node's answer.
    fn on_edge_kept(&self, code: u16, n: i32) -> bool {
        let Some(edge) = self.edges.get(&code) else { return false };
        let round = self.edge_round << 1;
        let mut k = n;
        let mut found = false;
        while k >= 0 {
            let kept = self.edge_kept[k as usize].get();
            if kept & !1 == round {
                found = kept & 1 == 1;
                break;
            }
            if self.edged.get(k as usize).is_some_and(|count| *count > 0) && edge.contains(&k) {
                found = true;
                break;
            }
            k = self.tree.up[k as usize];
        }
        let mut j = n;
        while j != k {
            self.edge_kept[j as usize].set(round | found as u32);
            j = self.tree.up[j as usize];
        }
        found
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
        let mut tried: HashSet<i32> = HashSet::default();
        let mut regions: Vec<u16> = Vec::new();
        let code = want.code;
        self.edge_round_begin();
        let on_edge = |ground: &Ground, n: i32| ground.on_edge_kept(code, n);
        for index in 0..self.painted.len() {
            let n = self.painted[index];
            if self.tree.kid[n as usize] >= 0 {
                continue;
            }
            for side in 0..3 {
                let first = self.tree.nb[n as usize * 3 + side];
                if first < 0 || tried.contains(&first) || !self.on_edge_kept(code, first) {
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
            self.ready(world, *region);
        }
        let want = Want { owner, code, allowed: &allowed, takes };
        let measure = world.places.measure.clone();
        let band = Band::new(from, to, breadth, &measure, 0.0);
        // (Where no leaf of any square under the band has ground it would take, it paints nothing, halves nothing and
        // notes no edge, and the tree is not gone down: quiet ground.)
        let Ground { quiet, tree, names, base, .. } = self;
        if quiet.no_pair(tree, world, band.west, band.south, band.east, band.north, |region, hold| want_fresh(names, base, &want, region, hold) >= 0, true) {
            return;
        }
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
        self.edged.clear();
        self.today_laid.clear();
        self.clock += 1;
        joined
    }

    /// The leaf a place lies in.
    #[inline]
    pub fn leaf_at(&self, lng: f64, lat: f64) -> i32 {
        self.tree.locate(to_x(home_lng(lng)), to_y(lat))
    }

    /// The leaf a place lies in, the one found last looked at first (ground.js leafAt): the same leaf locate finds.
    pub fn leaf_near(&mut self, lng: f64, lat: f64) -> i32 {
        let x = to_x(home_lng(lng));
        let y = to_y(lat);
        let n = self.last_leaf;
        let t = &self.tree;
        if n >= 0 && (n as usize) < t.size && t.kid[n as usize] < 0 {
            let up = t.up[n as usize];
            if up < 0 || t.kid[up as usize] == n || t.kid[up as usize] == n - 1 {
                let near = t.corners_of(n);
                let one = turn_of(near[0], near[1], near[2], near[3], x, y);
                let two = turn_of(near[2], near[3], near[4], near[5], x, y);
                let three = turn_of(near[4], near[5], near[0], near[1], x, y);
                if (one > 0.0 && two > 0.0 && three > 0.0) || (one < 0.0 && two < 0.0 && three < 0.0) {
                    return n;
                }
            }
        }
        self.last_leaf = self.tree.locate_near(x, y);
        self.last_leaf
    }

    /// Who holds a place of a region (ground.js holderAt): its hold there, 0 where it is the region's holder in the
    /// records, -1 where the place lies in no region.
    pub fn hold_at(&mut self, lng: f64, lat: f64, region: i32) -> i32 {
        if region < 0 {
            return -1;
        }
        let region = region as u16;
        if !self.tree.any_painted(region) {
            return 0;
        }
        let n = self.leaf_near(lng, lat);
        if n < 0 {
            return 0;
        }
        self.tree.hold_in(n, region) as i32
    }

    /// Who holds a place (0: nobody, the sea).
    pub fn holder_at(&mut self, world: &mut World, lng: f64, lat: f64) -> u32 {
        let region = world.places.region_at(lng, lat);
        let hold = self.hold_at(lng, lat, region);
        if hold < 0 {
            0
        } else if hold == 0 {
            self.base_of(region as u16)
        } else {
            self.names[hold as usize]
        }
    }

    /// Whether a band may cover any of a region: their boxes meet (ground.js reaches).
    pub fn reaches(world: &World, region: usize, from: [f64; 2], to: [f64; 2], breadth: f64) -> bool {
        let band = Band::new(from, to, breadth, &world.places.measure, 0.0);
        let (first, last) = world.places.shapes_of[region];
        for shape in &world.places.shapes[first as usize..last as usize] {
            for turn in [0.0, -360.0, 360.0] {
                let west = to_x(shape.west + turn);
                let east = to_x(shape.east + turn);
                if band.east < west || band.west > east || band.north < to_y(shape.south) || band.south > to_y(shape.north) {
                    continue;
                }
                return true;
            }
        }
        false
    }

    /// Whether nobody a table says yes to (`wanted`, a 1 or 0 by owner) holds any ground in a box of the map (in
    /// degrees, not across the 180th meridian): false where it is not known (ground.js noneHeld).
    pub fn none_held(&mut self, world: &mut World, west: f64, south: f64, east: f64, north: f64, wanted: &[u8]) -> bool {
        if !(west >= -180.0) || !(east <= 180.0) || !(south >= -90.0) || !(north <= 90.0) {
            return false;
        }
        let Ground { quiet, tree, names, base, .. } = self;
        quiet.no_pair(tree, world, to_x(west), to_y(south), to_x(east), to_y(north), |region, hold| {
            let owner = if hold != 0 { names[hold as usize] } else { base.get(region as usize).copied().unwrap_or(0) };
            owner != 0 && wanted.get(owner as usize).copied().unwrap_or(0) != 0
        }, true)
    }
}

// ---- the ground written out and read back ----------------------------------------------------------------------------

/// Numbers written one after another, little-endian (a checkpoint's bytes).
struct Writer(Vec<u8>);

impl Writer {
    fn u8s(&mut self, values: &[u8]) {
        self.u32(values.len() as u32);
        self.0.extend_from_slice(values);
    }
    fn u16s(&mut self, values: &[u16]) {
        self.u32(values.len() as u32);
        for value in values {
            self.0.extend_from_slice(&value.to_le_bytes());
        }
    }
    fn i32s(&mut self, values: &[i32]) {
        self.u32(values.len() as u32);
        for value in values {
            self.0.extend_from_slice(&value.to_le_bytes());
        }
    }
    fn u32s(&mut self, values: &[u32]) {
        self.u32(values.len() as u32);
        for value in values {
            self.0.extend_from_slice(&value.to_le_bytes());
        }
    }
    fn i64s(&mut self, values: &[i64]) {
        self.u32(values.len() as u32);
        for value in values {
            self.0.extend_from_slice(&value.to_le_bytes());
        }
    }
    fn u32(&mut self, value: u32) {
        self.0.extend_from_slice(&value.to_le_bytes());
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn take(&mut self, length: usize) -> &[u8] {
        let out = &self.bytes[self.at..self.at + length];
        self.at += length;
        out
    }
    fn u32(&mut self) -> u32 {
        u32::from_le_bytes(self.take(4).try_into().unwrap())
    }
    fn u8s(&mut self) -> Vec<u8> {
        let length = self.u32() as usize;
        self.take(length).to_vec()
    }
    fn u16s(&mut self) -> Vec<u16> {
        let length = self.u32() as usize;
        self.take(length * 2).chunks_exact(2).map(|each| u16::from_le_bytes([each[0], each[1]])).collect()
    }
    fn i32s(&mut self) -> Vec<i32> {
        let length = self.u32() as usize;
        self.take(length * 4).chunks_exact(4).map(|each| i32::from_le_bytes(each.try_into().unwrap())).collect()
    }
    fn u32s(&mut self) -> Vec<u32> {
        let length = self.u32() as usize;
        self.take(length * 4).chunks_exact(4).map(|each| u32::from_le_bytes(each.try_into().unwrap())).collect()
    }
    fn i64s(&mut self) -> Vec<i64> {
        let length = self.u32() as usize;
        self.take(length * 8).chunks_exact(8).map(|each| i64::from_le_bytes(each.try_into().unwrap())).collect()
    }
}

const WRITTEN_MARK: u32 = 0x4643_4731;

impl Ground {
    /// Everything the ground holds that a run gone on with needs, as bytes: its tree (array for array, the same node
    /// numbers), its holds' owners, its holders in the records, the nodes waiting to be joined, the day's edges and
    /// laid leaves, its clock. (Quiet ground is not kept: it is read again from the tree as asked.)
    pub fn write(&self) -> Vec<u8> {
        let t = &self.tree;
        let size = t.size;
        let mut w = Writer(Vec::with_capacity(size * 40 + 4096));
        w.u32(WRITTEN_MARK);
        w.u32(size as u32);
        w.i32s(&t.kid[..size]);
        w.i32s(&t.up[..size]);
        w.i32s(&t.nb[..size * 3]);
        w.i32s(&t.ax[..size]);
        w.i32s(&t.ay[..size]);
        w.u8s(&t.dir[..size]);
        w.u8s(&t.depth[..size]);
        w.u16s(&t.reg[..size]);
        w.u16s(&t.hold[..size]);
        w.u8s(&t.flag[..size]);
        w.i32s(&t.free);
        w.i64s(&t.region_cells);
        let mut held: Vec<i64> = Vec::new();
        for (region, each) in t.held.iter().enumerate() {
            for (hold, cells) in each {
                held.extend_from_slice(&[region as i64, *hold as i64, *cells]);
            }
        }
        w.i64s(&held);
        let mut sided: Vec<&i32> = t.side.keys().collect();
        sided.sort_unstable();
        let mut side: Vec<i32> = Vec::new();
        for n in sided {
            side.push(*n);
            side.push(t.side[n].len() as i32);
            for (region, hold) in &t.side[n] {
                side.push(*region as i32);
                side.push(*hold as i32);
            }
        }
        w.i32s(&side);
        w.i32s(&t.sides);
        w.u8s(&t.cut.iter().map(|cut| *cut as u8).collect::<Vec<u8>>());
        w.u32s(&t.stamps);
        w.u32s(&self.names);
        w.u32s(&self.base);
        w.i32s(&self.pending.list);
        let mut codes: Vec<&u16> = self.edges.keys().collect();
        codes.sort_unstable();
        let mut edges: Vec<i32> = Vec::new();
        for code in codes {
            let mut leaves: Vec<i32> = self.edges[code].iter().copied().collect();
            leaves.sort_unstable();
            edges.push(*code as i32);
            edges.push(leaves.len() as i32);
            edges.extend_from_slice(&leaves);
        }
        w.i32s(&edges);
        w.i32s(&self.today_laid);
        w.u32(self.clock);
        w.u32(self.trial as u32);
        let mut regions: Vec<&u16> = self.evening.keys().collect();
        regions.sort_unstable();
        w.u32(regions.len() as u32);
        for region in regions {
            let painted = &self.evening[region];
            w.u32(*region as u32);
            w.u32(painted.codes.len() as u32);
            for code in &painted.codes {
                w.0.extend_from_slice(&code.to_le_bytes());
            }
            w.u8s(&painted.depths);
            w.u16s(&painted.holds);
        }
        let mut regions: Vec<&u16> = self.laid.keys().collect();
        regions.sort_unstable();
        let mut laid: Vec<u32> = Vec::new();
        for region in regions {
            let each = &self.laid[region];
            laid.push(*region as u32);
            laid.push(each.len() as u32);
            for (clock, owners) in each {
                laid.push(*clock);
                laid.push(owners.len() as u32);
                laid.extend_from_slice(owners);
            }
        }
        w.u32s(&laid);
        let mut regions: Vec<&u16> = self.ways.keys().collect();
        regions.sort_unstable();
        let mut ways: Vec<i64> = Vec::new();
        for region in regions {
            let each = &self.ways[region];
            ways.push(*region as i64);
            ways.push(each.list.len() as i64);
            for &(a, b, owner, lng, lat) in &each.list {
                ways.extend_from_slice(&[a, b, owner as i64, lng.to_bits() as i64, lat.to_bits() as i64]);
            }
        }
        w.i64s(&ways);
        w.0
    }

    /// The way a band was laid along, noted (ground.js claimed was): a place every WAY_KM of it, in each region of it the
    /// band was let paint (`allowed`, the first measuring the steps), its square in that region's own kilometres kept
    /// once for each owner. What the run's supply reads of where carts can go (supply.rs ways).
    pub fn note_way(&mut self, world: &mut World, owner: u32, from: [f64; 2], to: [f64; 2], allowed: &[i32]) {
        let Some(&first) = allowed.first() else { return };
        let (kx, ky) = (world.regions.facts[first as usize].kx, world.regions.facts[first as usize].ky);
        let dx = home_lng(to[0] - from[0]);
        let ex = dx * kx;
        let ey = (to[1] - from[1]) * ky;
        let length = sqrt(ex * ex + ey * ey);
        let steps = min(64.0, max(1.0, crate::num::ceil(length / WAY_KM)));
        let mut step = 0.0;
        while step <= steps {
            let lng = from[0] + (dx * step) / steps;
            let lat = from[1] + ((to[1] - from[1]) * step) / steps;
            let region = world.places.region_at(lng, lat);
            if allowed.contains(&region) {
                let record = &world.regions.facts[region as usize];
                let key = (floor((home_lng(lng) * record.kx) / WAY_KM) as i64, floor((lat * record.ky) / WAY_KM) as i64, owner);
                let each = self.ways.entry(region as u16).or_default();
                if each.keys.insert(key) {
                    each.list.push((key.0, key.1, owner, lng, lat));
                    self.ways_dirty.insert(region as u16);
                }
            }
            step += 1.0;
        }
    }

    /// A region's ways forgotten (ground.js drop).
    pub fn ways_drop(&mut self, region: u16) {
        if self.ways.remove(&region).is_some() {
            self.ways_dirty.insert(region);
        }
    }

    /// The ways of each region whose ways changed since this was last asked (`all`: of every region that has any), in
    /// the regions' order: [lng, lat, owner, ...] each, as the run's supply reads them.
    pub fn ways_changed(&mut self, all: bool) -> Vec<(u16, Vec<f64>)> {
        let mut regions: Vec<u16> = if all { self.ways.keys().copied().collect() } else { self.ways_dirty.iter().copied().collect() };
        regions.sort_unstable();
        self.ways_dirty.clear();
        regions
            .into_iter()
            .map(|region| {
                let mut found = Vec::new();
                if let Some(each) = self.ways.get(&region) {
                    for &(_, _, owner, lng, lat) in &each.list {
                        found.extend_from_slice(&[lng, lat, owner as f64]);
                    }
                }
                (region, found)
            })
            .collect()
    }

    /// What was painted in a region today (at the door's `clock`) by an owner, noted (ground.js noteLaid).
    pub fn note_laid(&mut self, region: u16, owner: u32, clock: u32) {
        let each = self.laid.entry(region).or_default();
        if let Some((at, owners)) = each.last_mut()
            && *at == clock
        {
            if !owners.contains(&owner) {
                owners.push(owner);
            }
            return;
        }
        each.push((clock, vec![owner]));
    }

    /// Whether anybody a table says yes to (a 1 or 0 by owner) painted in a region at the clock `since` or after.
    pub fn laid_since(&self, region: u16, since: f64, wanted: &[u8]) -> bool {
        let Some(each) = self.laid.get(&region) else { return false };
        each.iter().any(|(at, owners)| *at as f64 >= since && owners.iter().any(|owner| wanted.get(*owner as usize).copied().unwrap_or(0) == 1))
    }

    /// One holder's painting of a region noted as another's (ground.js handOver).
    pub fn laid_handed(&mut self, region: u16, from: u32, to: u32) {
        let Some(each) = self.laid.get_mut(&region) else { return };
        for (_, owners) in each.iter_mut() {
            let mut kept: Vec<u32> = Vec::with_capacity(owners.len());
            for owner in owners.iter() {
                let now = if *owner == from { to } else { *owner };
                if !kept.contains(&now) {
                    kept.push(now);
                }
            }
            *owners = kept;
        }
    }

    /// A ground read back from what write made, on the map it was made on.
    pub fn read(world: &mut World, bytes: &[u8]) -> Result<Ground, String> {
        let mut r = Reader { bytes, at: 0 };
        if bytes.len() < 8 || r.u32() != WRITTEN_MARK {
            return Err("not a ground the core wrote".into());
        }
        let mut t = Tree::empty(world.count);
        let size = r.u32() as usize;
        t.size = size;
        t.kid = r.i32s();
        t.up = r.i32s();
        t.nb = r.i32s();
        t.ax = r.i32s();
        t.ay = r.i32s();
        t.dir = r.u8s();
        t.depth = r.u8s();
        t.reg = r.u16s();
        t.hold = r.u16s();
        t.flag = r.u8s();
        t.free = r.i32s();
        t.region_cells = r.i64s();
        let held = r.i64s();
        for each in t.held.iter_mut() {
            each.clear();
        }
        for entry in held.chunks_exact(3) {
            t.held[entry[0] as usize].push((entry[1] as u16, entry[2]));
        }
        let side = r.i32s();
        t.side.clear();
        let mut at = 0;
        while at < side.len() {
            let n = side[at];
            let count = side[at + 1] as usize;
            at += 2;
            let mut each = Vec::with_capacity(count);
            for _ in 0..count {
                each.push((side[at] as u16, side[at + 1] as u16));
                at += 2;
            }
            t.side.insert(n, each);
        }
        t.sides = r.i32s();
        t.cut = r.u8s().iter().map(|cut| *cut != 0).collect();
        t.stamps = r.u32s();
        if t.kid.len() != size || t.nb.len() != size * 3 || t.region_cells.len() != world.count {
            return Err("a ground written of another map".into());
        }
        let names = r.u32s();
        let base = r.u32s();
        let pending = r.i32s();
        let edges = r.i32s();
        let today_laid = r.i32s();
        let clock = r.u32();
        let trial = r.u32() != 0;
        let mut ground = Ground::of_tree(t, names, base, trial);
        for n in pending {
            ground.pending.add(n);
        }
        let mut at = 0;
        while at < edges.len() {
            let code = edges[at] as u16;
            let count = edges[at + 1] as usize;
            for &n in &edges[at + 2..at + 2 + count] {
                ground.note_edge(code, n);
            }
            at += 2 + count;
        }
        ground.today_laid = today_laid;
        ground.clock = clock;
        let regions = r.u32();
        for _ in 0..regions {
            let region = r.u32() as u16;
            let count = r.u32() as usize;
            let codes: Vec<f64> = r.take(count * 8).chunks_exact(8).map(|each| f64::from_le_bytes(each.try_into().unwrap())).collect();
            let depths = r.u8s();
            let holds = r.u16s();
            ground.evening.insert(region, Painted { codes, depths, holds });
        }
        let laid = if r.at < bytes.len() { r.u32s() } else { Vec::new() };
        let mut at = 0;
        while at + 1 < laid.len() {
            let region = laid[at] as u16;
            let entries = laid[at + 1] as usize;
            at += 2;
            let mut each = Vec::with_capacity(entries);
            for _ in 0..entries {
                let clock = laid[at];
                let count = laid[at + 1] as usize;
                each.push((clock, laid[at + 2..at + 2 + count].to_vec()));
                at += 2 + count;
            }
            ground.laid.insert(region, each);
        }
        let ways = if r.at < bytes.len() { r.i64s() } else { Vec::new() };
        let mut at = 0;
        while at + 1 < ways.len() {
            let region = ways[at] as u16;
            let entries = ways[at + 1] as usize;
            at += 2;
            let mut each = Ways::default();
            for _ in 0..entries {
                let (a, b, owner) = (ways[at], ways[at + 1], ways[at + 2] as u32);
                each.keys.insert((a, b, owner));
                each.list.push((a, b, owner, f64::from_bits(ways[at + 3] as u64), f64::from_bits(ways[at + 4] as u64)));
                at += 5;
            }
            ground.ways.insert(region, each);
            // (A ground gone on with tells its supply every region's ways: ground.js made them all changed.)
            ground.ways_dirty.insert(region);
        }
        Ok(ground)
    }
}

// ---- who holds what of a region, and the ground shut in ----------------------------------------------------------------

impl Ground {
    /// Every leaf another region's that reaches into a region and has ground of it painted (its side), in the tree's
    /// order (bintree.js forEachSideOf).
    pub fn sides_of(&mut self, world: &mut World, region: u16, out: &mut Vec<i32>) {
        out.clear();
        if self.tree.sides.get(region as usize).copied().unwrap_or(0) <= 0 {
            return;
        }
        let [west, south, east, north] = world.region_box(region as usize);
        let mut leaves = Vec::new();
        self.tree.leaves_in(west, south, east, north, &mut leaves);
        for n in leaves {
            if self.tree.reg[n as usize] != region && self.tree.hold_in(n, region) != 0 {
                out.push(n);
            }
        }
    }

    /// Whether anybody but its holder in the records holds any of a region (ground.js has).
    pub fn has(&mut self, world: &mut World, region: u16) -> bool {
        if !self.tree.any_painted(region) {
            return false;
        }
        let base = self.base_of(region);
        let mut any = self.tree.held[region as usize].iter().any(|(code, _)| self.names[*code as usize] != base);
        if !any && self.tree.sides[region as usize] > 0 {
            let mut sides = Vec::new();
            self.sides_of(world, region, &mut sides);
            any = sides.iter().any(|n| self.owner_in(*n, region) != base);
        }
        any
    }

    /// Who holds a leaf's ground of a region as a number: its hold, or for its region's holder in the records the
    /// region told apart, -1 less it (ground.js shutToday whoIn).
    #[inline]
    fn who_in(&self, n: i32, region: u16) -> i32 {
        let hold = self.tree.hold_in(n, region);
        if hold != 0 { hold as i32 } else { -1 - region as i32 }
    }

    /// The owner a `who` stands for.
    #[inline]
    fn owner_of_who(&self, who: i32) -> u32 {
        if who > 0 { self.names[who as usize] } else { self.base_of((-1 - who) as u16) }
    }

    /// The small ground of anybody's shut in on every side by the ground of one hostile to him, in the regions given
    /// (those changed today and those beside them, in order), as the tree now stands (ground.js shutToday).
    /// Who is hostile to whom: the rules' hostile rows, every owner's told (taking.js narrowReader ready). Returns
    /// [(who shut it in, region, lng, lat), ...]: who as who_in tells it, and the middle of a leaf of it.
    pub fn shut_today(&mut self, world: &mut World, near: &[i32], rules: &Rules) -> Vec<(i32, u16, f64, f64)> {
        let least = self.paint_depth - SPECK_DEPTH_UNDER;
        let mut found = Vec::new();
        let mut tried = PairMarks::default();
        tried.begin(self.tree.kid.len());
        let foe = |one: u32, other: u32| -> bool { rules.hostile(one, other) };
        let mut leaves: Vec<i32> = Vec::new();
        let mut boxed: Vec<i32> = Vec::new();
        let mut regions: Vec<u16> = Vec::new();
        let mut scratch: Vec<i32> = Vec::new();
        for &region in near {
            let region = region as u16;
            if !self.has(world, region) {
                continue;
            }
            leaves.clear();
            let [west, south, east, north] = world.region_box(region as usize);
            // (A leaf of another region with no border through it would be passed over below: such are left out.)
            self.tree.leaves_of_region_in(west, south, east, north, region, &mut boxed);
            for &n in &boxed {
                let at = n as usize;
                let t = &self.tree;
                if t.depth[at] < least {
                    continue;
                }
                if t.flag[at] & MIXED != 0 {
                    if !(t.uncut(n) && t.cut[region as usize]) {
                        t.regions_in_with(world, n, &mut regions, &mut scratch);
                        if regions.contains(&region) {
                            leaves.push(n);
                        }
                    }
                    continue;
                }
                if t.reg[at] != region {
                    continue;
                }
                let hold = t.hold[at];
                let mut alike = true;
                let mut across = 0;
                while across < 3 && alike {
                    let next = t.nb[at * 3 + across];
                    alike = next >= 0 && t.flag[next as usize] & MIXED == 0 && t.reg[next as usize] == region && t.hold[next as usize] == hold;
                    across += 1;
                }
                let who = if hold != 0 { hold as i32 } else { -1 - region as i32 };
                let owner = self.owner_of_who(who);
                if alike && !(owner != 0 && foe(owner, owner)) {
                    continue;
                }
                leaves.push(n);
            }
            for index in 0..leaves.len() {
                let n = leaves[index];
                if tried.has(n, region) {
                    continue;
                }
                let side = self.who_in(n, region);
                let side_owner = self.owner_of_who(side);
                if side_owner == 0 {
                    continue;
                }
                // (Shut in by whom: one hostile to it beside it.)
                let mut by = 0i32;
                let mut by_owner = 0u32;
                let mut across = 0;
                while across < 3 && by_owner == 0 {
                    let next = self.tree.nb[n as usize * 3 + across];
                    across += 1;
                    if next < 0 {
                        continue;
                    }
                    self.regions_of(world, next, &mut regions);
                    for &other in &regions {
                        let who = self.who_in(next, other);
                        let owner = self.owner_of_who(who);
                        if who == side {
                            if !foe(side_owner, side_owner) {
                                continue;
                            }
                        } else if !(owner != 0 && foe(side_owner, owner)) {
                            continue;
                        }
                        by = who;
                        by_owner = owner;
                        break;
                    }
                }
                if by_owner == 0 {
                    continue;
                }
                let may = |ground: &Ground, leaf: i32, at: u16| {
                    let owner = ground.owner_of_who(ground.who_in(leaf, at));
                    owner != 0 && owner != by_owner && foe(by_owner, owner)
                };
                let mine = |ground: &Ground, leaf: i32, at: u16| at != SEA && ground.owner_in(leaf, at) == by_owner;
                let (shut, _) = self.speck_from(world, n, region, may, mine, None::<fn(&Ground, i32) -> bool>);
                for k in 0..self.speck.len() {
                    let (leaf, at) = self.speck[k];
                    tried.add(leaf, at);
                }
                if !shut {
                    continue;
                }
                let v = self.tree.corners_of(n);
                found.push((by, region, to_lng((v[0] + v[2] + v[4]) / 3.0), to_lat((v[1] + v[3] + v[5]) / 3.0)));
            }
        }
        found
    }
}

// ---- the days ----------------------------------------------------------------------------------------------------------

/// A region's painted ground: its leaves' codes and depths and holds, in the tree's order (ground.js paintedOf).
#[derive(Clone, Default)]
pub struct Painted {
    pub codes: Vec<f64>,
    pub depths: Vec<u8>,
    pub holds: Vec<u16>,
}

/// What an evening told of a region (ground.js evening): the leaves whose holder changed since the morning, each
/// whole with its hold now (0: the region's holder in the records), and its painted ground as the morning had it.
pub struct EveningOf {
    pub region: u16,
    pub changed: Vec<(f64, u8, u16)>,
    pub was: Painted,
}

#[inline]
fn cells_f(depth: u8) -> f64 {
    (1u64 << (30 - depth as u32)) as f64
}

impl Ground {
    /// A region's painted ground as it stands: its own leaves' and its side of those across its border.
    pub fn painted_of(&mut self, world: &mut World, region: u16) -> Painted {
        let mut out = Painted::default();
        if !self.tree.any_painted(region) {
            return out;
        }
        let [west, south, east, north] = world.region_box(region as usize);
        let mut leaves = Vec::new();
        let mut codes = Vec::new();
        self.tree.leaves_coded_in(west, south, east, north, &mut leaves, &mut codes);
        for (n, code) in leaves.into_iter().zip(codes) {
            let hold = self.tree.hold_in(n, region);
            if hold == 0 {
                continue;
            }
            out.codes.push(code);
            out.depths.push(self.tree.depth[n as usize]);
            out.holds.push(hold);
        }
        out
    }

    /// A region's painted leaves as a world keeps them (ground.js writeTree): its own leaves', and those of other
    /// regions' leaves holding its ground across its border, each in the tree's order.
    pub fn rows_of(&mut self, world: &mut World, region: u16) -> (Painted, Painted) {
        let mut own = Painted::default();
        let mut side = Painted::default();
        let [west, south, east, north] = world.region_box(region as usize);
        let mut leaves = Vec::new();
        let mut codes = Vec::new();
        self.tree.leaves_coded_in(west, south, east, north, &mut leaves, &mut codes);
        for (n, code) in leaves.into_iter().zip(codes) {
            let hold = self.tree.hold_in(n, region);
            if hold == 0 {
                continue;
            }
            let into = if self.tree.reg[n as usize] == region { &mut own } else { &mut side };
            into.codes.push(code);
            into.depths.push(self.tree.depth[n as usize]);
            into.holds.push(hold);
        }
        (own, side)
    }

    /// The days' first look: each painted region's ground kept as it stands.
    pub fn evening_begin(&mut self, world: &mut World) {
        self.evening.clear();
        for region in 0..self.tree.held.len() {
            if !self.tree.held[region].is_empty() || self.tree.sides[region] > 0 {
                let painted = self.painted_of(world, region as u16);
                self.evening.insert(region as u16, painted);
            }
        }
    }

    /// The node a code names, as deep as the tree is there (no deeper than asked).
    fn node_of(&self, code: f64, depth: u8) -> i32 {
        let top = cells_f(0);
        let mut n = (code / top).floor() as i32;
        let mut pos = code - n as f64 * top;
        let mut at = 0u8;
        while at < depth && self.tree.kid[n as usize] >= 0 {
            let half = cells_f(at) / 2.0;
            if pos >= half {
                pos -= half;
                n = self.tree.kid[n as usize] + 1;
            } else {
                n = self.tree.kid[n as usize];
            }
            at += 1;
        }
        n
    }

    /// The evening (ground.js evening): of each region due (`due`: region, its holder in the records this morning,
    /// and now, in order), the leaves whose holder changed since the morning. Only the regions with a change, or whose
    /// holder in the records changed, are told.
    pub fn evening_of(&mut self, world: &mut World, due: &[(u16, u32, u32)]) -> Vec<EveningOf> {
        let mut out = Vec::new();
        const NONE: u32 = u32::MAX;
        let mut held: Vec<u32> = Vec::with_capacity(4);
        for &(region, was_base, base) in due {
            let was = self.evening.remove(&region).unwrap_or_default();
            let after = self.painted_of(world, region);
            let mut changed: Vec<(f64, u8, u16)> = Vec::new();
            let gap = if base == was_base { was_base } else { NONE };
            let mut pointer = 0usize;
            for at in 0..after.codes.len() {
                let from = after.codes[at];
                let to = from + cells_f(after.depths[at]);
                while pointer > 0 && was.codes[pointer - 1] + cells_f(was.depths[pointer - 1]) > from {
                    pointer -= 1;
                }
                while pointer < was.codes.len() && was.codes[pointer] + cells_f(was.depths[pointer]) <= from {
                    pointer += 1;
                }
                held.clear();
                let mut reach = from;
                let mut index = pointer;
                while index < was.codes.len() && was.codes[index] < to {
                    if was.codes[index] > reach && !held.contains(&gap) {
                        held.push(gap);
                    }
                    let owner = self.names[was.holds[index] as usize];
                    if !held.contains(&owner) {
                        held.push(owner);
                    }
                    reach = was.codes[index] + cells_f(was.depths[index]);
                    index += 1;
                }
                if reach < to && !held.contains(&gap) {
                    held.push(gap);
                }
                let now = self.names[after.holds[at] as usize];
                if held.len() != 1 || held[0] != now {
                    changed.push((from, after.depths[at], after.holds[at]));
                }
            }
            // (Ground painted this morning that is its holder's in the records again: each leaf of it now.)
            if !was.codes.is_empty() {
                let mut seen: HashSet<i32> = HashSet::default();
                let mut stack: Vec<i32> = Vec::new();
                for at in 0..was.codes.len() {
                    if self.names[was.holds[at] as usize] == base {
                        continue;
                    }
                    stack.clear();
                    stack.push(self.node_of(was.codes[at], was.depths[at]));
                    while let Some(n) = stack.pop() {
                        let kid = self.tree.kid[n as usize];
                        if kid >= 0 {
                            stack.push(kid + 1);
                            stack.push(kid);
                            continue;
                        }
                        if seen.contains(&n) || self.tree.hold_in(n, region) != 0 {
                            continue;
                        }
                        seen.insert(n);
                        changed.push((self.tree.code_of(n), self.tree.depth[n as usize], 0));
                    }
                }
            }
            changed.sort_by(|one, other| one.0.partial_cmp(&other.0).unwrap());
            self.evening.insert(region, after);
            if !changed.is_empty() || base != was_base {
                out.push(EveningOf { region, changed, was });
            }
        }
        out
    }
}

// ---- a region's painted ground handed on, let go, pinned and settled; rooms given ----------------------------------

impl Ground {
    /// Every leaf of a region whose ground of it is painted, its own and those across its border, in that order
    /// (ground.js eachPainted).
    pub fn each_painted(&mut self, world: &mut World, region: u16) -> Vec<i32> {
        let mut out = Vec::new();
        if !self.tree.held[region as usize].is_empty() {
            let [west, south, east, north] = world.region_box(region as usize);
            let mut leaves = Vec::new();
            self.tree.leaves_in(west, south, east, north, &mut leaves);
            for n in leaves {
                if self.tree.reg[n as usize] == region && self.tree.hold[n as usize] != 0 {
                    out.push(n);
                }
            }
        }
        let mut sides = Vec::new();
        self.sides_of(world, region, &mut sides);
        out.extend_from_slice(&sides);
        out
    }

    /// One owner's ground of a region handed to a hold (ground.js handOver): whether any changed.
    pub fn hand_over(&mut self, world: &mut World, region: u16, from: u32, code: u16) -> bool {
        let hold = self.hold_for(region, code);
        let handed: Vec<i32> = self.each_painted(world, region).into_iter().filter(|n| self.owner_in(*n, region) == from).collect();
        let mut any = false;
        for n in handed {
            any = self.give(world, n, region, hold) || any;
        }
        any
    }

    /// Of a region's painted ground, what `keep` (a 1 or 0 by owner; none: nothing) does not keep is its holder's in
    /// the records again (ground.js drop).
    pub fn drop_region(&mut self, world: &mut World, region: u16, keep: Option<&[u8]>) {
        let dropped: Vec<i32> = self
            .each_painted(world, region)
            .into_iter()
            .filter(|n| match keep {
                Some(keep) => keep.get(self.owner_in(*n, region) as usize).copied().unwrap_or(0) == 0,
                None => true,
            })
            .collect();
        for n in dropped {
            self.give(world, n, region, 0);
        }
    }

    /// A region's ground its holder in the records holds by being so painted as that holder's, `code` (ground.js pin).
    pub fn pin(&mut self, world: &mut World, region: u16, code: u16) {
        self.ready(world, region as i32);
        let [west, south, east, north] = world.region_box(region as usize);
        let mut leaves = Vec::new();
        self.tree.leaves_in(west, south, east, north, &mut leaves);
        let mut base = Vec::new();
        for n in leaves {
            if self.reaches_into(world, n, region) && self.tree.hold_in(n, region) == 0 {
                base.push(n);
            }
        }
        for n in base {
            self.give(world, n, region, code);
        }
    }

    /// A region settled (ground.js settle): ground of its holder in the records is its own again (0).
    pub fn settle(&mut self, world: &mut World, region: u16) {
        let base = self.base_of(region);
        let mine: Vec<i32> = self.each_painted(world, region).into_iter().filter(|n| self.owner_in(*n, region) == base).collect();
        for n in mine {
            self.give(world, n, region, 0);
        }
    }

    /// The regions the nodes of a room reach, and those of the leaves beside them a border runs through: what a room
    /// given may be asked of (`may`), each once, in the order met.
    pub fn regions_round(&mut self, world: &mut World, leaves: &[i32]) -> Vec<u16> {
        let mut out: Vec<u16> = Vec::new();
        let mut regions = Vec::new();
        let mut under = Vec::new();
        for &first in leaves {
            self.regions_of(world, first, &mut regions);
            for region in &regions {
                if !out.contains(region) {
                    out.push(*region);
                }
            }
            under.clear();
            self.leaves_below(first, &mut under);
            for &n in &under {
                self.regions_of(world, n, &mut regions);
                for region in &regions {
                    if !out.contains(region) {
                        out.push(*region);
                    }
                }
                for edge in 0..3 {
                    let next = self.tree.nb[n as usize * 3 + edge];
                    if next < 0 {
                        continue;
                    }
                    self.regions_of(world, next, &mut regions);
                    for region in &regions {
                        if !out.contains(region) {
                            out.push(*region);
                        }
                    }
                }
            }
            for edge in 0..3 {
                let next = self.tree.nb[first as usize * 3 + edge];
                if next < 0 {
                    continue;
                }
                self.regions_of(world, next, &mut regions);
                for region in &regions {
                    if !out.contains(region) {
                        out.push(*region);
                    }
                }
            }
        }
        out
    }

    pub(crate) fn leaves_below(&self, n: i32, out: &mut Vec<i32>) {
        let kid = self.tree.kid[n as usize];
        if kid >= 0 {
            self.leaves_below(kid, out);
            self.leaves_below(kid + 1, out);
        } else {
            out.push(n);
        }
    }

    /// A room's leaves given to the one who closed it, `code` (ground.js fillRoom), in the regions `may` (a 1 or 0 by
    /// region) lets him take: of a leaf a border runs through, its ground across it that was the room's holder's side's
    /// (`from_side`, a 1 or 0 by owner); and of the leaves beside them a border runs through, the same. Of each region
    /// given ground, in the order first given, the leaves given: [(region, [(code, depth), ...])].
    pub fn fill_room(&mut self, world: &mut World, code: u16, leaves: &[i32], may: &[u8], from_side: &[u8]) -> Vec<(u16, Vec<(f64, u8)>)> {
        let may_of = |region: u16| may.get(region as usize).copied().unwrap_or(0) != 0;
        let side_of = |owner: u32| from_side.get(owner as usize).copied().unwrap_or(0) != 0;
        let mut cells: Vec<(u16, Vec<(f64, u8)>)> = Vec::new();
        let mut regions = Vec::new();
        let mut reached: Vec<u16> = Vec::new();
        for &n in leaves {
            self.regions_of(world, n, &mut regions);
            for region in &regions {
                if may_of(*region) && !reached.contains(region) {
                    reached.push(*region);
                }
            }
        }
        reached.sort_unstable();
        for region in reached {
            self.ready(world, region as i32);
        }
        let give_to = |ground: &mut Ground, world: &mut World, n: i32, region: u16, cells: &mut Vec<(u16, Vec<(f64, u8)>)>| {
            let hold = ground.hold_for(region, code);
            if !ground.give(world, n, region, hold) {
                return;
            }
            let at = match cells.iter().position(|entry| entry.0 == region) {
                Some(at) => at,
                None => {
                    cells.push((region, Vec::new()));
                    cells.len() - 1
                }
            };
            cells[at].1.push((ground.tree.code_of(n), ground.tree.depth[n as usize]));
        };
        let mut under = Vec::new();
        for &first in leaves {
            under.clear();
            self.leaves_below(first, &mut under);
            for &n in &under {
                self.regions_of(world, n, &mut regions);
                for at in 0..regions.len() {
                    let region = regions[at];
                    if !may_of(region) || (region != self.tree.reg[n as usize] && !side_of(self.owner_in(n, region))) {
                        continue;
                    }
                    give_to(self, world, n, region, &mut cells);
                }
            }
        }
        let in_room: HashSet<i32> = leaves.iter().copied().collect();
        for &n in leaves {
            for edge in 0..3 {
                let next = self.tree.nb[n as usize * 3 + edge];
                if next < 0 || in_room.contains(&next) || self.tree.flag[next as usize] & MIXED == 0 || self.tree.uncut(next) {
                    continue;
                }
                self.regions_of(world, next, &mut regions);
                for at in 0..regions.len() {
                    let region = regions[at];
                    if region == self.tree.reg[next as usize] || !cells.iter().any(|entry| entry.0 == region) || !side_of(self.owner_in(next, region)) {
                        continue;
                    }
                    give_to(self, world, next, region, &mut cells);
                }
            }
        }
        cells
    }
}

// ---- pockets: ground a ring closed round falls -------------------------------------------------------------------------

/// What was closed round, as data (taking.js hands it over): points of a net, or triangles.
pub enum Within {
    /// A place is within where a point of the net no more than `from`..=`to` steps from its own (each way) is one
    /// of `points`: its own point `floor` (or, `rounded`, the nearest) of its steps from the net's origin.
    Net { lng0: f64, lat0: f64, step_x: f64, step_y: f64, rounded: bool, from: i64, to: i64, points: HashSet<(i64, i64)> },
    /// A place is within where it lies in one of these triangles, [lng, lat] x 3 each (ground.js shutAt inside).
    Tris(Vec<[f64; 6]>),
}

impl Within {
    pub fn holds(&self, lng: f64, lat: f64) -> bool {
        match self {
            Within::Net { lng0, lat0, step_x, step_y, rounded, from, to, points } => {
                let x = (lng - lng0) / step_x;
                let y = (lat - lat0) / step_y;
                let (col, row) = if *rounded { (round(x) as i64, round(y) as i64) } else { (floor(x) as i64, floor(y) as i64) };
                for dc in *from..=*to {
                    for dr in *from..=*to {
                        if points.contains(&(col + dc, row + dr)) {
                            return true;
                        }
                    }
                }
                false
            }
            Within::Tris(tris) => {
                let x = home_lng(lng);
                tris.iter().any(|tri| {
                    let mut sign = 0.0;
                    for at in [0usize, 2, 4] {
                        let (ax, ay, bx, by) = (tri[at], tri[at + 1], tri[(at + 2) % 6], tri[(at + 3) % 6]);
                        let cross = (bx - ax) * (lat - ay) - (by - ay) * (x - ax);
                        if cross == 0.0 {
                            continue;
                        }
                        let own = if cross > 0.0 { 1.0 } else { -1.0 };
                        if sign == 0.0 {
                            sign = own;
                        } else if own != sign {
                            return false;
                        }
                    }
                    true
                })
            }
        }
    }
}

/// A region as a fill asks of it: its places (atlas.js samplesOf, [lng, lat, ...]), its area and its kilometres a
/// degree across and up.
pub struct Measured<'a> {
    pub places: &'a [f64],
    pub area_km2: f64,
    pub kx: f64,
    pub ky: f64,
}

const PLACE_NEAR_STEPS: i64 = 8;

impl Measured<'_> {
    /// The place nearest a point that `wanted` says yes to, or -1 (ground.js placeNear, its places filed by squares).
    fn place_near<F: Fn(usize) -> bool>(&self, filed: &HashMap<(i64, i64), Vec<usize>>, spacing: f64, lng: f64, lat: f64, wanted: F) -> i64 {
        let places = self.places;
        let px = home_lng(lng - places[0]) * self.kx;
        let py = (lat - places[1]) * self.ky;
        let cx = floor(px / spacing) as i64;
        let cy = floor(py / spacing) as i64;
        let mut best: i64 = -1;
        let mut least = f64::INFINITY;
        for ring in 0..=PLACE_NEAR_STEPS {
            for dx in -ring..=ring {
                for dy in -ring..=ring {
                    if dx.abs().max(dy.abs()) != ring {
                        continue;
                    }
                    let Some(bucket) = filed.get(&(cx + dx, cy + dy)) else { continue };
                    for &at in bucket {
                        if !wanted(at) {
                            continue;
                        }
                        let x = home_lng(places[at * 2] - places[0]) * self.kx - px;
                        let y = (places[at * 2 + 1] - places[1]) * self.ky - py;
                        let far = x * x + y * y;
                        if far < least || (far == least && (at as i64) < best) {
                            least = far;
                            best = at as i64;
                        }
                    }
                }
            }
            if best >= 0 && ring as f64 * spacing >= sqrt(least) {
                break;
            }
        }
        best
    }

    fn filed(&self) -> (HashMap<(i64, i64), Vec<usize>>, f64) {
        let places = self.places;
        let count = places.len() / 2;
        let spacing = sqrt(self.area_km2 / max(1.0, count as f64));
        let spacing = if spacing == 0.0 || spacing.is_nan() { 1.0 } else { spacing };
        let mut filed: HashMap<(i64, i64), Vec<usize>> = HashMap::default();
        for at in 0..count {
            let key = (floor((home_lng(places[at * 2] - places[0]) * self.kx) / spacing) as i64, floor(((places[at * 2 + 1] - places[1]) * self.ky) / spacing) as i64);
            filed.entry(key).or_default().push(at);
        }
        (filed, spacing)
    }
}

impl Ground {
    /// Ground a ring closed round falls (ground.js fill): in a region, from the places it took (`taken`, in order) and
    /// the `starts` of narrow ground ([lng, lat, ...], with `within`), flooding leaf to leaf through what `from` (owners)
    /// held of it, never past what `within` says was closed round, nor to ground nearer a place of theirs the ring left
    /// out. Given to `owner`: the leaves taken [(code, depth), ...], none where nothing fell.
    pub fn fill(&mut self, world: &mut World, owner: u32, region: u16, measured: &Measured, taken: &[usize], from: &[u32], starts: &[f64], within: Option<&Within>) -> Vec<(f64, u8)> {
        let all = measured.places;
        let narrow = within.is_some() && !starts.is_empty();
        // (Who holds each of its places, as namesOf tells them.)
        let count = all.len() / 2;
        let mut owners = Vec::with_capacity(count);
        for place in 0..count {
            let hold = self.hold_at(all[place * 2], all[place * 2 + 1], region as i32);
            owners.push(if hold < 0 { 0 } else if hold == 0 { self.base_of(region) } else { self.names[hold as usize] });
        }
        let is_taken: HashSet<usize> = taken.iter().copied().collect();
        let mut rivals: Vec<usize> = Vec::new();
        for place in 0..count {
            if !is_taken.contains(&place) && from.contains(&owners[place]) {
                rivals.push(place);
            }
        }
        let is_rival: HashSet<usize> = rivals.iter().copied().collect();
        let mut sorted = taken.to_vec();
        sorted.sort_unstable();
        let mut seeds: Vec<[f64; 2]> = sorted.iter().map(|place| [all[place * 2], all[place * 2 + 1]]).collect();
        if narrow {
            let mut at = 0;
            while at + 1 < starts.len() {
                seeds.push([starts[at], starts[at + 1]]);
                at += 2;
            }
        }
        let mut bounded = narrow || !rivals.is_empty();
        let (filed, spacing) = if narrow { (HashMap::default(), 1.0) } else { measured.filed() };
        let closed = |lng: f64, lat: f64| -> bool {
            match within {
                Some(within) if narrow => within.holds(lng, lat),
                _ => {
                    let near = measured.place_near(&filed, spacing, lng, lat, |place| is_taken.contains(&place) || is_rival.contains(&place));
                    !(near >= 0 && is_rival.contains(&(near as usize)))
                }
            }
        };
        let paint_depth = self.paint_depth;
        let middle_in = |ground: &Ground, n: i32| -> bool {
            let v = ground.tree.corners_of(n);
            closed(to_lng((v[0] + v[2] + v[4]) / 3.0), to_lat((v[1] + v[3] + v[5]) / 3.0))
        };
        let doubtful = |ground: &Ground, bounded: bool, n: i32| -> bool {
            if !bounded || ground.tree.depth[n as usize] >= paint_depth {
                return false;
            }
            let v = ground.tree.corners_of(n);
            let first = closed(to_lng((v[0] + v[2] + v[4]) / 3.0), to_lat((v[1] + v[3] + v[5]) / 3.0));
            let mut at = 0;
            while at < 6 {
                if closed(to_lng(v[at]), to_lat(v[at + 1])) != first {
                    return true;
                }
                at += 2;
            }
            false
        };
        let mut reaches: HashMap<i32, bool> = HashMap::default();
        let flood_from = |ground: &mut Ground, world: &mut World, bounded: bool, reaches: &mut HashMap<i32, bool>| -> Vec<i32> {
            let mut seen: HashSet<i32> = HashSet::default();
            let mut out: Vec<i32> = Vec::new();
            let mut consider = |ground: &mut Ground, world: &mut World, n: i32, out: &mut Vec<i32>| {
                if n < 0 || !seen.insert(n) {
                    return;
                }
                let into = match reaches.get(&n) {
                    Some(known) => *known,
                    None => {
                        let known = ground.reaches_into(world, n, region);
                        reaches.insert(n, known);
                        known
                    }
                };
                let theirs = into && from.contains(&ground.owner_in(n, region));
                if theirs && (!bounded || doubtful(ground, bounded, n) || middle_in(ground, n)) {
                    out.push(n);
                }
            };
            for seed in &seeds {
                let n = ground.leaf_near(seed[0], seed[1]);
                consider(ground, world, n, &mut out);
            }
            let mut at = 0;
            while at < out.len() {
                let n = out[at];
                at += 1;
                for edge in 0..3 {
                    let next = ground.tree.nb[n as usize * 3 + edge];
                    consider(ground, world, next, &mut out);
                }
            }
            out
        };
        if bounded && !narrow {
            let reached: HashSet<i32> = flood_from(self, world, false, &mut reaches).into_iter().collect();
            bounded = rivals.iter().any(|place| {
                let n = self.leaf_near(all[place * 2], all[place * 2 + 1]);
                reached.contains(&n)
            });
        }
        for _ in 0..16 {
            let coarse: Vec<i32> = flood_from(self, world, bounded, &mut reaches).into_iter().filter(|n| self.tree.kid[*n as usize] < 0 && doubtful(self, bounded, *n)).collect();
            if coarse.is_empty() {
                break;
            }
            for n in coarse {
                if self.tree.kid[n as usize] < 0 {
                    self.split_pending(world, n);
                }
            }
            reaches.clear();
        }
        let leaves: Vec<i32> = flood_from(self, world, bounded, &mut reaches).into_iter().filter(|n| !bounded || middle_in(self, *n)).collect();
        if leaves.is_empty() {
            return Vec::new();
        }
        let code = self.code_for(owner);
        let hold = self.hold_for(region, code);
        let mut cells = Vec::with_capacity(leaves.len());
        for n in leaves {
            self.give(world, n, region, hold);
            cells.push((self.tree.code_of(n), self.tree.depth[n as usize]));
        }
        cells
    }

    /// The small ground a place lies in, shut in on every side by `owner`'s ground, where it is ground `takes` (a 1 or
    /// 0 by owner) says he may take (ground.js shutAt): its leaves [(leaf, region, who holds it as who_in tells it,
    /// its corners [lng, lat] x 3)] and whether ground he took shuts it in; None where it is not.
    pub fn shut_at(&mut self, world: &mut World, owner: u32, region: u16, lng: f64, lat: f64, takes: &[u8]) -> Option<(Vec<(i32, u16, i32, [f64; 6])>, bool)> {
        let first = self.leaf_near(lng, lat);
        if first < 0 || !self.reaches_into(world, first, region) {
            return None;
        }
        let may = |ground: &Ground, n: i32, at: u16| {
            let other = ground.owner_in(n, at);
            other != 0 && other != owner && takes.get(other as usize).copied().unwrap_or(0) != 0
        };
        if !may(self, first, region) {
            return None;
        }
        let mine = |ground: &Ground, n: i32, at: u16| at != SEA && ground.owner_in(n, at) == owner;
        let (shut, _) = self.speck_from(world, first, region, may, mine, None::<fn(&Ground, i32) -> bool>);
        if !shut {
            return None;
        }
        let speck = self.speck.clone();
        let mut took = false;
        let mut regions = Vec::new();
        for &(n, _) in &speck {
            let mut across = 0;
            while across < 3 && !took {
                let next = self.tree.nb[n as usize * 3 + across];
                across += 1;
                if next < 0 {
                    continue;
                }
                self.regions_of(world, next, &mut regions);
                for &at in &regions {
                    if mine(self, next, at) && self.base_of(at) != owner {
                        took = true;
                    }
                }
            }
        }
        let mut out = Vec::with_capacity(speck.len());
        for &(n, at) in &speck {
            let v = self.tree.corners_of(n);
            out.push((n, at, self.who_in(n, at), [to_lng(v[0]), to_lat(v[1]), to_lng(v[2]), to_lat(v[3]), to_lng(v[4]), to_lat(v[5])]));
        }
        Some((out, took))
    }
}

// ---- a world's kept ground read back -----------------------------------------------------------------------------------

impl Ground {
    /// A region's kept leaves read into the tree (ground.js readTree): the region cut as the map's borders ask, each
    /// leaf made where the tree is coarser (its halvings waiting to be joined) and given its hold (0: the region's
    /// holder in the records).
    pub fn read_row(&mut self, world: &mut World, region: u16, codes: &[f64], depths: &[u8], holds: &[u16]) {
        self.tree.cut_region(world, region as i32);
        let mut under = Vec::new();
        for at in 0..codes.len() {
            let n = self.ensure_pending(world, codes[at], depths[at]);
            under.clear();
            self.leaves_below(n, &mut under);
            for &k in &under {
                if self.tree.reg[k as usize] == region || self.tree.flag[k as usize] & MIXED != 0 {
                    self.tree.set_hold_in(world, k, region, holds[at]);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::places::{Places, Ring};

    // Two square regions side by side (lng 10 to 11 and 11 to 12, lat 50 to 51), owned by 1 and 2.
    fn two_squares() -> World {
        let square = |west: f64| vec![vec![Ring { xs: vec![west, west + 1.0, west + 1.0, west, west], ys: vec![50.0, 50.0, 51.0, 51.0, 50.0] }]];
        World::new(Places::new(vec![square(10.0), square(11.0)], Measure::new(false, 111.32, 1.0)))
    }

    #[test]
    fn locate_near_finds_the_leaf_locate_finds() {
        let mut world = two_squares();
        let mut ground = Ground::new(&mut world, vec![1, 2], false);
        // (A tree halved finely along bands, then partly joined again in the evening, then halved again.)
        let mut seed = 12345u64;
        let mut next = move || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 11) as f64 / (1u64 << 53) as f64
        };
        let mut asked = 0;
        for round in 0..6 {
            for _ in 0..4 {
                let (a, b) = ([10.0 + 2.0 * next(), 50.0 + next()], [10.0 + 2.0 * next(), 50.0 + next()]);
                ground.claim(&mut world, 1 + (round % 2), a, b, 1.0 + 4.0 * next(), &[0, 1], None);
            }
            // Places near one another (a few metres to a few kilometres), on corners and edges of leaves, far apart.
            let mut at = [10.0 + 2.0 * next(), 50.0 + next()];
            for k in 0..4000 {
                let reach = [1e-7, 1e-5, 1e-3, 0.05, 1.0][k % 5];
                at = [at[0] + reach * (next() - 0.5), at[1] + reach * (next() - 0.5)];
                let (x, y) = (to_x(home_lng(at[0])), to_y(at[1]));
                for (px, py) in [(x, y), (x.floor(), y), (x, y.floor()), (x.floor(), y.floor())] {
                    assert_eq!(ground.tree.locate_near(px, py), ground.tree.locate(px, py), "at {px} {py}");
                    asked += 1;
                }
                if k % 97 == 0 {
                    // (Halves made between: the way's leaf may have been halved.)
                    ground.claim(&mut world, 2 - (round % 2), at, [at[0] + 0.01, at[1]], 0.5, &[0, 1], None);
                }
            }
            ground.tick(&mut world);
        }
        assert!(asked > 90000);
        // (Each leaf's code worked out on the way down is code_of's.)
        let (mut leaves, mut codes) = (Vec::new(), Vec::new());
        ground.tree.leaves_coded_in(to_x(10.4), to_y(50.1), to_x(11.6), to_y(50.9), &mut leaves, &mut codes);
        let mut every = Vec::new();
        ground.tree.leaves_in(to_x(10.4), to_y(50.1), to_x(11.6), to_y(50.9), &mut every);
        assert_eq!(leaves, every);
        for (n, code) in leaves.iter().zip(&codes) {
            assert_eq!(code.to_bits(), ground.tree.code_of(*n).to_bits());
        }
        // (And a region's leaves, walked past the nodes of other regions no border runs through, are leaves_in's
        // leaves less those, in the same order.)
        for region in [0u16, 1] {
            let mut every = Vec::new();
            let mut ours = Vec::new();
            for (west, south, east, north) in [(0.0, 0.0, X_TURN, 3.4e7), (to_x(10.4), to_y(50.1), to_x(11.6), to_y(50.9))] {
                ground.tree.leaves_in(west, south, east, north, &mut every);
                ground.tree.leaves_of_region_in(west, south, east, north, region, &mut ours);
                every.retain(|n| ground.tree.flag[*n as usize] & MIXED != 0 || ground.tree.reg[*n as usize] == region);
                assert!(!ours.is_empty());
                assert_eq!(ours, every);
            }
        }
    }

    #[test]
    fn a_tree_copied_in_the_core_is_the_tree_written_and_read_back() {
        let mut world = two_squares();
        let mut ground = Ground::new(&mut world, vec![1, 2], false);
        // Each takes a band of the other's ground across the border, and the evening joins what it can.
        ground.claim(&mut world, 1, [10.8, 50.5], [11.4, 50.5], 6.0, &[0, 1], None);
        ground.claim(&mut world, 2, [11.2, 50.2], [10.6, 50.2], 4.0, &[0, 1], None);
        ground.tick(&mut world);
        ground.claim(&mut world, 1, [10.9, 50.8], [11.3, 50.8], 3.0, &[0, 1], None);
        let copied = ground.copy_tree();
        // (Read back mid-day, the day's edges are asked as they were: every node, of every painter.)
        let again = Ground::read(&mut world, &ground.write()).unwrap();
        assert!(!ground.edges.is_empty());
        let mut again = again;
        for code in 0..ground.names.len() as u16 {
            // (And kept for a round, asked in either order, the same.)
            again.edge_round_begin();
            for n in (0..ground.tree.size as i32).rev().chain(0..ground.tree.size as i32) {
                assert_eq!(again.on_edge_kept(code, n), ground.on_edge(code, n));
            }
        }
        let read = Ground::read(&mut world, &ground.write()).unwrap();
        let read = Ground::of_tree(read.tree, read.names, read.base, read.trial);
        // (Written again, the two are the same bytes: every array of the tree, its holds and its records' holders.)
        assert_eq!(copied.write(), read.write());
        assert!(copied.tree.size > 0 && copied.tree.held.iter().any(|each| !each.is_empty()));
        // (And they go on alike: the same claim paints the same.)
        let (mut copied, mut read) = (copied, read);
        copied.claim(&mut world, 2, [11.5, 50.6], [10.7, 50.6], 5.0, &[0, 1], None);
        read.claim(&mut world, 2, [11.5, 50.6], [10.7, 50.6], 5.0, &[0, 1], None);
        assert_eq!(copied.write(), read.write());
    }
}
