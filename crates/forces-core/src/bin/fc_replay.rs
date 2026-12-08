/*! Open Historia — forces core: a recorded run made again in native code, checked and timed © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// fc-replay check <recording>   the run made again; the tree's two numbers after every evening laid beside those the
//                               JavaScript made of its own tree (the recording's HASHES). Ends 1 where they differ.
// fc-replay bench <recording>   each of the kernel's sums timed on the places the run went by, and the run itself.
//                               The same sums in the same order as scripts/forces-core/bench.mjs times in JavaScript
//                               and through WebAssembly, each with a total to lay beside theirs.
// One line of JSON a result.

use forces_core::bintree::{SEA, code_at};
use forces_core::globe::{self, Measure};
use forces_core::ground::Ground;
use forces_core::project::{to_x, to_y};
use forces_core::record::{self, Recording};
use std::time::Instant;

/// A sum timed: made again and again for a third of a second at least, the quickest making kept.
fn timed<F: FnMut() -> f64>(name: &str, calls: usize, mut sum: F) {
    let mut best = f64::INFINITY;
    let mut total = 0.0;
    let began = Instant::now();
    let mut made = 0;
    while made < 3 || (began.elapsed().as_secs_f64() < 0.35 && made < 200) {
        let from = Instant::now();
        total = sum();
        let took = from.elapsed().as_secs_f64();
        if took < best {
            best = took;
        }
        made += 1;
    }
    println!("{{\"name\":\"{}\",\"calls\":{},\"ns\":{:.2},\"total\":{:?}}}", name, calls, best * 1e9 / calls.max(1) as f64, total);
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("fc-replay check|bench <recording>");
        std::process::exit(2);
    }
    let bytes = std::fs::read(&args[2]).expect("the recording could not be read");
    let recording = Recording::read(&bytes).expect("the recording could not be read");
    let from = Instant::now();
    let mut world = record::world_of(&recording.world);
    let world_ms = from.elapsed().as_secs_f64() * 1e3;

    if args[1] == "check" {
        let mut ground = Ground::new(&mut world, recording.base.clone(), false);
        let mut evenings = 0usize;
        let mut differs: i64 = -1;
        let from = Instant::now();
        let claims = record::run_ops(&mut ground, &mut world, &recording.takes, &recording.ops, |ground, _| {
            let [a, b] = ground.tree.hash();
            if differs < 0 && evenings * 2 + 1 < recording.hashes.len() && (recording.hashes[evenings * 2] != a as f64 || recording.hashes[evenings * 2 + 1] != b as f64) {
                differs = evenings as i64;
            }
            evenings += 1;
        });
        let ms = from.elapsed().as_secs_f64() * 1e3;
        let told = recording.hashes.len() / 2;
        let same = differs < 0 && told == evenings;
        println!(
            "{{\"claims\":{},\"evenings\":{},\"hashes\":{},\"same\":{},\"firstDifference\":{},\"nodes\":{},\"leaves\":{},\"worldMs\":{:.1},\"ms\":{:.1}}}",
            claims,
            evenings,
            told,
            same,
            differs,
            ground.tree.size,
            ground.tree.leaves(),
            world_ms,
            ms
        );
        std::process::exit(if same { 0 } else { 1 });
    }

    let points = &recording.points;
    let count = points.len() / 2;
    let measure = Measure::PLAIN;
    let pairs = count.saturating_sub(1);
    timed("kmBetween", pairs, || {
        let mut total = 0.0;
        for at in 0..pairs {
            total += globe::km_between(points[at * 2], points[at * 2 + 1], points[at * 2 + 2], points[at * 2 + 3], &measure);
        }
        total
    });
    timed("arcTan2", pairs, || {
        let mut total = 0.0;
        for at in 0..pairs {
            total += globe::arc_tan2(points[at * 2 + 3] - points[at * 2 + 1], points[at * 2 + 2] - points[at * 2]);
        }
        total
    });
    timed("bearingOf", pairs, || {
        let mut total = 0.0;
        for at in 0..pairs {
            total += globe::bearing_of(points[at * 2], points[at * 2 + 1], points[at * 2 + 2], points[at * 2 + 3], &measure);
        }
        total
    });
    timed("offsetBy", count, || {
        let mut total = 0.0;
        for at in 0..count {
            let made = globe::offset_by(points[at * 2], points[at * 2 + 1], 3.7, -2.1, &measure);
            total += made[0] + made[1];
        }
        total
    });
    timed("codeOfPlace", count, || {
        let mut total = 0.0;
        for at in 0..count {
            total += code_at(to_x(globe::home_lng(points[at * 2])), to_y(points[at * 2 + 1]));
        }
        total
    });
    timed("regionAt", count, || {
        let mut total = 0.0;
        for at in 0..count {
            total += world.places.region_at(points[at * 2], points[at * 2 + 1]) as f64;
        }
        total
    });
    let mut seen = Vec::new();
    timed("regionsNear", count, || {
        let mut total = 0.0;
        for at in 0..count {
            world.places.regions_near(points[at * 2], points[at * 2 + 1], 60.0, &mut seen);
            total += seen.len() as f64;
        }
        total
    });

    // The run itself: once for the ground the rest is asked of, and timed on grounds of its own.
    let mut ground = Ground::new(&mut world, recording.base.clone(), false);
    let claims = record::run_ops(&mut ground, &mut world, &recording.takes, &recording.ops, |_, _| {});
    let mut best = f64::INFINITY;
    for _ in 0..3 {
        let mut again = Ground::new(&mut world, recording.base.clone(), false);
        let from = Instant::now();
        record::run_ops(&mut again, &mut world, &recording.takes, &recording.ops, |_, _| {});
        best = best.min(from.elapsed().as_secs_f64());
    }
    let [a, b] = ground.tree.hash();
    println!("{{\"name\":\"replay\",\"calls\":{},\"ns\":{:.2},\"total\":{:?}}}", claims, best * 1e9 / claims.max(1) as f64, a as f64 * 4294967296.0 + b as f64);

    timed("leafAt", count, || {
        let mut total = 0.0;
        for at in 0..count {
            total += ground.leaf_at(points[at * 2], points[at * 2 + 1]) as f64;
        }
        total
    });
    timed("holderAt", count, || {
        let mut total = 0.0;
        for at in 0..count {
            total += ground.holder_at(&mut world, points[at * 2], points[at * 2 + 1]) as f64;
        }
        total
    });
    timed("nodeHolding", count, || {
        let mut total = 0.0;
        for at in 0..count {
            let x = to_x(globe::home_lng(points[at * 2]));
            let y = to_y(points[at * 2 + 1]);
            total += ground.tree.node_holding(x - 20000.0, y - 20000.0, x + 20000.0, y + 20000.0) as f64;
        }
        total
    });
    let mut leaves = Vec::new();
    let boxes = count.div_ceil(16);
    timed("leavesIn", boxes, || {
        let mut total = 0.0;
        let mut at = 0;
        while at < count {
            let x = to_x(globe::home_lng(points[at * 2]));
            let y = to_y(points[at * 2 + 1]);
            ground.tree.leaves_in(x - 200000.0, y - 200000.0, x + 200000.0, y + 200000.0, &mut leaves);
            total += leaves.len() as f64;
            at += 16;
        }
        total
    });
    let floods = count.div_ceil(64);
    timed("flood", floods, || {
        let mut total = 0.0;
        let mut at = 0;
        while at < count {
            let n = ground.leaf_at(points[at * 2], points[at * 2 + 1]);
            at += 64;
            if n < 0 || ground.tree.reg[n as usize] == SEA {
                continue;
            }
            let (region, hold) = (ground.tree.reg[n as usize], ground.tree.hold[n as usize]);
            ground.tree.flood(&[n], |t, k| t.reg[k as usize] == region && t.hold[k as usize] == hold, &mut leaves);
            total += leaves.len() as f64;
        }
        total
    });
    let mut nodes = Vec::new();
    let mut at = 0;
    while at < count {
        nodes.push(ground.leaf_at(points[at * 2], points[at * 2 + 1]));
        at += 1;
    }
    timed("codeOf", count, || {
        let mut total = 0.0;
        for n in &nodes {
            if *n >= 0 {
                total += ground.tree.code_of(*n);
            }
        }
        total
    });
}
