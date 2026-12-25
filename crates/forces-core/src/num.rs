/*! Open Historia — forces core: the few operations on numbers the engine allows itself © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The engine's arithmetic is + - * / and the square root, on IEEE doubles: each of them has
// one right answer, which every processor and WebAssembly give. So do floor and the
// remainder. Nothing here (nor anywhere in the crate) calls a sine, a logarithm or a power
// from a machine's own library: those are worked out by their series (globe.rs), as the
// engine's JavaScript does (src/runtime/forces/globe.js).
//
// The helpers below say what JavaScript says where the two languages differ: Math.round,
// Math.min and Math.max, and a number made a whole number.

#[inline(always)]
pub fn sqrt(x: f64) -> f64 {
    x.sqrt()
}

#[inline(always)]
pub fn floor(x: f64) -> f64 {
    x.floor()
}

#[inline(always)]
pub fn ceil(x: f64) -> f64 {
    x.ceil()
}

/// Math.round: the nearest whole number, a half going up.
#[inline]
pub fn round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 { -0.0 } else { r }
}

/// Math.min of two numbers.
#[inline(always)]
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a < b {
        a
    } else if b < a {
        b
    } else if a.is_sign_negative() {
        a
    } else {
        b
    }
}

/// Math.max of two numbers.
#[inline(always)]
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a > b {
        a
    } else if b > a {
        b
    } else if a.is_sign_positive() {
        a
    } else {
        b
    }
}

#[inline(always)]
pub fn min3(a: f64, b: f64, c: f64) -> f64 {
    min(min(a, b), c)
}

#[inline(always)]
pub fn max3(a: f64, b: f64, c: f64) -> f64 {
    max(max(a, b), c)
}

/// `Number(x) || 0`: no number is 0.
#[inline(always)]
pub fn or_zero(x: f64) -> f64 {
    if x.is_nan() { 0.0 } else { x }
}
