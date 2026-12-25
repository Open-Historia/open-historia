/*! Open Historia — forces core: the evening's reading of the regions with ground taken in them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of settleGround's first reading (taking.js): each region with ground taken in it, in the order the ground
// lists them, read for what becomes of it tonight. What it reads crosses as data: the shares each holds of it (ground.js
// sharesOf, from the tree's own counts, by owner), the run's relations and holders (the rules' rows and tables), the
// story's word (the rules' said and said_to), who stands in it (the owners of those standing in each region, told), and
// each owner's rank by name as names compare (for ties).
//
// What it decides is done at the door, which hands regions over in the world's records (changeHands: names, groups and
// flips) and keeps the ground's bookkeeping by name: the core stops at each region where something is to be done
// (`Action`), and goes on from the next once it is done. The rules are told again before it goes on, so a region read
// after another changed hands reads the records as they now stand, as the JavaScript's did.
//
// Sum for sum as taking.js was: the shares are made and summed in the order ground.js sharesOf made and summed them.

use crate::ground::Ground;
use crate::rules::{Rules, SAID_NOTHING, SAID_SETTLED};
use std::cmp::Ordering;

/// What the door is to do with a region (`out`): [0] nothing more, the reading is done; [1, region] the story's taker
/// claims the rest of it; [2, region] all of it is its holder's in the records (drop); [3, region] it is settled; [4,
/// region, taker] it changes hands, taken; [5, region, sides, then each side] what was taken of it is forgotten, but a
/// part of a country at war with none of the sides (its holder, then those who took of it).
pub const DONE: f64 = 0.0;
pub const STORY: f64 = 1.0;
pub const DROP: f64 = 2.0;
pub const SETTLE: f64 = 3.0;
pub const TAKEN: f64 = 4.0;
pub const CLEAR: f64 = 5.0;

#[derive(Default)]
pub struct Settle {
    finish: f64,
    clear: f64,
    trial: bool,
    /// Each owner's place among them all by name as names compare (nameKey), by owner.
    rank: Vec<u32>,
    /// The regions read, and of each whether it is settled already (ground.js settled: nothing of it taken, or settled
    /// before; a region's own reading is the only one that changes either), and the owners of those standing in it (not
    /// gone, not broken).
    regions: Vec<u32>,
    settled: Vec<bool>,
    standing: Vec<Vec<u32>>,
    cursor: usize,
    pub out: Vec<f64>,
}

/// A region's shares by owner, in the order ground.js sharesOf makes them: its holder's in the records for what is not
/// painted, then each hold's in the order the tree keeps them, an owner's summed in that order.
pub fn shares_of(ground: &Ground, rules: &Rules, region: usize) -> Vec<(u32, f64)> {
    let tree = &ground.tree;
    let holder = rules.holder[region];
    let whole = if tree.any_painted(region as u16) { tree.region_cells[region] } else { 0 };
    let held = &tree.held[region];
    let mut painted = 0.0;
    for (_, cells) in held {
        painted += *cells as f64;
    }
    let all = if whole as f64 > painted { whole as f64 } else { painted };
    let mut shares: Vec<(u32, f64)> = Vec::new();
    let mut add = |owner: u32, share: f64| {
        if let Some(entry) = shares.iter_mut().find(|entry| entry.0 == owner) {
            entry.1 += share;
        } else {
            shares.push((owner, share));
        }
    };
    if all > painted {
        add(holder, (all - painted) / all);
    }
    for (code, cells) in held {
        add(ground.names[*code as usize], if all > 0.0 { *cells as f64 / all } else { 0.0 });
    }
    if shares.is_empty() {
        shares.push((holder, 1.0));
    }
    shares
}

/// What of a region those `wanted` says yes to hold (ground.js shareOf).
fn share_of<F: Fn(u32) -> bool>(shares: &[(u32, f64)], wanted: F) -> f64 {
    let mut total = 0.0;
    for (owner, share) in shares {
        if wanted(*owner) {
            total += *share;
        }
    }
    total
}

impl Settle {
    /// The reading begun: `numbers` [FINISH_SHARE, CLEAR_SHARE, trial, owners, then each owner's rank, regions, then each
    /// (region, settled, standing, then the owner of each standing)].
    pub fn begin(&mut self, numbers: &[f64]) {
        self.finish = numbers[0];
        self.clear = numbers[1];
        self.trial = numbers[2] == 1.0;
        let owners = numbers[3] as usize;
        self.rank.clear();
        self.rank.extend(numbers[4..4 + owners].iter().map(|rank| *rank as u32));
        let mut k = 4 + owners;
        let count = numbers[k] as usize;
        k += 1;
        self.regions.clear();
        self.settled.clear();
        self.standing.clear();
        for _ in 0..count {
            self.regions.push(numbers[k] as u32);
            self.settled.push(numbers[k + 1] == 1.0);
            let standing = numbers[k + 2] as usize;
            self.standing.push(numbers[k + 3..k + 3 + standing].iter().map(|owner| *owner as u32).collect());
            k += 3 + standing;
        }
        self.cursor = 0;
    }

    fn rank_of(&self, owner: u32) -> u32 {
        self.rank.get(owner as usize).copied().unwrap_or(u32::MAX)
    }

    /// Goes on from the next region until one has something to be done (true: `out` says what), or every one is read.
    pub fn go_on(&mut self, rules: &Rules, ground: &Ground) -> bool {
        while self.cursor < self.regions.len() {
            let at = self.cursor;
            self.cursor += 1;
            let region = self.regions[at] as usize;
            if self.read(rules, ground, at, region) {
                return true;
            }
        }
        self.out.clear();
        self.out.push(DONE);
        false
    }

    fn act(&mut self, what: f64, region: usize, more: &[f64]) -> bool {
        self.out.clear();
        self.out.push(what);
        self.out.push(region as f64);
        self.out.extend_from_slice(more);
        true
    }

    fn read(&mut self, rules: &Rules, ground: &Ground, at: usize, region: usize) -> bool {
        let standing = std::mem::take(&mut self.standing[at]);
        let none_standing = |wanted: &dyn Fn(u32) -> bool| !standing.iter().any(|owner| wanted(*owner));
        let shares = shares_of(ground, rules, region);
        // A region the story has spoken of changes hands on its date and not before. Until then, where the one it is to
        // go to has all but the last of it and nobody of the enemy's stands in it, the rest of its ground falls to him.
        let said = rules.said[region];
        if said != SAID_NOTHING {
            if said == SAID_SETTLED {
                return false;
            }
            let to = rules.said_to[region];
            let theirs = share_of(&shares, |owner| owner != 0 && rules.together(to, owner));
            if theirs >= self.finish && theirs < 1.0 && none_standing(&|owner| rules.hostile(to, owner)) {
                return self.act(STORY, region, &[]);
            }
            return false;
        }
        let holder = rules.holder[region];
        // (Of the records, not of its measured places alone: a strip between them is somebody's ground too.)
        let present: Vec<(u32, f64)> = shares.iter().copied().filter(|(owner, share)| *owner != 0 && *share > 0.0).collect();
        // Nothing of anyone else's on it: all of it is its holder's in the records.
        if present.iter().all(|(owner, _)| *owner == holder) {
            return self.act(DROP, region, &[]);
        }
        // Fought over: two of those holding ground in it are at war, or one of them has an enemy standing in it.
        let fought = present.iter().any(|(one, _)| present.iter().any(|(other, _)| rules.hostile(*one, *other))) || !none_standing(&|owner| present.iter().any(|(other, _)| rules.hostile(owner, *other)));
        if !fought {
            // (A copy of the war trying a plan leaves it as it is.)
            if !self.settled[at] && !self.trial {
                return self.act(SETTLE, region, &[]);
            }
            return false;
        }
        let land = rules.land[region];
        let mut takers: Vec<(u32, f64)> = present.iter().copied().filter(|(owner, _)| holder == 0 || rules.hostile(*owner, holder) || rules.hostile(*owner, land)).collect();
        takers.sort_by(|one, other| {
            let by = other.1 - one.1;
            if by != 0.0 && !by.is_nan() {
                if by < 0.0 { Ordering::Less } else { Ordering::Greater }
            } else if self.rank_of(one.0) < self.rank_of(other.0) {
                Ordering::Less
            } else {
                Ordering::Greater
            }
        });
        if let Some((taker, _)) = takers.first().copied() {
            // With those of its side: allies taking the same region take it together.
            let theirs = share_of(&shares, |owner| owner != 0 && rules.together(taker, owner));
            if theirs >= self.finish && none_standing(&|owner| rules.hostile(taker, owner)) {
                return self.act(TAKEN, region, &[taker as f64]);
            }
        }
        // Nobody at war with its holder has more than a trace of it, or stands in it: what was taken of it is forgotten.
        let mut taken = 0.0;
        for (_, share) in &takers {
            taken += *share;
        }
        if holder != 0 && taken <= self.clear && none_standing(&|owner| rules.hostile(owner, holder)) {
            let mut sides = vec![takers.len() as f64 + 1.0, holder as f64];
            sides.extend(takers.iter().map(|(owner, _)| *owner as f64));
            return self.act(CLEAR, region, &sides);
        }
        false
    }
}
