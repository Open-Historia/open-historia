use godot::prelude::*;

fn ratio(h: i64, w: i64) -> flagcraft::Ratio {
    let term = |v: i64| v.clamp(1, i64::from(flagcraft::doc::MAX_RATIO_TERM)) as u32;
    flagcraft::Ratio { h: term(h), w: term(w) }
}

#[derive(Default)]
struct Session {
    editor: flagcraft::Editor,
    fonts: Vec<(String, usize, Vec<u8>)>,
    error: String,
}

impl Session {
    fn replace(&mut self, editor: flagcraft::Editor) {
        self.editor = editor;
        for (key, index, bytes) in &self.fonts {
            self.editor.load_font(key, *index, bytes.clone());
        }
    }

    fn new_flag(&mut self, h: i64, w: i64) {
        self.error.clear();
        self.replace(flagcraft::Editor::new(ratio(h, w)));
    }

    fn open(&mut self, svg: &str) -> bool {
        match flagcraft::Editor::open(svg) {
            Ok(editor) => {
                self.error.clear();
                self.replace(editor);
                true
            }
            Err(error) => {
                self.error = error;
                false
            }
        }
    }

    fn export_svg(&mut self) -> String {
        match self.editor.export_svg() {
            Ok(svg) => {
                self.error.clear();
                svg
            }
            Err(error) => {
                self.error = error;
                String::new()
            }
        }
    }

    fn load_font(&mut self, key: &str, index: i64, bytes: Vec<u8>) -> bool {
        let Ok(index) = usize::try_from(index) else { return false };
        if !self.editor.load_font(key, index, bytes.clone()) {
            return false;
        }
        self.fonts.retain(|(k, i, _)| !(k == key && *i == index));
        self.fonts.push((key.to_string(), index, bytes));
        true
    }
}

#[derive(GodotClass)]
#[class(init, base = RefCounted)]
pub struct FlagCraft {
    session: Session,
}

#[godot_api]
impl FlagCraft {
    #[func]
    fn new_flag(&mut self, h: i64, w: i64) {
        self.session.new_flag(h, w);
    }

    #[func]
    fn open(&mut self, svg: GString) -> bool {
        self.session.open(&svg.to_string())
    }

    #[func]
    fn last_error(&self) -> GString {
        GString::from(self.session.error.as_str())
    }

    #[func]
    fn apply(&mut self, command: GString) -> GString {
        GString::from(self.session.editor.apply_json(&command.to_string()).as_str())
    }

    #[func]
    fn state(&self) -> GString {
        GString::from(self.session.editor.state_json().as_str())
    }

    #[func]
    fn view_svg(&self) -> GString {
        GString::from(self.session.editor.view_svg().as_str())
    }

    #[func]
    fn export_svg(&mut self) -> GString {
        GString::from(self.session.export_svg().as_str())
    }

    #[func]
    fn hit(&self, x: f64, y: f64) -> GString {
        GString::from(self.session.editor.hit(x, y).unwrap_or_default().as_str())
    }

    #[func]
    fn load_font(&mut self, key: GString, index: i64, bytes: PackedByteArray) -> bool {
        self.session.load_font(&key.to_string(), index, bytes.to_vec())
    }

    #[func]
    fn catalog() -> GString {
        GString::from(flagcraft::api::catalog().as_str())
    }

    #[func]
    fn template_preview(id: GString, h: i64, w: i64) -> GString {
        GString::from(flagcraft::api::template_preview(&id.to_string(), ratio(h, w), &[]).unwrap_or_default().as_str())
    }

    /// An SVG cleaned to the flag policy, or "" when it is refused: the flag creator cleans every
    /// SVG with it before ThorVG draws it (flag_creator.gd trace_of_svg).
    #[func]
    fn sanitize_svg(svg: GString) -> GString {
        GString::from(flagcraft::sanitize::document(&svg.to_string()).unwrap_or_default().as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn font_dir() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../public/flagcraft/fonts")
    }

    fn with_fonts(session: &mut Session) {
        for family in flagcraft::text::FAMILIES {
            for face in family.faces {
                for (index, file) in face.files.iter().enumerate() {
                    let bytes = std::fs::read(font_dir().join(file)).expect("font file");
                    assert!(session.load_font(face.key, index as i64, bytes));
                }
            }
        }
    }

    fn reply(session: &mut Session, command: &str) -> serde_json::Value {
        serde_json::from_str(&session.editor.apply_json(command)).expect("reply")
    }

    #[test]
    fn fonts_stay_loaded_across_new_and_opened_flags() {
        let mut session = Session::default();
        with_fonts(&mut session);
        session.new_flag(1, 2);
        let added = reply(&mut session, r#"{"cmd":"add","kind":"text","text":"LIBERTAS"}"#);
        assert_eq!(added["ok"], true);
        assert!(added["state"]["missingFonts"].as_array().expect("list").is_empty());
        let saved = session.export_svg();
        assert!(saved.contains("<metadata id=\"oh-flag\">"));
        assert!(session.open(&saved));
        let state: serde_json::Value = serde_json::from_str(&session.editor.state_json()).expect("state");
        assert!(state["state"]["missingFonts"].as_array().expect("list").is_empty());
        assert_eq!(state["state"]["doc"]["ratio"]["w"], 2);
    }

    #[test]
    fn failures_leave_a_reason() {
        let mut session = Session::default();
        assert!(!session.open("<html/>"));
        assert!(!session.error.is_empty());
        let field = reply(&mut session, r#"{"cmd":"select","ids":[]}"#)["state"]["doc"]["layers"][0]["id"].as_str().expect("id").to_string();
        reply(&mut session, &format!(r#"{{"cmd":"delete","ids":["{field}"]}}"#));
        assert!(session.export_svg().is_empty());
        assert_eq!(session.error, "the flag is empty");
        assert!(!session.load_font("cinzel-400", -1, vec![1, 2, 3]));
        assert!(!session.load_font("cinzel-400", 0, vec![1, 2, 3]));
    }

    #[test]
    fn hostile_files_are_refused_not_a_crash() {
        // A stack overflow aborts the whole app (godot-rust cannot catch it): a file nested
        // thousands deep, or a <use> chain that doubles 30 times, must fail to open, on the
        // 1 MB stack of a Windows main thread.
        std::thread::Builder::new()
            .stack_size(1 << 20)
            .spawn(|| {
                let mut session = Session::default();
                let deep = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2">{}<rect width="3" height="2"/>{}</svg>"#, "<g>".repeat(5000), "</g>".repeat(5000));
                assert!(!session.open(&deep));
                assert!(session.error.contains("nested too deeply"), "{}", session.error);
                let mut bomb = String::from(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600"><defs><rect id="a0" width="1" height="1"/>"#);
                for i in 1..=30 {
                    bomb.push_str(&format!(r##"<g id="a{i}"><use href="#a{}"/><use href="#a{}" x="1"/></g>"##, i - 1, i - 1));
                }
                bomb.push_str(r##"</defs><use href="#a30"/></svg>"##);
                assert!(!session.open(&bomb));
                assert!(flagcraft::sanitize::document(&bomb).is_err(), "and the cleaner trace_of_svg calls refuses it");
            })
            .expect("thread")
            .join()
            .expect("no crash");
    }

    #[test]
    fn ratios_are_kept_in_range() {
        assert_eq!(ratio(0, 999), flagcraft::Ratio { h: 1, w: flagcraft::doc::MAX_RATIO_TERM });
        assert!(flagcraft::api::template_preview("nordic", ratio(1, 2), &[]).expect("svg").contains("width=\"1200\""));
    }
}
