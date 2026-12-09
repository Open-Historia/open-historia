/*! Open Historia — forces core: the globe's arithmetic, the same on every machine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of src/runtime/forces/globe.js: the same sums of the same terms in the same order,
// so that every number here is the very number the JavaScript gives, to the last bit
// (src/runtime/forces/core/forcesCore.test.js holds the two to it).

use crate::num::{floor, max, min, or_zero, round, sqrt};

pub const KM_PER_DEGREE: f64 = 111.32;
pub const PI: f64 = 3.141592653589793;
pub const HALF_PI: f64 = PI / 2.0;
pub const RAD: f64 = PI / 180.0;
pub const EARTH_KM: f64 = 6371.0088;
const MERCATOR_MOST_LAT: f64 = 85.0511287798066;

/// A longitude as the copy of it nearest `around`.
#[inline]
pub fn unwrap_lng(lng: f64, around: f64) -> f64 {
    let value = or_zero(lng);
    value - round((value - around) / 360.0) * 360.0
}

/// A longitude within the map's own turn of the world.
#[inline]
pub fn home_lng(lng: f64) -> f64 {
    unwrap_lng(lng, 0.0)
}

const SINE_TERMS: [f64; 9] = [
    1.0,
    -1.0 / 6.0,
    1.0 / 120.0,
    -1.0 / 5040.0,
    1.0 / 362880.0,
    -1.0 / 39916800.0,
    1.0 / 6227020800.0,
    -1.0 / 1307674368000.0,
    1.0 / 355687428096000.0,
];
const COSINE_TERMS: [f64; 9] = [
    1.0,
    -1.0 / 2.0,
    1.0 / 24.0,
    -1.0 / 720.0,
    1.0 / 40320.0,
    -1.0 / 3628800.0,
    1.0 / 479001600.0,
    -1.0 / 87178291200.0,
    1.0 / 20922789888000.0,
];

#[inline(always)]
fn series_of(terms: &[f64; 9], square: f64) -> f64 {
    let mut sum = 0.0;
    let mut at = 9;
    while at > 0 {
        at -= 1;
        sum = terms[at] + square * sum;
    }
    sum
}

#[inline(always)]
fn sine_of_small(x: f64) -> f64 {
    x * series_of(&SINE_TERMS, x * x)
}

#[inline(always)]
fn cosine_of_small(x: f64) -> f64 {
    series_of(&COSINE_TERMS, x * x)
}

const QUARTER_PI: f64 = PI / 4.0;

/// The sine of an angle of a few turns at most: by the series straight away within an eighth of a turn, else by
/// sine (globe.js sineNear).
#[inline(always)]
fn sine_near(angle: f64) -> f64 {
    if angle <= QUARTER_PI && angle >= -QUARTER_PI { sine_of_small(angle) } else { sine(angle) }
}

/// The cosine of a latitude in radians (globe.js cosineOfLatitude).
#[inline(always)]
pub fn cosine_of_latitude(angle: f64) -> f64 {
    let off = if angle < 0.0 { -angle } else { angle };
    if off <= QUARTER_PI {
        return cosine_of_small(off);
    }
    if off <= HALF_PI { sine_of_small(HALF_PI - off) } else { cosine(angle) }
}

/// The series of the angle whose sine is x, as far as km_between sums it, and the largest x it is summed for.
const ARC_SINE_TERMS: [f64; 6] = [1.0, 1.0 / 6.0, 3.0 / 40.0, 5.0 / 112.0, 35.0 / 1152.0, 63.0 / 2816.0];
const ARC_SINE_SERIES_MOST: f64 = 0.05;

/// The sine of an angle in radians (a few turns at most).
#[inline]
pub fn sine(angle: f64) -> f64 {
    let quarter = round(angle / HALF_PI);
    let rest = angle - quarter * HALF_PI;
    let turn = ((quarter % 4.0) + 4.0) % 4.0;
    if turn == 0.0 {
        sine_of_small(rest)
    } else if turn == 1.0 {
        cosine_of_small(rest)
    } else if turn == 2.0 {
        -sine_of_small(rest)
    } else {
        -cosine_of_small(rest)
    }
}

#[inline]
pub fn cosine(angle: f64) -> f64 {
    sine(angle + HALF_PI)
}

#[inline]
pub fn sine_of_degrees(degrees: f64) -> f64 {
    sine(degrees * RAD)
}

#[inline]
pub fn cosine_of_degrees(degrees: f64) -> f64 {
    cosine(degrees * RAD)
}

#[inline]
fn arc_tan_of_small(x: f64) -> f64 {
    let mut t = x;
    t /= 1.0 + sqrt(1.0 + t * t);
    t /= 1.0 + sqrt(1.0 + t * t);
    let s = t * t;
    let mut sum = 0.0;
    let mut odd = 27.0;
    while odd >= 1.0 {
        sum = 1.0 / odd - s * sum;
        odd -= 2.0;
    }
    4.0 * t * sum
}

/// The angle whose tangent is y / x, in radians, in the right quarter.
#[inline]
pub fn arc_tan2(y: f64, x: f64) -> f64 {
    if x == 0.0 && y == 0.0 {
        return 0.0;
    }
    let ay = if y < 0.0 { -y } else { y };
    let ax = if x < 0.0 { -x } else { x };
    let angle = if ax >= ay { arc_tan_of_small(ay / ax) } else { HALF_PI - arc_tan_of_small(ax / ay) };
    let turned = if x < 0.0 { PI - angle } else { angle };
    if y < 0.0 { -turned } else { turned }
}

/// The height the map draws a latitude at, in degrees (Web Mercator).
pub fn plane_y(lat: f64) -> f64 {
    let value = or_zero(lat);
    let clamped = if value > MERCATOR_MOST_LAT {
        MERCATOR_MOST_LAT
    } else if value < -MERCATOR_MOST_LAT {
        -MERCATOR_MOST_LAT
    } else {
        value
    };
    let mut s = sine(clamped * RAD);
    let mut doublings = 1.0;
    let mut halving = 0;
    while halving < 8 && (s > 0.05 || s < -0.05) {
        s /= 1.0 + sqrt(1.0 - s * s);
        doublings *= 2.0;
        halving += 1;
    }
    let square = s * s;
    let mut sum = 0.0;
    let mut odd = 21.0;
    while odd >= 1.0 {
        sum = 1.0 / odd + square * sum;
        odd -= 2.0;
    }
    (doublings * s * sum) / RAD
}

/// A world projection's tables (globe.js metric): kilometres a degree east and up the map's height.
#[derive(Clone, Debug, Default)]
pub struct Metric {
    pub kx: Vec<f64>,
    pub m: Vec<f64>,
    pub from: f64,
    pub step: f64,
}

/// A map's measure (globe.js measureOf): what every distance is taken with.
#[derive(Clone, Debug)]
pub struct Measure {
    pub flat: bool,
    pub scale: f64,
    pub factor: f64,
    pub metric: Option<Metric>,
}

impl Measure {
    pub const PLAIN: Measure = Measure { flat: false, scale: KM_PER_DEGREE, factor: 1.0, metric: None };

    pub fn new(flat: bool, scale: f64, factor: f64) -> Measure {
        Measure { flat, scale: if scale > 0.0 { scale } else { KM_PER_DEGREE }, factor: if factor > 0.0 { factor } else { 1.0 }, metric: None }
    }
}

fn metric_at(column: &[f64], metric: &Metric, y: f64) -> f64 {
    let at = (y - metric.from) / metric.step;
    let last = column.len() - 1;
    if !(at > 0.0) {
        return column[0];
    }
    if at >= last as f64 {
        return column[last];
    }
    let row = floor(at);
    let r = row as usize;
    column[r] + (column[r + 1] - column[r]) * (at - row)
}

/// The kilometres between two points.
pub fn km_between(lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64, measure: &Measure) -> f64 {
    if measure.flat {
        let dy = plane_y(lat_b) - plane_y(lat_a);
        return sqrt((lng_b - lng_a) * (lng_b - lng_a) + dy * dy) * (if measure.scale > 0.0 { measure.scale } else { KM_PER_DEGREE });
    }
    if let Some(metric) = &measure.metric {
        let y_a = plane_y(lat_a);
        let y_b = plane_y(lat_b);
        let across = (unwrap_lng(lng_b, lng_a) - lng_a) * metric_at(&metric.kx, metric, (y_a + y_b) / 2.0);
        let up = metric_at(&metric.m, metric, y_b) - metric_at(&metric.m, metric, y_a);
        return sqrt(across * across + up * up);
    }
    let km = km_between_plain(lng_a, lat_a, lng_b, lat_b);
    if measure.factor > 0.0 && measure.factor != 1.0 { km * measure.factor } else { km }
}

/// The kilometres between two points along the great circle.
#[inline]
pub fn km_between_plain(lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64) -> f64 {
    let a = lat_a * RAD;
    let b = lat_b * RAD;
    let down = sine_near((b - a) / 2.0);
    let across = sine_near(((lng_b - lng_a) * RAD) / 2.0);
    let h = min(1.0, max(0.0, down * down + cosine_of_latitude(a) * cosine_of_latitude(b) * across * across));
    let x = sqrt(h);
    let angle = if x < ARC_SINE_SERIES_MOST {
        let square = h;
        x * (1.0 + square * (ARC_SINE_TERMS[1] + square * (ARC_SINE_TERMS[2] + square * (ARC_SINE_TERMS[3] + square * (ARC_SINE_TERMS[4] + square * ARC_SINE_TERMS[5])))))
    } else {
        arc_tan2(x, sqrt(1.0 - h))
    };
    2.0 * EARTH_KM * angle
}

/// Fewer kilometres than km_between gives between two places can never be.
pub fn km_apart_at_least(lat_a: f64, lat_b: f64, measure: &Measure) -> f64 {
    if measure.flat || measure.metric.is_some() {
        return 0.0;
    }
    let factor = if measure.factor > 0.0 && measure.factor != 1.0 { measure.factor } else { 1.0 };
    (lat_b - lat_a).abs() * EARTH_KM * RAD * factor * (1.0 - 1e-9)
}

/// The point a share of the way from one place to another, as [lng, lat].
pub fn point_between(lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64, share: f64, measure: &Measure) -> [f64; 2] {
    if measure.flat {
        return [lng_a + (lng_b - lng_a) * share, lat_a + (lat_b - lat_a) * share];
    }
    let a = [cosine(lat_a * RAD) * cosine(lng_a * RAD), cosine(lat_a * RAD) * sine(lng_a * RAD), sine(lat_a * RAD)];
    let b = [cosine(lat_b * RAD) * cosine(lng_b * RAD), cosine(lat_b * RAD) * sine(lng_b * RAD), sine(lat_b * RAD)];
    let dot = max(-1.0, min(1.0, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    let sine_of_angle = sqrt(max(0.0, 1.0 - dot * dot));
    let angle = arc_tan2(sine_of_angle, dot);
    if !(angle > 1e-9) {
        return [lng_a, lat_a];
    }
    if !(sine_of_angle > 1e-9) {
        return [lng_a + (unwrap_lng(lng_b, lng_a) - lng_a) * share, lat_a + (lat_b - lat_a) * share];
    }
    let ka = sine((1.0 - share) * angle) / sine_of_angle;
    let kb = sine(share * angle) / sine_of_angle;
    let x = ka * a[0] + kb * b[0];
    let y = ka * a[1] + kb * b[1];
    let z = ka * a[2] + kb * b[2];
    [arc_tan2(y, x) / RAD, arc_tan2(z, sqrt(x * x + y * y)) / RAD]
}

/// The way one place lies from another, in degrees clockwise from north.
pub fn bearing_of(lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64, measure: &Measure) -> f64 {
    let across = unwrap_lng(lng_b, lng_a) - lng_a;
    let east = if measure.flat { across } else { across * cosine(((lat_a + lat_b) / 2.0) * RAD) };
    let north = if measure.flat { plane_y(lat_b) - plane_y(lat_a) } else { lat_b - lat_a };
    (arc_tan2(east, north) / RAD + 360.0) % 360.0
}

/// A place as plain east and north kilometres from another near it.
pub fn local_km(lng: f64, lat: f64, around_lng: f64, around_lat: f64, measure: &Measure) -> [f64; 2] {
    if measure.flat {
        return [(lng - around_lng) * measure.scale, (plane_y(lat) - plane_y(around_lat)) * measure.scale];
    }
    let factor = if measure.factor > 0.0 { measure.factor } else { 1.0 };
    [(unwrap_lng(lng, around_lng) - around_lng) * cosine_of_latitude(around_lat * RAD) * KM_PER_DEGREE * factor, (lat - around_lat) * KM_PER_DEGREE * factor]
}

/// The place so many kilometres east and north of another (a short way).
pub fn offset_by(lng: f64, lat: f64, east_km: f64, north_km: f64, measure: &Measure) -> [f64; 2] {
    if measure.flat {
        return [lng + east_km / measure.scale, lat + north_km / measure.scale];
    }
    let per_degree = KM_PER_DEGREE * (if measure.factor > 0.0 { measure.factor } else { 1.0 });
    [home_lng(lng + east_km / (per_degree * max(0.05, cosine_of_latitude(lat * RAD)))), lat + north_km / per_degree]
}

/// The `index`th place of the golden spiral, as [east, north] in steps of its spacing.
pub fn spiral_step(index: f64, turn: f64, out: f64) -> [f64; 2] {
    let golden_angle = PI * (3.0 - sqrt(5.0));
    let whole_turn = 2.0 * PI;
    let at = max(0.0, or_zero(index));
    let reach = sqrt(max(0.0, at + or_zero(out)));
    if reach == 0.0 {
        return [0.0, 0.0];
    }
    let whole = at * golden_angle;
    let angle = whole - floor(whole / whole_turn) * whole_turn + or_zero(turn);
    [reach * cosine(angle), reach * sine(angle)]
}

/// A run's numbers drawn from its seed (the text's UTF-16 units, as JavaScript reads it).
pub struct SeededDraw {
    state: u32,
}

impl SeededDraw {
    pub fn new(text: &[u16]) -> SeededDraw {
        let mut state: u32 = 2166136261;
        for unit in text {
            state ^= *unit as u32;
            state = state.wrapping_mul(16777619);
        }
        if state == 0 {
            state = 0x9e3779b9;
        }
        SeededDraw { state }
    }

    pub fn next(&mut self) -> f64 {
        self.state ^= self.state << 13;
        self.state ^= self.state >> 17;
        self.state ^= self.state << 5;
        self.state as f64 / 4294967296.0
    }
}

/// A number from 0 up to 1 made from a text alone.
pub fn draw_from(text: &[u16]) -> f64 {
    let mut state: u32 = 2166136261;
    for unit in text {
        state ^= *unit as u32;
        state = state.wrapping_mul(16777619);
    }
    state ^= state >> 15;
    state = state.wrapping_mul(2246822519);
    state ^= state >> 13;
    state = state.wrapping_mul(3266489917);
    state ^= state >> 16;
    state as f64 / 4294967296.0
}
