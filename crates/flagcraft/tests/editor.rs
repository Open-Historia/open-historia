//! The editor as the front ends drive it: JSON commands in, JSON state out, SVG saved and opened.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use flagcraft::doc::{Kind, Paint};
use flagcraft::{Editor, Ratio};
use serde_json::{Value, json};

fn run(e: &mut Editor, cmd: Value) -> Value {
    let reply: Value = serde_json::from_str(&e.apply_json(&cmd.to_string())).unwrap();
    assert_eq!(reply["ok"], true, "{cmd} -> {}", reply["error"]);
    reply
}

fn fonts(e: &mut Editor) {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/flagcraft/fonts");
    for fam in flagcraft::text::FAMILIES {
        for face in fam.faces {
            for (i, file) in face.files.iter().enumerate() {
                assert!(e.load_font(face.key, i, std::fs::read(dir.join(file)).unwrap()));
            }
        }
    }
}

fn selected(reply: &Value) -> Vec<String> {
    reply["state"]["selection"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect()
}

#[test]
fn a_designed_flag_saves_and_opens_the_same() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    fonts(&mut e);
    run(&mut e, json!({"cmd": "template", "id": "tricolor-h", "colors": ["#0038a8", "#ffffff", "#ce1126"]}));
    run(&mut e, json!({"cmd": "add", "kind": "symbol", "symbol": "eagle", "fill": "#fcd116"}));
    let star = run(&mut e, json!({"cmd": "add", "kind": "star", "x": 150, "y": 100, "size": 80, "fill": {"type": "linear", "angle": 90, "stops": [{"at": 0, "color": "#ffffff"}, {"at": 1, "color": "#fcd116"}]}}));
    let star_id = selected(&star)[0].clone();
    run(&mut e, json!({"cmd": "mirror", "ids": [star_id], "axis": "x", "copy": true}));
    run(&mut e, json!({"cmd": "add", "kind": "text", "text": "LIBERTAS", "font": "cinzel", "y": 520}));

    let svg = e.export_svg().unwrap();
    assert!(svg.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"900\" height=\"600\""), "{}", &svg[..120]);
    assert!(svg.contains("<metadata id=\"oh-flag\">"));
    assert!(svg.contains("linearGradient"));
    assert!(!svg.contains("<text"), "lettering is saved as outlines");

    let opened = Editor::open(&svg).unwrap();
    assert_eq!(opened.doc(), e.doc(), "the saved design is the design");
    // And what it draws is the same.
    let mut reopened = opened;
    fonts(&mut reopened);
    assert_eq!(reopened.export_svg().unwrap(), svg);
}

#[test]
fn lettering_keeps_its_shape_when_one_side_is_typed() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    fonts(&mut e);
    let id = selected(&run(&mut e, json!({"cmd": "add", "kind": "text", "text": "CONCORDIA"})))[0].clone();
    let (w, h) = (e.doc().layer(&id).unwrap().w, e.doc().layer(&id).unwrap().h);
    run(&mut e, json!({"cmd": "set", "ids": [id], "patch": {"h": h / 2.0}}));
    let l = e.doc().layer(&id).unwrap();
    assert!((l.w - w / 2.0).abs() < 1e-9 && (l.h - h / 2.0).abs() < 1e-9);
    // Both sides given: stretched as asked.
    run(&mut e, json!({"cmd": "set", "ids": [id], "patch": {"w": 100, "h": 100}}));
    assert_eq!((e.doc().layer(&id).unwrap().w, e.doc().layer(&id).unwrap().h), (100.0, 100.0));
}

#[test]
fn drags_are_one_undo_step() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let r = run(&mut e, json!({"cmd": "add", "kind": "rect"}));
    let id = selected(&r)[0].clone();
    for i in 0..5 {
        run(&mut e, json!({"cmd": "move", "ids": [id], "dx": 3, "dy": 1, "gesture": "drag-1", "i": i}));
    }
    run(&mut e, json!({"cmd": "endGesture"}));
    assert_eq!(e.doc().layer(&id).unwrap().x, 465.0);
    run(&mut e, json!({"cmd": "undo"}));
    assert_eq!(e.doc().layer(&id).unwrap().x, 450.0, "the whole drag undone at once");
    run(&mut e, json!({"cmd": "undo"}));
    assert!(e.doc().layer(&id).is_none(), "then the add");
    let r = run(&mut e, json!({"cmd": "redo"}));
    assert_eq!(r["state"]["canRedo"], true);
    let reply: Value = serde_json::from_str(&e.apply_json(r#"{"cmd":"redo"}"#)).unwrap();
    assert_eq!(reply["ok"], true);
    let reply: Value = serde_json::from_str(&e.apply_json(r#"{"cmd":"redo"}"#)).unwrap();
    assert_eq!(reply["ok"], false, "nothing left to redo");
}

#[test]
fn snapping_finds_the_centre() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let r = run(&mut e, json!({"cmd": "add", "kind": "ellipse", "x": 300, "y": 200, "size": 100}));
    let id = selected(&r)[0].clone();
    let r = run(&mut e, json!({"cmd": "move", "ids": [id], "dx": 146, "dy": 97, "snap": 8}));
    let l = e.doc().layer(&id).unwrap();
    assert_eq!((l.x, l.y), (450.0, 300.0));
    assert_eq!(r["guides"].as_array().unwrap().len(), 2);
}

#[test]
fn ratio_changes_stretch_fields_and_move_charges() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    run(&mut e, json!({"cmd": "template", "id": "emblem"}));
    run(&mut e, json!({"cmd": "ratio", "h": 1, "w": 2}));
    let field = &e.doc().layers[0];
    assert_eq!((field.w, field.x), (1200.0, 600.0));
    let star = e.doc().layers.iter().find(|l| l.kind == Kind::Star).unwrap();
    assert_eq!((star.x, star.w), (600.0, 240.0), "a charge keeps its size");
}

#[test]
fn booleans_make_one_path() {
    let mut e = Editor::new(Ratio { h: 1, w: 1 });
    let a = selected(&run(&mut e, json!({"cmd": "add", "kind": "ellipse", "size": 300, "fill": "#ce1126"})))[0].clone();
    let b = selected(&run(&mut e, json!({"cmd": "add", "kind": "ellipse", "size": 260, "x": 360, "fill": "#ffffff"})))[0].clone();
    let r = run(&mut e, json!({"cmd": "boolean", "ids": [a, b], "op": "subtract"}));
    let id = selected(&r)[0].clone();
    let l = e.doc().layer(&id).unwrap();
    assert_eq!(l.kind, Kind::Path);
    assert_eq!(l.fill, Paint::Solid("#ce1126".into()), "minus front keeps the back colour");
    assert_eq!(e.doc().layers.len(), 2, "field plus the crescent");
    assert_eq!(e.hit(170.0, 300.0).as_deref(), Some(id.as_str()));
    assert_ne!(e.hit(360.0, 300.0).as_deref(), Some(id.as_str()), "the bite is empty");
}

#[test]
fn align_and_arrange() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let a = selected(&run(&mut e, json!({"cmd": "add", "kind": "rect", "x": 100, "y": 100})))[0].clone();
    run(&mut e, json!({"cmd": "align", "ids": [a], "to": "right"}));
    run(&mut e, json!({"cmd": "align", "ids": [a], "to": "vcenter"}));
    let l = e.doc().layer(&a).unwrap();
    assert_eq!((l.x + l.w / 2.0, l.y), (900.0, 300.0));
    run(&mut e, json!({"cmd": "arrange", "ids": [a], "to": "back"}));
    assert_eq!(e.doc().layers[0].id, a);
    run(&mut e, json!({"cmd": "arrange", "ids": [a], "to": "forward"}));
    assert_eq!(e.doc().layers[1].id, a);
}

#[test]
fn imports_a_simple_svg_as_layers_and_traces_a_picture() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let r = run(&mut e, json!({"cmd": "import", "svg": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 20'><rect width='30' height='20' fill='#fff'/><circle cx='15' cy='10' r='6' fill='#bc002d'/></svg>"}));
    assert_eq!(selected(&r).len(), 2);
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    run(&mut e, json!({"cmd": "trace", "href": png}));
    assert!(e.view_svg().contains("<image"), "the editor shows the trace picture");
    let saved = e.export_svg().unwrap();
    assert!(!saved.contains("<image") && !saved.contains("base64"), "a saved flag never carries it");
    let reply: Value = serde_json::from_str(&e.apply_json(&json!({"cmd": "trace", "href": "https://example.com/a.png"}).to_string())).unwrap();
    assert_eq!(reply["ok"], false);
}

#[test]
fn replacing_with_a_saved_flag_restores_it() {
    let mut a = Editor::new(Ratio { h: 1, w: 2 });
    run(&mut a, json!({"cmd": "template", "id": "nordic"}));
    let svg = a.export_svg().unwrap();
    let mut b = Editor::new(Ratio { h: 2, w: 3 });
    run(&mut b, json!({"cmd": "import", "svg": svg, "replace": true}));
    assert_eq!(b.doc(), a.doc());
    run(&mut b, json!({"cmd": "undo"}));
    assert_eq!(b.doc().ratio, Ratio { h: 2, w: 3 });
}

#[test]
fn bad_commands_change_nothing() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let before = e.doc().clone();
    for bad in [r#"{"cmd":"nope"}"#, r#"{"cmd":"add","kind":"symbol","symbol":"unicorn"}"#, r#"{"cmd":"set","ids":["missing"],"patch":{}}"#, "not json"] {
        let reply: Value = serde_json::from_str(&e.apply_json(bad)).unwrap();
        assert_eq!(reply["ok"], false, "{bad}");
        assert!(reply["state"]["doc"].is_object());
    }
    assert_eq!(e.doc(), &before);
    assert!(!e.state().can_undo);
}

#[test]
fn an_empty_flag_cannot_be_saved() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let id = e.doc().layers[0].id.clone();
    run(&mut e, json!({"cmd": "delete", "ids": [id]}));
    assert!(e.export_svg().is_err());
}

#[test]
fn the_catalog_lists_everything() {
    let c: Value = serde_json::from_str(&flagcraft::api::catalog()).unwrap();
    assert_eq!(c["templates"].as_array().unwrap().len(), 13);
    assert!(c["symbols"].as_array().unwrap().len() >= 25);
    for s in c["symbols"].as_array().unwrap() {
        assert!(s["d"].as_str().unwrap().starts_with('M'));
        assert_eq!(s["licence"], "AGPL-3.0-or-later");
    }
    assert!(flagcraft::api::template_preview("saltire", Ratio { h: 1, w: 2 }, &[]).unwrap().contains("width=\"1200\""));
}

/// A flag document as a saved SVG carries it.
fn saved(design: &Value) -> String {
    let json = design.to_string().replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600"><metadata id="oh-flag">{json}</metadata></svg>"#)
}

/// On a 1 MB stack: the size of Rust's WebAssembly stack and of a Windows main thread.
fn on_small_stack(f: impl FnOnce() + Send + 'static) {
    std::thread::Builder::new().stack_size(1 << 20).spawn(f).unwrap().join().unwrap();
}

#[test]
fn deep_files_are_refused_not_a_stack_overflow() {
    on_small_stack(|| {
        for depth in [2_000, 3_000, 5_000] {
            let deep = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2">{}<rect width="3" height="2"/>{}</svg>"#, "<g>".repeat(depth), "</g>".repeat(depth));
            assert!(Editor::open(&deep).err().unwrap().contains("nested too deeply"), "{depth}");
            assert!(flagcraft::sanitize::document(&deep).is_err(), "{depth}");
            let mut e = Editor::new(Ratio { h: 2, w: 3 });
            let reply: Value = serde_json::from_str(&e.apply_json(&json!({"cmd": "import", "svg": deep, "replace": false}).to_string())).unwrap();
            assert_eq!(reply["ok"], false);
        }
        // The second route: an artwork nested 5,000 deep inside a saved design's metadata (text to
        // the JavaScript cleaner, which stores it). Opening it drops that layer and keeps the rest.
        let art = format!("{}{}", "<g>".repeat(5_000), "</g>".repeat(5_000));
        let svg = saved(&json!({"format": "oh-flag", "version": 1, "ratio": {"h": 2, "w": 3}, "layers": [
            {"id": "l1", "kind": "rect", "x": 450, "y": 300, "w": 900, "h": 600, "fill": "#ffffff"},
            {"id": "l2", "kind": "artwork", "x": 450, "y": 300, "w": 900, "h": 600, "art": art, "artBox": [0, 0, 3, 2]}
        ]}));
        assert!(flagcraft::sanitize::document(&svg).is_ok(), "the cleaner keeps the design as text");
        let opened = Editor::open(&svg).unwrap();
        assert_eq!(opened.doc().layers.iter().map(|l| l.kind).collect::<Vec<_>>(), vec![Kind::Rect]);
    });
}

#[test]
fn an_artwork_that_multiplies_is_refused_wherever_it_comes_from() {
    let mut chain = String::from(r#"<defs><rect id="a0" width="1" height="1"/>"#);
    for i in 1..=30 {
        chain.push_str(&format!(r##"<g id="a{i}"><use href="#a{}"/><use href="#a{}" x="1"/></g>"##, i - 1, i - 1));
    }
    chain.push_str(r##"</defs><use href="#a30"/>"##);
    let file = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20">{chain}</svg>"#);
    assert!(Editor::open(&file).err().unwrap().contains("too many copies"));
    let svg = saved(&json!({"format": "oh-flag", "version": 1, "ratio": {"h": 2, "w": 3}, "layers": [
        {"id": "l1", "kind": "artwork", "x": 450, "y": 300, "w": 900, "h": 600, "art": chain, "artBox": [0, 0, 30, 20]}
    ]}));
    assert!(Editor::open(&svg).unwrap().doc().layers.is_empty(), "the artwork in the design is cleaned too");
}

#[test]
fn an_artwork_too_large_to_save_is_refused_when_imported() {
    let mut body = String::from(r#"<defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>"#);
    for i in 0..2_600 {
        body.push_str(&format!(r#"<rect x="{}" y="{}" width="2" height="3" fill="url(#g)"/>"#, i % 300, i / 300));
    }
    let file = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200">{body}</svg>"#);
    assert!(file.len() > 120_000);
    assert!(Editor::open(&file).err().unwrap().contains("too detailed"));
    // One that fits saves, even though the artwork is written twice (picture and design).
    let half = body.match_indices("<rect").nth(1_000).map_or(body.len(), |(i, _)| i);
    let small = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200">{}</svg>"#, body.get(..half).unwrap());
    let e = Editor::open(&small).unwrap();
    assert_eq!(e.doc().layers[0].kind, Kind::Artwork);
    assert!(e.export_svg().is_ok());
}

#[test]
fn a_saved_path_far_outside_its_box_is_dropped() {
    let svg = saved(&json!({"format": "oh-flag", "version": 1, "ratio": {"h": 2, "w": 3}, "layers": [
        {"id": "l1", "kind": "path", "x": 450, "y": 300, "w": 900, "h": 600, "d": "M-0.5 -0.5L1e300 0L0 1e300Z", "fill": "#ff0000"},
        {"id": "l2", "kind": "path", "x": 450, "y": 300, "w": 900, "h": 600, "d": "M-0.5 -0.5L0.5 -0.5L0.5 0.5Z", "fill": "#00ff00"}
    ]}));
    let e = Editor::open(&svg).unwrap();
    assert_eq!(e.doc().layers.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(), vec!["l2"]);
}

#[test]
fn lettering_keeps_its_stretch_when_the_flag_opens_again() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    fonts(&mut e);
    let id = selected(&run(&mut e, json!({"cmd": "add", "kind": "text", "text": "CONCORDIA", "font": "cinzel"})))[0].clone();
    run(&mut e, json!({"cmd": "set", "ids": [id], "patch": {"w": 800, "h": 60}}));
    let svg = e.export_svg().unwrap();

    let mut opened = Editor::open(&svg).unwrap();
    assert_eq!(opened.doc().layer(&id).unwrap().w, 800.0);
    assert!(opened.export_svg().unwrap_err().contains("typeface"), "no save without the lettering");
    fonts(&mut opened);
    assert_eq!(opened.doc().layer(&id).unwrap().w, 800.0, "the stretch survives the typeface arriving");
    assert_eq!(opened.export_svg().unwrap(), svg);
}

#[test]
fn lettering_added_before_its_typeface_is_fitted_when_it_arrives() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let id = selected(&run(&mut e, json!({"cmd": "add", "kind": "text", "text": "CONCORDIA", "font": "cinzel"})))[0].clone();
    let placeholder = e.doc().layer(&id).unwrap().w;
    assert!(e.export_svg().is_err());
    fonts(&mut e);
    let fitted = e.doc().layer(&id).unwrap().w;
    assert!((fitted - placeholder).abs() > 1.0, "{placeholder} -> {fitted}");
    assert!(e.export_svg().unwrap().contains("<path"));
}
