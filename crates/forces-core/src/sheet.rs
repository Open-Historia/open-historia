/*! Open Historia — forces core: what stands near a place, found by a sheet of squares © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of what src/runtime/forces/nearby.js was (sheetOf): the map as a sheet of squares,
// `degrees` a side, each thing filed in the square it stands in (by its number: the caller
// keeps the things themselves). Asked of a place and a distance, it gives every thing filed in
// a square that comes within that distance of the place: all that are, and few that are not:
// square by square, from the south-west, and in each in the order they were filed, the same on
// every machine.
//
// A world projection measured its own way (globe.js metric) is filed by the fewest kilometres a
// degree of it is anywhere; where even that cannot be told, everything filed is near everything.
//
// A view of the squares (nearWhere) keeps of each square only the things a table by owner says
// yes to (a country's enemies among a base's hundreds of its own), found the first time a
// square is asked of in that view and let go, with its table, when anything more is filed.

use crate::fast::HashMap;
use crate::globe::{KM_PER_DEGREE, Measure, cosine_of_degrees, home_lng, unwrap_lng};
use crate::num::{floor, max, min, round};

pub const SQUARE_DEGREES: f64 = 0.25;

/// The fewest kilometres a degree of a world projection is anywhere on it, across and up; None where its tables say
/// nothing that can be gone by (nearby.js leastOfMetric).
pub fn least_of_metric(kx: &[f64], m: &[f64], step: f64) -> Option<(f64, f64)> {
    let mut across = f64::INFINITY;
    for km in kx {
        if *km > 0.0 && *km < across {
            across = *km;
        }
    }
    let mut up = f64::INFINITY;
    let mut row = 0;
    while row + 1 < m.len() {
        let km = (m[row + 1] - m[row]) / step;
        if km > 0.0 && km < up {
            up = km;
        }
        row += 1;
    }
    if across.is_finite() && up.is_finite() { Some((across, up)) } else { None }
}

pub struct Sheet {
    degrees: f64,
    columns: f64,
    flat: bool,
    per_degree: f64,
    /// A world projection's fewest kilometres a degree, across and up.
    metric: Option<(f64, f64)>,
    /// A world projection whose tables say nothing: everything filed is near everything.
    everything: bool,
    all: Vec<u32>,
    squares: HashMap<i64, Vec<u32>>,
    owners: Vec<u32>,
    views: HashMap<u32, HashMap<i64, Option<Vec<u32>>>>,
    tables: HashMap<u32, Vec<u8>>,
    keys: Vec<i64>,
    /// The columns of a row squares_near goes along, the same for every row.
    along: Vec<f64>,
    pub out: Vec<u32>,
}

/// A square's number as a key (a whole number, well within an i64; -0 and 0 the same square, as a JavaScript Map has
/// them).
#[inline]
fn key_of(value: f64) -> i64 {
    value as i64
}

impl Sheet {
    /// A sheet on a map's measure. `metric`: a world projection's (kx, m, step), whose tables are read for the fewest
    /// kilometres a degree.
    pub fn new(measure: &Measure, metric: Option<(&[f64], &[f64], f64)>, degrees: f64) -> Sheet {
        let least = metric.and_then(|(kx, m, step)| least_of_metric(kx, m, step));
        let everything = metric.is_some() && least.is_none();
        let per_degree = if measure.flat { measure.scale } else { KM_PER_DEGREE * measure.factor };
        Sheet {
            degrees,
            columns: round(360.0 / degrees),
            flat: measure.flat,
            per_degree,
            metric: least,
            everything,
            all: Vec::new(),
            squares: HashMap::default(),
            owners: Vec::new(),
            views: HashMap::default(),
            tables: HashMap::default(),
            keys: Vec::new(),
            along: Vec::new(),
            out: Vec::new(),
        }
    }

    pub fn everything(&self) -> bool {
        self.everything
    }

    #[inline]
    fn row_of(&self, lat: f64) -> f64 {
        floor(lat / self.degrees)
    }

    #[inline]
    fn column_of(&self, lng: f64) -> f64 {
        floor((if self.flat { lng } else { home_lng(lng) }) / self.degrees)
    }

    #[inline]
    fn wrap(&self, column: f64) -> f64 {
        let columns = self.columns;
        // (A whole column of a sheet of an even number of columns, as whole numbers: every step of the sum below is
        // then a whole number, so exact, and `%` of doubles is the remainder with the sign of what is divided, as i64's
        // is; the answer is the same number, and 0 where it is 0, as x − x is +0.)
        if column.abs() < 4503599627370496.0 && column == column.trunc() && columns > 0.0 && columns < 4503599627370496.0 && columns % 2.0 == 0.0 {
            let (whole, half) = (columns as i64, (columns / 2.0) as i64);
            return (((column as i64 + half) % whole + whole) % whole - half) as f64;
        }
        ((column + columns / 2.0) % columns + columns) % columns - columns / 2.0
    }

    fn own(&mut self, id: u32, owner: u32) {
        let at = id as usize;
        if self.owners.len() <= at {
            self.owners.resize(at + 1, 0);
        }
        self.owners[at] = owner;
    }

    /// Anything more filed: every view, and its table, is to be told again (an owner may be new to them).
    fn forget_views(&mut self) {
        if !self.tables.is_empty() {
            self.views.clear();
            self.tables.clear();
        }
    }

    /// The owners of the things numbered from 0 (filed before their owners were known).
    pub fn set_owners(&mut self, owners: &[u32]) {
        if self.owners.len() < owners.len() {
            self.owners.resize(owners.len(), 0);
        }
        self.owners[..owners.len()].copy_from_slice(owners);
        self.forget_views();
    }

    /// A thing filed where it stands (nothing, where its place is not a number).
    pub fn add(&mut self, id: u32, lng: f64, lat: f64, owner: u32) {
        if !lng.is_finite() || !lat.is_finite() {
            return;
        }
        self.own(id, owner);
        if self.everything {
            self.all.push(id);
            return;
        }
        let key = key_of(self.row_of(lat) * 4.0 * self.columns + self.column_of(lng));
        self.squares.entry(key).or_default().push(id);
        self.forget_views();
    }

    /// A thing that lies along the way between two places (a line between two formations: no longer than a few
    /// hundred kilometres), filed in every square of the box round both.
    pub fn add_span(&mut self, id: u32, lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64, owner: u32) {
        if !(lng_a.is_finite() && lat_a.is_finite() && lng_b.is_finite() && lat_b.is_finite()) || self.everything {
            return;
        }
        self.own(id, owner);
        let west = if self.flat { lng_a } else { home_lng(lng_a) };
        let east = if self.flat { lng_b } else { unwrap_lng(lng_b, west) };
        let first_column = floor(min(west, east) / self.degrees);
        let last_column = floor(max(west, east) / self.degrees);
        let mut row = self.row_of(min(lat_a, lat_b));
        let last_row = self.row_of(max(lat_a, lat_b));
        while row <= last_row {
            let mut at = first_column;
            while at <= last_column {
                let column = if self.flat { at } else { self.wrap(at) };
                let key = key_of(row * 4.0 * self.columns + column);
                self.squares.entry(key).or_default().push(id);
                at += 1.0;
            }
            row += 1.0;
        }
        self.forget_views();
    }

    /// The squares that come within `km` of a place, in order, into `keys`.
    fn squares_near(&mut self, lng: f64, lat: f64, km: f64) {
        self.keys.clear();
        let pad_y = match self.metric {
            Some((_, up)) => km / up,
            None => km / self.per_degree,
        };
        // (East and west as far as the distance goes at the box's edge nearest a pole, where a degree is shortest.)
        let poleward = min(89.9, lat.abs() + pad_y);
        let pad_x = if self.flat {
            pad_y
        } else {
            match self.metric {
                Some((across, _)) => km / across,
                None => km / (max(0.05, cosine_of_degrees(poleward)) * self.per_degree),
            }
        };
        let first_row = self.row_of(lat - pad_y);
        let last_row = self.row_of(lat + pad_y);
        let whole = !self.flat && 2.0 * pad_x >= 360.0;
        let first_column = if whole { 0.0 } else { self.column_of(lng - pad_x) };
        let span = if whole { self.columns - 1.0 } else { min(self.columns - 1.0, floor((lng + pad_x) / self.degrees) - floor((lng - pad_x) / self.degrees)) };
        // (Each row goes along the same columns: worked out once.)
        let mut along = std::mem::take(&mut self.along);
        along.clear();
        let mut step = 0.0;
        while step <= span {
            let column = first_column + step;
            along.push(if self.flat { column } else { self.wrap(column) });
            step += 1.0;
        }
        let mut row = first_row;
        while row <= last_row {
            for &column in &along {
                self.keys.push(key_of(row * 4.0 * self.columns + column));
            }
            row += 1.0;
        }
        self.along = along;
    }

    /// Everything filed in a square within `km` of a place, into `out`.
    pub fn near(&mut self, lng: f64, lat: f64, km: f64) -> usize {
        self.out.clear();
        if self.everything {
            self.out.extend_from_slice(&self.all);
            return self.out.len();
        }
        self.squares_near(lng, lat, km);
        for key in &self.keys {
            if let Some(here) = self.squares.get(key) {
                self.out.extend_from_slice(here);
            }
        }
        self.out.len()
    }

    /// A view's table by owner (1: kept), told once a view while nothing more is filed.
    pub fn has_view(&self, view: u32) -> bool {
        self.tables.contains_key(&view)
    }

    /// A view's table, where it was told and nothing more was filed since.
    pub fn view_table(&self, view: u32) -> Option<&[u8]> {
        self.tables.get(&view).map(|table| table.as_slice())
    }

    /// The owner a thing was filed with (0 where none was).
    #[inline]
    pub fn owner_of(&self, id: u32) -> u32 {
        self.owners.get(id as usize).copied().unwrap_or(0)
    }

    pub fn set_view(&mut self, view: u32, table: &[u8]) {
        self.tables.insert(view, table.to_vec());
        self.views.remove(&view);
    }

    /// Of those near gives, those of owners the view keeps, in the same order, into `out`.
    pub fn near_where(&mut self, lng: f64, lat: f64, km: f64, view: u32) -> usize {
        self.out.clear();
        if !self.tables.contains_key(&view) {
            return 0;
        }
        if !self.everything {
            self.squares_near(lng, lat, km);
        }
        let table = &self.tables[&view];
        let keeps = |owners: &[u32], id: u32| owners.get(id as usize).is_some_and(|owner| table.get(*owner as usize).copied().unwrap_or(0) == 1);
        if self.everything {
            for id in &self.all {
                if keeps(&self.owners, *id) {
                    self.out.push(*id);
                }
            }
            return self.out.len();
        }
        let kept = self.views.entry(view).or_default();
        for key in &self.keys {
            let here = kept.entry(*key).or_insert_with(|| {
                let found: Vec<u32> = self.squares.get(key).map(|all| all.iter().copied().filter(|id| keeps(&self.owners, *id)).collect()).unwrap_or_default();
                if found.is_empty() { None } else { Some(found) }
            });
            if let Some(here) = here {
                self.out.extend_from_slice(here);
            }
        }
        self.out.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_column_wrapped_as_whole_numbers_is_the_doubles_sum() {
        for degrees in [0.01, 0.25, 0.5, 1.0, 360.0 / 7.0, 3.0] {
            let sheet = Sheet::new(&Measure::PLAIN, None, degrees);
            let columns = sheet.columns;
            let sum = |column: f64| ((column + columns / 2.0) % columns + columns) % columns - columns / 2.0;
            let mut column = -3.0 * columns - 5.0;
            while column <= 3.0 * columns + 5.0 {
                let (got, want) = (sheet.wrap(column), sum(column));
                assert_eq!(got.to_bits(), want.to_bits(), "{degrees} {column}");
                column += if columns > 2000.0 { 7.0 } else { 1.0 };
            }
            for odd in [f64::NAN, f64::INFINITY, -0.0, 0.5, -1e300] {
                let (got, want) = (sheet.wrap(odd), sum(odd));
                assert!(got.to_bits() == want.to_bits() || (got.is_nan() && want.is_nan()), "{degrees} {odd}");
            }
        }
    }
}
