/*! Open Historia — forces core: quiet ground, the squares of the world nobody's troops changed © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of the quiet squares of src/runtime/forces/ground.js. The flat world is read by
// squares QUIET_UNITS on a side: of each, who holds any ground in it, as the pairs of a region
// and a hold its leaves have (held_in), read from the tree's leaves the first time it is asked
// and kept until a leaf of it is given another holder (mark_moved). What it answers is what
// going down the tree would: a square is a set of leaves, and it says no more than that every
// one of them is so. A checkpoint keeps none of it: it is made again from the tree as asked.
//
// (A square that changes after it was read is not read again in the same look, `looks`, a step
// of the day that asks: it is not known, and whoever asks does the work.)

use crate::bintree::{MIXED, ROOTS, SEA, Tree, World};
use crate::num::{floor, max3, min, min3};
use crate::project::X_TURN;
use crate::fast::HashMap;

pub const QUIET_UNITS: f64 = 32768.0;
const QUIET_COLS: f64 = X_TURN / QUIET_UNITS;
const QUIET_MARKS_MOST: f64 = 64.0;
const QUIET_BLOCK: f64 = 16.0;
const QUIET_BLOCK_COLS: f64 = QUIET_COLS / QUIET_BLOCK;

/// What was read of a square: when, in which look, its pairs (region * 65536 + hold) and whether a leaf of it is
/// coarser than the borders through it (`open`).
#[derive(Clone)]
struct Kept {
    at: u32,
    look: u32,
    pairs: Vec<u32>,
    open: bool,
}

#[derive(Clone)]
pub struct Quiet {
    pub moves: u32,
    all_moved: u32,
    moved_at: HashMap<u32, u32>,
    block_moved_at: HashMap<u32, u32>,
    pub looks: u32,
    kept: HashMap<u32, Kept>,
    pub asked: f64,
    pub found: f64,
    pub read: f64,
    stack: Vec<i32>,
    regions: Vec<u16>,
    scratch: Vec<i32>,
}

impl Default for Quiet {
    fn default() -> Quiet {
        Quiet { moves: 1, all_moved: 0, moved_at: HashMap::default(), block_moved_at: HashMap::default(), looks: 1, kept: HashMap::default(), asked: 0.0, found: 0.0, read: 0.0, stack: Vec::new(), regions: Vec::new(), scratch: Vec::new() }
    }
}

impl Quiet {
    /// The squares a box of the flat world meets marked as changed now (`moves`).
    pub fn mark_box(&mut self, west: f64, south: f64, east: f64, north: f64) {
        if east - west < X_TURN && west < 0.0 && east >= 0.0 {
            self.mark_box(west + X_TURN, south, X_TURN, north);
            self.mark_box(0.0, south, east, north);
            return;
        }
        if east - west < X_TURN && east > X_TURN && west <= X_TURN {
            self.mark_box(west, south, X_TURN, north);
            self.mark_box(0.0, south, east - X_TURN, north);
            return;
        }
        if !(west >= 0.0) || !(east <= X_TURN) || !(south >= 0.0) {
            self.all_moved = self.moves;
            return;
        }
        let col0 = floor(west / QUIET_UNITS);
        let col1 = min(QUIET_COLS - 1.0, floor(east / QUIET_UNITS));
        let row0 = floor(south / QUIET_UNITS);
        let row1 = floor(north / QUIET_UNITS);
        if (col1 - col0 + 1.0) * (row1 - row0 + 1.0) <= QUIET_MARKS_MOST {
            let mut row = row0;
            while row <= row1 {
                let mut col = col0;
                while col <= col1 {
                    self.moved_at.insert((row * QUIET_COLS + col) as u32, self.moves);
                    col += 1.0;
                }
                row += 1.0;
            }
            return;
        }
        let bc0 = floor(col0 / QUIET_BLOCK);
        let bc1 = floor(col1 / QUIET_BLOCK);
        let br0 = floor(row0 / QUIET_BLOCK);
        let br1 = floor(row1 / QUIET_BLOCK);
        if (bc1 - bc0 + 1.0) * (br1 - br0 + 1.0) > QUIET_MARKS_MOST {
            self.all_moved = self.moves;
            return;
        }
        let mut row = br0;
        while row <= br1 {
            let mut col = bc0;
            while col <= bc1 {
                self.block_moved_at.insert((row * QUIET_BLOCK_COLS + col) as u32, self.moves);
                col += 1.0;
            }
            row += 1.0;
        }
    }

    /// A leaf given another holder: the squares it meets marked.
    pub fn mark_moved(&mut self, tree: &Tree, n: i32) {
        let q = tree.corners_of(n);
        self.moves += 1;
        self.mark_box(min3(q[0], q[2], q[4]), min3(q[1], q[3], q[5]), max3(q[0], q[2], q[4]), max3(q[1], q[3], q[5]));
    }

    /// A region about to be cut for the first time: its box marked.
    pub fn mark_region(&mut self, world: &mut World, region: usize) {
        let [west, south, east, north] = world.region_box(region);
        self.moves += 1;
        self.mark_box(west, south, east, north);
    }

    /// Who holds ground in a square, read where it is not known (ground.js heldIn): false where it changed since it
    /// was read in this look.
    fn held_in(&mut self, tree: &Tree, world: &mut World, key: u32) -> bool {
        let col = key as f64 % QUIET_COLS;
        let row = (key as f64 - col) / QUIET_COLS;
        let block = if self.block_moved_at.is_empty() { 0 } else { self.block_moved_at.get(&((floor(row / QUIET_BLOCK) * QUIET_BLOCK_COLS + floor(col / QUIET_BLOCK)) as u32)).copied().unwrap_or(0) };
        let moved = self.all_moved.max(self.moved_at.get(&key).copied().unwrap_or(0)).max(block);
        if let Some(kept) = self.kept.get(&key) {
            if kept.at >= moved {
                return true;
            }
            if kept.look == self.looks {
                return false;
            }
        }
        let mut pairs: Vec<u32> = Vec::new();
        let mut open = false;
        let west = col * QUIET_UNITS;
        let south = row * QUIET_UNITS;
        let east = west + QUIET_UNITS;
        let north = south + QUIET_UNITS;
        let mut stack = std::mem::take(&mut self.stack);
        let mut regions = std::mem::take(&mut self.regions);
        stack.clear();
        let top = tree.node_holding(west - 1.0, south - 1.0, east + 1.0, north + 1.0);
        if top >= 0 {
            stack.push(top);
        } else {
            stack.extend((0..ROOTS as i32).rev());
        }
        while let Some(n) = stack.pop() {
            let q = tree.corners_of(n);
            if max3(q[0], q[2], q[4]) < west || min3(q[0], q[2], q[4]) > east || max3(q[1], q[3], q[5]) < south || min3(q[1], q[3], q[5]) > north {
                continue;
            }
            let at = n as usize;
            let kid = tree.kid[at];
            if kid >= 0 {
                stack.push(kid + 1);
                stack.push(kid);
                continue;
            }
            self.read += 1.0;
            if tree.reg[at] == SEA && tree.flag[at] & MIXED == 0 {
                continue;
            }
            if tree.uncut(n) {
                open = true;
                continue;
            }
            if tree.flag[at] & MIXED == 0 {
                let pair = tree.reg[at] as u32 * 65536 + tree.hold[at] as u32;
                if !pairs.contains(&pair) {
                    pairs.push(pair);
                }
                continue;
            }
            tree.regions_in_with(world, n, &mut regions, &mut self.scratch);
            for region in &regions {
                let pair = *region as u32 * 65536 + tree.hold_in(n, *region) as u32;
                if !pairs.contains(&pair) {
                    pairs.push(pair);
                }
            }
        }
        self.stack = stack;
        self.regions = regions;
        self.kept.insert(key, Kept { at: self.moves, look: self.looks, pairs, open });
        true
    }

    /// Whether every square a box of the flat world meets (in units) is known, and none of its pairs is one
    /// `found(region, hold)` says yes to (ground.js noPair). `whole`: only where no square of it is open.
    pub fn no_pair<F: FnMut(u16, u16) -> bool>(&mut self, tree: &Tree, world: &mut World, west: f64, south: f64, east: f64, north: f64, mut found: F, whole: bool) -> bool {
        self.asked += 1.0;
        if !(west >= 0.0) || !(east < X_TURN) || !(south >= 0.0) || !(north >= south) || !(east >= west) {
            return false;
        }
        let col0 = floor(west / QUIET_UNITS);
        let col1 = floor(east / QUIET_UNITS);
        let row0 = floor(south / QUIET_UNITS);
        let row1 = floor(north / QUIET_UNITS);
        let mut row = row0;
        while row <= row1 {
            let mut col = col0;
            while col <= col1 {
                let key = (row * QUIET_COLS + col) as u32;
                if !self.held_in(tree, world, key) {
                    return false;
                }
                let kept = &self.kept[&key];
                if whole && kept.open {
                    return false;
                }
                for pair in &kept.pairs {
                    if found((pair / 65536) as u16, (pair % 65536) as u16) {
                        return false;
                    }
                }
                col += 1.0;
            }
            row += 1.0;
        }
        self.found += 1.0;
        true
    }

    /// How many squares were marked since `since`, and of those ever read; whether everything was marked since.
    pub fn stats(&self, since: u32) -> [f64; 7] {
        let mut moved = 0.0;
        for at in self.moved_at.values() {
            if *at > since {
                moved += 1.0;
            }
        }
        [moved, self.kept.len() as f64, self.moves as f64, if self.all_moved > since { 1.0 } else { 0.0 }, self.asked, self.found, self.read]
    }
}
