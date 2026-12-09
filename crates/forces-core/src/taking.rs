/*! Open Historia — forces core: the day's taking of ground © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of taking.js claimGround, the day's taking of ground, in one call a day: every
// formation that is conquering paints the ground its parts walked over today, or stood on, and
// every one defending or attacking does so where it takes ground of its side's back; the lines
// between those going forward abreast are swept, and the gaps between what a side took run
// together (necks). What each formation keeps through the run (the way it faces, where it
// stood, where its parts ended the day) is read from the formations' columns and written back
// there; the door (taking.js) hands it back to the formations, and does the ground's
// bookkeeping by name (ground.js claimed) from the claims made, in order.
//
// The rules are the run's (rules.rs: its relations as tables by owner, who holds each region in
// the records, the story's word), the ground is the run's own, and what stands near a place is
// found by the squares the run filed its formations in (sheet.rs, nearby.js), or region by region
// where the map is measured its own way. The lines of the day (lines.js drawLines) are handed over
// as their two formations and the regions each passes near.
//
// Sum for sum as taking.js and lines.js enemyNearShape: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::forces::{BACK, FACING, FOUGHT, Forces, GONE, OUT, PARTS_KEPT, STOOD, SUPPLIED};
use crate::globe::{Measure, km_between, local_km, offset_by, point_between};
use crate::ground::Ground;
use crate::num::{ceil, floor, max, min, round, sqrt};
use crate::rules::Rules;
use crate::sheet::{SQUARE_DEGREES, Sheet};

/// A formation's mode, as the columns have it.
pub const MODE_CONQUER: u8 = 1;
pub const MODE_DEFEND: u8 = 2;
pub const MODE_ATTACK: u8 = 3;

/// What a band laid today is (taking.js lay `kind`).
pub const KIND_NONE: u8 = 0;
pub const KIND_WEB: u8 = 1;
pub const KIND_LINE: u8 = 2;
pub const KIND_NECK: u8 = 3;

/// What was written back of a formation (`touched`).
pub const WROTE_FACING: u32 = 1;
pub const WROTE_STOOD: u32 = 2;
pub const WROTE_PARTS: u32 = 4;

pub const PARTS: usize = 4;
const PART_SPACING: f64 = 0.35;
const PART_STRAY: f64 = 0.12;
const PART_LEAD: f64 = 0.3;
const PART_REACH_LEAST: f64 = 0.5;
const PART_REACH_MORE: f64 = 0.15;
const MOVED_LEAST_KM: f64 = 0.5;
const PART_BEND_EVERY: f64 = 2.5;
const PART_BENDS_MOST: f64 = 3.0;
const PART_WANDER: f64 = 0.25;
const PART_WANDER_FAR: f64 = 0.08;
const BRUSH_OF_SPACING: f64 = 0.58;
const PAINT_REACH_MOST: f64 = (PART_SPACING * (PARTS as f64 - 1.0)) / 2.0 + PART_STRAY + PART_LEAD + PART_REACH_LEAST + PART_REACH_MORE;
const HOLD_LEAST_KM: f64 = 2.0;
const WEB_SLACK: f64 = 0.9;
const WEB_MORE_KM: f64 = 0.05;
const WEB_PIECES_MOST: f64 = 12.0;
const LINE_PART_SPACING: f64 = 0.6;
const LINE_SAME_WAY: f64 = 0.7;
const FOES_SLACK: f64 = 0.02;
const FOES_SLACK_KM: f64 = 2.0;
const BRIDGE_OF_TAKE: f64 = 2.0;
const NARROW_OF_TAKE: f64 = 1.0 / 6.0;
const AROUND: [[f64; 2]; 8] = [[1.0, 0.0], [-1.0, 0.0], [0.0, 1.0], [0.0, -1.0], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]];
/// The views the claim asks of the run's filing (nearby.js), far above the door's own (counted from 1).
const VIEW_FOES: u32 = 0x4000_0000;

/// A band laid today (taking.js run.laidToday).
#[derive(Clone, Copy)]
pub struct Laid {
    pub troop: usize,
    pub owner: u32,
    pub from: [f64; 2],
    pub to: [f64; 2],
    pub km: f64,
    pub side: f64,
    pub kind: u8,
    pub painted: bool,
}

#[derive(Clone)]
struct Way {
    way: Vec<[f64; 2]>,
    reach: f64,
}

struct Painter {
    troop: usize,
    start: [f64; 2],
    here: [f64; 2],
    going: bool,
    fx: f64,
    fy: f64,
    km: f64,
    ways: Vec<Way>,
}

/// What part of a formation a chance is drawn for: one of its parts, or a place of a line (`line|a|b|at`).
#[derive(Clone, Copy)]
enum Part {
    Of(usize),
    Line(usize, usize, f64),
}

/// What a run keeps for its taking: its measure, its seed, its formations' ids, and where each line ended the day.
pub struct Taking {
    /// The map's measure, a world projection's tables and all (globe.js measureOf).
    pub measure: Measure,
    pub metric: Option<(Vec<f64>, Vec<f64>, f64)>,
    pub seed: Vec<u16>,
    /// Each formation's id (its number the `id` column), as JavaScript reads it.
    pub ids: Vec<Vec<u16>>,
    /// Where each line ended yesterday, by its two formations' ids' numbers: the day, and its front. Told by the door
    /// before the day (run.lineEnds, which a checkpoint keeps), and what the day's lines left handed back.
    line_ends: HashMap<(u32, u32), (f64, Vec<[f64; 2]>)>,
    /// The day's lines (lines.js run.links): their two formations, and the regions each passes near (`link_offsets`
    /// one more than there are lines).
    pub link_a: Vec<i32>,
    pub link_b: Vec<i32>,
    pub link_offsets: Vec<i32>,
    pub link_regions: Vec<i32>,
    /// 1 where the run drew its lines today (run.linksBy).
    pub links_drawn: bool,
    /// The formations filed by region (run.byRegion), where the map is measured its own way and nothing is filed by
    /// squares: a region's from its offset to the next's.
    pub by_offsets: Vec<i32>,
    pub by_list: Vec<i32>,
    /// What the day did: the bands laid, the claims made ([owner, troop, from lng, lat, to lng, lat, n, then n times
    /// region and 1 where it changed]), and the formations written back ([at, what, ...]).
    pub laid: Vec<Laid>,
    pub claims: Vec<f64>,
    pub touched: Vec<u32>,
    pub numbers: Vec<f64>,
    // (Scratch.)
    text: Vec<u16>,
    marks: Vec<u32>,
    stamp: u32,
    link_seen: Vec<u32>,
    spans: HashMap<u32, Option<Sheet>>,
    views: Vec<u8>,
    links_in: Option<Vec<Vec<u32>>>,
    /// The region of each point of the evening's nets (narrow.rs), kept with the run.
    pub net_regions: crate::narrow::NetRegions,
    /// What the run keeps for its supply (supply.rs; supply.js feedOf, underGuns).
    pub supply: crate::supply::Supply,
    /// What each region's ground makes of a kilometre marched, by region (route.rs; march.js groundPaceOf).
    pub weights: Vec<f64>,
    /// The day's marching (march.rs; march.js moveTroops).
    pub march: crate::march::March,
    /// The rule pockets fall by, and what it reads of the evening (pocket.rs).
    pub pocket: crate::pocket::Pockets,
    /// The evening's reading of the regions with ground taken in them (settle.rs; taking.js settleGround).
    pub settle: crate::settle::Settle,
    /// The day's fighting (fight.rs; combat.js fightDay).
    pub fight: crate::fight::Fight,
}

impl Taking {
    pub fn new(measure: Measure, metric: Option<(Vec<f64>, Vec<f64>, f64)>) -> Taking {
        Taking {
            measure,
            metric,
            seed: Vec::new(),
            ids: Vec::new(),
            line_ends: HashMap::default(),
            link_a: Vec::new(),
            link_b: Vec::new(),
            link_offsets: vec![0],
            link_regions: Vec::new(),
            links_drawn: false,
            by_offsets: Vec::new(),
            by_list: Vec::new(),
            laid: Vec::new(),
            claims: Vec::new(),
            touched: Vec::new(),
            numbers: Vec::new(),
            text: Vec::new(),
            marks: Vec::new(),
            stamp: 0,
            link_seen: Vec::new(),
            spans: HashMap::default(),
            views: Vec::new(),
            links_in: None,
            net_regions: crate::narrow::NetRegions::default(),
            supply: Default::default(),
            weights: Vec::new(),
            march: Default::default(),
            pocket: Default::default(),
            settle: Default::default(),
            fight: Default::default(),
        }
    }

    fn sheet(&self) -> Sheet {
        Sheet::new(&self.measure, self.metric.as_ref().map(|(kx, m, step)| (kx.as_slice(), m.as_slice(), *step)), SQUARE_DEGREES)
    }

    /// Where the lines ended yesterday, as numbers: [a, b, day, n, then n times lng and lat, ...].
    pub fn set_line_ends(&mut self, numbers: &[f64]) {
        self.line_ends.clear();
        let mut at = 0;
        while at + 4 <= numbers.len() {
            let count = numbers[at + 3] as usize;
            let front = (0..count).map(|k| [numbers[at + 4 + k * 2], numbers[at + 5 + k * 2]]).collect();
            self.line_ends.insert((numbers[at] as u32, numbers[at + 1] as u32), (numbers[at + 2], front));
            at += 4 + 2 * count;
        }
    }

    /// Where the lines ended on a day, as numbers as set_line_ends takes them (in no order a machine chooses: by their
    /// ids' numbers).
    pub fn line_ends_numbers(&mut self, day: f64) -> usize {
        self.numbers.clear();
        let mut keys: Vec<&(u32, u32)> = self.line_ends.iter().filter(|(_, (on, _))| *on == day).map(|(key, _)| key).collect();
        keys.sort();
        for key in keys {
            let (on, front) = &self.line_ends[key];
            self.numbers.extend_from_slice(&[key.0 as f64, key.1 as f64, *on, front.len() as f64]);
            for place in front {
                self.numbers.extend_from_slice(place);
            }
        }
        self.numbers.len()
    }

    /// The bands laid today as numbers, 10 a band: [troop, owner, from lng, lat, to lng, lat, km, side, kind,
    /// painted].
    pub fn laid_numbers(&mut self) -> usize {
        self.numbers.clear();
        for laid in &self.laid {
            self.numbers.extend_from_slice(&[laid.troop as f64, laid.owner as f64, laid.from[0], laid.from[1], laid.to[0], laid.to[1], laid.km, laid.side, laid.kind as f64, if laid.painted { 1.0 } else { 0.0 }]);
        }
        self.numbers.len()
    }
}

/// The day's numbers handed over with the call.
pub struct DayOf {
    /// TAKE_KM, CONTACT_KM and LINK_KM of the run's era, and TRIAL_FRONT_OF_BRUSH.
    pub base: f64,
    pub contact: f64,
    pub link_km: f64,
    pub trial_front: f64,
    /// The run's day, and the ground's clock at the door (ground.js s.clock).
    pub day: f64,
    pub clock: u32,
    /// A copy of the war trying a plan (constants.js TRIAL_FIDELITY).
    pub trial: bool,
}

/// The day's taking (taking.js claimGround). `sheet`: the run's formations filed by squares (run.nearby), their
/// numbers their places in the run's list; None where the map is measured its own way (then `by_offsets`).
pub fn claim_ground(taking: &mut Taking, ground: &mut Ground, world: &mut World, rules: &Rules, forces: &mut Forces, sheet: Option<&mut Sheet>, day: &DayOf) {
    taking.laid.clear();
    taking.claims.clear();
    taking.touched.clear();
    taking.spans.clear();
    taking.views.clear();
    taking.views.resize(rules.owners, 0);
    taking.links_in = None;
    if taking.marks.len() < world.places.regions {
        taking.marks.resize(world.places.regions, 0);
    }
    if taking.link_seen.len() < taking.link_a.len() {
        taking.link_seen.resize(taking.link_a.len(), 0);
    }
    // (The quiet ground's look: ground.js quietLook.)
    ground.quiet.looks += 1;
    let mut claimer = Claimer { t: taking, ground, world, rules, forces, sheet, d: day };
    claimer.run();
    // (What the day filed by squares is let go with it.)
    taking.spans.clear();
    taking.links_in = None;
}

struct Claimer<'a> {
    t: &'a mut Taking,
    ground: &'a mut Ground,
    world: &'a mut World,
    rules: &'a Rules,
    forces: &'a mut Forces,
    sheet: Option<&'a mut Sheet>,
    d: &'a DayOf,
}

#[inline]
fn or_one(value: f64) -> f64 {
    if value == 0.0 || value.is_nan() { 1.0 } else { value }
}

/// How far a point is from the stretch between two others, all as plain kilometres on one patch (lines.js
/// kmFromStretch).
#[inline]
pub fn km_from_stretch(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let ex = bx - ax;
    let ey = by - ay;
    let length = ex * ex + ey * ey;
    let mut share = if length > 0.0 { ((px - ax) * ex + (py - ay) * ey) / length } else { 0.0 };
    share = if share < 0.0 { 0.0 } else if share > 1.0 { 1.0 } else { share };
    let dx = px - (ax + ex * share);
    let dy = py - (ay + ey * share);
    sqrt(dx * dx + dy * dy)
}

/// A whole number as JavaScript writes it.
fn push_number(text: &mut Vec<u16>, value: f64) {
    debug_assert!(value == floor(value) && value.abs() < 1e15);
    let mut whole = value as i64;
    if whole < 0 {
        text.push(b'-' as u16);
        whole = -whole;
    }
    let mut digits = [0u16; 20];
    let mut count = 0;
    loop {
        digits[count] = b'0' as u16 + (whole % 10) as u16;
        count += 1;
        whole /= 10;
        if whole == 0 {
            break;
        }
    }
    for at in (0..count).rev() {
        text.push(digits[at]);
    }
}

fn push_str(text: &mut Vec<u16>, value: &str) {
    for unit in value.encode_utf16() {
        text.push(unit);
    }
}

impl Claimer<'_> {
    #[inline]
    fn owner(&self, t: usize) -> u32 {
        self.forces.owner[t]
    }

    #[inline]
    fn place(&self, t: usize) -> [f64; 2] {
        [self.forces.lng[t], self.forces.lat[t]]
    }

    #[inline]
    fn away(&self, t: usize) -> bool {
        self.forces.flags[t] & (GONE | OUT) != 0
    }

    /// The regions whose boxes come within `km` of a place (atlas.js regionsNear).
    fn regions_near(&mut self, lng: f64, lat: f64, km: f64) -> Vec<i32> {
        let mut found = Vec::new();
        self.world.places.regions_near(lng, lat, km, &mut found);
        found
    }

    /// Whether a formation may paint in a region today: those its country may take ground in, or, defending or
    /// attacking, take its side's back in (taking.js mayPaint).
    fn may_paint(&mut self, t: usize, region: i32) -> bool {
        let owner = self.owner(t);
        if self.forces.mode[t] == MODE_CONQUER {
            self.rules.takeable(self.ground, self.world, owner, region as usize)
        } else {
            self.rules.reclaimable(self.ground, self.world, owner, region as usize)
        }
    }

    /// Whom an owner is hostile to, a 1 or 0 by owner (his row of the relations).
    fn hostile_row(&self, owner: u32) -> &[u8] {
        let owners = self.rules.owners;
        let at = owner as usize;
        if at < owners { &self.rules.hostile[at * owners..(at + 1) * owners] } else { &[] }
    }

    /// Who holds a place of a region (ground.js holderAt): an owner's number, 0 for nobody.
    fn holder_at(&mut self, lng: f64, lat: f64, region: i32) -> u32 {
        let hold = self.ground.hold_at(lng, lat, region);
        if hold < 0 {
            0
        } else if hold == 0 {
            self.ground.base_of(region as u16)
        } else {
            self.ground.names[hold as usize]
        }
    }

    /// What a part of a formation does on a day, by chance from the run's seed (taking.js chance).
    fn chance(&mut self, t: usize, part: Part, day: f64, what: &str) -> f64 {
        let text = &mut self.t.text;
        text.clear();
        text.extend_from_slice(&self.t.seed);
        push_str(text, "|paint|");
        text.extend_from_slice(&self.t.ids[self.forces.id[t] as usize]);
        text.push(b'|' as u16);
        match part {
            Part::Of(at) => push_number(text, at as f64),
            Part::Line(a, b, at) => {
                push_str(text, "line|");
                text.extend_from_slice(&self.t.ids[self.forces.id[a] as usize]);
                text.push(b'|' as u16);
                text.extend_from_slice(&self.t.ids[self.forces.id[b] as usize]);
                text.push(b'|' as u16);
                push_number(text, at);
            }
        }
        text.push(b'|' as u16);
        push_number(text, day);
        text.push(b'|' as u16);
        push_str(text, what);
        crate::globe::draw_from(text)
    }

    /// Those of the run's formations filed near a place (nearby.js near), by their places in the run's list.
    fn filed_near(&mut self, lng: f64, lat: f64, km: f64) -> Vec<usize> {
        if let Some(sheet) = self.sheet.as_deref_mut() {
            sheet.near(lng, lat, km);
            return sheet.out.iter().map(|id| *id as usize).collect();
        }
        let regions = self.regions_near(lng, lat, km);
        self.in_regions(&regions)
    }

    /// The formations filed in some regions (run.byRegion), region by region.
    fn in_regions(&self, regions: &[i32]) -> Vec<usize> {
        let mut found = Vec::new();
        let offsets = &self.t.by_offsets;
        for region in regions {
            let at = *region as usize;
            if at + 1 >= offsets.len() {
                continue;
            }
            for k in offsets[at]..offsets[at + 1] {
                found.push(self.t.by_list[k as usize] as usize);
            }
        }
        found
    }

    /// Those of the run's filing near a place whose owners an owner is hostile to (nearby.js foesNear).
    fn foes_filed_near(&mut self, owner: u32, lng: f64, lat: f64, km: f64) -> Vec<usize> {
        let view = VIEW_FOES + owner;
        let told = (owner as usize) < self.t.views.len() && self.t.views[owner as usize] == 1;
        if !told {
            let table = self.hostile_row(owner).to_vec();
            if (owner as usize) < self.t.views.len() {
                self.t.views[owner as usize] = 1;
            }
            if let Some(sheet) = self.sheet.as_deref_mut() {
                sheet.set_view(view, &table);
            }
        }
        let Some(sheet) = self.sheet.as_deref_mut() else { return Vec::new() };
        sheet.near_where(lng, lat, km, view);
        sheet.out.iter().map(|id| *id as usize).collect()
    }

    /// How near the enemy of an owner is to a shape (lines.js enemyNearShape): the nearest of his standing formations
    /// and of the lines they make, in kilometres, 0 for one inside it, Infinity where none is within `reach`.
    /// `among`: formations that hold every one of the enemy's within reach of the shape.
    fn enemy_near_shape(&mut self, owner: u32, corners: &[[f64; 2]], reach: f64, among: Option<&[usize]>) -> f64 {
        let measure = self.t.measure.clone();
        let origin = corners[0];
        let count = corners.len() as f64;
        let mut xs: Vec<f64> = Vec::with_capacity(corners.len());
        let mut ys: Vec<f64> = Vec::with_capacity(corners.len());
        let mut cx = 0.0;
        let mut cy = 0.0;
        for corner in corners {
            let [x, y] = local_km(corner[0], corner[1], origin[0], origin[1], &measure);
            xs.push(x);
            ys.push(y);
            cx += x / count;
            cy += y / count;
        }
        let mut around = reach;
        for at in 0..xs.len() {
            around = max(around, sqrt((xs[at] - cx) * (xs[at] - cx) + (ys[at] - cy) * (ys[at] - cy)) + reach);
        }
        let middle = if corners.len() == 1 { origin } else { offset_by(origin[0], origin[1], cx, cy, &measure) };
        let off = |px: f64, py: f64| -> f64 {
            if xs.len() == 1 {
                return sqrt(px * px + py * py);
            }
            if xs.len() == 2 {
                return km_from_stretch(px, py, xs[0], ys[0], xs[1], ys[1]);
            }
            let mut least = f64::INFINITY;
            let mut left = 0;
            let mut right = 0;
            for at in 0..xs.len() {
                let next = (at + 1) % xs.len();
                let side = (xs[next] - xs[at]) * (py - ys[at]) - (ys[next] - ys[at]) * (px - xs[at]);
                if side > 0.0 {
                    left += 1;
                } else if side < 0.0 {
                    right += 1;
                }
                let km = km_from_stretch(px, py, xs[at], ys[at], xs[next], ys[next]);
                if km < least {
                    least = km;
                }
            }
            if left == xs.len() || right == xs.len() { 0.0 } else { least }
        };
        let mut least = f64::INFINITY;
        let regions = self.regions_near(middle[0], middle[1], around);
        let others: Vec<usize> = match among {
            Some(among) => among.to_vec(),
            None => {
                if self.sheet.is_some() {
                    self.foes_filed_near(owner, middle[0], middle[1], around)
                } else {
                    self.in_regions(&regions)
                }
            }
        };
        for other in others {
            if self.away(other) || !self.rules.hostile(owner, self.owner(other)) {
                continue;
            }
            let [x, y] = local_km(self.forces.lng[other], self.forces.lat[other], origin[0], origin[1], &measure);
            let km = off(x, y);
            if km < least {
                least = km;
            }
        }
        if !self.t.links_drawn {
            return if least <= reach { least } else { f64::INFINITY };
        }
        self.t.stamp = self.t.stamp.wrapping_add(1);
        if self.t.stamp == 0 {
            self.t.marks.fill(0);
            self.t.link_seen.fill(0);
            self.t.stamp = 1;
        }
        let stamp = self.t.stamp;
        for region in &regions {
            self.t.marks[*region as usize] = stamp;
        }
        // (The enemy's lines filed by the squares along them, a sheet a view, where the run files by squares.)
        let mut candidates: Vec<u32> = Vec::new();
        let by_squares = self.sheet.is_some();
        if by_squares {
            if !self.t.spans.contains_key(&owner) {
                let mut sheet = self.t.sheet();
                if sheet.everything() {
                    self.t.spans.insert(owner, None);
                } else {
                    for link in 0..self.t.link_a.len() {
                        let a = self.t.link_a[link] as usize;
                        let b = self.t.link_b[link] as usize;
                        if self.rules.hostile(owner, self.owner(a)) || self.rules.hostile(owner, self.owner(b)) {
                            sheet.add_span(link as u32, self.forces.lng[a], self.forces.lat[a], self.forces.lng[b], self.forces.lat[b], 0);
                        }
                    }
                    self.t.spans.insert(owner, Some(sheet));
                }
            }
            if let Some(Some(spans)) = self.t.spans.get_mut(&owner) {
                spans.near(middle[0], middle[1], around);
                candidates.extend_from_slice(&spans.out);
            }
        } else {
            if self.t.links_in.is_none() {
                let mut by: Vec<Vec<u32>> = vec![Vec::new(); world_regions(self.world)];
                for link in 0..self.t.link_a.len() {
                    for k in self.t.link_offsets[link]..self.t.link_offsets[link + 1] {
                        let region = self.t.link_regions[k as usize] as usize;
                        if region < by.len() {
                            by[region].push(link as u32);
                        }
                    }
                }
                self.t.links_in = Some(by);
            }
            let by = self.t.links_in.as_ref().unwrap();
            for region in &regions {
                for link in &by[*region as usize] {
                    let a = self.t.link_a[*link as usize] as usize;
                    let b = self.t.link_b[*link as usize] as usize;
                    if self.rules.hostile(owner, self.forces.owner[a]) || self.rules.hostile(owner, self.forces.owner[b]) {
                        candidates.push(*link);
                    }
                }
            }
        }
        for link in candidates {
            let at = link as usize;
            if self.t.link_seen[at] == stamp {
                continue;
            }
            self.t.link_seen[at] = stamp;
            if by_squares {
                let mut passes = false;
                for k in self.t.link_offsets[at]..self.t.link_offsets[at + 1] {
                    if self.t.marks[self.t.link_regions[k as usize] as usize] == stamp {
                        passes = true;
                        break;
                    }
                }
                if !passes {
                    continue;
                }
            }
            let a = self.t.link_a[at] as usize;
            let b = self.t.link_b[at] as usize;
            if self.away(a) || self.away(b) {
                continue;
            }
            let [ax, ay] = local_km(self.forces.lng[a], self.forces.lat[a], origin[0], origin[1], &measure);
            let [bx, by] = local_km(self.forces.lng[b], self.forces.lat[b], origin[0], origin[1], &measure);
            for share in [0.25, 0.5, 0.75] {
                let km = off(ax + (bx - ax) * share, ay + (by - ay) * share);
                if km < least {
                    least = km;
                }
            }
        }
        if least <= reach { least } else { f64::INFINITY }
    }

    /// A band laid for a formation along a way, so many kilometres to each side, in every region it reaches that it
    /// may paint in (taking.js lay).
    fn lay(&mut self, t: usize, from: [f64; 2], to: [f64; 2], km: f64, inner: bool, side: f64, kind: u8) {
        let reach = km + km_between(from[0], from[1], to[0], to[1], &self.t.measure);
        let near = self.regions_near(from[0], from[1], reach);
        let mut regions: Vec<i32> = Vec::with_capacity(near.len());
        for region in near {
            if self.may_paint(t, region) && Ground::reaches(self.world, region as usize, from, to, km) {
                regions.push(region);
            }
        }
        if regions.is_empty() {
            return;
        }
        let painted = self.claim(t, from, to, km, &regions) > 0;
        if !inner {
            self.t.laid.push(Laid { troop: t, owner: self.owner(t), from, to, km, side, kind, painted });
        }
    }

    /// A band taken (ground.js claim): only of the owner's enemies' ground. Noted for the door's bookkeeping.
    fn claim(&mut self, t: usize, from: [f64; 2], to: [f64; 2], km: f64, regions: &[i32]) -> usize {
        let owner = self.owner(t);
        if owner == 0 || !(km > 0.0) {
            return 0;
        }
        let owners = self.rules.owners;
        let at = owner as usize;
        let takes: &[u8] = if at < owners { &self.rules.hostile[at * owners..(at + 1) * owners] } else { &[] };
        self.ground.claim(self.world, owner, from, to, km, regions, Some(takes));
        let mut allowed: Vec<i32> = Vec::with_capacity(regions.len());
        for region in regions {
            if !allowed.contains(region) {
                allowed.push(*region);
            }
        }
        for region in &allowed {
            self.ground.note_laid(*region as u16, owner, self.d.clock);
        }
        let claims = &mut self.t.claims;
        claims.extend_from_slice(&[owner as f64, t as f64, from[0], from[1], to[0], to[1], allowed.len() as f64]);
        for region in &allowed {
            claims.push(*region as f64);
            claims.push(if self.ground.changed.contains(region) { 1.0 } else { 0.0 });
        }
        self.ground.painted.len()
    }

    /// How broad a formation's brush is (taking.js breadthOf).
    fn breadth_of(&mut self, t: usize, fx: f64, fy: f64) -> f64 {
        let base = self.d.base;
        let measure = self.t.measure.clone();
        let mut nearest = f64::INFINITY;
        let reach = 2.0 * base / BRUSH_OF_SPACING;
        let [lng, lat] = self.place(t);
        let near = self.filed_near(lng, lat, reach);
        let owner = self.owner(t);
        for other in near {
            if other == t || self.away(other) || !self.rules.together(owner, self.owner(other)) {
                continue;
            }
            let [x, y] = local_km(self.forces.lng[other], self.forces.lat[other], lng, lat, &measure);
            let across = (x * fy - y * fx).abs();
            let along = (x * fx + y * fy).abs();
            if along > across {
                continue;
            }
            let km = sqrt(x * x + y * y);
            if km < nearest {
                nearest = km;
            }
        }
        let brush = min(base, max(base * 0.5, nearest * BRUSH_OF_SPACING));
        brush * max(0.6, sqrt(self.forces.strength[t] / 100.0)) * self.forces.brush[t]
    }

    /// Whether a formation takes ground today (taking.js takes), or takes back its side's (reclaims).
    fn takes(&self, t: usize) -> bool {
        self.forces.flags[t] & (GONE | OUT) == 0 && self.forces.region[t] >= 0 && self.forces.mode[t] == MODE_CONQUER && self.forces.flags[t] & SUPPLIED != 0 && !(self.forces.brush[t] <= 0.0)
    }

    fn reclaims(&self, t: usize) -> bool {
        let mode = self.forces.mode[t];
        self.forces.flags[t] & (GONE | OUT | BACK) == 0 && self.forces.region[t] >= 0 && (mode == MODE_DEFEND || mode == MODE_ATTACK) && self.forces.flags[t] & SUPPLIED != 0 && !(self.forces.brush[t] <= 0.0)
    }

    fn touch(&mut self, t: usize, what: u32) {
        let touched = &mut self.t.touched;
        let count = touched.len();
        if count >= 2 && touched[count - 2] == t as u32 {
            touched[count - 1] |= what;
        } else {
            touched.push(t as u32);
            touched.push(what);
        }
    }

    fn run(&mut self) {
        let base = self.d.base;
        let contact = self.d.contact;
        let trial = self.d.trial;
        let day = self.d.day;
        let measure = self.t.measure.clone();
        let mut painters: Vec<Painter> = Vec::new();
        for t in 0..self.forces.count {
            let conquering = self.takes(t);
            if !conquering && !self.reclaims(t) {
                continue;
            }
            let start = if self.forces.from_region[t] >= 0 { [self.forces.from_lng[t], self.forces.from_lat[t]] } else { self.place(t) };
            let here = self.place(t);
            let going = self.forces.moved[t] >= MOVED_LEAST_KM;
            let [ex, ey] = if going { local_km(here[0], here[1], start[0], start[1], &measure) } else { [0.0, 0.0] };
            let length = sqrt(ex * ex + ey * ey);
            if length > 0.0 {
                self.forces.facing[t * 2] = ex / length;
                self.forces.facing[t * 2 + 1] = ey / length;
                self.forces.flags2[t] |= FACING;
                self.touch(t, WROTE_FACING);
            }
            let (fx, fy) = if self.forces.flags2[t] & FACING != 0 { (self.forces.facing[t * 2], self.forces.facing[t * 2 + 1]) } else { (0.0, 1.0) };
            let brush = self.forces.brush[t];
            let most = base * max(1.0, brush) * PAINT_REACH_MOST + length;
            let near = self.regions_near(here[0], here[1], most);
            let mut any = false;
            for region in &near {
                if self.may_paint(t, *region) {
                    any = true;
                    break;
                }
            }
            if !any {
                continue;
            }
            let own = self.breadth_of(t, fx, fy);
            let owner = self.owner(t);
            let enemy = self.enemy_near_shape(owner, &[here], own + contact, None);
            let km = if self.forces.flags[t] & FOUGHT != 0 { min(own, enemy / 2.0) } else { min(own, max(own * 0.5, enemy - contact / 2.0)) };
            if km < HOLD_LEAST_KM * min(1.0, brush) {
                continue;
            }
            let painter = painters.len();
            painters.push(Painter { troop: t, start, here, going, fx, fy, km, ways: Vec::new() });
            let place_of = |place: [f64; 2], aside: f64, lead: f64| offset_by(place[0], place[1], fy * aside + fx * lead, -fx * aside + fy * lead, &measure);
            // (Where it stands and how broadly, kept with it through the run.)
            let still = if going { None } else { Some([round(here[0] * 1e4), round(here[1] * 1e4), round(km * 10.0)]) };
            let same = |a: f64, b: f64| a == b || (a.is_nan() && b.is_nan());
            let again = match still {
                Some(still) => self.forces.flags2[t] & STOOD != 0 && same(still[0], self.forces.stood[t * 3]) && same(still[1], self.forces.stood[t * 3 + 1]) && same(still[2], self.forces.stood[t * 3 + 2]),
                None => false,
            };
            if again {
                let laid_on = self.forces.laid_on[t];
                let wanted = self.hostile_row(owner).to_vec();
                let mut laid = false;
                for region in &near {
                    if self.ground.laid_since(*region as u16, laid_on, &wanted) {
                        laid = true;
                        break;
                    }
                }
                if !laid && self.still_held(t) {
                    continue;
                }
            }
            match still {
                Some(still) => {
                    self.forces.stood[t * 3..t * 3 + 3].copy_from_slice(&still);
                    self.forces.flags2[t] |= STOOD;
                }
                None => {
                    self.forces.flags2[t] &= !STOOD;
                }
            }
            self.forces.laid_on[t] = self.d.clock as f64;
            self.touch(t, WROTE_STOOD);
            if trial {
                let from = if going { start } else { here };
                self.lay(t, from, here, km * self.d.trial_front, true, 0.0, KIND_NONE);
                continue;
            }
            // (Where each part ended its day, kept with the formation through the run.)
            let ends: Option<Vec<[f64; 2]>> = if self.forces.part_day[t] == day - 1.0 && self.forces.flags2[t] & PARTS_KEPT != 0 {
                let count = self.forces.part_count[t] as usize;
                Some((0..count).map(|k| [self.forces.part_ends[t * 8 + k * 2], self.forces.part_ends[t * 8 + k * 2 + 1]]).collect())
            } else {
                None
            };
            let mut part_ends: Vec<[f64; 2]> = Vec::with_capacity(PARTS);
            let mut ways: Vec<Way> = Vec::new();
            for part in 0..PARTS {
                let slot = (part as f64 - (PARTS as f64 - 1.0) / 2.0) * PART_SPACING;
                if !going {
                    let aside = (slot + (self.chance(t, Part::Of(part), -1.0, "aside") * 2.0 - 1.0) * PART_STRAY) * km;
                    let at = place_of(here, aside, 0.0);
                    let reach = km * (PART_REACH_LEAST + PART_REACH_MORE * self.chance(t, Part::Of(part), -1.0, "reach"));
                    self.lay(t, at, at, reach, again, 0.0, KIND_NONE);
                    part_ends.push(at);
                    continue;
                }
                let from = match ends.as_ref().and_then(|ends| ends.get(part)) {
                    Some(end) => *end,
                    None => {
                        let aside = (slot + (self.chance(t, Part::Of(part), day - 1.0, "aside") * 2.0 - 1.0) * PART_STRAY) * km;
                        let lead = (self.chance(t, Part::Of(part), day - 1.0, "lead") * 2.0 - 1.0) * PART_LEAD * km;
                        place_of(start, aside, lead)
                    }
                };
                let aside = (slot + (self.chance(t, Part::Of(part), day, "aside") * 2.0 - 1.0) * PART_STRAY) * km;
                let lead = (self.chance(t, Part::Of(part), day, "lead") * 2.0 - 1.0) * PART_LEAD * km;
                let to = place_of(here, aside, lead);
                part_ends.push(to);
                if part > 0 && part < PARTS - 1 {
                    continue;
                }
                let reach = km * (PART_REACH_LEAST + PART_REACH_MORE * self.chance(t, Part::Of(part), day, "reach"));
                let pieces = min(PART_BENDS_MOST + 1.0, max(2.0, ceil(length / (PART_BEND_EVERY * km))));
                let mut way = vec![from];
                let mut piece = 1.0;
                while piece <= pieces {
                    let mut next = to;
                    if piece < pieces {
                        let share = piece / pieces;
                        let along = point_between(from[0], from[1], to[0], to[1], share, &measure);
                        let bend = format!("bend{}", piece as i64);
                        let wander = (self.chance(t, Part::Of(part), day, &bend) * 2.0 - 1.0) * (PART_WANDER * km + PART_WANDER_FAR * length);
                        next = offset_by(along[0], along[1], fy * wander, -fx * wander, &measure);
                    }
                    let last = way[way.len() - 1];
                    self.lay(t, last, next, reach, false, if part == 0 { -1.0 } else { 1.0 }, KIND_NONE);
                    way.push(next);
                    piece += 1.0;
                }
                ways.push(Way { way, reach });
            }
            for (k, end) in part_ends.iter().enumerate() {
                self.forces.part_ends[t * 8 + k * 2] = end[0];
                self.forces.part_ends[t * 8 + k * 2 + 1] = end[1];
            }
            self.forces.part_count[t] = part_ends.len() as u8;
            self.forces.part_day[t] = day;
            self.forces.flags2[t] |= PARTS_KEPT;
            self.touch(t, WROTE_PARTS);
            for part in 0..ways.len().saturating_sub(1) {
                let (one, other) = (ways[part].clone(), ways[part + 1].clone());
                self.web_between(t, &one, &other);
            }
            painters[painter].ways = ways;
        }
        if trial {
            self.trial_lines(&painters);
            return;
        }
        self.sweep_lines(&painters);
        self.bridge_gaps();
    }

    /// Standing where it stood, whether the ground under each of its parts is none of the enemy's (taking.js
    /// stillHeld).
    fn still_held(&mut self, t: usize) -> bool {
        let owner = self.owner(t);
        let count = if self.forces.flags2[t] & PARTS_KEPT != 0 { self.forces.part_count[t] as usize } else { 0 };
        for k in 0..count {
            let lng = self.forces.part_ends[t * 8 + k * 2];
            let lat = self.forces.part_ends[t * 8 + k * 2 + 1];
            let region = self.world.places.region_at(lng, lat);
            if region < 0 || !self.may_paint(t, region) {
                continue;
            }
            let holder = self.holder_at(lng, lat, region);
            if self.rules.hostile(owner, holder) {
                return false;
            }
        }
        true
    }

    /// Two ways laid abreast today by one body of men: where they lie so far apart that their bands may not meet,
    /// the ground between them is laid as well (taking.js webBetween).
    fn web_between(&mut self, t: usize, one: &Way, other: &Way) {
        let measure = self.t.measure.clone();
        let spread = |way: &Vec<[f64; 2]>, count: usize| -> Vec<[f64; 2]> { (0..count).map(|at| point_between(way[0][0], way[0][1], way[1][0], way[1][1], at as f64 / (count as f64 - 1.0), &measure)).collect() };
        let mut a = one.way.clone();
        let mut b = other.way.clone();
        if a.len() != b.len() {
            if a.len() == 2 {
                a = spread(&a, b.len());
            } else if b.len() == 2 {
                b = spread(&b, a.len());
            } else {
                return;
            }
        }
        let meet = (one.reach + other.reach) * WEB_SLACK;
        let apart: Vec<f64> = (0..a.len()).map(|at| km_between(a[at][0], a[at][1], b[at][0], b[at][1], &measure)).collect();
        let mut most = f64::NEG_INFINITY;
        for km in &apart {
            most = max(most, *km);
        }
        if most <= meet {
            return;
        }
        let least = max(0.5, min(one.reach, other.reach));
        for at in 1..a.len() {
            if max(apart[at - 1], apart[at]) <= meet {
                continue;
            }
            let pieces = min(WEB_PIECES_MOST, max(1.0, ceil((apart[at] - apart[at - 1]).abs() / least)));
            let place_of = |way: &Vec<[f64; 2]>, share: f64| point_between(way[at - 1][0], way[at - 1][1], way[at][0], way[at][1], share, &measure);
            let mut near = [place_of(&a, 0.0), place_of(&b, 0.0)];
            let mut piece = 1.0;
            while piece <= pieces {
                let far = [place_of(&a, piece / pieces), place_of(&b, piece / pieces)];
                let broad = max(km_between(near[0][0], near[0][1], near[1][0], near[1][1], &measure), km_between(far[0][0], far[0][1], far[1][0], far[1][1], &measure));
                if broad > meet {
                    let from = point_between(near[0][0], near[0][1], near[1][0], near[1][1], 0.5, &measure);
                    let to = point_between(far[0][0], far[0][1], far[1][0], far[1][1], 0.5, &measure);
                    self.lay(t, from, to, broad / 2.0 + WEB_MORE_KM, false, 0.0, KIND_WEB);
                }
                near = far;
                piece += 1.0;
            }
        }
    }

    /// The going painters filed by where they are, for their neighbours to be looked for among.
    fn painters_sheet(&self, painters: &[Painter]) -> (Sheet, usize) {
        let mut sheet = self.t.sheet();
        let mut filed = 0;
        for (p, painter) in painters.iter().enumerate() {
            if !painter.going {
                continue;
            }
            sheet.add(p as u32, painter.here[0], painter.here[1], 0);
            filed += 1;
        }
        (sheet, filed)
    }

    /// The lines of a copy of the war trying a plan, worked out coarsely (taking.js trialLines).
    fn trial_lines(&mut self, painters: &[Painter]) {
        let measure = self.t.measure.clone();
        let reach = self.d.link_km;
        let contact = self.d.contact;
        let (mut sheet, filed) = self.painters_sheet(painters);
        if filed < 2 {
            return;
        }
        for (a, b, span) in line_neighbours(painters, reach, &self.t.measure, &mut sheet, self.forces, &self.t.ids) {
            let (a, b) = (&painters[a], &painters[b]);
            let from = point_between(a.start[0], a.start[1], b.start[0], b.start[1], 0.5, &measure);
            let to = point_between(a.here[0], a.here[1], b.here[0], b.here[1], 0.5, &measure);
            let broad = span / 2.0 + min(a.km, b.km) * 0.5;
            let enemy = self.enemy_near_shape(self.owner(a.troop), &[to], broad + contact, None);
            let km = min(broad, max(broad * 0.5, enemy - contact / 2.0));
            if km >= HOLD_LEAST_KM {
                self.lay(a.troop, from, to, km, true, 0.0, KIND_NONE);
            }
        }
    }

    /// Of a formation's outer parts, the one on the side of a place (taking.js outerToward).
    fn outer_toward(&self, painter: &Painter, place: [f64; 2]) -> Option<(Way, usize)> {
        let ways = &painter.ways;
        if ways.is_empty() {
            return None;
        }
        let ends = [&ways[0], &ways[ways.len() - 1]];
        let off = |entry: &Way| {
            let last = entry.way[entry.way.len() - 1];
            km_between(last[0], last[1], place[0], place[1], &self.t.measure)
        };
        let chosen = if off(ends[0]) <= off(ends[1]) { ends[0] } else { ends[1] };
        Some((chosen.clone(), painter.troop))
    }

    /// The lines between formations going forward abreast take the ground between them (taking.js sweepLines).
    fn sweep_lines(&mut self, painters: &[Painter]) {
        let measure = self.t.measure.clone();
        let reach = self.d.link_km;
        let day = self.d.day;
        let (mut sheet, filed) = self.painters_sheet(painters);
        if filed == 0 {
            return;
        }
        let links = line_neighbours(painters, reach, &self.t.measure, &mut sheet, self.forces, &self.t.ids);
        for (a, b, span) in links {
            let (a, b) = (&painters[a], &painters[b]);
            let key = (self.forces.id[a.troop], self.forces.id[b.troop]);
            let least = min(a.km, b.km);
            let count = ceil(span / (LINE_PART_SPACING * least));
            let mut laid: Vec<Option<(Way, usize)>> = Vec::new();
            let before: Option<Vec<[f64; 2]>> = match self.t.line_ends.get(&key) {
                Some((kept, front)) if *kept == day - 1.0 => Some(front.clone()),
                _ => None,
            };
            let mut front = vec![a.here];
            let a_owner = self.owner(a.troop);
            let b_owner = self.owner(b.troop);
            let among: Option<Vec<usize>> = if self.sheet.is_some() {
                let middle = point_between(a.here[0], a.here[1], b.here[0], b.here[1], 0.5, &measure);
                let within = (span / 2.0 + 2.0 * max(a.km, b.km)) * (1.0 + FOES_SLACK) + FOES_SLACK_KM;
                let found = self.foes_filed_near(a_owner, middle[0], middle[1], within);
                Some(found.into_iter().filter(|other| !self.away(*other) && (self.rules.hostile(a_owner, self.owner(*other)) || self.rules.hostile(b_owner, self.owner(*other)))).collect())
            } else {
                None
            };
            let from_before = |before: &Vec<[f64; 2]>, share: f64| {
                let place = share * (before.len() as f64 - 1.0);
                let low = floor(place);
                let high = min(before.len() as f64 - 1.0, low + 1.0);
                let (l, h) = (low as usize, high as usize);
                point_between(before[l][0], before[l][1], before[h][0], before[h][1], place - low, &measure)
            };
            let mut at = 1.0;
            while at < count {
                let share = at / count;
                let nearer = if share <= 0.5 { a } else { b };
                let breadth = a.km + (b.km - a.km) * share;
                let from = point_between(a.start[0], a.start[1], b.start[0], b.start[1], share, &measure);
                let to = point_between(a.here[0], a.here[1], b.here[0], b.here[1], share, &measure);
                let enemy = self.enemy_near_shape(self.owner(nearer.troop), &[to], 2.0 * breadth, among.as_deref());
                let km = min(breadth, enemy / 2.0);
                if km < HOLD_LEAST_KM {
                    front.push(to);
                    laid.push(None);
                    at += 1.0;
                    continue;
                }
                let [ex, ey] = local_km(to[0], to[1], from[0], from[1], &measure);
                let length = or_one(sqrt(ex * ex + ey * ey));
                let ux = ex / length;
                let uy = ey / length;
                let tag = Part::Line(a.troop, b.troop, at);
                let back = self.chance(a.troop, tag, day, "back") * PART_LEAD * km;
                let lead = (self.chance(a.troop, tag, day, "lead") * 2.0 - 1.0) * PART_LEAD * km;
                let start = match before.as_ref() {
                    Some(before) => from_before(before, share),
                    None => offset_by(from[0], from[1], -ux * back, -uy * back, &measure),
                };
                let end = offset_by(to[0], to[1], ux * lead, uy * lead, &measure);
                let reach = km * (PART_REACH_LEAST + PART_REACH_MORE * self.chance(a.troop, tag, day, "reach"));
                self.lay(nearer.troop, start, end, reach, false, 0.0, KIND_LINE);
                laid.push(Some((Way { way: vec![start, end], reach }, nearer.troop)));
                front.push(end);
                at += 1.0;
            }
            front.push(b.here);
            self.t.line_ends.insert(key, (day, front));
            let mut ends: Vec<Option<(Way, usize)>> = Vec::with_capacity(laid.len() + 2);
            ends.push(self.outer_toward(a, b.here));
            ends.extend(laid);
            ends.push(self.outer_toward(b, a.here));
            for at in 0..ends.len().saturating_sub(1) {
                let (Some(one), Some(other)) = (ends[at].clone(), ends[at + 1].clone()) else { continue };
                self.web_between(one.1, &one.0, &other.0);
            }
        }
    }

    /// Where what a side took today comes within reach of more of its side's ground across a gap of the enemy's, the
    /// gap is bridged (taking.js bridgeGaps).
    fn bridge_gaps(&mut self) {
        let measure = self.t.measure.clone();
        let base = self.d.base;
        let contact = self.d.contact;
        let bridge = BRIDGE_OF_TAKE * base;
        let step = base * NARROW_OF_TAKE;
        let most = ceil((bridge + base) / step);
        struct Look {
            troop: usize,
            edge: u32,
            at: [f64; 2],
            dx: f64,
            dy: f64,
        }
        let mut looks: Vec<Look> = Vec::new();
        let mut edge = 0u32;
        for laid in self.t.laid.clone() {
            if laid.kind != KIND_NONE {
                continue;
            }
            let Laid { troop, from, to, km, side, .. } = laid;
            if side == 0.0 {
                edge += 1;
                for [dx, dy] in AROUND {
                    looks.push(Look { troop, edge, at: offset_by(from[0], from[1], dx * km, dy * km, &measure), dx, dy });
                }
                continue;
            }
            let [ex, ey] = local_km(to[0], to[1], from[0], from[1], &measure);
            let length = or_one(sqrt(ex * ex + ey * ey));
            let ax = (side * ey) / length;
            let ay = (-side * ex) / length;
            let pieces = ceil(length / (2.0 * step));
            edge += 1;
            let mut piece = 0.0;
            while piece <= pieces {
                let along = point_between(from[0], from[1], to[0], to[1], piece / pieces, &measure);
                looks.push(Look { troop, edge, at: offset_by(along[0], along[1], ax * km, ay * km, &measure), dx: ax, dy: ay });
                piece += 1.0;
            }
            for [ahead, aside] in [[1.0, 0.0], [0.71, 0.71]] {
                let dx = (ahead * ex) / length + aside * ax;
                let dy = (ahead * ey) / length + aside * ay;
                looks.push(Look { troop, edge, at: offset_by(to[0], to[1], dx * km, dy * km, &measure), dx, dy });
            }
        }
        let mut before: Option<(Way, u32)> = None;
        for look in looks {
            let Look { troop, edge: along, at, dx, dy } = look;
            let last = before.take();
            let owner = self.owner(troop);
            let mut opened = -1.0;
            let mut closed = -1.0;
            let mut turn = 1.0;
            while turn <= most {
                let place = offset_by(at[0], at[1], dx * step * turn, dy * step * turn, &measure);
                let region = self.world.places.region_at(place[0], place[1]);
                if region < 0 {
                    break;
                }
                let holder = self.holder_at(place[0], place[1], region);
                if holder != 0 && self.rules.together(owner, holder) {
                    if opened < 0.0 {
                        turn += 1.0;
                        continue;
                    }
                    if self.ground.has(self.world, region as u16) && !self.rules.together(self.rules.holder[region as usize], holder) {
                        closed = turn;
                    }
                    break;
                }
                if holder == 0 || !self.rules.hostile(owner, holder) || !self.may_paint(troop, region) {
                    break;
                }
                if opened < 0.0 {
                    opened = turn;
                }
                if (turn - opened + 1.0) * step > bridge {
                    break;
                }
                turn += 1.0;
            }
            if closed < 0.0 {
                continue;
            }
            let gap = (closed - opened) * step;
            let breadth = step * (1.0 + (bridge - gap) / bridge);
            let one = offset_by(at[0], at[1], dx * step * (opened - 1.0), dy * step * (opened - 1.0), &measure);
            let other = offset_by(at[0], at[1], dx * step * closed, dy * step * closed, &measure);
            if self.enemy_near_shape(owner, &[one, other], breadth + contact / 2.0, None) < f64::INFINITY {
                continue;
            }
            self.lay(troop, one, other, breadth, false, 0.0, KIND_NECK);
            let made = Way { way: vec![one, other], reach: breadth };
            if let Some((last, last_edge)) = last
                && last_edge == along
                && km_between(last.way[1][0], last.way[1][1], other[0], other[1], &measure) <= km_between(last.way[0][0], last.way[0][1], one[0], one[1], &measure) + 2.0 * step
            {
                self.web_between(troop, &last, &made);
            }
            before = Some((made, along));
        }
    }
}

/// The links of the day's line among formations painting today (taking.js lineNeighbours): (a, b, km) by the
/// painters' places in the list, a before b by id, in the order of their ids. `near`: the going painters filed in a
/// sheet by their places in the list.
fn line_neighbours(painters: &[Painter], reach: f64, measure: &Measure, near: &mut Sheet, forces: &Forces, ids: &[Vec<u16>]) -> Vec<(usize, usize, f64)> {
    let id_of = |t: usize| &ids[forces.id[t] as usize];
    let fought = |t: usize| forces.flags[t] & FOUGHT != 0;
    let mut pairs: HashMap<(u32, u32), (usize, usize, f64)> = HashMap::default();
    for (p, one) in painters.iter().enumerate() {
        if !one.going || fought(one.troop) {
            continue;
        }
        let mut sides: [Option<(usize, f64)>; 2] = [None, None];
        near.near(one.here[0], one.here[1], reach);
        let found: Vec<u32> = near.out.clone();
        for o in found {
            let o = o as usize;
            let other = &painters[o];
            if o == p || !other.going || fought(other.troop) || forces.owner[other.troop] != forces.owner[one.troop] {
                continue;
            }
            if one.fx * other.fx + one.fy * other.fy < LINE_SAME_WAY {
                continue;
            }
            let [x, y] = local_km(other.here[0], other.here[1], one.here[0], one.here[1], measure);
            let km = sqrt(x * x + y * y);
            if km > reach || km < 1e-6 {
                continue;
            }
            // (Across and along the way the two go together.)
            let mut ax = one.fx + other.fx;
            let mut ay = one.fy + other.fy;
            let norm = or_one(sqrt(ax * ax + ay * ay));
            ax /= norm;
            ay /= norm;
            let along = x * ax + y * ay;
            let across = x * ay - y * ax;
            if along.abs() > across.abs() {
                continue;
            }
            // (Abreast where the day began too, on the same side.)
            let [sx, sy] = local_km(other.start[0], other.start[1], one.start[0], one.start[1], measure);
            let across_before = sx * ay - sy * ax;
            if across_before * across <= 0.0 || sqrt(sx * sx + sy * sy) > reach {
                continue;
            }
            let side = if across > 0.0 { 1 } else { 0 };
            let better = match sides[side] {
                None => true,
                Some((best, best_km)) => km < best_km || (km == best_km && id_of(other.troop) < id_of(painters[best].troop)),
            };
            if better {
                sides[side] = Some((o, km));
            }
        }
        for found in sides.iter().flatten() {
            let (other, km) = *found;
            let (a, b) = if id_of(one.troop) < id_of(painters[other].troop) { (p, other) } else { (other, p) };
            pairs.insert((forces.id[painters[a].troop], forces.id[painters[b].troop]), (a, b, km));
        }
    }
    let mut keyed: Vec<(Vec<u16>, (usize, usize, f64))> = pairs
        .into_iter()
        .map(|((a, b), value)| {
            let mut key = ids[a as usize].clone();
            key.push(b'|' as u16);
            key.extend_from_slice(&ids[b as usize]);
            (key, value)
        })
        .collect();
    keyed.sort_by(|one, other| one.0.cmp(&other.0));
    keyed.into_iter().map(|(_, value)| value).collect()
}

fn world_regions(world: &World) -> usize {
    world.places.regions
}

#[cfg(test)]
mod tests {
    use super::*;

    // (The JavaScript's own test of lineNeighbours, fronts.test.js, as it was: a line's reach of the third era.)
    const REACH: f64 = 60.0;

    struct Kit {
        painters: Vec<Painter>,
        forces: Forces,
        ids: Vec<Vec<u16>>,
    }

    fn kit(each: &[(&str, [f64; 2], [f64; 2], bool, u32)]) -> Kit {
        let measure = Measure::new(false, 111.32, 1.0);
        let mut forces = Forces::default();
        forces.resize_all(each.len());
        let mut ids = Vec::new();
        let mut painters = Vec::new();
        for (at, (id, [x, y], [ex, ey], going, owner)) in each.iter().enumerate() {
            let here = offset_by(20.0, 50.0, *x, *y, &measure);
            let start = offset_by(20.0, 50.0, x - ex, y - ey, &measure);
            let length = or_one(sqrt(ex * ex + ey * ey));
            forces.owner[at] = *owner;
            forces.id[at] = at as u32;
            ids.push(id.encode_utf16().collect());
            painters.push(Painter { troop: at, start, here, going: *going, fx: ex / length, fy: ey / length, km: 6.0, ways: Vec::new() });
        }
        Kit { painters, forces, ids }
    }

    fn links(each: &[(&str, [f64; 2], [f64; 2], bool, u32)]) -> Vec<String> {
        let kit = kit(each);
        let measure = Measure::new(false, 111.32, 1.0);
        let mut sheet = Sheet::new(&measure, None, SQUARE_DEGREES);
        for (p, painter) in kit.painters.iter().enumerate() {
            if painter.going {
                sheet.add(p as u32, painter.here[0], painter.here[1], 0);
            }
        }
        line_neighbours(&kit.painters, REACH, &measure, &mut sheet, &kit.forces, &kit.ids)
            .into_iter()
            .map(|(a, b, _)| format!("{}-{}", String::from_utf16_lossy(&kit.ids[a]), String::from_utf16_lossy(&kit.ids[b])))
            .collect()
    }

    #[test]
    fn a_line_links_each_formation_going_forward_to_its_nearest_neighbour_abreast_on_either_side() {
        // Three abreast going east, 30 km apart north to south: two links, not the long one across the middle one.
        assert_eq!(links(&[("a", [0.0, 30.0], [15.0, 0.0], true, 1), ("b", [0.0, 0.0], [15.0, 0.0], true, 1), ("c", [0.0, -30.0], [15.0, 0.0], true, 1)]), ["a-b", "b-c"]);
        // Farther apart than a line's reach: none.
        assert!(links(&[("a", [0.0, REACH + 5.0], [15.0, 0.0], true, 1), ("b", [0.0, 0.0], [15.0, 0.0], true, 1)]).is_empty());
        // One behind the other on its way is a column, not a line; a little behind and well to one side is abreast.
        assert!(links(&[("a", [0.0, 0.0], [15.0, 0.0], true, 1), ("b", [-30.0, 10.0], [15.0, 0.0], true, 1)]).is_empty());
        assert_eq!(links(&[("a", [0.0, 0.0], [15.0, 0.0], true, 1), ("b", [-10.0, 30.0], [15.0, 0.0], true, 1)]), ["a-b"]);
        // One that stopped today, or turned away, or of another country, holds no line with it.
        assert!(links(&[("a", [0.0, 0.0], [15.0, 0.0], true, 1), ("b", [0.0, 30.0], [0.0, 0.0], false, 1)]).is_empty());
        assert!(links(&[("a", [0.0, 0.0], [15.0, 0.0], true, 1), ("b", [0.0, 30.0], [0.0, 15.0], true, 1)]).is_empty());
        assert!(links(&[("a", [0.0, 0.0], [15.0, 0.0], true, 1), ("b", [0.0, 30.0], [15.0, 0.0], true, 2)]).is_empty());
        // Two that crossed each other's way today swept nothing between them.
        assert!(links(&[("a", [0.0, 0.0], [15.0, -40.0], true, 1), ("b", [0.0, 20.0], [15.0, 40.0], true, 1)]).is_empty());
    }

    #[test]
    fn the_links_come_in_the_order_of_their_ids_as_texts() {
        // (As JavaScript sorts "a10|a2" before "a2|a3": by the texts' units, not by number.)
        let made = links(&[("a2", [0.0, 0.0], [15.0, 0.0], true, 1), ("a10", [0.0, 30.0], [15.0, 0.0], true, 1), ("a3", [0.0, -30.0], [15.0, 0.0], true, 1)]);
        assert_eq!(made, ["a10-a2", "a2-a3"]);
    }

    #[test]
    fn a_chance_is_drawn_from_the_text_javascript_would_make() {
        let mut text = Vec::new();
        push_number(&mut text, -1.0);
        text.push(b'|' as u16);
        push_number(&mut text, 0.0);
        text.push(b'|' as u16);
        push_number(&mut text, 1234.0);
        assert_eq!(String::from_utf16_lossy(&text), "-1|0|1234");
    }
}
