//! Open Historia's flag creator core.
//!
//! One crate behind both flag creators: the web game compiles it to WebAssembly
//! (`crates/flagcraft-wasm`) and the native app links it into its GDExtension. It holds the flag
//! document ([`doc`]), the starting designs ([`templates`]), the symbol library ([`symbols`]),
//! lettering in the game's fonts ([`text`]), every editing command ([`editor`]), and SVG out
//! ([`svg_out`]) and in ([`svg_in`], [`sanitize`], which reads with [`xml`]).
//!
//! Geometry, booleans and stroke outlining come from VectorCraft
//! (<https://github.com/storytold/vectorcraft>, MIT OR Apache-2.0): its `vectorcraft-geom` and
//! `vectorcraft-pathops` crates, vendored unchanged in `crates/third_party/vectorcraft` at the
//! commit recorded there.
#![forbid(unsafe_code)]
#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::todo, clippy::unimplemented)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

pub mod api;
pub mod color;
pub mod doc;
pub mod editor;
pub mod geometry;
pub mod palette;
pub mod sanitize;
pub mod svg_in;
pub mod svg_out;
pub mod symbols;
pub mod templates;
pub mod text;
pub mod xml;

pub use doc::{FlagDoc, Layer, Ratio};
pub use editor::Editor;

/// The `format` of a flag document.
pub const FORMAT: &str = "oh-flag";
/// The newest flag document version this build reads. A saved flag is written as the oldest
/// version that holds it ([`FlagDoc::needed_version`]): 2 added no fill, an outline's joins and
/// ends.
pub const VERSION: u32 = 2;
/// A flag's drawing height; its width follows the ratio.
pub const FLAG_HEIGHT: f64 = 600.0;
