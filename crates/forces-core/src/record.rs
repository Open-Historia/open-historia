/*! Open Historia — forces core: a recorded run of the ground, as numbers, and the same run made again © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A recording is what a real run of the engine asked of the ground, written down as numbers
// (scripts/forces-core/record.mjs), so that the JavaScript, the WebAssembly module and native
// code can each be handed the very same run and what they come to laid side by side.
//
// The file is doubles and nothing else (little-endian): a mark, how many parts, and each part
// as its name, its length and its numbers.
//
//   WORLD    the map: [flat, scale, factor, regions, then of each region its shapes, of each
//            shape its rings, of each ring its points (how many, the longitudes, the latitudes)]
//   BASE     who holds each region in the records, an owner's number each (0 nobody)
//   TAKES    whose ground a painter may take: [lists, then of each list how long, and a 1 or 0
//            for each owner's number]
//   OPS      what was asked, in order: a claim [1, owner, lng, lat, lng, lat, breadth, the
//            takes list's number (-1 none), regions, each region, 0 (once the number of a
//            shape's further corners, which bands no longer have)], or the evening [2]
//   POINTS   places the run went by, [lng, lat, ...]: what the kernel's sums are timed on
//   HASHES   the tree's two numbers (bintree.rs hash) after every evening, as the JavaScript
//            made them of its own tree: [a, b, ...]

use crate::bintree::World;
use crate::globe::Measure;
use crate::ground::Ground;
use crate::places::{Places, Ring};

pub const MARK: f64 = 1178817073.0;
pub const WORLD: f64 = 1.0;
pub const BASE: f64 = 2.0;
pub const TAKES: f64 = 3.0;
pub const OPS: f64 = 4.0;
pub const POINTS: f64 = 5.0;
pub const HASHES: f64 = 6.0;

pub const OP_CLAIM: f64 = 1.0;
pub const OP_TICK: f64 = 2.0;

/// The map read from its numbers (the WORLD part).
pub fn world_of(numbers: &[f64]) -> World {
    let flat = numbers[0] != 0.0;
    let measure = Measure::new(flat, numbers[1], numbers[2]);
    let count = numbers[3] as usize;
    let mut at = 4;
    let mut regions = Vec::with_capacity(count);
    for _ in 0..count {
        let shapes = numbers[at] as usize;
        at += 1;
        let mut region = Vec::with_capacity(shapes);
        for _ in 0..shapes {
            let rings = numbers[at] as usize;
            at += 1;
            let mut shape = Vec::with_capacity(rings);
            for _ in 0..rings {
                let points = numbers[at] as usize;
                at += 1;
                let xs = numbers[at..at + points].to_vec();
                at += points;
                let ys = numbers[at..at + points].to_vec();
                at += points;
                shape.push(Ring { xs, ys });
            }
            region.push(shape);
        }
        regions.push(region);
    }
    World::new(Places::new(regions, measure))
}

/// The lists of whose ground a painter may take, read from their numbers (the TAKES part).
pub fn takes_of(numbers: &[f64]) -> Vec<Vec<u8>> {
    if numbers.is_empty() {
        return Vec::new();
    }
    let count = numbers[0] as usize;
    let mut at = 1;
    let mut lists = Vec::with_capacity(count);
    for _ in 0..count {
        let length = numbers[at] as usize;
        at += 1;
        lists.push(numbers[at..at + length].iter().map(|value| (*value != 0.0) as u8).collect());
        at += length;
    }
    lists
}

/// What was asked of a ground made again, in order. `evening(ground, world)` is told of each evening, after it.
/// Returns how many claims were made.
pub fn run_ops<F: FnMut(&mut Ground, &mut World)>(ground: &mut Ground, world: &mut World, takes: &[Vec<u8>], ops: &[f64], mut evening: F) -> usize {
    let mut at = 0;
    let mut claims = 0;
    let mut regions: Vec<i32> = Vec::new();
    while at < ops.len() {
        let op = ops[at];
        at += 1;
        if op == OP_TICK {
            ground.tick(world);
            evening(ground, world);
            continue;
        }
        if op != OP_CLAIM {
            break;
        }
        let owner = ops[at] as u32;
        let from = [ops[at + 1], ops[at + 2]];
        let to = [ops[at + 3], ops[at + 4]];
        let breadth = ops[at + 5];
        let list = ops[at + 6];
        let count = ops[at + 7] as usize;
        at += 8;
        regions.clear();
        regions.extend(ops[at..at + count].iter().map(|region| *region as i32));
        at += count;
        // (The further corners of a shape, which bands no longer have: skipped.)
        let more = ops[at] as usize;
        at += 1 + more;
        let may = if list >= 0.0 { takes.get(list as usize).map(|each| each.as_slice()) } else { None };
        ground.claim(world, owner, from, to, breadth, &regions, may);
        claims += 1;
    }
    claims
}

/// A recording read from a file's bytes.
pub struct Recording {
    pub world: Vec<f64>,
    pub base: Vec<u32>,
    pub takes: Vec<Vec<u8>>,
    pub ops: Vec<f64>,
    pub points: Vec<f64>,
    pub hashes: Vec<f64>,
}

impl Recording {
    pub fn read(bytes: &[u8]) -> Result<Recording, String> {
        if bytes.len() % 8 != 0 || bytes.len() < 16 {
            return Err("not a recording: its length is no whole number of doubles".into());
        }
        let numbers: Vec<f64> = bytes.as_chunks::<8>().0.iter().map(|each| f64::from_le_bytes(*each)).collect();
        if numbers[0] != MARK {
            return Err("not a recording: its mark is another's".into());
        }
        let mut made = Recording { world: Vec::new(), base: Vec::new(), takes: Vec::new(), ops: Vec::new(), points: Vec::new(), hashes: Vec::new() };
        let mut at = 2;
        for _ in 0..numbers[1] as usize {
            let name = numbers[at];
            let length = numbers[at + 1] as usize;
            let part = &numbers[at + 2..at + 2 + length];
            at += 2 + length;
            if name == WORLD {
                made.world = part.to_vec();
            } else if name == BASE {
                made.base = part.iter().map(|owner| *owner as u32).collect();
            } else if name == TAKES {
                made.takes = takes_of(part);
            } else if name == OPS {
                made.ops = part.to_vec();
            } else if name == POINTS {
                made.points = part.to_vec();
            } else if name == HASHES {
                made.hashes = part.to_vec();
            }
        }
        Ok(made)
    }
}
