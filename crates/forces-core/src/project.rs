/*! Open Historia — forces core: the ground tree's flat world, every square of it its true size © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of src/runtime/forces/tree/project.js.

use crate::globe::{PI, RAD, arc_tan2, cosine_of_degrees, sine_of_degrees};
use crate::num::{max, sqrt};
use std::sync::OnceLock;

pub const EARTH_KM: f64 = 6371.0088;
pub const COLS: i32 = 5;
pub const ROWS: i32 = 2;
pub const SIDE: f64 = 16777216.0;
pub const X_MOST: f64 = 5.0 * SIDE;
pub const Y_MOST: f64 = 2.0 * SIDE;
pub const X_TURN: f64 = X_MOST;
const X_PER_DEGREE: f64 = X_MOST / 360.0;

/// What the square root makes of the flat world's constants, worked out once.
pub struct Flat {
    pub cos_true: f64,
    pub side_km: f64,
    pub unit_km: f64,
}

pub fn flat() -> &'static Flat {
    static MADE: OnceLock<Flat> = OnceLock::new();
    MADE.get_or_init(|| {
        let cos_true = sqrt(5.0 / (2.0 * PI));
        let side_km = EARTH_KM / cos_true;
        Flat { cos_true, side_km, unit_km: side_km / SIDE }
    })
}

#[inline]
pub fn to_x(lng: f64) -> f64 {
    (lng + 180.0) * X_PER_DEGREE
}

#[inline]
pub fn to_y(lat: f64) -> f64 {
    let f = flat();
    ((EARTH_KM * sine_of_degrees(lat)) / f.cos_true + f.side_km) / f.unit_km
}

#[inline]
pub fn to_lng(x: f64) -> f64 {
    x / X_PER_DEGREE - 180.0
}

#[inline]
pub fn to_lat(y: f64) -> f64 {
    let f = flat();
    let s = ((y * f.unit_km - f.side_km) * f.cos_true) / EARTH_KM;
    let sine = if s > 1.0 {
        1.0
    } else if s < -1.0 {
        -1.0
    } else {
        s
    };
    arc_tan2(sine, sqrt(1.0 - sine * sine)) / RAD
}

/// Kilometres on the ground to a unit east and to a unit north, at a latitude.
#[inline]
pub fn km_per_unit_at(lat: f64) -> [f64; 2] {
    let f = flat();
    let cosine = max(1e-3, cosine_of_degrees(lat));
    [(f.unit_km * cosine) / f.cos_true, (f.unit_km * f.cos_true) / cosine]
}
