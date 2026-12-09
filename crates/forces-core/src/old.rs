/*! Open Historia — forces core: the ground as worlds kept it before the ground tree, read once to be converted © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of src/runtime/forces/oldGround.js, and of ground.js convertRecords. Before the
// ground tree a world kept the ground troops had taken as records laid over each region's
// holder in the records: bands, fills, settled parts and days' strokes. They cross into the
// core as data (`OldRegion`: the door parses them, owners as numbers), and are read here just
// as the old engine read them: who holds a place (holder_at), each of a region's own places
// (holder_of_place), and where the records' edges run (edge_in). `convert` lays them into the
// tree once.

use crate::bintree::{FRONT_DEPTH, MIXED, World};
use crate::globe::unwrap_lng;
use crate::ground::{Ground, off_stretch, turn_of};
use crate::num::{floor, max, max3, min, min3, round, sqrt};
use crate::project::{to_lat, to_lng, to_x, to_y};
use crate::fast::{HashMap, HashSet};

const PLACE_NEAR_STEPS: i64 = 8;
const FILE_KM: f64 = 5.0;
const GROWN: f64 = 1.5;

/// An outline (a MultiPolygon's rings, holes and all): its edges filed by strips of latitude for whether a place lies
/// inside it, and every edge for whether one runs through a triangle (oldGround.js insideOutline).
pub struct Outline {
    edges: Vec<f64>,
    all: Vec<f64>,
    west: f64,
    east: f64,
    south: f64,
    north: f64,
    strips: usize,
    height: f64,
    filed: Vec<Vec<usize>>,
}

impl Outline {
    /// `rings`: each ring's corners [lng, lat, ...], closed (its last corner its first).
    pub fn new(rings: &[Vec<f64>]) -> Outline {
        let mut edges = Vec::new();
        let mut all = Vec::new();
        let (mut west, mut east, mut south, mut north) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for ring in rings {
            let mut at = 2;
            while at + 1 < ring.len() {
                let (xa, ya, xb, yb) = (ring[at - 2], ring[at - 1], ring[at], ring[at + 1]);
                if xa < west {
                    west = xa;
                }
                if xa > east {
                    east = xa;
                }
                if ya < south {
                    south = ya;
                }
                if ya > north {
                    north = ya;
                }
                if ya != yb {
                    edges.extend_from_slice(&[xa, ya, xb, yb]);
                }
                all.extend_from_slice(&[xa, ya, xb, yb]);
                at += 2;
            }
        }
        let count = edges.len() / 4;
        let strips = if count == 0 { 0 } else { max(1.0, min(512.0, round(sqrt(count as f64) * 2.0))) as usize };
        let mut height = if strips > 0 { (north - south) / strips as f64 } else { 1.0 };
        if height == 0.0 || height.is_nan() {
            height = 1.0;
        }
        let mut filed = vec![Vec::new(); strips];
        for edge in 0..count {
            let low = min(edges[edge * 4 + 1], edges[edge * 4 + 3]);
            let high = max(edges[edge * 4 + 1], edges[edge * 4 + 3]);
            let from = max(0.0, min(strips as f64 - 1.0, floor((low - south) / height))) as usize;
            let to = max(0.0, min(strips as f64 - 1.0, floor((high - south) / height))) as usize;
            for strip in from..=to {
                filed[strip].push(edge);
            }
        }
        Outline { edges, all, west, east, south, north, strips, height, filed }
    }

    pub fn inside(&self, lng: f64, lat: f64) -> bool {
        if self.strips == 0 {
            return false;
        }
        if lng < self.west || lng > self.east || lat < self.south || lat > self.north {
            return false;
        }
        let strip = max(0.0, min(self.strips as f64 - 1.0, floor((lat - self.south) / self.height))) as usize;
        let mut odd = false;
        for &edge in &self.filed[strip] {
            let e = &self.edges[edge * 4..edge * 4 + 4];
            if (e[1] > lat) == (e[3] > lat) {
                continue;
            }
            if lng < e[0] + ((lat - e[1]) * (e[2] - e[0])) / (e[3] - e[1]) {
                odd = !odd;
            }
        }
        odd
    }

    pub fn meets(&self, tri: &[f64; 6]) -> bool {
        if self.strips == 0 {
            return false;
        }
        let tw = min3(tri[0], tri[2], tri[4]);
        let te = max3(tri[0], tri[2], tri[4]);
        let ts = min3(tri[1], tri[3], tri[5]);
        let tn = max3(tri[1], tri[3], tri[5]);
        if te < self.west || tw > self.east || tn < self.south || ts > self.north {
            return false;
        }
        let mut at = 0;
        while at < self.all.len() {
            let (xa, ya, xb, yb) = (self.all[at], self.all[at + 1], self.all[at + 2], self.all[at + 3]);
            at += 4;
            if max(xa, xb) < tw || min(xa, xb) > te || max(ya, yb) < ts || min(ya, yb) > tn {
                continue;
            }
            if segment_in_triangle(tri, xa, ya, xb, yb) {
                return true;
            }
        }
        false
    }
}

fn in_triangle(tri: &[f64; 6], px: f64, py: f64) -> bool {
    let one = turn_of(tri[0], tri[1], tri[2], tri[3], px, py);
    let two = turn_of(tri[2], tri[3], tri[4], tri[5], px, py);
    let three = turn_of(tri[4], tri[5], tri[0], tri[1], px, py);
    (one >= 0.0 && two >= 0.0 && three >= 0.0) || (one <= 0.0 && two <= 0.0 && three <= 0.0)
}

fn stretches_meet(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, dx: f64, dy: f64) -> bool {
    let d1 = turn_of(cx, cy, dx, dy, ax, ay);
    let d2 = turn_of(cx, cy, dx, dy, bx, by);
    let d3 = turn_of(ax, ay, bx, by, cx, cy);
    let d4 = turn_of(ax, ay, bx, by, dx, dy);
    if ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0)) {
        return true;
    }
    let on = |px: f64, py: f64, qx: f64, qy: f64, rx: f64, ry: f64| min(px, qx) <= rx && rx <= max(px, qx) && min(py, qy) <= ry && ry <= max(py, qy);
    (d1 == 0.0 && on(cx, cy, dx, dy, ax, ay)) || (d2 == 0.0 && on(cx, cy, dx, dy, bx, by)) || (d3 == 0.0 && on(ax, ay, bx, by, cx, cy)) || (d4 == 0.0 && on(ax, ay, bx, by, dx, dy))
}

fn segment_in_triangle(tri: &[f64; 6], xa: f64, ya: f64, xb: f64, yb: f64) -> bool {
    if in_triangle(tri, xa, ya) || in_triangle(tri, xb, yb) {
        return true;
    }
    let mut at = 0;
    while at < 6 {
        if stretches_meet(xa, ya, xb, yb, tri[at], tri[at + 1], tri[(at + 2) % 6], tri[(at + 3) % 6]) {
            return true;
        }
        at += 2;
    }
    false
}

fn stretches_apart(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, dx: f64, dy: f64) -> f64 {
    if stretches_meet(ax, ay, bx, by, cx, cy, dx, dy) {
        return 0.0;
    }
    min(min(off_stretch(ax, ay, cx, cy, dx, dy), off_stretch(bx, by, cx, cy, dx, dy)), min(off_stretch(cx, cy, ax, ay, bx, by), off_stretch(dx, dy, ax, ay, bx, by)))
}

/// A band record: what it covers and so many kilometres round it, its corners in km from its first on the region's
/// scale, and its box.
pub struct OldBand {
    pub o: u32,
    pub ax: f64,
    pub ay: f64,
    pub bx: f64,
    pub by: f64,
    pub r: f64,
    pub more: Option<Vec<f64>>,
    pub seq: usize,
    corners: Vec<f64>,
    west: f64,
    east: f64,
    south: f64,
    north: f64,
}

/// A record laid over a region's whole (oldGround.js `wide`).
pub enum Wide {
    Part { o: u32, inside: Outline, seq: usize },
    Day { o: u32, inside: Option<Outline>, held: HashSet<usize>, seq: usize },
    Fill { o: u32, from: Vec<u32>, places: HashSet<usize>, inside: Option<Outline>, rivals: Option<HashSet<usize>>, seq: usize },
}

impl Wide {
    fn seq(&self) -> usize {
        match self {
            Wide::Part { seq, .. } | Wide::Day { seq, .. } | Wide::Fill { seq, .. } => *seq,
        }
    }
    fn owner(&self) -> u32 {
        match self {
            Wide::Part { o, .. } | Wide::Day { o, .. } | Wide::Fill { o, .. } => *o,
        }
    }
}

/// What a decider is: a band, a wide record, or nobody (the region's holder in the records).
#[derive(Clone, Copy, PartialEq)]
enum Decider {
    Band(usize),
    Wide(usize),
    Base,
}

/// One region's old records, read.
pub struct OldRegion {
    pub region: u16,
    places: Vec<f64>,
    kx: f64,
    ky: f64,
    area_km2: f64,
    turn: Option<f64>,
    flat: bool,
    pub bands: Vec<OldBand>,
    pub wide: Vec<Wide>,
    cols: usize,
    rows: usize,
    west: f64,
    south: f64,
    squares: Vec<Vec<usize>>,
    filed_places: Option<(HashMap<(i64, i64), Vec<usize>>, f64)>,
}

/// A row as the door hands it over: kind 0 a band [owner, ax, ay, bx, by, r, more...], 1 a part [owner, rings], 2 a day
/// [owner, rings, odd places], 3 a fill [owner, from owners, places at [lng, lat...], rings (none: no outline)].
pub enum OldRow {
    Band { o: u32, numbers: [f64; 5], more: Option<Vec<f64>> },
    Part { o: u32, rings: Vec<Vec<f64>> },
    Day { o: u32, rings: Vec<Vec<f64>>, odd: Vec<usize> },
    Fill { o: u32, from: Vec<u32>, at: Vec<f64>, rings: Option<Vec<Vec<f64>>> },
}

impl OldRegion {
    fn across(&self, degrees: f64) -> f64 {
        if self.flat {
            degrees
        } else if degrees > 180.0 {
            degrees - 360.0
        } else if degrees < -180.0 {
            degrees + 360.0
        } else {
            degrees
        }
    }

    fn in_turn(&self, lng: f64) -> f64 {
        match self.turn {
            Some(at) => unwrap_lng(lng, at),
            None => lng,
        }
    }

    fn filed(&mut self) -> (&HashMap<(i64, i64), Vec<usize>>, f64) {
        if self.filed_places.is_none() {
            let places = &self.places;
            let count = places.len() / 2;
            let spacing = sqrt(self.area_km2 / max(1.0, count as f64));
            let spacing = if spacing == 0.0 || spacing.is_nan() { 1.0 } else { spacing };
            let mut filed: HashMap<(i64, i64), Vec<usize>> = HashMap::default();
            for at in 0..count {
                let key = (floor((self.across(places[at * 2] - places[0]) * self.kx) / spacing) as i64, floor(((places[at * 2 + 1] - places[1]) * self.ky) / spacing) as i64);
                filed.entry(key).or_default().push(at);
            }
            self.filed_places = Some((filed, spacing));
        }
        let (filed, spacing) = self.filed_places.as_ref().unwrap();
        (filed, *spacing)
    }

    fn place_near<F: Fn(usize) -> bool>(&mut self, lng: f64, lat: f64, wanted: Option<F>) -> i64 {
        let (px, py) = (self.across(lng - self.places[0]) * self.kx, (lat - self.places[1]) * self.ky);
        self.filed();
        let (filed, spacing) = self.filed_places.as_ref().map(|(f, s)| (f, *s)).unwrap();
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
                        if let Some(wanted) = &wanted {
                            if !wanted(at) {
                                continue;
                            }
                        }
                        let x = self.across(self.places[at * 2] - self.places[0]) * self.kx - px;
                        let y = (self.places[at * 2 + 1] - self.places[1]) * self.ky - py;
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

    fn under(&self, band: &OldBand, lng: f64, lat: f64) -> bool {
        let corners = &band.corners;
        let px = self.across(lng - band.ax) * self.kx;
        let py = (lat - band.ay) * self.ky;
        if px < band.west || px > band.east || py < band.south || py > band.north {
            return false;
        }
        if corners.len() == 4 {
            return off_stretch(px, py, 0.0, 0.0, corners[2], corners[3]) <= band.r;
        }
        let mut least = f64::INFINITY;
        let mut left = 0;
        let mut right = 0;
        let mut at = 0;
        while at < corners.len() {
            let (ax, ay) = (corners[at], corners[at + 1]);
            let (bx, by) = (corners[(at + 2) % corners.len()], corners[(at + 3) % corners.len()]);
            let turn = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
            if turn > 0.0 {
                left += 1;
            } else if turn < 0.0 {
                right += 1;
            }
            least = min(least, off_stretch(px, py, ax, ay, bx, by));
            at += 2;
        }
        (if left * 2 == corners.len() || right * 2 == corners.len() { 0.0 } else { least }) <= band.r
    }

    fn square_at(&self, lng: f64, lat: f64) -> &Vec<usize> {
        let col = max(0.0, min(self.cols as f64 - 1.0, floor((self.across(lng - self.west) * self.kx) / FILE_KM))) as usize;
        let row = max(0.0, min(self.rows as f64 - 1.0, floor(((lat - self.south) * self.ky) / FILE_KM))) as usize;
        &self.squares[row * self.cols + col]
    }

    fn owner_of(&self, decider: Decider, base: u32) -> u32 {
        match decider {
            Decider::Band(at) => self.bands[at].o,
            Decider::Wide(at) => self.wide[at].owner(),
            Decider::Base => base,
        }
    }

    /// Of a fill with no outline, the places its old holders held just before it that it did not take.
    fn rivals_of(&mut self, at: usize, base: u32) {
        if let Wide::Fill { rivals: Some(_), .. } = &self.wide[at] {
            return;
        }
        let (seq, from, places) = match &self.wide[at] {
            Wide::Fill { seq, from, places, .. } => (*seq, from.clone(), places.clone()),
            _ => return,
        };
        let mut rivals = HashSet::default();
        for place in 0..self.places.len() / 2 {
            if places.contains(&place) {
                continue;
            }
            let (lng, lat) = (self.places[place * 2], self.places[place * 2 + 1]);
            let held = self.decider_among(seq as i64 - 1, lng, lat, place as i64, base);
            if from.contains(&self.owner_of(held, base)) {
                rivals.insert(place);
            }
        }
        if let Wide::Fill { rivals: kept, .. } = &mut self.wide[at] {
            *kept = Some(rivals);
        }
    }

    /// What holds a place of the region, of its records up to a turn (`up_to`): the newest that holds it.
    fn decider_among(&mut self, up_to: i64, lng: f64, lat: f64, near: i64, base: u32) -> Decider {
        let some: Vec<usize> = self.square_at(lng, lat).clone();
        let x = self.in_turn(lng);
        let mut one = some.len() as i64 - 1;
        let mut other = self.wide.len() as i64 - 1;
        while one >= 0 && self.bands[some[one as usize]].seq as i64 > up_to {
            one -= 1;
        }
        while other >= 0 && self.wide[other as usize].seq() as i64 > up_to {
            other -= 1;
        }
        while one >= 0 || other >= 0 {
            if other < 0 || (one >= 0 && self.bands[some[one as usize]].seq > self.wide[other as usize].seq()) {
                let band = some[one as usize];
                one -= 1;
                if self.under(&self.bands[band], lng, lat) {
                    return Decider::Band(band);
                }
                continue;
            }
            let at = other as usize;
            other -= 1;
            match &self.wide[at] {
                Wide::Part { inside, .. } => {
                    if inside.inside(x, lat) {
                        return Decider::Wide(at);
                    }
                    continue;
                }
                Wide::Day { inside, held, .. } => {
                    let holds = if near >= 0 { held.contains(&(near as usize)) } else { inside.as_ref().is_some_and(|inside| inside.inside(x, lat)) };
                    if holds {
                        return Decider::Wide(at);
                    }
                    continue;
                }
                Wide::Fill { places, inside, .. } => {
                    if near >= 0 {
                        if !places.contains(&(near as usize)) {
                            continue;
                        }
                    } else if let Some(inside) = inside {
                        if !inside.inside(x, lat) {
                            continue;
                        }
                    }
                }
            }
            let (seq, has_inside) = match &self.wide[at] {
                Wide::Fill { seq, inside, .. } => (*seq, inside.is_some()),
                _ => unreachable!(),
            };
            let before = self.decider_among(seq as i64 - 1, lng, lat, near, base);
            let before_owner = self.owner_of(before, base);
            let from_has = matches!(&self.wide[at], Wide::Fill { from, .. } if from.contains(&before_owner));
            if !from_has {
                return before;
            }
            if near >= 0 || has_inside {
                return Decider::Wide(at);
            }
            self.rivals_of(at, base);
            let (places, rivals) = match &self.wide[at] {
                Wide::Fill { places, rivals, .. } => (places.clone(), rivals.clone().unwrap_or_default()),
                _ => unreachable!(),
            };
            let nearest = self.place_near(lng, lat, Some(|place: usize| places.contains(&place) || rivals.contains(&place)));
            return if nearest >= 0 && places.contains(&(nearest as usize)) { Decider::Wide(at) } else { before };
        }
        Decider::Base
    }

    /// Who holds a place: an owner (the region's holder in the records, `base`, where no record does).
    pub fn holder_at(&mut self, lng: f64, lat: f64, base: u32) -> u32 {
        let decided = self.decider_among(i64::MAX, lng, lat, -1, base);
        self.owner_of(decided, base)
    }

    /// Who held one of the region's own places, as the old engine measured it there.
    pub fn holder_of_place(&mut self, place: usize, base: u32) -> u32 {
        let (lng, lat) = (self.places[place * 2], self.places[place * 2 + 1]);
        let decided = self.decider_among(i64::MAX, lng, lat, place as i64, base);
        self.owner_of(decided, base)
    }

    fn band_edge_in(&self, band: &OldBand, tri: &[f64; 6]) -> bool {
        let corners = &band.corners;
        let mut km = [0.0f64; 6];
        let mut at = 0;
        while at < 6 {
            km[at] = self.across(tri[at] - band.ax) * self.kx;
            km[at + 1] = (tri[at + 1] - band.ay) * self.ky;
            at += 2;
        }
        let west = min3(km[0], km[2], km[4]);
        let east = max3(km[0], km[2], km[4]);
        let south = min3(km[1], km[3], km[5]);
        let north = max3(km[1], km[3], km[5]);
        if east < band.west || west > band.east || north < band.south || south > band.north {
            return false;
        }
        let mut inside = 0;
        let mut at = 0;
        while at < 6 {
            if self.under(band, km[at] / self.kx + band.ax, km[at + 1] / self.ky + band.ay) {
                inside += 1;
            }
            at += 2;
        }
        if inside == 1 || inside == 2 {
            return true;
        }
        if inside == 3 {
            return band.more.is_some();
        }
        let mut at = 0;
        while at < corners.len() {
            if in_triangle(&km, corners[at], corners[at + 1]) {
                return true;
            }
            at += 2;
        }
        let ends = if corners.len() == 4 { 1 } else { corners.len() / 2 };
        for at in 0..ends {
            let (ax, ay) = (corners[at * 2], corners[at * 2 + 1]);
            let (bx, by) = (corners[((at + 1) * 2) % corners.len()], corners[((at + 1) * 2 + 1) % corners.len()]);
            let mut edge = 0;
            while edge < 6 {
                if stretches_apart(ax, ay, bx, by, km[edge], km[edge + 1], km[(edge + 2) % 6], km[(edge + 3) % 6]) <= band.r {
                    return true;
                }
                edge += 2;
            }
        }
        false
    }

    fn fill_edge_in(&mut self, at: usize, tri: &[f64; 6], base: u32) -> bool {
        let spacing = sqrt(self.area_km2 / max(1.0, (self.places.len() / 2) as f64));
        let spacing = if spacing == 0.0 || spacing.is_nan() { 1.0 } else { spacing };
        let mut broad = 0.0;
        let mut k = 0;
        while k < 6 {
            let dx = self.across(tri[(k + 2) % 6] - tri[k]) * self.kx;
            let dy = (tri[(k + 3) % 6] - tri[k + 1]) * self.ky;
            broad = max(broad, sqrt(dx * dx + dy * dy));
            k += 2;
        }
        self.rivals_of(at, base);
        let (places, rivals) = match &self.wide[at] {
            Wide::Fill { places, rivals, .. } => (places.clone(), rivals.clone().unwrap_or_default()),
            _ => return false,
        };
        let side_of = |old: &mut OldRegion, lng: f64, lat: f64| {
            let near = old.place_near(lng, lat, Some(|place: usize| places.contains(&place) || rivals.contains(&place)));
            near >= 0 && places.contains(&(near as usize))
        };
        let first = side_of(self, (tri[0] + tri[2] + tri[4]) / 3.0, (tri[1] + tri[3] + tri[5]) / 3.0);
        let mut k = 0;
        while k < 6 {
            if side_of(self, tri[k], tri[k + 1]) != first {
                return true;
            }
            k += 2;
        }
        broad > spacing / 4.0
    }

    /// Whether the edge of anything the region's records hold may run through a triangle ([lng, lat] x 3).
    pub fn edge_in(&mut self, tri: &[f64; 6], base: u32) -> bool {
        for band in &self.bands {
            if self.band_edge_in(band, tri) {
                return true;
            }
        }
        let turned = [self.in_turn(tri[0]), tri[1], self.in_turn(tri[2]), tri[3], self.in_turn(tri[4]), tri[5]];
        if !self.flat && max3(turned[0], turned[2], turned[4]) - min3(turned[0], turned[2], turned[4]) > 180.0 {
            return true;
        }
        for at in 0..self.wide.len() {
            let outline = match &self.wide[at] {
                Wide::Part { inside, .. } => Some(inside),
                Wide::Day { inside, .. } => Some(inside.as_ref().unwrap_or(&NOWHERE)),
                Wide::Fill { inside, .. } => inside.as_ref(),
            };
            if let Some(inside) = outline {
                if inside.meets(&turned) {
                    return true;
                }
                let one = inside.inside(turned[0], turned[1]);
                if inside.inside(turned[2], turned[3]) != one || inside.inside(turned[4], turned[5]) != one {
                    return true;
                }
            } else if matches!(self.wide[at], Wide::Fill { .. }) && self.fill_edge_in(at, tri, base) {
                return true;
            }
        }
        false
    }
}

static NOWHERE: Outline = Outline { edges: Vec::new(), all: Vec::new(), west: 0.0, east: 0.0, south: 0.0, north: 0.0, strips: 0, height: 1.0, filed: Vec::new() };

/// A world's old ground: each region's records read, in the map's order.
pub struct OldGround {
    pub regions: Vec<OldRegion>,
}

impl OldGround {
    /// Read from the numbers the door hands over: [regions, then of each: region, kx, ky, area, places, [lng, lat...],
    /// rows, then each row: kind and owner and its numbers (see OldRow; rings as [count, then each: numbers, ...])].
    pub fn read(world: &World, numbers: &[f64]) -> OldGround {
        let mut at = 0usize;
        let mut take = || {
            let value = numbers[at];
            at += 1;
            value
        };
        let rings_of = |take: &mut dyn FnMut() -> f64| -> Vec<Vec<f64>> {
            let count = take() as usize;
            (0..count).map(|_| {
                let length = take() as usize;
                (0..length).map(|_| take()).collect()
            }).collect()
        };
        let count = take() as usize;
        let mut regions = Vec::with_capacity(count);
        for _ in 0..count {
            let region = take() as u16;
            let kx = take();
            let ky = take();
            let area = take();
            let length = take() as usize;
            let places: Vec<f64> = (0..length).map(|_| take()).collect();
            let rows_count = take() as usize;
            let mut rows = Vec::with_capacity(rows_count);
            for _ in 0..rows_count {
                let kind = take();
                let o = take() as u32;
                if kind == 0.0 {
                    let numbers = [take(), take(), take(), take(), take()];
                    let length = take() as usize;
                    let more: Vec<f64> = (0..length).map(|_| take()).collect();
                    rows.push(OldRow::Band { o, numbers, more: if length > 0 { Some(more) } else { None } });
                } else if kind == 1.0 {
                    rows.push(OldRow::Part { o, rings: rings_of(&mut take) });
                } else if kind == 2.0 {
                    let rings = rings_of(&mut take);
                    let length = take() as usize;
                    let odd: Vec<usize> = (0..length).map(|_| take() as usize).collect();
                    rows.push(OldRow::Day { o, rings, odd });
                } else {
                    let length = take() as usize;
                    let from: Vec<u32> = (0..length).map(|_| take() as u32).collect();
                    let length = take() as usize;
                    let at: Vec<f64> = (0..length).map(|_| take()).collect();
                    let rings = if take() != 0.0 { Some(rings_of(&mut take)) } else { None };
                    rows.push(OldRow::Fill { o, from, at, rings });
                }
            }
            if let Some(read) = read_region(world, region, places, kx, ky, area, rows) {
                regions.push(read);
            }
        }
        regions.sort_by_key(|each| each.region);
        OldGround { regions }
    }

    /// Who held one of a region's own places (its index), as the old engine measured it there.
    pub fn holder_of_place(&mut self, region: u16, place: usize, base: u32) -> u32 {
        match self.regions.iter_mut().find(|each| each.region == region) {
            Some(record) => record.holder_of_place(place, base),
            None => base,
        }
    }

    /// Who holds a place of a region: an owner (`base` where no record does, or the region has none).
    pub fn holder_at(&mut self, lng: f64, lat: f64, region: u16, base: u32) -> u32 {
        match self.regions.iter_mut().find(|each| each.region == region) {
            Some(record) => record.holder_at(lng, lat, base),
            None => base,
        }
    }
}

/// A region's records read (oldGround.js, the loop over a region's rows): None where none of them counts.
pub fn read_region(world: &World, region: u16, places: Vec<f64>, kx: f64, ky: f64, area_km2: f64, rows: Vec<OldRow>) -> Option<OldRegion> {
    let flat = world.flat;
    let (first, last) = world.places.shapes_of[region as usize];
    let (mut west, mut east, mut south, mut north) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for shape in &world.places.shapes[first as usize..last as usize] {
        west = min(west, shape.west);
        east = max(east, shape.east);
        south = min(south, shape.south);
        north = max(north, shape.north);
    }
    let turn = if flat || (west >= -180.0 && east <= 180.0) { None } else { Some((west + east) / 2.0) };
    let mut old = OldRegion { region, places, kx, ky, area_km2, turn, flat, bands: Vec::new(), wide: Vec::new(), cols: 1, rows: 1, west, south, squares: Vec::new(), filed_places: None };
    old.cols = max(1.0, (((east - west) * kx) / FILE_KM).ceil()) as usize;
    old.rows = max(1.0, (((north - south) * ky) / FILE_KM).ceil()) as usize;
    old.squares = vec![Vec::new(); old.cols * old.rows];
    let mut seq = 0usize;
    for row in rows {
        match row {
            OldRow::Part { o, rings } => {
                if rings.is_empty() {
                    continue;
                }
                old.wide.push(Wide::Part { o, inside: Outline::new(&rings), seq });
                seq += 1;
            }
            OldRow::Day { o, rings, odd } => {
                if rings.is_empty() && odd.is_empty() {
                    continue;
                }
                let inside = if rings.is_empty() { None } else { Some(Outline::new(&rings)) };
                let mut held = HashSet::default();
                for place in 0..old.places.len() / 2 {
                    if inside.as_ref().is_some_and(|inside| inside.inside(old.in_turn(old.places[place * 2]), old.places[place * 2 + 1])) {
                        held.insert(place);
                    }
                }
                for place in odd {
                    if !held.remove(&place) {
                        held.insert(place);
                    }
                }
                old.wide.push(Wide::Day { o, inside, held, seq });
                seq += 1;
            }
            OldRow::Fill { o, from, at, rings } => {
                let mut places = HashSet::default();
                let mut index = 0;
                while index + 1 < at.len() {
                    let place = old.place_near(at[index], at[index + 1], None::<fn(usize) -> bool>);
                    if place >= 0 {
                        places.insert(place as usize);
                    }
                    index += 2;
                }
                if from.is_empty() || (places.is_empty() && rings.is_none()) {
                    continue;
                }
                old.wide.push(Wide::Fill { o, from, places, inside: rings.map(|rings| Outline::new(&rings)), rivals: None, seq });
                seq += 1;
            }
            OldRow::Band { o, numbers, more } => {
                let [ax, ay, bx, by, r] = numbers;
                let mut corners = vec![0.0, 0.0, old.across(bx - ax) * kx, (by - ay) * ky];
                if let Some(more) = &more {
                    let mut at = 0;
                    while at + 1 < more.len() {
                        corners.push(old.across(more[at] - ax) * kx);
                        corners.push((more[at + 1] - ay) * ky);
                        at += 2;
                    }
                }
                let (mut bw, mut be, mut bs, mut bn) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
                let mut at = 2;
                while at < corners.len() {
                    bw = min(bw, corners[at]);
                    be = max(be, corners[at]);
                    bs = min(bs, corners[at + 1]);
                    bn = max(bn, corners[at + 1]);
                    at += 2;
                }
                let band = OldBand { o, ax, ay, bx, by, r, more, seq, corners, west: bw - r, east: be + r, south: bs - r, north: bn + r };
                seq += 1;
                let x = old.across(band.ax - west) * kx;
                let y = (band.ay - south) * ky;
                let col_at = |km: f64| max(0.0, min(old.cols as f64 - 1.0, floor(km / FILE_KM))) as usize;
                let row_at = |km: f64| max(0.0, min(old.rows as f64 - 1.0, floor(km / FILE_KM))) as usize;
                let index = old.bands.len();
                for r in row_at(y + band.south)..=row_at(y + band.north) {
                    for c in col_at(x + band.west)..=col_at(x + band.east) {
                        old.squares[r * old.cols + c].push(index);
                    }
                }
                old.bands.push(band);
            }
        }
    }
    if seq > 0 { Some(old) } else { None }
}

impl Ground {
    /// A world's ground from before the tree laid into it, once (ground.js convertRecords): `old` each region's records
    /// read, in the map's order; `rank` each owner's place in the order of the names as compared (a tie of answers goes
    /// to the first). Returns the owners the holds made were made for, in order (the door names them).
    pub fn convert(&mut self, world: &mut World, old: &mut OldGround, rank: &[u32]) {
        for record in old.regions.iter_mut() {
            let region = record.region;
            self.tree.cut_region(world, region as i32);
            let base = self.base_of(region);
            let [west, south, east, north] = world.region_box(region as usize);
            let mut roots = Vec::new();
            self.tree.leaves_in(west, south, east, north, &mut roots);
            let mut stack: Vec<i32> = roots.into_iter().rev().collect();
            let mut regions: Vec<u16> = Vec::new();
            while let Some(n) = stack.pop() {
                let kid = self.tree.kid[n as usize];
                if kid >= 0 {
                    stack.push(kid + 1);
                    stack.push(kid);
                    continue;
                }
                let mixed = self.tree.flag[n as usize] & MIXED != 0;
                let reg = self.tree.reg[n as usize];
                if !mixed && reg != region {
                    continue;
                }
                if mixed && reg != region {
                    self.regions_of(world, n, &mut regions);
                    if !regions.contains(&region) {
                        continue;
                    }
                }
                let v = self.tree.corners_of(n);
                let mx = (v[0] + v[2] + v[4]) / 3.0;
                let my = (v[1] + v[3] + v[5]) / 3.0;
                let mut tri = [0.0f64; 6];
                let mut at = 0;
                while at < 6 {
                    tri[at] = to_lng(mx + (v[at] - mx) * GROWN);
                    tri[at + 1] = to_lat(my + (v[at + 1] - my) * GROWN);
                    at += 2;
                }
                if self.tree.depth[n as usize] < FRONT_DEPTH && record.edge_in(&tri, base) {
                    self.split_pending(world, n);
                    stack.push(n);
                    continue;
                }
                // (Its ground of the region: as the most of its places that lie in the region say; where none does,
                // as its middle would be held were it in the region.)
                let mut ask = |record: &mut OldRegion, x: f64, y: f64| -> Option<u32> {
                    let lng = to_lng(x);
                    let lat = to_lat(y);
                    if world.places.region_at(lng, lat) == region as i32 { Some(record.holder_at(lng, lat, base)) } else { None }
                };
                let mut answers = vec![ask(record, mx, my)];
                let mut at = 0;
                while at < 6 {
                    answers.push(ask(record, v[at] + (mx - v[at]) * 0.05, v[at + 1] + (my - v[at + 1]) * 0.05));
                    at += 2;
                }
                let mut counts: Vec<(u32, u32)> = Vec::new();
                for answer in answers.into_iter().flatten() {
                    match counts.iter_mut().find(|entry| entry.0 == answer) {
                        Some(entry) => entry.1 += 1,
                        None => counts.push((answer, 1)),
                    }
                }
                let name = if counts.is_empty() {
                    record.holder_at(to_lng(mx), to_lat(my), base)
                } else {
                    counts.sort_by_key(|entry| rank.get(entry.0 as usize).copied().unwrap_or(u32::MAX));
                    let mut most = 0;
                    let mut chosen = 0;
                    for (owner, count) in &counts {
                        if *count > most {
                            most = *count;
                            chosen = *owner;
                        }
                    }
                    chosen
                };
                let hold = if name == base { 0 } else { self.code_for(name) };
                self.tree.set_hold_in(world, n, region, hold);
            }
            // The region's own places held otherwise than the ground round them.
            for place in 0..record.places.len() / 2 {
                let lng = record.places[place * 2];
                let lat = record.places[place * 2 + 1];
                let held = record.holder_of_place(place, base);
                if held == record.holder_at(lng, lat, base) {
                    continue;
                }
                let x = to_x(crate::globe::home_lng(lng));
                let y = to_y(lat);
                let mut n = self.tree.locate(x, y);
                while n >= 0 && self.tree.depth[n as usize] < FRONT_DEPTH {
                    self.split_pending(world, n);
                    n = self.tree.locate(x, y);
                }
                if n >= 0 {
                    let hold = if held == base { 0 } else { self.code_for(held) };
                    self.tree.set_hold_in(world, n, region, hold);
                }
            }
        }
    }
}
