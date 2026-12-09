/*! Open Historia — forces core: the run's formations as arrays © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The formations of a run (run.js `run.troops`), a column for each thing the core asks of
// them, a row for each formation in the order of the run's list. The door writes them from
// the run's formations whenever it files them (run.js index: the morning, after the troops
// are called up, and after they have moved), and the parts of the day the core works out read
// them from here. Owners are the ground's own numbers (ground.js ownerOf: one registry for
// the run).

use crate::sheet::Sheet;

/// Its `flags`.
pub const GONE: u8 = 1;

#[derive(Default)]
pub struct Forces {
    pub count: usize,
    pub lng: Vec<f64>,
    pub lat: Vec<f64>,
    /// The region it stands in; -1 at sea, or nowhere.
    pub region: Vec<i32>,
    pub owner: Vec<u32>,
    pub flags: Vec<u8>,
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
