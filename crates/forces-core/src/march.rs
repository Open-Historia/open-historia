/*! Open Historia — forces core: a day's marching © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of march.js's day (moveTroops, marchOne, paceIn, ownAhead, wary, inContactAt, stillOpen), with what it read
// of lines.js (lineAcross) and works.js (barrierBetween): each formation with somewhere to go goes there along its way,
// as far as its day takes it, in the order of the run's list.
//
// What it reads crosses as data (the owner's ruling: data, never callbacks):
//   - the run's formations as columns (place, region, owner, gone or broken), written as they move: a formation later
//     in the list meets those earlier where their day left them, as the JavaScript's did;
//   - each marching formation's order as numbers (where it goes and the places after, its kind's paces, its speed,
//     stock, legs and the sky's lift, a drive, its wait, its way as kept from an earlier day);
//   - by region: what its ground makes of a march, the day's sky (only of the regions a way passes through), the
//     rail's level; each side's regions the enemy is about in (march.js markDanger, by owner);
//   - the day's lines (the run's taking: link_a, link_b and the regions each passes near), the fortified lines as
//     stretches (whether each stands today, whose, and which stretches are open);
//   - who stands near a place: the run's sheet of squares with a view of each side's enemies (the rules' hostile rows),
//     or the formations by region where the map is measured its own way.
//
// Where the JavaScript asked something only the door knows, the core stops and hands back (`Pending`), as the narrow
// reading stops for the pocket rule, and goes on from there with the answer:
//   - a thaw (the ice gone under one crossing it: it gets back to the shore, and loses of itself doing it);
//   - embarking (air.js embarkRefusal: whether its country has the ships).
// What a march says (embarked, landed, gone onto ground it had no leave to be on) is kept in order (`events`), and the
// door tells it at each stop and at the end, so the log is written in the order the JavaScript wrote it.
//
// A way to be found is found here (`plan`, the twin of march.js planRoute, bySea, byIce and harbourRegions): overland
// by the map's routes (route.rs route_kept), over frozen water by the day's crossings (told: conditions.js iceOf), by
// sea by the map's sea (sea.rs); each way planned is handed back (`planned`) for the door to keep on its formation.
//
// Sum for sum as march.js was: read side by side.

use crate::bintree::World;
use crate::forces::{Forces, GONE, OUT};
use crate::globe::{draw_from, km_apart_at_least, km_between, local_km, point_between, unwrap_lng, Measure};
use crate::ground::Ground;
use crate::num::{ceil, floor, max, min, round};
use crate::rules::Rules;
use crate::sheet::Sheet;
use crate::supply::VIEW_OF_SIDE;
use crate::taking::km_from_stretch;

/// The mark of a leg over the sea in a way's list of regions (-1 is a strait's crossing), and of one over frozen water.
pub const SEA_LEG: i32 = -2;
pub const ICE_LEG: i32 = -3;
// A goal that has moved less than this keeps the way already found to it.
const SAME_GOAL_KM: f64 = 4.0;
/// How much more or less than its kind's pace a formation makes on a day, at most, as a share of it.
pub const STRIDE: f64 = 0.15;
// How far ahead of a formation its own side's ground is asked, a few kilometres at a time.
const AHEAD_STEP_KM: f64 = 4.0;
// How far in from a border a formation halted on it is stood.
const BORDER_STEP_KM: f64 = 0.01;

/// An order's `bits`.
pub const BACK: u32 = 1;
pub const FORCED: u32 = 2;
pub const TRESPASS: u32 = 4;
/// The ice under it has thawed (the door finds it so: its way's leg is over frozen water no longer frozen today).
pub const THAWS: u32 = 8;
/// Held in contact before the stretch of a fortified line it was assaulting yesterday, it goes on assaulting it (the door
/// finds the line standing and its owner's enemy).
pub const KEEPS_WALL: u32 = 16;
pub const HAS_ROUTE: u32 = 32;
/// Supply reaches it (troop.feed > 0).
pub const FED: u32 = 64;
/// Sent by the story to be somewhere by a date (director.js troop.drive).
pub const DRIVEN: u32 = 128;
pub const HAS_GOAL: u32 = 256;
pub const HAS_ROUTE_GOAL: u32 = 512;

/// What stopped a formation, handed back (`out_bits`).
pub const PINNED: u32 = 1;
pub const WARY: u32 = 2;
pub const KEPT_WALL: u32 = 4;
pub const WALL: u32 = 8;
pub const BARRED: u32 = 16;
pub const STRODE: u32 = 32;
pub const ROUTE_GONE: u32 = 64;
pub const WORKS_LEFT: u32 = 128;
/// It had a way at some time today: its leg is to be written back.
pub const LEG_SET: u32 = 256;
/// A way was planned for it today (`planned`: what it is).
pub const ROUTE_PLANNED: u32 = 512;

/// Why it is stuck.
pub const STUCK_NONE: u8 = 0;
pub const STUCK_NO_WAY: u8 = 1;
pub const STUCK_NO_SUPPLY: u8 = 2;
/// The door's reason (it would not sail: air.js embarkRefusal).
pub const STUCK_DOOR: u8 = 3;

/// What a march says, in order: [kind, at, region] each.
pub const SAID_EMBARKED: f64 = 1.0;
pub const SAID_LANDED: f64 = 2.0;
pub const SAID_ENTERED: f64 = 3.0;

/// The era's numbers (constants.js), told with each day.
#[derive(Default, Clone, Copy)]
pub struct Era {
    pub contact: f64,
    pub wary: f64,
    pub arrived: f64,
    pub rail: f64,
    pub unopposed: f64,
    pub ice_speed: f64,
    pub forced_pace: f64,
    pub merchant: f64,
    pub stretch_km: f64,
}

impl Era {
    pub fn of(numbers: &[f64]) -> Era {
        Era { contact: numbers[0], wary: numbers[1], arrived: numbers[2], rail: numbers[3], unopposed: numbers[4], ice_speed: numbers[5], forced_pace: numbers[6], merchant: numbers[7], stretch_km: numbers[8] }
    }
}

/// What a formation makes of a day's march (march.js paceIn reads them of the troop).
#[derive(Default, Clone, Copy)]
pub struct Figures {
    /// Its kind's march and advance in the era (MARCH_KM, ADVANCE_KM).
    pub march: f64,
    pub advance: f64,
    pub speed: f64,
    /// Its own pace today (NaN where it has none yet).
    pub stride: f64,
    pub forced: bool,
    pub stock: f64,
    /// supply.js stockFactor(troop, STARVED_PACE), conditions.js legsLeft(troop.tired), and what the sky leaves it.
    pub stock_factor: f64,
    pub legs: f64,
    pub air_legs: f64,
    /// Whether it is driven (director.js troop.drive), and the drive's pace.
    pub driven: bool,
    pub drive: f64,
    pub back: bool,
}

/// What paceIn reads of a region: its ground's pace, the day's sky there, the rail's level and whether its side marks
/// the enemy about in it.
#[derive(Clone, Copy)]
pub struct Here {
    pub ground: f64,
    pub weather: f64,
    pub level: f64,
    pub danger: bool,
}

/// Who holds a place of a region, as an owner's number (ground.js holderAt; 0 nobody).
#[inline]
fn holder_at(ground: &mut Ground, lng: f64, lat: f64, region: i32) -> u32 {
    let hold = ground.hold_at(lng, lat, region);
    if hold < 0 {
        0
    } else if hold == 0 {
        ground.base_of(region as u16)
    } else {
        ground.names[hold as usize]
    }
}

/// How many kilometres a day a formation makes in a region today (march.js paceIn; -1 is a strait's crossing).
///   own    in the region it stands in: how far ahead of it the ground is its side's (own_ahead); -1 where not asked
///   about  whether the enemy is about it (wary), where that has been asked; else the region's mark (`here.danger`)
pub fn pace_in(era: &Era, rules: &Rules, ground: &mut Ground, owner: u32, fig: &Figures, at: [f64; 2], at_region: i32, region: i32, own: f64, about: Option<bool>, here: &Here) -> f64 {
    let base;
    // (By sea, as fast as the scenario's merchant shipping sails.)
    if region == SEA_LEG {
        return era.merchant;
    }
    if region == ICE_LEG {
        base = fig.march * era.ice_speed;
    } else if region < 0 {
        base = fig.advance;
    } else {
        // Whose the ground it goes over is: where it stands and just ahead of it, the ground itself says; in a region
        // farther along its way, the region's holder in the records.
        let friendly = if own >= 0.0 {
            own > 1.0
        } else {
            let holder = if region == at_region { holder_at(ground, at[0], at[1], region) } else { rules.holder[region as usize] };
            rules.together(owner, holder)
        };
        let danger = match about {
            Some(about) => about,
            None => here.danger,
        };
        if !friendly || danger {
            // No supply left: back and sideways, never forward onto the enemy's ground.
            if !friendly && fig.stock <= 0.0 && !fig.back && !fig.driven {
                return 0.0;
            }
            base = if danger { fig.advance } else { max(fig.advance, fig.march * era.unopposed) };
        } else if era.rail > 0.0 && here.level >= 1.0 && fig.advance > 0.0 && rules.together(owner, rules.holder[region as usize]) {
            base = era.rail;
        } else {
            base = fig.march;
        }
    }
    let forced = if fig.forced && base != era.rail { era.forced_pace } else { 1.0 };
    let ground_pace = if region >= 0 { here.ground } else { 1.0 };
    let weather = here.weather;
    let pace = base * fig.speed * (if fig.stride > 0.0 { fig.stride } else { 1.0 }) * forced * ground_pace * weather * fig.stock_factor * fig.legs * (if region >= 0 { fig.air_legs } else { 1.0 });
    // (Sent by the story to be somewhere by a date, it is hurried enough to be there.)
    if fig.driven { max(pace, fig.drive) } else { pace }
}

/// Whether the enemy stands in contact with a place (march.js inContactAt): of those near it (`candidates`: [lng, lat,
/// away (gone or broken), owner] each), one hostile to `owner` within `reach`.
pub fn in_contact<I: Iterator<Item = (f64, f64, bool, u32)>>(rules: &Rules, measure: &Measure, owner: u32, lng: f64, lat: f64, reach: f64, candidates: I) -> bool {
    for (x, y, away, other) in candidates {
        if away || !rules.hostile(owner, other) {
            continue;
        }
        if km_apart_at_least(lat, y, measure) <= reach && km_between(lng, lat, x, y, measure) <= reach {
            return true;
        }
    }
    false
}

/// Whether two stretches cross, each between two points of one patch (lines.js stretchesCross).
#[inline]
fn stretches_cross(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, dx: f64, dy: f64) -> bool {
    let side = |px: f64, py: f64, qx: f64, qy: f64, rx: f64, ry: f64| (qx - px) * (ry - py) - (qy - py) * (rx - px);
    let one = side(ax, ay, bx, by, cx, cy);
    let two = side(ax, ay, bx, by, dx, dy);
    let three = side(cx, cy, dx, dy, ax, ay);
    let four = side(cx, cy, dx, dy, bx, by);
    ((one > 0.0 && two < 0.0) || (one < 0.0 && two > 0.0)) && ((three > 0.0 && four < 0.0) || (three < 0.0 && four > 0.0))
}

/// A fortified line as the march reads it (works.js): whose, whether it stands today, its box, its points (xs unwrapped
/// along it), how far along it each is, and which of its stretches are open.
pub struct Works {
    pub owner: u32,
    pub standing: bool,
    pub west: f64,
    pub east: f64,
    pub south: f64,
    pub north: f64,
    pub count: f64,
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
    pub at: Vec<f64>,
    pub open: Vec<u8>,
}

/// The way a formation keeps: its places and the region of each leg, and where it lands from the sea (-1).
pub struct Route {
    pub points: Vec<[f64; 2]>,
    pub regions: Vec<i32>,
    pub landing: i32,
}

/// A crossing of frozen water (conditions.js iceOf), today's: its water, its two regions and shores, and its length.
#[derive(Clone, Copy)]
pub struct Ice {
    pub water: i32,
    pub a: i32,
    pub b: i32,
    pub from: [f64; 2],
    pub to: [f64; 2],
    pub km: f64,
}

// (A way planned: its places and legs' regions, where it lands (-1), the water it crosses the ice of (-1), and how far it
// is as a route weighs it.)
struct Planned {
    points: Vec<[f64; 2]>,
    regions: Vec<i32>,
    landing: i32,
    ice: i32,
    km: f64,
}

// A way over the ice is taken where it comes to less than this of the way round by land; of the crossings nearest by a
// first guess, so many are tried; a formation looks so many borders out for a harbour, and tries so many (march.js).
const ICE_SHORTER: f64 = 0.8;
const ICE_TRIED: usize = 2;
const HARBOUR_STEPS: usize = 8;
const HARBOURS_TRIED: usize = 5;

/// One formation's march today.
pub struct Order {
    pub at: usize,
    pub bits: u32,
    pub id: u32,
    pub goal: Option<[f64; 2]>,
    pub fig: Figures,
    pub wait: f64,
    pub then: Vec<[f64; 2]>,
    pub route: Option<Route>,
    pub leg: usize,
    pub route_goal: Option<[f64; 2]>,
    // ---- what the day did ----
    pub moved: f64,
    pub out_bits: u32,
    pub wall: (f64, f64),
    pub barred: (f64, f64),
    pub stuck: u8,
    pub passed: u32,
}

#[derive(Clone, Copy, PartialEq, Default)]
enum Phase {
    #[default]
    Start,
    Thawed,
    Stride,
    Planned,
    Loop,
    LoopPlanned,
    Embarking,
    SkyAsked,
    End,
    Done,
}

/// What the door is asked (`out`): [0] done; [1, at] a thaw; [3, at, lng, lat, region] whether it may sail; [4, region]
/// the day's sky there (what it does to a march). (`Plan`, a way to be found, is answered in the core: `plan`.)
enum Pending {
    Thaw,
    Plan,
    Embark,
    Sky,
}

/// What the march reads of the run and the map, borrowed for a call.
pub struct Reads<'a> {
    pub world: &'a mut World,
    pub ground: &'a mut Ground,
    pub rules: &'a Rules,
    pub sheet: Option<&'a mut Sheet>,
    pub measure: &'a Measure,
    pub seed: &'a [u16],
    pub ids: &'a [Vec<u16>],
    /// The day's lines: their two formations and the regions each passes near (Taking's), and whether they were drawn.
    pub link_a: &'a [i32],
    pub link_b: &'a [i32],
    pub link_offsets: &'a [i32],
    pub link_regions: &'a [i32],
    /// What each region's ground makes of a kilometre marched (the run's taking's weights: march.js groundPaceOf).
    pub weights: &'a [f64],
    pub links_drawn: bool,
    /// The formations filed by region, where nothing is filed by squares.
    pub by_offsets: &'a [i32],
    pub by_list: &'a [i32],
}

#[derive(Default)]
pub struct March {
    pub era: Era,
    pub day: f64,
    // ---- the run's formations, as they stand now: the run's store's own, lent for a call (lend) ----
    pub count: usize,
    pub lng: Vec<f64>,
    pub lat: Vec<f64>,
    pub region: Vec<i32>,
    pub owner: Vec<u32>,
    pub flags: Vec<u8>,
    // ---- by region ----
    pub pace: Vec<f64>,
    pub sky: Vec<f64>,
    pub level: Vec<f64>,
    /// Each owner's regions the enemy is about in (march.js run.danger), by owner: empty where it marks none.
    pub danger: Vec<Vec<u8>>,
    pub works: Vec<Works>,
    links_by: Vec<Vec<u32>>,
    // ---- the day's orders, and where the march stands ----
    pub orders: Vec<Order>,
    cursor: usize,
    phase: Phase,
    goal: [f64; 2],
    onward: usize,
    share: f64,
    leaving: bool,
    viewed: Vec<u32>,
    stamp: u32,
    sky_asked: usize,
    pub out: Vec<f64>,
    pub events: Vec<f64>,
    text: Vec<u16>,
    /// Today's crossings of frozen water (run.iceToday), or None where the run has no ice.
    pub ice: Option<Vec<Ice>>,
    /// The ways planned today, in order: [at, the places of its way it had passed, found, ice water, landing, points,
    /// then each point's lng, lat, then each leg's region] each.
    pub planned: Vec<f64>,
}

impl March {
    /// Room for so many regions (each column written in place by the door). The formations are the run's store's, lent
    /// for each call (`lend`).
    pub fn size(&mut self, regions: usize) {
        self.pace.resize(regions, 1.0);
        self.sky.resize(regions, 1.0);
        self.level.resize(regions, 0.0);
    }

    /// The run's store's columns of where each formation stands, whose it is and whether it is gone or broken, lent to
    /// the march for a call (swapped, never copied): lent again, they go back. The march moves the store's own.
    pub fn lend(&mut self, forces: &mut Forces) {
        self.count = forces.count;
        std::mem::swap(&mut self.lng, &mut forces.lng);
        std::mem::swap(&mut self.lat, &mut forces.lat);
        std::mem::swap(&mut self.region, &mut forces.region);
        std::mem::swap(&mut self.owner, &mut forces.owner);
        std::mem::swap(&mut self.flags, &mut forces.flags);
    }

    pub fn danger_clear(&mut self) {
        for row in &mut self.danger {
            row.clear();
        }
    }

    /// Each side's regions the enemy is about in (march.js markDanger), of the formations as the run's store holds them
    /// (forces.rs: written as the run filed them this morning): every formation not gone and on land marks its region and those its
    /// links lead to for each owner its own is hostile to (the rules' hostile rows: parties.js foesOf, by the keys the
    /// relations give). Kept for the day's march; an owner none marks has an empty row.
    pub fn mark_danger(&mut self, forces: &Forces, world: &World, rules: &Rules, regions: usize) {
        self.danger_clear();
        let owners = rules.owners;
        // (Each owner's foes found once, as the JavaScript asked foesOf once a country.)
        let mut foes: Vec<Option<Vec<usize>>> = vec![None; owners];
        for at in 0..forces.count {
            let region = forces.region[at];
            let owner = forces.owner[at] as usize;
            if forces.flags[at] & GONE != 0 || region < 0 || owner >= owners {
                continue;
            }
            let list = foes[owner].get_or_insert_with(|| (1..owners).filter(|&other| rules.hostile[owner * owners + other] == 1).collect());
            let here = region as usize;
            for &enemy in list.iter() {
                if self.danger.len() <= enemy {
                    self.danger.resize(enemy + 1, Vec::new());
                }
                let row = &mut self.danger[enemy];
                if row.len() != regions {
                    row.clear();
                    row.resize(regions, 0);
                }
                row[here] = 1;
                for &link in &world.links.of_region[here] {
                    row[world.links.across(link as usize, here as u32) as usize] = 1;
                }
            }
        }
    }

    /// The fortified lines: [count, then each (owner, standing, west, east, south, north, stretches, points, then each
    /// point's x, y and how far along it is, then each stretch's 1 where it is open)].
    pub fn set_works(&mut self, numbers: &[f64]) {
        self.works = works_of(numbers);
    }

    /// The day's orders, in the order of the run's list (march.js moveTroops): `header` the era's numbers and the day;
    /// `numbers` each order as Order::read reads it.
    pub fn begin(&mut self, header: &[f64], numbers: &[f64], r: &Reads) {
        self.era = Era::of(header);
        self.day = header[9];
        self.orders.clear();
        let mut k = 0;
        while k < numbers.len() {
            k = self.read_order(numbers, k);
        }
        // (The day's lines by the regions they pass near, in the order they were drawn: lines.js run.linksBy.)
        let regions = r.world.places.regions;
        self.links_by.clear();
        self.links_by.resize(regions, Vec::new());
        if r.links_drawn {
            for link in 0..r.link_a.len() {
                for k in r.link_offsets[link]..r.link_offsets[link + 1] {
                    let region = r.link_regions[k as usize] as usize;
                    if region < regions {
                        self.links_by[region].push(link as u32);
                    }
                }
            }
        }
        self.cursor = 0;
        self.phase = Phase::Start;
        self.events.clear();
        self.planned.clear();
        self.stamp = self.stamp.wrapping_add(1);
    }

    fn read_order(&mut self, n: &[f64], mut k: usize) -> usize {
        let bits = n[k + 1] as u32;
        let fig = Figures {
            march: n[k + 5],
            advance: n[k + 6],
            speed: n[k + 7],
            stride: f64::NAN,
            forced: bits & FORCED != 0,
            stock: n[k + 8],
            stock_factor: n[k + 9],
            legs: n[k + 10],
            air_legs: n[k + 11],
            driven: bits & DRIVEN != 0,
            drive: n[k + 12],
            back: bits & BACK != 0,
        };
        let mut order = Order {
            at: n[k] as usize,
            bits,
            id: n[k + 2] as u32,
            goal: if bits & HAS_GOAL != 0 { Some([n[k + 3], n[k + 4]]) } else { None },
            fig,
            wait: n[k + 13],
            then: Vec::new(),
            route: None,
            leg: 0,
            route_goal: None,
            moved: 0.0,
            out_bits: 0,
            wall: (-1.0, 0.0),
            barred: (-1.0, -1.0),
            stuck: STUCK_NONE,
            passed: 0,
        };
        let then = n[k + 14] as usize;
        k += 15;
        for _ in 0..then {
            order.then.push([n[k], n[k + 1]]);
            k += 2;
        }
        if bits & HAS_ROUTE != 0 {
            order.leg = n[k] as usize;
            order.route_goal = if bits & HAS_ROUTE_GOAL != 0 { Some([n[k + 1], n[k + 2]]) } else { None };
            let (route, next) = Self::read_route(n, k + 3);
            order.route = Some(route);
            order.out_bits |= LEG_SET;
            k = next;
        }
        self.orders.push(order);
        k
    }

    /// A way as numbers: [landing, points, then each point's lng and lat, then each leg's region].
    fn read_route(n: &[f64], mut k: usize) -> (Route, usize) {
        let landing = n[k] as i32;
        let count = n[k + 1] as usize;
        k += 2;
        let mut points = Vec::with_capacity(count);
        for _ in 0..count {
            points.push([n[k], n[k + 1]]);
            k += 2;
        }
        let mut regions = Vec::with_capacity(count.saturating_sub(1));
        for _ in 1..count {
            regions.push(n[k] as i32);
            k += 1;
        }
        (Route { points, regions, landing }, k)
    }

    /// The door's answer to what it was asked: a thaw ([gone, lng, lat]), or whether it sails ([0 it sails, 1 its ships
    /// are all carrying others, 2 it may not]).
    pub fn answer(&mut self, n: &[f64]) {
        self.events.clear();
        let c = self.cursor;
        match self.phase {
            Phase::Thawed => {
                let at = self.orders[c].at;
                if n[0] == 1.0 {
                    self.flags[at] |= GONE;
                }
                self.lng[at] = n[1];
                self.lat[at] = n[2];
                self.orders[c].route = None;
            }
            Phase::Embarking => {
                let order = &mut self.orders[c];
                if n[0] != 0.0 {
                    // (Refused: it waits at the quay, or with no ships at all, or the sea not its side's, it is stuck.)
                    order.leg -= 1;
                    if n[0] == 2.0 {
                        order.stuck = STUCK_DOOR;
                    }
                    self.phase = Phase::End;
                } else {
                    // Embarked: at sea it stands in no region.
                    let at = order.at;
                    self.events.extend_from_slice(&[SAID_EMBARKED, at as f64, self.region[at] as f64]);
                    self.region[at] = -1;
                    order.out_bits |= WORKS_LEFT;
                    self.phase = Phase::Loop;
                }
            }
            Phase::SkyAsked => {
                self.sky[self.sky_asked] = n[0];
                self.phase = Phase::Loop;
            }
            _ => {}
        }
    }

    /// Goes on with the day until the door must be asked something (true: `out` says what), or it is done (false:
    /// `out` is each order's result).
    pub fn go(&mut self, r: &mut Reads) -> bool {
        while self.cursor < self.orders.len() {
            if let Some(pending) = self.step(r) {
                // (A way is planned here, and the day goes on: march.js planRoute was.)
                if let Pending::Plan = pending {
                    self.plan(r);
                    continue;
                }
                self.ask(pending);
                return true;
            }
            self.cursor += 1;
            self.phase = Phase::Start;
        }
        self.results();
        false
    }

    fn ask(&mut self, pending: Pending) {
        let order = &self.orders[self.cursor];
        let at = order.at;
        self.out.clear();
        match pending {
            Pending::Thaw => self.out.extend_from_slice(&[1.0, at as f64]),
            Pending::Plan => {}
            Pending::Embark => self.out.extend_from_slice(&[3.0, at as f64, self.lng[at], self.lat[at], self.region[at] as f64]),
            Pending::Sky => self.out.extend_from_slice(&[4.0, self.sky_asked as f64]),
        }
    }

    /// [0, orders, then each (at, lng, lat, region, leg, moved, bits, wall line, wall stretch, barred link, barred
    /// holder, stuck, passed, stride)].
    fn results(&mut self) {
        self.out.clear();
        self.out.push(0.0);
        self.out.push(self.orders.len() as f64);
        for order in &self.orders {
            let at = order.at;
            let mut bits = order.out_bits;
            if order.route.is_none() {
                bits |= ROUTE_GONE;
            }
            self.out.extend_from_slice(&[at as f64, self.lng[at], self.lat[at], self.region[at] as f64, order.leg as f64, order.moved, bits as f64, order.wall.0, order.wall.1, order.barred.0, order.barred.1, order.stuck as f64, order.passed as f64, order.fig.stride]);
        }
    }

    fn step(&mut self, r: &mut Reads) -> Option<Pending> {
        loop {
            match self.phase {
                Phase::Start => {
                    // On frozen water that has thawed: the door gets it back to the shore it set out from.
                    if self.orders[self.cursor].bits & THAWS != 0 {
                        self.phase = Phase::Thawed;
                        return Some(Pending::Thaw);
                    }
                    self.phase = Phase::Stride;
                }
                Phase::Thawed => {
                    if self.flags[self.orders[self.cursor].at] & GONE != 0 {
                        self.phase = Phase::Done;
                    } else {
                        self.phase = Phase::Stride;
                    }
                }
                Phase::Stride => {
                    self.stride(r);
                    if let Some(pending) = self.set_out(r) {
                        return Some(pending);
                    }
                }
                Phase::Planned => {
                    if self.orders[self.cursor].route.is_none() {
                        self.orders[self.cursor].stuck = STUCK_NO_WAY;
                        self.phase = Phase::Done;
                    } else {
                        // (On an order's first day it sets off when it is ready: tasks.js.)
                        let wait = self.orders[self.cursor].wait;
                        self.share = if wait > 0.0 && wait < 1.0 { 1.0 - wait } else { 1.0 };
                        self.phase = Phase::Loop;
                    }
                }
                Phase::LoopPlanned => {
                    if self.orders[self.cursor].route.is_none() {
                        self.orders[self.cursor].stuck = STUCK_NO_WAY;
                        self.phase = Phase::End;
                    } else {
                        self.phase = Phase::Loop;
                    }
                }
                Phase::Loop => {
                    if let Some(pending) = self.march(r) {
                        return Some(pending);
                    }
                }
                Phase::Embarking => return Some(Pending::Embark),
                Phase::SkyAsked => return Some(Pending::Sky),
                Phase::End => {
                    self.end(r);
                    self.phase = Phase::Done;
                }
                Phase::Done => return None,
            }
        }
    }

    /// Its own pace today, by chance from the run's seed; and where its day began.
    fn stride(&mut self, r: &Reads) {
        let order = &mut self.orders[self.cursor];
        let text = &mut self.text;
        text.clear();
        text.extend_from_slice(r.seed);
        for unit in "|stride|".encode_utf16() {
            text.push(unit);
        }
        text.extend_from_slice(&r.ids[order.id as usize]);
        text.push(b'|' as u16);
        push_whole(text, self.day);
        order.fig.stride = 1.0 + STRIDE * (2.0 * draw_from(text) - 1.0);
        order.out_bits |= STRODE;
    }

    fn pass_on(&mut self) {
        let order = &mut self.orders[self.cursor];
        order.passed += 1;
        self.goal = order.then[self.onward];
        self.onward += 1;
    }

    /// Whether the side of its owner marks the enemy about in a region.
    #[inline]
    fn marked(&self, owner: u32, region: i32) -> bool {
        region >= 0 && self.danger.get(owner as usize).is_some_and(|row| row.get(region as usize) == Some(&1))
    }

    /// marchOne's beginning: where it makes for, whether it is there, in contact already, and the way.
    fn set_out(&mut self, r: &mut Reads) -> Option<Pending> {
        let c = self.cursor;
        let at = self.orders[c].at;
        let afloat = self.region[at] < 0;
        let Some(goal) = self.orders[c].goal else {
            self.phase = Phase::Done;
            return None;
        };
        self.goal = goal;
        self.onward = 0;
        let arrived = self.era.arrived;
        // Along a way of several places: each one got to is passed, and the next made for.
        while !afloat && self.onward < self.orders[c].then.len() && km_between(self.lng[at], self.lat[at], self.goal[0], self.goal[1], r.measure) <= arrived {
            self.pass_on();
        }
        if !afloat && km_between(self.lng[at], self.lat[at], self.goal[0], self.goal[1], r.measure) <= arrived {
            self.orders[c].route = None;
            self.phase = Phase::Done;
            return None;
        }
        self.leaving = self.orders[c].fig.back;
        let owner = self.owner[at];
        // In contact already: it stays where it is and fights, or stands off.
        if !afloat && !self.leaving && self.marked(owner, self.region[at]) && self.contact(r, at, self.lng[at], self.lat[at]) {
            let order = &mut self.orders[c];
            order.out_bits |= PINNED;
            // (Held before the stretch of a fortified line it was assaulting, it goes on assaulting it.)
            if order.bits & KEEPS_WALL != 0 {
                order.out_bits |= KEPT_WALL;
            }
            self.phase = Phase::Done;
            return None;
        }
        let order = &self.orders[c];
        let fresh = match (&order.route, order.route_goal) {
            (Some(_), Some(kept)) => km_between(kept[0], kept[1], self.goal[0], self.goal[1], r.measure) > SAME_GOAL_KM || !self.still_open(r, c),
            _ => true,
        };
        self.phase = Phase::Planned;
        if fresh {
            return Some(Pending::Plan);
        }
        None
    }

    /// Where the formation at the cursor may stand (the rules' may_stand; outside the map, anywhere).
    fn may_stand_at(&self, r: &Reads, c: usize, region: i32) -> bool {
        let order = &self.orders[c];
        region < 0 || r.rules.may_stand(self.owner[order.at], order.fig.back, order.bits & TRESPASS != 0, region as usize)
    }

    /// The way overland for the formation at the cursor (march.js overland): the core's routes kept with the map, through
    /// the regions it may stand on, each weighed by what its ground makes of a kilometre (`weights`).
    fn overland(&self, r: &mut Reads, c: usize, from: [f64; 2], start: i32, to: [f64; 2], goal: i32) -> Option<crate::route::Route> {
        let order = &self.orders[c];
        let enter = crate::route::Enter::Stands(self.owner[order.at], order.fig.back, order.bits & TRESPASS != 0);
        let mut ask = crate::route::Ask::new(r.world, Some(r.rules), enter, Some(r.weights), true, r.measure);
        crate::route::route_kept(&mut ask, from, start, to, goal)
    }

    /// The regions with a harbour that can be got to overland from one, the nearest first (itself first of all)
    /// (march.js harbourRegions).
    fn harbour_regions(&self, r: &Reads, c: usize, start: i32) -> Vec<i32> {
        let mut found = Vec::new();
        let mut seen: crate::fast::HashSet<i32> = crate::fast::HashSet::default();
        seen.insert(start);
        let mut edge = vec![start];
        let mut step = 0;
        while step <= HARBOUR_STEPS && !edge.is_empty() && found.len() < HARBOURS_TRIED {
            let mut next = Vec::new();
            for region in &edge {
                if r.world.sea.by_region.get(*region as usize).is_some_and(|nodes| !nodes.is_empty()) {
                    found.push(*region);
                }
                for link in &r.world.links.of_region[*region as usize] {
                    let other = r.world.links.across(*link as usize, *region as u32) as i32;
                    if seen.contains(&other) || !self.may_stand_at(r, c, other) {
                        continue;
                    }
                    seen.insert(other);
                    next.push(other);
                }
            }
            next.sort_unstable();
            edge = next;
            step += 1;
        }
        found.truncate(HARBOURS_TRIED);
        found
    }

    /// A way that crosses frozen water: overland to a shore, over the ice to another, and overland on (march.js byIce).
    fn by_ice(&self, r: &mut Reads, c: usize, goal: [f64; 2], land: Option<&crate::route::Route>) -> Option<Planned> {
        let crossings = self.ice.as_deref().unwrap_or(&[]);
        if crossings.is_empty() {
            return None;
        }
        let at = self.orders[c].at;
        let (lng, lat, region) = (self.lng[at], self.lat[at], self.region[at]);
        let measure = r.measure;
        let speed = self.era.ice_speed;
        let mut ends: Vec<(Ice, [f64; 2], [f64; 2], i32, i32, f64)> = Vec::new();
        for crossing in crossings {
            for (from, to, start, end) in [(crossing.from, crossing.to, crossing.a, crossing.b), (crossing.to, crossing.from, crossing.b, crossing.a)] {
                let guess = km_between(lng, lat, from[0], from[1], measure) + crossing.km / speed + km_between(to[0], to[1], goal[0], goal[1], measure);
                if land.is_some_and(|land| guess >= land.km * ICE_SHORTER) {
                    continue;
                }
                ends.push((*crossing, from, to, start, end, guess));
            }
        }
        ends.sort_by(|one, other| (one.5 - other.5).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal).then(one.0.a.cmp(&other.0.a)).then(one.0.b.cmp(&other.0.b)));
        let mut best: Option<Planned> = None;
        for (crossing, from, to, start, end, _) in ends.into_iter().take(ICE_TRIED) {
            if !self.may_stand_at(r, c, end) {
                continue;
            }
            let first = if start == region && km_between(lng, lat, from[0], from[1], measure) <= self.era.arrived {
                Some(crate::route::Route { points: vec![[lng, lat]], regions: Vec::new(), km: 0.0 })
            } else {
                self.overland(r, c, [lng, lat], region, from, start)
            };
            let Some(first) = first else { continue };
            let Some(then) = self.overland(r, c, to, end, goal, -1) else { continue };
            let km = first.km + crossing.km / speed + then.km;
            if land.is_some_and(|land| km >= land.km * ICE_SHORTER) || best.as_ref().is_some_and(|best| km >= best.km) {
                continue;
            }
            let mut points = vec![[lng, lat]];
            let mut regions = Vec::new();
            for leg in 0..first.regions.len() {
                points.push(first.points[leg + 1]);
                regions.push(first.regions[leg]);
            }
            points.push(to);
            regions.push(ICE_LEG);
            for leg in 0..then.regions.len() {
                points.push(then.points[leg + 1]);
                regions.push(then.regions[leg]);
            }
            best = Some(Planned { points, regions, landing: -1, ice: crossing.water, km });
        }
        best
    }

    /// A way that goes by sea: overland to a harbour, from coast to coast, and overland on from where it lands; one
    /// already at sea sails from where it is, by the nearest harbour it has open water to (march.js bySea).
    fn by_sea(&self, r: &mut Reads, c: usize, goal: [f64; 2], afloat: bool) -> Option<Planned> {
        let at = self.orders[c].at;
        let (lng, lat, region) = (self.lng[at], self.lat[at], self.region[at]);
        let goal_region = r.world.places.region_at(goal[0], goal[1]);
        if goal_region < 0 {
            return None;
        }
        let landings: Vec<i32> = self.harbour_regions(r, c, goal_region).into_iter().filter(|landing| self.may_stand_at(r, c, *landing)).collect();
        let first = if afloat {
            let crate::bintree::World { places, links, coasts, sea, .. } = &mut *r.world;
            let mut ask = crate::sea::Ask { places, links, coasts, measure: r.measure };
            let at = sea.nearest_harbour(&mut ask, lng, lat, None);
            if at < 0 {
                return None;
            }
            Some(sea.nodes[at as usize])
        } else {
            None
        };
        let ports = match first {
            Some(node) => vec![node.region],
            None => self.harbour_regions(r, c, region),
        };
        for port in &ports {
            for landing in &landings {
                let mut points = vec![[lng, lat]];
                let mut regions: Vec<i32> = Vec::new();
                let sail = |points: &mut Vec<[f64; 2]>, regions: &mut Vec<i32>, place: [f64; 2]| {
                    let last = points[points.len() - 1];
                    if last[0] == place[0] && last[1] == place[1] {
                        return;
                    }
                    points.push(place);
                    regions.push(SEA_LEG);
                };
                if let Some(node) = first {
                    sail(&mut points, &mut regions, [node.lng, node.lat]);
                }
                if port != landing {
                    let way = {
                        let crate::bintree::World { places, links, coasts, sea, .. } = &mut *r.world;
                        let mut ask = crate::sea::Ask { places, links, coasts, measure: r.measure };
                        sea.sea_way(&mut ask, *port, *landing, Some([lng, lat]), Some(goal), None, None)
                    };
                    let Some(way) = way else { continue };
                    if afloat {
                        sail(&mut points, &mut regions, way.points[0]);
                    } else {
                        let quay = way.points[0];
                        let Some(ashore) = self.overland(r, c, [lng, lat], region, quay, *port) else { continue };
                        for leg in 0..ashore.regions.len() {
                            points.push(ashore.points[leg + 1]);
                            regions.push(ashore.regions[leg]);
                        }
                    }
                    for leg in 1..way.points.len() {
                        sail(&mut points, &mut regions, way.points[leg]);
                    }
                } else if !afloat {
                    continue;
                }
                if regions.is_empty() {
                    continue;
                }
                let beach = points[points.len() - 1];
                match self.overland(r, c, beach, *landing, goal, -1) {
                    Some(inland) => {
                        for leg in 0..inland.regions.len() {
                            points.push(inland.points[leg + 1]);
                            regions.push(inland.regions[leg]);
                        }
                    }
                    // (Where it cannot get on from the beach it has at least landed.)
                    None => {
                        points.push(beach);
                        regions.push(*landing);
                    }
                }
                return Some(Planned { points, regions, landing: *landing, ice: -1, km: f64::NAN });
            }
        }
        None
    }

    /// A way planned for the formation at the cursor to the goal it makes for (march.js planRoute): overland; in a
    /// winter that freezes the water, over the ice where that is much the shorter way; else by sea. Kept as its way, and
    /// handed back with what it had passed (`planned`).
    fn plan(&mut self, r: &mut Reads) {
        let c = self.cursor;
        let at = self.orders[c].at;
        let goal = self.goal;
        let afloat = self.region[at] < 0;
        let land = if afloat { None } else { self.overland(r, c, [self.lng[at], self.lat[at]], self.region[at], goal, -1) };
        let iced = if afloat || self.ice.is_none() { None } else { self.by_ice(r, c, goal, land.as_ref()) };
        let planned = match iced {
            Some(iced) => Some(iced),
            None => match land {
                Some(land) => Some(Planned { points: land.points, regions: land.regions, landing: -1, ice: -1, km: land.km }),
                None => self.by_sea(r, c, goal, afloat),
            },
        };
        self.planned.extend_from_slice(&[at as f64, self.onward as f64, planned.is_some() as u8 as f64]);
        match &planned {
            None => self.planned.extend_from_slice(&[-1.0, -1.0, 0.0]),
            Some(way) => {
                self.planned.extend_from_slice(&[way.ice as f64, way.landing as f64, way.points.len() as f64]);
                for point in &way.points {
                    self.planned.extend_from_slice(point);
                }
                self.planned.extend(way.regions.iter().map(|region| *region as f64));
            }
        }
        let order = &mut self.orders[c];
        order.route = planned.map(|way| Route { points: way.points, regions: way.regions, landing: way.landing });
        order.leg = 0;
        order.route_goal = Some(goal);
        order.out_bits |= LEG_SET | ROUTE_PLANNED;
    }

    /// Whether the way it kept is still open to it: every region ahead of it on the way one it may go onto today.
    fn still_open(&self, r: &Reads, c: usize) -> bool {
        let order = &self.orders[c];
        let route = order.route.as_ref().unwrap();
        let at = order.at;
        for leg in order.leg..route.regions.len() {
            let region = route.regions[leg];
            if region >= 0 && region != self.region[at] && !r.rules.may_stand(self.owner[at], order.fig.back, order.bits & TRESPASS != 0, region as usize) {
                return false;
            }
        }
        true
    }

    /// The sheet's view of an owner's enemies (the rules' hostile row), made sure of once a day.
    fn view(&mut self, sheet: &mut Sheet, rules: &Rules, owner: u32) -> u32 {
        let view = VIEW_OF_SIDE | owner;
        let at = owner as usize;
        if self.viewed.len() <= at {
            self.viewed.resize(at + 1, 0);
        }
        if self.viewed[at] != self.stamp {
            let row = if at < rules.owners { &rules.hostile[at * rules.owners..(at + 1) * rules.owners] } else { &[][..] };
            if sheet.view_table(view) != Some(row) {
                sheet.set_view(view, row);
            }
            self.viewed[at] = self.stamp;
        }
        view
    }

    /// Whether the enemy stands in contact with a place (inContactAt): those of his filed near it, as they stand now.
    fn contact(&mut self, r: &mut Reads, at: usize, lng: f64, lat: f64) -> bool {
        let reach = self.era.contact;
        let owner = self.owner[at];
        let rules = r.rules;
        if let Some(sheet) = r.sheet.as_deref_mut() {
            let view = self.view(sheet, rules, owner);
            let count = sheet.near_where(lng, lat, reach, view);
            let candidates = sheet.out[..count].iter().map(|id| {
                let id = *id as usize;
                (self.lng[id], self.lat[id], self.flags[id] & (GONE | OUT) != 0, self.owner[id])
            });
            return in_contact(rules, r.measure, owner, lng, lat, reach, candidates);
        }
        let mut regions = Vec::new();
        r.world.places.regions_near(lng, lat, reach, &mut regions);
        let mut found = Vec::new();
        for region in regions {
            let region = region as usize;
            if region + 1 < r.by_offsets.len() {
                for k in r.by_offsets[region]..r.by_offsets[region + 1] {
                    found.push(r.by_list[k as usize] as usize);
                }
            }
        }
        let candidates = found.iter().map(|id| (self.lng[*id], self.lat[*id], self.flags[*id] & (GONE | OUT) != 0, self.owner[*id]));
        in_contact(rules, r.measure, owner, lng, lat, reach, candidates)
    }

    /// Whether the enemy is about a formation where it stands (wary): one of his within WARY_KM. Where nothing is filed
    /// by squares, the region's mark says.
    fn wary(&mut self, r: &mut Reads, at: usize) -> bool {
        let Some(sheet) = r.sheet.as_deref_mut() else {
            return true;
        };
        let reach = self.era.wary;
        let owner = self.owner[at];
        let (lng, lat) = (self.lng[at], self.lat[at]);
        let view = self.view(sheet, r.rules, owner);
        let count = sheet.near_where(lng, lat, reach, view);
        for k in 0..count {
            let id = sheet.out[k] as usize;
            if self.flags[id] & GONE == 0 && r.rules.hostile(owner, self.owner[id]) && km_between(lng, lat, self.lng[id], self.lat[id], r.measure) <= reach {
                return true;
            }
        }
        false
    }

    /// How far ahead of a formation, along its way to a place in the region it is in, the ground is its own side's
    /// (ownAhead): 0 where it stands on ground that is not, Infinity where nothing of the region has been taken and the
    /// region is its side's.
    fn own_ahead(&mut self, r: &mut Reads, at: usize, region: i32, end: [f64; 2], most: f64) -> f64 {
        let owner = self.owner[at];
        let (lng, lat) = (self.lng[at], self.lat[at]);
        if !r.rules.together(owner, holder_at(r.ground, lng, lat, region)) {
            return 0.0;
        }
        if !r.ground.has(r.world, region as u16) {
            return f64::INFINITY;
        }
        let left = km_between(lng, lat, end[0], end[1], r.measure);
        let far = min(left, most);
        let mut km = 0.0;
        while km < far {
            let next = min(far, km + AHEAD_STEP_KM);
            let [x, y] = point_between(lng, lat, end[0], end[1], if left > 0.0 { next / left } else { 1.0 }, r.measure);
            if !r.rules.together(owner, holder_at(r.ground, x, y, region)) {
                break;
            }
            km = next;
        }
        km
    }

    /// The enemy's line a formation would cross going from one place to another (lines.js lineAcross): the link, and the
    /// one of its two formations it would meet (the nearer that is its enemy).
    fn line_across(&self, r: &Reads, at: usize, from: [f64; 2], to: [f64; 2]) -> Option<(usize, usize)> {
        let region = self.region[at];
        if !r.links_drawn || region < 0 || self.links_by.get(region as usize).is_none_or(|links| links.is_empty()) {
            return None;
        }
        let owner = self.owner[at];
        let foe = |other: u32| r.rules.hostile(owner, other);
        let measure = r.measure;
        let [tx, ty] = local_km(to[0], to[1], from[0], from[1], measure);
        let mut best = None;
        let mut least = f64::INFINITY;
        for link in &self.links_by[region as usize] {
            let link = *link as usize;
            let a = r.link_a[link] as usize;
            let b = r.link_b[link] as usize;
            // (Of the lines near, only those the enemy holds at an end.)
            if !foe(self.owner[a]) && !foe(self.owner[b]) {
                continue;
            }
            if self.flags[a] & (GONE | OUT) != 0 || self.flags[b] & (GONE | OUT) != 0 {
                continue;
            }
            let [ax, ay] = local_km(self.lng[a], self.lat[a], from[0], from[1], measure);
            let [bx, by] = local_km(self.lng[b], self.lat[b], from[0], from[1], measure);
            if !stretches_cross(0.0, 0.0, tx, ty, ax, ay, bx, by) {
                continue;
            }
            let km = km_from_stretch(0.0, 0.0, ax, ay, bx, by);
            if km >= least {
                continue;
            }
            let foe_a = foe(self.owner[a]);
            let foe_b = foe(self.owner[b]);
            if !foe_a && !foe_b {
                continue;
            }
            least = km;
            let nearer_a = ax * ax + ay * ay <= bx * bx + by * by;
            best = Some((link, if foe_a && (nearer_a || !foe_b) { a } else { b }));
        }
        best
    }

    /// The first standing stretch of an enemy's fortified line a march from one place to another crosses.
    fn barrier_between(&self, rules: &Rules, measure: &Measure, owner: u32, from: [f64; 2], to: [f64; 2]) -> Option<(usize, f64)> {
        barrier_between(&self.works, self.era.stretch_km, rules, measure, owner, from, to)
    }

    /// What paceIn reads of a region, from the day's tables.
    fn here(&self, owner: u32, region: i32, at_region: i32) -> Here {
        if region >= 0 {
            let at = region as usize;
            Here { ground: self.pace[at], weather: self.sky[at], level: self.level[at], danger: self.marked(owner, region) }
        } else {
            // (Over the sea the fleets' weather; over a strait or the ice, where it is.)
            let weather = if region == SEA_LEG || at_region < 0 { 1.0 } else { self.sky[at_region as usize] };
            Here { ground: 1.0, weather, level: 0.0, danger: false }
        }
    }

    /// The march along its way, as far as its day takes it.
    fn march(&mut self, r: &mut Reads) -> Option<Pending> {
        let c = self.cursor;
        let at = self.orders[c].at;
        let owner = self.owner[at];
        let measure = r.measure;
        let step = self.era.contact / 2.0;
        while self.share > 1e-6 {
            let leg = self.orders[c].leg;
            let (count, region, end) = {
                let route = self.orders[c].route.as_ref().unwrap();
                let count = route.points.len();
                if leg + 1 >= count { (count, 0, [0.0, 0.0]) } else { (count, route.regions[leg], route.points[leg + 1]) }
            };
            if leg + 1 >= count {
                // Got to the place it made for: on along the way, where there is more of it.
                if self.onward >= self.orders[c].then.len() {
                    break;
                }
                self.pass_on();
                self.phase = Phase::LoopPlanned;
                return Some(Pending::Plan);
            }
            // (The day's sky where it goes, asked of the door the first time a region's is wanted: nothing of this leg has
            // been done yet, and it is gone through again with it.)
            let weather_of = if region >= 0 { region } else if region == SEA_LEG { -1 } else { self.region[at] };
            if weather_of >= 0 && self.sky[weather_of as usize].is_nan() {
                self.sky_asked = weather_of as usize;
                self.phase = Phase::SkyAsked;
                return Some(Pending::Sky);
            }
            let left = km_between(self.lng[at], self.lat[at], end[0], end[1], measure);
            // On ground its side holds it goes at the road's pace, as far as that ground reaches ahead of it; past its
            // edge, at an advance's.
            let own = if region >= 0 && region == self.region[at] { self.own_ahead(r, at, region, end, left) } else { -1.0 };
            // (Where the enemy is about the region, whether he is about it: wary.)
            let marked = self.marked(owner, region);
            let about = if marked { self.wary(r, at) } else { false };
            if about {
                self.orders[c].out_bits |= WARY;
            }
            let here = self.here(owner, region, self.region[at]);
            let fig = self.orders[c].fig;
            let pace = pace_in(&self.era, r.rules, r.ground, owner, &fig, [self.lng[at], self.lat[at]], self.region[at], region, own, if marked { Some(about) } else { None }, &here);
            if !(pace > 0.0) {
                // (With what it carries spent it goes no further onto the enemy's ground. Where nothing reaches it, it is
                // stuck.)
                let order = &mut self.orders[c];
                if region >= 0 && fig.stock <= 0.0 && order.bits & FED == 0 {
                    order.stuck = STUCK_NO_SUPPLY;
                }
                break;
            }
            let reach = min(min(min(left, pace * self.share), if own > 1.0 { own } else { f64::INFINITY }), if marked && !about { self.era.wary - self.era.contact } else { f64::INFINITY });
            let watch = about && !self.leaving;
            // Watching for the enemy it goes a little at a time; with nobody about, and at sea, the day's stretch in one.
            let pieces = if region != SEA_LEG && (watch || !self.works.is_empty()) { max(1.0, ceil(reach / step)) } else { 1.0 };
            let mut gone = 0.0;
            let mut halted = false;
            let mut piece = 1.0;
            while piece <= pieces {
                let up_to = (reach * piece) / pieces;
                let next = if left > 0.0 { point_between(self.lng[at], self.lat[at], end[0], end[1], min(1.0, (up_to - gone) / (left - gone)), measure) } else { end };
                if !self.works.is_empty() && region != SEA_LEG {
                    if let Some((line, stretch)) = self.barrier_between(r.rules, measure, owner, [self.lng[at], self.lat[at]], next) {
                        let order = &mut self.orders[c];
                        order.out_bits |= WALL;
                        order.wall = (line as f64, stretch);
                        halted = true;
                        break;
                    }
                }
                // The enemy's line across its way: it halts before it, in contact with the nearer of the two that hold it.
                if watch {
                    if let Some((link, holder)) = self.line_across(r, at, [self.lng[at], self.lat[at]], next) {
                        let order = &mut self.orders[c];
                        order.out_bits |= BARRED | PINNED;
                        order.barred = (link as f64, holder as f64);
                        halted = true;
                        break;
                    }
                }
                self.lng[at] = next[0];
                self.lat[at] = next[1];
                gone = up_to;
                if watch && self.contact(r, at, self.lng[at], self.lat[at]) {
                    self.orders[c].out_bits |= PINNED;
                    halted = true;
                    break;
                }
                piece += 1.0;
            }
            self.orders[c].moved += gone;
            self.share -= gone / pace;
            if halted {
                break;
            }
            if gone >= left - 1e-9 {
                let order = &mut self.orders[c];
                order.leg += 1;
                let route = order.route.as_ref().unwrap();
                let into = if order.leg < route.regions.len() { route.regions[order.leg] } else if region == SEA_LEG { route.landing } else { self.region[at] };
                if into == SEA_LEG {
                    // At the quay it sails only where its country has the ships to carry it: the door says.
                    if self.region[at] >= 0 {
                        self.phase = Phase::Embarking;
                        return Some(Pending::Embark);
                    }
                    order.out_bits |= WORKS_LEFT;
                } else {
                    let entered = if into >= 0 { into } else { r.world.places.region_at(self.lng[at], self.lat[at]) };
                    if entered >= 0 && self.region[at] < 0 {
                        self.events.extend_from_slice(&[SAID_LANDED, at as f64, entered as f64]);
                    }
                    if entered >= 0 && entered != self.region[at] {
                        self.events.extend_from_slice(&[SAID_ENTERED, at as f64, entered as f64]);
                    }
                    if entered >= 0 {
                        self.region[at] = entered;
                    }
                }
            }
        }
        self.phase = Phase::End;
        None
    }

    /// The day's end of its march: a way gone to its end let go, and one halted on the very border of the region it is
    /// counted in stood a few metres inside it (on the line itself the map may find it in the region across it).
    fn end(&mut self, r: &mut Reads) {
        let c = self.cursor;
        let order = &mut self.orders[c];
        let at = order.at;
        if order.route.as_ref().is_none_or(|route| order.leg + 1 >= route.points.len()) {
            order.route = None;
        }
        let on_ice = order.route.as_ref().is_some_and(|route| route.regions.get(order.leg) == Some(&ICE_LEG));
        let region = self.region[at];
        if region >= 0 && !on_ice && r.world.places.region_at(self.lng[at], self.lat[at]) != region {
            let inside = r.world.regions.facts[region as usize].at;
            let km = km_between(self.lng[at], self.lat[at], inside[0], inside[1], r.measure);
            let [lng, lat] = point_between(self.lng[at], self.lat[at], inside[0], inside[1], if km > 0.0 { min(1.0, BORDER_STEP_KM / km) } else { 0.0 }, r.measure);
            if r.world.places.region_at(lng, lat) == region {
                self.lng[at] = lng;
                self.lat[at] = lat;
            }
        }
    }
}

/// Fortified lines from their numbers: [count, then each (owner, standing, west, east, south, north, stretches, points,
/// then each point's x, y and how far along it is, then each stretch's 1 where it is open)].
pub fn works_of(numbers: &[f64]) -> Vec<Works> {
    let mut works = Vec::new();
    let mut k = 1;
    for _ in 0..numbers.first().copied().unwrap_or(0.0) as usize {
        let stretches = numbers[k + 6] as usize;
        let points = numbers[k + 7] as usize;
        let mut line = Works { owner: numbers[k] as u32, standing: numbers[k + 1] == 1.0, west: numbers[k + 2], east: numbers[k + 3], south: numbers[k + 4], north: numbers[k + 5], count: stretches as f64, xs: Vec::with_capacity(points), ys: Vec::with_capacity(points), at: Vec::with_capacity(points), open: Vec::with_capacity(stretches) };
        k += 8;
        for _ in 0..points {
            line.xs.push(numbers[k]);
            line.ys.push(numbers[k + 1]);
            line.at.push(numbers[k + 2]);
            k += 3;
        }
        for _ in 0..stretches {
            line.open.push(numbers[k] as u8);
            k += 1;
        }
        works.push(line);
    }
    works
}

/// The first standing stretch of a fortified line of `owner`'s enemy that a march from one place to another crosses
/// (works.js barrierBetween): the line and the stretch.
pub fn barrier_between(works: &[Works], stretch_km: f64, rules: &Rules, measure: &Measure, owner: u32, from: [f64; 2], to: [f64; 2]) -> Option<(usize, f64)> {
    let mut found: Option<(usize, f64, f64)> = None;
    let ax = from[0];
    let bx = if measure.flat { to[0] } else { unwrap_lng(to[0], ax) };
    let ay = from[1];
    let by = to[1];
    for (index, line) in works.iter().enumerate() {
        if !(line.standing && rules.hostile(owner, line.owner)) {
            continue;
        }
        let shift = if measure.flat { 0.0 } else { round((ax - (line.west + line.east) / 2.0) / 360.0) * 360.0 };
        if max(ax, bx) < line.west + shift || min(ax, bx) > line.east + shift || max(ay, by) < line.south || min(ay, by) > line.north {
            continue;
        }
        let mut leg = 0;
        while leg + 1 < line.xs.len() {
            let cx = line.xs[leg] + shift;
            let cy = line.ys[leg];
            let dx = line.xs[leg + 1] + shift;
            let dy = line.ys[leg + 1];
            let across = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
            if across != 0.0 {
                let t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / across;
                let u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / across;
                if !(t < 0.0 || t > 1.0 || u < 0.0 || u > 1.0) {
                    let stretch = max(0.0, min(line.count - 1.0, floor((line.at[leg] + (line.at[leg + 1] - line.at[leg]) * u) / stretch_km)));
                    if line.open[stretch as usize] == 0 && found.is_none_or(|(_, _, share)| t < share) {
                        found = Some((index, stretch, t));
                    }
                }
            }
            leg += 1;
        }
    }
    found.map(|(line, stretch, _)| (line, stretch))
}

/// A whole number as JavaScript writes it.
fn push_whole(text: &mut Vec<u16>, value: f64) {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stretches_cross_as_lines_js() {
        assert!(stretches_cross(0.0, 0.0, 2.0, 2.0, 0.0, 2.0, 2.0, 0.0));
        assert!(!stretches_cross(0.0, 0.0, 1.0, 1.0, 2.0, 0.0, 3.0, 1.0));
        // (Touching at an end is not crossing.)
        assert!(!stretches_cross(0.0, 0.0, 1.0, 0.0, 1.0, -1.0, 1.0, 1.0));
    }

    #[test]
    fn whole_numbers_as_javascript_writes_them() {
        let mut text = Vec::new();
        push_whole(&mut text, 0.0);
        text.push(b' ' as u16);
        push_whole(&mut text, 1207.0);
        assert_eq!(String::from_utf16(&text).unwrap(), "0 1207");
    }
}
