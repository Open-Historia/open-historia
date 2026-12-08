/*! Open Historia — forces core: the ground tree, the whole map in right triangles halved where there is detail © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of src/runtime/forces/tree/bintree.js, and what that file says of the tree holds
// here word for word: a binary triangle tree kept conforming, a leaf one thing all through
// (its region, who holds its ground of it, whether a border runs through it, who holds its
// ground of the regions across that border), corners whole numbers of units and areas whole
// numbers of the finest triangles.
//
// It is kept as the JavaScript keeps it: the same arrays (a node's number here is its number
// there), halves made and let go in the same order, so that after the same calls the two
// trees are the same array for array (src/runtime/forces/core/forcesCore.test.js). Nothing is
// walked in an order a machine chooses: the lists are lists, and the few tables looked up by a
// key (a leaf's side, the map's squares) are only ever looked up, never gone through.

use crate::num::{floor, max, max3, min, min3, round};
use crate::places::Places;
use crate::project::{COLS, ROWS, SIDE, X_MOST, Y_MOST, flat, to_lat, to_lng, to_x, to_y};
use std::collections::HashMap;

pub const SEA: u16 = 0xffff;
pub const MIXED: u8 = 1;
pub const MAX_DEPTH: usize = 30;
pub const FRONT_DEPTH: u8 = 26;
pub const BORDER_DEPTH: u8 = 18;
const GRID: f64 = 65536.0;
const GRID_COLS: f64 = X_MOST / GRID;
pub const ROOTS: usize = (COLS * ROWS * 2) as usize;

const DX: [f64; 8] = [1.0, 1.0, 0.0, -1.0, -1.0, -1.0, 0.0, 1.0];
const DY: [f64; 8] = [0.0, 1.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0];

/// How far from its right angle to the middle of its long edge a triangle of a depth reaches along each axis.
#[inline(always)]
fn mag(depth: u8) -> f64 {
    (1u32 << (23 - (depth as u32 >> 1))) as f64
}

/// How many of the finest triangles one of a depth is.
#[inline(always)]
pub fn cells(depth: u8) -> i64 {
    1i64 << (MAX_DEPTH as u32 - depth as u32)
}

pub const TOP: f64 = 1073741824.0;

/// The finest triangle's area, in square kilometres.
pub fn cell_km2() -> f64 {
    let side_km = flat().side_km;
    (side_km * side_km) / 2.0 / TOP
}

#[inline(always)]
fn wrap_x(x: f64) -> f64 {
    if x < 0.0 {
        x + X_MOST
    } else if x >= X_MOST {
        x - X_MOST
    } else {
        x
    }
}

// ---- the map's borders, filed by place, once a map ------------------------------------------------------------------

/// The map as the tree reads it (bintree.js mapOf), with the places it is asked of.
pub struct World {
    pub places: Places,
    pub count: usize,
    pub flat: bool,
    pub x0: Vec<f64>,
    pub y0: Vec<f64>,
    pub x1: Vec<f64>,
    pub y1: Vec<f64>,
    pub a: Vec<u16>,
    pub b: Vec<u16>,
    pub edge_count: usize,
    grid: HashMap<i64, Vec<i32>>,
    boxes: Vec<Option<[f64; 4]>>,
    by_region: Option<Vec<Vec<i32>>>,
    met: Vec<u32>,
    looks: u32,
    base: Option<Tree>,
}

impl World {
    pub fn new(places: Places) -> World {
        let count = places.regions;
        let flat = places.measure.flat;
        let mut seen: HashMap<((i64, i64), (i64, i64)), Vec<u32>> = HashMap::new();
        let mut x0 = Vec::new();
        let mut y0 = Vec::new();
        let mut x1 = Vec::new();
        let mut y1 = Vec::new();
        let mut side_a: Vec<u16> = Vec::new();
        let mut side_b: Vec<u16> = Vec::new();
        for shape in &places.shapes {
            let index = shape.region as u16;
            for ring in &shape.rings {
                let (xs, ys) = (&ring.xs, &ring.ys);
                for at in 0..xs.len() {
                    let next = (at + 1) % xs.len();
                    let a = (round(xs[at] * 1e6) as i64, round(ys[at] * 1e6) as i64);
                    let b = (round(xs[next] * 1e6) as i64, round(ys[next] * 1e6) as i64);
                    if a == b {
                        continue;
                    }
                    let key = if a < b { (a, b) } else { (b, a) };
                    if let Some(known) = seen.get(&key) {
                        for edge in known {
                            let edge = *edge as usize;
                            if side_a[edge] != index && side_b[edge] == SEA {
                                side_b[edge] = index;
                            }
                        }
                        continue;
                    }
                    let mut made = Vec::with_capacity(1);
                    let mut turns = [0.0f64; 3];
                    let mut turn_count = 1;
                    if !flat && (xs[at] > 180.0 || xs[next] > 180.0) {
                        turns[turn_count] = -360.0;
                        turn_count += 1;
                    }
                    if !flat && (xs[at] < -180.0 || xs[next] < -180.0) {
                        turns[turn_count] = 360.0;
                        turn_count += 1;
                    }
                    for turn in &turns[..turn_count] {
                        made.push(side_a.len() as u32);
                        x0.push(to_x(xs[at] + turn));
                        y0.push(to_y(ys[at]));
                        x1.push(to_x(xs[next] + turn));
                        y1.push(to_y(ys[next]));
                        side_a.push(index);
                        side_b.push(SEA);
                    }
                    seen.insert(key, made);
                }
            }
        }
        drop(seen);
        let edge_count = side_a.len();
        let mut grid: HashMap<i64, Vec<i32>> = HashMap::new();
        for edge in 0..edge_count {
            let gx0 = floor(min(x0[edge], x1[edge]) / GRID);
            let gx1 = floor(max(x0[edge], x1[edge]) / GRID);
            let gy0 = floor(min(y0[edge], y1[edge]) / GRID);
            let gy1 = floor(max(y0[edge], y1[edge]) / GRID);
            let mut gy = gy0;
            while gy <= gy1 {
                let mut gx = gx0;
                while gx <= gx1 {
                    if !(gx < 0.0 || gx >= GRID_COLS || gy < 0.0) {
                        grid.entry((gy * GRID_COLS + gx) as i64).or_default().push(edge as i32);
                    }
                    gx += 1.0;
                }
                gy += 1.0;
            }
        }
        World { places, count, flat, x0, y0, x1, y1, a: side_a, b: side_b, edge_count, grid, boxes: vec![None; count], by_region: None, met: vec![0; edge_count], looks: 0, base: None }
    }

    #[inline]
    fn region_of(&mut self, x: f64, y: f64) -> u16 {
        let region = self.places.region_at(to_lng(wrap_x(x)), to_lat(y));
        if region < 0 { SEA } else { region as u16 }
    }

    #[inline]
    fn region_of_corners(&mut self, v: &[f64; 6]) -> u16 {
        self.region_of((v[0] + v[2] + v[4]) / 3.0, (v[1] + v[3] + v[5]) / 3.0)
    }

    /// Whether the map's borders run through a triangle; `list` is told the edges that do, where one is given.
    fn mix_of(&mut self, v: &[f64; 6], from: Option<&[i32]>, mut list: Option<&mut Vec<i32>>) -> bool {
        let west = min3(v[0], v[2], v[4]);
        let east = max3(v[0], v[2], v[4]);
        let south = min3(v[1], v[3], v[5]);
        let north = max3(v[1], v[3], v[5]);
        let mut mixed = false;
        if let Some(list) = list.as_deref_mut() {
            list.clear();
        }
        macro_rules! look {
            ($edge:expr) => {{
                let edge = $edge as usize;
                let ex0 = self.x0[edge];
                let ex1 = self.x1[edge];
                if !((ex0 < west && ex1 < west) || (ex0 > east && ex1 > east)) {
                    let ey0 = self.y0[edge];
                    let ey1 = self.y1[edge];
                    if !((ey0 < south && ey1 < south) || (ey0 > north && ey1 > north)) && edge_in(v, ex0, ey0, ex1, ey1) {
                        mixed = true;
                        if let Some(list) = list.as_deref_mut() {
                            list.push(edge as i32);
                        }
                    }
                }
            }};
        }
        if let Some(from) = from {
            for edge in from {
                look!(*edge);
                if mixed && list.is_none() {
                    return true;
                }
            }
            return mixed;
        }
        let gx0 = max(0.0, floor(west / GRID));
        let gx1 = min(GRID_COLS - 1.0, floor(east / GRID));
        let gy0 = max(0.0, floor(south / GRID));
        let gy1 = floor(north / GRID);
        let many = !(gx0 == gx1 && gy0 == gy1);
        if many {
            self.looks = self.looks.wrapping_add(1);
            if self.looks == 0 {
                self.met.fill(0);
                self.looks = 1;
            }
        }
        let looks = self.looks;
        let mut gy = gy0;
        while gy <= gy1 {
            let mut gx = gx0;
            while gx <= gx1 {
                // (The bucket is taken out while it is read: nothing here files an edge.)
                let key = (gy * GRID_COLS + gx) as i64;
                if let Some(bucket) = self.grid.get_mut(&key).map(std::mem::take) {
                    for at in 0..bucket.len() {
                        let edge = bucket[at];
                        if many {
                            if self.met[edge as usize] == looks {
                                continue;
                            }
                            self.met[edge as usize] = looks;
                        }
                        if list.is_none() && mixed {
                            break;
                        }
                        look!(edge);
                    }
                    *self.grid.get_mut(&key).unwrap() = bucket;
                    if list.is_none() && mixed {
                        return true;
                    }
                }
                gx += 1.0;
            }
            gy += 1.0;
        }
        mixed
    }

    /// The map's borders and coasts that bound each region, once a map.
    fn edges_of_region(&mut self, region: usize) -> Vec<i32> {
        if self.by_region.is_none() {
            let mut lists: Vec<Vec<i32>> = vec![Vec::new(); self.count];
            for edge in 0..self.edge_count {
                let (a, b) = (self.a[edge], self.b[edge]);
                if a != SEA {
                    lists[a as usize].push(edge as i32);
                }
                if b != SEA && b != a {
                    lists[b as usize].push(edge as i32);
                }
            }
            self.by_region = Some(lists);
        }
        self.by_region.as_ref().unwrap().get(region).cloned().unwrap_or_default()
    }

    /// A region's box on the flat world, in units: [west, south, east, north], in the region's own turn of the world.
    pub fn region_box(&mut self, region: usize) -> [f64; 4] {
        if let Some(known) = self.boxes[region] {
            return known;
        }
        let mut west = f64::INFINITY;
        let mut east = f64::NEG_INFINITY;
        let mut south = f64::INFINITY;
        let mut north = f64::NEG_INFINITY;
        let (first, last) = self.places.shapes_of[region];
        for shape in &self.places.shapes[first as usize..last as usize] {
            west = min(west, to_x(shape.west));
            east = max(east, to_x(shape.east));
            south = min(south, to_y(shape.south));
            north = max(north, to_y(shape.north));
        }
        let made = [west - 2.0, south - 2.0, east + 2.0, north + 2.0];
        self.boxes[region] = Some(made);
        made
    }

    /// The tree of the map as nobody has painted it, made once a map and copied for each ground.
    pub fn base_tree(&mut self) -> Tree {
        if self.base.is_none() {
            let made = Tree::base(self);
            self.base = Some(made);
        }
        self.base.as_ref().unwrap().clone()
    }
}

// ---- geometry --------------------------------------------------------------------------------------------------------

#[inline(always)]
fn orient(ax: f64, ay: f64, bx: f64, by: f64, px: f64, py: f64) -> f64 {
    (bx - ax) * (py - ay) - (by - ay) * (px - ax)
}

#[inline]
fn in_triangle(v: &[f64; 6], px: f64, py: f64) -> bool {
    let one = orient(v[0], v[1], v[2], v[3], px, py);
    let two = orient(v[2], v[3], v[4], v[5], px, py);
    let three = orient(v[4], v[5], v[0], v[1], px, py);
    (one >= 0.0 && two >= 0.0 && three >= 0.0) || (one <= 0.0 && two <= 0.0 && three <= 0.0)
}

#[inline]
fn on_stretch(px: f64, py: f64, qx: f64, qy: f64, rx: f64, ry: f64) -> bool {
    min(px, qx) <= rx && rx <= max(px, qx) && min(py, qy) <= ry && ry <= max(py, qy)
}

fn segments_meet(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, dx: f64, dy: f64) -> bool {
    let d1 = orient(cx, cy, dx, dy, ax, ay);
    let d2 = orient(cx, cy, dx, dy, bx, by);
    let d3 = orient(ax, ay, bx, by, cx, cy);
    let d4 = orient(ax, ay, bx, by, dx, dy);
    if ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0)) {
        return true;
    }
    (d1 == 0.0 && on_stretch(cx, cy, dx, dy, ax, ay)) || (d2 == 0.0 && on_stretch(cx, cy, dx, dy, bx, by)) || (d3 == 0.0 && on_stretch(ax, ay, bx, by, cx, cy)) || (d4 == 0.0 && on_stretch(ax, ay, bx, by, dx, dy))
}

/// Whether an edge of the map runs through a triangle (or lies in it).
fn edge_in(v: &[f64; 6], px: f64, py: f64, qx: f64, qy: f64) -> bool {
    if in_triangle(v, px, py) || in_triangle(v, qx, qy) {
        return true;
    }
    segments_meet(px, py, qx, qy, v[0], v[1], v[2], v[3]) || segments_meet(px, py, qx, qy, v[2], v[3], v[4], v[5]) || segments_meet(px, py, qx, qy, v[4], v[5], v[0], v[1])
}

#[inline]
fn root_of(x: f64, y: f64) -> i32 {
    if !(x >= 0.0 && x < X_MOST && y >= 0.0 && y <= Y_MOST) {
        return -1;
    }
    let col = floor(x / SIDE);
    let row = min((ROWS - 1) as f64, floor(y / SIDE));
    let u = x - col * SIDE;
    let w = y - row * SIDE;
    ((row * COLS as f64 + col) * 2.0 + (if u + w <= SIDE { 0.0 } else { 1.0 })) as i32
}

// ---- the tree --------------------------------------------------------------------------------------------------------

pub const WAIT: i32 = -1;
pub const NEVER: i32 = -2;
pub const JOINED: i32 = 1;

#[derive(Clone)]
pub struct Tree {
    pub size: usize,
    pub free: Vec<i32>,
    pub kid: Vec<i32>,
    pub up: Vec<i32>,
    pub nb: Vec<i32>,
    pub ax: Vec<i32>,
    pub ay: Vec<i32>,
    pub dir: Vec<u8>,
    pub depth: Vec<u8>,
    pub reg: Vec<u16>,
    pub hold: Vec<u16>,
    pub flag: Vec<u8>,
    /// Of each region, the finest triangles its leaves come to.
    pub region_cells: Vec<i64>,
    /// Of each region, the finest triangles each holder but the one in the records holds, in the order they came to hold any.
    pub held: Vec<Vec<(u16, i64)>>,
    /// Of a leaf a border runs through, who holds its ground of each other region it reaches into.
    pub side: HashMap<i32, Vec<(u16, u16)>>,
    /// Of each region, how many leaves of other regions hold ground of it painted.
    pub sides: Vec<i32>,
    pub cut: Vec<bool>,
    /// The nodes halved since it was last emptied, where asked (split's `onSplit`).
    pub split_log: Vec<i32>,
    scratch_list: Vec<i32>,
    seen: Vec<u32>,
    seen_now: u32,
}

impl Tree {
    fn empty(count: usize) -> Tree {
        Tree {
            size: 0,
            free: Vec::new(),
            kid: Vec::new(),
            up: Vec::new(),
            nb: Vec::new(),
            ax: Vec::new(),
            ay: Vec::new(),
            dir: Vec::new(),
            depth: Vec::new(),
            reg: Vec::new(),
            hold: Vec::new(),
            flag: Vec::new(),
            region_cells: vec![0; count],
            held: vec![Vec::new(); count],
            side: HashMap::new(),
            sides: vec![0; count],
            cut: vec![false; count],
            split_log: Vec::new(),
            scratch_list: Vec::new(),
            seen: Vec::new(),
            seen_now: 0,
        }
    }

    fn grow(&mut self, need: usize) {
        if need <= self.kid.len() {
            return;
        }
        self.kid.resize(need, 0);
        self.up.resize(need, 0);
        self.nb.resize(need * 3, 0);
        self.ax.resize(need, 0);
        self.ay.resize(need, 0);
        self.dir.resize(need, 0);
        self.depth.resize(need, 0);
        self.reg.resize(need, 0);
        self.hold.resize(need, 0);
        self.flag.resize(need, 0);
    }

    /// The tree of a map as nobody has painted it (bintree.js baseTree).
    fn base(world: &mut World) -> Tree {
        let mut t = Tree::empty(world.count);
        t.grow(ROOTS);
        t.size = ROOTS;
        for row in 0..ROWS {
            for col in 0..COLS {
                let root = ((row * COLS + col) * 2) as usize;
                for half in 0..2usize {
                    let n = root + half;
                    t.kid[n] = -1;
                    t.up[n] = -1;
                    t.ax[n] = col * SIDE as i32 + half as i32 * SIDE as i32;
                    t.ay[n] = row * SIDE as i32 + half as i32 * SIDE as i32;
                    t.dir[n] = if half == 0 { 1 } else { 5 };
                    t.depth[n] = 0;
                    let v = t.corners_of(n as i32);
                    t.flag[n] = if world.mix_of(&v, None, None) { MIXED } else { 0 };
                    t.reg[n] = world.region_of_corners(&v);
                }
            }
        }
        for n in 0..ROOTS {
            for edge in 0..3 {
                t.nb[n * 3 + edge] = t.across_by_place(world, n as i32, edge);
            }
        }
        t
    }

    /// A node's corners: [ax, ay, lx, ly, rx, ry], its right angle A and its long edge from L to R.
    #[inline(always)]
    pub fn corners_of(&self, n: i32) -> [f64; 6] {
        let n = n as usize;
        let m = mag(self.depth[n]);
        let dir = self.dir[n] as usize;
        let hx = DX[dir] * m;
        let hy = DY[dir] * m;
        let ax = self.ax[n] as f64;
        let ay = self.ay[n] as f64;
        [ax, ay, ax + hx - hy, ay + hy + hx, ax + hx + hy, ay + hy - hx]
    }

    /// The leaf a place lies in (x, y in units; x of any turn of the world), or -1 off the world.
    #[inline]
    pub fn locate(&self, x: f64, y: f64) -> i32 {
        let px = wrap_x(x);
        let mut n = root_of(px, y);
        if n < 0 {
            return -1;
        }
        loop {
            let at = n as usize;
            let kid = self.kid[at];
            if kid < 0 {
                return n;
            }
            let m = mag(self.depth[at]);
            let d = self.dir[at] as usize;
            let side = DX[d] * m * (y - self.ay[at] as f64) - DY[d] * m * (px - self.ax[at] as f64);
            n = if side >= 0.0 { kid } else { kid + 1 };
        }
    }

    #[inline]
    fn holds(&self, n: i32, x: f64, y: f64) -> bool {
        in_triangle(&self.corners_of(n), x, y)
    }

    #[inline]
    fn holds_all(&self, k: i32, west: f64, south: f64, east: f64, north: f64) -> bool {
        self.holds(k, west, south) && self.holds(k, east, south) && self.holds(k, west, north) && self.holds(k, east, north)
    }

    /// The deepest node whose triangle holds the whole of a box (in units), or -1 where no root does.
    pub fn node_holding(&self, west: f64, south: f64, east: f64, north: f64) -> i32 {
        let mut n = root_of((west + east) / 2.0, (south + north) / 2.0);
        if n < 0 || !self.holds_all(n, west, south, east, north) {
            return -1;
        }
        loop {
            let c = self.kid[n as usize];
            if c < 0 {
                return n;
            }
            if self.holds_all(c, west, south, east, north) {
                n = c;
            } else if self.holds_all(c + 1, west, south, east, north) {
                n = c + 1;
            } else {
                return n;
            }
        }
    }

    fn across_by_place(&self, world: &World, n: i32, edge: usize) -> i32 {
        let v = self.corners_of(n);
        let dir = self.dir[n as usize] as usize;
        let (x, y, out) = if edge == 0 {
            ((v[2] + v[4]) / 2.0, (v[3] + v[5]) / 2.0, dir)
        } else if edge == 1 {
            ((v[0] + v[2]) / 2.0, (v[1] + v[3]) / 2.0, (dir + 3) & 7)
        } else {
            ((v[0] + v[4]) / 2.0, (v[1] + v[5]) / 2.0, (dir + 5) & 7)
        };
        let px = x + DX[out] * 0.25;
        if world.flat && (px < 0.0 || px >= X_MOST) {
            return -1;
        }
        self.locate(px, y + DY[out] * 0.25)
    }

    fn add_held(&mut self, region: u16, hold: u16, cells: i64) {
        if hold == 0 || region == SEA {
            return;
        }
        let each = &mut self.held[region as usize];
        match each.iter().position(|entry| entry.0 == hold) {
            Some(at) => {
                let now = each[at].1 + cells;
                if now > 0 {
                    each[at].1 = now;
                } else {
                    each.remove(at);
                }
            }
            None => {
                if cells > 0 {
                    each.push((hold, cells));
                }
            }
        }
    }

    #[inline]
    fn add_region(&mut self, region: u16, cells: i64) {
        if region != SEA {
            self.region_cells[region as usize] += cells;
        }
    }

    #[inline]
    fn side_of(&self, n: i32, region: u16) -> u16 {
        match self.side.get(&n) {
            Some(each) => each.iter().find(|entry| entry.0 == region).map(|entry| entry.1).unwrap_or(0),
            None => 0,
        }
    }

    /// Who holds a leaf's ground of a region: its hold where it is that region's leaf, else its side's (0 none).
    #[inline]
    pub fn hold_in(&self, n: i32, region: u16) -> u16 {
        if self.reg[n as usize] == region { self.hold[n as usize] } else if self.side.is_empty() { 0 } else { self.side_of(n, region) }
    }

    /// A leaf's ground of another region than its own given a holder.
    pub fn set_side(&mut self, n: i32, region: u16, hold: u16) {
        let was = self.side_of(n, region);
        if was == hold {
            return;
        }
        if hold == 0 {
            let each = self.side.get_mut(&n).unwrap();
            let at = each.iter().position(|entry| entry.0 == region).unwrap();
            each.remove(at);
            if each.is_empty() {
                self.side.remove(&n);
            }
        } else {
            let each = self.side.entry(n).or_default();
            match each.iter().position(|entry| entry.0 == region) {
                Some(at) => each[at].1 = hold,
                None => each.push((region, hold)),
            }
        }
        if (region as usize) < self.sides.len() {
            self.sides[region as usize] += if hold == 0 { -1 } else if was == 0 { 1 } else { 0 };
        }
    }

    /// Whether any of a region's ground is painted.
    #[inline]
    pub fn any_painted(&self, region: u16) -> bool {
        let region = region as usize;
        region < self.held.len() && (!self.held[region].is_empty() || self.sides[region] > 0)
    }

    fn halve(&mut self, n: i32) -> i32 {
        let c = match self.free.pop() {
            Some(c) => c,
            None => {
                let c = self.size;
                self.grow(c + 2);
                self.size = c + 2;
                c as i32
            }
        };
        let at = n as usize;
        let depth = self.depth[at] + 1;
        let m = mag(self.depth[at]);
        let dir = self.dir[at];
        let mx = self.ax[at] + (DX[dir as usize] * m) as i32;
        let my = self.ay[at] + (DY[dir as usize] * m) as i32;
        for half in 0..2u8 {
            let k = c as usize + half as usize;
            self.kid[k] = -1;
            self.up[k] = n;
            self.ax[k] = mx;
            self.ay[k] = my;
            self.dir[k] = (dir + (if half == 0 { 3 } else { 5 })) & 7;
            self.depth[k] = depth;
            self.reg[k] = self.reg[at];
            self.hold[k] = self.hold[at];
            self.flag[k] = self.flag[at];
        }
        self.kid[at] = c;
        c
    }

    /// The regions a leaf reaches into: its own and those either side of each border through it.
    pub fn regions_in(&mut self, world: &mut World, n: i32, found: &mut Vec<u16>) {
        found.clear();
        let own = self.reg[n as usize];
        if own != SEA {
            found.push(own);
        }
        if self.flag[n as usize] & MIXED == 0 {
            return;
        }
        let v = self.corners_of(n);
        let mut list = std::mem::take(&mut self.scratch_list);
        world.mix_of(&v, None, Some(&mut list));
        for edge in &list {
            for region in [world.a[*edge as usize], world.b[*edge as usize]] {
                if region != SEA && !found.contains(&region) {
                    found.push(region);
                }
            }
        }
        self.scratch_list = list;
        found.sort_unstable();
    }

    /// The map's borders and coasts that run through a leaf: their edges' numbers.
    pub fn borders_in(&mut self, world: &mut World, n: i32, list: &mut Vec<i32>) {
        list.clear();
        if self.flag[n as usize] & MIXED != 0 {
            let v = self.corners_of(n);
            world.mix_of(&v, None, Some(list));
        }
    }

    fn divide(&mut self, world: &mut World, n: i32) -> i32 {
        let c = self.halve(n);
        let at = n as usize;
        if self.flag[at] & MIXED == 0 {
            return c;
        }
        let cells = cells(self.depth[c as usize]);
        let parent_reg = self.reg[at];
        let parent_hold = self.hold[at];
        let parent_side: Option<Vec<(u16, u16)>> = self.side.get(&n).cloned();
        self.add_region(parent_reg, -2 * cells);
        self.add_held(parent_reg, parent_hold, -2 * cells);
        if let Some(each) = &parent_side {
            for (region, _) in each {
                self.set_side(n, *region, 0);
            }
        }
        let held_of = |region: u16| -> u16 {
            if region == parent_reg {
                parent_hold
            } else {
                parent_side.as_ref().and_then(|each| each.iter().find(|entry| entry.0 == region)).map(|entry| entry.1).unwrap_or(0)
            }
        };
        let mut regions: Vec<u16> = Vec::new();
        for half in 0..2 {
            let k = c + half;
            let ku = k as usize;
            let v = self.corners_of(k);
            let mixed = world.mix_of(&v, None, None);
            self.flag[ku] = if mixed { MIXED } else { 0 };
            self.reg[ku] = world.region_of_corners(&v);
            self.hold[ku] = if self.reg[ku] == SEA { 0 } else { held_of(self.reg[ku]) };
            let (reg, hold) = (self.reg[ku], self.hold[ku]);
            self.add_region(reg, cells);
            self.add_held(reg, hold, cells);
            if mixed && (parent_side.is_some() || (parent_hold != 0 && reg != parent_reg)) {
                self.regions_in(world, k, &mut regions);
                for region in &regions {
                    if *region != reg && held_of(*region) != 0 {
                        self.set_side(k, *region, held_of(*region));
                    }
                }
            }
        }
        c
    }

    #[inline]
    fn relink(&mut self, x: i32, from: i32, to: i32) {
        if x < 0 {
            return;
        }
        let base = x as usize * 3;
        for edge in 0..3 {
            if self.nb[base + edge] == from {
                self.nb[base + edge] = to;
                return;
            }
        }
    }

    fn link_halves(&mut self, n: i32, c: i32, b: i32, d: i32) {
        let left = self.nb[n as usize * 3 + 1];
        let right = self.nb[n as usize * 3 + 2];
        let cu = c as usize;
        self.nb[cu * 3] = left;
        self.nb[cu * 3 + 1] = c + 1;
        self.nb[cu * 3 + 2] = if b >= 0 { d + 1 } else { -1 };
        self.nb[(cu + 1) * 3] = right;
        self.nb[(cu + 1) * 3 + 1] = if b >= 0 { d } else { -1 };
        self.nb[(cu + 1) * 3 + 2] = c;
        self.relink(left, n, c);
        self.relink(right, n, c + 1);
    }

    /// A leaf halved keeping the tree conforming. `log`: every node halved is added to `split_log`.
    pub fn split(&mut self, world: &mut World, n: i32, log: bool) {
        if self.kid[n as usize] >= 0 {
            return;
        }
        let mut b = self.nb[n as usize * 3];
        if b >= 0 && self.depth[b as usize] < self.depth[n as usize] {
            self.split(world, b, log);
            b = self.nb[n as usize * 3];
        }
        let c = self.divide(world, n);
        let mut d = -1;
        if b >= 0 {
            d = self.divide(world, b);
        }
        self.link_halves(n, c, b, d);
        if b >= 0 {
            self.link_halves(b, d, n, c);
        }
        if log {
            self.split_log.push(n);
            if b >= 0 {
                self.split_log.push(b);
            }
        }
    }

    /// Whether a node's two halves may be one leaf again: (the flag the whole would have, else WAIT or NEVER; the region the whole is of).
    fn joinable(&mut self, world: &mut World, n: i32, joined_region: &mut u16) -> i32 {
        let c = self.kid[n as usize];
        if c < 0 || self.kid[c as usize] >= 0 || self.kid[c as usize + 1] >= 0 {
            return WAIT;
        }
        let cu = c as usize;
        if self.hold[cu] != self.hold[cu + 1] || (!self.side.is_empty() && (self.side.contains_key(&c) || self.side.contains_key(&(c + 1)))) {
            return WAIT;
        }
        *joined_region = self.reg[cu];
        if (self.flag[cu] | self.flag[cu + 1]) & MIXED == 0 && self.reg[cu] == self.reg[cu + 1] {
            return 0;
        }
        if self.hold[cu] != 0 {
            return WAIT;
        }
        let v = self.corners_of(n);
        let mixed = world.mix_of(&v, None, None);
        if mixed && self.depth[n as usize] < BORDER_DEPTH {
            return NEVER;
        }
        *joined_region = world.region_of_corners(&v);
        if mixed { MIXED as i32 } else { 0 }
    }

    fn join(&mut self, n: i32, flag: u8, region: u16) {
        let c = self.kid[n as usize];
        let cu = c as usize;
        let cells = cells(self.depth[cu]);
        for half in 0..2 {
            let (reg, hold) = (self.reg[cu + half], self.hold[cu + half]);
            self.add_region(reg, -cells);
            self.add_held(reg, hold, -cells);
        }
        let left = self.nb[cu * 3];
        let right = self.nb[(cu + 1) * 3];
        let at = n as usize;
        self.nb[at * 3 + 1] = left;
        self.nb[at * 3 + 2] = right;
        self.relink(left, c, n);
        self.relink(right, c + 1, n);
        self.reg[at] = region;
        self.hold[at] = self.hold[cu];
        self.flag[at] = flag;
        let (reg, hold) = (self.reg[at], self.hold[at]);
        self.add_region(reg, 2 * cells);
        self.add_held(reg, hold, 2 * cells);
        self.kid[at] = -1;
        self.free.push(c);
    }

    fn partner_of(&self, n: i32) -> i32 {
        let mut x = self.nb[self.kid[n as usize] as usize * 3 + 2];
        if x < 0 {
            return -1;
        }
        let depth = self.depth[n as usize];
        while self.depth[x as usize] > depth + 1 {
            x = self.up[x as usize];
        }
        if self.depth[x as usize] == depth + 1 { self.up[x as usize] } else { -1 }
    }

    /// A node's halves joined again, with those of the node across its long edge, where both may be: (JOINED, else
    /// WAIT or NEVER; the node across; the node whose halves are to be joined first, where it waits on them, else -1).
    pub fn merge(&mut self, world: &mut World, n: i32) -> (i32, i32, i32) {
        let mut region = 0u16;
        let flag = self.joinable(world, n, &mut region);
        if flag < 0 {
            return (flag, -1, if flag == WAIT && self.kid[n as usize] >= 0 { n } else { -1 });
        }
        let b = self.partner_of(n);
        let mut other = -1;
        let mut other_region = region;
        if b >= 0 {
            other = self.joinable(world, b, &mut other_region);
            if other < 0 {
                return (other, b, if other == WAIT && self.kid[b as usize] >= 0 { b } else { -1 });
            }
        }
        self.join(n, flag as u8, region);
        if b >= 0 {
            self.join(b, other as u8, other_region);
        }
        self.nb[n as usize * 3] = b;
        if b >= 0 {
            self.nb[b as usize * 3] = n;
        }
        (JOINED, b, -1)
    }

    /// Nodes joined where they may be, the deepest first, and their parents after them. Returns how many were joined.
    pub fn merge_all(&mut self, world: &mut World, nodes: &[i32]) -> usize {
        let mut next: Vec<i32> = nodes.to_vec();
        let mut joined = 0usize;
        let mut tried = vec![false; self.size];
        let mut queued = vec![0u8; self.size];
        let mut by_depth: Vec<Vec<i32>> = vec![Vec::new(); MAX_DEPTH + 2];
        let mut round = 0u8;
        while round < 8 && !next.is_empty() {
            round += 1;
            for bucket in by_depth.iter_mut() {
                bucket.clear();
            }
            macro_rules! queue {
                ($n:expr) => {{
                    let n: i32 = $n;
                    if n >= 0 && (n as usize) < self.size && queued[n as usize] != round && self.kid[n as usize] >= 0 {
                        queued[n as usize] = round;
                        by_depth[self.depth[n as usize] as usize].push(n);
                    }
                }};
            }
            for n in &next {
                queue!(*n);
            }
            let mut waiting: Vec<i32> = Vec::new();
            let mut later: Vec<i32> = Vec::new();
            let mut now = 0usize;
            let mut depth = by_depth.len();
            while depth > 0 {
                depth -= 1;
                let mut at = 0;
                while at < by_depth[depth].len() {
                    let n = by_depth[depth][at];
                    at += 1;
                    if self.kid[n as usize] < 0 {
                        queue!(self.up[n as usize]);
                        continue;
                    }
                    tried[n as usize] = true;
                    let (done, partner, stuck) = self.merge(world, n);
                    if stuck >= 0 {
                        let kid = self.kid[stuck as usize];
                        for each in [kid, kid + 1] {
                            if self.kid[each as usize] >= 0 && !tried[each as usize] {
                                later.push(each);
                            }
                        }
                    }
                    if done == JOINED {
                        now += 1;
                        queue!(self.up[n as usize]);
                        if partner >= 0 {
                            queue!(self.up[partner as usize]);
                        }
                    } else if done == WAIT {
                        waiting.push(n);
                    }
                }
            }
            joined += now;
            next = if later.is_empty() {
                Vec::new()
            } else {
                later.extend_from_slice(&waiting);
                later
            };
        }
        joined
    }

    /// A leaf's holder changed, its totals kept.
    pub fn set_hold(&mut self, n: i32, hold: u16) {
        let at = n as usize;
        let was = self.hold[at];
        if was == hold {
            return;
        }
        let cells = cells(self.depth[at]);
        let reg = self.reg[at];
        self.add_held(reg, was, -cells);
        self.add_held(reg, hold, cells);
        self.hold[at] = hold;
    }

    /// A leaf's ground of a region given a holder: its hold where it is that region's leaf, else its side.
    #[inline]
    pub fn set_hold_in(&mut self, n: i32, region: u16, hold: u16) {
        if self.reg[n as usize] == region {
            self.set_hold(n, hold);
        } else {
            self.set_side(n, region, hold);
        }
    }

    /// Whether a leaf is coarser than the map's borders through it ask.
    #[inline(always)]
    pub fn uncut(&self, n: i32) -> bool {
        self.flag[n as usize] & MIXED != 0 && self.depth[n as usize] < BORDER_DEPTH
    }

    /// A region's leaves cut as the map's borders ask, the first time its ground is painted or read.
    pub fn cut_region(&mut self, world: &mut World, region: i32) {
        if region < 0 || region as usize >= self.cut.len() || self.cut[region as usize] {
            return;
        }
        self.cut[region as usize] = true;
        let mine = world.edges_of_region(region as usize);
        if mine.is_empty() {
            return;
        }
        let [west, south, east, north] = world.region_box(region as usize);
        let mut lists: Vec<Vec<i32>> = vec![mine];
        let mut todo: Vec<(i32, usize)> = Vec::new();
        let mut leaves = Vec::new();
        self.leaves_in(west, south, east, north, &mut leaves);
        for n in leaves {
            if self.uncut(n) {
                todo.push((n, 0));
            }
        }
        let mut list = Vec::new();
        while let Some((n, from)) = todo.pop() {
            let kid = self.kid[n as usize];
            if kid >= 0 {
                // (As the JavaScript's list has them: the second half is looked at first.)
                todo.push((kid, from));
                todo.push((kid + 1, from));
                continue;
            }
            if !self.uncut(n) {
                continue;
            }
            let v = self.corners_of(n);
            world.mix_of(&v, Some(&lists[from]), Some(&mut list));
            if list.is_empty() {
                continue;
            }
            self.split(world, n, false);
            lists.push(list.clone());
            let edges = lists.len() - 1;
            let kid = self.kid[n as usize];
            todo.push((kid, edges));
            todo.push((kid + 1, edges));
        }
    }

    // ---- walking it --------------------------------------------------------------------------------------------------

    /// Every leaf whose triangle meets a box (in units; the box may reach past the 180th meridian), in the tree's order, each once.
    pub fn leaves_in(&mut self, west: f64, south: f64, east: f64, north: f64, out: &mut Vec<i32>) {
        out.clear();
        let mut pieces: [[f64; 2]; 2] = [[0.0; 2]; 2];
        let mut count = 1;
        pieces[0] = if east - west >= X_MOST { [0.0, X_MOST] } else { [west, east] };
        if west < 0.0 {
            pieces[0] = [0.0, east];
            pieces[1] = [west + X_MOST, X_MOST];
            count = 2;
        } else if east > X_MOST {
            pieces[0] = [0.0, east - X_MOST];
            pieces[1] = [west, X_MOST];
            count = 2;
        }
        let once = count > 1;
        if once {
            self.begin_seen();
        }
        let mut stack: Vec<i32> = (0..ROOTS as i32).rev().collect();
        while let Some(n) = stack.pop() {
            let v = self.corners_of(n);
            let left = min3(v[0], v[2], v[4]);
            let right = max3(v[0], v[2], v[4]);
            if max3(v[1], v[3], v[5]) < south || min3(v[1], v[3], v[5]) > north {
                continue;
            }
            if !pieces[..count].iter().any(|piece| !(right < piece[0] || left > piece[1])) {
                continue;
            }
            let c = self.kid[n as usize];
            if c < 0 {
                if once {
                    if self.seen[n as usize] == self.seen_now {
                        continue;
                    }
                    self.seen[n as usize] = self.seen_now;
                }
                out.push(n);
            } else {
                stack.push(c + 1);
                stack.push(c);
            }
        }
    }

    /// A fresh round of marks, one a node (what the JavaScript keeps a Set for).
    pub fn begin_seen(&mut self) {
        if self.seen.len() < self.size {
            self.seen.resize(self.size, 0);
        }
        self.seen_now = self.seen_now.wrapping_add(1);
        if self.seen_now == 0 {
            self.seen.fill(0);
            self.seen_now = 1;
        }
    }

    /// Whether a node was marked this round; it is now.
    #[inline(always)]
    pub fn mark_seen(&mut self, n: i32) -> bool {
        let at = n as usize;
        if self.seen[at] == self.seen_now {
            return true;
        }
        self.seen[at] = self.seen_now;
        false
    }

    /// The leaves joined to some first ones across their edges, through those a test says yes to, the first ones too
    /// only where it does: in the order they were reached.
    pub fn flood<F: FnMut(&Tree, i32) -> bool>(&mut self, starts: &[i32], mut ok: F, out: &mut Vec<i32>) {
        out.clear();
        self.begin_seen();
        for n in starts {
            if *n < 0 || self.mark_seen(*n) {
                continue;
            }
            if ok(self, *n) {
                out.push(*n);
            }
        }
        let mut at = 0;
        while at < out.len() {
            let n = out[at] as usize;
            at += 1;
            for edge in 0..3 {
                let next = self.nb[n * 3 + edge];
                if next < 0 || self.mark_seen(next) {
                    continue;
                }
                if ok(self, next) {
                    out.push(next);
                }
            }
        }
    }

    /// How many leaves there are.
    pub fn leaves(&self) -> usize {
        (self.size - 2 * self.free.len() + ROOTS) / 2
    }

    // ---- a leaf's name -----------------------------------------------------------------------------------------------

    /// A node as a number: its root, and the halves taken from it written as a fraction of 2 to the 30th.
    pub fn code_of(&self, n: i32) -> f64 {
        let mut pos: i64 = 0;
        let mut k = n as usize;
        while self.up[k] >= 0 {
            let parent = self.up[k] as usize;
            if k as i32 != self.kid[parent] {
                pos += cells(self.depth[k]);
            }
            k = parent;
        }
        k as f64 * TOP + pos as f64
    }

    /// The node a code names, made where the tree is coarser there.
    pub fn ensure(&mut self, world: &mut World, code: f64, depth: u8, log: bool) -> i32 {
        let mut n = floor(code / TOP) as i32;
        let mut pos = code - n as f64 * TOP;
        for at in 0..depth {
            if self.kid[n as usize] < 0 {
                self.split(world, n, log);
            }
            let half = cells(at) as f64 / 2.0;
            if pos >= half {
                pos -= half;
                n = self.kid[n as usize] + 1;
            } else {
                n = self.kid[n as usize];
            }
        }
        n
    }

    /// Everything the tree is, as two numbers: two trees of the same numbers are the same tree, array for array.
    /// (Whole numbers of 32 bits taken in one order, so that the JavaScript can make the same of its own tree:
    /// src/runtime/forces/core/reference.js treeHash.)
    pub fn hash(&self) -> [u32; 2] {
        let mut h = Hash2::new();
        h.word(self.size as u32);
        for n in 0..self.size {
            h.word(self.kid[n] as u32);
            h.word(self.up[n] as u32);
            h.word(self.nb[n * 3] as u32);
            h.word(self.nb[n * 3 + 1] as u32);
            h.word(self.nb[n * 3 + 2] as u32);
            h.word(self.ax[n] as u32);
            h.word(self.ay[n] as u32);
            h.word(((self.dir[n] as u32) << 8) | self.depth[n] as u32);
            h.word(((self.reg[n] as u32) << 16) | self.hold[n] as u32);
            h.word(self.flag[n] as u32);
        }
        h.word(self.free.len() as u32);
        for c in &self.free {
            h.word(*c as u32);
        }
        for (region, cells) in self.region_cells.iter().enumerate() {
            if *cells != 0 {
                h.word(region as u32);
                h.wide(*cells);
            }
        }
        for (region, each) in self.held.iter().enumerate() {
            for (hold, cells) in each {
                h.word(region as u32);
                h.word(*hold as u32);
                h.wide(*cells);
            }
        }
        let mut sided: Vec<&i32> = self.side.keys().collect();
        sided.sort_unstable();
        for n in sided {
            for (region, hold) in &self.side[n] {
                h.word(*n as u32);
                h.word(*region as u32);
                h.word(*hold as u32);
            }
        }
        for (region, cut) in self.cut.iter().enumerate() {
            if *cut {
                h.word(region as u32);
            }
        }
        [h.a, h.b]
    }
}

/// Two sums of whole numbers of 32 bits, each its own way.
pub struct Hash2 {
    pub a: u32,
    pub b: u32,
}

impl Hash2 {
    pub fn new() -> Hash2 {
        Hash2 { a: 2166136261, b: 0x9e3779b9 }
    }

    #[inline(always)]
    pub fn word(&mut self, value: u32) {
        self.a = (self.a ^ value).wrapping_mul(16777619);
        self.b = (self.b ^ value).wrapping_mul(0x9e3779b1);
        self.b ^= self.b >> 15;
    }

    #[inline(always)]
    pub fn wide(&mut self, value: i64) {
        self.word(value as u64 as u32);
        self.word(((value as u64) >> 32) as u32);
    }
}

impl Default for Hash2 {
    fn default() -> Hash2 {
        Hash2::new()
    }
}

/// A code's triangle without a tree: [ax, ay, lx, ly, rx, ry].
pub fn corners_of_code(code: f64, depth: u8) -> [f64; 6] {
    let root = floor(code / TOP);
    let mut pos = code - root * TOP;
    let root = root as i64;
    let square = root >> 1;
    let col = square % COLS as i64;
    let row = (square - col) / COLS as i64;
    let odd = (root & 1) as f64;
    let mut ax = col as f64 * SIDE + odd * SIDE;
    let mut ay = row as f64 * SIDE + odd * SIDE;
    let mut dir: usize = if root & 1 != 0 { 5 } else { 1 };
    for at in 0..depth {
        let m = mag(at);
        let mx = ax + DX[dir] * m;
        let my = ay + DY[dir] * m;
        let half = cells(at) as f64 / 2.0;
        ax = mx;
        ay = my;
        if pos >= half {
            pos -= half;
            dir = (dir + 5) & 7;
        } else {
            dir = (dir + 3) & 7;
        }
    }
    let m = mag(depth);
    let hx = DX[dir] * m;
    let hy = DY[dir] * m;
    [ax, ay, ax + hx - hy, ay + hy + hx, ax + hx + hy, ay + hy - hx]
}

/// The code of the finest triangle a place lies in, without a tree (x, y in units), or -1 off the world.
pub fn code_at(x: f64, y: f64) -> f64 {
    let px = wrap_x(x);
    let root = root_of(px, y);
    if root < 0 {
        return -1.0;
    }
    let square = (root >> 1) as i64;
    let col = square % COLS as i64;
    let row = (square - col) / COLS as i64;
    let odd = (root & 1) as f64;
    let mut ax = col as f64 * SIDE + odd * SIDE;
    let mut ay = row as f64 * SIDE + odd * SIDE;
    let mut dir: usize = if root & 1 != 0 { 5 } else { 1 };
    let mut pos = 0.0;
    for at in 0..MAX_DEPTH as u8 {
        let m = mag(at);
        let side = DX[dir] * m * (y - ay) - DY[dir] * m * (px - ax);
        ax += DX[dir] * m;
        ay += DY[dir] * m;
        if side >= 0.0 {
            dir = (dir + 3) & 7;
        } else {
            pos += cells(at) as f64 / 2.0;
            dir = (dir + 5) & 7;
        }
    }
    root as f64 * TOP + pos
}
