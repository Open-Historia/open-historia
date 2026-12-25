/*! Open Historia — forces core: the commander's reading of its war, and what it has learnt © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of what a staff and the commander read of a war, and of the network they decide by:
//
//   read_war     staff.js readWar (with its borderLine, and coalition.js reachableTargets): where the enemy stands,
//                which of its own regions he stands in or next to, the line along each threatened border, what of his it
//                could take
//   standing_of  planner.js standingOf: how a war stands, as numbers compared before and after (WEIGHT_NAMES' order)
//   situation_of planner.js situationOf: the summary the commander reads (FEATURE_NAMES)
//   detail_of    planner.js detailOf: the war read in detail (DETAIL_NAMES)
//   Policy       planner.js worthOf: what each plan is worth by what it has learnt (a network, or a weighted sum)
//
// What crosses (the door: staff.js readingOf): the run's formations are its store (forces.rs: place, region, owner,
// gone or broken, strength); what a look reads of each beside those is told with the look (`Told`: supply run dry,
// free to be given orders, conquering, attacking; its stock and how dug in it is). Whom the owner is with, is hostile
// to and may enter the ground of are the rules' rows, who holds each region the rules' columns, the ground's shares
// the run's ground, the map's regions and links the map's (surround.rs Facts, supply.rs Links). Told with the look as
// well: the era's numbers, the regions the story holds it off from, whom it is at war with (a war's hostility, not an
// incursion's), the towns with who holds each, its reserve, how the war stood at its last look, and the seats of
// capitals the JavaScript asked for (run.capitalRegionOf keeps each by name the first time it is asked, so the core
// asks for exactly those the reading needs: where one is not told yet it stops (`Need`) and the door asks it and
// calls again).
//
// Sum for sum as the JavaScript was: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::forces::{Forces, GONE, OUT};
use crate::globe::{bearing_of, km_between, point_between, Measure};
use crate::ground::Ground;
use crate::num::{ceil, max, min};
use crate::pocket::share_of;
use crate::rules::Rules;

/// What the door asks for (`what`): the war as a staff reads it, how the war stands, and the commander's whole look
/// (its summary and detail, which read both).
pub const WHAT_WAR: u32 = 1;
pub const WHAT_STANDING: u32 = 2;
pub const WHAT_LOOK: u32 = 4;

/// What a look reads of each formation beside the store (`Told::each`, its bits).
pub const DRY: u32 = 1;
pub const FREE: u32 = 2;
pub const CONQUER: u32 = 4;
pub const ATTACK: u32 = 8;

pub const STANDINGS: usize = 10;
pub const FEATURES: usize = 20;
pub const DETAILS: usize = 43;
const CAPITAL_FAR_KM: f64 = 500.0;
const RINGS_KM: [f64; 3] = [150.0, 300.0, 600.0];
const DRIVE_KM: f64 = 300.0;
/// Of the enemy's coast, so many regions at most are a country's targets by sea (coalition.js SEA_TARGETS_MOST).
const SEA_TARGETS_MOST: usize = 6;
/// A seat not told yet.
const UNTOLD: i32 = -2;

/// What a look is told (ffi.rs fc_plan_read reads it from its numbers).
pub struct Told {
    pub owner: u32,
    pub what: u32,
    pub take_km: f64,
    /// LINK_KM of the era times formationKinds.js LINE_DENSITY: a border's kilometres a formation holds as a line.
    pub line_km: f64,
    pub stock_days: f64,
    pub clear_share: f64,
    pub path_points_most: f64,
    pub reserve: f64,
    pub at_war: bool,
    /// How the war stood at its last look: home, taken, strength.
    pub last: Option<[f64; 3]>,
    /// Its own capital's region (-1 none).
    pub seat: i32,
    /// The capitals' regions of those it is at war with, in the order of relations.enemiesOf.
    pub enemy_seats: Vec<i32>,
    /// By region, 1 where the story holds it off.
    pub held_off: Vec<bool>,
    /// By owner, 1 where it is at war with him (a war's, not an incursion's).
    pub at_war_with: Vec<bool>,
    /// By region, its towns: (capital, who holds the ground it stands on).
    pub towns: Vec<Vec<(bool, u32)>>,
    /// By region, the seat behind it (planner.js seatBehind) as asked so far: UNTOLD where not yet.
    pub behind: Vec<i32>,
    /// The seat of its strongest enemy's capital: UNTOLD where not yet asked.
    pub strongest_seat: i32,
    /// By formation in the store's order: its bits, stock, and works.
    pub each: Vec<(u32, f64, f64)>,
    /// By owner, his place among the owners' names as they are written, sorted (detail_of's strongest enemy, ties).
    pub rank: Vec<u32>,
}

impl Told {
    /// [owner, what, TAKE_KM, line km, STOCK_DAYS, CLEAR_SHARE, PATH_POINTS_MOST, reserve, at war, has last, last home,
    /// taken, strength, seat, enemies, then each seat, held off, then each region, at war with, then each owner, towns,
    /// then each (region, capital, holder), behind told, then each (region, seat), the strongest's seat, formations, then
    /// each (bits, stock, works)].
    pub fn read(numbers: &[f64], regions: usize, owners: usize) -> Told {
        let n = numbers;
        let mut told = Told {
            owner: n[0] as u32,
            what: n[1] as u32,
            take_km: n[2],
            line_km: n[3],
            stock_days: n[4],
            clear_share: n[5],
            path_points_most: n[6],
            reserve: n[7],
            at_war: n[8] == 1.0,
            last: (n[9] == 1.0).then_some([n[10], n[11], n[12]]),
            seat: n[13] as i32,
            enemy_seats: Vec::new(),
            held_off: vec![false; regions],
            at_war_with: vec![false; owners.max(1)],
            towns: vec![Vec::new(); regions],
            behind: vec![UNTOLD; regions],
            strongest_seat: UNTOLD,
            each: Vec::new(),
            rank: Vec::new(),
        };
        let mut at = 14;
        let count = n[at] as usize;
        at += 1;
        told.enemy_seats = n[at..at + count].iter().map(|seat| *seat as i32).collect();
        at += count;
        let count = n[at] as usize;
        at += 1;
        for region in &n[at..at + count] {
            told.held_off[*region as usize] = true;
        }
        at += count;
        let count = n[at] as usize;
        at += 1;
        for owner in &n[at..at + count] {
            let owner = *owner as usize;
            if owner < told.at_war_with.len() {
                told.at_war_with[owner] = true;
            }
        }
        at += count;
        let count = n[at] as usize;
        at += 1;
        for town in n[at..at + count * 3].chunks_exact(3) {
            told.towns[town[0] as usize].push((town[1] == 1.0, town[2] as u32));
        }
        at += count * 3;
        let count = n[at] as usize;
        at += 1;
        for seat in n[at..at + count * 2].chunks_exact(2) {
            told.behind[seat[0] as usize] = seat[1] as i32;
        }
        at += count * 2;
        told.strongest_seat = n[at] as i32;
        at += 1;
        let count = n[at] as usize;
        at += 1;
        told.each = n[at..at + count * 3].chunks_exact(3).map(|each| (each[0] as u32, each[1], each[2])).collect();
        at += count * 3;
        let count = n[at] as usize;
        at += 1;
        told.rank = n[at..at + count].iter().map(|rank| *rank as u32).collect();
        told
    }

    #[inline]
    fn at_war_with(&self, owner: u32) -> bool {
        self.at_war_with.get(owner as usize).copied().unwrap_or(false)
    }
}

/// What the reading stopped for: the seat behind a region (planner.js seatBehind), or the capital of its strongest enemy
/// (by owner).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Need {
    SeatBehind(u32),
    SeatOf(u32),
}

#[derive(Clone, Copy)]
pub struct Target {
    pub region: u32,
    pub foe: f64,
    pub lawful: bool,
    pub town: bool,
    pub capital: bool,
}

pub struct Threat {
    pub region: u32,
    pub threat: f64,
    pub path: Vec<[f64; 2]>,
    pub km: f64,
}

/// What a staff sees of its war today (staff.js readWar): its formations on land and those free (by their places in the
/// store), the enemy's strength by region, its regions he stands in, its threatened borders, and its targets.
pub struct War {
    pub own: Vec<usize>,
    pub free: Vec<usize>,
    pub foe: Vec<f64>,
    pub intruded: Vec<(u32, f64)>,
    pub threatened: Vec<Threat>,
    pub targets: Vec<Target>,
}

/// What the reading reads, borrowed together.
pub struct Reads<'a> {
    pub forces: &'a Forces,
    pub ground: &'a mut Ground,
    pub world: &'a mut World,
    pub rules: &'a Rules,
    pub measure: &'a Measure,
    pub told: &'a Told,
}

/// A JavaScript comparator's number (`a - b`), as Array.prototype.sort reads it: NaN as nothing between them.
#[inline]
fn order_of(difference: f64) -> std::cmp::Ordering {
    if difference < 0.0 {
        std::cmp::Ordering::Less
    } else if difference > 0.0 {
        std::cmp::Ordering::Greater
    } else {
        std::cmp::Ordering::Equal
    }
}

#[inline]
fn clamp(value: f64, least: f64, most: f64) -> f64 {
    if value < least { least } else if value > most { most } else { value }
}

#[inline]
fn bit(value: bool) -> f64 {
    if value { 1.0 } else { 0.0 }
}

/// The line a country holds a region's border with the enemy on (staff.js borderLine): the places that border may be
/// crossed at, in the order they lie round the region, each a little back from the border on its own ground; and the
/// border's kilometres. None where the region has no border with ground `enemys` says is the enemy's.
pub fn border_line(world: &World, measure: &Measure, region: usize, enemys: &dyn Fn(usize) -> bool, take_km: f64, path_points_most: f64) -> Option<(Vec<[f64; 2]>, f64)> {
    let inside = world.regions.facts[region].at;
    let links = &world.links;
    let mut found: Vec<([f64; 2], f64)> = Vec::new();
    let mut km = 0.0;
    for link in &links.of_region[region] {
        let link = *link as usize;
        let other = links.across(link, region as u32) as usize;
        if !enemys(other) {
            continue;
        }
        km += if links.km[link] > 0.0 { links.km[link] } else { 0.0 };
        if links.crossed[link] {
            for place in &links.places[link] {
                found.push((*place, bearing_of(inside[0], inside[1], place[0], place[1], measure)));
            }
        } else {
            let place = links.place(link, region as u32);
            found.push((place, bearing_of(inside[0], inside[1], place[0], place[1], measure)));
        }
    }
    if found.is_empty() {
        return None;
    }
    found.sort_by(|one, other| order_of(one.1 - other.1).then_with(|| order_of(one.0[0] - other.0[0])).then_with(|| order_of(one.0[1] - other.0[1])));
    // (It begins after the widest stretch of the region's edge that the enemy is not on.)
    let count = found.len();
    let mut start = 0;
    let mut widest = -1.0;
    for at in 0..count {
        let gap = if count == 1 { 360.0 } else { (found[(at + 1) % count].1 - found[at].1 + 360.0) % 360.0 };
        if gap > widest {
            widest = gap;
            start = (at + 1) % count;
        }
    }
    let every = max(1.0, ceil(count as f64 / path_points_most)) as usize;
    let mut path = Vec::new();
    let mut step = 0;
    while step < count {
        let place = found[(start + step) % count].0;
        let far = km_between(place[0], place[1], inside[0], inside[1], measure);
        path.push(if far > 0.0 { point_between(place[0], place[1], inside[0], inside[1], min(0.4, take_km / far), measure) } else { place });
        step += every;
    }
    Some((path, km))
}

impl Reads<'_> {
    fn owner(&self) -> u32 {
        self.told.owner
    }

    fn regions(&self) -> usize {
        self.world.regions.facts.len()
    }

    /// Whether the enemy holds a region (readWar `enemys`): somebody holds it, hostile to the owner, or its land is.
    fn enemys(&self, region: usize) -> bool {
        let holder = self.rules.holder[region];
        holder != 0 && (self.rules.hostile(self.owner(), holder) || self.rules.hostile(self.owner(), self.rules.land[region]))
    }

    fn at_war_with(&self, region: usize) -> bool {
        self.told.at_war_with(self.rules.holder[region]) || self.told.at_war_with(self.rules.land[region])
    }

    fn town(&self, region: usize) -> bool {
        !self.told.towns[region].is_empty()
    }

    fn capital_in(&self, region: usize) -> bool {
        self.told.towns[region].iter().any(|town| town.0)
    }

    fn target(&self, region: usize, foe: &[f64]) -> Target {
        Target { region: region as u32, foe: foe[region], lawful: self.rules.sovereign[region] == self.owner(), town: self.town(region), capital: self.capital_in(region) }
    }

    /// What a staff sees of its war today (staff.js readWar).
    pub fn read_war(&mut self) -> War {
        let owner = self.owner();
        let count = self.regions();
        let f = self.forces;
        let mut foe = vec![0.0; count];
        let mut own = Vec::new();
        let mut free = Vec::new();
        for at in 0..f.count {
            if f.flags[at] & GONE != 0 || f.region[at] < 0 {
                continue;
            }
            if f.owner[at] == owner {
                own.push(at);
                if self.told.each[at].0 & FREE != 0 {
                    free.push(at);
                }
            } else if f.flags[at] & OUT == 0 && self.rules.hostile(owner, f.owner[at]) {
                foe[f.region[at] as usize] += f.strength[at] / 100.0;
            }
        }
        let mut intruded = Vec::new();
        let mut threatened = Vec::new();
        let mut targets: Vec<Target> = Vec::new();
        let mut placed: HashMap<u32, usize> = HashMap::default();
        let set = |targets: &mut Vec<Target>, placed: &mut HashMap<u32, usize>, target: Target| match placed.get(&target.region) {
            Some(at) => targets[*at] = target,
            None => {
                placed.insert(target.region, targets.len());
                targets.push(target);
            }
        };
        let hostile_to = |rules: &Rules, name: u32| name != 0 && rules.hostile(owner, name);
        // (Whether the enemy's ground is next to its own, held off from or not: then it does not look further afield.)
        let mut beside = false;
        for region in 0..count {
            if self.rules.holder[region] != owner {
                continue;
            }
            let held_off = self.told.held_off[region];
            if foe[region] > 0.0 && !held_off {
                intruded.push((region as u32, foe[region]));
            }
            // Ground the enemy has taken of its own region is to be taken back, before anything of his.
            if !held_off && self.ground.has(self.world, region as u16) && share_of(self.ground, self.rules, region, &|name| hostile_to(self.rules, name)) > self.told.clear_share {
                let target = Target { region: region as u32, foe: foe[region], lawful: true, town: self.town(region), capital: self.capital_in(region) };
                set(&mut targets, &mut placed, target);
            }
            let mut near = 0.0;
            for k in 0..self.world.links.of_region[region].len() {
                let link = self.world.links.of_region[region][k] as usize;
                let other = self.world.links.across(link, region as u32) as usize;
                if !self.enemys(other) {
                    continue;
                }
                near += foe[other];
                // (Only a war takes a staff onto the other's ground.)
                if !self.at_war_with(other) {
                    continue;
                }
                let takeable = self.rules.takeable(self.ground, self.world, owner, other);
                if takeable && self.rules.sovereign[other] != owner {
                    beside = true;
                }
                if takeable && !placed.contains_key(&(other as u32)) && !self.told.held_off[other] {
                    let target = self.target(other, &foe);
                    set(&mut targets, &mut placed, target);
                }
            }
            let enemys = |other: usize| self.enemys(other);
            if let Some((path, km)) = border_line(self.world, self.measure, region, &enemys, self.told.take_km, self.told.path_points_most) {
                threatened.push(Threat { region: region as u32, threat: near, path, km });
            }
        }
        // One at war with none of the enemy's ground next to its own goes for him where it can reach him: through its
        // allies' ground, or by sea (coalition.js).
        if self.told.at_war && !beside && !targets.iter().any(|target| !target.lawful) {
            for target in self.reachable_targets(&foe) {
                if !placed.contains_key(&target.region) && !self.told.held_off[target.region as usize] {
                    set(&mut targets, &mut placed, target);
                }
            }
        }
        War { own, free, foe, intruded, threatened, targets }
    }

    /// What of the enemy a country at war can go for where none of his ground lies next to its own (coalition.js
    /// reachableTargets): through its co-belligerents' ground first; failing that, his coast nearest its own army.
    fn reachable_targets(&mut self, foe: &[f64]) -> Vec<Target> {
        let owner = self.owner();
        let count = self.regions();
        let mut found: Vec<Target> = Vec::new();
        let add = |reads: &mut Reads, found: &mut Vec<Target>, region: usize| {
            if found.iter().any(|target| target.region == region as u32) || !reads.at_war_with(region) || !reads.rules.takeable(reads.ground, reads.world, owner, region) {
                return;
            }
            found.push(reads.target(region, foe));
        };
        for region in 0..count {
            let holder = self.rules.holder[region];
            if holder == 0 || holder == owner || !self.rules.together(owner, holder) || !self.rules.may_enter(owner, holder) {
                continue;
            }
            for k in 0..self.world.links.of_region[region].len() {
                let link = self.world.links.of_region[region][k] as usize;
                let other = self.world.links.across(link, region as u32) as usize;
                add(self, &mut found, other);
            }
        }
        if !found.is_empty() {
            return found;
        }
        // By sea: where it has a coast of its own to sail from, the enemy's coast nearest its army.
        let f = self.forces;
        let (mut lng, mut lat, mut many) = (0.0, 0.0, 0usize);
        for at in 0..f.count {
            if f.flags[at] & GONE != 0 || f.owner[at] != owner {
                continue;
            }
            lng += f.lng[at];
            lat += f.lat[at];
            many += 1;
        }
        let coastal = |world: &World, region: usize| world.links.coastal[region];
        let own_coast = (0..count).any(|region| coastal(self.world, region) && self.rules.holder[region] == owner);
        if many == 0 || !own_coast {
            return Vec::new();
        }
        let from = [lng / many as f64, lat / many as f64];
        let mut shores: Vec<(f64, usize)> = Vec::new();
        for region in 0..count {
            if !coastal(self.world, region) || !self.at_war_with(region) || !self.rules.takeable(self.ground, self.world, owner, region) {
                continue;
            }
            let at = self.world.regions.facts[region].at;
            shores.push((km_between(from[0], from[1], at[0], at[1], self.measure), region));
        }
        shores.sort_by(|one, other| order_of(one.0 - other.0).then_with(|| one.1.cmp(&other.1)));
        for (_, region) in shores.into_iter().take(SEA_TARGETS_MOST) {
            add(self, &mut found, region);
        }
        found
    }

    /// How a country's war stands (planner.js standingOf), in WEIGHT_NAMES' order: home, taken, ownTowns, foeTowns,
    /// capital, foeCapital, strength, numbers, ownCut, foeCut.
    pub fn standing_of(&mut self) -> [f64; STANDINGS] {
        let owner = self.owner();
        let rules = self.rules;
        let friend = |name: u32| name != 0 && rules.together(owner, name);
        let (mut home_all, mut home_held, mut foe_all, mut foe_held) = (0.0, 0.0, 0.0, 0.0);
        let (mut own_towns, mut own_towns_held, mut foe_towns, mut foe_towns_held) = (0.0, 0.0, 0.0, 0.0);
        for region in 0..self.regions() {
            let lawful = rules.sovereign[region];
            let ours = friend(lawful);
            if !ours && !rules.hostile(owner, lawful) {
                continue;
            }
            let area = self.world.regions.facts[region].area_km2;
            let share = if self.ground.has(self.world, region as u16) { share_of(self.ground, rules, region, &friend) } else if friend(rules.holder[region]) { 1.0 } else { 0.0 };
            if ours {
                home_all += area;
                home_held += area * share;
            } else {
                foe_all += area;
                foe_held += area * share;
            }
            for (capital, holder) in &self.told.towns[region] {
                let weight = if *capital { 3.0 } else { 1.0 };
                if ours {
                    own_towns += weight;
                    if friend(*holder) {
                        own_towns_held += weight;
                    }
                } else {
                    foe_towns += weight;
                    if friend(*holder) {
                        foe_towns_held += weight;
                    }
                }
            }
        }
        let f = self.forces;
        let (mut own, mut foe, mut own_count, mut foe_count, mut own_cut, mut foe_cut) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        for at in 0..f.count {
            if f.flags[at] & GONE != 0 {
                continue;
            }
            let dry = self.told.each[at].0 & DRY != 0;
            if friend(f.owner[at]) {
                own += f.strength[at];
                own_count += 1.0;
                if dry {
                    own_cut += 1.0;
                }
            } else if rules.hostile(owner, f.owner[at]) {
                foe += f.strength[at];
                foe_count += 1.0;
                if dry {
                    foe_cut += 1.0;
                }
            }
        }
        let seat = self.told.seat;
        let mut foe_capital = 0.0;
        for there in &self.told.enemy_seats {
            if *there >= 0 && friend(rules.holder[*there as usize]) {
                foe_capital += 1.0;
            }
        }
        [
            if home_all > 0.0 { home_held / home_all } else { 1.0 },
            if foe_all > 0.0 { foe_held / foe_all } else { 0.0 },
            if own_towns > 0.0 { own_towns_held / own_towns } else { 1.0 },
            if foe_towns > 0.0 { foe_towns_held / foe_towns } else { 0.0 },
            bit(seat < 0 || friend(rules.holder[seat as usize])),
            foe_capital,
            if own + foe > 0.0 { own / (own + foe) } else { 0.5 },
            if own_count + foe_count > 0.0 { own_count / (own_count + foe_count) } else { 0.5 },
            if own_count > 0.0 { own_cut / own_count } else { 0.0 },
            if foe_count > 0.0 { foe_cut / foe_count } else { 0.0 },
        ]
    }

    /// The regions on the way from one to another through ground `open` lets it go through, the fewest borders
    /// (planner.js wayThrough): whether there is one.
    fn way_through(&self, from: usize, to: usize, open: &dyn Fn(usize) -> bool) -> bool {
        if from == to {
            return true;
        }
        let mut came = vec![false; self.regions()];
        came[from] = true;
        let mut edge = vec![from];
        while !edge.is_empty() && !came[to] {
            let mut next = Vec::new();
            for region in &edge {
                for link in &self.world.links.of_region[*region] {
                    let other = self.world.links.across(*link as usize, *region as u32) as usize;
                    if came[other] || !open(other) {
                        continue;
                    }
                    came[other] = true;
                    next.push(other);
                }
            }
            next.sort_unstable();
            edge = next;
        }
        came[to]
    }

    /// The enemy's regions next to its own that could be taken, the weakest held first (planner.js frontier).
    fn frontier(war: &War) -> Vec<Target> {
        let mut targets: Vec<Target> = war.targets.iter().filter(|target| !target.lawful).copied().collect();
        targets.sort_by(|one, other| {
            order_of(one.foe - other.foe)
                .then_with(|| order_of(bit(other.capital) - bit(one.capital)))
                .then_with(|| order_of(bit(other.town) - bit(one.town)))
                .then_with(|| one.region.cmp(&other.region))
        });
        targets
    }

    /// What the commander reads (planner.js situationOf, FEATURE_NAMES' order); or the seat it must be told first.
    pub fn situation_of(&mut self, war: &War, standing: &[f64; STANDINGS]) -> Result<[f64; FEATURES], Need> {
        let owner = self.owner();
        let f = self.forces;
        let targets = Self::frontier(war);
        let mut free = 0.0;
        for at in &war.free {
            free += f.strength[*at] / 100.0;
        }
        let (mut foe_front, mut most, mut empty) = (0.0, 0.0, 0.0);
        for target in &targets {
            foe_front += target.foe;
            if target.foe > most {
                most = target.foe;
            }
            if !(target.foe > 0.0) {
                empty += 1.0;
            }
        }
        let mut inside = 0.0;
        for entry in &war.intruded {
            inside += entry.1;
        }
        let mut wants = 0.0;
        for entry in &war.threatened {
            wants += max(1.0, ceil(entry.km / self.told.line_km));
        }
        // An empty way to his capital: from one of his empty regions on its border.
        let mut gap_to_seat = 0.0;
        for target in &targets {
            if gap_to_seat != 0.0 || target.foe > 0.0 {
                break;
            }
            let seat = self.told.behind[target.region as usize];
            if seat == UNTOLD {
                return Err(Need::SeatBehind(target.region));
            }
            if seat >= 0 {
                let open = |region: usize| (self.enemys(region) && !(war.foe[region] > 0.0)) || region == seat as usize;
                if self.way_through(target.region as usize, seat as usize, &open) {
                    gap_to_seat = 1.0;
                }
            }
        }
        let seat = self.told.seat;
        let mut nearest = f64::INFINITY;
        let (mut own, mut own_strength, mut own_stock, mut foes, mut foe_strength, mut pressing, mut dug) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        for at in 0..f.count {
            if f.flags[at] & GONE != 0 {
                continue;
            }
            let (bits, stock, works) = self.told.each[at];
            if f.owner[at] == owner {
                own += 1.0;
                own_strength += f.strength[at];
                own_stock += stock;
            } else if self.rules.hostile(owner, f.owner[at]) {
                foes += 1.0;
                foe_strength += f.strength[at];
                if bits & (CONQUER | ATTACK) != 0 {
                    pressing += 1.0;
                }
                if works >= 1.0 {
                    dug += 1.0;
                }
                if seat >= 0 && f.region[at] >= 0 {
                    let place = self.world.regions.facts[seat as usize].at;
                    let km = km_between(f.lng[at], f.lat[at], place[0], place[1], self.measure);
                    if km < nearest {
                        nearest = km;
                    }
                }
            }
        }
        let reserve = self.told.reserve;
        let one = |value: f64| clamp(value, 0.0, 1.0);
        let free_count = war.free.len() as f64;
        Ok([
            1.0,
            standing[6],
            standing[7],
            if free + foe_front > 0.0 { free / (free + foe_front) } else { 0.5 },
            standing[0],
            standing[1],
            one(if own > 0.0 { inside / own } else { 0.0 }),
            one(1.0 - nearest / CAPITAL_FAR_KM),
            if !targets.is_empty() { empty / targets.len() as f64 } else { 0.0 },
            gap_to_seat,
            if foe_front > 0.0 { most / foe_front } else { 0.0 },
            one(if free_count > 0.0 { wants / free_count } else if wants > 0.0 { 1.0 } else { 0.0 }),
            standing[8],
            standing[9],
            one(if own > 0.0 { own_stock / (own * self.told.stock_days) } else { 0.0 }),
            one(if own > 0.0 { 1.0 - own_strength / (own * 100.0) } else { 0.0 }),
            one(if foes > 0.0 { 1.0 - foe_strength / (foes * 100.0) } else { 0.0 }),
            if foes > 0.0 { pressing / foes } else { 0.0 },
            if foes > 0.0 { dug / foes } else { 0.0 },
            one(if reserve + own > 0.0 { reserve / (reserve + own) } else { 0.0 }),
        ])
    }

    /// The war read in detail (planner.js detailOf, DETAIL_NAMES' order); or the seat it must be told first.
    pub fn detail_of(&mut self, war: &War, standing: &[f64; STANDINGS]) -> Result<[f64; DETAILS], Need> {
        let owner = self.owner();
        let f = self.forces;
        let measure = self.measure;
        let count = self.regions();
        let mut foe_by: Vec<(u32, f64)> = Vec::new();
        let (mut own, mut foe) = (0.0, 0.0);
        let mut own_in = vec![0.0; count];
        let mut own_dug = vec![0.0; count];
        let mut own_count = vec![0.0; count];
        let mut live: Vec<(usize, f64, bool)> = Vec::new();
        for at in 0..f.count {
            if f.flags[at] & GONE != 0 || f.region[at] < 0 {
                continue;
            }
            let weight = f.strength[at] / 100.0;
            let region = f.region[at] as usize;
            if f.owner[at] == owner {
                own += weight;
                own_in[region] += weight;
                own_dug[region] += min(1.0, or_zero_js(self.told.each[at].2));
                own_count[region] += 1.0;
                live.push((at, weight, true));
            } else if self.rules.hostile(owner, f.owner[at]) {
                foe += weight;
                match foe_by.iter_mut().find(|entry| entry.0 == f.owner[at]) {
                    Some(entry) => entry.1 += weight,
                    None => foe_by.push((f.owner[at], weight)),
                }
                live.push((at, weight, false));
            }
        }
        let total = if own + foe > 0.0 { own + foe } else { 1.0 };
        let rank = &self.told.rank;
        let rank_of = |owner: u32| rank.get(owner as usize).copied().unwrap_or(u32::MAX);
        foe_by.sort_by_key(|entry| rank_of(entry.0));
        let mut strongest = 0u32;
        let mut most = -1.0;
        for (name, weight) in &foe_by {
            if *weight > most {
                most = *weight;
                strongest = *name;
            }
        }
        let seat_at = |world: &World, region: i32| (region >= 0).then(|| world.regions.facts[region as usize].at);
        let seat = seat_at(self.world, self.told.seat);
        let foe_seat = if strongest != 0 {
            if self.told.strongest_seat == UNTOLD {
                return Err(Need::SeatOf(strongest));
            }
            seat_at(self.world, self.told.strongest_seat)
        } else {
            None
        };
        let near = |place: Option<[f64; 2]>, wanted: bool| -> [f64; 3] {
            let mut sums = [0.0; 3];
            let Some(place) = place else { return sums };
            for (at, weight, mine) in &live {
                if *mine != wanted {
                    continue;
                }
                let km = km_between(f.lng[*at], f.lat[*at], place[0], place[1], measure);
                for (k, ring) in RINGS_KM.iter().enumerate() {
                    if km <= *ring {
                        sums[k] += weight;
                    }
                }
            }
            sums.map(|value| clamp(value / total, 0.0, 1.0))
        };
        let mut drive = 0.0;
        if let Some(seat) = seat {
            for (at, weight, mine) in &live {
                if *mine || self.told.each[*at].0 & CONQUER == 0 {
                    continue;
                }
                if km_between(f.lng[*at], f.lat[*at], seat[0], seat[1], measure) <= DRIVE_KM {
                    drive += weight;
                }
            }
        }
        let facts = &self.world.regions.facts;
        let km_to = |region: u32, place: Option<[f64; 2]>| match place {
            Some(place) => {
                let at = facts[region as usize].at;
                clamp(km_between(at[0], at[1], place[0], place[1], measure) / 1000.0, 0.0, 1.0)
            }
            None => 1.0,
        };
        // Its threatened borders, the most threatened first.
        let mut borders: Vec<&Threat> = war.threatened.iter().collect();
        borders.sort_by(|one, other| order_of(other.threat - one.threat).then_with(|| one.region.cmp(&other.region)));
        let mut out = [0.0; DETAILS];
        let mut put = 0;
        let mut push = |value: f64| {
            out[put] = value;
            put += 1;
        };
        for value in near(seat, false) {
            push(value);
        }
        for value in near(seat, true) {
            push(value);
        }
        push(clamp(drive / total, 0.0, 1.0));
        for value in near(foe_seat, true) {
            push(value);
        }
        for value in near(foe_seat, false) {
            push(value);
        }
        for at in 0..3 {
            match borders.get(at) {
                None => [0.0, 0.0, 1.0, 0.0].into_iter().for_each(&mut push),
                Some(entry) => {
                    let region = entry.region as usize;
                    push(clamp(entry.threat / total, 0.0, 1.0));
                    push(clamp(own_in[region] / total, 0.0, 1.0));
                    push(km_to(entry.region, seat));
                    push(if own_count[region] > 0.0 { own_dug[region] / own_count[region] } else { 0.0 });
                }
            }
        }
        // His weakest ground on its border.
        let mut soft: Vec<&Target> = war.targets.iter().filter(|target| !target.lawful).collect();
        soft.sort_by(|one, other| order_of(one.foe - other.foe).then_with(|| one.region.cmp(&other.region)));
        for at in 0..3 {
            match soft.get(at) {
                None => [0.0, 1.0, 0.0, 0.0].into_iter().for_each(&mut push),
                Some(target) => {
                    push(clamp(target.foe / total, 0.0, 1.0));
                    push(km_to(target.region, foe_seat));
                    push(bit(target.town));
                    push(bit(target.capital));
                }
            }
        }
        let mut foe_most = 0.0;
        for value in &war.foe {
            if *value > foe_most {
                foe_most = *value;
            }
        }
        let mut own_most = 0.0;
        for value in &own_in {
            if *value > own_most {
                own_most = *value;
            }
        }
        push(if foe > 0.0 { clamp(foe_most / foe, 0.0, 1.0) } else { 0.0 });
        push(if own > 0.0 { clamp(own_most / own, 0.0, 1.0) } else { 0.0 });
        // (home, taken, strength: how they have moved since its last look.)
        for (k, name) in [0usize, 1, 6].into_iter().enumerate() {
            push(match self.told.last {
                Some(last) => clamp(standing[name] - last[k], -1.0, 1.0),
                None => 0.0,
            });
        }
        push(if !war.own.is_empty() { war.free.len() as f64 / war.own.len() as f64 } else { 0.0 });
        Ok(out)
    }
}

struct Cursor<'a> {
    numbers: &'a [f64],
    at: usize,
}

impl Cursor<'_> {
    fn next(&mut self) -> f64 {
        self.at += 1;
        self.numbers[self.at - 1]
    }

    /// A list: its length, then each.
    fn list(&mut self) -> Vec<f64> {
        let count = self.next() as usize;
        self.at += count;
        self.numbers[self.at - count..self.at].to_vec()
    }
}

/// `value || 0` of a number: NaN and either zero as 0.
#[inline]
fn or_zero_js(value: f64) -> f64 {
    if value.is_nan() || value == 0.0 { 0.0 } else { value }
}

/// What the commander has learnt (plannerPolicy.js; planner.js worthOf): a network, the reading scaled, through a layer
/// of units that are nothing below nothing, to a worth a plan; or a weighted sum of the summary a plan. Kept as the
/// JavaScript reads its arrays: an entry that is not there is 0 where `Number(...) || 0` reads it, and NaN where it is
/// read as it is (the mean and scale).
pub struct Policy {
    pub net: bool,
    pub plans: usize,
    pub mean: Vec<f64>,
    pub scale: Vec<f64>,
    pub hidden: Vec<Vec<f64>>,
    pub hidden_bias: Vec<f64>,
    pub out: Vec<Vec<f64>>,
    pub out_bias: Vec<f64>,
    /// The weighted sum's rows, a plan each.
    pub weights: Vec<Vec<f64>>,
}

impl Policy {
    /// [net 1 or 0, plans, then for a network: mean (length, then each), scale (likewise), hidden rows, then each row
    /// (length, then each), hidden biases (length, then each), out rows, then each (length, then each), out biases
    /// (length, then each); for a weighted sum: rows, then each (length, then each)]. The door has made every entry `||
    /// 0` reads as such already.
    pub fn read(numbers: &[f64]) -> Policy {
        let mut cursor = Cursor { numbers, at: 0 };
        let net = cursor.next() == 1.0;
        let plans = cursor.next() as usize;
        let mut policy = Policy { net, plans, mean: Vec::new(), scale: Vec::new(), hidden: Vec::new(), hidden_bias: Vec::new(), out: Vec::new(), out_bias: Vec::new(), weights: Vec::new() };
        if net {
            policy.mean = cursor.list();
            policy.scale = cursor.list();
            let rows = cursor.next() as usize;
            policy.hidden = (0..rows).map(|_| cursor.list()).collect();
            policy.hidden_bias = cursor.list();
            let rows = cursor.next() as usize;
            policy.out = (0..rows).map(|_| cursor.list()).collect();
            policy.out_bias = cursor.list();
        } else {
            let rows = cursor.next() as usize;
            policy.weights = (0..rows).map(|_| cursor.list()).collect();
        }
        policy
    }

    /// Each plan's worth for a reading (the summary, then the detail where a network reads it), in the policy's order.
    pub fn worth(&self, x: &[f64], features: usize) -> Vec<f64> {
        let at_or = |list: &[f64], at: usize, missing: f64| list.get(at).copied().unwrap_or(missing);
        if self.net {
            let h: Vec<f64> = self
                .hidden
                .iter()
                .enumerate()
                .map(|(unit, row)| {
                    let mut sum = at_or(&self.hidden_bias, unit, 0.0);
                    for at in 0..x.len() {
                        sum += at_or(row, at, 0.0) * ((x[at] - at_or(&self.mean, at, f64::NAN)) / at_or(&self.scale, at, f64::NAN));
                    }
                    if sum > 0.0 { sum } else { 0.0 }
                })
                .collect();
            return (0..self.plans)
                .map(|at| {
                    let row: &[f64] = self.out.get(at).map(|row| row.as_slice()).unwrap_or(&[]);
                    let mut worth = at_or(&self.out_bias, at, 0.0);
                    for unit in 0..h.len() {
                        worth += at_or(row, unit, 0.0) * h[unit];
                    }
                    worth
                })
                .collect();
        }
        (0..self.plans)
            .map(|at| {
                let row: &[f64] = self.weights.get(at).map(|row| row.as_slice()).unwrap_or(&[]);
                let mut worth = 0.0;
                for feature in 0..features.min(x.len()) {
                    worth += at_or(row, feature, 0.0) * x[feature];
                }
                worth
            })
            .collect()
    }
}

/// A look, as the door asks it (ffi.rs fc_plan_read): what it asked for into `out`, or what it stopped for.
/// `out`: [0, then the standing (STANDINGS) where asked, the summary (FEATURES) and detail (DETAILS) where the look is
/// asked, then the war where it or the look is: own, free, the enemy by region (count, then each), intruded (count,
/// then each region, foe), threatened (count, then each region, threat, km, points, then each lng, lat), targets
/// (count, then each region, foe, lawful, town, capital)]; or [1, region] (the seat behind it), [2, owner] (his
/// capital's seat).
pub fn read(reads: &mut Reads, out: &mut Vec<f64>) {
    out.clear();
    let what = reads.told.what;
    let war = (what & (WHAT_WAR | WHAT_LOOK) != 0).then(|| reads.read_war());
    let standing = (what & (WHAT_STANDING | WHAT_LOOK) != 0).then(|| reads.standing_of());
    let mut look = None;
    if what & WHAT_LOOK != 0 {
        let (war, standing) = (war.as_ref().unwrap(), standing.as_ref().unwrap());
        let read = reads.situation_of(war, standing).and_then(|features| reads.detail_of(war, standing).map(|detail| (features, detail)));
        match read {
            Ok(both) => look = Some(both),
            Err(need) => {
                match need {
                    Need::SeatBehind(region) => out.extend_from_slice(&[1.0, region as f64]),
                    Need::SeatOf(owner) => out.extend_from_slice(&[2.0, owner as f64]),
                }
                return;
            }
        }
    }
    out.push(0.0);
    if let Some(standing) = standing {
        out.extend_from_slice(&standing);
    }
    if let Some((features, detail)) = look {
        out.extend_from_slice(&features);
        out.extend_from_slice(&detail);
    }
    if let Some(war) = war {
        out.push(war.own.len() as f64);
        out.push(war.free.len() as f64);
        out.push(war.foe.len() as f64);
        out.extend_from_slice(&war.foe);
        out.push(war.intruded.len() as f64);
        for (region, foe) in &war.intruded {
            out.extend_from_slice(&[*region as f64, *foe]);
        }
        out.push(war.threatened.len() as f64);
        for entry in &war.threatened {
            out.extend_from_slice(&[entry.region as f64, entry.threat, entry.km, entry.path.len() as f64]);
            for place in &entry.path {
                out.extend_from_slice(place);
            }
        }
        out.push(war.targets.len() as f64);
        for target in &war.targets {
            out.extend_from_slice(&[target.region as f64, target.foe, bit(target.lawful), bit(target.town), bit(target.capital)]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_network_and_a_weighted_sum_give_the_javascripts_sums() {
        // Two readings, two hidden units, two plans: mean [0, 1], scale [1, 2].
        let net = Policy::read(&[1.0, 2.0, 2.0, 0.0, 1.0, 2.0, 1.0, 2.0, 2.0, 2.0, 0.5, -1.0, 2.0, 1.0, 1.0, 2.0, 0.1, -5.0, 2.0, 2.0, 1.0, -1.0, 2.0, 0.0, 3.0, 2.0, 0.25, 0.0]);
        let x = [1.0, 3.0];
        let scaled = [(1.0 - 0.0) / 1.0, (3.0 - 1.0) / 2.0];
        let h0 = { let sum = 0.1 + 0.5 * scaled[0] - scaled[1]; if sum > 0.0 { sum } else { 0.0 } };
        let h1 = { let sum = -5.0 + 1.0 * scaled[0] + 1.0 * scaled[1]; if sum > 0.0 { sum } else { 0.0 } };
        let worth = net.worth(&x, 1);
        assert_eq!(worth, vec![0.25 + 1.0 * h0 - h1, 0.0 + 0.0 * h0 + 3.0 * h1]);
        // (A reading the network has no mean for is NaN, as `x - undefined` is: every unit's sum is NaN, and a unit is
        // its sum only where that is above nothing.)
        assert_eq!(net.worth(&[1.0, 3.0, 4.0], 1), vec![0.25, 0.0]);
        // A weighted sum reads the summary alone.
        let sum = Policy::read(&[0.0, 2.0, 2.0, 2.0, 1.0, 2.0, 1.0, -1.0]);
        assert_eq!(sum.worth(&[3.0, 4.0, 100.0], 2), vec![3.0 + 8.0, -3.0]);
    }
}
