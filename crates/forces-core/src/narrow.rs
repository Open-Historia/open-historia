/*! Open Historia — forces core: narrow ground surrounded, read over a net © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of taking.js narrowReader's reading of the ground, and of closeNarrow's looks round
// the day's bands: the nets of points narrow ground is read over (a net to each whole degree of
// latitude, its points' holders kept until the nets are forgotten), the ground of one side joined
// to a point (flood), the finer reading of a sliver the net passes between (fine_look), quiet
// ground left out and read when ground falls near it, and the looks of the evening in their order.
//
// What falls, and to whom, is the door's (taking.js: the pocket rule reads towns, seats, the
// story and the troops): where a look finds ground shut in, the reading stops and says so (a
// `Pending`), the door decides and lets it fall, and the reading goes on from the next look.
// Who holds a point is told as its hold (ground.rs: 0 the region's holder in the records, -1 the
// sea), so that the door names it as the ground does.
//
// Sum for sum as taking.js: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::globe::{Measure, km_between, local_km, offset_by, point_between};
use crate::ground::Ground;
use crate::num::{ceil, max, min, round, sqrt};
use crate::rules::Rules;
use crate::taking::Laid;

const NARROW_MOST: usize = 1200;
const NARROW_DEEP_OF_TAKE: f64 = 0.8;
const NARROW_OF_TAKE: f64 = 1.0 / 6.0;
const NARROW_DEEP_EVERY: usize = 4;
const FINE_OF_NET: f64 = 1.0 / 8.0;
const FINE_MOST: usize = 256;
const NET_REGIONS_MOST: usize = 1 << 21;
const FALL_ROUND_OF_NET: f64 = 6.0;
const QUIET_SLACK: f64 = 1.1;
const AROUND: [[f64; 2]; 8] = [[1.0, 0.0], [-1.0, 0.0], [0.0, 1.0], [0.0, -1.0], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]];
const LOOK_OUT: [f64; 3] = [0.05, 0.5, 1.5];
const LOOK_FINE: [bool; 3] = [true, false, false];
const LOOK_NEAREST: f64 = 2.0;
const SPAN: i64 = 1 << 22;
const NET_COLS: i64 = 1 << 15;
const NET_ROWS: i64 = 1 << 13;
const STEPS: [[i64; 2]; 4] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/// A point of a net (or of a fine reading), and who holds it.
#[derive(Clone, Copy)]
pub struct Cell {
    pub key: i64,
    pub col: i64,
    pub row: i64,
    pub lng: f64,
    pub lat: f64,
    pub region: i32,
    /// Its hold (ground.rs hold_at): -1 in the sea or off the map, 0 the region's holder in the records.
    pub hold: i32,
    /// Its holder as an owner's number (0 nobody).
    pub holder: u32,
}

struct Grid {
    step_x: f64,
    step_y: f64,
    row0: f64,
    degree: i64,
    cells: HashMap<i64, Cell>,
    of: HashMap<i64, u32>,
}

/// Who stands round ground found: an owner, how many points of his touch it, whether he took ground round it, and the
/// first point of his met (whose hold names him).
#[derive(Clone, Copy)]
pub struct Round {
    pub owner: u32,
    pub count: u32,
    pub took: bool,
    pub first: Cell,
}

pub struct Flood {
    grid: usize,
    pub side: u32,
    pub cells: Vec<Cell>,
    pub open: bool,
    pub capped: bool,
    pub round: Vec<Round>,
}

/// Where the reading stopped for the door to decide.
pub enum Pending {
    /// A flood the door asks whether it falls (taking.js fallsTo), `by` the owner whose look found it (0: none).
    Falls { flood: usize, by: u32 },
    /// A sliver read finely (taking.js fineLook's end): `owner` who looked, its points, who stands round it, and the
    /// fine net it was read on.
    Sliver { owner: u32, cells: Vec<Cell>, round: Vec<Round>, lng0: f64, lat0: f64, step_x: f64, step_y: f64, step: f64 },
}

struct Waiting {
    bounds: [f64; 4],
    band: Laid,
    done: bool,
}

/// One evening's reading (taking.js narrowReader).
pub struct Narrow {
    measure: Measure,
    pub net: f64,
    grids: Vec<Grid>,
    nets: HashMap<i64, usize>,
    pub floods: Vec<Flood>,
    fell_round: Vec<[f64; 4]>,
    waiting: Vec<Waiting>,
    /// The looks round the day's bands, gone through in order (closeNarrow): the band, its stage, its looks, the next.
    bands: Vec<Laid>,
    band: usize,
    stage: u8,
    places: Vec<(f64, f64, bool)>,
    place: usize,
    pub pending: Option<Pending>,
    /// The edge of a fill read finely (taking.js edgeOf), gone through in order: whose fill, its rings, and where it is.
    edge: Edge,
}

#[derive(Default)]
struct Edge {
    owner: u32,
    rings: Vec<Vec<[f64; 2]>>,
    ring: usize,
    at: usize,
    last: Option<[f64; 2]>,
    around: usize,
}

// What a fill leaves at its edge is read this far to either side of each of its corners, in eight ways (taking.js).
const EDGE_KM: f64 = 0.1;
const EDGE_AROUND: [[f64; 2]; 8] = [[1.0, 0.0], [-1.0, 0.0], [0.0, 1.0], [0.0, -1.0], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]];

/// The region of each point of a net, which the map never changes: kept with the run (taking.js atlas.netRegions).
#[derive(Default)]
pub struct NetRegions {
    by: HashMap<i64, HashMap<i64, i32>>,
}

impl NetRegions {
    /// How many nets were laid (one a whole degree of latitude).
    pub fn nets(&self) -> usize {
        self.by.len()
    }
}

/// What a reading asks of: the run's ground, its map, its rules, and the regions of its nets.
pub struct Reading<'a> {
    pub ground: &'a mut Ground,
    pub world: &'a mut World,
    pub rules: &'a Rules,
    pub regions: &'a mut NetRegions,
}

/// Quiet ground: the box of the map everything within `km` of a way lies in, and a little more, or None across the
/// 180th meridian (taking.js boxRound).
pub fn box_round(from: [f64; 2], to: [f64; 2], km: f64, measure: &Measure) -> Option<[f64; 4]> {
    let west = min(from[0], to[0]);
    let east = max(from[0], to[0]);
    let south = min(from[1], to[1]);
    let north = max(from[1], to[1]);
    let far = km * QUIET_SLACK;
    if !(east - west < 90.0) || !(far > 0.0) {
        return None;
    }
    let low = offset_by(west, south, -far, -far, measure);
    let high = offset_by(east, north, far, far, measure);
    let low_north = offset_by(west, north, -far, 0.0, measure);
    let high_south = offset_by(east, south, far, 0.0, measure);
    let bounds = [min(low[0], low_north[0]), low[1], max(high[0], high_south[0]), high[1]];
    if bounds[0] >= -180.0 && bounds[2] <= 180.0 && bounds[0] <= west && bounds[2] >= east && bounds[1] <= south && bounds[3] >= north { Some(bounds) } else { None }
}

#[inline]
fn boxes_meet(one: &[f64; 4], other: &[f64; 4]) -> bool {
    !(one[2] < other[0] || one[0] > other[2] || one[3] < other[1] || one[1] > other[3])
}

#[inline]
fn key_of(col: i64, row: i64) -> i64 {
    (col + SPAN / 2) * SPAN + (row + SPAN / 2)
}

/// The places round a band that are looked at, in their order (taking.js closeNarrow eachLook).
fn each_look(from: [f64; 2], to: [f64; 2], km: f64, net: f64, measure: &Measure, out: &mut Vec<(f64, f64, bool)>) {
    out.clear();
    let [ex, ey] = local_km(to[0], to[1], from[0], from[1], measure);
    let length = sqrt(ex * ex + ey * ey);
    let pieces = if length > 0.0 { ceil(length / net) } else { 0.0 };
    let mut alongs: Vec<[f64; 2]> = Vec::new();
    let mut piece = 1.0;
    while piece < pieces {
        alongs.push(point_between(from[0], from[1], to[0], to[1], piece / pieces, measure));
        piece += 1.0;
    }
    for ring in 0..LOOK_OUT.len() {
        let out_km = km + LOOK_OUT[ring] * net;
        let fine = LOOK_FINE[ring];
        let ends: &[[f64; 2]] = if length > 0.0 { &[from, to] } else { &[from] };
        for end in ends {
            for [dx, dy] in AROUND {
                let place = offset_by(end[0], end[1], dx * out_km, dy * out_km, measure);
                out.push((place[0], place[1], fine));
            }
        }
        if !(length > 0.0) {
            continue;
        }
        let ax = ey / length;
        let ay = -ex / length;
        for along in &alongs {
            for side in [1.0, -1.0] {
                let place = offset_by(along[0], along[1], side * ax * out_km, side * ay * out_km, measure);
                out.push((place[0], place[1], fine));
            }
        }
    }
}

impl Narrow {
    /// An evening's reading on a map's measure, its net `net` kilometres a step (TAKE_KM × NARROW_OF_TAKE).
    pub fn new(measure: Measure, base: f64) -> Narrow {
        Narrow { measure, net: base * NARROW_OF_TAKE, grids: Vec::new(), nets: HashMap::default(), floods: Vec::new(), fell_round: Vec::new(), waiting: Vec::new(), bands: Vec::new(), band: 0, stage: 0, places: Vec::new(), place: 0, pending: None, edge: Edge::default() }
    }

    /// What a fill of `owner`'s leaves of its side's ground at its edge, narrower than the net, read as finely all along
    /// its outline (taking.js edgeOf): its rings ([rings, then each (points, then each lng, lat)], every polygon's in
    /// order), a little to either side of each of its corners (corners a step of the net apart at the closest).
    pub fn edge_begin(&mut self, owner: u32, numbers: &[f64]) {
        let mut rings = Vec::new();
        let count = numbers[0] as usize;
        let mut at = 1;
        for _ in 0..count {
            let points = numbers[at] as usize;
            at += 1;
            rings.push((0..points).map(|k| [numbers[at + k * 2], numbers[at + k * 2 + 1]]).collect());
            at += points * 2;
        }
        self.edge = Edge { owner, rings, ring: 0, at: 1, last: None, around: 0 };
    }

    /// Goes on along the edge until a sliver is found shut in (true: `pending` says what, for the door), or it is done.
    pub fn edge_go_on(&mut self, r: &mut Reading) -> bool {
        while self.edge.ring < self.edge.rings.len() {
            let ring = self.edge.ring;
            while self.edge.at < self.edge.rings[ring].len() {
                let [lng, lat] = self.edge.rings[ring][self.edge.at];
                if self.edge.around == 0 {
                    if let Some(last) = self.edge.last {
                        if km_between(last[0], last[1], lng, lat, &self.measure) < self.net {
                            self.edge.at += 1;
                            continue;
                        }
                    }
                    self.edge.last = Some([lng, lat]);
                }
                while self.edge.around < EDGE_AROUND.len() {
                    let [dx, dy] = EDGE_AROUND[self.edge.around];
                    self.edge.around += 1;
                    let [x, y] = offset_by(lng, lat, dx * EDGE_KM, dy * EDGE_KM, &self.measure);
                    if self.fine_look(self.edge.owner, x, y, -1, r) {
                        return true;
                    }
                }
                self.edge.around = 0;
                self.edge.at += 1;
            }
            self.edge.ring += 1;
            self.edge.at = 1;
            self.edge.last = None;
        }
        false
    }

    /// Ground changed by the regions' reading since: asked again (taking.js forget).
    pub fn forget(&mut self) {
        self.nets.clear();
        self.fell_round.clear();
    }

    fn net_for(&mut self, lat: f64, r: &mut Reading) -> usize {
        let degree = round(lat) as i64;
        if let Some(at) = self.nets.get(&degree) {
            return *at;
        }
        let d = degree as f64;
        let step_x = offset_by(0.0, d, self.net, 0.0, &self.measure)[0];
        let step_y = offset_by(0.0, d, 0.0, self.net, &self.measure)[1] - d;
        // (The regions of its points kept with the run; past NET_REGIONS_MOST, let go and asked again.)
        let kept = r.regions.by.entry(degree).or_default();
        if kept.len() > NET_REGIONS_MOST {
            kept.clear();
        }
        self.grids.push(Grid { step_x, step_y, row0: round(d / step_y), degree, cells: HashMap::default(), of: HashMap::default() });
        let at = self.grids.len() - 1;
        self.nets.insert(degree, at);
        at
    }

    fn point_key(grid: &Grid, col: i64, row: i64) -> i64 {
        let up = row - grid.row0 as i64;
        if col >= -NET_COLS && col < NET_COLS && up >= -NET_ROWS && up < NET_ROWS { (col + NET_COLS) * (2 * NET_ROWS) + (up + NET_ROWS) } else { key_of(col, row) + SPAN * SPAN }
    }

    /// Who holds a place of a region, as a hold and an owner (ground.js holderAt).
    fn hold_at(r: &mut Reading, lng: f64, lat: f64, region: i32) -> (i32, u32) {
        let hold = r.ground.hold_at(lng, lat, region);
        let owner = if hold < 0 {
            0
        } else if hold == 0 {
            r.ground.base_of(region as u16)
        } else {
            r.ground.names[hold as usize]
        };
        (hold, owner)
    }

    /// Who holds a point of a net, and its region (taking.js cellOf).
    fn cell_of(&mut self, grid: usize, col: i64, row: i64, r: &mut Reading) -> Cell {
        let key = Self::point_key(&self.grids[grid], col, row);
        if let Some(cell) = self.grids[grid].cells.get(&key) {
            return *cell;
        }
        let g = &self.grids[grid];
        let lng = col as f64 * g.step_x;
        let lat = row as f64 * g.step_y;
        let degree = g.degree;
        let kept = r.regions.by.entry(degree).or_default();
        let region = match kept.get(&key) {
            Some(region) => *region,
            None => {
                let region = r.world.places.region_at(lng, lat);
                kept.insert(key, region);
                region
            }
        };
        let (hold, holder) = if region >= 0 { Self::hold_at(r, lng, lat, region) } else { (-1, 0) };
        let cell = Cell { key, col, row, lng, lat, region, hold, holder };
        self.grids[grid].cells.insert(key, cell);
        cell
    }

    fn read_point(&mut self, lng: f64, lat: f64, r: &mut Reading) {
        let grid = self.net_for(lat, r);
        let (sx, sy) = (self.grids[grid].step_x, self.grids[grid].step_y);
        self.cell_of(grid, round(lng / sx) as i64, round(lat / sy) as i64, r);
    }

    /// Whether a band is quiet, with none of its owner's enemy's ground within reach of its looks: its box, or None
    /// (taking.js narrowReader quiet).
    fn quiet(&self, owner: u32, from: [f64; 2], to: [f64; 2], km: f64, r: &mut Reading) -> Option<[f64; 4]> {
        let bounds = box_round(from, to, km, &self.measure)?;
        if self.fell_round.iter().any(|other| boxes_meet(other, &bounds)) {
            return None;
        }
        let owners = r.rules.owners;
        let at = owner as usize;
        let foes: &[u8] = if at < owners { &r.rules.hostile[at * owners..(at + 1) * owners] } else { &[] };
        if r.ground.none_held(r.world, bounds[0], bounds[1], bounds[2], bounds[3], foes) { Some(bounds) } else { None }
    }

    /// Ground is about to fall at these places: the bands left out near them read first (taking.js falling).
    pub fn falling(&mut self, places: &[[f64; 2]], r: &mut Reading) {
        let mut west = f64::INFINITY;
        let mut east = f64::NEG_INFINITY;
        let mut south = f64::INFINITY;
        let mut north = f64::NEG_INFINITY;
        for [lng, lat] in places {
            if *lng < west {
                west = *lng;
            }
            if *lng > east {
                east = *lng;
            }
            if *lat < south {
                south = *lat;
            }
            if *lat > north {
                north = *lat;
            }
        }
        let bounds = box_round([west, south], [east, north], FALL_ROUND_OF_NET * self.net, &self.measure).unwrap_or([-180.0, -90.0, 180.0, 90.0]);
        let mut looks: Vec<(f64, f64, bool)> = Vec::new();
        for at in 0..self.waiting.len() {
            if self.waiting[at].done || !boxes_meet(&self.waiting[at].bounds, &bounds) {
                continue;
            }
            self.waiting[at].done = true;
            let band = self.waiting[at].band;
            each_look(band.from, band.to, band.km, self.net, &self.measure, &mut looks);
            for (lng, lat, _) in looks.iter() {
                self.read_point(*lng, *lat, r);
            }
        }
        self.fell_round.push(bounds);
    }

    /// Whether a point of a side's ground lies deep in it (taking.js deep).
    fn deep(&mut self, grid: usize, col: i64, row: i64, side: u32, r: &mut Reading) -> bool {
        let far = max(2.0, round(NARROW_DEEP_OF_TAKE / NARROW_OF_TAKE)) as i64;
        let slant = round(far as f64 / std::f64::consts::SQRT_2) as i64;
        let around = [[far, 0], [-far, 0], [0, far], [0, -far], [slant, slant], [slant, -slant], [-slant, slant], [-slant, -slant]];
        for [dc, dr] in around {
            let other = self.cell_of(grid, col + dc, row + dr, r);
            if !(other.holder != 0 && r.rules.together(other.holder, side)) {
                return false;
            }
        }
        true
    }

    /// Of who stands round ground, the entry of an owner (added where he is new), as taking.js keeps them by name.
    fn round_entry(round: &mut Vec<Round>, cell: &Cell) -> usize {
        if let Some(at) = round.iter().position(|entry| entry.owner == cell.holder) {
            return at;
        }
        round.push(Round { owner: cell.holder, count: 0, took: false, first: *cell });
        round.len() - 1
    }

    /// The ground of one side joined to a point of a net, and what lies round it (taking.js flood).
    fn flood(&mut self, grid: usize, seed: Cell, deep_ends: bool, r: &mut Reading) -> usize {
        let side = seed.holder;
        let index = self.floods.len();
        self.floods.push(Flood { grid, side, cells: vec![seed], open: false, capped: false, round: Vec::new() });
        self.grids[grid].of.insert(seed.key, index as u32);
        let mut turn = 0;
        while turn < self.floods[index].cells.len() && !self.floods[index].open {
            let Cell { col, row, .. } = self.floods[index].cells[turn];
            for [dc, dr] in STEPS {
                let cell = self.cell_of(grid, col + dc, row + dr, r);
                let other = self.grids[grid].of.get(&cell.key).copied();
                if let Some(other) = other {
                    let other = other as usize;
                    if other == index || r.rules.together(self.floods[other].side, side) {
                        if other != index && self.floods[other].open {
                            let capped = self.floods[other].capped;
                            let found = &mut self.floods[index];
                            found.open = true;
                            found.capped = capped;
                            break;
                        }
                        continue;
                    }
                }
                if cell.holder == 0 {
                    continue;
                }
                if r.rules.together(cell.holder, side) {
                    if !r.ground.has(r.world, cell.region as u16) {
                        self.floods[index].open = true;
                        break;
                    }
                    self.grids[grid].of.insert(cell.key, index as u32);
                    self.floods[index].cells.push(cell);
                    let count = self.floods[index].cells.len();
                    if count > NARROW_MOST || (deep_ends && count % NARROW_DEEP_EVERY == 0 && self.deep(grid, cell.col, cell.row, side, r)) {
                        let found = &mut self.floods[index];
                        found.open = true;
                        found.capped = true;
                        break;
                    }
                    continue;
                }
                if r.rules.hostile(cell.holder, side) {
                    let at = Self::round_entry(&mut self.floods[index].round, &cell);
                    self.floods[index].round[at].count += 1;
                    if !self.floods[index].round[at].took && r.ground.has(r.world, cell.region as u16) && r.rules.holder[cell.region as usize] != cell.holder {
                        self.floods[index].round[at].took = true;
                    }
                    continue;
                }
                if r.rules.feeds(side, cell.holder) {
                    self.floods[index].open = true;
                    break;
                }
            }
            turn += 1;
        }
        index
    }

    /// The points of the net a flood found that are still its own (taking.js within: `grid.of`).
    pub fn points_of(&self, flood: usize) -> Vec<(i64, i64)> {
        let found = &self.floods[flood];
        let grid = &self.grids[found.grid];
        found.cells.iter().filter(|cell| grid.of.get(&cell.key).copied() == Some(flood as u32)).map(|cell| (cell.col, cell.row)).collect()
    }

    pub fn steps_of(&self, flood: usize) -> (f64, f64) {
        let grid = &self.grids[self.floods[flood].grid];
        (grid.step_x, grid.step_y)
    }

    /// The ground of a side joined to a point near a place, read once (taking.js floodAt): the flood, or None.
    pub fn flood_at(&mut self, lng: f64, lat: f64, side: u32, deep_ends: bool, r: &mut Reading) -> Option<usize> {
        let grid = self.net_for(lat, r);
        let (sx, sy) = (self.grids[grid].step_x, self.grids[grid].step_y);
        let col = round(lng / sx) as i64;
        let row = round(lat / sy) as i64;
        for [dc, dr] in [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] {
            let cell = self.cell_of(grid, col + dc, row + dr, r);
            if cell.holder == 0 || !r.rules.together(cell.holder, side) || !r.ground.has(r.world, cell.region as u16) {
                continue;
            }
            if let Some(known) = self.grids[grid].of.get(&cell.key).copied() {
                return if r.rules.together(self.floods[known as usize].side, cell.holder) { Some(known as usize) } else { None };
            }
            return Some(self.flood(grid, cell, deep_ends, r));
        }
        None
    }

    /// Whether a flood is to be decided by the door: it is closed, with somebody round it.
    fn decidable(&self, flood: usize) -> bool {
        let found = &self.floods[flood];
        !found.open && !found.round.is_empty()
    }

    /// A look from just beyond a band a country laid today (taking.js look). True where it stopped for the door.
    fn look(&mut self, owner: u32, lng: f64, lat: f64, fine: bool, r: &mut Reading) -> bool {
        let grid = self.net_for(lat, r);
        let (sx, sy) = (self.grids[grid].step_x, self.grids[grid].step_y);
        let seed = self.cell_of(grid, round(lng / sx) as i64, round(lat / sy) as i64, r);
        if seed.holder == 0 || !r.rules.hostile(owner, seed.holder) {
            if fine {
                return self.fine_look(owner, lng, lat, seed.region, r);
            }
            return false;
        }
        if self.grids[grid].of.contains_key(&seed.key) || !r.ground.has(r.world, seed.region as u16) {
            return false;
        }
        let found = self.flood(grid, seed, true, r);
        if !self.decidable(found) {
            return false;
        }
        self.pending = Some(Pending::Falls { flood: found, by: owner });
        true
    }

    /// The ground a band laid today lies in (taking.js lookAt). True where it stopped for the door.
    pub fn look_at(&mut self, lng: f64, lat: f64, r: &mut Reading) -> bool {
        let grid = self.net_for(lat, r);
        let (sx, sy) = (self.grids[grid].step_x, self.grids[grid].step_y);
        let seed = self.cell_of(grid, round(lng / sx) as i64, round(lat / sy) as i64, r);
        if seed.holder == 0 || self.grids[grid].of.contains_key(&seed.key) || !r.ground.has(r.world, seed.region as u16) {
            return false;
        }
        let found = self.flood(grid, seed, true, r);
        if !self.decidable(found) {
            return false;
        }
        self.pending = Some(Pending::Falls { flood: found, by: 0 });
        true
    }

    /// The region a place lies in, asked of the one near it first (taking.js regionNear).
    fn region_near(lng: f64, lat: f64, near: i32, r: &mut Reading) -> i32 {
        if near >= 0 && r.world.places.in_region(near as usize, lng, lat) { near } else { r.world.places.region_at(lng, lat) }
    }

    /// Ground of the enemy's narrower than a step of the net, read finely round a place (taking.js fineLook). True
    /// where it found some shut in, for the door to decide.
    pub fn fine_look(&mut self, owner: u32, lng: f64, lat: f64, near: i32, r: &mut Reading) -> bool {
        let start = Self::region_near(lng, lat, near, r);
        if start < 0 || !r.ground.has(r.world, start as u16) {
            return false;
        }
        let (hold, side) = Self::hold_at(r, lng, lat, start);
        if side == 0 || !r.rules.hostile(owner, side) {
            return false;
        }
        let step = self.net * FINE_OF_NET;
        let step_x = offset_by(lng, lat, step, 0.0, &self.measure)[0] - lng;
        let step_y = offset_by(lng, lat, 0.0, step, &self.measure)[1] - lat;
        let mut seen: HashMap<i64, bool> = HashMap::default();
        let first = Cell { key: key_of(0, 0), col: 0, row: 0, lng, lat, region: start, hold, holder: side };
        seen.insert(first.key, true);
        let mut cells = vec![first];
        let mut round_of: Vec<Round> = Vec::new();
        let mut turn = 0;
        while turn < cells.len() {
            let Cell { col, row, region: here, .. } = cells[turn];
            for [dc, dr] in STEPS {
                let key = key_of(col + dc, row + dr);
                if seen.contains_key(&key) {
                    continue;
                }
                seen.insert(key, false);
                let at = [lng + (col + dc) as f64 * step_x, lat + (row + dr) as f64 * step_y];
                let region = Self::region_near(at[0], at[1], here, r);
                let (hold, holder) = if region >= 0 { Self::hold_at(r, at[0], at[1], region) } else { (-1, 0) };
                if holder == 0 {
                    continue;
                }
                if r.rules.together(holder, side) {
                    if !r.ground.has(r.world, region as u16) || cells.len() >= FINE_MOST {
                        return false;
                    }
                    let cell = Cell { key, col: col + dc, row: row + dr, lng: at[0], lat: at[1], region, hold, holder };
                    seen.insert(key, true);
                    cells.push(cell);
                    continue;
                }
                if r.rules.hostile(holder, side) {
                    let cell = Cell { key, col: col + dc, row: row + dr, lng: at[0], lat: at[1], region, hold, holder };
                    let entry = Self::round_entry(&mut round_of, &cell);
                    round_of[entry].count += 1;
                    if !round_of[entry].took && r.ground.has(r.world, region as u16) && r.rules.holder[region as usize] != holder {
                        round_of[entry].took = true;
                    }
                    continue;
                }
                if r.rules.feeds(side, holder) {
                    return false;
                }
            }
            turn += 1;
        }
        if round_of.is_empty() {
            return false;
        }
        self.pending = Some(Pending::Sliver { owner, cells, round: round_of, lng0: lng, lat0: lat, step_x, step_y, step });
        true
    }

    /// The day's bands, for the looks round those that painted (taking.js closeNarrow).
    pub fn begin(&mut self, bands: &[Laid]) {
        self.bands = bands.iter().filter(|band| band.painted).copied().collect();
        self.band = 0;
        self.stage = 0;
        self.place = 0;
        self.places.clear();
    }

    /// The looks gone through from where they stopped: true where one stopped for the door (`pending`), false when all
    /// are done.
    pub fn go_on(&mut self, r: &mut Reading) -> bool {
        let out_most = (LOOK_OUT[LOOK_OUT.len() - 1] + LOOK_NEAREST) * self.net;
        while self.band < self.bands.len() {
            let band = self.bands[self.band];
            if self.stage == 0 {
                // (And the ground it lies in: an island of it, its side gone on, is a pocket too.)
                self.stage = 1;
                let middle = point_between(band.from[0], band.from[1], band.to[0], band.to[1], 0.5, &self.measure);
                if self.look_at(middle[0], middle[1], r) {
                    return true;
                }
            }
            if self.stage == 1 {
                if let Some(bounds) = self.quiet(band.owner, band.from, band.to, band.km + out_most, r) {
                    self.waiting.push(Waiting { bounds, band, done: false });
                    self.band += 1;
                    self.stage = 0;
                    continue;
                }
                let mut places = std::mem::take(&mut self.places);
                each_look(band.from, band.to, band.km, self.net, &self.measure, &mut places);
                self.places = places;
                self.place = 0;
                self.stage = 2;
            }
            while self.place < self.places.len() {
                let (lng, lat, fine) = self.places[self.place];
                self.place += 1;
                if self.look(band.owner, lng, lat, fine, r) {
                    return true;
                }
            }
            self.band += 1;
            self.stage = 0;
        }
        false
    }
}
