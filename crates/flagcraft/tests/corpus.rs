//! The shared cleaning corpus (`svg-corpus.json`, written by `scripts/flagcraft/write-corpus.mjs`
//! from the JavaScript cleaner, `server/flagSvg.js`): the Rust cleaner must accept and refuse the
//! same files and write exactly the same SVG, and cleaning what it wrote must change nothing.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use flagcraft::sanitize;
use serde_json::Value;

const CORPUS: &str = include_str!("svg-corpus.json");

fn input(case: &Value) -> String {
    if let Some(s) = case["input"].as_str() {
        return s.to_string();
    }
    let b = &case["build"];
    let n = b["count"].as_u64().unwrap() as usize;
    format!("{}{}{}{}", b["before"].as_str().unwrap(), b["open"].as_str().unwrap().repeat(n), b["close"].as_str().unwrap().repeat(n), b["after"].as_str().unwrap())
}

#[test]
fn the_rust_cleaner_writes_what_the_javascript_one_writes() {
    let cases: Vec<Value> = serde_json::from_str(CORPUS).unwrap();
    assert!(cases.len() > 80, "{} cases", cases.len());
    let mut wrong = Vec::new();
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let got = sanitize::document(&input(case));
        match (case["ok"].as_bool().unwrap(), &got) {
            (true, Ok(svg)) if Some(svg.as_str()) == case["svg"].as_str() => {}
            (false, Err(_)) => {}
            _ => wrong.push(format!("{name}: expected {}, got {got:?}", case["svg"].as_str().unwrap_or("refused"))),
        }
    }
    assert!(wrong.is_empty(), "{} of {} differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

#[test]
fn cleaning_twice_changes_nothing() {
    let cases: Vec<Value> = serde_json::from_str(CORPUS).unwrap();
    for case in &cases {
        if let Some(svg) = case["svg"].as_str() {
            assert_eq!(sanitize::document(svg).as_deref(), Ok(svg), "{}", case["name"]);
        }
    }
}
