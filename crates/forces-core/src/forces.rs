/*! Open Historia — forces core: the run's formations as arrays © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The formations of a run (run.js `run.troops`), a column for each thing the core asks of
// them, a row for each formation in the order of the run's list: one store a run, kept across
// its days (store.js). The door writes where each stands whenever the run files them (run.js
// index: the morning, after the troops are called up, and after they have moved), and the
// parts of the day the core works out read them from here. Owners are the ground's own numbers
// (ground.js ownerOf: one registry for the run).
//
// The day's taking (taking.rs) reads more of each (`resize_all`): its mode, strength, brush,
// how far it went today and from where, written as it begins; and what each keeps through the
// run for its taking (the way it faces, where it stood and how broadly, the clock it last laid
// at, where its parts ended the day), which is the core's alone: written by the taking, kept
// here from day to day (a row added starts with none), copied out only for a checkpoint.

use crate::sheet::Sheet;

/// Its `flags`: gone; broken (falling back); in a fight or pinned today; supplied (stock, or a drive); withdrawing.
pub const GONE: u8 = 1;
pub const OUT: u8 = 2;
pub const FOUGHT: u8 = 4;
pub const SUPPLIED: u8 = 8;
pub const BACK: u8 = 16;
/// Its `flags2`: what it keeps for its taking is there: the way it faces, where it stood, where its parts ended.
pub const FACING: u8 = 1;
pub const STOOD: u8 = 2;
pub const PARTS_KEPT: u8 = 4;

#[derive(Default)]
pub struct Forces {
    pub count: usize,
    pub lng: Vec<f64>,
    pub lat: Vec<f64>,
    /// The region it stands in; -1 at sea, or nowhere.
    pub region: Vec<i32>,
    pub owner: Vec<u32>,
    pub flags: Vec<u8>,
    // ---- what the taking reads (resize_all) ----
    /// taking.rs MODE_*: 1 conquer, 2 defend, 3 attack, 0 any other.
    pub mode: Vec<u8>,
    pub strength: Vec<f64>,
    /// Its troop type's brush (1 an ordinary formation's).
    pub brush: Vec<f64>,
    /// How far it went today (NaN where it was not told).
    pub moved: Vec<f64>,
    /// Where its day began, where it came ashore (`from_region` -1: where it is).
    pub from_lng: Vec<f64>,
    pub from_lat: Vec<f64>,
    pub from_region: Vec<i32>,
    /// Its id's number (taking.rs Taking ids).
    pub id: Vec<u32>,
    pub flags2: Vec<u8>,
    /// [x, y] each: the way it faces.
    pub facing: Vec<f64>,
    /// [lng, lat, km] each, as rounded where it stood.
    pub stood: Vec<f64>,
    pub laid_on: Vec<f64>,
    /// The day its parts ended where they are, and where: [lng, lat] for each of up to four.
    pub part_day: Vec<f64>,
    pub part_count: Vec<u8>,
    pub part_ends: Vec<f64>,
}

impl Forces {
    /// Room for so many formations, every column as long (what was in them is to be written again).
    pub fn resize(&mut self, count: usize) {
        self.count = count;
        self.lng.resize(count, 0.0);
        self.lat.resize(count, 0.0);
        self.region.resize(count, -1);
        self.owner.resize(count, 0);
        self.flags.resize(count, 0);
    }

    /// The same, the columns the taking reads with them.
    pub fn resize_all(&mut self, count: usize) {
        self.resize(count);
        self.mode.resize(count, 0);
        self.strength.resize(count, 0.0);
        self.brush.resize(count, 1.0);
        self.moved.resize(count, f64::NAN);
        self.from_lng.resize(count, 0.0);
        self.from_lat.resize(count, 0.0);
        self.from_region.resize(count, -1);
        self.id.resize(count, 0);
        self.flags2.resize(count, 0);
        self.facing.resize(count * 2, 0.0);
        self.stood.resize(count * 3, 0.0);
        self.laid_on.resize(count, f64::NAN);
        self.part_day.resize(count, f64::NAN);
        self.part_count.resize(count, 0);
        self.part_ends.resize(count * 8, 0.0);
    }

    /// Where one formation now stands and whether it is gone or broken, as a part of the day the door works out moved it
    /// (store.js place): the other flags are left as they were. A row not yet in the store is left to the next sync.
    pub fn place(&mut self, at: usize, lng: f64, lat: f64, region: i32, bits: u8) {
        if at >= self.count {
            return;
        }
        self.lng[at] = lng;
        self.lat[at] = lat;
        self.region[at] = region;
        self.flags[at] = (self.flags[at] & !(GONE | OUT)) | (bits & (GONE | OUT));
    }

    /// The columns of where each stands and whose it is lent to a part of the day for a call, and taken back by the same
    /// call (swapped, never copied): the part reads and moves the store's own (march.rs, fight.rs). `flags` too where
    /// the part reads only GONE and OUT of them.
    pub fn lend(&mut self, lng: &mut Vec<f64>, lat: &mut Vec<f64>, region: &mut Vec<i32>, owner: &mut Vec<u32>, flags: Option<&mut Vec<u8>>) {
        std::mem::swap(&mut self.lng, lng);
        std::mem::swap(&mut self.lat, lat);
        std::mem::swap(&mut self.region, region);
        std::mem::swap(&mut self.owner, owner);
        if let Some(flags) = flags {
            std::mem::swap(&mut self.flags, flags);
        }
    }

    /// Whether a formation is filed by place: not gone, and on land (run.js index).
    #[inline]
    pub fn filed(&self, at: usize) -> bool {
        self.flags[at] & GONE == 0 && self.region[at] >= 0
    }

    /// Every formation filed by the square it stands in, by its place in the run's list (nearby.js fileNearby).
    pub fn file(&self, sheet: &mut Sheet) {
        for at in 0..self.count {
            if self.filed(at) {
                sheet.add(at as u32, self.lng[at], self.lat[at], self.owner[at]);
            }
        }
    }
}
