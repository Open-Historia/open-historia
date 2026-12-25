/*! Open Historia — forces core: who may take ground where © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of taking.js's rules of taking (takeable, reclaimable, whollyOurs), over numbers:
// the run's relations as owners × owners tables (together, hostile), who holds each region in
// the records (its holder, its land, its lawful owner), and what the story has said of each
// region this period (director.js run.driven). The door (taking.js rulesOf) tells them again
// whenever the run's relations, holders or the story's word change; the ground is the run's own
// in the core.

use crate::bintree::World;
use crate::ground::Ground;

/// What the story has said of a region (`said`).
pub const SAID_NOTHING: u8 = 0;
pub const SAID_GOING: u8 = 1;
pub const SAID_SETTLED: u8 = 2;

#[derive(Default)]
pub struct Rules {
    pub owners: usize,
    /// owners × owners, 1 where the two are on one side (parties.js together).
    pub together: Vec<u8>,
    /// owners × owners, 1 where the two are at war, or one is in an incursion on the other (parties.js hostile).
    pub hostile: Vec<u8>,
    /// owners × owners, 1 where the second's ground and lines feed the first's troops: one of its own side, or one that
    /// has given it leave and is not its enemy (parties.js feeds).
    pub feeds: Vec<u8>,
    /// By owner, 1 where it is at war or in an incursion (parties.js fights).
    pub fights: Vec<u8>,
    /// By region, as owners' numbers (0 nobody): its holder in the records, its land, its lawful owner.
    pub holder: Vec<u32>,
    pub land: Vec<u32>,
    pub sovereign: Vec<u32>,
    /// By region: what the story has said of it, and to whom it goes.
    pub said: Vec<u8>,
    pub said_to: Vec<u32>,
    /// By region, 1 where nobody goes (conditions.js groundOf barred; the hardest ground, where a run is given none).
    pub barred: Vec<u8>,
}

impl Rules {
    pub fn set_owners(&mut self, owners: usize) {
        self.owners = owners;
        self.together.clear();
        self.together.resize(owners * owners, 0);
        self.hostile.clear();
        self.hostile.resize(owners * owners, 0);
        self.feeds.clear();
        self.feeds.resize(owners * owners, 0);
        self.fights.clear();
        self.fights.resize(owners, 0);
    }

    pub fn set_regions(&mut self, count: usize) {
        self.holder.resize(count, 0);
        self.land.resize(count, 0);
        self.sovereign.resize(count, 0);
        self.said.resize(count, 0);
        self.said_to.resize(count, 0);
        self.barred.resize(count, 0);
    }

    #[inline]
    pub fn together(&self, a: u32, b: u32) -> bool {
        let (a, b) = (a as usize, b as usize);
        a < self.owners && b < self.owners && self.together[a * self.owners + b] == 1
    }

    #[inline]
    pub fn hostile(&self, a: u32, b: u32) -> bool {
        let (a, b) = (a as usize, b as usize);
        a < self.owners && b < self.owners && self.hostile[a * self.owners + b] == 1
    }

    #[inline]
    pub fn fights(&self, owner: u32) -> bool {
        (owner as usize) < self.owners && self.fights[owner as usize] == 1
    }

    #[inline]
    pub fn feeds(&self, a: u32, b: u32) -> bool {
        let (a, b) = (a as usize, b as usize);
        a < self.owners && b < self.owners && self.feeds[a * self.owners + b] == 1
    }

    /// Whether any owner `wanted` says yes to holds a share of a region above nothing, as ground.js sharesOf measures
    /// them: the ground each holds of it against the region's ground in all, the rest its holder's in the records.
    pub fn any_share<F: Fn(u32) -> bool>(&self, ground: &Ground, region: usize, wanted: F) -> bool {
        let tree = &ground.tree;
        let holder = self.holder[region];
        let whole = if tree.any_painted(region as u16) { tree.region_cells[region] } else { 0 };
        let held = &tree.held[region];
        let mut painted = 0i64;
        for (_, cells) in held {
            painted += *cells;
        }
        let all = whole.max(painted);
        if all > painted && wanted(holder) {
            return true;
        }
        for (code, cells) in held {
            if all > 0 && *cells > 0 && wanted(ground.names[*code as usize]) {
                return true;
            }
        }
        // (Nothing at all measured of it: all of it is its holder's.)
        held.is_empty() && !(all > painted) && wanted(holder)
    }

    /// Whether an owner's side has an enemy holding ground in a region: it has ground taken of it, and some of it is
    /// held by one hostile to the owner.
    fn enemy_holds(&self, ground: &mut Ground, world: &mut World, owner: u32, region: usize) -> bool {
        ground.has(world, region as u16) && self.any_share(ground, region, |other| self.hostile(owner, other))
    }

    /// Whether a formation's country may take ground in a region (taking.js takeable): nobody holds it, or its holder is
    /// one it is at war with, or it is its own side's with ground an enemy has taken of it. Never of a region the story
    /// has settled on somebody it is not with; of a region the story is handing from one country to another, only by
    /// those two and whoever is with either.
    pub fn takeable(&self, ground: &mut Ground, world: &mut World, owner: u32, region: usize) -> bool {
        let said = self.said[region];
        let to = self.said_to[region];
        if said == SAID_SETTLED && !self.together(owner, to) {
            return false;
        }
        let holder = self.holder[region];
        if said == SAID_GOING && holder != 0 && !self.together(to, holder) && !self.together(owner, to) && !self.together(owner, holder) {
            return false;
        }
        if holder == 0 {
            return true;
        }
        if self.hostile(owner, holder) || self.hostile(owner, self.land[region]) {
            return true;
        }
        self.together(owner, holder) && self.enemy_holds(ground, world, owner, region)
    }

    /// Whether a formation of a country that is defending or attacking takes ground back in a region (taking.js
    /// reclaimable): it is its own side's in the records and an enemy has taken ground of it, or it is its side's
    /// lawfully and an enemy holds it in the records. Never where the story has spoken.
    pub fn reclaimable(&self, ground: &mut Ground, world: &mut World, owner: u32, region: usize) -> bool {
        if self.said[region] != SAID_NOTHING {
            return false;
        }
        let holder = self.holder[region];
        if holder == 0 {
            return false;
        }
        let ours = |name: u32| name != 0 && self.together(owner, name);
        if ours(holder) {
            return self.enemy_holds(ground, world, owner, region);
        }
        ours(self.sovereign[region]) && self.hostile(owner, holder)
    }

    /// Whether a region is wholly its own side's (taking.js whollyOurs): held by it in the records, with nothing of it
    /// taken by an enemy.
    pub fn wholly_ours(&self, ground: &mut Ground, world: &mut World, owner: u32, region: usize) -> bool {
        let holder = self.holder[region];
        if holder == 0 || !self.together(owner, holder) {
            return false;
        }
        !self.enemy_holds(ground, world, owner, region)
    }

    /// Whether a's troops may go onto host's ground (parties.js mayEnter): nobody's, its own side's, an enemy's, or one
    /// that has given it leave (the rules' feeds: together, or given leave and not hostile).
    #[inline]
    pub fn may_enter(&self, a: u32, host: u32) -> bool {
        host == 0 || self.hostile(a, host) || self.feeds(a, host)
    }

    /// Whether a formation may go onto a region's ground (march.js mayStand): never where nobody goes; never onto a region
    /// the story has settled on its enemy, but falling back (`back`: it is leaving); anywhere its order lets it trespass;
    /// else where it may enter the ground of the region's holder or of its land.
    pub fn may_stand(&self, owner: u32, back: bool, trespass: bool, region: usize) -> bool {
        if self.barred[region] == 1 {
            return false;
        }
        if self.said[region] == SAID_SETTLED && !back && self.hostile(owner, self.said_to[region]) {
            return false;
        }
        if trespass {
            return true;
        }
        self.may_enter(owner, self.holder[region]) || self.may_enter(owner, self.land[region])
    }
}
