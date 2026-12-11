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

// --- the drawing tools (2026-12-08) -------------------------------------------------------------

fn layer(r: &Value, id: &str) -> Value {
    r["state"]["doc"]["layers"].as_array().unwrap().iter().find(|l| l["id"] == id).unwrap().clone()
}

fn nodes(e: &Editor, id: &str) -> Value {
    serde_json::from_str(&e.nodes_json(id).unwrap()).unwrap()
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 0.05
}

#[test]
fn a_shape_dragged_out_is_one_undo_step() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let r = run(&mut e, json!({"cmd": "add", "kind": "rect", "x": 105, "y": 105, "w": 10, "h": 10, "corner": 0.2, "stroke": "#000000", "strokeWidth": 4, "gesture": "draw-1"}));
    let id = selected(&r)[0].clone();
    let l = layer(&r, &id);
    assert_eq!((l["w"].as_f64(), l["corner"].as_f64(), l["strokeWidth"].as_f64()), (Some(10.0), Some(0.2), Some(4.0)));
    for i in 1..6 {
        let s = 10.0 + 20.0 * f64::from(i);
        run(&mut e, json!({"cmd": "set", "ids": [id], "patch": {"x": 100.0 + s / 2.0, "y": 100.0 + s / 2.0, "w": s, "h": s}, "gesture": "draw-1"}));
    }
    run(&mut e, json!({"cmd": "endGesture"}));
    assert_eq!(e.doc().layer(&id).unwrap().w, 110.0);
    run(&mut e, json!({"cmd": "undo"}));
    assert!(e.doc().layer(&id).is_none(), "one undo takes the whole drawing away");
    // Stars and polygons take their points and sides as they are drawn.
    let r = run(&mut e, json!({"cmd": "add", "kind": "star", "w": 80, "h": 80, "points": 7, "inner": 0.6}));
    let star = layer(&r, &selected(&r)[0]);
    assert_eq!((star["points"].as_u64(), star["inner"].as_f64()), (Some(7), Some(0.6)));
    let r = run(&mut e, json!({"cmd": "add", "kind": "polygon", "w": 80, "h": 80, "sides": 99}));
    assert_eq!(layer(&r, &selected(&r)[0])["sides"].as_u64(), Some(12), "bounded as a patch is");
}

#[test]
fn the_pen_draws_lines_and_closed_curves() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    // A straight level line: no fill, an outline, a box as thin as can be.
    let r = run(&mut e, json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": [{"p": [100, 300]}, {"p": [500, 300]}], "closed": false}]}, "stroke": "#ce1126", "strokeWidth": 10, "strokeCap": "round"}));
    let line = selected(&r)[0].clone();
    let l = e.doc().layer(&line).unwrap();
    assert!(l.fill.is_none());
    assert_eq!((l.x, l.y, l.w, l.stroke_width), (300.0, 300.0, 400.0, 10.0));
    assert_eq!(e.hit(300.0, 303.0).as_deref(), Some(line.as_str()), "a line is grabbed by its outline");
    assert_ne!(e.hit(300.0, 330.0).as_deref(), Some(line.as_str()));
    // A closed curve: corners and a smooth point, filled.
    let r = run(&mut e, json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": [
        {"p": [600, 100]}, {"p": [800, 100]}, {"p": [700, 300], "in": [800, 250], "out": [600, 350]}], "closed": true}]}, "fill": "#1f6b45"}));
    let shape = selected(&r)[0].clone();
    let n = nodes(&e, &shape);
    let anchors = n["subpaths"][0]["anchors"].as_array().unwrap();
    assert_eq!(anchors.len(), 3);
    assert_eq!(n["subpaths"][0]["closed"], true);
    assert_eq!(anchors[2]["kind"], "Smooth");
    assert!(close(anchors[2]["out"][0].as_f64().unwrap(), 600.0) && close(anchors[2]["out"][1].as_f64().unwrap(), 350.0), "{n}");
    // Saved and opened again: the line and the curve as they were.
    let svg = e.export_svg().unwrap();
    assert!(svg.contains(r##"fill="none" stroke="#ce1126" stroke-width="10" stroke-linejoin="round" stroke-linecap="round""##), "{svg}");
    assert!(svg.contains(r#""version":2"#), "no fill needs version 2");
    let back = Editor::open(&svg).unwrap();
    assert_eq!(back.export_svg().unwrap(), svg, "opens as it was saved");
    assert_eq!(back.doc().layers.iter().map(|l| (l.kind, l.d.clone())).collect::<Vec<_>>(), e.doc().layers.iter().map(|l| (l.kind, l.d.clone())).collect::<Vec<_>>());
}

#[test]
fn the_pencil_smooths_a_stroke() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let points: Vec<[f64; 2]> = (0..=200).map(|i| {
        let t = f64::from(i) / 200.0 * std::f64::consts::PI;
        // A wobbly arch, as a hand draws it.
        [100.0 + 600.0 * t / std::f64::consts::PI, 400.0 - 250.0 * t.sin() + if i % 2 == 0 { 0.6 } else { -0.6 }]
    }).collect();
    let r = run(&mut e, json!({"cmd": "freehand", "points": points, "stroke": "#000000", "strokeWidth": 5}));
    let id = selected(&r)[0].clone();
    let n = nodes(&e, &id);
    let count = n["subpaths"][0]["anchors"].as_array().unwrap().len();
    assert!(count < 20, "201 points smoothed into {count} anchors");
    let l = e.doc().layer(&id).unwrap();
    assert!(l.fill.is_none() && close(l.x, 400.0) && (l.h - 250.0).abs() < 3.0, "{l:?}");
    let bad: Value = serde_json::from_str(&e.apply_json(r#"{"cmd":"freehand","points":[[1,1]]}"#)).unwrap();
    assert_eq!(bad["ok"], false);
}

#[test]
fn points_move_handles_turn_and_points_come_and_go() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let r = run(&mut e, json!({"cmd": "add", "kind": "rect", "x": 300, "y": 300, "w": 200, "h": 100, "rot": 30}));
    let id = selected(&r)[0].clone();
    let r = run(&mut e, json!({"cmd": "toPath", "ids": [id]}));
    let l = layer(&r, &id);
    assert_eq!((l["kind"].as_str(), l["rot"].as_f64()), (Some("path"), Some(30.0)), "a converted shape keeps its turn");
    let start = nodes(&e, &id);
    let a0 = start["subpaths"][0]["anchors"][0]["p"].clone();
    // A drag of the first point, sent as the pointer moves: always from where it began.
    for k in 1..=10 {
        run(&mut e, json!({"cmd": "moveNodes", "id": id, "nodes": [[0, 0]], "dx": 4 * k, "dy": -2 * k, "gesture": "node-1"}));
    }
    run(&mut e, json!({"cmd": "endGesture"}));
    let moved = nodes(&e, &id);
    let a = &moved["subpaths"][0]["anchors"];
    assert!(close(a[0]["p"][0].as_f64().unwrap(), a0[0].as_f64().unwrap() + 40.0) && close(a[0]["p"][1].as_f64().unwrap(), a0[1].as_f64().unwrap() - 20.0), "{moved}");
    for i in 1..4 {
        assert!(close(a[i]["p"][0].as_f64().unwrap(), start["subpaths"][0]["anchors"][i]["p"][0].as_f64().unwrap()), "the others stay");
    }
    run(&mut e, json!({"cmd": "undo"}));
    assert_eq!(nodes(&e, &id)["subpaths"][0]["anchors"][0]["p"], a0, "the drag is one step");
    // A point added on a side, made smooth, its handle dragged, made a corner again, deleted.
    let near: Value = serde_json::from_str(&e.nearest_json(&id, 300.0, 300.0).unwrap()).unwrap();
    assert!(near["distance"].as_f64().unwrap() < 60.0);
    let seg = near["segment"].clone();
    run(&mut e, json!({"cmd": "insertNode", "id": id, "segment": seg, "t": 0.5}));
    let i = seg[1].as_u64().unwrap() as usize + 1;
    assert_eq!(nodes(&e, &id)["subpaths"][0]["anchors"].as_array().unwrap().len(), 5);
    run(&mut e, json!({"cmd": "smoothNode", "id": id, "node": [0, i], "smooth": true}));
    let smooth = nodes(&e, &id)["subpaths"][0]["anchors"][i].clone();
    assert_eq!(smooth["kind"], "Smooth");
    let p = [smooth["p"][0].as_f64().unwrap(), smooth["p"][1].as_f64().unwrap()];
    run(&mut e, json!({"cmd": "moveHandle", "id": id, "node": [0, i], "out": true, "x": p[0] + 30.0, "y": p[1] + 30.0, "gesture": "h-1"}));
    let turned = nodes(&e, &id)["subpaths"][0]["anchors"][i].clone();
    assert!(close(turned["out"][0].as_f64().unwrap(), p[0] + 30.0));
    let (ix, iy) = (turned["in"][0].as_f64().unwrap() - p[0], turned["in"][1].as_f64().unwrap() - p[1]);
    assert!(ix < 0.0 && iy < 0.0 && (ix - iy).abs() < 0.1, "the other handle turns to stay in line: {turned}");
    run(&mut e, json!({"cmd": "endGesture"}));
    run(&mut e, json!({"cmd": "smoothNode", "id": id, "node": [0, i], "smooth": false}));
    let corner = nodes(&e, &id)["subpaths"][0]["anchors"][i].clone();
    assert!(corner.get("in").is_none() && corner.get("out").is_none(), "a corner has no handles: {corner}");
    run(&mut e, json!({"cmd": "deleteNodes", "id": id, "nodes": [[0, i]]}));
    assert_eq!(nodes(&e, &id)["subpaths"][0]["anchors"].as_array().unwrap().len(), 4);
    // Deleting all but one point deletes the layer.
    run(&mut e, json!({"cmd": "deleteNodes", "id": id, "nodes": [[0, 0], [0, 1], [0, 2]]}));
    assert!(e.doc().layer(&id).is_none());
}

#[test]
fn every_kind_converts_to_a_path_that_draws_the_same() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    fonts(&mut e);
    let mut ids = Vec::new();
    for kind in ["rect", "ellipse", "polygon", "star"] {
        ids.push(selected(&run(&mut e, json!({"cmd": "add", "kind": kind, "x": 450, "y": 300, "size": 200, "rot": 20})))[0].clone());
    }
    ids.push(selected(&run(&mut e, json!({"cmd": "add", "kind": "symbol", "symbol": "eagle"})))[0].clone());
    ids.push(selected(&run(&mut e, json!({"cmd": "add", "kind": "text", "text": "PAX", "font": "cinzel"})))[0].clone());
    for id in &ids {
        let before = flagcraft::geometry::bounds(e.doc().layer(id).unwrap(), e.fonts()).unwrap();
        run(&mut e, json!({"cmd": "toPath", "ids": [id]}));
        let l = e.doc().layer(id).unwrap();
        assert_eq!(l.kind, Kind::Path);
        let after = flagcraft::geometry::bounds(l, e.fonts()).unwrap();
        assert!((before.x0 - after.x0).abs() < 0.2 && (before.y1 - after.y1).abs() < 0.2 && (before.width() - after.width()).abs() < 0.3, "{id}: {before:?} {after:?}");
    }
}

#[test]
fn outlines_become_shapes() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let r = run(&mut e, json!({"cmd": "add", "kind": "ellipse", "size": 200, "fill": "#ffffff", "stroke": "#000000", "strokeWidth": 20}));
    let ring_of = selected(&r)[0].clone();
    let r = run(&mut e, json!({"cmd": "outlineStroke", "ids": [ring_of]}));
    let made = selected(&r);
    assert_eq!(made.len(), 2, "the fill and its outline");
    let (fill, ring) = (e.doc().layer(&made[0]).unwrap(), e.doc().layer(&made[1]).unwrap());
    assert!(fill.stroke.is_none());
    assert_eq!((ring.kind, ring.fill.clone()), (Kind::Path, Paint::Solid("#000000".into())));
    assert!(fill.group.is_some() && fill.group == ring.group, "grouped");
    assert!((ring.w - 220.0).abs() < 0.5, "as wide as the outline was drawn: {}", ring.w);
    assert_eq!(e.hit(450.0, 300.0).as_deref(), Some(made[0].as_str()), "the middle is the fill's");
    assert_eq!(e.hit(450.0 + 105.0, 300.0).as_deref(), Some(made[1].as_str()));
    // A line only outlined becomes its outline.
    let r = run(&mut e, json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": [{"p": [100, 100]}, {"p": [300, 100]}]}]}, "strokeWidth": 12, "stroke": "#ce1126"}));
    let line = selected(&r)[0].clone();
    run(&mut e, json!({"cmd": "outlineStroke", "ids": [line]}));
    let l = e.doc().layer(&line).unwrap();
    assert_eq!((l.fill.clone(), l.stroke.clone()), (Paint::Solid("#ce1126".into()), None));
    assert!((l.h - 12.0).abs() < 0.1);
}

#[test]
fn groups_scale_rotate_distribute_and_paste() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let ids: Vec<String> = [100.0, 250.0, 700.0]
        .iter()
        .map(|x| selected(&run(&mut e, json!({"cmd": "add", "kind": "rect", "x": x, "y": 300, "w": 40, "h": 40, "stroke": "#000000", "strokeWidth": 4})))[0].clone())
        .collect();
    run(&mut e, json!({"cmd": "distribute", "ids": ids, "axis": "x"}));
    let xs: Vec<f64> = ids.iter().map(|id| e.doc().layer(id).unwrap().x).collect();
    assert_eq!(xs, vec![100.0, 400.0, 700.0]);
    let r = run(&mut e, json!({"cmd": "group", "ids": [ids[0], ids[1]]}));
    let g = layer(&r, &ids[0])["group"].clone();
    assert!(g.is_string() && g == layer(&r, &ids[1])["group"]);
    // Scaled twice in one gesture: from the start each time, not compounded.
    for s in [1.5, 2.0] {
        run(&mut e, json!({"cmd": "scale", "ids": [ids[0], ids[1]], "sx": s, "sy": s, "ox": 80, "oy": 280, "strokes": true, "gesture": "scale-1"}));
    }
    run(&mut e, json!({"cmd": "endGesture"}));
    let a = e.doc().layer(&ids[0]).unwrap();
    assert_eq!((a.x, a.y, a.w, a.stroke_width), (120.0, 320.0, 80.0, 8.0));
    run(&mut e, json!({"cmd": "rotate", "ids": [ids[0]], "angle": 90, "ox": 120, "oy": 300, "gesture": "rot-1"}));
    let a = e.doc().layer(&ids[0]).unwrap();
    assert!((a.x - 100.0).abs() < 1e-9 && (a.y - 300.0).abs() < 1e-9 && a.rot == 90.0, "{a:?}");
    run(&mut e, json!({"cmd": "ungroup", "ids": [ids[1]]}));
    assert!(e.doc().layers.iter().all(|l| l.group.is_none()));
    // Copied as the state carries them, pasted as new layers in a new group.
    run(&mut e, json!({"cmd": "group", "ids": [ids[1], ids[2]]}));
    let copied: Vec<Value> = ids[1..].iter().map(|id| layer(&run(&mut e, json!({"cmd": "select", "ids": []})), id)).collect();
    let r = run(&mut e, json!({"cmd": "paste", "layers": copied, "dx": 10, "dy": 10}));
    let pasted = selected(&r);
    assert_eq!(pasted.len(), 2);
    assert!(pasted.iter().all(|p| !ids.contains(p)));
    let (p0, p1) = (e.doc().layer(&pasted[0]).unwrap(), e.doc().layer(&pasted[1]).unwrap());
    assert_eq!(p0.group, p1.group);
    assert_ne!(p0.group, e.doc().layer(&ids[1]).unwrap().group, "a new group");
    assert_eq!(p0.x, e.doc().layer(&ids[1]).unwrap().x + 10.0);
}

#[test]
fn points_snap_to_the_flag_other_layers_and_the_grid() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let (x, y, guides) = e.snap_point(447.0, 296.0, 6.0, None, &[]);
    assert_eq!((x, y, guides.len()), (450.0, 300.0, 2));
    let (x, y, _) = e.snap_point(83.0, 121.0, 4.0, Some(20.0), &[]);
    assert_eq!((x, y), (80.0, 120.0));
    let id = selected(&run(&mut e, json!({"cmd": "add", "kind": "rect", "x": 600, "y": 100, "w": 100, "h": 50})))[0].clone();
    assert_eq!(e.snap_point(553.0, 77.0, 4.0, None, &[]).0, 550.0, "the other layer's edge");
    assert_eq!(e.snap_point(553.0, 77.0, 4.0, None, std::slice::from_ref(&id)).0, 553.0, "not its own");
    run(&mut e, json!({"cmd": "move", "ids": [id], "dx": 23, "dy": 0, "snap": 4, "grid": 25}));
    assert_eq!(e.doc().layer(&id).unwrap().x, 625.0, "its edges onto the grid");
}

#[test]
fn bad_drawing_commands_change_nothing() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let before = e.doc().clone();
    for bad in [
        json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": [{"p": [1, 1]}]}]}}),
        json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": [{"p": [5, 5]}, {"p": [5, 5]}]}]}}),
        json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": [{"p": [1, 1]}, {"p": [1e300, 1]}]}]}}),
        json!({"cmd": "moveNodes", "id": "nope", "nodes": [[0, 0]], "dx": 1, "dy": 1}),
        json!({"cmd": "insertNode", "id": "l1", "segment": [0, 99], "t": 0.5}),
        json!({"cmd": "scale", "ids": ["l1"], "sx": 0, "sy": 1, "ox": 0, "oy": 0}),
        json!({"cmd": "group", "ids": ["l1"]}),
        json!({"cmd": "distribute", "ids": ["l1"], "axis": "y"}),
        json!({"cmd": "outlineStroke", "ids": ["l1"]}),
        json!({"cmd": "paste", "layers": []}),
    ] {
        let reply: Value = serde_json::from_str(&e.apply_json(&bad.to_string())).unwrap();
        assert_eq!(reply["ok"], false, "{bad}");
        assert_eq!(e.doc(), &before, "{bad}");
    }
    let many: Vec<Value> = (0..=flagcraft::editor::MAX_NODES).map(|i| json!({"p": [i, i]})).collect();
    let reply: Value = serde_json::from_str(&e.apply_json(&json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": many}]}}).to_string())).unwrap();
    assert_eq!(reply["ok"], false, "too many points");
}

// --- the review of 2026-12-09 ---------------------------------------------------------------------

#[test]
fn no_command_leaves_a_layer_a_saved_flag_cannot_hold() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    let a = selected(&run(&mut e, json!({"cmd": "add", "kind": "rect", "w": 100, "h": 100})))[0].clone();
    let p = selected(&run(&mut e, json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": [{"p": [100, 100]}, {"p": [300, 120]}, {"p": [200, 300]}], "closed": true}]}})))[0].clone();
    let before = e.doc().clone();
    let copied: Value = serde_json::from_str::<Value>(&e.state_json()).unwrap()["state"]["doc"]["layers"][1].clone();
    for bad in [
        json!({"cmd": "scale", "ids": [a], "sx": 1e306, "sy": 1e306, "ox": 0, "oy": 0}),
        json!({"cmd": "scale", "ids": [a], "sx": 1e6, "sy": 1, "ox": 0, "oy": 0}),
        json!({"cmd": "moveHandle", "id": p, "node": [0, 0], "out": true, "x": 1.7e308, "y": 0}),
        json!({"cmd": "moveNodes", "id": p, "nodes": [[0, 0]], "dx": 1e308, "dy": 0}),
        json!({"cmd": "paste", "layers": [copied], "dx": 1e308, "dy": 0}),
        json!({"cmd": "move", "ids": [a], "dx": 1e308, "dy": 0}),
        json!({"cmd": "set", "ids": [a], "patch": {"x": 1e300}}),
    ] {
        let reply: Value = serde_json::from_str(&e.apply_json(&bad.to_string())).unwrap();
        assert_eq!(reply["ok"], false, "{bad}");
        assert_eq!(e.doc(), &before, "{bad} changed nothing");
    }
    let reopened = Editor::open(&e.export_svg().unwrap()).unwrap();
    assert_eq!(reopened.doc().layers.len(), before.layers.len(), "and the flag still opens");
}

#[test]
fn a_dense_path_is_too_detailed_and_the_pencil_smooths_until_it_fits() {
    let mut e = Editor::new(Ratio { h: 2, w: 3 });
    // 4,990 jagged points: as the pen, too detailed (not "no length"); as the pencil, smoothed to fit.
    let pts: Vec<[f64; 2]> = (0..4990).map(|i| [f64::from(i) * 0.17 + 10.0, 300.0 + if i % 2 == 0 { 40.0 } else { -40.0 } * (f64::from(i) * 0.37).sin()]).collect();
    let anchors: Vec<Value> = pts.iter().map(|p| json!({"p": p})).collect();
    let reply: Value = serde_json::from_str(&e.apply_json(&json!({"cmd": "addPath", "nodes": {"subpaths": [{"anchors": anchors}]}}).to_string())).unwrap();
    assert_eq!(reply["ok"], false);
    assert_eq!(reply["error"], flagcraft::geometry::TOO_DETAILED);
    let r = run(&mut e, json!({"cmd": "freehand", "points": pts, "stroke": "#000000", "strokeWidth": 3}));
    let id = selected(&r)[0].clone();
    assert!(e.doc().layer(&id).unwrap().d.as_ref().unwrap().len() <= flagcraft::doc::MAX_PATH_DATA);
}
