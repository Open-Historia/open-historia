/*! Open Historia — forces core: no two formations on one place, ever © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of what separation.js placeApart and keepApart were: the first free place of the golden spiral round a place
// on ground that will do, and things standing on the map kept apart, each where it stands where that is free, else so
// placed. separation.js (keepRunApart, seatForces, keepApart) and naval.js are its doors.
//
// The kinds of ground a thing may be put on cross as data, never as a test asked of the door (the owner's ruling: mods
// change war rules through data alone): at sea; on land; on land its owner may stand on (rules.rs may_stand: by owner,
// whether it falls back, whether its order lets it trespass); on the same side of every border as a place (who holds
// the ground there, ground.js holderAt, or who holds the region by a table the door tells).
//
// Sum for sum as separation.js was: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::globe::{cosine_of_latitude, home_lng, km_between, spiral_step, Measure, KM_PER_DEGREE, RAD};
use crate::ground::Ground;
use crate::num::{max, min};
use crate::rules::Rules;
use crate::sheet::Sheet;
use std::sync::OnceLock;

// How many places of the spiral are looked at for each kind of ground, at each spacing.
pub const SPIRAL_TRIES: usize = 1024;
// How many times the spiral is drawn tighter, by halves, where the ground has no room at the rule's distance.
const HALVINGS: u32 = 12;
// Things are filed by squares of a hundredth of a degree: whether a place is free is asked within a few hundred metres.
const APART_SQUARE_DEGREES: f64 = 0.01;
// How many spirals' regions the map keeps at most: past them, all are let go and found again.
const SPIRALS_KEPT_MOST: usize = 4096;

/// The places of the golden spiral looked at, worked out once: [east, north] of each, in steps of its spacing.
fn spiral() -> &'static [[f64; 2]] {
    static SPIRAL: OnceLock<Vec<[f64; 2]>> = OnceLock::new();
    SPIRAL.get_or_init(|| (0..=SPIRAL_TRIES).map(|index| spiral_step(index as f64, 0.0, 0.0)).collect())
}

#[inline]
fn spiral_at(index: usize) -> [f64; 2] {
    if index <= SPIRAL_TRIES { spiral()[index] } else { spiral_step(index as f64, 0.0, 0.0) }
}

/// A number's bits as a key, as JavaScript writes the number: -0 and 0 the same.
#[inline]
fn bits(value: f64) -> u64 {
    (value + 0.0).to_bits()
}

/// The places so many kilometres east and north of one place (globe.rs offset_by, its divisors worked out once: the same
/// sums).
struct Around {
    at: [f64; 2],
    flat: bool,
    across: f64,
    up: f64,
}

impl Around {
    fn of(at: [f64; 2], measure: &Measure) -> Around {
        if measure.flat {
            return Around { at, flat: true, across: measure.scale, up: measure.scale };
        }
        let per_degree = KM_PER_DEGREE * (if measure.factor > 0.0 { measure.factor } else { 1.0 });
        Around { at, flat: false, across: per_degree * max(0.05, cosine_of_latitude(at[1] * RAD)), up: per_degree }
    }

    #[inline]
    fn place(&self, east_km: f64, north_km: f64) -> [f64; 2] {
        if self.flat {
            return [self.at[0] + east_km / self.across, self.at[1] + north_km / self.up];
        }
        [home_lng(self.at[0] + east_km / self.across), self.at[1] + north_km / self.up]
    }
}

/// Which side of every border a place must be on.
#[derive(Clone, Copy)]
pub enum Side {
    Any,
    /// Held, where it lies, by this owner (ground.js holderAt: its painted ground, else its region's holder).
    Ground(u32),
    /// Its region held by this one in the table the door tells (by region).
    Table(u32),
}

/// A kind of ground a thing may be put on.
#[derive(Clone, Copy)]
pub struct Fit {
    pub sea: bool,
    /// On ground this owner may stand on: (owner, falling back, trespassing).
    pub stands: Option<(u32, bool, bool)>,
    pub side: Side,
}

impl Fit {
    pub const SEA: Fit = Fit { sea: true, stands: None, side: Side::Any };
    pub const LAND: Fit = Fit { sea: false, stands: None, side: Side::Any };
}

/// What the kinds of ground are read by: the map, the ground, the rules, the door's table by region.
pub struct Reads<'a> {
    pub world: &'a mut World,
    pub ground: Option<&'a mut Ground>,
    pub rules: Option<&'a Rules>,
    pub table: &'a [u32],
    pub measure: &'a Measure,
}

impl Reads<'_> {
    /// Whether a place in a region is ground that will do.
    fn fits(&mut self, fit: &Fit, place: [f64; 2], region: i32) -> bool {
        if fit.sea {
            return region < 0;
        }
        if region < 0 {
            return false;
        }
        if let Some((owner, back, trespass)) = fit.stands {
            if !self.rules.is_some_and(|rules| rules.may_stand(owner, back, trespass, region as usize)) {
                return false;
            }
        }
        match fit.side {
            Side::Any => true,
            Side::Ground(side) => self.ground.as_deref_mut().is_some_and(|ground| owner_at(ground, place[0], place[1], region) == side),
            Side::Table(side) => self.table.get(region as usize).copied().unwrap_or(0) == side,
        }
    }
}

/// Who holds a place of a region, as an owner's number (ground.js holderAt).
#[inline]
pub fn owner_at(ground: &mut Ground, lng: f64, lat: f64, region: i32) -> u32 {
    let hold = ground.hold_at(lng, lat, region);
    if hold < 0 {
        0
    } else if hold == 0 {
        ground.base_of(region as u16)
    } else {
        ground.names[hold as usize]
    }
}

/// What of the spiral round one place has been found taken or not to do, kept while it stays so: by the place, a word
/// for the kinds of ground (`ground`), the pass and the spacing, the index the next look there begins at.
pub type Memo = HashMap<(u64, u64, u64, u32, u64), usize>;

/// A search of the spiral round a place (separation.js placeApart).
pub struct Search<'a> {
    pub at: [f64; 2],
    pub steps: &'a [f64],
    pub fits: &'a [Fit],
    pub least: f64,
    pub tries: usize,
    pub closer: bool,
    pub ground: u64,
}

/// The first place of the golden spiral round `at` on ground that will do and free: for each kind of ground in turn
/// (best first), at each spacing in turn (widest first), its places out from the first. `free(world, lng, lat, km)`
/// whether nobody stands within km of a place. With `closer`, where none is, the spiral is drawn tighter by halves on
/// the last kind of ground, a place free at as much less as it is drawn tighter; else, or where even that finds none,
/// None. `reached` is told the km the place found is free at.
pub fn place_apart(reads: &mut Reads, search: &Search, free: &mut dyn FnMut(&mut World, f64, f64, f64) -> bool, memo: &mut Memo, reached: &mut f64) -> Option<[f64; 2]> {
    let mut look = |reads: &mut Reads, fit: &Fit, step: f64, km: f64, pass: u32| -> Option<[f64; 2]> {
        let key = (bits(search.at[0]), bits(search.at[1]), search.ground, pass, bits(step));
        let mut first = memo.get(&key).copied().unwrap_or(1);
        let kept = (bits(search.at[0]), bits(search.at[1]), bits(step));
        if reads.world.spirals.len() >= SPIRALS_KEPT_MOST && !reads.world.spirals.contains_key(&kept) {
            reads.world.spirals.clear();
        }
        let around = Around::of(search.at, reads.measure);
        // (Taken out of the map's keeping while it is looked along, and put back.)
        let mut regions = reads.world.spirals.remove(&kept).unwrap_or_default();
        let mut found = None;
        let mut index = first;
        while index <= search.tries {
            if regions.len() <= index {
                regions.resize(index + 1, -2);
            }
            let mut region = regions[index];
            // (A place of it already known to be on the wrong side of the shore will not do: not looked at.)
            if region != -2 && fit.sea != (region < 0) {
                first = index + 1;
                index += 1;
                continue;
            }
            let [east, north] = spiral_at(index);
            let place = around.place(east * step, north * step);
            if region == -2 {
                region = reads.world.places.region_at(place[0], place[1]);
                regions[index] = region;
            }
            if reads.fits(fit, place, region) && free(reads.world, place[0], place[1], km) {
                found = Some(place);
                break;
            }
            first = index + 1;
            index += 1;
        }
        reads.world.spirals.insert(kept, regions);
        if let Some(place) = found {
            memo.insert(key, index);
            *reached = km;
            return Some(place);
        }
        memo.insert(key, first);
        None
    };
    for (pass, fit) in search.fits.iter().enumerate() {
        for &step in search.steps {
            if let Some(place) = look(reads, fit, step, search.least, pass as u32) {
                return Some(place);
            }
        }
    }
    let last = search.fits.last()?;
    if !search.closer {
        return None;
    }
    let mut step = search.steps.iter().copied().fold(f64::INFINITY, min);
    let mut km = search.least;
    for halving in 0..HALVINGS {
        step /= 2.0;
        km /= 2.0;
        if let Some(place) = look(reads, last, step, km, 1000 + halving) {
            return Some(place);
        }
    }
    None
}

/// A thing to be kept apart, and the kinds of ground it may be put on.
pub struct Thing {
    pub at: [f64; 2],
    pub kind: Kind,
}

/// The kinds of ground a thing may be put on, best first, and the word for them its searches are kept by.
#[derive(Clone, Copy)]
pub enum Kind {
    /// At sea only.
    Sea,
    /// On land, anywhere.
    Land,
    /// A run's formation ashore (separation.js keepRunApart): on ground it may stand on, on the same side of every
    /// border as where it stands (in its region); else on ground it may stand on; else on the same side.
    Ashore { region: i32, owner: u32, back: bool, trespass: bool },
    /// A world's formation as a game first has it (separation.js seatForces): on ground of the same holder, by the
    /// door's table, as where it stands; at sea, at sea.
    Seated,
}

impl Kind {
    fn ground(&self) -> u64 {
        match *self {
            Kind::Sea => 1 << 62,
            Kind::Land => 1 << 61,
            Kind::Ashore { region, .. } if region < 0 => 1 << 62,
            Kind::Ashore { owner, back, trespass, .. } => ((owner as u64) << 2) | ((back as u64) << 1) | trespass as u64,
            Kind::Seated => 1 << 60,
        }
    }

    fn fits(&self, reads: &mut Reads, at: [f64; 2]) -> Vec<Fit> {
        match *self {
            Kind::Sea => vec![Fit::SEA],
            Kind::Land => vec![Fit::LAND],
            Kind::Ashore { region, owner, back, trespass } => {
                if region < 0 {
                    return vec![Fit::SEA];
                }
                let side = reads.ground.as_deref_mut().map_or(0, |ground| owner_at(ground, at[0], at[1], region));
                let stands = Some((owner, back, trespass));
                vec![Fit { sea: false, stands, side: Side::Ground(side) }, Fit { sea: false, stands, side: Side::Any }, Fit { sea: false, stands: None, side: Side::Ground(side) }]
            }
            Kind::Seated => {
                let own = reads.world.places.region_at(at[0], at[1]);
                if own < 0 {
                    return vec![Fit::SEA];
                }
                vec![Fit { sea: false, stands: None, side: Side::Table(reads.table.get(own as usize).copied().unwrap_or(0)) }]
            }
        }
    }
}

/// Things standing on the map kept apart (separation.js keepApart): each in the order given stands where it is where
/// nobody laid down before it stands within `apart_km`, else at the place place_apart finds round it. Where the ground
/// round it has no room at `apart_km` and the place found is free only closer, one whose own place is free at half that
/// stays where it is. `steps` the spacings each spiral is drawn at, widest first. Returns the things moved, in order:
/// (its place in the list, where it now stands, the region that is in).
pub fn keep_apart(reads: &mut Reads, metric: Option<(&[f64], &[f64], f64)>, things: &[Thing], apart_km: f64, steps: &[f64]) -> Vec<(u32, [f64; 2], i32)> {
    let mut sheet = Sheet::new(reads.measure, metric, APART_SQUARE_DEGREES);
    let mut places: Vec<[f64; 2]> = things.iter().map(|thing| thing.at).collect();
    let mut memo = Memo::default();
    let mut moved = Vec::new();
    let measure = reads.measure;
    let free_of = |sheet: &mut Sheet, places: &[[f64; 2]], lng: f64, lat: f64, km: f64| {
        let count = sheet.near(lng, lat, km);
        for k in 0..count {
            let other = places[sheet.out[k] as usize];
            if km_between(lng, lat, other[0], other[1], measure) < km {
                return false;
            }
        }
        true
    };
    for (at, thing) in things.iter().enumerate() {
        let [lng, lat] = thing.at;
        if !lng.is_finite() || !lat.is_finite() {
            continue;
        }
        if !free_of(&mut sheet, &places, lng, lat, apart_km) {
            let mut reached = apart_km;
            let fits = thing.kind.fits(reads, thing.at);
            let search = Search { at: thing.at, steps, fits: &fits, least: apart_km, tries: SPIRAL_TRIES, closer: true, ground: thing.kind.ground() };
            let place = {
                let mut free = |_: &mut World, x: f64, y: f64, km: f64| free_of(&mut sheet, &places, x, y, km);
                place_apart(reads, &search, &mut free, &mut memo, &mut reached)
            };
            if let Some(place) = place {
                if !(reached < apart_km && free_of(&mut sheet, &places, lng, lat, reached / 2.0)) {
                    places[at] = place;
                    moved.push((at as u32, place, reads.world.places.region_at(place[0], place[1])));
                }
            }
        }
        sheet.add(at as u32, places[at][0], places[at][1], 0);
    }
    moved
}

/// Things as the door tells them: [lng, lat, kind (0 at sea, 1 on land, 2 a run's formation ashore, 3 a world's as a
/// game first has it), region, owner, falling back, trespassing] each.
pub fn things_of(numbers: &[f64]) -> Vec<Thing> {
    numbers
        .chunks_exact(7)
        .map(|each| {
            let kind = match each[2] as i32 {
                0 => Kind::Sea,
                1 => Kind::Land,
                2 => Kind::Ashore { region: each[3] as i32, owner: each[4] as u32, back: each[5] == 1.0, trespass: each[6] == 1.0 },
                _ => Kind::Seated,
            };
            Thing { at: [each[0], each[1]], kind }
        })
        .collect()
}

/// Who stands near a place, for the places formations are sent to (tasks.js standApart): the run's formations filed
/// by squares (its sheet, each thing numbered as `others` has it), or where the map is measured its own way by region
/// (`by_offsets`, `by_list`: a region's from its offset to the next's). `others` [lng, lat, passed over] each: passed
/// over where it is gone, at sea, or going somewhere itself.
pub struct Near<'a> {
    pub sheet: Option<&'a mut Sheet>,
    pub others: &'a [f64],
    pub by_offsets: &'a [i32],
    pub by_list: &'a [i32],
    pub reach: f64,
}

/// One whose move ends at a place, as the door tells it: where (`end`), the place it was given for that end the day
/// before (`kept`), and whose it is, whether it falls back, whether its order lets it trespass.
pub struct Ending {
    pub end: [f64; 2],
    pub kept: Option<[f64; 2]>,
    pub owner: u32,
    pub back: bool,
    pub trespass: bool,
}

/// Where each move ends, held apart (tasks.js standApart): in the order given, each keeps its end where nobody given a
/// place before it, nor anybody standing near, is within `apart` of it; else the place it was given the day before,
/// where that is free; else the first free place of the spiral round its end, at `spacing` then `apart`, APART_TRIES
/// out, on ground it may stand on of the same country's land as its end, then on any ground it may stand on; else the
/// nearest free at `least`, however far out. Each (0 its end, 1 the place kept, 2 a place found; that place).
pub fn stand_apart(reads: &mut Reads, near: &mut Near, endings: &[Ending], spacing: f64, apart: f64, least: f64, tries: usize) -> Vec<(u8, [f64; 2])> {
    let measure = reads.measure;
    let flat = measure.flat;
    let cell = apart / (if flat { if measure.scale > 0.0 { measure.scale } else { crate::globe::KM_PER_DEGREE } } else { crate::globe::KM_PER_DEGREE * (if measure.factor > 0.0 { measure.factor } else { 1.0 }) });
    let mut given: HashMap<(i64, i64), Vec<[f64; 2]>> = HashMap::default();
    let mut found: Vec<i32> = Vec::new();
    // (Whether another's place, or one standing still, is within `km` of a place.)
    let mut taken = |world: &mut World, given: &HashMap<(i64, i64), Vec<[f64; 2]>>, lng: f64, lat: f64, km: f64| -> bool {
        let row = crate::num::floor(lat / cell);
        let column = crate::num::floor(lng / cell);
        let wide = if flat { 1.0 } else { crate::num::ceil(1.0 / crate::num::max(0.05, crate::globe::cosine_of_degrees(min(89.0, lat.abs() + cell)))) };
        let mut up = -1.0;
        while up <= 1.0 {
            let mut across = -wide;
            while across <= wide {
                if let Some(places) = given.get(&((column + across) as i64, (row + up) as i64)) {
                    for place in places {
                        if km_between(lng, lat, place[0], place[1], measure) < km {
                            return true;
                        }
                    }
                }
                across += 1.0;
            }
            up += 1.0;
        }
        let others = near.others;
        let close = |id: usize| others[id * 3 + 2] != 1.0 && km_between(lng, lat, others[id * 3], others[id * 3 + 1], measure) < km;
        if let Some(sheet) = near.sheet.as_deref_mut() {
            let count = sheet.near(lng, lat, near.reach);
            for k in 0..count {
                if close(sheet.out[k] as usize) {
                    return true;
                }
            }
        } else {
            world.places.regions_near(lng, lat, near.reach, &mut found);
            for region in &found {
                let r = *region as usize;
                if r + 1 >= near.by_offsets.len() {
                    continue;
                }
                for at in near.by_offsets[r]..near.by_offsets[r + 1] {
                    if close(near.by_list[at as usize] as usize) {
                        return true;
                    }
                }
            }
        }
        false
    };
    let mut roomy = Memo::default();
    let mut crowded = Memo::default();
    let mut out = Vec::with_capacity(endings.len());
    for ending in endings {
        let end = ending.end;
        let mut place = (0u8, end);
        let free = !taken(reads.world, &given, end[0], end[1], apart);
        if !free {
            if let Some(kept) = ending.kept {
                if !taken(reads.world, &given, kept[0], kept[1], apart) {
                    place = (1, kept);
                }
            }
        }
        if !free && place.0 == 0 {
            let region = reads.world.places.region_at(end[0], end[1]);
            let side = if region >= 0 { reads.table.get(region as usize).copied().unwrap_or(0) } else { 0 };
            let stands = Some((ending.owner, ending.back, ending.trespass));
            let fits = [Fit { sea: false, stands, side: Side::Table(side) }, Fit { sea: false, stands, side: Side::Any }];
            let ground = Kind::Ashore { region: 0, owner: ending.owner, back: ending.back, trespass: ending.trespass }.ground();
            let mut reached = 0.0;
            let mut free = |world: &mut World, x: f64, y: f64, km: f64| !taken(world, &given, x, y, km);
            let roomy_search = Search { at: end, steps: &[spacing, apart], fits: &fits, least: apart, tries, closer: false, ground };
            let crowded_search = Search { at: end, steps: &[least], fits: &fits, least, tries: SPIRAL_TRIES, closer: true, ground };
            if let Some(at) = place_apart(reads, &roomy_search, &mut free, &mut roomy, &mut reached).or_else(|| place_apart(reads, &crowded_search, &mut free, &mut crowded, &mut reached)) {
                place = (2, at);
            }
        }
        let at = place.1;
        given.entry((crate::num::floor(at[0] / cell) as i64, crate::num::floor(at[1] / cell) as i64)).or_default().push(at);
        out.push(place);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::globe::offset_by;

    #[test]
    fn the_spiral_round_a_place_is_offset_by_the_same_sums() {
        for measure in [Measure::PLAIN, Measure::new(true, 3.5, 1.0), Measure::new(false, 0.0, 1.7)] {
            for at in [[0.0, 0.0], [-179.99, 64.2], [179.95, -88.5], [12.25, 47.5]] {
                let around = Around::of(at, &measure);
                for index in [1, 2, 17, 1024, 1500] {
                    for step in [1.0, 0.125, 6.5] {
                        let [east, north] = spiral_at(index);
                        let one = around.place(east * step, north * step);
                        let other = offset_by(at[0], at[1], east * step, north * step, &measure);
                        assert_eq!((one[0].to_bits(), one[1].to_bits()), (other[0].to_bits(), other[1].to_bits()));
                    }
                }
            }
        }
    }

    #[test]
    fn may_stand_reads_the_rules() {
        let mut rules = Rules::default();
        rules.set_owners(4);
        rules.set_regions(3);
        // Owner 1 at war with 2; 3 gave 1 leave; region 0 is 2's, 1 is 3's, 2 is barred.
        rules.hostile[4 + 2] = 1;
        rules.feeds[4 + 3] = 1;
        rules.holder = vec![2, 3, 1];
        rules.land = vec![2, 3, 1];
        rules.barred[2] = 1;
        assert!(rules.may_stand(1, false, false, 0), "an enemy's");
        assert!(rules.may_stand(1, false, false, 1), "one that gave leave");
        assert!(!rules.may_stand(1, false, true, 2), "never where nobody goes");
        assert!(!rules.may_stand(3, false, false, 0), "not a stranger's");
        assert!(rules.may_stand(3, false, true, 0), "but trespassing");
        rules.said[0] = crate::rules::SAID_SETTLED;
        rules.said_to[0] = 2;
        assert!(!rules.may_stand(1, false, false, 0), "settled on its enemy");
        assert!(rules.may_stand(1, true, false, 0), "but falling back");
    }
}
