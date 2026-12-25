/*! Open Historia — forces core: hash tables keyed fast © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The core's tables are keyed by whole numbers it made itself (leaves, regions, squares, codes),
// never by anything a player wrote, so they need no defence against keys chosen to collide:
// std's SipHash was a tenth of the ground's time in a skip (docs/forces-rust-core.md). Each key
// is mixed by a multiply and a rotate (the Fx hash rustc uses for its own tables). No table is
// ever gone through in its own order (where one is read whole, its keys are sorted first), so
// how a key is hashed changes nothing the engine does.

use std::hash::{BuildHasherDefault, Hasher};

const SEED: u64 = 0x51_7c_c1_b7_27_22_0a_95;

#[derive(Default, Clone, Copy)]
pub struct Fx(u64);

impl Fx {
    #[inline]
    fn mix(&mut self, word: u64) {
        self.0 = (self.0.rotate_left(5) ^ word).wrapping_mul(SEED);
    }
}

impl Hasher for Fx {
    #[inline]
    fn finish(&self) -> u64 {
        // (The multiply leaves a key's high bits the best mixed; the table reads the low ones.)
        self.0.rotate_left(26)
    }
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut chunks = bytes.chunks_exact(8);
        for chunk in &mut chunks {
            let mut word = [0u8; 8];
            word.copy_from_slice(chunk);
            self.mix(u64::from_le_bytes(word));
        }
        let rest = chunks.remainder();
        if !rest.is_empty() {
            let mut word = [0u8; 8];
            word[..rest.len()].copy_from_slice(rest);
            self.mix(u64::from_le_bytes(word));
        }
    }
    #[inline]
    fn write_u8(&mut self, value: u8) {
        self.mix(value as u64);
    }
    #[inline]
    fn write_u16(&mut self, value: u16) {
        self.mix(value as u64);
    }
    #[inline]
    fn write_u32(&mut self, value: u32) {
        self.mix(value as u64);
    }
    #[inline]
    fn write_u64(&mut self, value: u64) {
        self.mix(value);
    }
    #[inline]
    fn write_usize(&mut self, value: usize) {
        self.mix(value as u64);
    }
    #[inline]
    fn write_i32(&mut self, value: i32) {
        self.mix(value as u32 as u64);
    }
    #[inline]
    fn write_i64(&mut self, value: i64) {
        self.mix(value as u64);
    }
}

pub type HashMap<K, V> = std::collections::HashMap<K, V, BuildHasherDefault<Fx>>;
pub type HashSet<K> = std::collections::HashSet<K, BuildHasherDefault<Fx>>;
