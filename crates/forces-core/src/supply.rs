/*! Open Historia — forces core: what reaches each formation of supply, and the roads under the enemy's guns © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of what supply.js feedOf was (what reaches one formation today, carted out from the nearest laid ground or railhead
// crossing by crossing over ground its side holds) and underGuns (whether a place is within reach of ground its
// enemies hold, where they have troops about), with what they read: who holds a place of a region (ground.js
// holderAt), the held places nearest a formation (as ground.js nearestHeld found them), the straight way over held
// ground (supply.js heldWay), the pieces of held ground carts go along (held.rs). Their JavaScript is gone: supply.js
// is the door.
//
// The door (supply.js) tells, before it asks:
//   the map's links            once a map (worlds.js linkFacts): each region's links in order, each link's two regions,
//                              whether it is crossed at places along it, its gap, its two ends and its places
//   the era's numbers          the corridor's reach and cost, how far carts go, how far forward, what a line delivers
//   the run's formations       of those it files by place (run.nearby: its core sheet), where each now stands and
//                              whether it is gone; or, where the map is measured its own way, the regions each side has
//                              the enemy about in (march.js markDanger)
//   a morning's supply         the levels of the lines, and the ways each region's troops went (ground.js waysChanged);
//                              the nets and the railheads are made here (nets.rs), where the feed reads them
// and the rules' rows: who is hostile to whom (underGuns), whose ground feeds whom (feedOf).
//
// What lies under the enemy's guns is kept for the day by side and place (the day it was first asked: a place asked
// of in the morning and again in the evening is as the morning found it), as supply.js kept it: run.guns.
//
// Sum for sum as supply.js: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::globe::{home_lng, km_between, offset_by, Measure};
use crate::ground::Ground;
use crate::held::Held;
use crate::nets::{Holds, Net, Nets};
use crate::num::{ceil, max, min, sqrt};
use crate::rules::Rules;
use crate::sheet::Sheet;

// How many borders out a formation's carts look for laid ground.
const HAUL_STEPS_MOST: usize = 6;
// Whether the straight way between two places lies on held ground: asked at no more than so many places along it.
const LOOKS_MOST: f64 = 16.0;
// The places round a place looked at for the enemy's ground: eight ways at the corridor's reach.
const SQRT_HALF: f64 = 0.7071067811865476;
const GUN_RING: [[f64; 2]; 8] = [[1.0, 0.0], [SQRT_HALF, SQRT_HALF], [0.0, 1.0], [-SQRT_HALF, SQRT_HALF], [-1.0, 0.0], [-SQRT_HALF, -SQRT_HALF], [0.0, -1.0], [SQRT_HALF, -SQRT_HALF]];
// A sheet's view of a side's enemies, as the core asks it (the door's own views are numbered from 1).
pub const VIEW_OF_SIDE: u32 = 0x8000_0000;

/// The map's links, as supply reads them (worlds.js linkFacts).
#[derive(Default)]
pub struct Links {
    pub a: Vec<u32>,
    pub b: Vec<u32>,
    /// Whether it is crossed at places along it (a land border with places: supply.js crossingsOf), whether it is a land
    /// border at all, and whether a strait.
    pub crossed: Vec<bool>,
    pub land: Vec<bool>,
    pub strait: Vec<bool>,
    pub gap: Vec<f64>,
    pub from: Vec<[f64; 2]>,
    pub to: Vec<[f64; 2]>,
    pub places: Vec<Vec<[f64; 2]>>,
    /// Each region's links, in order.
    pub of_region: Vec<Vec<u32>>,
    /// Each link's length in kilometres (a land border's: atlas.js link.km), and by region whether it has a coast
    /// (atlas.js region.coast): what the commander's reading reads (planner.rs).
    pub km: Vec<f64>,
    pub coastal: Vec<bool>,
}

impl Links {
    /// The region across a link from one of its two (atlas.js acrossLink).
    #[inline]
    pub fn across(&self, link: usize, region: u32) -> u32 {
        if self.a[link] == region { self.b[link] } else { self.a[link] }
    }
    /// A link's place on the side of one of its two regions (atlas.js linkPlace).
    #[inline]
    pub fn place(&self, link: usize, region: u32) -> [f64; 2] {
        if self.a[link] == region { self.from[link] } else { self.to[link] }
    }
}

impl World {
    /// The map's links (worlds.js linkFacts): [regions, then each region's (links, then their numbers), links, then
    /// each link's (a, b, kind (1 crossed at places, plus 2 a land border, plus 4 a strait), gap, from lng, lat, to lng,
    /// lat, places, then each place's lng, lat), then each link's km, then each region's coast (1 where it has one)].
    pub fn tell_links(&mut self, numbers: &[f64]) {
        let mut links = Links::default();
        let regions = numbers[0] as usize;
        let mut at = 1;
        for _ in 0..regions {
            let count = numbers[at] as usize;
            links.of_region.push(numbers[at + 1..at + 1 + count].iter().map(|link| *link as u32).collect());
            at += 1 + count;
        }
        let count = numbers[at] as usize;
        at += 1;
        for _ in 0..count {
            links.a.push(numbers[at] as u32);
            links.b.push(numbers[at + 1] as u32);
            let kind = numbers[at + 2] as u32;
            links.crossed.push(kind & 1 == 1);
            links.land.push(kind & 2 == 2);
            links.strait.push(kind & 4 == 4);
            links.gap.push(numbers[at + 3]);
            links.from.push([numbers[at + 4], numbers[at + 5]]);
            links.to.push([numbers[at + 6], numbers[at + 7]]);
            let places = numbers[at + 8] as usize;
            at += 9;
            links.places.push((0..places).map(|k| [numbers[at + k * 2], numbers[at + k * 2 + 1]]).collect());
            at += places * 2;
        }
        // (Then each link's kilometres, and each region's coast or none.)
        links.km = numbers[at..at + count].to_vec();
        at += count;
        links.coastal = numbers[at..at + regions].iter().map(|coast| *coast == 1.0).collect();
        self.links = links;
    }
}

/// The era's numbers, and whether the run is a copy of the war trying a plan (constants.js).
#[derive(Default, Clone, Copy)]
pub struct Era {
    pub corridor_km: f64,
    pub troops_km: f64,
    pub cost: f64,
    pub haul_km: f64,
    pub forward_km: f64,
    pub full_km: f64,
    pub far: f64,
    pub least: f64,
    pub take_km: f64,
    pub trial: bool,
}

impl Era {
    /// [CORRIDOR_KM, CORRIDOR_TROOPS_KM, CORRIDOR_COST, HAUL_KM, FORWARD_KM, SUPPLY_FULL_KM, SUPPLY_FAR, SUPPLY_LEAST,
    /// TAKE_KM, trial], the era's where they are by era.
    pub fn of(numbers: &[f64]) -> Era {
        Era { corridor_km: numbers[0], troops_km: numbers[1], cost: numbers[2], haul_km: numbers[3], forward_km: numbers[4], full_km: numbers[5], far: numbers[6], least: numbers[7], take_km: numbers[8], trial: numbers[9] == 1.0 }
    }

    /// What arrives at a place of a line that far from its source, 0 to 1 (supply.js arrivesAt).
    pub fn arrives_at(&self, far: f64) -> f64 {
        let full = self.full_km;
        if !(far < f64::INFINITY) {
            return 0.0;
        }
        if far <= full {
            return 1.0;
        }
        let most = full * self.far;
        if far >= most { self.least } else { 1.0 - ((1.0 - self.least) * (far - full)) / (most - full) }
    }
}

/// Where a place is kept for the day by (supply.js underGuns `key`): a region's inside, a place of a border (the link,
/// and which of its places: 0 its `a` side's, 1 its `b` side's, 2 and on its places along it), a railhead, or a place
/// by itself.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Key {
    None,
    Inside(u32),
    Crossing(u32, u32),
    Railhead(u32),
    Place(u64, u64),
}

impl Key {
    /// From the door's numbers: kind (-1 none, 0 inside, 1 crossing, 2 railhead, 3 the place itself), a, b.
    pub fn of(kind: i32, a: u32, b: u32, lng: f64, lat: f64) -> Key {
        match kind {
            0 => Key::Inside(a),
            1 => Key::Crossing(a, b),
            2 => Key::Railhead(a),
            3 => Key::place(lng, lat),
            _ => Key::None,
        }
    }
    /// A place kept by itself (as JavaScript writes it: -0 and 0 the same), its bits spread for the table.
    pub fn place(lng: f64, lat: f64) -> Key {
        let spread = |value: f64| (value + 0.0).to_bits().wrapping_mul(0x9e37_79b9_7f4a_7c15);
        Key::Place(spread(lng), spread(lat))
    }
}

#[derive(Default)]
pub struct Supply {
    pub era: Era,
    // (The day's: what lies under the enemy's guns by side and place, and whether a region has any of a side's enemies'
    // ground, by side and region.)
    guns_day: Option<f64>,
    guns: HashMap<(u32, Key), bool>,
    guns_near: HashMap<(u32, u32), bool>,
    // (Which sides' views of their enemies were made sure of in the sheet since the door last told anything.)
    epoch: u64,
    viewed: HashMap<u32, u64>,
    /// Of the things the run's sheet files (run.nearby), [lng, lat, gone] each as it now stands.
    pub live: Vec<f64>,
    /// Where nothing is filed by place: the regions each side has the enemy about in (run.danger), if told.
    pub danger: Option<HashMap<u32, Vec<u8>>>,
    /// Each side's net, the lines' levels and the railheads (nets.rs).
    pub nets: Nets,
    /// Each region's ways its troops went, [lng, lat, owner, ...] (ground.js waysChanged), told as they change.
    pub ways: Vec<Vec<f64>>,
    held: HashMap<(u32, u32), Held>,
    names: HashMap<u32, Vec<u32>>,
    holders_on: HashMap<(u32, u32, u32), u32>,
    ways_held: HashMap<(u32, u32, u32, u32, u32), bool>,
    /// What reached each formation asked of: its feed, and 1 where it came by sea.
    pub feeds: Vec<f64>,
    pub seas: Vec<u8>,
}

/// Who holds a place of a region, as an owner's number (ground.js holderAt): its painted ground, else the region's
/// holder in the records; nobody (0) in the sea.
#[inline]
pub(crate) fn owner_at(ground: &mut Ground, lng: f64, lat: f64, region: i32) -> u32 {
    let hold = ground.hold_at(lng, lat, region);
    if hold < 0 {
        0
    } else if hold == 0 {
        ground.base_of(region as u16)
    } else {
        ground.names[hold as usize]
    }
}

/// What a call reads besides the supply itself: the map, the ground, the rules and the run's sheet.
pub struct Reads<'a> {
    pub world: &'a mut World,
    pub ground: &'a mut Ground,
    pub rules: &'a Rules,
    pub sheet: Option<&'a mut Sheet>,
    pub measure: &'a Measure,
}

/// What a net reads on a run's ground (nets.rs Holds): whether anything has been taken of a region (kept for the call),
/// who holds a place (ground.js holderAt), and the roads under the enemy's guns (`guns`: else a kilometre is a
/// kilometre). The supply's own nets taken out while it reads.
pub struct OnGround<'a, 'b> {
    pub supply: &'a mut Supply,
    pub reads: &'a mut Reads<'b>,
    pub day: f64,
    pub side: u32,
    pub guns: bool,
    has: Vec<i8>,
}

impl<'a, 'b> OnGround<'a, 'b> {
    pub fn new(supply: &'a mut Supply, reads: &'a mut Reads<'b>, day: f64, side: u32, guns: bool) -> Self {
        OnGround { supply, reads, day, side, guns, has: Vec::new() }
    }
}

impl Holds for OnGround<'_, '_> {
    fn has(&mut self, region: u32) -> bool {
        let at = region as usize;
        if self.has.len() <= at {
            self.has.resize(at + 1, -1);
        }
        if self.has[at] < 0 {
            self.has[at] = self.reads.ground.has(self.reads.world, region as u16) as i8;
        }
        self.has[at] == 1
    }
    fn at(&mut self, _link: u32, _which: u32, place: [f64; 2], region: u32) -> u32 {
        owner_at(self.reads.ground, place[0], place[1], region as i32)
    }
    fn carried(&mut self, from: ([f64; 2], Key), to: ([f64; 2], Key), km: f64) -> f64 {
        if !(km > 0.0) || !self.guns {
            return km;
        }
        self.supply.carried_km(self.reads, self.day, self.side, from, to, km)
    }
}

impl Supply {
    /// Something told: each side's view of its enemies is made sure of again before it is next read.
    pub fn told(&mut self) {
        self.epoch += 1;
    }

    pub fn set_ways(&mut self, region: usize, numbers: &[f64]) {
        if self.ways.len() <= region {
            self.ways.resize(region + 1, Vec::new());
        }
        self.ways[region] = numbers.to_vec();
    }

    /// The day as the door counts it: what was kept for another is let go.
    fn day(&mut self, day: f64) {
        if self.guns_day != Some(day) {
            self.guns.clear();
            self.guns_near.clear();
            self.guns_day = Some(day);
        }
    }

    /// Whether a region holds any ground of `side`'s enemies: its holder in the records, or one holding a place of it
    /// (asked once a day for a side and a region).
    fn enemy_in(&mut self, reads: &mut Reads, side: u32, region: u32) -> bool {
        if let Some(found) = self.guns_near.get(&(side, region)) {
            return *found;
        }
        let rules = reads.rules;
        let enemy = |owner: u32| owner != 0 && rules.hostile(side, owner);
        let mut found = enemy(reads.ground.base_of(region as u16));
        if !found && reads.ground.has(reads.world, region as u16) {
            found = self.names_of(reads, region).iter().any(|owner| enemy(*owner));
        }
        self.guns_near.insert((side, region), found);
        found
    }

    /// Who holds each of the places a region is measured at (ground.js namesOf), as owners: kept for the call.
    fn names_of(&mut self, reads: &mut Reads, region: u32) -> &Vec<u32> {
        self.names.entry(region).or_insert_with(|| {
            let places = reads.world.samples_of(region as usize);
            let mut names = Vec::with_capacity(places.len() / 2);
            for at in 0..places.len() / 2 {
                names.push(owner_at(reads.ground, places[at * 2], places[at * 2 + 1], region as i32));
            }
            names
        })
    }

    /// Whether a place is within reach of ground that `side`'s enemies hold, where they have troops about
    /// (supply.js underGuns). `day` the run's.
    pub fn under_guns(&mut self, reads: &mut Reads, day: f64, side: u32, lng: f64, lat: f64, key: Key) -> bool {
        self.day(day);
        if key != Key::None {
            if let Some(known) = self.guns.get(&(side, key)) {
                return *known;
            }
        }
        let era = self.era;
        let rules = reads.rules;
        let enemy = |owner: u32| owner != 0 && rules.hostile(side, owner);
        // (Only where the enemy has troops about: by the squares the run files its formations in, else by the regions
        // it marks as those the enemy is about in.)
        let mut about = false;
        if let Some(sheet) = reads.sheet.as_deref_mut() {
            let view = VIEW_OF_SIDE | side;
            if self.viewed.get(&side) != Some(&self.epoch) {
                let start = side as usize * rules.owners;
                let row = if (side as usize) < rules.owners { &rules.hostile[start..start + rules.owners] } else { &[][..] };
                if sheet.view_table(view) != Some(row) {
                    sheet.set_view(view, row);
                }
                self.viewed.insert(side, self.epoch);
            }
            let count = sheet.near_where(lng, lat, era.troops_km, view);
            for k in 0..count {
                let id = sheet.out[k] as usize;
                let (x, y, gone) = (self.live[id * 3], self.live[id * 3 + 1], self.live[id * 3 + 2]);
                if gone == 1.0 || !enemy(sheet.owner_of(id as u32)) || km_between(lng, lat, x, y, reads.measure) > era.troops_km {
                    continue;
                }
                about = true;
                break;
            }
        } else {
            let here = reads.world.places.region_at(lng, lat);
            about = here >= 0 && self.danger.as_ref().and_then(|danger| danger.get(&side)).is_some_and(|marked| marked.get(here as usize) == Some(&1));
        }
        let mut near = false;
        if about {
            let mut regions = Vec::new();
            reads.world.places.regions_near(lng, lat, era.corridor_km, &mut regions);
            for region in regions {
                if !self.enemy_in(reads, side, region as u32) {
                    continue;
                }
                near = true;
                break;
            }
        }
        let mut found = false;
        if near {
            let here = reads.world.places.region_at(lng, lat);
            found = here >= 0 && enemy(owner_at(reads.ground, lng, lat, here));
            let mut at = 0;
            while !found && at < GUN_RING.len() {
                let [x, y] = offset_by(lng, lat, GUN_RING[at][0] * era.corridor_km, GUN_RING[at][1] * era.corridor_km, reads.measure);
                let region = reads.world.places.region_at(x, y);
                if region >= 0 && self.enemy_in(reads, side, region as u32) && enemy(owner_at(reads.ground, x, y, region)) {
                    found = true;
                }
                at += 1;
            }
        }
        if key != Key::None {
            self.guns.insert((side, key), found);
        }
        found
    }

    /// What `km` of supply carried from one place to another counts as: CORRIDOR_COST times over for the share of its
    /// two ends under the enemy's guns (supply.js carriedKm).
    pub fn carried_km(&mut self, reads: &mut Reads, day: f64, side: u32, from: ([f64; 2], Key), to: ([f64; 2], Key), km: f64) -> f64 {
        if !(km > 0.0) || self.era.trial {
            return km;
        }
        let guns = (if self.under_guns(reads, day, side, from.0[0], from.0[1], from.1) { 1.0 } else { 0.0 }) + (if self.under_guns(reads, day, side, to.0[0], to.0[1], to.1) { 1.0 } else { 0.0 });
        if guns == 0.0 { km } else { km * (1.0 + ((self.era.cost - 1.0) * guns) / 2.0) }
    }

    /// The held place of a region nearest a place, within `within` kilometres, of those `wanted` says yes to (ground.js
    /// nearestHeld): its place and how far.
    fn nearest_held(&mut self, reads: &mut Reads, region: u32, lng: f64, lat: f64, wanted: &dyn Fn(u32) -> bool, within: f64) -> Option<([f64; 2], f64)> {
        let (kx, ky) = {
            let fact = &reads.world.regions.facts[region as usize];
            (fact.kx, fact.ky)
        };
        let places = reads.world.samples_of(region as usize).to_vec();
        let names = self.names_of(reads, region);
        let mut best = None;
        let mut least = within;
        for at in 0..places.len() / 2 {
            let dx = home_lng(places[at * 2] - lng) * kx;
            let dy = (places[at * 2 + 1] - lat) * ky;
            let far = sqrt(dx * dx + dy * dy);
            if far > least || !wanted(names[at]) {
                continue;
            }
            least = far;
            best = Some(([places[at * 2], places[at * 2 + 1]], far));
        }
        best
    }

    /// Who holds a place of a border, kept for the call (supply.js holderOn).
    fn holder_on(&mut self, reads: &mut Reads, link: u32, place: u32, at: [f64; 2], region: u32) -> u32 {
        if let Some(owner) = self.holders_on.get(&(link, place, region)) {
            return *owner;
        }
        let owner = owner_at(reads.ground, at[0], at[1], region as i32);
        self.holders_on.insert((link, place, region), owner);
        owner
    }

    /// Whether the straight way between two places lies on ground held by those a test says yes to (supply.js
    /// wayHeld): asked at places along it no farther apart than a band of taken ground is broad.
    fn way_held(&self, reads: &mut Reads, from: [f64; 2], to: [f64; 2], friend: &dyn Fn(u32) -> bool) -> bool {
        let km = km_between(from[0], from[1], to[0], to[1], reads.measure);
        let looks = min(LOOKS_MOST, max(1.0, ceil(km / self.era.take_km)));
        let mut across = to[0] - from[0];
        if !reads.measure.flat {
            across = if across > 180.0 { across - 360.0 } else if across < -180.0 { across + 360.0 } else { across };
        }
        let mut look = 1.0;
        while look <= looks {
            let share = look / (looks + 1.0);
            let lng = from[0] + across * share;
            let lat = from[1] + (to[1] - from[1]) * share;
            let region = reads.world.places.region_at(lng, lat);
            if !friend(owner_at(reads.ground, lng, lat, region)) {
                return false;
            }
            look += 1.0;
        }
        true
    }

    /// The pieces of a region's ground a side holds this morning (supply.js piecesOf; held.rs), and whether two places
    /// of it are joined over them (joinedOver).
    fn joined_over(&mut self, reads: &mut Reads, region: u32, from: [f64; 2], to: [f64; 2], side: u32) -> bool {
        if !self.held.contains_key(&(region, side)) {
            let rules = reads.rules;
            let mut ways = Vec::new();
            if !self.era.trial && reads.ground.has(reads.world, region as u16) {
                if let Some(all) = self.ways.get(region as usize) {
                    for each in all.chunks_exact(3) {
                        let owner = each[2] as u32;
                        if owner != 0 && rules.feeds(side, owner) {
                            ways.push(each[0]);
                            ways.push(each[1]);
                        }
                    }
                }
            }
            let made = Held::of(reads.ground, reads.world, rules, region as u16, side, &ways);
            self.held.insert((region, side), made);
        }
        self.held[&(region, side)].joined(from, to)
    }

    /// The morning's: what each formation `asked` ([region, lng, lat, owner] each) is reached by (supply.js feedOf), into
    /// `feeds` and `seas`, on its owner's net (made already: nets.rs). The levels and ways told before, the railheads
    /// laid.
    pub fn feed(&mut self, reads: &mut Reads, day: f64, asked: &[f64]) {
        self.held.clear();
        self.names.clear();
        self.holders_on.clear();
        self.ways_held.clear();
        self.feeds.clear();
        self.seas.clear();
        for each in asked.chunks_exact(4) {
            let (feed, sea) = self.feed_of(reads, day, each[0] as i32, [each[1], each[2]], each[3] as u32);
            self.feeds.push(feed);
            self.seas.push(sea as u8);
        }
        // (The ground changes after the morning: asked again the next time.)
        self.held.clear();
        self.names.clear();
        self.holders_on.clear();
        self.ways_held.clear();
    }

    /// What reaches one formation today, 0 to 1, and whether it comes by sea (supply.js feedOf).
    fn feed_of(&mut self, reads: &mut Reads, day: f64, start: i32, place: [f64; 2], owner: u32) -> (f64, bool) {
        if start < 0 {
            return (1.0, false);
        }
        let era = self.era;
        let rules = reads.rules;
        let friend = move |name: u32| name != 0 && rules.feeds(owner, name);
        let here = friend(owner_at(reads.ground, place[0], place[1], start));
        let Some(net) = self.nets.kept.get(&owner) else { return (0.0, false) };
        let laid = |net: &Net, level: &[f64], region: usize| net.usable[region] == 1 && level[region] >= 1.0 && net.far[region] < f64::INFINITY;
        // On laid ground its own side holds, the line itself feeds it.
        if here && laid(net, &self.nets.level, start as usize) {
            return (era.arrives_at(net.far[start as usize]), net.sea[start as usize] == 1);
        }
        // Not standing on ground its side holds: it is reached from the nearest such ground, in the region it is in or
        // the next, while that is close behind it. Past that, nothing reaches it.
        let mut from = (start as u32, place, 0.0, Key::None);
        if !here {
            let mut anchor: Option<(u32, [f64; 2], f64)> = None;
            let mut regions = vec![start as u32];
            for link in &reads.world.links.of_region[start as usize] {
                regions.push(reads.world.links.across(*link as usize, start as u32));
            }
            for region in regions {
                let within = anchor.map_or(era.forward_km, |(_, _, km)| km);
                if let Some((at, km)) = self.nearest_held(reads, region, place[0], place[1], &friend, within) {
                    anchor = Some((region, at, km));
                }
            }
            let Some((region, at, km)) = anchor else { return (0.0, false) };
            from = (region, at, km, Key::None);
        }
        let haul = era.haul_km;
        let mut best = 0.0;
        let mut sea = false;
        let mut offer = |far: f64, off: f64, by_sea: bool| {
            let feed = era.arrives_at(far) * max(0.0, 1.0 - off / haul);
            if feed > best {
                best = feed;
                sea = by_sea;
            }
        };
        // Carts come from the nearest laid ground, or the railhead of ground being laid, crossing by crossing over
        // ground its side holds: looked for outward from where it stands.
        let mut reached: HashMap<u32, f64> = HashMap::default();
        reached.insert(from.0, from.2);
        let mut edge = vec![from];
        let mut step = 0;
        while step <= HAUL_STEPS_MOST && !edge.is_empty() {
            let mut next = Vec::new();
            for &(region, at, km, key) in &edge {
                let start_end = (at, if key == Key::None { Key::place(at[0], at[1]) } else { key });
                let r = region as usize;
                let net = &self.nets.kept[&owner];
                if laid(net, &self.nets.level, r) {
                    let (far, by_sea) = (net.far[r], net.sea[r] == 1);
                    offer(far, km, by_sea);
                } else if let Some(head) = self.nets.rails.get(r).copied().flatten() {
                    if friend(reads.ground.base_of(region as u16)) {
                        let straight = km_between(at[0], at[1], head.at[0], head.at[1], reads.measure);
                        let carried = self.carried_km(reads, day, owner, start_end, (head.at, Key::Railhead(region)), straight);
                        offer(head.far, km + carried, head.sea);
                    }
                }
                let count = reads.world.links.of_region[r].len();
                for k in 0..count {
                    let index = reads.world.links.of_region[r][k];
                    let link = index as usize;
                    let other = reads.world.links.across(link, region);
                    let gap = reads.world.links.gap[link];
                    let crossed = reads.world.links.crossed[link];
                    // By the nearest place of the border that its side holds on both sides, with the way to it its
                    // side's too.
                    let tries = if crossed { reads.world.links.places[link].len() } else { 1 };
                    let mut place: Option<[f64; 2]> = None;
                    let mut place_key = Key::None;
                    let mut total = f64::INFINITY;
                    for at2 in 0..tries {
                        let tried = if crossed { reads.world.links.places[link][at2] } else { reads.world.links.place(link, region) };
                        let straight = km_between(at[0], at[1], tried[0], tried[1], reads.measure);
                        if km + straight + gap >= total || km + straight + gap > haul {
                            continue;
                        }
                        // (The carts' way the dearer under the enemy's guns.)
                        let end = Key::Crossing(index, if crossed { 2 + at2 as u32 } else if region == reads.world.links.a[link] { 0 } else { 1 });
                        let far = km + self.carried_km(reads, day, owner, start_end, (tried, end), straight) + gap;
                        if far >= total || far > haul {
                            continue;
                        }
                        let held = if crossed {
                            let (a, b) = (reads.world.links.a[link], reads.world.links.b[link]);
                            friend(self.holder_on(reads, index, at2 as u32, tried, a)) && friend(self.holder_on(reads, index, at2 as u32, tried, b))
                        } else {
                            let across = reads.world.links.place(link, other);
                            friend(owner_at(reads.ground, tried[0], tried[1], region as i32)) && friend(owner_at(reads.ground, across[0], across[1], other as i32))
                        };
                        if !held {
                            continue;
                        }
                        let way = match key {
                            Key::Crossing(from_link, from_place) => {
                                let kept = (from_link, from_place, index, at2 as u32, owner);
                                match self.ways_held.get(&kept) {
                                    Some(held) => *held,
                                    None => {
                                        let held = self.way_held(reads, at, tried, &friend);
                                        self.ways_held.insert(kept, held);
                                        held
                                    }
                                }
                            }
                            _ => self.way_held(reads, at, tried, &friend),
                        };
                        if !(way || self.joined_over(reads, region, at, tried, owner)) {
                            continue;
                        }
                        place = Some(tried);
                        place_key = if crossed { end } else { Key::Crossing(index, if other == reads.world.links.a[link] { 0 } else { 1 }) };
                        total = far;
                    }
                    let Some(place) = place else { continue };
                    if reached.get(&other).is_some_and(|was| *was <= total) {
                        continue;
                    }
                    reached.insert(other, total);
                    next.push((other, if crossed { place } else { reads.world.links.place(link, other) }, total, place_key));
                }
            }
            edge = next;
            step += 1;
        }
        (best, sea)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_arrives_falls_from_full_to_least() {
        let era = Era::of(&[20.0, 45.0, 4.0, 200.0, 40.0, 500.0, 3.0, 0.35, 10.0, 0.0]);
        assert_eq!(era.arrives_at(0.0), 1.0);
        assert_eq!(era.arrives_at(500.0), 1.0);
        assert_eq!(era.arrives_at(1000.0), 1.0 - (0.65 * 500.0) / 1000.0);
        assert_eq!(era.arrives_at(1500.0), 0.35);
        assert_eq!(era.arrives_at(f64::INFINITY), 0.0);
        assert_eq!(era.arrives_at(f64::NAN), 0.0);
    }

    #[test]
    fn a_place_kept_by_itself_is_kept_as_javascript_writes_it() {
        assert!(Key::place(-0.0, 1.5) == Key::place(0.0, 1.5), "-0 and 0 are one place");
        assert!(Key::place(0.1, 1.5) != Key::place(0.1 + 1e-15, 1.5));
        assert!(Key::of(1, 7, 2, 0.0, 0.0) == Key::Crossing(7, 2));
        assert!(Key::of(-1, 7, 2, 0.0, 0.0) == Key::None);
    }

    #[test]
    fn links_told_are_read_back() {
        let places = crate::places::Places::new(vec![Vec::new(), Vec::new()], Measure::PLAIN);
        let mut world = World::new(places);
        // Two regions, one land link crossed at two places, 120 km long; the second region on the coast.
        world.tell_links(&[2.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 3.0, 0.0, 2.0, 3.0, 4.0, 5.0, 2.0, 2.0, 3.0, 2.5, 3.5, 120.0, 0.0, 1.0]);
        let links = &world.links;
        assert_eq!(links.of_region, vec![vec![0], vec![0]]);
        assert_eq!((links.a[0], links.b[0], links.crossed[0], links.gap[0]), (0, 1, true, 0.0));
        assert_eq!(links.places[0], vec![[2.0, 3.0], [2.5, 3.5]]);
        assert_eq!(links.across(0, 1), 0);
        assert_eq!(links.place(0, 0), [2.0, 3.0]);
        assert_eq!(links.place(0, 1), [4.0, 5.0]);
        assert_eq!((links.km.clone(), links.coastal.clone()), (vec![120.0], vec![false, true]));
    }
}
