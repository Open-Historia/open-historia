/*! Open Historia — forces arena: the commander measured and trained, natively © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The native arena (docs/forces-rust-core.md, stage 6, phase B): what tools/forces-arena does in Node, on threads,
// with the engine's core linked as a library. Built so far:
//
//   forces-arena theatres [--theatres DIR] [--threads N]
//        the arena's theatres read as the core's maps (theatre.rs; written once by
//        node tools/forces-arena/export-theatres.mjs), each checked against the atlas: every town in its region
//   forces-arena train --records FILE --run DIR [--generation G] [--epochs 200] [--threads N]
//        forge2.mjs's second step: networks of four sizes and tempers taught on every look but those of a sixth of the
//        wars, kept out; the one that gives up least there taught again on all of them, written to DIR as
//        challenger-G.json; what was found kept in DIR/state.json and DIR/log.txt. Run again, a generation taught
//        already is not taught again
//   forces-arena table --margins FILE
//        a fair match's table (strength.mjs matchTable) of the wars a strength measure wrote (runs/strength/TAG.json)
//
// Not yet: fighting a war, which waits for the whole war in the core (phase A); the search, the fair matches fought and
// the ladder's other steps are built on it. It never writes the game's files.

// (Written as the JavaScript it is the twin of: `!(x > 0)` is how plan-net.mjs says it, NaN and all.)
#![allow(clippy::neg_cmp_op_on_partial_ord)]

mod json;
mod net;
mod table;
mod theatre;

use json::Json;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

/// The plans, in the network's order (planner.js PLANS).
const PLAN_NAMES: [&str; 9] = ["keep", "plain", "hold", "advance", "thrust", "gap", "pincer", "counter", "shield"];
/// The networks forge2.mjs tries each generation: units, temper.
const SETTINGS: [(usize, f64); 4] = [(32, 0.3), (64, 0.3), (32, 0.1), (16, 0.5)];

/// Jobs run on so many threads, each taking the next from a shared count; the answers in the jobs' order.
fn on_threads<T: Sync, R: Send>(jobs: &[T], threads: usize, work: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let answers: Mutex<Vec<Option<R>>> = Mutex::new((0..jobs.len()).map(|_| None).collect());
    std::thread::scope(|scope| {
        for _ in 0..threads.max(1).min(jobs.len().max(1)) {
            scope.spawn(|| {
                loop {
                    let at = next.fetch_add(1, Ordering::Relaxed);
                    if at >= jobs.len() {
                        break;
                    }
                    let answer = work(&jobs[at]);
                    answers.lock().unwrap()[at] = Some(answer);
                }
            });
        }
    });
    answers.into_inner().unwrap().into_iter().map(|answer| answer.expect("every job answered")).collect()
}

struct Args(Vec<String>);

impl Args {
    fn value(&self, name: &str, fallback: &str) -> String {
        let flag = format!("--{name}");
        match self.0.iter().position(|arg| *arg == flag) {
            Some(at) if at + 1 < self.0.len() && !self.0[at + 1].starts_with("--") => self.0[at + 1].clone(),
            _ => fallback.to_string(),
        }
    }

    fn number(&self, name: &str, fallback: f64) -> f64 {
        self.value(name, "").parse().unwrap_or(fallback)
    }
}

/// The threads to use where none are asked: all but six, at most eight (the owner plays on this machine).
fn threads_of(args: &Args) -> usize {
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
    args.number("threads", cores.saturating_sub(6).clamp(1, 8) as f64) as usize
}

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
}

fn theatres(args: &Args) -> Result<(), String> {
    let folder = PathBuf::from(args.value("theatres", &repo().join("crates/forces-arena/theatres").to_string_lossy()));
    let names = theatre::index(&folder)?;
    let started = Instant::now();
    let read = on_threads(&names, threads_of(args), |name| {
        theatre::Theatre::read(&folder.join(name)).map(|mut theatre| {
            let wrong = theatre.misplaced();
            (format!("{}-{}", theatre.a, theatre.b), theatre.world.count, theatre.towns.len(), wrong)
        })
    });
    let mut bad = 0;
    for entry in read {
        let (name, regions, towns, wrong) = entry?;
        if !wrong.is_empty() {
            bad += 1;
        }
        println!("{name}: {regions} regions, {towns} towns{}", if wrong.is_empty() { String::from(", every town where the atlas has it") } else { format!(", {} misplaced: {}", wrong.len(), wrong.join("; ")) });
    }
    println!("{} theatres read in {} ms; {bad} with a town misplaced", names.len(), started.elapsed().as_millis());
    if bad > 0 { Err("a theatre's map is not the atlas's".into()) } else { Ok(()) }
}

fn say(log: &Path, line: &str) {
    println!("{line}");
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(log) {
        let _ = writeln!(file, "{line}");
    }
}

fn train(args: &Args) -> Result<(), String> {
    let records_path = PathBuf::from(args.value("records", ""));
    let run = PathBuf::from(args.value("run", ""));
    if records_path.as_os_str().is_empty() || run.as_os_str().is_empty() {
        return Err("train --records FILE --run DIR".into());
    }
    std::fs::create_dir_all(&run).map_err(|error| error.to_string())?;
    let generation = args.number("generation", 0.0) as u32;
    let epochs = args.number("epochs", 200.0) as usize;
    let log = run.join("log.txt");
    let state_path = run.join("state.json");
    let mut state = std::fs::read_to_string(&state_path).ok().and_then(|text| Json::read(&text).ok()).unwrap_or(json::object(vec![("trained", Json::List(Vec::new()))]));
    let trained: Vec<f64> = state.get("trained").map(Json::numbers).unwrap_or_default();
    if trained.contains(&f64::from(generation)) {
        say(&log, &format!("generation {generation} is taught already (state.json): nothing to do"));
        return Ok(());
    }
    let started = Instant::now();
    let text = std::fs::read_to_string(&records_path).map_err(|error| format!("{}: {error}", records_path.display()))?;
    let records: Vec<Json> = text.lines().filter(|line| !line.is_empty()).map(Json::read).collect::<Result<_, _>>()?;
    let plans: Vec<String> = PLAN_NAMES.iter().map(|name| name.to_string()).collect();
    // A sixth of the wars kept out (forge2.mjs): the wars by their names as texts sort, every sixth from the sixth.
    let mut wars: Vec<String> = records.iter().filter_map(|record| record.get("w").and_then(Json::text).map(str::to_string)).collect();
    wars.sort();
    wars.dedup();
    let kept_out: std::collections::HashSet<&String> = wars.iter().enumerate().filter(|(at, _)| at % 6 == 5).map(|(_, war)| war).collect();
    let out_of = |record: &Json| record.get("w").and_then(Json::text).is_some_and(|war| kept_out.contains(&war.to_string()));
    let learn_records: Vec<Json> = records.iter().filter(|record| !out_of(record)).cloned().collect();
    let check_records: Vec<Json> = records.iter().filter(|record| out_of(record)).cloned().collect();
    let learn = net::looks_of(&learn_records, &plans);
    let check = net::looks_of(&check_records, &plans);
    say(&log, &format!("generation {generation}: {} looks of {} wars, {} learnt from and {} kept out; {epochs} epochs; {} threads", records.len(), wars.len(), learn.len(), check.len(), threads_of(args)));
    let scores = on_threads(&SETTINGS, threads_of(args), |(hidden, temper)| {
        let net = net::train(&learn, &plans, net::Teach { hidden: *hidden, temper: *temper, epochs, seed: generation + 1, ..net::Teach::default() });
        net::score(&check, &|look| net.choose(&look.x), 0.15)
    });
    let mut best = 0;
    for (at, ((hidden, temper), score)) in SETTINGS.iter().zip(&scores).enumerate() {
        say(&log, &format!("   network {hidden} units, temper {temper}: on the wars kept out it gives the search's best {:.0}% of the time, where clearly best ({:.0}% of the looks) {:.0}%, and gives up {:.3} ({} s)", 100.0 * score.agree, 100.0 * score.clear_share, 100.0 * score.clear, score.regret, started.elapsed().as_secs()));
        if score.regret < scores[best].regret {
            best = at;
        }
    }
    let (hidden, temper) = SETTINGS[best];
    let all = net::looks_of(&records, &plans);
    let challenger = net::train(&all, &plans, net::Teach { hidden, temper, epochs, seed: generation + 1, ..net::Teach::default() });
    let name = format!("challenger-{generation}.json");
    let trained_text = format!("{} generation {generation}: {} looks, {hidden} units, temper {temper} (the native arena)", run.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default(), records.len());
    std::fs::write(run.join(&name), challenger.to_json(&trained_text).write()).map_err(|error| error.to_string())?;
    let mut list: Vec<Json> = trained.iter().map(|value| Json::Number(*value)).collect();
    list.push(Json::Number(f64::from(generation)));
    if let Json::Object(entries) = &mut state {
        entries.retain(|(key, _)| key != "trained");
        entries.push(("trained".into(), Json::List(list)));
        entries.retain(|(key, _)| key != &format!("gen{generation}"));
        entries.push((format!("gen{generation}"), json::object(vec![("hidden", Json::Number(hidden as f64)), ("temper", Json::Number(temper)), ("agree", Json::Number(scores[best].agree)), ("clear", Json::Number(scores[best].clear)), ("regret", Json::Number(scores[best].regret)), ("looks", Json::Number(records.len() as f64))])));
    }
    std::fs::write(&state_path, state.write()).map_err(|error| error.to_string())?;
    say(&log, &format!("   the challenger ({hidden} units, temper {temper}) taught on all {} looks, written to {} ({} s)", all.len(), run.join(&name).display(), started.elapsed().as_secs()));
    Ok(())
}

fn match_table(args: &Args) -> Result<(), String> {
    let file = PathBuf::from(args.value("margins", ""));
    let text = std::fs::read_to_string(&file).map_err(|error| format!("{}: {error}", file.display()))?;
    let value = Json::read(&text)?;
    let wars: Vec<(String, String, Option<f64>)> = value
        .get("margins")
        .map(Json::list)
        .unwrap_or(&[])
        .iter()
        .map(|war| {
            let pair: Vec<&str> = war.get("pair").map(Json::list).unwrap_or(&[]).iter().filter_map(Json::text).collect();
            (war.get("rival").and_then(Json::text).unwrap_or("").to_string(), pair.join("-"), war.get("margin").and_then(Json::number))
        })
        .collect();
    let fought: Vec<table::Fought> = wars.iter().map(|(rival, theatre, margin)| table::Fought { rival, theatre, margin: *margin }).collect();
    print!("{}", table::say(&format!("{}, fair matches:", value.get("who").and_then(Json::text).unwrap_or("")), &table::table(&fought)));
    Ok(())
}

fn main() {
    let args = Args(std::env::args().skip(1).collect());
    let done = match args.0.first().map(String::as_str) {
        Some("theatres") => theatres(&args),
        Some("train") => train(&args),
        Some("table") => match_table(&args),
        _ => Err("forces-arena theatres | train | table (see src/main.rs)".into()),
    };
    if let Err(error) = done {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
