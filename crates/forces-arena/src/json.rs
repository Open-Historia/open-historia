/*! Open Historia — forces arena: JSON read and written, as the Node arena writes it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The arena reads what the Node arena and tools/forces-arena/export-theatres.mjs write (theatres, records, networks)
// and writes networks and run folders the Node arena can read. Numbers are read correctly rounded (str::parse), as
// JSON.parse reads them, and written as the shortest text that reads back to the same number, as JSON.stringify writes
// them; so a number goes through both ways unchanged. No crate: a small reader is all it takes.

use std::fmt::Write;

#[derive(Clone, Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Number(f64),
    Text(String),
    List(Vec<Json>),
    /// Its keys in the order they were read or made.
    Object(Vec<(String, Json)>),
}

impl Json {
    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Object(entries) => entries.iter().find(|(name, _)| name == key).map(|(_, value)| value),
            _ => None,
        }
    }

    pub fn number(&self) -> Option<f64> {
        match self {
            Json::Number(value) => Some(*value),
            _ => None,
        }
    }

    pub fn text(&self) -> Option<&str> {
        match self {
            Json::Text(value) => Some(value),
            _ => None,
        }
    }

    pub fn list(&self) -> &[Json] {
        match self {
            Json::List(values) => values,
            _ => &[],
        }
    }

    /// A list of numbers, each as Number() reads it: null as 0, true as 1, a text or anything else as NaN.
    pub fn numbers(&self) -> Vec<f64> {
        self.list()
            .iter()
            .map(|value| match value {
                Json::Number(value) => *value,
                Json::Null => 0.0,
                Json::Bool(value) => f64::from(u8::from(*value)),
                _ => f64::NAN,
            })
            .collect()
    }

    pub fn read(text: &str) -> Result<Json, String> {
        let mut reader = Reader { bytes: text.as_bytes(), at: 0 };
        let value = reader.value()?;
        reader.space();
        if reader.at != reader.bytes.len() {
            return Err(format!("text after the value at {}", reader.at));
        }
        Ok(value)
    }

    pub fn write(&self) -> String {
        let mut out = String::new();
        self.write_into(&mut out);
        out
    }

    fn write_into(&self, out: &mut String) {
        match self {
            Json::Null => out.push_str("null"),
            Json::Bool(value) => out.push_str(if *value { "true" } else { "false" }),
            Json::Number(value) => write_number(*value, out),
            Json::Text(value) => write_text(value, out),
            Json::List(values) => {
                out.push('[');
                for (at, value) in values.iter().enumerate() {
                    if at > 0 {
                        out.push(',');
                    }
                    value.write_into(out);
                }
                out.push(']');
            }
            Json::Object(entries) => {
                out.push('{');
                for (at, (key, value)) in entries.iter().enumerate() {
                    if at > 0 {
                        out.push(',');
                    }
                    write_text(key, out);
                    out.push(':');
                    value.write_into(out);
                }
                out.push('}');
            }
        }
    }
}

/// A number as JSON.stringify writes it: the shortest text that reads back to it (Rust's `{}` of an f64 is that too,
/// written without an exponent), NaN and the infinities as null.
fn write_number(value: f64, out: &mut String) {
    if !value.is_finite() {
        out.push_str("null");
    } else if value == 0.0 {
        out.push('0');
    } else {
        let _ = write!(out, "{value}");
    }
}

fn write_text(value: &str, out: &mut String) {
    out.push('"');
    for c in value.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

pub fn numbers(values: &[f64]) -> Json {
    Json::List(values.iter().map(|value| Json::Number(*value)).collect())
}

pub fn object(entries: Vec<(&str, Json)>) -> Json {
    Json::Object(entries.into_iter().map(|(key, value)| (key.to_string(), value)).collect())
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn space(&mut self) {
        while self.at < self.bytes.len() && matches!(self.bytes[self.at], b' ' | b'\n' | b'\r' | b'\t') {
            self.at += 1;
        }
    }

    fn value(&mut self) -> Result<Json, String> {
        self.space();
        let Some(&first) = self.bytes.get(self.at) else { return Err("the text ends where a value was looked for".into()) };
        match first {
            b'{' => {
                self.at += 1;
                let mut entries = Vec::new();
                self.space();
                if self.bytes.get(self.at) == Some(&b'}') {
                    self.at += 1;
                    return Ok(Json::Object(entries));
                }
                loop {
                    self.space();
                    let key = self.text()?;
                    self.space();
                    self.expect(b':')?;
                    let value = self.value()?;
                    entries.push((key, value));
                    self.space();
                    match self.bytes.get(self.at) {
                        Some(b',') => self.at += 1,
                        Some(b'}') => {
                            self.at += 1;
                            return Ok(Json::Object(entries));
                        }
                        _ => return Err(format!("an object not closed at {}", self.at)),
                    }
                }
            }
            b'[' => {
                self.at += 1;
                let mut values = Vec::new();
                self.space();
                if self.bytes.get(self.at) == Some(&b']') {
                    self.at += 1;
                    return Ok(Json::List(values));
                }
                loop {
                    values.push(self.value()?);
                    self.space();
                    match self.bytes.get(self.at) {
                        Some(b',') => self.at += 1,
                        Some(b']') => {
                            self.at += 1;
                            return Ok(Json::List(values));
                        }
                        _ => return Err(format!("a list not closed at {}", self.at)),
                    }
                }
            }
            b'"' => Ok(Json::Text(self.text()?)),
            b't' => self.word("true", Json::Bool(true)),
            b'f' => self.word("false", Json::Bool(false)),
            b'n' => self.word("null", Json::Null),
            _ => {
                let start = self.at;
                while self.at < self.bytes.len() && matches!(self.bytes[self.at], b'-' | b'+' | b'.' | b'e' | b'E' | b'0'..=b'9') {
                    self.at += 1;
                }
                let text = std::str::from_utf8(&self.bytes[start..self.at]).map_err(|error| error.to_string())?;
                text.parse::<f64>().map(Json::Number).map_err(|_| format!("not a number at {start}: {text:?}"))
            }
        }
    }

    fn expect(&mut self, byte: u8) -> Result<(), String> {
        if self.bytes.get(self.at) == Some(&byte) {
            self.at += 1;
            Ok(())
        } else {
            Err(format!("{:?} looked for at {}", byte as char, self.at))
        }
    }

    fn word(&mut self, word: &str, value: Json) -> Result<Json, String> {
        if self.bytes[self.at..].starts_with(word.as_bytes()) {
            self.at += word.len();
            Ok(value)
        } else {
            Err(format!("not a value at {}", self.at))
        }
    }

    fn text(&mut self) -> Result<String, String> {
        self.expect(b'"')?;
        let mut out: Vec<u16> = Vec::new();
        let mut plain: Vec<u8> = Vec::new();
        loop {
            let Some(&byte) = self.bytes.get(self.at) else { return Err("a text not closed".into()) };
            self.at += 1;
            match byte {
                b'"' => break,
                b'\\' => {
                    if !plain.is_empty() {
                        out.extend(String::from_utf8_lossy(&plain).encode_utf16());
                        plain.clear();
                    }
                    let Some(&escape) = self.bytes.get(self.at) else { return Err("an escape not finished".into()) };
                    self.at += 1;
                    match escape {
                        b'"' => out.push(b'"' as u16),
                        b'\\' => out.push(b'\\' as u16),
                        b'/' => out.push(b'/' as u16),
                        b'b' => out.push(8),
                        b'f' => out.push(12),
                        b'n' => out.push(10),
                        b'r' => out.push(13),
                        b't' => out.push(9),
                        b'u' => {
                            let hex = std::str::from_utf8(&self.bytes[self.at..self.at + 4]).map_err(|error| error.to_string())?;
                            out.push(u16::from_str_radix(hex, 16).map_err(|error| error.to_string())?);
                            self.at += 4;
                        }
                        _ => return Err(format!("an unknown escape at {}", self.at)),
                    }
                }
                byte => plain.push(byte),
            }
        }
        if !plain.is_empty() {
            out.extend(String::from_utf8_lossy(&plain).encode_utf16());
        }
        Ok(String::from_utf16_lossy(&out))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_and_texts_go_through_unchanged() {
        let text = r#"{"a":[1,-0.5,0.1,1e-7,123456789.125,null,true],"b":"Côte d'Ivoire \"x\"","c":{}}"#;
        let value = Json::read(text).unwrap();
        assert_eq!(value.get("a").unwrap().list()[2], Json::Number(0.1));
        assert_eq!(value.get("b").unwrap().text(), Some("Côte d'Ivoire \"x\""));
        let again = Json::read(&value.write()).unwrap();
        assert_eq!(again, value);
        assert_eq!(numbers(&[0.1, 2.0, -0.0]).write(), "[0.1,2,0]");
    }
}
