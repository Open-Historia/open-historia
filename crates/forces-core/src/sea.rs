/*! Open Historia — forces core: the map's waters, its harbours, and the ways by sea © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of what waters.js (the shoreline read from the coasts themselves, its skeleton and rays, whether a course is
// over open water, places filed for finding those near) and sealanes.js (the harbours, the open sea's own places, the
// net and its waters, the lanes, the ways by sea and their courses, the harbours nearest a place) were. Their
// JavaScript is gone: sealanes.js and waters.js are doors.
//
// Worked out once for a map and kept with it (World::sea), from what the map tells once (sealanes.js seaFacts): its
// shoreline (every free edge of its regions, with whether its region lies to its left), the designer's sea marks, and
// each region's coast places and the shore each is on. What a way reads besides: where each region's inside place is
// (World::coasts), which regions a land link joins (World::links), the map's own regionAt, and the map's measure (a
// taking's: a world projection's tables and all).
//
// Everything here is the map's alone, the same whoever asks and in whatever order: the lanes, ways, courses and places
// on the net it keeps as they are asked for are kept only to be given again.
//
// Sum for sum as waters.js and sealanes.js were: read side by side.

use std::collections::BinaryHeap;

use crate::fast::{HashMap, HashSet};
use crate::globe::{arc_tan2, cosine_of_degrees, home_lng, km_between, offset_by, point_between, unwrap_lng, Measure, KM_PER_DEGREE, PI};
use crate::nets::Coast;
use crate::num::{ceil, floor, max, min, round, sqrt};
use crate::places::Places;
use crate::route::Entry;
use crate::supply::Links;

// ---- waters.js ----------------------------------------------------------------------------------

pub const ICE_SOUTH: f64 = -62.0;
pub const ICE_NORTH: f64 = 80.0;
pub const SHORE_OFF_KM: f64 = 0.05;
const SEAL_KM: f64 = 3.0;
const GAP_PROBE_KM: f64 = 1.5;
const DATE_LINE_DEGREES: f64 = 0.2;
const PIECE_KM: f64 = 20.0;
const LOOK_KM: f64 = 10.0;
const CHORD_KM: f64 = 25.0;
const ICE_PIECE_DEGREES: f64 = 1.0;
const FRAME_PIECES: usize = 16;
const TURN: f64 = 2.0 * PI;
pub const MARK_KM: f64 = 40.0;
const FILING_COARSE: f64 = 10.0;
const FILING_RINGS: f64 = 8.0;

// ---- sealanes.js --------------------------------------------------------------------------------

const HARBOURS_APART_KM: f64 = 50.0;
const HARBOURS_MOST: usize = 6;
const NEAREST_TRIED: usize = 8;
const NEAREST_KEPT: usize = 6;
const TRIED_EACH_WAY: usize = 4;
const OFFING_DEGREES: f64 = 10.0;
const OFFINGS_ACROSS_FLAT: f64 = 12.0;
const ATTACH_KEPT: usize = 4;
const ATTACH_TRIED: usize = 24;
const ATTACH_REACH_MOST_KM: f64 = 4000.0;
const REACHES_KEPT_MOST: usize = 20000;
const NEAR_WATER_TRIED: usize = 64;
const SEA_WAYS_KEPT_MOST: usize = 20000;
/// The most the kept ways out of the harbours (`Sea::out_of`) may hold, in places of the net, all of them together: some
/// 20 bytes each. Past it they are all let go, and worked out again as asked for.
const OUT_OF_PLACES_MOST: usize = 4_000_000;
const FAR_KEPT_MOST: usize = 200_000;
pub const OFFSHORE_KM: f64 = 12.0;
pub const SEA_ROOM_KM: f64 = 4.0;
const ROUND: [[f64; 2]; 8] = [[1.0, 0.0], [0.7071, 0.7071], [0.0, 1.0], [-0.7071, 0.7071], [-1.0, 0.0], [-0.7071, -0.7071], [0.0, -1.0], [0.7071, -0.7071]];
const OFFINGS_TRIED: usize = 4;
const HARBOUR_REACH_MOST_KM: f64 = 10000.0;
const LEAN: f64 = 1.1;

/// What the map tells of its sea, once (sealanes.js seaFacts).
#[derive(Default)]
pub struct Told {
    pub ax: Vec<f64>,
    pub ay: Vec<f64>,
    pub bx: Vec<f64>,
    pub by: Vec<f64>,
    pub region: Vec<i32>,
    pub land_left: Vec<bool>,
    /// [lng, lat, km (NaN unsaid), 1 water or 0 none] each.
    pub marks: Vec<[f64; 4]>,
    /// Each region's coast places, and the shore each is on.
    pub coast: Vec<Vec<[f64; 2]>>,
    pub runs: Vec<Vec<f64>>,
}

impl Told {
    /// [edges, then each (ax, ay, bx, by, region, landLeft)], [marks, then each (lng, lat, km, water)], [regions, then
    /// each (places, then each (lng, lat, run))].
    pub fn read(numbers: &[f64]) -> Told {
        let mut told = Told::default();
        let mut at = 0;
        let edges = numbers[at] as usize;
        at += 1;
        for _ in 0..edges {
            told.ax.push(numbers[at]);
            told.ay.push(numbers[at + 1]);
            told.bx.push(numbers[at + 2]);
            told.by.push(numbers[at + 3]);
            told.region.push(numbers[at + 4] as i32);
            told.land_left.push(numbers[at + 5] == 1.0);
            at += 6;
        }
        let marks = numbers[at] as usize;
        at += 1;
        for _ in 0..marks {
            told.marks.push([numbers[at], numbers[at + 1], numbers[at + 2], numbers[at + 3]]);
            at += 4;
        }
        let regions = numbers[at] as usize;
        at += 1;
        for _ in 0..regions {
            let places = numbers[at] as usize;
            at += 1;
            let mut coast = Vec::with_capacity(places);
            let mut runs = Vec::with_capacity(places);
            for _ in 0..places {
                coast.push([numbers[at], numbers[at + 1]]);
                runs.push(numbers[at + 2]);
                at += 3;
            }
            told.coast.push(coast);
            told.runs.push(runs);
        }
        told
    }
}

/// What a reading of the sea reads besides the sea: the map's places (regionAt), its links, each region's inside place,
/// and its measure.
pub struct Ask<'a> {
    pub places: &'a mut Places,
    pub links: &'a Links,
    pub coasts: &'a [Coast],
    pub measure: &'a Measure,
}

impl Ask<'_> {
    #[inline]
    fn region_at(&mut self, lng: f64, lat: f64) -> i32 {
        if !lng.is_finite() || !lat.is_finite() {
            return -1;
        }
        self.places.region_at(lng, lat)
    }
    #[inline]
    fn km(&self, lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64) -> f64 {
        km_between(lng_a, lat_a, lng_b, lat_b, self.measure)
    }
    #[inline]
    fn flat(&self) -> bool {
        self.measure.flat
    }
    /// Whether a latitude is in the ice (waters.js iced).
    #[inline]
    pub fn iced(&self, lat: f64) -> bool {
        !self.measure.flat && (lat < ICE_SOUTH || lat > ICE_NORTH)
    }
    /// The link between two regions, if any is a land border (atlas.js linkOf(a, b).kind === "land").
    fn land_link(&self, a: i32, b: i32) -> bool {
        if a < 0 || b < 0 || a as usize >= self.links.of_region.len() {
            return false;
        }
        for link in &self.links.of_region[a as usize] {
            let link = *link as usize;
            if self.links.across(link, a as u32) as i32 == b {
                return self.links.land[link];
            }
        }
        false
    }
}

/// An angle brought into (0, TURN].
fn turn_of(angle: f64) -> f64 {
    let mut value = angle - floor(angle / TURN) * TURN;
    if value <= 1e-12 {
        value += TURN;
    }
    value
}

/// Which side of the line from a to b a place lies (positive: left).
#[inline]
fn side_of(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64) -> f64 {
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

/// Whether two stretches meet (touching counts).
#[allow(clippy::too_many_arguments)]
fn meet(px: f64, py: f64, qx: f64, qy: f64, sx: f64, sy: f64, tx: f64, ty: f64) -> bool {
    if (if px > qx { px } else { qx }) < (if sx < tx { sx } else { tx }) || (if px < qx { px } else { qx }) > (if sx > tx { sx } else { tx }) {
        return false;
    }
    if (if py > qy { py } else { qy }) < (if sy < ty { sy } else { ty }) || (if py < qy { py } else { qy }) > (if sy > ty { sy } else { ty }) {
        return false;
    }
    let one = side_of(px, py, qx, qy, sx, sy);
    let two = side_of(px, py, qx, qy, tx, ty);
    if (one > 0.0 && two > 0.0) || (one < 0.0 && two < 0.0) {
        return false;
    }
    let three = side_of(sx, sy, tx, ty, px, py);
    let four = side_of(sx, sy, tx, ty, qx, qy);
    !((three > 0.0 && four > 0.0) || (three < 0.0 && four < 0.0))
}

#[inline]
fn square_key(col: i64, row: i64) -> i64 {
    (col + 1048576) * 2097152 + (row + 1048576)
}

/// What the designer's nearest mark says of a place: Some(true) water, Some(false) none, None no mark reaches it
/// (waters.js markAt).
pub fn mark_at(marks: &[[f64; 4]], measure: &Measure, lng: f64, lat: f64) -> Option<bool> {
    let mut said = None;
    let mut least = f64::INFINITY;
    for mark in marks {
        let km = km_between(lng, lat, mark[0], mark[1], measure);
        let reach = if mark[2] > 0.0 { mark[2] } else { MARK_KM };
        if !(km <= reach) || km >= least {
            continue;
        }
        least = km;
        said = Some(mark[3] == 1.0);
    }
    said
}

/// The shoreline of a map (waters.js shorelineOf).
pub struct Shore {
    pub count: usize,
    pub x0: Vec<f64>,
    pub y0: Vec<f64>,
    pub x1: Vec<f64>,
    pub y1: Vec<f64>,
    pub next: Vec<i32>,
    pub prev: Vec<i32>,
    pub chain: Vec<i32>,
    pub shores: usize,
    pub rays: usize,
    pub cx: Vec<f64>,
    pub cy: Vec<f64>,
    pub legs: Vec<(u32, u32, f64)>,
    flat: bool,
    west: f64,
    south: f64,
    size: f64,
    width: f64,
    cols: i64,
    columns: i64,
    squares: HashMap<i64, Vec<u32>>,
    by_column: HashMap<i64, Vec<u32>>,
    stamps: Vec<i32>,
    stamp: i32,
}

struct Crossing {
    out: bool,
    edge: f64,
    x: f64,
    at: usize,
}

impl Shore {
    #[inline]
    fn wrap(&self, col: i64, of: i64) -> i64 {
        if self.flat { col } else { col.rem_euclid(of) }
    }
    #[inline]
    fn row_of(&self, y: f64) -> i64 {
        floor((y - self.south) / self.size) as i64
    }
    #[inline]
    fn column_of(&self, x: f64) -> i64 {
        floor((x - self.west) / self.width) as i64
    }

    /// Whether the straight piece from a to b crosses the shoreline (b's longitude within half a turn of a's).
    pub fn cross(&mut self, ax: f64, ay: f64, bx: f64, by: f64) -> bool {
        // (Counted up to 2147483647, and then all stamps cleared and counted from 1 again.)
        if self.stamp >= i32::MAX - 1 {
            self.stamps.iter_mut().for_each(|stamp| *stamp = 0);
            self.stamp = 1;
        } else {
            self.stamp += 1;
        }
        let size = self.size;
        let pieces = max(1.0, ceil(max((bx - ax).abs(), (by - ay).abs()) / size)) as i64;
        for piece in 0..pieces {
            let (piece, pieces_f) = (piece as f64, pieces as f64);
            let px = ax + ((bx - ax) * piece) / pieces_f;
            let py = ay + ((by - ay) * piece) / pieces_f;
            let qx = ax + ((bx - ax) * (piece + 1.0)) / pieces_f;
            let qy = ay + ((by - ay) * (piece + 1.0)) / pieces_f;
            let first_col = floor((min(px, qx) - self.west) / size) as i64;
            let last_col = floor((max(px, qx) - self.west) / size) as i64;
            let (first_row, last_row) = (self.row_of(min(py, qy)), self.row_of(max(py, qy)));
            for col in first_col..=last_col {
                for row in first_row..=last_row {
                    let key = square_key(self.wrap(col, self.cols), row);
                    let Some(filed) = self.squares.get(&key) else { continue };
                    for at in filed {
                        let at = *at as usize;
                        if self.stamps[at] == self.stamp {
                            continue;
                        }
                        self.stamps[at] = self.stamp;
                        let shift = if self.flat { 0.0 } else { unwrap_lng(self.x0[at], ax) - self.x0[at] };
                        if meet(ax, ay, bx, by, self.x0[at] + shift, self.y0[at], self.x1[at] + shift, self.y1[at]) {
                            return true;
                        }
                    }
                }
            }
        }
        false
    }

    /// The first stretch met due north of a place, and how far north (in degrees).
    fn north_of(&self, x: f64, y: f64) -> Option<(usize, f64)> {
        let mut best: i64 = -1;
        let mut least = f64::INFINITY;
        if let Some(list) = self.by_column.get(&self.wrap(self.column_of(x), self.columns)) {
            for at in list {
                let at = *at as usize;
                let shift = if self.flat { 0.0 } else { unwrap_lng(self.x0[at], x) - self.x0[at] };
                let xa = self.x0[at] + shift;
                let xb = self.x1[at] + shift;
                if (xa > x) == (xb > x) {
                    continue;
                }
                let gone = self.y0[at] + ((x - xa) * (self.y1[at] - self.y0[at])) / (xb - xa) - y;
                if !(gone > 1e-9) || gone > least || (gone == least && at as i64 > best) {
                    continue;
                }
                least = gone;
                best = at as i64;
            }
        }
        if best < 0 { None } else { Some((best as usize, least)) }
    }

    /// The shoreline of a map, read from what it told (waters.js shorelineOf).
    pub fn of(ask: &mut Ask, told: &Told) -> Shore {
        let flat = ask.flat();
        let mut x0: Vec<f64> = Vec::new();
        let mut y0: Vec<f64> = Vec::new();
        let mut x1: Vec<f64> = Vec::new();
        let mut y1: Vec<f64> = Vec::new();
        fn add(flat: bool, x0: &mut Vec<f64>, y0: &mut Vec<f64>, x1: &mut Vec<f64>, y1: &mut Vec<f64>, from_x: f64, from_y: f64, to_x: f64, to_y: f64) -> usize {
            let home = if flat { from_x } else { home_lng(from_x) };
            x0.push(home);
            y0.push(from_y);
            x1.push(home + (to_x - from_x));
            y1.push(to_y);
            x0.len() - 1
        }
        let add_edge = |ask: &Ask, x0: &mut Vec<f64>, y0: &mut Vec<f64>, x1: &mut Vec<f64>, y1: &mut Vec<f64>, from_x: f64, from_y: f64, to_x: f64, to_y: f64| -> (usize, usize) {
            let pieces = max(1.0, ceil(ask.km(from_x, from_y, to_x, to_y) / PIECE_KM));
            let first = add(flat, x0, y0, x1, y1, from_x, from_y, if pieces == 1.0 { to_x } else { from_x + (to_x - from_x) / pieces }, if pieces == 1.0 { to_y } else { from_y + (to_y - from_y) / pieces });
            let mut piece = 1.0;
            while piece < pieces {
                add(
                    flat,
                    x0,
                    y0,
                    x1,
                    y1,
                    from_x + ((to_x - from_x) * piece) / pieces,
                    from_y + ((to_y - from_y) * piece) / pieces,
                    if piece + 1.0 == pieces { to_x } else { from_x + ((to_x - from_x) * (piece + 1.0)) / pieces },
                    if piece + 1.0 == pieces { to_y } else { from_y + ((to_y - from_y) * (piece + 1.0)) / pieces },
                );
                piece += 1.0;
            }
            (first, x0.len() - 1)
        };
        let inside = |y: f64| flat || (ICE_SOUTH..=ICE_NORTH).contains(&y);
        let mut crossings: Vec<Crossing> = Vec::new();
        let across = |lat: f64| if flat { 1.0 } else { max(0.05, cosine_of_degrees(lat)) };
        for at in 0..told.ax.len() {
            // Whether a free edge of a region is coast: there is water beyond it.
            let coast = {
                let mid_x = (told.ax[at] + told.bx[at]) / 2.0;
                let mid_y = (told.ay[at] + told.by[at]) / 2.0;
                let east = (told.bx[at] - told.ax[at]) * across(mid_y);
                let north = told.by[at] - told.ay[at];
                let long = sqrt(east * east + north * north);
                if !(long > 0.0) {
                    false
                } else if !told.marks.is_empty() && mark_at(&told.marks, ask.measure, mid_x, mid_y) == Some(true) {
                    true
                } else if !flat && home_lng(told.ax[at]).abs() >= 180.0 - DATE_LINE_DEGREES && home_lng(told.bx[at]).abs() >= 180.0 - DATE_LINE_DEGREES && east.abs() < north.abs() {
                    false
                } else {
                    let side = if told.land_left[at] { -1.0 } else { 1.0 };
                    let mut beyond = |km: f64| {
                        let probe = offset_by(mid_x, mid_y, (side * -north * km) / long, (side * east * km) / long, ask.measure);
                        ask.region_at(probe[0], probe[1])
                    };
                    if beyond(SHORE_OFF_KM) >= 0 {
                        false
                    } else {
                        let far = beyond(GAP_PROBE_KM);
                        if far < 0 || far == told.region[at] { true } else { !ask.land_link(told.region[at], far) }
                    }
                }
            };
            if !coast {
                continue;
            }
            let back = told.land_left[at];
            let (from_x, from_y, to_x, to_y) = if back { (told.bx[at], told.by[at], told.ax[at], told.ay[at]) } else { (told.ax[at], told.ay[at], told.bx[at], told.by[at]) };
            if from_x == to_x && from_y == to_y {
                continue;
            }
            let (from_in, to_in) = (inside(from_y), inside(to_y));
            if from_in && to_in {
                add_edge(ask, &mut x0, &mut y0, &mut x1, &mut y1, from_x, from_y, to_x, to_y);
            } else if from_in != to_in {
                let edge = if (if from_in { to_y } else { from_y }) > ICE_NORTH { ICE_NORTH } else { ICE_SOUTH };
                let share = (edge - from_y) / (to_y - from_y);
                let cut_x = from_x + (to_x - from_x) * share;
                if from_in && share > 1e-12 {
                    let at = add_edge(ask, &mut x0, &mut y0, &mut x1, &mut y1, from_x, from_y, cut_x, edge).1;
                    crossings.push(Crossing { out: true, edge, x: home_lng(cut_x), at });
                } else if !from_in && share < 1.0 - 1e-12 {
                    let at = add_edge(ask, &mut x0, &mut y0, &mut x1, &mut y1, cut_x, edge, to_x, to_y).0;
                    crossings.push(Crossing { out: false, edge, x: home_lng(cut_x), at });
                }
            }
        }
        // (A flat map's sheet ends: round it, a little out from all it draws, is a frame, as if of land.)
        if flat && !x0.is_empty() {
            let (mut west, mut east, mut south, mut north) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
            for at in 0..x0.len() {
                west = min(west, min(x0[at], x1[at]));
                east = max(east, max(x0[at], x1[at]));
                south = min(south, min(y0[at], y1[at]));
                north = max(north, max(y0[at], y1[at]));
            }
            let margin = max(east - west, north - south) / 8.0;
            let corners = [[west - margin, south - margin], [east + margin, south - margin], [east + margin, north + margin], [west - margin, north + margin]];
            for side in 0..4 {
                let [ax, ay] = corners[side];
                let [bx, by] = corners[(side + 1) % 4];
                for piece in 0..FRAME_PIECES {
                    let (p, n) = (piece as f64, FRAME_PIECES as f64);
                    add(flat, &mut x0, &mut y0, &mut x1, &mut y1, ax + ((bx - ax) * p) / n, ay + ((by - ay) * p) / n, ax + ((bx - ax) * (p + 1.0)) / n, ay + ((by - ay) * (p + 1.0)) / n);
                }
            }
        }
        let mut count = x0.len();
        let key_of = |x: f64, y: f64| -> (i64, i64) { (round((if flat { x } else { home_lng(x) }) * 1e6) as i64, round(y * 1e6) as i64) };
        let mut vertices: HashMap<(i64, i64), (Vec<usize>, Vec<usize>)> = HashMap::default();
        for at in 0..count {
            vertices.entry(key_of(x1[at], y1[at])).or_default().0.push(at);
            vertices.entry(key_of(x0[at], y0[at])).or_default().1.push(at);
        }
        let angle_to = |fx: f64, fy: f64, tx: f64, ty: f64| arc_tan2(ty - fy, (if flat { tx - fx } else { unwrap_lng(tx, fx) - fx }) * across(fy));
        let mut next: Vec<i32> = vec![-1; count];
        let mut prev: Vec<i32> = vec![-1; count];
        // At each corner, each stretch coming in goes on along the one going out that is first round from it on the
        // water's side. (Each corner's own stretches alone: the corners are taken in any order.)
        for (ins, outs) in vertices.values() {
            if ins.is_empty() || outs.is_empty() {
                continue;
            }
            if ins.len() == 1 && outs.len() == 1 {
                next[ins[0]] = outs[0] as i32;
                prev[outs[0]] = ins[0] as i32;
                continue;
            }
            let mut used: HashSet<usize> = HashSet::default();
            let mut sorted = ins.clone();
            sorted.sort_unstable();
            for inward in sorted {
                let (vx, vy) = (x1[inward], y1[inward]);
                let back = angle_to(vx, vy, x0[inward], y0[inward]);
                let mut best: i64 = -1;
                let mut least = f64::INFINITY;
                for out in outs {
                    if used.contains(out) {
                        continue;
                    }
                    let turn = turn_of(back - angle_to(vx, vy, x1[*out], y1[*out]));
                    if turn < least || (turn == least && (*out as i64) < best) {
                        least = turn;
                        best = *out as i64;
                    }
                }
                if best < 0 {
                    continue;
                }
                used.insert(best as usize);
                next[inward] = best as i32;
                prev[best as usize] = inward as i32;
            }
        }
        fn link(next: &mut [i32], prev: &mut [i32], from: usize, to: usize) {
            next[from] = to as i32;
            prev[to] = from as i32;
        }
        // The edge of the ice, along the water.
        if !flat {
            for edge in [ICE_NORTH, ICE_SOUTH] {
                let mut along: Vec<&Crossing> = crossings.iter().filter(|crossing| crossing.edge == edge).collect();
                along.sort_by(|one, other| (one.x - other.x).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal).then(one.at.cmp(&other.at)));
                let westward = edge == ICE_NORTH;
                let lay = |x0: &mut Vec<f64>, y0: &mut Vec<f64>, x1: &mut Vec<f64>, y1: &mut Vec<f64>, next: &mut Vec<i32>, prev: &mut Vec<i32>, from_x: f64, to_x: f64| -> Vec<usize> {
                    let pieces = max(1.0, ceil((to_x - from_x).abs() / ICE_PIECE_DEGREES));
                    let mut laid = Vec::new();
                    let mut piece = 0.0;
                    while piece < pieces {
                        laid.push(add(flat, x0, y0, x1, y1, from_x + ((to_x - from_x) * piece) / pieces, edge, from_x + ((to_x - from_x) * (piece + 1.0)) / pieces, edge));
                        next.push(-1);
                        prev.push(-1);
                        piece += 1.0;
                    }
                    for piece in 0..laid.len().saturating_sub(1) {
                        link(next, prev, laid[piece], laid[piece + 1]);
                    }
                    laid
                };
                if along.is_empty() {
                    if ask.region_at(0.0, edge) >= 0 {
                        continue;
                    }
                    let ring = lay(&mut x0, &mut y0, &mut x1, &mut y1, &mut next, &mut prev, if westward { 180.0 } else { -180.0 }, if westward { -180.0 } else { 180.0 });
                    link(&mut next, &mut prev, ring[ring.len() - 1], ring[0]);
                    continue;
                }
                for at in 0..along.len() {
                    let crossing = along[at];
                    if !crossing.out || next[crossing.at] >= 0 {
                        continue;
                    }
                    let then = along[(at as i64 + if westward { -1 } else { 1 } + along.len() as i64) as usize % along.len()];
                    if then.out || prev[then.at] >= 0 {
                        continue;
                    }
                    let mut to_x = then.x;
                    if westward && !(to_x < crossing.x) {
                        to_x -= 360.0;
                    }
                    if !westward && !(to_x > crossing.x) {
                        to_x += 360.0;
                    }
                    // (Only along water.)
                    let inner = edge + (if westward { -1.0 } else { 1.0 }) * 1e-6;
                    let looks = max(2.0, ceil((to_x - crossing.x).abs() / ICE_PIECE_DEGREES) * 4.0);
                    let mut water = true;
                    let mut look = 1.0;
                    while look < looks {
                        if ask.region_at(home_lng(crossing.x + ((to_x - crossing.x) * look) / looks), inner) >= 0 {
                            water = false;
                            break;
                        }
                        look += 1.0;
                    }
                    if !water {
                        continue;
                    }
                    let laid = lay(&mut x0, &mut y0, &mut x1, &mut y1, &mut next, &mut prev, crossing.x, to_x);
                    link(&mut next, &mut prev, crossing.at, laid[0]);
                    link(&mut next, &mut prev, laid[laid.len() - 1], then.at);
                }
            }
        }
        count = x0.len();
        // The mouths of gaps closed across: each loose end to the nearest loose start within SEAL_KM, nearest pairs first.
        let starts: Vec<usize> = (0..count).filter(|at| prev[*at] < 0).collect();
        if !starts.is_empty() {
            let measure = ask.measure;
            let cell = if flat { max(1e-9, SEAL_KM / (if measure.scale > 0.0 { measure.scale } else { KM_PER_DEGREE })) } else { SEAL_KM / KM_PER_DEGREE };
            let cell_key = |col: i64, row: i64| col * 4194304 + row;
            let mut filed: HashMap<i64, Vec<usize>> = HashMap::default();
            for at in &starts {
                let key = cell_key(floor((if flat { x0[*at] } else { home_lng(x0[*at]) }) / cell) as i64, floor(y0[*at] / cell) as i64);
                filed.entry(key).or_default().push(*at);
            }
            let mut pairs: Vec<(f64, usize, usize)> = Vec::new();
            for at in 0..count {
                if next[at] >= 0 {
                    continue;
                }
                let ex = if flat { x1[at] } else { home_lng(x1[at]) };
                let col = floor(ex / cell) as i64;
                let row = floor(y1[at] / cell) as i64;
                for dc in -1..=1 {
                    for dr in -1..=1 {
                        let Some(list) = filed.get(&cell_key(col + dc, row + dr)) else { continue };
                        for start in list {
                            let km = ask.km(x1[at], y1[at], x0[*start], y0[*start]);
                            if km <= SEAL_KM {
                                pairs.push((km, at, *start));
                            }
                        }
                    }
                }
            }
            pairs.sort_by(|one, other| (one.0 - other.0).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal).then(one.1.cmp(&other.1)).then(one.2.cmp(&other.2)));
            for (km, end, start) in pairs {
                if next[end] >= 0 || prev[start] >= 0 {
                    continue;
                }
                if km <= 1e-9 {
                    link(&mut next, &mut prev, end, start);
                    continue;
                }
                let (from_x, from_y, to_x, to_y) = (x1[end], y1[end], if flat { x0[start] } else { unwrap_lng(x0[start], x1[end]) }, y0[start]);
                let seal = add(flat, &mut x0, &mut y0, &mut x1, &mut y1, from_x, from_y, to_x, to_y);
                next.push(-1);
                prev.push(-1);
                link(&mut next, &mut prev, end, seal);
                link(&mut next, &mut prev, seal, start);
            }
        }
        count = x0.len();

        // Each shore: the stretches the water follows one after another.
        let mut chain = vec![-1i32; count];
        let mut shores: Vec<Vec<usize>> = Vec::new();
        let walk = |first: usize, chain: &mut Vec<i32>, shores: &mut Vec<Vec<usize>>| {
            let id = shores.len() as i32;
            let mut members = Vec::new();
            let mut at = first as i32;
            while at >= 0 && chain[at as usize] < 0 {
                chain[at as usize] = id;
                members.push(at as usize);
                at = next[at as usize];
            }
            shores.push(members);
        };
        for at in 0..count {
            if prev[at] < 0 && chain[at] < 0 {
                walk(at, &mut chain, &mut shores);
            }
        }
        for at in 0..count {
            if chain[at] < 0 {
                walk(at, &mut chain, &mut shores);
            }
        }

        // The skeleton's places.
        let normal_of = |at: usize| -> [f64; 4] {
            let c = across(y0[at]);
            let east = (x1[at] - x0[at]) * c;
            let north = y1[at] - y0[at];
            let long = sqrt(east * east + north * north);
            if long > 0.0 { [-north / long, east / long, east / long, north / long] } else { [0.0; 4] }
        };
        let mut cx: Vec<f64> = Vec::new();
        let mut cy: Vec<f64> = Vec::new();
        let place = |cx: &mut Vec<f64>, cy: &mut Vec<f64>, x: f64, y: f64, east: f64, north: f64| {
            let [lng, lat] = offset_by(x, y, east, north, ask.measure);
            cx.push(lng);
            cy.push(lat);
        };
        for at in 0..count {
            let [nx, ny, fx, fy] = normal_of(at);
            let after = next[at];
            if after < 0 {
                place(&mut cx, &mut cy, x1[at], y1[at], nx * SHORE_OFF_KM, ny * SHORE_OFF_KM);
                continue;
            }
            let [mx, my, _, _] = normal_of(after as usize);
            let sx = nx + mx;
            let sy = ny + my;
            let long = sqrt(sx * sx + sy * sy);
            if long > 1e-9 {
                let far = min(4.0 * SHORE_OFF_KM, (2.0 * SHORE_OFF_KM) / long);
                place(&mut cx, &mut cy, x1[at], y1[at], (sx / long) * far, (sy / long) * far);
            } else {
                place(&mut cx, &mut cy, x1[at], y1[at], fx * SHORE_OFF_KM, fy * SHORE_OFF_KM);
            }
        }
        let mut start_corner: HashMap<usize, usize> = HashMap::default();
        for at in 0..count {
            if prev[at] >= 0 {
                continue;
            }
            let [nx, ny, _, _] = normal_of(at);
            start_corner.insert(at, cx.len());
            place(&mut cx, &mut cy, x0[at], y0[at], nx * SHORE_OFF_KM, ny * SHORE_OFF_KM);
        }
        let start_of = |at: usize| -> usize { if prev[at] >= 0 { prev[at] as usize } else { start_corner[&at] } };
        let mut legs: Vec<(u32, u32, f64)> = Vec::new();
        let join = |legs: &mut Vec<(u32, u32, f64)>, cx: &[f64], cy: &[f64], a: usize, b: usize| {
            if a == b {
                return;
            }
            legs.push((a as u32, b as u32, km_between(cx[a], cy[a], cx[b], cy[b], ask.measure)));
        };
        for at in 0..count {
            join(&mut legs, &cx, &cy, start_of(at), at);
        }

        // The shoreline filed by squares and by columns of longitude.
        let (mut west, mut south, mut size, mut width) = (-180.0, -90.0, 0.25, 0.1);
        if flat {
            west = f64::INFINITY;
            south = f64::INFINITY;
            let mut east = f64::NEG_INFINITY;
            let mut north = f64::NEG_INFINITY;
            for at in 0..count {
                west = min(west, min(x0[at], x1[at]));
                east = max(east, max(x0[at], x1[at]));
                south = min(south, min(y0[at], y1[at]));
                north = max(north, max(y0[at], y1[at]));
            }
            if !(east > west) {
                east = west + 1.0;
            }
            if !(north > south) {
                north = south + 1.0;
            }
            size = max(east - west, north - south) / 256.0;
            width = (east - west) / 1024.0;
        }
        let mut shore = Shore {
            count,
            x0,
            y0,
            x1,
            y1,
            next,
            prev,
            chain,
            shores: shores.len(),
            rays: 0,
            cx,
            cy,
            legs,
            flat,
            west,
            south,
            size,
            width,
            cols: if flat { 0 } else { round(360.0 / size) as i64 },
            columns: if flat { 0 } else { round(360.0 / width) as i64 },
            squares: HashMap::default(),
            by_column: HashMap::default(),
            stamps: vec![0; count],
            stamp: 0,
        };
        for at in 0..count {
            let (low_x, high_x) = (min(shore.x0[at], shore.x1[at]), max(shore.x0[at], shore.x1[at]));
            let (low_y, high_y) = (min(shore.y0[at], shore.y1[at]), max(shore.y0[at], shore.y1[at]));
            let (first_col, last_col) = (floor((low_x - west) / size) as i64, floor((high_x - west) / size) as i64);
            let (first_row, last_row) = (shore.row_of(low_y), shore.row_of(high_y));
            for col in first_col..=last_col {
                for row in first_row..=last_row {
                    let key = square_key(shore.wrap(col, shore.cols), row);
                    shore.squares.entry(key).or_default().push(at as u32);
                }
            }
            for column in shore.column_of(low_x)..=shore.column_of(high_x) {
                let key = shore.wrap(column, shore.columns);
                shore.by_column.entry(key).or_default().push(at as u32);
            }
        }

        // THE RAYS.
        let mut rays = 0;
        for members in &shores {
            if members.is_empty() {
                continue;
            }
            let mut northmost = members[0];
            for at in members {
                if shore.y1[*at] > shore.y1[northmost] || (shore.y1[*at] == shore.y1[northmost] && *at < northmost) {
                    northmost = *at;
                }
            }
            let vx = if flat { shore.x1[northmost] } else { home_lng(shore.x1[northmost]) };
            let vy = shore.y1[northmost];
            let after = shore.next[northmost];
            let island = if after >= 0 {
                let back = angle_to(vx, vy, shore.x0[northmost], shore.y0[northmost]);
                turn_of(back - PI / 2.0) < turn_of(back - angle_to(vx, vy, shore.x1[after as usize], shore.y1[after as usize]))
            } else {
                let off = offset_by(vx, vy, 0.0, SHORE_OFF_KM, ask.measure);
                ask.region_at(off[0], off[1]) < 0 && inside(off[1])
            };
            if !island {
                continue;
            }
            let Some((met_at, gone)) = shore.north_of(vx, vy) else { continue };
            if shore.chain[met_at] == shore.chain[northmost] {
                continue;
            }
            let hit = offset_by(vx, vy + gone, 0.0, -SHORE_OFF_KM, ask.measure);
            // (Over water at both ends and between.)
            let a = [shore.cx[northmost], shore.cy[northmost]];
            let looks = max(1.0, ceil(ask.km(a[0], a[1], hit[0], hit[1]) / LOOK_KM));
            let mut water = true;
            let mut look = 0.0;
            while look <= looks {
                let share = look / looks;
                let lng = a[0] + ((if flat { hit[0] } else { unwrap_lng(hit[0], a[0]) }) - a[0]) * share;
                if ask.region_at(if flat { lng } else { home_lng(lng) }, a[1] + (hit[1] - a[1]) * share) >= 0 {
                    water = false;
                    break;
                }
                look += 1.0;
            }
            if !water {
                continue;
            }
            let ray = shore.cx.len();
            shore.cx.push(hit[0]);
            shore.cy.push(hit[1]);
            let measure = ask.measure;
            let mut join = |a: usize, b: usize| {
                if a == b {
                    return;
                }
                let km = km_between(shore.cx[a], shore.cy[a], shore.cx[b], shore.cy[b], measure);
                shore.legs.push((a as u32, b as u32, km));
            };
            join(northmost, ray);
            let start = if shore.prev[met_at] >= 0 { shore.prev[met_at] as usize } else { start_corner[&met_at] };
            join(ray, start);
            join(ray, met_at);
            rays += 1;
        }
        shore.rays = rays;
        shore
    }
}

/// Places filed by squares, for those nearest a place (waters.js filingOf).
struct Level {
    size: f64,
    flat: bool,
    cols: i64,
    rows_most: f64,
    filed: HashMap<i64, Vec<u32>>,
}

impl Level {
    fn of(xs: &[f64], ys: &[f64], size: f64, flat: bool) -> Level {
        let cols = if flat { 0 } else { max(1.0, round(360.0 / size)) as i64 };
        let mut level = Level { size, flat, cols, rows_most: if flat { f64::INFINITY } else { ceil(180.0 / size) + 1.0 }, filed: HashMap::default() };
        for at in 0..xs.len() {
            let key = square_key(level.wrap(level.col_of(xs[at])), level.row_of(ys[at]));
            level.filed.entry(key).or_default().push(at as u32);
        }
        level
    }
    #[inline]
    fn col_of(&self, x: f64) -> i64 {
        floor(((if self.flat { x } else { home_lng(x) }) + (if self.flat { 0.0 } else { 180.0 })) / self.size) as i64
    }
    #[inline]
    fn row_of(&self, y: f64) -> i64 {
        floor((y + (if self.flat { 0.0 } else { 90.0 })) / self.size) as i64
    }
    #[inline]
    fn wrap(&self, col: i64) -> i64 {
        if self.flat { col } else { col.rem_euclid(self.cols) }
    }

    /// The places within km found ring by ring out to `rings` rings (or the ring that settles the `count` nearest).
    #[allow(clippy::too_many_arguments)]
    fn search(&self, xs: &[f64], ys: &[f64], measure: &Measure, per_degree: f64, lng: f64, lat: f64, count: usize, km: f64, rings: f64) -> (Vec<(u32, f64)>, bool) {
        let col = self.col_of(lng);
        let row = self.row_of(lat);
        let mut found: Vec<(u32, f64)> = Vec::new();
        let mut seen: HashSet<i64> = HashSet::default();
        let mut look = |c: i64, r: i64, found: &mut Vec<(u32, f64)>| {
            let key = square_key(self.wrap(c), r);
            if !seen.insert(key) {
                return;
            }
            let Some(list) = self.filed.get(&key) else { return };
            for at in list {
                let far = km_between(lng, lat, xs[*at as usize], ys[*at as usize], measure);
                if far <= km {
                    found.push((*at, far));
                }
            }
        };
        let mut wide: i64 = -1;
        let mut ring: i64 = 0;
        while (ring as f64) <= rings {
            let ring_f = ring as f64;
            let edge = min(89.9, lat.abs() + (ring_f + 1.0) * self.size);
            let next = if self.flat { ring } else { min(ceil(self.cols as f64 / 2.0), ceil(ring_f / max(0.02, cosine_of_degrees(edge)))) as i64 };
            for r in row - ring..=row + ring {
                if !self.flat && ((r as f64) < -1.0 || (r as f64) > self.rows_most) {
                    continue;
                }
                if r == row - ring || r == row + ring || wide < 0 {
                    for c in col - next..=col + next {
                        look(c, r, &mut found);
                    }
                } else {
                    for c in col - next..col - wide {
                        look(c, r, &mut found);
                    }
                    for c in col + wide + 1..=col + next {
                        look(c, r, &mut found);
                    }
                }
            }
            wide = next;
            let beyond = ring_f * self.size * per_degree;
            if beyond > km || (!self.flat && ring_f * self.size > 180.0) {
                return (found, true);
            }
            if found.len() >= count {
                sort_found(&mut found);
                if found[count - 1].1 <= beyond {
                    return (found, true);
                }
            }
            ring += 1;
        }
        (found, false)
    }
}

fn sort_found(found: &mut [(u32, f64)]) {
    found.sort_by(|one, other| (one.1 - other.1).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal).then(one.0.cmp(&other.0)));
}

pub struct Filing {
    xs: Vec<f64>,
    ys: Vec<f64>,
    fine: Level,
    coarse: Level,
    per_degree: f64,
}

impl Filing {
    pub fn of(measure: &Measure, xs: Vec<f64>, ys: Vec<f64>, degrees: f64) -> Filing {
        let flat = measure.flat;
        let per_degree = if flat { if measure.scale > 0.0 { measure.scale } else { KM_PER_DEGREE } } else { KM_PER_DEGREE * (if measure.factor > 0.0 { measure.factor } else { 1.0 }) };
        let fine = Level::of(&xs, &ys, degrees, flat);
        let coarse = Level::of(&xs, &ys, degrees * FILING_COARSE, flat);
        Filing { xs, ys, fine, coarse, per_degree }
    }
    /// The `count` places nearest a place within km of it, nearest first (ties by index): [(index, km)].
    pub fn nearest(&self, measure: &Measure, lng: f64, lat: f64, count: usize, km: f64) -> Vec<(u32, f64)> {
        let (mut found, settled) = self.fine.search(&self.xs, &self.ys, measure, self.per_degree, lng, lat, count, km, FILING_RINGS);
        if !settled {
            found = self.coarse.search(&self.xs, &self.ys, measure, self.per_degree, lng, lat, count, km, f64::INFINITY).0;
        }
        sort_found(&mut found);
        found.truncate(count);
        found
    }
}

/// How far across a flat map's places lie (sealanes.js spanOf).
fn span_of(xs: &[f64], ys: &[f64]) -> f64 {
    let (mut west, mut east, mut south, mut north) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for at in 0..xs.len() {
        west = min(west, xs[at]);
        east = max(east, xs[at]);
        south = min(south, ys[at]);
        north = max(north, ys[at]);
    }
    max(max(east - west, north - south), 1e-6)
}

/// A harbour, or a place of the open sea (region -1): its quay, its region, its shore, and the place off it.
#[derive(Clone, Copy)]
pub struct Node {
    pub lng: f64,
    pub lat: f64,
    pub region: i32,
    pub shore: f64,
    pub off: [f64; 2],
}

/// The net (sealanes.js netOf): its places (the harbours and the open sea's, then the shore's skeleton), their joins,
/// the filing of them, and the water of each.
pub struct Net {
    pub count: usize,
    pub first: usize,
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
    pub links: Vec<Vec<(u32, f64)>>,
    pub label: Vec<i32>,
    filing: Filing,
}

/// A way by sea from region to region (sealanes.js seaWay).
#[derive(Clone)]
pub struct Way {
    pub points: Vec<[f64; 2]>,
    pub km: f64,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct WayKey {
    from: i32,
    to: i32,
    near: Option<(u64, u64)>,
    toward: Option<(u64, u64)>,
    from_water: Option<i32>,
    to_water: Option<i32>,
}

#[derive(Clone)]
enum Kept {
    Way(Option<Way>),
    Course(Option<Vec<[f64; 2]>>),
}

#[inline]
fn bits(value: f64) -> u64 {
    (value + 0.0).to_bits()
}

/// THE WAYS OUT OF A HARBOUR: the shortest way from it to every place of the net, worked out once and only as far as it
/// has been asked for (`Sea::ways_out`), whoever asks. Each formation that crossed the water used to search the net for
/// itself, from its own exact place, though all of them leave by the same few harbours: a war with an army overseas
/// searched it thousands of times a week, which was most of what the war cost. The way from a harbour to another is
/// one, and only what lies before the one and after the other is the formation's own.
struct Out {
    /// Each place's km from the harbour (INFINITY: not come to yet), and the place it is come to by (-1: the harbour).
    km: Vec<f64>,
    by: Vec<i32>,
    settled: Vec<bool>,
    heap: BinaryHeap<Entry>,
}

/// What one search of the net works on, kept from one to the next: a place's figures are this search's where its `seen`
/// is this search's number.
#[derive(Default)]
struct Bench {
    search: u32,
    seen: Vec<u32>,
    best: Vec<f64>,
    by: Vec<i32>,
    done: Vec<bool>,
    /// How far on each place is guessed to be from the goals: asked once a place.
    ahead: Vec<f64>,
}

impl Bench {
    fn begin(&mut self, count: usize) {
        if self.seen.len() != count || self.search == u32::MAX {
            *self = Bench { search: 0, seen: vec![0; count], best: vec![0.0; count], by: vec![0; count], done: vec![false; count], ahead: vec![0.0; count] };
        }
        self.search += 1;
    }
}

/// The sea of a map, worked out as asked for and kept with it.
#[derive(Default)]
pub struct Sea {
    pub told: Option<Told>,
    shore: Option<Shore>,
    pub nodes: Vec<Node>,
    /// The harbours of each region with any, by region (regions in order).
    pub by_region: Vec<Vec<u32>>,
    pub regions: Vec<u32>,
    harbours: bool,
    net: Option<Net>,
    pub lanes: HashMap<u32, Vec<(u32, f64)>>,
    pub lanes_order: Vec<u32>,
    reaches: HashMap<(u64, u64), Vec<(u32, f64)>>,
    ways: HashMap<(WayKey, Option<((u64, u64), (u64, u64))>), Kept>,
    out_of: HashMap<u32, Out>,
    /// How far each place asked for is from the harbour it was asked from: all that is needed of a harbour's ways out
    /// (which are large) once the place has been asked for.
    far: HashMap<(u32, u32), f64>,
    /// The way between two harbours, quay to quay, straightened once: the same for all who sail it.
    between: HashMap<(u32, u32), Way>,
    /// Each harbour by the place off it.
    by_off: HashMap<(u64, u64), u32>,
    bench: Bench,
    sees: HashMap<u32, bool>,
    harbour_filing: Option<(Vec<u32>, Filing)>,
}

impl Sea {
    fn shore(&mut self, ask: &mut Ask) -> &mut Shore {
        if self.shore.is_none() {
            let told = self.told.take().unwrap_or_default();
            self.shore = Some(Shore::of(ask, &told));
            self.told = Some(told);
        }
        self.shore.as_mut().unwrap()
    }

    /// The shoreline's sizes: [stretches, shores, rays, corners, legs].
    pub fn shore_sizes(&mut self, ask: &mut Ask) -> [usize; 5] {
        let shore = self.shore(ask);
        [shore.count, shore.shores, shore.rays, shore.cx.len(), shore.legs.len()]
    }

    /// Whether the course between two places is over water all the way (waters.js clearWater).
    pub fn clear_water(&mut self, ask: &mut Ask, a: [f64; 2], b: [f64; 2]) -> bool {
        if ask.iced(a[1]) || ask.iced(b[1]) {
            return false;
        }
        if ask.region_at(a[0], a[1]) >= 0 || ask.region_at(b[0], b[1]) >= 0 {
            return false;
        }
        let flat = ask.flat();
        let km = ask.km(a[0], a[1], b[0], b[1]);
        let chords = if flat { 1.0 } else { max(1.0, ceil(km / CHORD_KM)) };
        let mut px = a[0];
        let mut py = a[1];
        let mut chord = 1.0;
        while chord <= chords {
            let q = if chord == chords { b } else { point_between(a[0], a[1], b[0], b[1], chord / chords, ask.measure) };
            let qx = if flat { q[0] } else { unwrap_lng(q[0], px) };
            if ask.iced(q[1]) {
                return false;
            }
            if self.shore(ask).cross(px, py, qx, q[1]) {
                return false;
            }
            px = if flat { qx } else { home_lng(qx) };
            py = q[1];
            chord += 1.0;
        }
        true
    }

    fn mark(&self, ask: &Ask, lng: f64, lat: f64) -> Option<bool> {
        match &self.told {
            Some(told) if !told.marks.is_empty() => mark_at(&told.marks, ask.measure, lng, lat),
            _ => None,
        }
    }

    /// Whether a place lies on water a fleet may lie on (sealanes.js atOpenSea).
    pub fn at_open_sea(&self, ask: &mut Ask, lng: f64, lat: f64) -> bool {
        if ask.region_at(lng, lat) >= 0 {
            return false;
        }
        if let Some(said) = self.mark(ask, lng, lat) {
            return said;
        }
        for [east, north] in ROUND {
            let round = offset_by(lng, lat, (east * SEA_ROOM_KM) / 2.0, (north * SEA_ROOM_KM) / 2.0, ask.measure);
            if ask.region_at(round[0], round[1]) >= 0 {
                return false;
            }
        }
        true
    }

    /// The place off a harbour with sea room, nearest `km` out (sealanes.js roomOff).
    fn room_off(ask: &mut Ask, lng: f64, lat: f64, region: i32, km: f64) -> Option<[f64; 2]> {
        if region < 0 || region as usize >= ask.coasts.len() {
            return None;
        }
        let inside = ask.coasts[region as usize].at;
        let far = ask.km(inside[0], inside[1], lng, lat);
        if !(far > 0.0) {
            return None;
        }
        let mut out = km;
        while out >= SEA_ROOM_KM {
            let place = point_between(inside[0], inside[1], lng, lat, (far + out) / far, ask.measure);
            let next = if out > OFFSHORE_KM { max(OFFSHORE_KM, out / 2.0) } else { out / 2.0 };
            if ask.region_at(place[0], place[1]) >= 0 {
                out = next;
                continue;
            }
            let reach = max(SEA_ROOM_KM, out / 2.0) / 2.0;
            if out < reach {
                break;
            }
            let mut clear = true;
            for [east, north] in ROUND {
                let round = offset_by(place[0], place[1], east * reach, north * reach, ask.measure);
                if ask.region_at(round[0], round[1]) >= 0 {
                    clear = false;
                    break;
                }
            }
            if clear {
                return Some(place);
            }
            out = next;
        }
        None
    }

    /// A place a little out to sea from a harbour (sealanes.js offshoreOf).
    pub fn offshore_of(ask: &mut Ask, lng: f64, lat: f64, region: i32, km: f64) -> [f64; 2] {
        if let Some(room) = Sea::room_off(ask, lng, lat, region, km) {
            return room;
        }
        if region < 0 || region as usize >= ask.coasts.len() {
            return [lng, lat];
        }
        let inside = ask.coasts[region as usize].at;
        let far = ask.km(inside[0], inside[1], lng, lat);
        if !(far > 0.0) {
            return [lng, lat];
        }
        let mut out = min(km, OFFSHORE_KM);
        while out >= 1.0 {
            let place = point_between(inside[0], inside[1], lng, lat, (far + out) / far, ask.measure);
            if ask.region_at(place[0], place[1]) < 0 {
                return place;
            }
            out /= 2.0;
        }
        [lng, lat]
    }

    /// Whether a coast place of a region is a harbour: the place off it where its fleets lie (sealanes.js harbourAt).
    fn harbour_at(&self, ask: &mut Ask, lng: f64, lat: f64, region: i32) -> Option<[f64; 2]> {
        match self.mark(ask, lng, lat) {
            Some(false) => None,
            Some(true) => {
                let out = Sea::offshore_of(ask, lng, lat, region, OFFSHORE_KM);
                if (out[0] == lng && out[1] == lat) || ask.iced(out[1]) { None } else { Some(out) }
            }
            None => {
                let room = Sea::room_off(ask, lng, lat, region, OFFSHORE_KM);
                room.filter(|room| !ask.iced(room[1]))
            }
        }
    }

    /// The harbours of the map and the open sea's own places (sealanes.js harboursOf).
    pub fn harbours(&mut self, ask: &mut Ask) {
        if self.harbours {
            return;
        }
        self.harbours = true;
        let regions = self.told.as_ref().map_or(0, |told| told.coast.len());
        self.by_region = vec![Vec::new(); regions];
        for region in 0..regions {
            let kept = self.harbours_of_region(ask, region);
            if !kept.is_empty() {
                self.file_region(region, kept);
            }
        }
        self.offings(ask);
    }

    fn harbours_of_region(&mut self, ask: &mut Ask, region: usize) -> Vec<Node> {
        let mut kept: Vec<Node> = Vec::new();
        let places = self.told.as_ref().unwrap().coast[region].len();
        for at in 0..places {
            let (place, shore) = {
                let told = self.told.as_ref().unwrap();
                (told.coast[region][at], told.runs[region].get(at).copied().unwrap_or(0.0))
            };
            if kept.iter().any(|other| ask.km(other.lng, other.lat, place[0], place[1]) < HARBOURS_APART_KM) {
                continue;
            }
            let Some(off) = self.harbour_at(ask, place[0], place[1], region as i32) else { continue };
            kept.push(Node { lng: place[0], lat: place[1], region: region as i32, shore, off });
            if kept.len() >= HARBOURS_MOST {
                break;
            }
        }
        kept
    }

    fn file_region(&mut self, region: usize, kept: Vec<Node>) {
        let mut list = Vec::with_capacity(kept.len());
        for node in kept {
            list.push(self.nodes.len() as u32);
            self.nodes.push(node);
        }
        self.by_region[region] = list;
        self.regions.push(region as u32);
    }

    /// The open sea's own places (sealanes.js offingsOf), after the harbours.
    fn offings(&mut self, ask: &mut Ask) {
        let mut found: Vec<[f64; 2]> = Vec::new();
        if ask.flat() {
            let (mut west, mut east, mut south, mut north) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
            let empty = Told::default();
            let told = self.told.as_ref().unwrap_or(&empty);
            for region in 0..ask.coasts.len() {
                let at = ask.coasts[region].at;
                let coast = told.coast.get(region).map(|places| places.as_slice()).unwrap_or(&[]);
                for place in std::iter::once(&at).chain(coast.iter()) {
                    if place[0] < west {
                        west = place[0];
                    }
                    if place[0] > east {
                        east = place[0];
                    }
                    if place[1] < south {
                        south = place[1];
                    }
                    if place[1] > north {
                        north = place[1];
                    }
                }
            }
            if east > west && north > south {
                let step = max(east - west, north - south) / OFFINGS_ACROSS_FLAT;
                let mut lat = south - step;
                while lat <= north + step {
                    let mut lng = west - step;
                    while lng <= east + step {
                        if ask.region_at(lng, lat) < 0 && self.at_open_sea(ask, lng, lat) {
                            found.push([lng, lat]);
                        }
                        lng += step;
                    }
                    lat += step;
                }
            }
        } else {
            let mut lat = ceil(ICE_SOUTH / OFFING_DEGREES) * OFFING_DEGREES;
            while lat <= ICE_NORTH {
                let mut lng = -180.0;
                while lng < 180.0 {
                    if ask.region_at(lng, lat) < 0 && self.at_open_sea(ask, lng, lat) {
                        found.push([lng, lat]);
                    }
                    lng += OFFING_DEGREES;
                }
                lat += OFFING_DEGREES;
            }
        }
        for place in found {
            self.nodes.push(Node { lng: place[0], lat: place[1], region: -1, shore: -1.0, off: place });
        }
    }

    fn net(&mut self, ask: &mut Ask) -> &mut Net {
        if self.net.is_none() {
            self.harbours(ask);
            self.shore(ask);
            let shore = self.shore.take().unwrap();
            let first = self.nodes.len();
            let mut xs: Vec<f64> = self.nodes.iter().map(|node| node.off[0]).collect();
            let mut ys: Vec<f64> = self.nodes.iter().map(|node| node.off[1]).collect();
            xs.extend_from_slice(&shore.cx);
            ys.extend_from_slice(&shore.cy);
            let count = xs.len();
            let mut links: Vec<Vec<(u32, f64)>> = vec![Vec::new(); count];
            let join = |links: &mut Vec<Vec<(u32, f64)>>, a: usize, b: usize, km: f64| {
                links[a].push((b as u32, km));
                links[b].push((a as u32, km));
            };
            for (a, b, km) in &shore.legs {
                join(&mut links, first + *a as usize, first + *b as usize, *km);
            }
            self.shore = Some(shore);
            for at in (0..first).rev() {
                self.by_off.insert((bits(self.nodes[at].off[0]), bits(self.nodes[at].off[1])), at as u32);
            }
            let degrees = if ask.flat() { max(1e-6, span_of(&xs, &ys) / 256.0) } else { 0.5 };
            let filing = Filing::of(ask.measure, xs.clone(), ys.clone(), degrees);
            let mut net = Net { count, first, xs, ys, links, label: Vec::new(), filing };
            for at in 0..first {
                let (x, y) = (net.xs[at], net.ys[at]);
                for (to, km) in self.reach_of(ask, &net, x, y, at as i64) {
                    join(&mut net.links, at, to as usize, km);
                }
            }
            // A WATER: all the net joins, named by the least place of it.
            let mut root: Vec<usize> = (0..count).collect();
            fn find(root: &mut [usize], mut at: usize) -> usize {
                let mut top = at;
                while root[top] != top {
                    top = root[top];
                }
                while root[at] != top {
                    let up = root[at];
                    root[at] = top;
                    at = up;
                }
                top
            }
            for at in 0..count {
                for link in 0..net.links[at].len() {
                    let a = find(&mut root, at);
                    let b = find(&mut root, net.links[at][link].0 as usize);
                    if a != b {
                        if a > b {
                            root[a] = b;
                        } else {
                            root[b] = a;
                        }
                    }
                }
            }
            net.label = (0..count).map(|at| find(&mut root, at) as i32).collect();
            self.net = Some(net);
        }
        self.net.as_mut().unwrap()
    }

    /// The places of the net a place has open water to, the nearest first (none of them `self`) (sealanes.js reachOf).
    fn reach_of(&mut self, ask: &mut Ask, net: &Net, lng: f64, lat: f64, own: i64) -> Vec<(u32, f64)> {
        let mut found = Vec::new();
        let mut from = 0;
        for tried in [ATTACH_TRIED, 4 * ATTACH_TRIED] {
            let near = net.filing.nearest(ask.measure, lng, lat, tried + 1, ATTACH_REACH_MOST_KM);
            let mut look = from;
            while look < near.len() && found.len() < ATTACH_KEPT {
                let (at, km) = near[look];
                if at as i64 != own && self.clear_water(ask, [lng, lat], [net.xs[at as usize], net.ys[at as usize]]) {
                    found.push((at, km));
                }
                look += 1;
            }
            if !found.is_empty() || near.len() <= tried {
                break;
            }
            from = near.len();
        }
        found
    }

    /// The places of the net a place at sea is joined to, kept (sealanes.js placeOnNet).
    fn place_on_net(&mut self, ask: &mut Ask, place: [f64; 2]) -> Vec<(u32, f64)> {
        self.net(ask);
        let key = (bits(place[0]), bits(place[1]));
        if let Some(found) = self.reaches.get(&key) {
            return found.clone();
        }
        let net = self.net.take().unwrap();
        let found = self.reach_of(ask, &net, place[0], place[1], -1);
        self.net = Some(net);
        if self.reaches.len() >= REACHES_KEPT_MOST {
            self.reaches.clear();
        }
        self.reaches.insert(key, found.clone());
        found
    }

    /// The water a harbour, or a place of the open sea, lies on (sealanes.js waterOf).
    pub fn water_of(&mut self, ask: &mut Ask, at: i64) -> i32 {
        let net = self.net(ask);
        if at >= 0 && (at as usize) < net.first { net.label[at as usize] } else { -1 }
    }

    /// The water a place at sea lies on, or -1 (sealanes.js waterAt).
    pub fn water_at(&mut self, ask: &mut Ask, lng: f64, lat: f64) -> i32 {
        let reach = self.place_on_net(ask, [lng, lat]);
        if reach.is_empty() { -1 } else { self.net.as_ref().unwrap().label[reach[0].0 as usize] }
    }

    /// The place of a water nearest a place (sealanes.js waterNear).
    pub fn water_near(&mut self, ask: &mut Ask, place: [f64; 2], water: i32, km: f64) -> Option<[f64; 2]> {
        self.net(ask);
        let net = self.net.as_ref().unwrap();
        let mut near = None;
        for (at, _) in net.filing.nearest(ask.measure, place[0], place[1], NEAR_WATER_TRIED, km) {
            let at = at as usize;
            if net.label[at] != water {
                continue;
            }
            if at < net.first && self.nodes[at].region >= 0 {
                return Some([net.xs[at], net.ys[at]]);
            }
            if near.is_none() {
                near = Some([net.xs[at], net.ys[at]]);
            }
        }
        near
    }

    /// The lanes out of a harbour or place of the open sea (sealanes.js lanesFrom).
    fn lanes_from(&mut self, ask: &mut Ask, from: u32) -> &[(u32, f64)] {
        if !self.lanes.contains_key(&from) {
            self.lay_lanes(ask, from);
        }
        &self.lanes[&from]
    }

    fn lay_lanes(&mut self, ask: &mut Ask, from: u32) {
        let here = self.nodes[from as usize];
        let flat = ask.flat();
        let [hx, hy] = here.off;
        let across = if flat { 1.0 } else { max(0.05, cosine_of_degrees(hy)) };
        let keep = |into: &mut Vec<(u32, f64)>, most: usize, entry: (u32, f64)| {
            let mut at = into.len();
            while at > 0 && (into[at - 1].1 > entry.1 || (into[at - 1].1 == entry.1 && into[at - 1].0 > entry.0)) {
                at -= 1;
            }
            if at >= most {
                return;
            }
            into.insert(at, entry);
            if into.len() > most {
                into.pop();
            }
        };
        let mut nearest: Vec<(u32, f64)> = Vec::new();
        let mut each_way: Vec<Vec<(u32, f64)>> = vec![Vec::new(); 8];
        let mut offing_each_way: Vec<Vec<(u32, f64)>> = vec![Vec::new(); 8];
        for at in 0..self.nodes.len() {
            if at as u32 == from {
                continue;
            }
            let there = self.nodes[at];
            let dx = ((if flat { there.off[0] } else { unwrap_lng(there.off[0], hx) }) - hx) * across;
            let dy = there.off[1] - hy;
            let ax = if dx < 0.0 { -dx } else { dx };
            let ay = if dy < 0.0 { -dy } else { dy };
            let way = if ax > 2.0 * ay {
                if dx > 0.0 { 0 } else { 4 }
            } else if ay > 2.0 * ax {
                if dy > 0.0 { 2 } else { 6 }
            } else if dx > 0.0 {
                if dy > 0.0 { 1 } else { 7 }
            } else if dy > 0.0 {
                3
            } else {
                5
            };
            let entry = (at as u32, dx * dx + dy * dy);
            keep(&mut nearest, NEAREST_TRIED, entry);
            keep(&mut each_way[way], TRIED_EACH_WAY, entry);
            if there.region < 0 {
                keep(&mut offing_each_way[way], TRIED_EACH_WAY, entry);
            }
        }
        let mut seen: HashSet<u32> = HashSet::default();
        let mut lanes: Vec<(u32, f64)> = Vec::new();
        let mut try_lane = |sea: &mut Sea, ask: &mut Ask, lanes: &mut Vec<(u32, f64)>, to: u32| -> bool {
            if !seen.insert(to) {
                return lanes.iter().any(|lane| lane.0 == to);
            }
            let there = sea.nodes[to as usize];
            if !sea.clear_water(ask, here.off, there.off) {
                return false;
            }
            lanes.push((to, ask.km(hx, hy, there.off[0], there.off[1])));
            true
        };
        let mut near = 0;
        for other in &nearest {
            if near >= NEAREST_KEPT {
                break;
            }
            if try_lane(self, ask, &mut lanes, other.0) {
                near += 1;
            }
        }
        for there in each_way.iter().chain(offing_each_way.iter()) {
            for other in there {
                if try_lane(self, ask, &mut lanes, other.0) {
                    break;
                }
            }
        }
        self.lanes.insert(from, lanes);
        self.lanes_order.push(from);
    }

    /// The shortest way along the net and the lanes from a harbour to each of `goals`, in km (INFINITY where none leads
    /// there): its ways out (`Out`), gone on with until every goal is settled. The same whoever asked before, and for
    /// what: the places are settled in one order, by their km and then their number.
    fn ways_out(&mut self, ask: &mut Ask, harbour: u32, goals: &[(u32, f64)]) -> Vec<f64> {
        let count = self.net(ask).count;
        let mut out = match self.out_of.remove(&harbour) {
            Some(out) => out,
            None => {
                if (self.out_of.len() + 1) * count > OUT_OF_PLACES_MOST {
                    self.out_of.clear();
                }
                let mut out = Out { km: vec![f64::INFINITY; count], by: vec![-1; count], settled: vec![false; count], heap: BinaryHeap::new() };
                out.km[harbour as usize] = 0.0;
                out.heap.push(Entry(0.0, harbour as i64));
                out
            }
        };
        let mut left = goals.iter().filter(|goal| !out.settled[goal.0 as usize]).count();
        while left > 0 {
            let Some(Entry(_, node)) = out.heap.pop() else { break };
            let node = node as usize;
            if out.settled[node] {
                continue;
            }
            out.settled[node] = true;
            left -= goals.iter().filter(|goal| goal.0 as usize == node).count();
            let total = out.km[node];
            let mut relax = |to: u32, km: f64| {
                let at = to as usize;
                if total + km < out.km[at] {
                    out.km[at] = total + km;
                    out.by[at] = node as i32;
                    out.heap.push(Entry(total + km, to as i64));
                }
            };
            let net = self.net.as_ref().unwrap();
            for (to, km) in &net.links[node] {
                relax(*to, *km);
            }
            if node < net.first {
                for (to, km) in self.lanes_from(ask, node as u32) {
                    relax(*to, *km);
                }
            }
        }
        let far = goals.iter().map(|goal| out.km[goal.0 as usize]).collect();
        self.out_of.insert(harbour, out);
        far
    }

    /// Which of the harbours `starts` and which of `goals` the shortest way of all leads between, each with the km to it
    /// or on from it.
    fn shortest_out(&mut self, ask: &mut Ask, starts: &[(u32, f64)], goals: &[(u32, f64)]) -> Option<(u32, u32)> {
        let mut best: Option<(f64, u32, u32)> = None;
        for (start, before) in starts {
            if goals.iter().any(|goal| !self.far.contains_key(&(*start, goal.0))) {
                let far = self.ways_out(ask, *start, goals);
                if self.far.len() >= FAR_KEPT_MOST {
                    self.far.clear();
                }
                for (goal, km) in goals.iter().zip(far) {
                    self.far.insert((*start, goal.0), km);
                }
            }
            for (goal, after) in goals {
                let total = before + self.far[&(*start, *goal)] + after;
                if total < best.map_or(f64::INFINITY, |best| best.0) {
                    best = Some((total, *start, *goal));
                }
            }
        }
        best.map(|(_, start, goal)| (start, goal))
    }

    /// The places of the net the shortest way from a harbour to a place it leads to takes, both among them.
    fn taken_out(&mut self, ask: &mut Ask, start: u32, goal: u32) -> Vec<u32> {
        self.ways_out(ask, start, &[(goal, 0.0)]);
        let out = &self.out_of[&start];
        let mut taken = vec![goal];
        let mut at = out.by[goal as usize];
        while at >= 0 {
            taken.push(at as u32);
            at = out.by[at as usize];
        }
        taken.reverse();
        taken
    }

    /// A short way along the net and the lanes from any of `starts` to any of `goals` (sealanes.js searchNet): for one
    /// that begins at a place of its own, a fleet at sea.
    fn search_net(&mut self, ask: &mut Ask, starts: &[(u32, f64)], goals: &[(u32, f64)]) -> Option<Vec<u32>> {
        let mut bench = std::mem::take(&mut self.bench);
        bench.begin(self.net(ask).count);
        let found = self.search_on(ask, &mut bench, starts, goals);
        self.bench = bench;
        found
    }

    fn search_on(&mut self, ask: &mut Ask, bench: &mut Bench, starts: &[(u32, f64)], goals: &[(u32, f64)]) -> Option<Vec<u32>> {
        const END: i64 = -1;
        let mut goal_list: Vec<(u32, f64)> = Vec::new();
        for (node, km) in goals {
            match goal_list.iter_mut().find(|entry| entry.0 == *node) {
                Some(entry) => entry.1 = *km,
                None => goal_list.push((*node, *km)),
            }
        }
        let measure = ask.measure;
        let guess = |net: &Net, node: u32| -> f64 {
            let mut least = f64::INFINITY;
            for (other, on) in &goal_list {
                let km = km_between(net.xs[node as usize], net.ys[node as usize], net.xs[*other as usize], net.ys[*other as usize], measure) + on;
                if km < least {
                    least = km;
                }
            }
            least
        };
        let mut heap: BinaryHeap<Entry> = BinaryHeap::new();
        // (How far on a place is guessed to be is asked only of one come to by a better way, and once.)
        let relax = |bench: &mut Bench, heap: &mut BinaryHeap<Entry>, net: &Net, node: u32, total: f64, by: i32| {
            let at = node as usize;
            if bench.seen[at] != bench.search {
                bench.seen[at] = bench.search;
                bench.done[at] = false;
                bench.ahead[at] = guess(net, node);
            } else if bench.best[at] <= total {
                return;
            }
            bench.best[at] = total;
            bench.by[at] = by;
            heap.push(Entry(total + bench.ahead[at] * LEAN, node as i64));
        };
        for (node, km) in starts {
            relax(bench, &mut heap, self.net.as_ref().unwrap(), *node, *km, -2);
        }
        let mut end: Option<(f64, u32)> = None;
        let mut ended = false;
        while let Some(Entry(_, node)) = heap.pop() {
            if node == END {
                ended = true;
                break;
            }
            let at = node as usize;
            if bench.done[at] {
                continue;
            }
            bench.done[at] = true;
            let total = bench.best[at];
            if let Some((_, on)) = goal_list.iter().find(|goal| goal.0 as usize == at)
                && end.is_none_or(|end| end.0 > total + on)
            {
                end = Some((total + on, at as u32));
                heap.push(Entry(total + on, END));
            }
            let first = {
                let net = self.net.as_ref().unwrap();
                for (to, km) in &net.links[at] {
                    relax(bench, &mut heap, net, *to, total + km, at as i32);
                }
                net.first
            };
            if at < first {
                self.lanes_from(ask, at as u32);
                let net = self.net.as_ref().unwrap();
                for (to, km) in &self.lanes[&(at as u32)] {
                    relax(bench, &mut heap, net, *to, total + km, at as i32);
                }
            }
        }
        let (_, last) = end.filter(|_| ended)?;
        let mut taken = vec![last];
        let mut at = bench.by[last as usize];
        while at >= 0 {
            taken.push(at as u32);
            at = bench.by[at as usize];
        }
        taken.reverse();
        Some(taken)
    }

    /// A way of places at sea, straightened (sealanes.js straighten).
    fn straighten(&mut self, ask: &mut Ask, points: Vec<[f64; 2]>) -> Vec<[f64; 2]> {
        if points.len() <= 2 {
            return points;
        }
        let mut course = vec![points[0]];
        let last = points.len() - 1;
        let mut at = 0;
        while at < last {
            let mut good = at + 1;
            if self.clear_water(ask, points[at], points[last]) {
                good = last;
            } else {
                let mut bad = last as i64;
                let mut leap = 2;
                while at + leap < last {
                    if !self.clear_water(ask, points[at], points[at + leap]) {
                        bad = (at + leap) as i64;
                        break;
                    }
                    good = at + leap;
                    leap *= 2;
                }
                while bad - good as i64 > 1 {
                    let middle = ((good as i64 + bad) >> 1) as usize;
                    if self.clear_water(ask, points[at], points[middle]) {
                        good = middle;
                    } else {
                        bad = middle as i64;
                    }
                }
            }
            course.push(points[good]);
            at = good;
        }
        course
    }

    fn remember(&mut self, key: (WayKey, Option<((u64, u64), (u64, u64))>), kept: Kept) {
        if self.ways.len() >= SEA_WAYS_KEPT_MOST {
            self.ways.clear();
        }
        self.ways.insert(key, kept);
    }

    /// The course from one place at sea to another (sealanes.js seaCourse).
    pub fn sea_course(&mut self, ask: &mut Ask, from: [f64; 2], to: [f64; 2]) -> Option<Vec<[f64; 2]>> {
        if self.clear_water(ask, from, to) {
            return Some(vec![from, to]);
        }
        self.net(ask);
        let key = (WayKey { from: -1, to: -1, near: None, toward: None, from_water: None, to_water: None }, Some(((bits(from[0]), bits(from[1])), (bits(to[0]), bits(to[1])))));
        if let Some(Kept::Course(kept)) = self.ways.get(&key) {
            return kept.clone();
        }
        let starts = self.place_on_net(ask, from);
        let ends = self.place_on_net(ask, to);
        let label = |sea: &Sea, at: u32| sea.net.as_ref().unwrap().label[at as usize];
        if starts.is_empty() || ends.is_empty() || label(self, starts[0].0) != label(self, ends[0].0) {
            self.remember(key, Kept::Course(None));
            return None;
        }
        // (From a harbour, along its ways out, worked out once for whoever asks: the staffs measure the voyages from every
        // harbour they hold, and their fleets sail from them. From any other place, by a search of its own.)
        let harbour = self.by_off.get(&(bits(from[0]), bits(from[1]))).copied();
        let taken = match harbour {
            Some(harbour) => self.shortest_out(ask, &[(harbour, 0.0)], &ends).map(|(start, goal)| self.taken_out(ask, start, goal)),
            None => self.search_net(ask, &starts, &ends),
        };
        let Some(taken) = taken else {
            self.remember(key, Kept::Course(None));
            return None;
        };
        let net = self.net.as_ref().unwrap();
        let mut points = vec![from];
        points.extend(taken.iter().map(|node| [net.xs[*node as usize], net.ys[*node as usize]]));
        points.push(to);
        let course = self.straighten(ask, points);
        self.remember(key, Kept::Course(Some(course.clone())));
        Some(course)
    }

    /// The way from quay to quay along the places taken of the net, straightened.
    fn sail(&mut self, ask: &mut Ask, taken: &[u32]) -> Way {
        let first = self.nodes[taken[0] as usize];
        let last = self.nodes[taken[taken.len() - 1] as usize];
        let net = self.net.as_ref().unwrap();
        let afloat = taken.iter().map(|node| [net.xs[*node as usize], net.ys[*node as usize]]).collect();
        let mut points = vec![[first.lng, first.lat]];
        points.extend(self.straighten(ask, afloat));
        points.push([last.lng, last.lat]);
        let mut km = 0.0;
        for leg in 0..points.len() - 1 {
            km += ask.km(points[leg][0], points[leg][1], points[leg + 1][0], points[leg + 1][1]);
        }
        Way { points, km }
    }

    /// The way by sea from one region's coast to another's (sealanes.js seaWay).
    #[allow(clippy::too_many_arguments)]
    pub fn sea_way(&mut self, ask: &mut Ask, from_region: i32, to_region: i32, near: Option<[f64; 2]>, toward: Option<[f64; 2]>, from_water: Option<i32>, to_water: Option<i32>) -> Option<Way> {
        self.net(ask);
        let of_region = |sea: &Sea, region: i32| -> Option<Vec<u32>> {
            if region < 0 {
                return None;
            }
            sea.by_region.get(region as usize).filter(|nodes| !nodes.is_empty()).cloned()
        };
        let on_water = |sea: &Sea, nodes: Option<Vec<u32>>, water: Option<i32>| -> Option<Vec<u32>> {
            let label = &sea.net.as_ref().unwrap().label;
            match water {
                None => nodes,
                Some(water) => nodes.map(|nodes| nodes.into_iter().filter(|at| label[*at as usize] == water).collect()),
            }
        };
        let starts = on_water(self, of_region(self, from_region), from_water);
        let goals = on_water(self, of_region(self, to_region), to_water);
        let (Some(mut starts), Some(mut goals)) = (starts, goals) else { return None };
        if starts.is_empty() || goals.is_empty() {
            return None;
        }
        {
            let label = &self.net.as_ref().unwrap().label;
            let start_waters: HashSet<i32> = starts.iter().map(|at| label[*at as usize]).collect();
            goals.retain(|at| start_waters.contains(&label[*at as usize]));
            let goal_waters: HashSet<i32> = goals.iter().map(|at| label[*at as usize]).collect();
            starts.retain(|at| goal_waters.contains(&label[*at as usize]));
        }
        if starts.is_empty() || goals.is_empty() {
            return None;
        }
        let key = (
            WayKey { from: from_region, to: to_region, near: near.map(|place| (bits(place[0]), bits(place[1]))), toward: toward.map(|place| (bits(place[0]), bits(place[1]))), from_water, to_water },
            None,
        );
        if let Some(Kept::Way(kept)) = self.ways.get(&key) {
            return kept.clone();
        }
        let measure = ask.measure;
        let (start_list, goal_list) = {
            let net = self.net.as_ref().unwrap();
            let start_list: Vec<(u32, f64)> = starts.iter().map(|at| (*at, near.map_or(0.0, |near| km_between(near[0], near[1], net.xs[*at as usize], net.ys[*at as usize], measure)))).collect();
            let goal_list: Vec<(u32, f64)> = goals.iter().map(|at| (*at, toward.map_or(0.0, |toward| km_between(net.xs[*at as usize], net.ys[*at as usize], toward[0], toward[1], measure)))).collect();
            (start_list, goal_list)
        };
        let Some(ends) = self.shortest_out(ask, &start_list, &goal_list) else {
            self.remember(key, Kept::Way(None));
            return None;
        };
        let way = match self.between.get(&ends) {
            Some(way) => way.clone(),
            None => {
                let taken = self.taken_out(ask, ends.0, ends.1);
                let way = self.sail(ask, &taken);
                if self.between.len() >= SEA_WAYS_KEPT_MOST {
                    self.between.clear();
                }
                self.between.insert(ends, way.clone());
                way
            }
        };
        self.remember(key, Kept::Way(Some(way.clone())));
        Some(way)
    }

    /// The harbour nearest a place as the crow flies, of the regions `wanted` (by region, or every one) says yes to
    /// (sealanes.js harbourNearest): its index.
    pub fn harbour_nearest(&mut self, ask: &mut Ask, lng: f64, lat: f64, wanted: Option<&[u8]>) -> i64 {
        self.harbours(ask);
        let mut best: i64 = -1;
        let mut least = f64::INFINITY;
        for region in &self.regions {
            if wanted.is_some_and(|table| table.get(*region as usize) != Some(&1)) {
                continue;
            }
            for at in &self.by_region[*region as usize] {
                let node = self.nodes[*at as usize];
                let km = ask.km(node.lng, node.lat, lng, lat);
                if km < least || (km == least && best >= 0 && (*at as i64) < best) {
                    least = km;
                    best = *at as i64;
                }
            }
        }
        best
    }

    /// Whether a harbour sees the open sea (sealanes.js seesOpenSea).
    pub fn sees_open_sea(&mut self, ask: &mut Ask, at: u32) -> bool {
        self.harbours(ask);
        if let Some(known) = self.sees.get(&at) {
            return *known;
        }
        let here = self.nodes[at as usize].off;
        let mut near: Vec<(u32, f64)> = Vec::new();
        for other in 0..self.nodes.len() {
            let node = self.nodes[other];
            if node.region >= 0 {
                continue;
            }
            near.push((other as u32, ask.km(here[0], here[1], node.lng, node.lat)));
        }
        sort_found(&mut near);
        let mut known = false;
        for (other, _) in near.iter().take(OFFINGS_TRIED) {
            let off = self.nodes[*other as usize].off;
            if self.clear_water(ask, here, off) {
                known = true;
                break;
            }
        }
        self.sees.insert(at, known);
        known
    }

    /// The harbour a place at sea makes for: the nearest it has open water to, of those `wanted` (by region, or every
    /// one) (sealanes.js nearestHarbour): its index, or -1.
    pub fn nearest_harbour(&mut self, ask: &mut Ask, lng: f64, lat: f64, wanted: Option<&[u8]>) -> i64 {
        self.harbours(ask);
        if self.harbour_filing.is_none() {
            let harbours: Vec<u32> = (0..self.nodes.len() as u32).filter(|at| self.nodes[*at as usize].region >= 0).collect();
            let xs: Vec<f64> = harbours.iter().map(|at| self.nodes[*at as usize].off[0]).collect();
            let ys: Vec<f64> = harbours.iter().map(|at| self.nodes[*at as usize].off[1]).collect();
            let degrees = if ask.flat() { max(1e-6, span_of(&xs, &ys) / 128.0) } else { 1.0 };
            let filing = Filing::of(ask.measure, xs, ys, degrees);
            self.harbour_filing = Some((harbours, filing));
        }
        let mut from = 0;
        let mut count = 16;
        loop {
            let near = {
                let (_, filing) = self.harbour_filing.as_ref().unwrap();
                filing.nearest(ask.measure, lng, lat, count, HARBOUR_REACH_MOST_KM)
            };
            for look in from..near.len() {
                let at = self.harbour_filing.as_ref().unwrap().0[near[look].0 as usize];
                let node = self.nodes[at as usize];
                if wanted.is_some_and(|table| table.get(node.region as usize) != Some(&1)) {
                    continue;
                }
                if self.clear_water(ask, [lng, lat], node.off) {
                    return at as i64;
                }
            }
            if near.len() < count {
                return -1;
            }
            from = near.len();
            count *= 4;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stretches_meet_where_they_cross_or_touch() {
        assert!(meet(0.0, 0.0, 2.0, 2.0, 0.0, 2.0, 2.0, 0.0), "an X");
        assert!(meet(0.0, 0.0, 2.0, 0.0, 2.0, 0.0, 3.0, 1.0), "end to end");
        assert!(!meet(0.0, 0.0, 1.0, 0.0, 2.0, 0.0, 3.0, 0.0), "in line, apart");
        assert!(!meet(0.0, 0.0, 1.0, 1.0, 0.0, 1.0, 0.4, 0.9), "short of it");
        assert_eq!(turn_of(0.0), TURN, "no turn is a whole turn");
        assert_eq!(turn_of(-PI / 2.0), 1.5 * PI);
    }

    #[test]
    fn the_filing_finds_the_nearest_as_a_look_at_every_one_does() {
        let mut s: u64 = 7;
        let mut rnd = || {
            s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (s >> 11) as f64 / (1u64 << 53) as f64
        };
        for flat in [false, true] {
            let measure = Measure::new(flat, 50.0, 1.0);
            let (xs, ys): (Vec<f64>, Vec<f64>) = (0..400).map(|_| (-30.0 + 60.0 * rnd(), -20.0 + 40.0 * rnd())).unzip();
            let filing = Filing::of(&measure, xs.clone(), ys.clone(), 0.5);
            for _ in 0..50 {
                let (lng, lat) = (-35.0 + 70.0 * rnd(), -25.0 + 50.0 * rnd());
                let km = 300.0 + 3000.0 * rnd();
                let mut all: Vec<(u32, f64)> = (0..xs.len()).map(|at| (at as u32, km_between(lng, lat, xs[at], ys[at], &measure))).filter(|(_, far)| *far <= km).collect();
                sort_found(&mut all);
                all.truncate(9);
                assert_eq!(filing.nearest(&measure, lng, lat, 9, km), all);
            }
        }
    }

    #[test]
    fn the_nearest_mark_says_what_is_water() {
        let marks = [[10.0, 50.0, f64::NAN, 1.0], [10.2, 50.0, 30.0, 0.0]];
        assert_eq!(mark_at(&marks, &Measure::PLAIN, 10.25, 50.0), Some(false), "the nearer mark");
        assert_eq!(mark_at(&marks, &Measure::PLAIN, 9.9, 50.0), Some(true));
        assert_eq!(mark_at(&marks, &Measure::PLAIN, 20.0, 50.0), None, "out of every mark's reach");
    }
}
