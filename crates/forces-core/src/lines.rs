/*! Open Historia — forces core: the lines formations make with their neighbours © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of lines.js linksAmong and of the reading drawLines makes of the day's standing
// formations: two of one side no farther apart than the reach, with none of their side between
// them (inside the circle that has the stretch between them for its width), are linked. All of
// it is measured on the one patch round the first of each pair (globe.js localKm); only a link
// made is measured along the globe.
//
// Who is with whom crosses as a table by owner (the rules' together rows, or a table the door
// made of its places' owners); the formations as their places, their places in the run's list
// (`at`, which orders a pair), their owners and regions. What stands near one is asked of a
// sheet of squares filed with them (nearby.js fileNearby, as was), or region by region where the
// map is measured its own way.
//
// Sum for sum as lines.js: read side by side.

use crate::globe::{Measure, km_between, local_km, offset_by};
use crate::num::{floor, min, sqrt};
use crate::places::Places;
use crate::sheet::Sheet;

// (lines.js RINGS_OF_REACH; nearby.js SQUARE_DEGREES)
const RINGS_OF_REACH: usize = 64;
const SQUARE_DEGREES: f64 = 0.25;

/// A formation standing in a line: its place, its place in the run's list, its owner and its region.
#[derive(Clone, Copy)]
pub struct Place {
    pub lng: f64,
    pub lat: f64,
    pub at: f64,
    pub owner: u32,
    pub region: i32,
}

/// What stands near a formation: every place given (none filed), those filed by squares near it, or those of the
/// regions near it.
#[derive(Clone, Copy, PartialEq)]
pub enum Near {
    All,
    Squares,
    Regions,
}

/// A link: its two places (a before b in the list), how far apart along the globe, and the middle of the way.
pub struct Link {
    pub a: usize,
    pub b: usize,
    pub km: f64,
    pub mid: [f64; 2],
}

struct Found {
    other: usize,
    x: f64,
    y: f64,
    r: f64,
}

/// The links among places (lines.js linksAmong). `linked(one, other)`: whether two owners may be linked.
pub fn links_among<F: Fn(u32, u32) -> bool>(places: &[Place], linked: F, reach: f64, measure: &Measure, near: Near, map: Option<&mut Places>) -> Vec<Link> {
    let mut links = Vec::new();
    let ring = reach / RINGS_OF_REACH as f64;
    let mut counts = vec![0i32; RINGS_OF_REACH + 2];
    // (Of those near each, filed as nearby.js files them: by squares in the order given, or by region.)
    let mut sheet = None;
    let mut by_region: Vec<Vec<usize>> = Vec::new();
    let mut map = map;
    match near {
        Near::Squares => {
            let mut filed = Sheet::new(measure, None, SQUARE_DEGREES);
            let mut ids = Vec::new();
            for (index, place) in places.iter().enumerate() {
                if !place.lng.is_finite() || !place.lat.is_finite() {
                    continue;
                }
                filed.add(ids.len() as u32, place.lng, place.lat, 0);
                ids.push(index);
            }
            sheet = Some((filed, ids));
        }
        Near::Regions => {
            let count = map.as_ref().map(|map| map.regions).unwrap_or(0);
            by_region = vec![Vec::new(); count];
            for (index, place) in places.iter().enumerate() {
                if place.region >= 0 && (place.region as usize) < count {
                    by_region[place.region as usize].push(index);
                }
            }
        }
        Near::All => {}
    }
    let mut others: Vec<usize> = Vec::new();
    let mut regions: Vec<i32> = Vec::new();
    let mut found: Vec<Found> = Vec::new();
    let mut nearest: Vec<usize> = Vec::new();
    for (at, one) in places.iter().enumerate() {
        found.clear();
        others.clear();
        match near {
            Near::All => others.extend(0..places.len()),
            Near::Squares => {
                let (filed, ids) = sheet.as_mut().unwrap();
                filed.near(one.lng, one.lat, reach);
                // (Of those filed near it, its own side's alone: nearby.js nearWhere.)
                for id in &filed.out {
                    let other = ids[*id as usize];
                    if linked(one.owner, places[other].owner) {
                        others.push(other);
                    }
                }
            }
            Near::Regions => {
                let map = map.as_deref_mut().unwrap();
                map.regions_near(one.lng, one.lat, reach, &mut regions);
                for region in &regions {
                    others.extend_from_slice(&by_region[*region as usize]);
                }
            }
        }
        for &other in &others {
            if other == at || !linked(one.owner, places[other].owner) {
                continue;
            }
            let [x, y] = local_km(places[other].lng, places[other].lat, one.lng, one.lat, measure);
            let r = sqrt(x * x + y * y);
            if r > reach {
                continue;
            }
            found.push(Found { other, x, y, r });
        }
        // (Nearest ring first: one that stands between two is nearer the first of them than the circle's far side, so
        // the rings beyond need not be looked at, and in a crowd one between is found among the first.)
        counts.fill(0);
        let band_of = |r: f64| min(RINGS_OF_REACH as f64, floor(r / ring)) as usize;
        for entry in &found {
            counts[band_of(entry.r) + 1] += 1;
        }
        for k in 1..counts.len() {
            counts[k] += counts[k - 1];
        }
        nearest.clear();
        nearest.resize(found.len(), 0);
        for (index, entry) in found.iter().enumerate() {
            let band = band_of(entry.r);
            nearest[counts[band] as usize] = index;
            counts[band] += 1;
        }
        for (index, entry) in found.iter().enumerate() {
            let other = &places[entry.other];
            if other.at <= one.at {
                continue;
            }
            let mx = entry.x / 2.0;
            let my = entry.y / 2.0;
            let half = entry.r / 2.0;
            let within = entry.r / 2.0 + half + 1e-6;
            let mut between = false;
            for &third in &nearest {
                let third_entry = &found[third];
                if third_entry.r > within + ring {
                    break;
                }
                if third == index {
                    continue;
                }
                let dx = third_entry.x - mx;
                let dy = third_entry.y - my;
                if dx * dx + dy * dy < half * half - 1e-9 && linked(places[third_entry.other].owner, other.owner) {
                    between = true;
                    break;
                }
            }
            if !between {
                links.push(Link { a: at, b: entry.other, km: km_between(one.lng, one.lat, other.lng, other.lat, measure), mid: offset_by(one.lng, one.lat, mx, my, measure) });
            }
        }
    }
    links
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_grid_links_each_to_those_beside_it_and_none_farther() {
        // (lines.test.js: a block of twenty by twenty, some five kilometres apart.)
        let mut places = Vec::new();
        for row in 0..20 {
            for column in 0..20 {
                places.push(Place { lng: 30.0 + column as f64 * 0.075, lat: 50.0 + row as f64 * 0.045, at: places.len() as f64, owner: 1, region: -1 });
            }
        }
        let links = links_among(&places, |_, _| true, 90.0, &Measure::PLAIN, Near::All, None);
        assert_eq!(links.len(), 2 * 20 * 19 + 2 * 19 * 19);
        let squares = links_among(&places, |_, _| true, 90.0, &Measure::PLAIN, Near::Squares, None);
        assert_eq!(squares.len(), links.len());
        assert!(links.iter().all(|link| link.km > 4.0 && link.km < 7.5));
    }
}
