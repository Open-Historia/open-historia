/*! Open Historia — forces core: the pieces of a region's ground a side holds © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The twin of supply.js piecesOf and joinedOver: the places a region is measured at (surround.rs
// samples_of) and the places its troops went (ground.js waysOf, told by the door), those a side
// holds, joined where they lie no farther apart than PIECE_NEAR of the places' spacing; and
// whether two places of the region are joined over them (the held places nearest each, within a
// spacing and a half, lie in one piece). Carts go along ground taken the way the troops came.
//
// Whose ground feeds a side is the rules' feeds row of its owner. Worked out once a morning for a
// side and a region (the door keeps which, by the region's ground as it stands: supply.js).
//
// Sum for sum as supply.js: read side by side.

use crate::bintree::World;
use crate::fast::HashMap;
use crate::ground::Ground;
use crate::num::{floor, sqrt};
use crate::rules::Rules;

const PIECE_NEAR: f64 = 1.8;

pub struct Held {
    places: Vec<f64>,
    piece: Vec<i32>,
    spacing: f64,
    kx: f64,
    ky: f64,
    reach: f64,
    file: HashMap<(i64, i64), Vec<u32>>,
}

impl Held {
    /// The pieces of a region's ground `side` holds (supply.js piecesOf): its places, and `ways` ([lng, lat, ...], the
    /// places its side's troops went, told only where anybody but its holder holds any of it).
    pub fn of(ground: &mut Ground, world: &mut World, rules: &Rules, region: u16, side: u32, ways: &[f64]) -> Held {
        let r = region as usize;
        let has = ground.has(world, region);
        let base = ground.base_of(region);
        let mut places = world.samples_of(r).to_vec();
        let sampled = places.len() / 2;
        places.extend_from_slice(ways);
        let count = places.len() / 2;
        let friend = |owner: u32| owner != 0 && rules.feeds(side, owner);
        let owner_at = |ground: &mut Ground, lng: f64, lat: f64| {
            let hold = ground.hold_at(lng, lat, region as i32);
            if hold < 0 {
                0
            } else if hold == 0 {
                ground.base_of(region)
            } else {
                ground.names[hold as usize]
            }
        };
        let mut held = vec![false; count];
        for at in 0..count {
            held[at] = if at < sampled && !has { friend(base) } else { friend(owner_at(ground, places[at * 2], places[at * 2 + 1])) };
        }
        let fact = &world.regions.facts[r];
        let (kx, ky) = (fact.kx, fact.ky);
        let spacing = sqrt(fact.area_km2 / sampled as f64);
        let reach = PIECE_NEAR * spacing;
        // (Each place filed by the square of `reach` it lies in, so that only those beside it are asked.)
        let cell_of = |at: usize| (floor((places[at * 2] * kx) / reach) as i64, floor((places[at * 2 + 1] * ky) / reach) as i64);
        let mut file: HashMap<(i64, i64), Vec<u32>> = HashMap::default();
        for at in 0..count {
            if held[at] {
                file.entry(cell_of(at)).or_default().push(at as u32);
            }
        }
        let mut piece = vec![-1i32; count];
        let mut pieces = 0;
        let mut stack: Vec<usize> = Vec::new();
        for first in 0..count {
            if !held[first] || piece[first] >= 0 {
                continue;
            }
            piece[first] = pieces;
            stack.push(first);
            while let Some(at) = stack.pop() {
                let (cx, cy) = cell_of(at);
                for dx in -1..=1 {
                    for dy in -1..=1 {
                        let Some(filed) = file.get(&(cx + dx, cy + dy)) else { continue };
                        for &other in filed {
                            let other = other as usize;
                            if piece[other] >= 0 {
                                continue;
                            }
                            let ex = (places[at * 2] - places[other * 2]) * kx;
                            let ey = (places[at * 2 + 1] - places[other * 2 + 1]) * ky;
                            if ex * ex + ey * ey > reach * reach {
                                continue;
                            }
                            piece[other] = pieces;
                            stack.push(other);
                        }
                    }
                }
            }
            pieces += 1;
        }
        Held { places, piece, spacing, kx, ky, reach, file }
    }

    /// The piece the held place nearest a place lies in, within a spacing and a half of it (the first of the nearest,
    /// by its number); -1 for none.
    fn piece_near(&self, lng: f64, lat: f64) -> i32 {
        let mut best: i64 = -1;
        let mut least = 2.25 * self.spacing * self.spacing;
        let cx = floor((lng * self.kx) / self.reach) as i64;
        let cy = floor((lat * self.ky) / self.reach) as i64;
        for dx in -1..=1 {
            for dy in -1..=1 {
                let Some(filed) = self.file.get(&(cx + dx, cy + dy)) else { continue };
                for &at in filed {
                    let ex = (self.places[at as usize * 2] - lng) * self.kx;
                    let ey = (self.places[at as usize * 2 + 1] - lat) * self.ky;
                    let square = ex * ex + ey * ey;
                    if square < least || (square == least && best >= 0 && (at as i64) < best) {
                        least = square;
                        best = at as i64;
                    }
                }
            }
        }
        if best >= 0 { self.piece[best as usize] } else { -1 }
    }

    /// Whether two places of the region are joined over the ground the side holds (supply.js joinedOver).
    pub fn joined(&self, from: [f64; 2], to: [f64; 2]) -> bool {
        let one = self.piece_near(from[0], from[1]);
        one >= 0 && one == self.piece_near(to[0], to[1])
    }
}
