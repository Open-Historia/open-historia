/*! Open Historia — forces core: the forces war engine's core, the same code in every version of the game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One engine for every version: this crate is WebAssembly in the web, desktop and Android
// builds (the turn's worker loads it), native code in the Godot app (linked into its
// extension), and a plain library for the tests, the arena and training.
// docs/forces-rust-core.md says how, and in what order the engine moves here.
//
// What is here is the kernel, each file the twin of a JavaScript one and held to it bit for
// bit (src/runtime/forces/core/forcesCore.test.js):
//
//   num       the few operations on numbers the engine allows itself
//   globe     distances, bearings and the series the engine's sines are    (forces/globe.js)
//   project   the ground tree's flat world                                  (forces/tree/project.js)
//   places    which region a place lies in, and the regions near one       (forces/atlas.js, in part)
//   bintree   the ground tree: halving, joining, finding, flooding, naming (forces/tree/bintree.js)
//   ground    a band painted into the tree, a claim, the evening            (forces/ground.js, in part)
//   quiet     the squares of the world nobody's troops changed              (forces/ground.js, quiet ground)
//   record    a recorded run as numbers, and the same run made again
//   forces    the run's formations as arrays                                (forces/run.js troops)
//   rules     who may take ground where                                     (forces/taking.js takeable...)
//   sheet     what stands near a place, by a sheet of squares               (forces/nearby.js, as was)
//   taking    the day's taking of ground                                    (forces/taking.js claimGround)
//   held      the pieces of a region's ground a side holds                  (forces/supply.js piecesOf, joinedOver)
//   supply    what reaches each formation, and the roads under the guns    (forces/supply.js feedOf, underGuns)
//   lines     the lines formations make with their neighbours               (forces/lines.js linksAmong, drawLines)
//   narrow    narrow ground surrounded, read over a net                     (forces/taking.js narrowReader)
//   surround  ground surrounded, read by the regions' own places            (forces/taking.js fillSurrounded, atlas.js samplesOf)
//   apart     no two formations on one place                              (forces/separation.js placeApart, keepApart)
//   route     the way overland from one place to another                  (forces/atlas.js findRoute)
//   march     a day's marching                                              (forces/march.js moveTroops, paceIn)
//   fight     a day's fighting, to the toll                                  (forces/combat.js fightDay)
//   settle    the evening's reading of the regions with ground taken in them (forces/taking.js settleGround)
//   planner   the commander's reading of its war, and what it has learnt (forces/staff.js readWar, planner.js)
//   fast      hash tables keyed by the core's own numbers, hashed fast
//   ffi       the door other languages come in by
//
// The same on every machine: IEEE doubles with + - * / and the square root only, whole
// numbers wherever a total is kept, nothing gone through in an order a machine chooses, and
// no crate but this one.

// (Written as the JavaScript is, sum for sum and test for test, so that the two can be read side by side: where the
// linter would have another way of saying the same, the JavaScript's way is kept.)
#![allow(clippy::approx_constant, clippy::too_many_arguments, clippy::neg_cmp_op_on_partial_ord, clippy::manual_range_contains, clippy::manual_clamp, clippy::needless_range_loop, clippy::should_implement_trait, clippy::type_complexity, clippy::collapsible_if, clippy::collapsible_else_if, clippy::manual_is_multiple_of, clippy::manual_slice_size_calculation, clippy::chunks_exact_to_as_chunks)]

pub mod apart;
pub mod bintree;
pub mod fast;
pub mod fight;
pub mod ffi;
pub mod forces;
pub mod globe;
pub mod ground;
pub mod held;
pub mod lines;
pub mod march;
pub mod narrow;
pub mod nets;
pub mod num;
pub mod old;
pub mod places;
pub mod planner;
pub mod pocket;
pub mod project;
pub mod quiet;
pub mod record;
pub mod rooms;
pub mod route;
pub mod rules;
pub mod sea;
pub mod settle;
pub mod sheet;
pub mod supply;
pub mod surround;
pub mod taking;
