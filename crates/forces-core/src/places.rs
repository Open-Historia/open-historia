/*! Open Historia — forces core: which region a place lies in, by the map's own shapes and a sheet of squares over them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of the part of src/runtime/forces/atlas.js that says where a place is: the shapes
// filed by their boxes (fileShapes), a shape's edges filed by strips of latitude (stripsOf),
// the squares no border passes through (squareAt), regionAt and regionsNear. The shapes are
// handed over as the atlas has them (each ring's points, a longitude followed from the one
// before it, without the closing point): reading a map's file stays where it is.

use crate::globe::{EARTH_KM, KM_PER_DEGREE, Measure, RAD, cosine_of_degrees, plane_y, sine_of_degrees, unwrap_lng};
use crate::num::{floor, max, min, round, sqrt};
use crate::fast::HashMap;

pub struct Ring {
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
}

pub struct Strips {
    strips: usize,
    height: f64,
    offsets: Vec<i32>,
    list: Vec<i32>,
    edges: Vec<f64>,
}

pub struct Shape {
    pub rings: Vec<Ring>,
    pub west: f64,
    pub east: f64,
    pub south: f64,
    pub north: f64,
    pub region: i32,
    /// Its area in square kilometres, as the map measures it (atlas.js shapeArea).
    pub area_km2: f64,
    strips: Option<Strips>,
}

const STRIP_EDGES_LEAST: usize = 48;
const SQUARE_DEGREES: f64 = 0.05;
const SQUARE_SPLIT: f64 = 8.0;
const SQUARE_MARGIN: f64 = 1e-9;
const BLOCK_SQUARES: f64 = 32.0;
const BLOCKS_KEPT_MOST: usize = 8192;
const SPLITS_KEPT_MOST: usize = 65536;
const SQUARES_FROM_MIDDLE_MOST: f64 = 524288.0;
pub const SQUARE_MIXED: i32 = -3;
const UNKNOWN: i32 = -2;

fn strips_of(shape: &Shape) -> Option<Strips> {
    let mut count = 0usize;
    for ring in &shape.rings {
        count += ring.xs.len();
    }
    if count < STRIP_EDGES_LEAST {
        return None;
    }
    let strips = max(1.0, min(4096.0, round(sqrt(count as f64) * 4.0))) as usize;
    let mut height = (shape.north - shape.south) / strips as f64;
    if height == 0.0 || height.is_nan() {
        height = 1.0;
    }
    let strip_of = |y: f64| -> usize { max(0.0, min(strips as f64 - 1.0, floor((y - shape.south) / height))) as usize };
    let mut edges = vec![0.0f64; count * 4];
    let mut spans = vec![0usize; count * 2];
    let mut sizes = vec![0i32; strips + 1];
    let mut edge = 0usize;
    for ring in &shape.rings {
        let n = ring.xs.len();
        let mut before = n - 1;
        for at in 0..n {
            edges[edge * 4] = ring.xs[at];
            edges[edge * 4 + 1] = ring.ys[at];
            edges[edge * 4 + 2] = ring.xs[before];
            edges[edge * 4 + 3] = ring.ys[before];
            let from = strip_of(min(ring.ys[at], ring.ys[before]));
            let to = strip_of(max(ring.ys[at], ring.ys[before]));
            spans[edge * 2] = from;
            spans[edge * 2 + 1] = to;
            for strip in from..=to {
                sizes[strip + 1] += 1;
            }
            edge += 1;
            before = at;
        }
    }
    let mut offsets = vec![0i32; strips + 1];
    for strip in 0..strips {
        offsets[strip + 1] = offsets[strip] + sizes[strip + 1];
    }
    let mut list = vec![0i32; offsets[strips] as usize];
    let mut filled: Vec<i32> = offsets[..strips].to_vec();
    for at in 0..count {
        for strip in spans[at * 2]..=spans[at * 2 + 1] {
            list[filled[strip] as usize] = at as i32;
            filled[strip] += 1;
        }
    }
    Some(Strips { strips, height, offsets, list, edges })
}

#[inline]
fn meets(ax: f64, ay: f64, bx: f64, by: f64, west: f64, south: f64, east: f64, north: f64) -> bool {
    if (if ax > bx { ax } else { bx }) < west || (if ax < bx { ax } else { bx }) > east || (if ay > by { ay } else { by }) < south || (if ay < by { ay } else { by }) > north {
        return false;
    }
    let dx = bx - ax;
    let dy = by - ay;
    let one = dx * (south - ay) - dy * (west - ax);
    let two = dx * (south - ay) - dy * (east - ax);
    let three = dx * (north - ay) - dy * (east - ax);
    let four = dx * (north - ay) - dy * (west - ax);
    !((one > 0.0 && two > 0.0 && three > 0.0 && four > 0.0) || (one < 0.0 && two < 0.0 && three < 0.0 && four < 0.0))
}

/// Whether an edge of a shape meets a box.
fn edge_in(shape: &Shape, west: f64, south: f64, east: f64, north: f64) -> bool {
    if let Some(filed) = &shape.strips {
        let strip_of = |y: f64| -> usize { max(0.0, min(filed.strips as f64 - 1.0, floor((y - shape.south) / filed.height))) as usize };
        let last = strip_of(north);
        let mut strip = strip_of(south);
        while strip <= last {
            for at in filed.offsets[strip]..filed.offsets[strip + 1] {
                let edge = filed.list[at as usize] as usize * 4;
                if meets(filed.edges[edge], filed.edges[edge + 1], filed.edges[edge + 2], filed.edges[edge + 3], west, south, east, north) {
                    return true;
                }
            }
            strip += 1;
        }
        return false;
    }
    for ring in &shape.rings {
        let n = ring.xs.len();
        let mut before = n - 1;
        for at in 0..n {
            if meets(ring.xs[at], ring.ys[at], ring.xs[before], ring.ys[before], west, south, east, north) {
                return true;
            }
            before = at;
        }
    }
    false
}

/// Whether a place is inside a shape.
pub(crate) fn inside_shape(shape: &Shape, lng: f64, lat: f64) -> bool {
    if let Some(filed) = &shape.strips {
        if !(lat >= shape.south && lat <= shape.north) {
            return false;
        }
        let strip = max(0.0, min(filed.strips as f64 - 1.0, floor((lat - shape.south) / filed.height))) as usize;
        let mut odd = false;
        for at in filed.offsets[strip]..filed.offsets[strip + 1] {
            let edge = filed.list[at as usize] as usize * 4;
            let y_at = filed.edges[edge + 1];
            let y_before = filed.edges[edge + 3];
            if (y_at > lat) == (y_before > lat) {
                continue;
            }
            let x = filed.edges[edge] + ((lat - y_at) * (filed.edges[edge + 2] - filed.edges[edge])) / (y_before - y_at);
            if lng < x {
                odd = !odd;
            }
        }
        return odd;
    }
    let mut odd = false;
    for ring in &shape.rings {
        let n = ring.xs.len();
        let mut before = n - 1;
        for at in 0..n {
            let y_at = ring.ys[at];
            let y_before = ring.ys[before];
            if (y_at > lat) != (y_before > lat) {
                let x = ring.xs[at] + ((lat - y_at) * (ring.xs[before] - ring.xs[at])) / (y_before - y_at);
                if lng < x {
                    odd = !odd;
                }
            }
            before = at;
        }
    }
    odd
}

struct Filed {
    order: Vec<u32>,
    count: usize,
    size: usize,
    east: Vec<f64>,
    south: Vec<f64>,
    north: Vec<f64>,
    wests: Vec<f64>,
}

impl Filed {
    fn new(shapes: &[Shape]) -> Filed {
        let mut order: Vec<u32> = (0..shapes.len() as u32).collect();
        order.sort_by(|a, b| {
            let (wa, wb) = (shapes[*a as usize].west, shapes[*b as usize].west);
            if wa < wb {
                std::cmp::Ordering::Less
            } else if wa > wb {
                std::cmp::Ordering::Greater
            } else {
                a.cmp(b)
            }
        });
        let count = order.len();
        let mut size = 1usize;
        while size < count {
            size *= 2;
        }
        let mut east = vec![f64::NEG_INFINITY; 2 * size];
        let mut south = vec![f64::INFINITY; 2 * size];
        let mut north = vec![f64::NEG_INFINITY; 2 * size];
        for at in 0..count {
            let entry = &shapes[order[at] as usize];
            east[size + at] = entry.east;
            south[size + at] = entry.south;
            north[size + at] = entry.north;
        }
        let mut node = size - 1;
        while node >= 1 {
            east[node] = max(east[2 * node], east[2 * node + 1]);
            south[node] = min(south[2 * node], south[2 * node + 1]);
            north[node] = max(north[2 * node], north[2 * node + 1]);
            node -= 1;
        }
        let wests = order.iter().map(|at| shapes[*at as usize].west).collect();
        Filed { order, count, size, east, south, north, wests }
    }

    /// Calls `visit(shape)` for every shape whose box meets the box given; stops when it returns true.
    #[inline]
    fn within<F: FnMut(usize) -> bool>(&self, stack: &mut Vec<usize>, west: f64, south_most: f64, east_most: f64, north_most: f64, mut visit: F) -> bool {
        let mut low = 0usize;
        let mut high = self.count;
        while low < high {
            let middle = (low + high) >> 1;
            if self.wests[middle] <= east_most {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        if low == 0 {
            return false;
        }
        let last = low - 1;
        stack.clear();
        stack.extend_from_slice(&[1, 0, self.size - 1]);
        while let Some(to) = stack.pop() {
            let from = stack.pop().unwrap();
            let node = stack.pop().unwrap();
            if from > last || self.east[node] < west || self.south[node] > north_most || self.north[node] < south_most {
                continue;
            }
            if node >= self.size {
                if from < self.count && visit(self.order[from] as usize) {
                    return true;
                }
                continue;
            }
            let middle = (from + to) >> 1;
            stack.extend_from_slice(&[2 * node + 1, middle + 1, to, 2 * node, from, middle]);
        }
        false
    }
}

struct Block {
    squares: Vec<i32>,
    split: HashMap<u32, Box<[i32; 64]>>,
}

/// The map as the engine's core is told it: its regions' shapes, and its measure.
pub struct Places {
    pub shapes: Vec<Shape>,
    /// Each region's shapes: [first, past the last) in `shapes`.
    pub shapes_of: Vec<(u32, u32)>,
    pub regions: usize,
    pub measure: Measure,
    /// Of each region, whether every shape of it lies within one turn of the world (atlas.js inRegion's `oneTurn`).
    one_turn: Vec<bool>,
    filed: Filed,
    blocks: HashMap<i64, Block>,
    splits: usize,
    met: Vec<u32>,
    looks: u32,
    stack: Vec<usize>,
}

impl Places {
    /// `regions`: of each region its shapes, of each shape its rings.
    pub fn new(regions: Vec<Vec<Vec<Ring>>>, measure: Measure) -> Places {
        let mut shapes = Vec::new();
        let mut shapes_of = Vec::with_capacity(regions.len());
        let count = regions.len();
        for (index, region) in regions.into_iter().enumerate() {
            let first = shapes.len() as u32;
            for rings in region {
                let mut west = f64::INFINITY;
                let mut east = f64::NEG_INFINITY;
                let mut south = f64::INFINITY;
                let mut north = f64::NEG_INFINITY;
                for ring in &rings {
                    for at in 0..ring.xs.len() {
                        if ring.xs[at] < west {
                            west = ring.xs[at];
                        }
                        if ring.xs[at] > east {
                            east = ring.xs[at];
                        }
                        if ring.ys[at] < south {
                            south = ring.ys[at];
                        }
                        if ring.ys[at] > north {
                            north = ring.ys[at];
                        }
                    }
                }
                let mut shape = Shape { rings, west, east, south, north, region: index as i32, area_km2: 0.0, strips: None };
                shape.area_km2 = shape_area(&shape, &measure);
                shape.strips = strips_of(&shape);
                shapes.push(shape);
            }
            shapes_of.push((first, shapes.len() as u32));
        }
        let filed = Filed::new(&shapes);
        let one_turn = shapes_of.iter().map(|(first, last)| measure.flat || shapes[*first as usize..*last as usize].iter().all(|shape| shape.west >= -180.0 && shape.east <= 180.0)).collect();
        Places { shapes, shapes_of, regions: count, measure, one_turn, filed, blocks: HashMap::default(), splits: 0, met: vec![0; count], looks: 0, stack: Vec::with_capacity(64) }
    }

    fn square_region(&mut self, x0: f64, y0: f64, size: f64) -> i32 {
        let west = x0 - SQUARE_MARGIN;
        let east = x0 + size + SQUARE_MARGIN;
        let south = y0 - SQUARE_MARGIN;
        let north = y0 + size + SQUARE_MARGIN;
        let cx = x0 + size / 2.0;
        let cy = y0 + size / 2.0;
        let mut found = -1i32;
        let mut mixed = false;
        let shapes = &self.shapes;
        self.filed.within(&mut self.stack, west, south, east, north, |at| {
            let shape = &shapes[at];
            if edge_in(shape, west, south, east, north) {
                mixed = true;
                return true;
            }
            if cx < shape.west || cx > shape.east || cy < shape.south || cy > shape.north || !inside_shape(shape, cx, cy) {
                return false;
            }
            if found >= 0 && shape.region != found {
                mixed = true;
                return true;
            }
            found = shape.region;
            false
        });
        if mixed { SQUARE_MIXED } else { found }
    }

    /// The region the square a place lies in lies in wholly (or -1 where none), or SQUARE_MIXED where it is not known so.
    pub fn square_at(&mut self, x: f64, y: f64) -> i32 {
        let flat = self.measure.flat;
        if !x.is_finite() || !y.is_finite() || !(flat || (x >= -150.0 && x <= 150.0)) {
            return SQUARE_MIXED;
        }
        let col = floor(x / SQUARE_DEGREES);
        let row = floor(y / SQUARE_DEGREES);
        if col <= -SQUARES_FROM_MIDDLE_MOST || col >= SQUARES_FROM_MIDDLE_MOST || row <= -SQUARES_FROM_MIDDLE_MOST || row >= SQUARES_FROM_MIDDLE_MOST {
            return SQUARE_MIXED;
        }
        let block_col = floor(col / BLOCK_SQUARES);
        let block_row = floor(row / BLOCK_SQUARES);
        let key = ((block_col + 8192.0) * 16384.0 + (block_row + 8192.0)) as i64;
        if !self.blocks.contains_key(&key) {
            if self.blocks.len() >= BLOCKS_KEPT_MOST || self.splits >= SPLITS_KEPT_MOST {
                self.blocks.clear();
                self.splits = 0;
            }
            self.blocks.insert(key, Block { squares: vec![UNKNOWN; 1024], split: HashMap::default() });
        }
        let at = ((col - block_col * BLOCK_SQUARES) + (row - block_row * BLOCK_SQUARES) * BLOCK_SQUARES) as usize;
        let mut whole = self.blocks.get(&key).unwrap().squares[at];
        if whole == UNKNOWN {
            whole = self.square_region(col * SQUARE_DEGREES, row * SQUARE_DEGREES, SQUARE_DEGREES);
            self.blocks.get_mut(&key).unwrap().squares[at] = whole;
        }
        if whole != SQUARE_MIXED {
            return whole;
        }
        let size = SQUARE_DEGREES / SQUARE_SPLIT;
        let fine_col = floor(x / size);
        let fine_row = floor(y / size);
        let across = fine_col - col * SQUARE_SPLIT;
        let up = fine_row - row * SQUARE_SPLIT;
        if across < 0.0 || across >= SQUARE_SPLIT || up < 0.0 || up >= SQUARE_SPLIT {
            return SQUARE_MIXED;
        }
        let slot = (across + up * SQUARE_SPLIT) as usize;
        let known = {
            let block = self.blocks.get_mut(&key).unwrap();
            match block.split.get(&(at as u32)) {
                Some(split) => split[slot],
                None => {
                    block.split.insert(at as u32, Box::new([UNKNOWN; 64]));
                    self.splits += 1;
                    UNKNOWN
                }
            }
        };
        if known != UNKNOWN {
            return known;
        }
        let part = self.square_region(fine_col * size, fine_row * size, size);
        self.blocks.get_mut(&key).unwrap().split.get_mut(&(at as u32)).unwrap()[slot] = part;
        part
    }

    /// The region a place lies in: its place among the regions, or -1 where it lies in none.
    pub fn region_at(&mut self, lng: f64, lat: f64) -> i32 {
        let x = lng;
        let y = lat;
        if !x.is_finite() || !y.is_finite() {
            return -1;
        }
        let known = self.square_at(x, y);
        if known != SQUARE_MIXED {
            return known;
        }
        let mut found = -1i32;
        self.try_at(x, y, &mut found);
        if !self.measure.flat && found < 0 && (x > 150.0 || x < -150.0) {
            self.try_at(x + 360.0, y, &mut found);
            if found < 0 {
                self.try_at(x - 360.0, y, &mut found);
            }
        }
        found
    }

    #[inline]
    fn try_at(&mut self, px: f64, y: f64, found: &mut i32) {
        let shapes = &self.shapes;
        self.filed.within(&mut self.stack, px, y, px, y, |at| {
            let shape = &shapes[at];
            if px < shape.west || px > shape.east || y < shape.south || y > shape.north || !inside_shape(shape, px, y) {
                return false;
            }
            if *found < 0 || shape.region < *found {
                *found = shape.region;
            }
            false
        });
    }

    /// The regions whose box comes within `km` of a place (each once, in order).
    pub fn regions_near(&mut self, lng: f64, lat: f64, km: f64, seen: &mut Vec<i32>) {
        let measure = &self.measure;
        let flat = measure.flat;
        let pad_y = km / (KM_PER_DEGREE * measure.factor);
        let pad_x = if flat { km / measure.scale } else { km / (max(0.05, cosine_of_degrees(lat)) * KM_PER_DEGREE * measure.factor) };
        let pad_up = if flat { km / measure.scale } else { pad_y };
        self.looks = self.looks.wrapping_add(1);
        if self.looks == 0 {
            self.met.fill(0);
            self.looks = 1;
        }
        seen.clear();
        let looks = self.looks;
        let shapes = &self.shapes;
        let met = &mut self.met;
        let filed = &self.filed;
        let stack = &mut self.stack;
        let mut try_at = |px: f64| {
            filed.within(stack, px - pad_x, lat - pad_up, px + pad_x, lat + pad_up, |at| {
                let region = shapes[at].region as usize;
                if met[region] != looks {
                    met[region] = looks;
                    seen.push(region as i32);
                }
                false
            });
        };
        try_at(lng);
        if !flat && (lng + pad_x > 150.0 || lng - pad_x < -150.0) {
            try_at(lng + 360.0);
            try_at(lng - 360.0);
        }
        if seen.len() > 1 {
            seen.sort_unstable();
        }
    }

    /// Whether a place lies in one given region (atlas.js inRegion).
    pub fn in_region(&mut self, region: usize, lng: f64, lat: f64) -> bool {
        if region >= self.regions {
            return false;
        }
        let flat = self.measure.flat;
        if self.one_turn[region] {
            let known = self.square_at(lng, lat);
            if known != SQUARE_MIXED {
                return known == region as i32;
            }
        }
        let (first, last) = self.shapes_of[region];
        for shape in &self.shapes[first as usize..last as usize] {
            let x = if flat { lng } else { unwrap_lng(lng, (shape.west + shape.east) / 2.0) };
            if x < shape.west || x > shape.east || lat < shape.south || lat > shape.north {
                continue;
            }
            if inside_shape(shape, x, lat) {
                return true;
            }
        }
        false
    }
}

/// A ring's area in square kilometres, signed by the way it is drawn (atlas.js ringArea).
fn ring_area(ring: &Ring, measure: &Measure) -> f64 {
    let (xs, ys) = (&ring.xs, &ring.ys);
    let mut sum = 0.0;
    let n = xs.len();
    if measure.flat {
        let mut before = n - 1;
        for at in 0..n {
            sum += xs[before] * plane_y(ys[at]) - xs[at] * plane_y(ys[before]);
            before = at;
        }
        return (sum / 2.0) * measure.scale * measure.scale;
    }
    let mut before = n - 1;
    for at in 0..n {
        sum += (xs[at] - xs[before]) * RAD * (sine_of_degrees(ys[at]) + sine_of_degrees(ys[before]));
        before = at;
    }
    (sum / 2.0) * EARTH_KM * EARTH_KM * measure.factor * measure.factor
}

/// A shape's area in square kilometres, its holes taken out (atlas.js shapeArea).
fn shape_area(shape: &Shape, measure: &Measure) -> f64 {
    let mut area = 0.0;
    for (at, ring) in shape.rings.iter().enumerate() {
        let own = ring_area(ring, measure);
        let size = if own < 0.0 { -own } else { own };
        area += if at == 0 { size } else { -size };
    }
    if area > 0.0 { area } else { 0.0 }
}
