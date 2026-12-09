/*! Open Historia — forces core: rings all but closed, the rooms a holder's ground is cut into © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of roomsClosed in src/runtime/forces/ground.js (what taking.js closeRings asks):
// of a holder's ground beside what was painted today, the rooms it is cut into where the ways
// out of them are narrower than a formation's brush. Whose side each owner is on crosses as
// tables by owner (`Sides`), never as a function asked.

use crate::bintree::{MIXED, ROOTS, SEA, World};
use crate::ground::{Ground, off_stretch, turn_of};
use crate::num::{ceil, floor, max, max3, min, min3, sqrt};
use crate::project::{X_TURN, km_per_unit_on, to_lat, to_lng};
use crate::fast::{HashMap, HashSet};

/// Who is on whose side, by owners' numbers: [one * owners + other], 1 or 0.
pub struct Sides<'a> {
    pub owners: usize,
    pub together: &'a [u8],
    pub hostile: &'a [u8],
    /// `lets[holder * owners + other]`: the other lets the holder's side through.
    pub lets: &'a [u8],
}

impl Sides<'_> {
    #[inline]
    fn of(&self, table: &[u8], one: u32, other: u32) -> bool {
        (one as usize) < self.owners && (other as usize) < self.owners && table[one as usize * self.owners + other as usize] != 0
    }
    #[inline]
    pub fn together(&self, one: u32, other: u32) -> bool {
        self.of(self.together, one, other)
    }
    #[inline]
    pub fn hostile(&self, one: u32, other: u32) -> bool {
        self.of(self.hostile, one, other)
    }
    #[inline]
    pub fn lets(&self, holder: u32, other: u32) -> bool {
        self.of(self.lets, holder, other)
    }
}

/// A room closed: its holder (as ground.rs who_in tells him: a hold, or -1 less a region for its holder in the
/// records), the hold of the painter whose ground today closed it, its leaves, its area and its box in degrees.
pub struct Room {
    pub holder: i32,
    pub to: u16,
    pub leaves: Vec<i32>,
    pub km2: f64,
    pub box_: [f64; 4],
}

const SHUT_MOST: usize = 64;
const WALL_SQUARE: f64 = 16384.0;
const LEG_TO_MIDDLE: f64 = 0.2357;
const CELL_UNITS2: f64 = (16777216.0 * 16777216.0) / 2.0 / 1073741824.0;

/// How far a place is from a triangle (its corners in units), in kilometres at the scale where the place lies.
fn km_to_triangle(px: f64, py: f64, w: &[f64; 6], sx: f64, sy: f64) -> f64 {
    let ax = (w[0] - px) * sx;
    let ay = (w[1] - py) * sy;
    let bx = (w[2] - px) * sx;
    let by = (w[3] - py) * sy;
    let cx = (w[4] - px) * sx;
    let cy = (w[5] - py) * sy;
    let one = turn_of(ax, ay, bx, by, 0.0, 0.0);
    let two = turn_of(bx, by, cx, cy, 0.0, 0.0);
    let three = turn_of(cx, cy, ax, ay, 0.0, 0.0);
    if (one >= 0.0 && two >= 0.0 && three >= 0.0) || (one <= 0.0 && two <= 0.0 && three <= 0.0) {
        return 0.0;
    }
    min(min(off_stretch(0.0, 0.0, ax, ay, bx, by), off_stretch(0.0, 0.0, bx, by, cx, cy)), off_stretch(0.0, 0.0, cx, cy, ax, ay))
}

/// What a room search keeps while it looks for one holder's rooms.
struct Look<'s, 'a> {
    sides: &'s Sides<'a>,
    half: f64,
    holder: u32,
    walls: HashMap<(i64, i64), Vec<i32>>,
    deep_kept: HashMap<i32, bool>,
    regions: Vec<u16>,
    borders: Vec<i32>,
    below: Vec<i32>,
    stack: Vec<i32>,
}

impl Ground {
    fn km_per_unit(world: &World, lat: f64) -> [f64; 2] {
        km_per_unit_on(&world.places.measure, lat)
    }

    /// A leaf's area in square kilometres, as the map measures it.
    fn leaf_km2(&self, world: &World, n: i32) -> f64 {
        let v = self.tree.corners_of(n);
        let [sx, sy] = Ground::km_per_unit(world, to_lat((v[1] + v[3] + v[5]) / 3.0));
        (1u64 << (30 - self.tree.depth[n as usize] as u32)) as f64 * CELL_UNITS2 * sx * sy
    }

    /// A leaf's short side, in kilometres at the scale where it lies.
    fn leg_km(&self, world: &World, n: i32) -> f64 {
        let v = self.tree.corners_of(n);
        let [sx, sy] = Ground::km_per_unit(world, to_lat((v[1] + v[3] + v[5]) / 3.0));
        let ex = (v[2] - v[0]) * sx;
        let ey = (v[3] - v[1]) * sy;
        sqrt(ex * ex + ey * ey)
    }

    fn middle_of(&self, n: i32) -> [f64; 2] {
        let v = self.tree.corners_of(n);
        [(v[0] + v[2] + v[4]) / 3.0, (v[1] + v[3] + v[5]) / 3.0]
    }

    /// Who holds a leaf's own ground, an owner (0 in the sea).
    fn holder_of_leaf(&self, n: i32) -> u32 {
        let reg = self.tree.reg[n as usize];
        if reg == SEA { 0 } else { self.owner_in(n, reg) }
    }

    /// The same as who_in tells it.
    fn who_of_leaf(&self, n: i32) -> i32 {
        let reg = self.tree.reg[n as usize];
        let hold = self.tree.hold_in(n, reg);
        if hold != 0 { hold as i32 } else { -1 - reg as i32 }
    }

    /// What a leaf is to a holder's side: its own ground where painted ground is kept (1), the way out to the country
    /// behind it (2), or a wall (0).
    fn kind_of(&mut self, world: &mut World, look: &mut Look, n: i32) -> u8 {
        let region = self.tree.reg[n as usize];
        if self.tree.uncut(n) {
            self.regions_of(world, n, &mut look.regions);
            let holder = look.holder;
            let open = look.regions.iter().any(|each| {
                let base = self.base_of(*each);
                look.sides.together(base, holder) || look.sides.lets(holder, base)
            });
            return if open { 2 } else { 0 };
        }
        if region == SEA {
            return 0;
        }
        let other = self.holder_of_leaf(n);
        if other == 0 {
            return 0;
        }
        if look.sides.together(other, look.holder) {
            return if self.tree.any_painted(region) && !self.tree.uncut(n) { 1 } else { 2 };
        }
        if look.sides.lets(look.holder, other) { 2 } else { 0 }
    }

    /// Whether a leaf is the ground of the holder's enemies.
    fn enemy_of(&mut self, world: &mut World, look: &mut Look, n: i32) -> bool {
        if self.tree.uncut(n) {
            self.regions_of(world, n, &mut look.regions);
            let holder = look.holder;
            return look.regions.iter().any(|each| look.sides.hostile(self.base_of(*each), holder));
        }
        if self.tree.reg[n as usize] == SEA {
            return false;
        }
        let other = self.holder_of_leaf(n);
        other != 0 && look.sides.hostile(other, look.holder)
    }

    /// Of a leaf a border runs through that holds ground of the holder's side too, only what lies across the border
    /// is a wall: how near the place the border runs.
    fn wall_near(&mut self, world: &mut World, look: &mut Look, k: i32, px: f64, py: f64, sx: f64, sy: f64) -> bool {
        if self.tree.flag[k as usize] & MIXED == 0 {
            return true;
        }
        self.regions_of(world, k, &mut look.regions);
        let holder = look.holder;
        let regions = std::mem::take(&mut look.regions);
        let ours = regions.iter().any(|region| look.sides.together(self.owner_in(k, *region), holder));
        look.regions = regions;
        if !ours {
            return true;
        }
        let mut borders = std::mem::take(&mut look.borders);
        self.tree.borders_in(world, k, &mut borders);
        let half = look.half;
        let near = borders.iter().any(|edge| {
            let edge = *edge as usize;
            off_stretch(0.0, 0.0, (world.x0[edge] - px) * sx, (world.y0[edge] - py) * sy, (world.x1[edge] - px) * sx, (world.y1[edge] - py) * sy) <= half
        });
        look.borders = borders;
        near
    }

    /// Of the enemy's ground only its edge is filed.
    fn frontier(&mut self, world: &mut World, look: &mut Look, k: i32) -> bool {
        if self.tree.flag[k as usize] & MIXED != 0 {
            return true;
        }
        for edge in 0..3 {
            let next = self.tree.nb[k as usize * 3 + edge];
            if next < 0 || !self.enemy_of(world, look, next) {
                return true;
            }
        }
        false
    }

    /// The enemy's leaves at the edge of his ground in a square of WALL_SQUARE units, filed the first time.
    fn wall_square(&mut self, world: &mut World, look: &mut Look, bx: i64, by: i64) -> Vec<i32> {
        if let Some(filed) = look.walls.get(&(bx, by)) {
            return filed.clone();
        }
        let west = bx as f64 * WALL_SQUARE;
        let south = by as f64 * WALL_SQUARE;
        let east = west + WALL_SQUARE;
        let north = south + WALL_SQUARE;
        let mut filed = Vec::new();
        let top = self.tree.node_holding(west, south, east, north);
        let mut stack = std::mem::take(&mut look.stack);
        stack.clear();
        if top >= 0 {
            stack.push(top);
        } else {
            stack.extend((0..ROOTS as i32).rev());
        }
        let mut regions: Vec<u16> = Vec::new();
        while let Some(k) = stack.pop() {
            let w = self.tree.corners_of(k);
            if max3(w[0], w[2], w[4]) < west || min3(w[0], w[2], w[4]) > east || max3(w[1], w[3], w[5]) < south || min3(w[1], w[3], w[5]) > north {
                continue;
            }
            // (A leaf coarser than the borders through it is cut where they run first: which of it is a wall is known.)
            if self.tree.kid[k as usize] < 0 && self.tree.uncut(k) {
                self.regions_of(world, k, &mut regions);
                for at in 0..regions.len() {
                    self.ready(world, regions[at] as i32);
                }
            }
            let kid = self.tree.kid[k as usize];
            if kid >= 0 {
                stack.push(kid + 1);
                stack.push(kid);
            } else if self.enemy_of(world, look, k) && self.frontier(world, look, k) {
                filed.push(k);
            }
        }
        look.stack = stack;
        look.walls.insert((bx, by), filed.clone());
        filed
    }

    fn clear_in(&mut self, world: &mut World, look: &mut Look, cx: f64, py: f64, sx: f64, sy: f64) -> bool {
        let half = look.half;
        let rx = half / sx;
        let ry = half / sy;
        let x0 = floor((cx - rx) / WALL_SQUARE) as i64;
        let x1 = floor((cx + rx) / WALL_SQUARE) as i64;
        let y0 = floor((py - ry) / WALL_SQUARE) as i64;
        let y1 = floor((py + ry) / WALL_SQUARE) as i64;
        for bx in x0..=x1 {
            for by in y0..=y1 {
                for first in self.wall_square(world, look, bx, by) {
                    let mut below = std::mem::take(&mut look.below);
                    below.clear();
                    below.push(first);
                    while let Some(k) = below.pop() {
                        let w = self.tree.corners_of(k);
                        if max3(w[0], w[2], w[4]) < cx - rx || min3(w[0], w[2], w[4]) > cx + rx || max3(w[1], w[3], w[5]) < py - ry || min3(w[1], w[3], w[5]) > py + ry {
                            continue;
                        }
                        let kid = self.tree.kid[k as usize];
                        if kid >= 0 {
                            below.push(kid + 1);
                            below.push(kid);
                            continue;
                        }
                        if km_to_triangle(cx, py, &w, sx, sy) <= half && self.enemy_of(world, look, k) && self.wall_near(world, look, k, cx, py, sx, sy) {
                            look.below = below;
                            return false;
                        }
                    }
                    look.below = below;
                }
            }
        }
        true
    }

    fn clear(&mut self, world: &mut World, look: &mut Look, px: f64, py: f64) -> bool {
        let [sx, sy] = Ground::km_per_unit(world, to_lat(py));
        let rx = look.half / sx;
        if !self.clear_in(world, look, px, py, sx, sy) {
            return false;
        }
        if px - rx < 0.0 && !self.clear_in(world, look, px + X_TURN, py, sx, sy) {
            return false;
        }
        if px + rx > X_TURN && !self.clear_in(world, look, px - X_TURN, py, sx, sy) {
            return false;
        }
        true
    }

    /// Whether any of a leaf lies deeper than half the breadth from the enemy's ground.
    fn deep(&mut self, world: &mut World, look: &mut Look, n: i32) -> bool {
        if let Some(kept) = look.deep_kept.get(&n) {
            return *kept;
        }
        let half = look.half;
        let corner = self.tree.corners_of(n);
        let mx = (corner[0] + corner[2] + corner[4]) / 3.0;
        let my = (corner[1] + corner[3] + corner[5]) / 3.0;
        let [sx, sy] = Ground::km_per_unit(world, to_lat(my));
        let ex = (corner[2] - corner[0]) * sx;
        let ey = (corner[3] - corner[1]) * sy;
        let leg = sqrt(ex * ex + ey * ey);
        if 1.2 * leg <= half {
            for edge in 0..3 {
                let next = self.tree.nb[n as usize * 3 + edge];
                if next >= 0 && self.tree.flag[next as usize] & MIXED == 0 && self.enemy_of(world, look, next) {
                    look.deep_kept.insert(n, false);
                    return false;
                }
            }
        }
        if self.tree.flag[n as usize] & MIXED == 0 && LEG_TO_MIDDLE * leg >= half {
            look.deep_kept.insert(n, true);
            return true;
        }
        let mut open = self.clear(world, look, mx, my);
        if !open {
            let steps = min(16.0, ceil((4.0 * leg) / half)) as i64;
            let mut i = 0;
            while i < steps && !open {
                let mut j = 0;
                while i + j < steps && !open {
                    let u = (i as f64 + 1.0 / 3.0) / steps as f64;
                    let r = (j as f64 + 1.0 / 3.0) / steps as f64;
                    open = self.clear(world, look, corner[0] + u * (corner[2] - corner[0]) + r * (corner[4] - corner[0]), corner[1] + u * (corner[3] - corner[1]) + r * (corner[5] - corner[1]));
                    j += 1;
                }
                i += 1;
            }
        }
        look.deep_kept.insert(n, open);
        open
    }

    fn leaves_under(&self, n: i32, out: &mut Vec<i32>) {
        let kid = self.tree.kid[n as usize];
        if kid >= 0 {
            self.leaves_under(kid, out);
            self.leaves_under(kid + 1, out);
        } else {
            out.push(n);
        }
    }

    /// Ground a ring has all but closed round today (ground.js roomsClosed): of a holder's ground beside what was
    /// painted today, the rooms it is cut into where the ways out of them are narrower than `width_km`.
    pub fn rooms_closed(&mut self, world: &mut World, sides: &Sides, width_km: f64, most_km2: f64, most: usize) -> Vec<Room> {
        let half = width_km / 2.0;
        let mut found: Vec<Room> = Vec::new();
        let laid = self.today_laid.clone();
        if laid.is_empty() || !(half > 0.0) {
            return found;
        }
        let mut look = Look { sides, half, holder: 0, walls: HashMap::default(), deep_kept: HashMap::default(), regions: Vec::new(), borders: Vec::new(), below: Vec::new(), stack: Vec::new() };
        let mut room_of: HashMap<i32, i32> = HashMap::default();
        let mut taken: HashSet<i32> = HashSet::default();
        // The seeds: the holder's ground beside what each painter painted today, a holder's together, in the order found.
        let mut seeded: HashSet<i32> = HashSet::default();
        let mut groups: Vec<(u32, i32, Vec<(i32, u16)>)> = Vec::new();
        let mut leaves: Vec<i32> = Vec::new();
        let mut index = 0;
        while index < laid.len() {
            let code = laid[index + 1] as u16;
            let painter = self.names[code as usize];
            leaves.clear();
            self.leaves_under(laid[index], &mut leaves);
            index += 2;
            for &p in &leaves {
                if painter == 0 || !sides.together(self.holder_of_leaf(p), painter) {
                    continue;
                }
                for edge in 0..3 {
                    let seed = self.tree.nb[p as usize * 3 + edge];
                    if seed < 0 || seeded.contains(&seed) {
                        continue;
                    }
                    let holder = self.holder_of_leaf(seed);
                    if holder == 0 || !sides.hostile(painter, holder) {
                        continue;
                    }
                    look.holder = holder;
                    if self.kind_of(world, &mut look, seed) != 1 {
                        continue;
                    }
                    seeded.insert(seed);
                    match groups.iter_mut().find(|group| group.0 == holder) {
                        Some(group) => group.2.push((seed, code)),
                        None => {
                            let who = self.who_of_leaf(seed);
                            groups.push((holder, who, vec![(seed, code)]));
                        }
                    }
                }
            }
        }
        for (holder, holder_who, seeds) in groups {
            look.holder = holder;
            look.walls.clear();
            look.deep_kept.clear();
            let mut near: Vec<i32> = Vec::new();
            let mut origin: HashMap<i32, (f64, f64, u16, f64)> = HashMap::default();
            for &(seed, painter) in &seeds {
                let at = self.middle_of(seed);
                near.push(seed);
                let leg = self.leg_km(world, seed);
                origin.insert(seed, (at[0], at[1], painter, leg));
            }
            let reach = 1.5 * half;
            let mut cores: Vec<(i32, u16)> = Vec::new();
            let mut step = 0;
            while step < near.len() {
                let n = near[step];
                step += 1;
                let (ox, oy, painter, seed_leg) = origin[&n];
                let [sx, sy] = Ground::km_per_unit(world, to_lat(oy));
                let point = self.middle_of(n);
                let fx = (point[0] - ox) * sx;
                let fy = (point[1] - oy) * sy;
                let from_seed = sqrt(fx * fx + fy * fy);
                if from_seed + 0.75 * self.leg_km(world, n) + 1.12 * seed_leg > half && self.deep(world, &mut look, n) {
                    cores.push((n, painter));
                    continue;
                }
                for across in 0..3 {
                    let next = self.tree.nb[n as usize * 3 + across];
                    if next < 0 || origin.contains_key(&next) || self.kind_of(world, &mut look, next) != 1 {
                        continue;
                    }
                    let point = self.middle_of(next);
                    let dx = (point[0] - ox) * sx;
                    let dy = (point[1] - oy) * sy;
                    if dx * dx + dy * dy > reach * reach {
                        continue;
                    }
                    origin.insert(next, (ox, oy, painter, seed_leg));
                    near.push(next);
                }
            }
            for (core, painter) in cores {
                if room_of.contains_key(&core) || taken.contains(&core) {
                    continue;
                }
                // The room: deep leaves joined to it, till the way out is reached, or ground known open.
                let mut room = vec![core];
                let mut in_room: HashSet<i32> = HashSet::default();
                in_room.insert(core);
                let mut room_km2 = self.leaf_km2(world, core);
                let mut open = false;
                let mut step = 0;
                while step < room.len() && !open {
                    let n = room[step];
                    step += 1;
                    let mut across = 0;
                    while across < 3 && !open {
                        let next = self.tree.nb[n as usize * 3 + across];
                        across += 1;
                        if next < 0 || in_room.contains(&next) {
                            continue;
                        }
                        let kind = self.kind_of(world, &mut look, next);
                        if kind == 2 || room_of.get(&next) == Some(&-1) {
                            open = true;
                        } else if kind == 1 && self.deep(world, &mut look, next) {
                            in_room.insert(next);
                            room.push(next);
                            room_km2 += self.leaf_km2(world, next);
                            if room.len() > most || room_km2 > most_km2 {
                                open = true;
                            }
                        }
                    }
                }
                let number = if open { -1 } else { found.len() as i32 };
                for n in &room {
                    room_of.insert(*n, number);
                }
                if open {
                    continue;
                }
                // The ground round it, as far as half the breadth from it.
                let mut source: HashMap<i32, i32> = room.iter().map(|n| (*n, *n)).collect();
                let mut leaves = room.clone();
                let mut step = 0;
                while step < leaves.len() {
                    let n = leaves[step];
                    step += 1;
                    for across in 0..3 {
                        let next = self.tree.nb[n as usize * 3 + across];
                        if next < 0 || source.contains_key(&next) || room_of.contains_key(&next) || taken.contains(&next) || look.deep_kept.get(&next) == Some(&true) || self.kind_of(world, &mut look, next) != 1 {
                            continue;
                        }
                        let from = source[&n];
                        let point = self.middle_of(next);
                        let [nx, ny] = Ground::km_per_unit(world, to_lat(point[1]));
                        let w = self.tree.corners_of(from);
                        if km_to_triangle(point[0], point[1], &w, nx, ny) > half {
                            continue;
                        }
                        source.insert(next, from);
                        leaves.push(next);
                    }
                }
                // (And what of the holder's ground that leaves shut in, between it and the enemy's, too small to lead
                // anywhere.)
                let mut in_fill: HashSet<i32> = leaves.iter().copied().collect();
                let count = leaves.len();
                for step in 0..count {
                    for across in 0..3 {
                        let first = self.tree.nb[leaves[step] as usize * 3 + across];
                        if first < 0 || in_fill.contains(&first) || taken.contains(&first) || self.kind_of(world, &mut look, first) != 1 {
                            continue;
                        }
                        let mut shut = vec![first];
                        let mut seen: HashSet<i32> = HashSet::default();
                        seen.insert(first);
                        let mut closed = true;
                        let mut at2 = 0;
                        while at2 < shut.len() && closed {
                            let mut side = 0;
                            while side < 3 && closed {
                                let next = self.tree.nb[shut[at2] as usize * 3 + side];
                                side += 1;
                                if next < 0 || seen.contains(&next) || in_fill.contains(&next) {
                                    continue;
                                }
                                seen.insert(next);
                                let kind = self.kind_of(world, &mut look, next);
                                if kind == 2 || taken.contains(&next) {
                                    closed = false;
                                } else if kind == 1 {
                                    shut.push(next);
                                    if shut.len() > SHUT_MOST {
                                        closed = false;
                                    }
                                }
                            }
                            at2 += 1;
                        }
                        if !closed {
                            continue;
                        }
                        for n in shut {
                            in_fill.insert(n);
                            leaves.push(n);
                        }
                    }
                }
                let mut km2 = 0.0;
                let mut west = f64::INFINITY;
                let mut east = f64::NEG_INFINITY;
                let mut south = f64::INFINITY;
                let mut north = f64::NEG_INFINITY;
                for &n in &leaves {
                    taken.insert(n);
                    km2 += self.leaf_km2(world, n);
                    let w = self.tree.corners_of(n);
                    west = min(west, min3(w[0], w[2], w[4]));
                    east = max(east, max3(w[0], w[2], w[4]));
                    south = min(south, min3(w[1], w[3], w[5]));
                    north = max(north, max3(w[1], w[3], w[5]));
                }
                found.push(Room { holder: holder_who, to: painter, leaves, km2, box_: [to_lng(west), to_lat(south), to_lng(east), to_lat(north)] });
            }
        }
        found
    }
}
