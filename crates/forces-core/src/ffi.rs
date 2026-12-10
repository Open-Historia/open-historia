/*! Open Historia — forces core: the door other languages come in by © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Plain C functions over numbers and blocks of numbers: what the WebAssembly module exports
// (src/runtime/forces/core/forcesCore.js reads them), and what any host that is not Rust
// would link. (Rust itself, the Godot app's extension and the arena, uses the crate's own
// types and needs none of this.)
//
// A list is handed over as a place in the module's memory and a length; the caller asks for
// the room (fc_alloc) and gives it back (fc_free). A list handed back is kept by the map or
// the ground it was asked of until the next one is (fc_world_out, fc_out). Calls that are made
// very often have a form that takes many at once (…_batch, fc_run_ops): a call across the
// door costs more than most of these sums do.
//
// One caller at a time: a map and its grounds are for one thread.

#![allow(clippy::missing_safety_doc)]

use crate::bintree::{Tree, World, code_at, corners_of_code};
use crate::globe::{self, Measure};
use crate::forces::Forces;
use crate::ground::Ground;
use crate::lines;
use crate::project;
use crate::record;
use crate::rules::Rules;
use crate::sheet::Sheet;
use crate::surround::Surround;
use crate::taking::{self, DayOf, Taking};
use crate::narrow::{Cell, Narrow, Pending, Reading, Round};
use std::slice;

pub struct WorldHandle {
    world: World,
    out: Vec<i32>,
    offsets: Vec<i32>,
    numbers: Vec<f64>,
}

pub struct Session {
    world: *mut WorldHandle,
    ground: Ground,
    takes: Vec<Vec<u8>>,
    out: Vec<i32>,
    hash: [u32; 2],
    bytes: Vec<u8>,
    numbers: Vec<f64>,
}

unsafe fn list<'a, T>(at: *const T, length: usize) -> &'a [T] {
    if at.is_null() || length == 0 { &[] } else { unsafe { slice::from_raw_parts(at, length) } }
}

unsafe fn list_mut<'a, T>(at: *mut T, length: usize) -> &'a mut [T] {
    if at.is_null() || length == 0 { &mut [] } else { unsafe { slice::from_raw_parts_mut(at, length) } }
}

macro_rules! parts {
    ($session:expr) => {{
        let session = unsafe { &mut *$session };
        let world = &mut unsafe { &mut *session.world }.world;
        (session, world)
    }};
}

/// The door's number: raised when what it takes or gives changes.
#[unsafe(no_mangle)]
pub extern "C" fn fc_version() -> u32 {
    23
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_alloc(bytes: usize) -> *mut u8 {
    let mut room: Vec<f64> = Vec::with_capacity(bytes.div_ceil(8).max(1));
    let at = room.as_mut_ptr() as *mut u8;
    std::mem::forget(room);
    at
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_free(at: *mut u8, bytes: usize) {
    if !at.is_null() {
        drop(unsafe { Vec::from_raw_parts(at as *mut f64, 0, bytes.div_ceil(8).max(1)) });
    }
}

// ---- the globe ---------------------------------------------------------------------------------------------------

#[unsafe(no_mangle)]
pub extern "C" fn fc_sine(angle: f64) -> f64 {
    globe::sine(angle)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_cosine(angle: f64) -> f64 {
    globe::cosine(angle)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_arc_tan2(y: f64, x: f64) -> f64 {
    globe::arc_tan2(y, x)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_plane_y(lat: f64) -> f64 {
    globe::plane_y(lat)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_km_between(lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64, flat: i32, scale: f64, factor: f64) -> f64 {
    globe::km_between(lng_a, lat_a, lng_b, lat_b, &Measure::new(flat != 0, scale, factor))
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_bearing_of(lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64, flat: i32, scale: f64, factor: f64) -> f64 {
    globe::bearing_of(lng_a, lat_a, lng_b, lat_b, &Measure::new(flat != 0, scale, factor))
}

/// `out` [lng, lat].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_offset_by(lng: f64, lat: f64, east_km: f64, north_km: f64, flat: i32, scale: f64, factor: f64, out: *mut f64) {
    let made = globe::offset_by(lng, lat, east_km, north_km, &Measure::new(flat != 0, scale, factor));
    unsafe { list_mut(out, 2) }.copy_from_slice(&made);
}

/// `places` [lngA, latA, lngB, latB] each; `out` one each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_km_between_batch(places: *const f64, count: usize, out: *mut f64, flat: i32, scale: f64, factor: f64) {
    let measure = Measure::new(flat != 0, scale, factor);
    let (places, out) = unsafe { (list(places, count * 4), list_mut(out, count)) };
    for at in 0..count {
        out[at] = globe::km_between(places[at * 4], places[at * 4 + 1], places[at * 4 + 2], places[at * 4 + 3], &measure);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_bearing_of_batch(places: *const f64, count: usize, out: *mut f64, flat: i32, scale: f64, factor: f64) {
    let measure = Measure::new(flat != 0, scale, factor);
    let (places, out) = unsafe { (list(places, count * 4), list_mut(out, count)) };
    for at in 0..count {
        out[at] = globe::bearing_of(places[at * 4], places[at * 4 + 1], places[at * 4 + 2], places[at * 4 + 3], &measure);
    }
}

/// `pairs` [y, x] each; `out` one each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_arc_tan2_batch(pairs: *const f64, count: usize, out: *mut f64) {
    let (pairs, out) = unsafe { (list(pairs, count * 2), list_mut(out, count)) };
    for at in 0..count {
        out[at] = globe::arc_tan2(pairs[at * 2], pairs[at * 2 + 1]);
    }
}

/// `places` [lng, lat, eastKm, northKm] each; `out` [lng, lat] each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_offset_by_batch(places: *const f64, count: usize, out: *mut f64, flat: i32, scale: f64, factor: f64) {
    let measure = Measure::new(flat != 0, scale, factor);
    let (places, out) = unsafe { (list(places, count * 4), list_mut(out, count * 2)) };
    for at in 0..count {
        let made = globe::offset_by(places[at * 4], places[at * 4 + 1], places[at * 4 + 2], places[at * 4 + 3], &measure);
        out[at * 2] = made[0];
        out[at * 2 + 1] = made[1];
    }
}

// ---- the flat world ------------------------------------------------------------------------------------------------

#[unsafe(no_mangle)]
pub extern "C" fn fc_to_x(lng: f64) -> f64 {
    project::to_x(lng)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_to_y(lat: f64) -> f64 {
    project::to_y(lat)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_to_lng(x: f64) -> f64 {
    project::to_lng(x)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_to_lat(y: f64) -> f64 {
    project::to_lat(y)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_code_at(x: f64, y: f64) -> f64 {
    code_at(x, y)
}

/// The code of the place at a longitude and latitude (painted.js codeOfPlace), many at once: `places` [lng, lat] each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_code_of_place_batch(places: *const f64, count: usize, out: *mut f64) {
    let (places, out) = unsafe { (list(places, count * 2), list_mut(out, count)) };
    for at in 0..count {
        out[at] = code_at(project::to_x(globe::home_lng(places[at * 2])), project::to_y(places[at * 2 + 1]));
    }
}

/// `out` [ax, ay, lx, ly, rx, ry].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_corners_of_code(code: f64, depth: u32, out: *mut f64) {
    unsafe { list_mut(out, 6) }.copy_from_slice(&corners_of_code(code, depth as u8));
}

// ---- the map -----------------------------------------------------------------------------------------------------

/// A map made from its numbers (record.rs WORLD).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_new(numbers: *const f64, length: usize) -> *mut WorldHandle {
    let world = record::world_of(unsafe { list(numbers, length) });
    Box::into_raw(Box::new(WorldHandle { world, out: Vec::new(), offsets: Vec::new(), numbers: Vec::new() }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_free(world: *mut WorldHandle) {
    if !world.is_null() {
        drop(unsafe { Box::from_raw(world) });
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_out(world: *mut WorldHandle) -> *const i32 {
    unsafe { &*world }.out.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_offsets(world: *mut WorldHandle) -> *const i32 {
    unsafe { &*world }.offsets.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_numbers(world: *mut WorldHandle) -> *const f64 {
    unsafe { &*world }.numbers.as_ptr()
}

/// What the map tells of its regions (surround.rs tell_regions; worlds.js regionFacts), once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_regions(world: *mut WorldHandle, numbers: *const f64, length: usize) {
    unsafe { &mut *world }.world.tell_regions(unsafe { list(numbers, length) });
}

/// The places a region is measured at (surround.rs samples_of; atlas.js samplesOf) at fc_world_numbers, [lng, lat,
/// ...]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_samples(world: *mut WorldHandle, region: u32) -> usize {
    let handle = unsafe { &mut *world };
    let places = handle.world.samples_of(region as usize);
    handle.numbers.clear();
    handle.numbers.extend_from_slice(places);
    handle.numbers.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_region_at(world: *mut WorldHandle, lng: f64, lat: f64) -> i32 {
    unsafe { &mut *world }.world.places.region_at(lng, lat)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_square_at(world: *mut WorldHandle, lng: f64, lat: f64) -> i32 {
    unsafe { &mut *world }.world.places.square_at(lng, lat)
}

/// `places` [lng, lat] each; `out` a region each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_region_at_batch(world: *mut WorldHandle, places: *const f64, count: usize, out: *mut i32) {
    let handle = unsafe { &mut *world };
    let (places, out) = unsafe { (list(places, count * 2), list_mut(out, count)) };
    for at in 0..count {
        out[at] = handle.world.places.region_at(places[at * 2], places[at * 2 + 1]);
    }
}

/// How many regions' boxes come within `km` of a place: they are fc_world_out.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_regions_near(world: *mut WorldHandle, lng: f64, lat: f64, km: f64) -> usize {
    let handle = unsafe { &mut *world };
    handle.world.places.regions_near(lng, lat, km, &mut handle.out);
    handle.out.len()
}

/// The same of many places, `asked` [lng, lat, km] each: all their regions are fc_world_out one after another, and
/// fc_world_offsets says where each place's begin (one more than there are places). Returns how many regions in all.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_regions_near_batch(world: *mut WorldHandle, asked: *const f64, count: usize) -> usize {
    let handle = unsafe { &mut *world };
    let asked = unsafe { list(asked, count * 3) };
    let mut seen = Vec::new();
    handle.out.clear();
    handle.offsets.clear();
    for at in 0..count {
        handle.offsets.push(handle.out.len() as i32);
        handle.world.places.regions_near(asked[at * 3], asked[at * 3 + 1], asked[at * 3 + 2], &mut seen);
        handle.out.extend_from_slice(&seen);
    }
    handle.offsets.push(handle.out.len() as i32);
    handle.out.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_map_edge_count(world: *mut WorldHandle) -> usize {
    unsafe { &*world }.world.edge_count
}

/// The map's borders as the tree reads them: 0 x0, 1 y0, 2 x1, 3 y1 (doubles), 4 a, 5 b (16 bits each).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_map_edges(world: *mut WorldHandle, which: u32) -> *const u8 {
    let world = &unsafe { &*world }.world;
    match which {
        0 => world.x0.as_ptr() as *const u8,
        1 => world.y0.as_ptr() as *const u8,
        2 => world.x1.as_ptr() as *const u8,
        3 => world.y1.as_ptr() as *const u8,
        4 => world.a.as_ptr() as *const u8,
        _ => world.b.as_ptr() as *const u8,
    }
}

// ---- a ground ----------------------------------------------------------------------------------------------------

/// A ground of a map as nobody has painted it. `base`: who holds each region in the records, an owner's number each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ground_new(world: *mut WorldHandle, base: *const u32, regions: usize, trial: i32) -> *mut Session {
    let handle = unsafe { &mut *world };
    let ground = Ground::new(&mut handle.world, unsafe { list(base, regions) }.to_vec(), trial != 0);
    Box::into_raw(Box::new(Session { world, ground, takes: Vec::new(), out: Vec::new(), hash: [0, 0], bytes: Vec::new(), numbers: Vec::new() }))
}

/// A ground copied as it stands (a copy of the war to try a plan on, a checkpoint).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ground_clone(session: *mut Session) -> *mut Session {
    let from = unsafe { &*session };
    Box::into_raw(Box::new(Session { world: from.world, ground: from.ground.clone(), takes: from.takes.clone(), out: Vec::new(), hash: [0, 0], bytes: Vec::new(), numbers: Vec::new() }))
}

/// A ground on another's tree alone, copied in the core's memory (ground.rs copy_tree): what fc_ground_read makes of
/// its bytes tree only, without the bytes (a copy of a war trying a plan, made on the war's tree).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ground_copy_tree(session: *mut Session) -> *mut Session {
    let from = unsafe { &*session };
    Box::into_raw(Box::new(Session { world: from.world, ground: from.ground.copy_tree(), takes: Vec::new(), out: Vec::new(), hash: [0, 0], bytes: Vec::new(), numbers: Vec::new() }))
}

/// The ground written out as bytes (ground.rs write): how many; they are fc_bytes, until the next call asks again.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ground_write(session: *mut Session) -> usize {
    let session = unsafe { &mut *session };
    session.bytes = session.ground.write();
    session.bytes.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_bytes(session: *mut Session) -> *const u8 {
    unsafe { &*session }.bytes.as_ptr()
}

/// A ground read back from its bytes (ground.rs read), on a map. `tree_only`: only its tree and its holds' owners,
/// the rest as a ground is made (a copy of a war made on another's tree). Null where the bytes are not a ground.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ground_read(world: *mut WorldHandle, bytes: *const u8, length: usize, tree_only: i32) -> *mut Session {
    let handle = unsafe { &mut *world };
    match Ground::read(&mut handle.world, unsafe { list(bytes, length) }) {
        Ok(read) => {
            let ground = if tree_only != 0 { Ground::of_tree(read.tree, read.names, read.base, read.trial) } else { read };
            Box::into_raw(Box::new(Session { world, ground, takes: Vec::new(), out: Vec::new(), hash: [0, 0], bytes: Vec::new(), numbers: Vec::new() }))
        }
        Err(_) => std::ptr::null_mut(),
    }
}

/// Whether a ground is a copy of a war trying a plan: 1 or 0, as it is now told.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ground_set_trial(session: *mut Session, trial: i32) {
    let ground = &mut unsafe { &mut *session }.ground;
    ground.trial = trial != 0;
    ground.set_paint_depth();
}

/// Who holds a region in the records, as an owner's number: told again whenever the records change.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_set_base(session: *mut Session, region: u32, owner: u32) {
    unsafe { &mut *session }.ground.set_base(region as usize, owner);
}

/// The hold an owner's ground is kept under, made the first time he holds any.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_code_for(session: *mut Session, owner: u32) -> u32 {
    unsafe { &mut *session }.ground.code_for(owner) as u32
}

/// A region's leaves cut as the map's borders ask (ground.js ready).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ready(session: *mut Session, region: i32) {
    let (session, world) = parts!(session);
    session.ground.ready(world, region);
}

/// A leaf's ground of a region given a hold (ground.js give): 1 where it changed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_give(session: *mut Session, n: i32, region: u32, hold: u32) -> i32 {
    let (session, world) = parts!(session);
    session.ground.give_leaf(world, n, region as u16, hold as u16) as i32
}

/// A leaf halved, the halves waiting to be joined again in the evening (split's onSplit).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_split_pending(session: *mut Session, n: i32) {
    let (session, world) = parts!(session);
    session.ground.split_pending(world, n);
}

/// The node a code names, made where the tree is coarser there, its halvings waiting to be joined.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ensure_pending(session: *mut Session, code: f64, depth: u32) -> i32 {
    let (session, world) = parts!(session);
    session.ground.ensure_pending(world, code, depth as u8)
}

/// The nodes waiting joined where they may be, and let go (as a ground is made). Returns how many were joined.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_join_pending(session: *mut Session) -> usize {
    let (session, world) = parts!(session);
    let joined = session.ground.tree.merge_all(world, &session.ground.pending.list);
    session.ground.pending.clear();
    joined
}

/// How many times a leaf was given another holder.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_gave(session: *mut Session) -> u32 {
    unsafe { &*session }.ground.gave
}

/// The leaves painted today, each with its painter's hold: fc_out [leaf, hold, ...]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_today_laid(session: *mut Session) -> usize {
    let session = unsafe { &mut *session };
    session.out.clear();
    session.out.extend_from_slice(&session.ground.today_laid);
    session.out.len()
}

/// A step of the day that asks of quiet ground begins.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_quiet_look(session: *mut Session) {
    let quiet = &mut unsafe { &mut *session }.ground.quiet;
    quiet.looks += 1;
}

/// `out` [moved, known, now, all, asked, quiet, read] (ground.js quietStats).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_quiet_stats(session: *mut Session, since: u32, out: *mut f64) {
    let made = unsafe { &*session }.ground.quiet.stats(since);
    unsafe { list_mut(out, 7) }.copy_from_slice(&made);
}

/// Whether nobody `wanted` (a 1 or 0 by owner) holds any ground in a box of the map in degrees (ground.js noneHeld).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_none_held(session: *mut Session, west: f64, south: f64, east: f64, north: f64, wanted: *const u8, length: usize) -> i32 {
    let (session, world) = parts!(session);
    session.ground.none_held(world, west, south, east, north, unsafe { list(wanted, length) }) as i32
}

/// Who holds a place of a region (ground.rs hold_at): its hold, 0 the region's holder in the records, -1 none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_hold_at(session: *mut Session, lng: f64, lat: f64, region: i32) -> i32 {
    unsafe { &mut *session }.ground.hold_at(lng, lat, region)
}

/// Whether a band may cover any of a region (ground.js reaches): 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_reaches(world: *mut WorldHandle, region: u32, from_lng: f64, from_lat: f64, to_lng: f64, to_lat: f64, breadth: f64) -> i32 {
    Ground::reaches(&unsafe { &*world }.world, region as usize, [from_lng, from_lat], [to_lng, to_lat], breadth) as i32
}

/// Of a region: whether any of its ground is painted, the leaves of other regions holding its ground, how often its
/// painted ground has been counted otherwise, and whether it is cut.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_any_painted(session: *mut Session, region: u32) -> i32 {
    tree_of(session).any_painted(region as u16) as i32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sides_of(session: *mut Session, region: u32) -> i32 {
    tree_of(session).sides.get(region as usize).copied().unwrap_or(0)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_stamp_of(session: *mut Session, region: u32) -> u32 {
    tree_of(session).stamp_of(region as u16)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_is_cut(session: *mut Session, region: u32) -> i32 {
    tree_of(session).cut.get(region as usize).copied().unwrap_or(false) as i32
}

/// The regions with ground painted by a holder but their own, or held across their border: fc_out. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_painted_regions(session: *mut Session) -> usize {
    let session = unsafe { &mut *session };
    session.out.clear();
    let t = &session.ground.tree;
    for region in 0..t.held.len() {
        if !t.held[region].is_empty() || t.sides[region] > 0 {
            session.out.push(region as i32);
        }
    }
    session.out.len()
}

/// The numbers a call handed back (fc_shut_today), until the next one does.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_numbers(session: *mut Session) -> *const f64 {
    unsafe { &*session }.numbers.as_ptr()
}

/// Whether anybody but its holder in the records holds any of a region (ground.js has): 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_has(session: *mut Session, region: u32) -> i32 {
    let (session, world) = parts!(session);
    session.ground.has(world, region as u16) as i32
}

/// The small ground shut in by one hostile to its holder (ground.rs shut_today), in the regions `near` (in order);
/// who is hostile to whom read from the rules' hostile rows. fc_numbers is [who, region, lng, lat, ...]. Returns how
/// many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_shut_today(session: *mut Session, near: *const i32, count: usize, rules: *mut Rules) -> usize {
    let (session, world) = parts!(session);
    let found = session.ground.shut_today(world, unsafe { list(near, count) }, unsafe { &*rules });
    session.numbers.clear();
    for (who, region, lng, lat) in &found {
        session.numbers.extend_from_slice(&[*who as f64, *region as f64, *lng, *lat]);
    }
    found.len()
}

/// A region's painted leaves as a world keeps them (ground.rs rows_of): fc_numbers is [own, side, then own times
/// (code, depth, hold), then side times (code, depth, hold)]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_rows(session: *mut Session, region: u32) -> usize {
    let (session, world) = parts!(session);
    let (own, side) = session.ground.rows_of(world, region as u16);
    let out = &mut session.numbers;
    out.clear();
    out.extend_from_slice(&[own.codes.len() as f64, side.codes.len() as f64]);
    for painted in [&own, &side] {
        for at in 0..painted.codes.len() {
            out.extend_from_slice(&[painted.codes[at], painted.depths[at] as f64, painted.holds[at] as f64]);
        }
    }
    out.len()
}

/// The days' first look: each painted region's ground kept as it stands (ground.rs evening_begin).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_evening_begin(session: *mut Session) {
    let (session, world) = parts!(session);
    session.ground.evening_begin(world);
}

/// The evening (ground.rs evening_of): `due` [region, holder this morning, holder now, ...] in order. fc_numbers is,
/// of each region told: [region, changed, was, then changed times (code, depth, hold), then was times (code, depth,
/// hold)]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_evening(session: *mut Session, due: *const u32, count: usize) -> usize {
    let (session, world) = parts!(session);
    let due: Vec<(u16, u32, u32)> = unsafe { list(due, count * 3) }.chunks_exact(3).map(|each| (each[0] as u16, each[1], each[2])).collect();
    let told = session.ground.evening_of(world, &due);
    let out = &mut session.numbers;
    out.clear();
    for each in &told {
        out.extend_from_slice(&[each.region as f64, each.changed.len() as f64, each.was.codes.len() as f64]);
        for (code, depth, hold) in &each.changed {
            out.extend_from_slice(&[*code, *depth as f64, *hold as f64]);
        }
        for at in 0..each.was.codes.len() {
            out.extend_from_slice(&[each.was.codes[at], each.was.depths[at] as f64, each.was.holds[at] as f64]);
        }
    }
    out.len()
}

/// Ground a ring has all but closed round today (rooms.rs rooms_closed), whose side each owner is on read from the
/// rules' rows (together, hostile, and feeds as whom each lets through). fc_numbers is, of each room, [holder (a hold, or -1 less a region), the painter's
/// hold, leaves, km2, west, south, east, north, then its leaves]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_rooms_closed(session: *mut Session, rules: *mut Rules, width_km: f64, most_km2: f64, most: usize) -> usize {
    let (session, world) = parts!(session);
    let rules = unsafe { &*rules };
    let sides = crate::rooms::Sides { owners: rules.owners, together: &rules.together, hostile: &rules.hostile, lets: &rules.feeds };
    let rooms = session.ground.rooms_closed(world, &sides, width_km, most_km2, most);
    let out = &mut session.numbers;
    out.clear();
    for room in &rooms {
        out.extend_from_slice(&[room.holder as f64, room.to as f64, room.leaves.len() as f64, room.km2]);
        out.extend_from_slice(&room.box_);
        out.extend(room.leaves.iter().map(|n| *n as f64));
    }
    out.len()
}

/// One owner's ground of a region handed to a hold (ground.rs hand_over): 1 where any changed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_hand_over(session: *mut Session, region: u32, from: u32, code: u32) -> i32 {
    let (session, world) = parts!(session);
    let any = session.ground.hand_over(world, region as u16, from, code as u16);
    // (What `from` painted there is noted as the new holder's: ground.js laidSince.)
    let to = session.ground.names[code as usize];
    session.ground.laid_handed(region as u16, from, to);
    any as i32
}

/// Of a region's painted ground, what `keep` (a 1 or 0 by owner; null: nothing) does not keep let go (ground.rs drop_region).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_drop(session: *mut Session, region: u32, keep: *const u8, length: usize) {
    let (session, world) = parts!(session);
    let keep = if keep.is_null() { None } else { Some(unsafe { list(keep, length) }) };
    session.ground.drop_region(world, region as u16, keep);
    session.ground.laid.remove(&(region as u16));
    session.ground.ways_drop(region as u16);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_pin(session: *mut Session, region: u32, code: u32) {
    let (session, world) = parts!(session);
    session.ground.pin(world, region as u16, code as u16);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_settle(session: *mut Session, region: u32) {
    let (session, world) = parts!(session);
    session.ground.settle(world, region as u16);
    session.ground.laid.remove(&(region as u16));
}

/// The regions a room's nodes reach and those beside them (ground.rs regions_round): fc_out. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_regions_round(session: *mut Session, leaves: *const i32, count: usize) -> usize {
    let (session, world) = parts!(session);
    let found = session.ground.regions_round(world, unsafe { list(leaves, count) });
    session.out.clear();
    session.out.extend(found.iter().map(|region| *region as i32));
    session.out.len()
}

/// A room's leaves given (ground.rs fill_room): `may` a 1 or 0 by region, `from_side` by owner. fc_numbers is, of each
/// region given ground, [region, leaves, then (code, depth) each]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fill_room(session: *mut Session, code: u32, leaves: *const i32, count: usize, may: *const u8, regions: usize, from_side: *const u8, owners: usize) -> usize {
    let (session, world) = parts!(session);
    let given = session.ground.fill_room(world, code as u16, unsafe { list(leaves, count) }, unsafe { list(may, regions) }, unsafe { list(from_side, owners) });
    let out = &mut session.numbers;
    out.clear();
    for (region, cells) in &given {
        out.extend_from_slice(&[*region as f64, cells.len() as f64]);
        for (code, depth) in cells {
            out.extend_from_slice(&[*code, *depth as f64]);
        }
    }
    out.len()
}

/// What was closed round, from its numbers: [] none; [1, lng0, lat0, stepX, stepY, rounded, from, to, then points
/// (col, row) each] a net; [2, then triangles (lng, lat) x 3 each].
fn within_of(numbers: &[f64]) -> Option<crate::ground::Within> {
    let kind = numbers.first().copied().unwrap_or(0.0);
    match () {
        _ if kind == 1.0 => {
            let points = numbers[8..].chunks_exact(2).map(|each| (each[0] as i64, each[1] as i64)).collect();
            Some(crate::ground::Within::Net { lng0: numbers[1], lat0: numbers[2], step_x: numbers[3], step_y: numbers[4], rounded: numbers[5] != 0.0, from: numbers[6] as i64, to: numbers[7] as i64, points })
        }
        _ if kind == 2.0 => Some(crate::ground::Within::Tris(numbers[1..].chunks_exact(6).map(|each| [each[0], each[1], each[2], each[3], each[4], each[5]]).collect())),
        _ => None,
    }
}

/// Ground a ring closed round falls (ground.rs fill). `places` the region's places [lng, lat, ...]; `taken` the
/// places it took, in order; `from` the owners whose ground falls; `starts` [lng, lat, ...]; `within` as within_of
/// reads it. fc_numbers is the leaves taken, [code, depth, ...]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fill(session: *mut Session, owner: u32, region: u32, places: *const f64, places_length: usize, area_km2: f64, kx: f64, ky: f64, taken: *const i32, taken_count: usize, from: *const u32, from_count: usize, starts: *const f64, starts_length: usize, within: *const f64, within_length: usize) -> usize {
    let (session, world) = parts!(session);
    let measured = crate::ground::Measured { places: unsafe { list(places, places_length) }, area_km2, kx, ky };
    let taken: Vec<usize> = unsafe { list(taken, taken_count) }.iter().map(|place| *place as usize).collect();
    let within = within_of(unsafe { list(within, within_length) });
    let cells = session.ground.fill(world, owner, region as u16, &measured, &taken, unsafe { list(from, from_count) }, unsafe { list(starts, starts_length) }, within.as_ref());
    session.numbers.clear();
    for (code, depth) in &cells {
        session.numbers.extend_from_slice(&[*code, *depth as f64]);
    }
    session.numbers.len()
}

/// The small ground a place lies in, shut in by an owner's ground (ground.rs shut_at): `takes` a 1 or 0 by owner.
/// fc_numbers is [took, then (leaf, region, who, lng, lat x 3) each]; returns how many numbers, 0 where none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_shut_at(session: *mut Session, owner: u32, region: u32, lng: f64, lat: f64, takes: *const u8, length: usize) -> usize {
    let (session, world) = parts!(session);
    let found = session.ground.shut_at(world, owner, region as u16, lng, lat, unsafe { list(takes, length) });
    session.numbers.clear();
    if let Some((speck, took)) = found {
        session.numbers.push(took as u8 as f64);
        for (n, at, who, tri) in &speck {
            session.numbers.extend_from_slice(&[*n as f64, *at as f64, *who as f64]);
            session.numbers.extend_from_slice(tri);
        }
    }
    session.numbers.len()
}

/// A region's kept leaves read into the tree (ground.rs read_row): `cells` [code, depth, hold, ...].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_read_row(session: *mut Session, region: u32, cells: *const f64, count: usize) {
    let (session, world) = parts!(session);
    let cells = unsafe { list(cells, count * 3) };
    let codes: Vec<f64> = cells.chunks_exact(3).map(|each| each[0]).collect();
    let depths: Vec<u8> = cells.chunks_exact(3).map(|each| each[1] as u8).collect();
    let holds: Vec<u16> = cells.chunks_exact(3).map(|each| each[2] as u16).collect();
    session.ground.read_row(world, region as u16, &codes, &depths, &holds);
}

/// Of many codes ([code, depth, ...]), their triangles: `out` [ax, ay, lx, ly, rx, ry] each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_corners_of_code_batch(cells: *const f64, count: usize, out: *mut f64) {
    let (cells, out) = unsafe { (list(cells, count * 2), list_mut(out, count * 6)) };
    for at in 0..count {
        out[at * 6..at * 6 + 6].copy_from_slice(&corners_of_code(cells[at * 2], cells[at * 2 + 1] as u8));
    }
}

/// A triangle named by its code's ground of a region, in the finest triangles (bintree.rs part_of_code).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_part_of_code(world: *mut WorldHandle, code: f64, depth: u32, region: u32) -> f64 {
    unsafe { &mut *world }.world.part_of_code(code, depth as u8, region as u16) as f64
}

/// A region's box on the flat world, in units (bintree.rs region_box): `out` [west, south, east, north].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_region_box(world: *mut WorldHandle, region: u32, out: *mut f64) {
    let made = unsafe { &mut *world }.world.region_box(region as usize);
    unsafe { list_mut(out, 4) }.copy_from_slice(&made);
}

/// A region's whole area on the flat world in the finest triangles (bintree.rs region_cells_of).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_region_cells_of(world: *mut WorldHandle, region: u32) -> f64 {
    unsafe { &*world }.world.region_cells_of(region as usize)
}

/// Every leaf that holds ground of a region, drawn on a ground nobody paints (the map's: Game/Map/forcesGroundTree.js):
/// the region cut as the map's borders ask, its painted leaves ([code, depth, ...]) made where it is coarser. fc_numbers
/// is [code, depth, ...] of its leaves and those of others reaching into it, in the tree's order. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_region_leaves(session: *mut Session, region: u32, cells: *const f64, count: usize) -> usize {
    let (session, world) = parts!(session);
    let cells = unsafe { list(cells, count * 2) };
    let tree = &mut session.ground.tree;
    tree.cut_region(world, region as i32);
    for at in 0..count {
        tree.ensure(world, cells[at * 2], cells[at * 2 + 1] as u8, false);
    }
    let mut leaves = Vec::new();
    tree.leaves_of(world, region as u16, &mut leaves);
    session.numbers.clear();
    for n in leaves {
        session.numbers.push(tree.code_of(n));
        session.numbers.push(tree.depth[n as usize] as f64);
    }
    session.numbers.len() / 2
}

pub struct OldHandle {
    old: crate::old::OldGround,
    out: Vec<i32>,
}

/// A world's ground from before the tree, read (old.rs OldGround::read): its numbers as the door makes them.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_old_new(world: *mut WorldHandle, numbers: *const f64, length: usize) -> *mut OldHandle {
    let world = &unsafe { &*world }.world;
    Box::into_raw(Box::new(OldHandle { old: crate::old::OldGround::read(world, unsafe { list(numbers, length) }), out: Vec::new() }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_old_free(old: *mut OldHandle) {
    if !old.is_null() {
        drop(unsafe { Box::from_raw(old) });
    }
}

/// Who holds a place of a region by the old records: an owner (`base` where none says).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_old_holder_at(old: *mut OldHandle, lng: f64, lat: f64, region: u32, base: u32) -> u32 {
    unsafe { &mut *old }.old.holder_at(lng, lat, region as u16, base)
}

/// Who held one of a region's own places by the old records: an owner (`base` where none says).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_old_holder_of_place(old: *mut OldHandle, region: u32, place: u32, base: u32) -> u32 {
    unsafe { &mut *old }.old.holder_of_place(region as u16, place as usize, base)
}

/// The regions with old records, in the map's order: fc_old_out. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_old_regions(old: *mut OldHandle) -> usize {
    let handle = unsafe { &mut *old };
    handle.out = handle.old.regions.iter().map(|each| each.region as i32).collect();
    handle.out.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_old_out(old: *mut OldHandle) -> *const i32 {
    unsafe { &*old }.out.as_ptr()
}

/// A world's old ground laid into the tree (old.rs convert): `rank` each owner's place in the order of the names as
/// compared.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_convert(session: *mut Session, old: *mut OldHandle, rank: *const u32, count: usize) {
    let (session, world) = parts!(session);
    session.ground.convert(world, &mut unsafe { &mut *old }.old, unsafe { list(rank, count) });
}

/// How long the tree's arrays are (at least its size).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_tree_room(session: *mut Session) -> usize {
    tree_of(session).kid.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ground_free(session: *mut Session) {
    if !session.is_null() {
        drop(unsafe { Box::from_raw(session) });
    }
}


/// A list of whose ground a painter may take (a 1 or 0 for each owner's number): its number, for fc_claim.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_takes_add(session: *mut Session, may: *const u8, length: usize) -> i32 {
    let session = unsafe { &mut *session };
    session.takes.push(unsafe { list(may, length) }.to_vec());
    session.takes.len() as i32 - 1
}

/// A list of whose ground a painter may take put in the place of the one of a number (or added, where there is none).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_takes_set(session: *mut Session, id: u32, may: *const u8, length: usize) -> i32 {
    let session = unsafe { &mut *session };
    let list = unsafe { list(may, length) }.to_vec();
    let id = id as usize;
    if id < session.takes.len() {
        session.takes[id] = list;
        id as i32
    } else {
        session.takes.push(list);
        session.takes.len() as i32 - 1
    }
}

/// A band taken (ground.rs claim). Returns how many leaves it painted: they are fc_out, and the regions it changed
/// fc_changed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_claim(session: *mut Session, owner: u32, from_lng: f64, from_lat: f64, to_lng: f64, to_lat: f64, breadth: f64, regions: *const i32, region_count: usize, takes: i32) -> usize {
    let (session, world) = parts!(session);
    let may = if takes >= 0 { session.takes.get(takes as usize).map(|each| each.as_slice()) } else { None };
    session.ground.claim(world, owner, [from_lng, from_lat], [to_lng, to_lat], breadth, unsafe { list(regions, region_count) }, may);
    session.ground.painted.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_painted(session: *mut Session) -> *const i32 {
    unsafe { &*session }.ground.painted.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_changed(session: *mut Session) -> *const i32 {
    unsafe { &*session }.ground.changed.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_changed_count(session: *mut Session) -> usize {
    unsafe { &*session }.ground.changed.len()
}

/// The evening (ground.rs tick). Returns how many halves were joined.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_tick(session: *mut Session) -> usize {
    let (session, world) = parts!(session);
    session.ground.tick(world)
}

/// Many claims and evenings at once, as a recording writes them (record.rs OPS). Returns how many claims.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_run_ops(session: *mut Session, ops: *const f64, length: usize) -> usize {
    let (session, world) = parts!(session);
    record::run_ops(&mut session.ground, world, &session.takes, unsafe { list(ops, length) }, |_, _| {})
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_out(session: *mut Session) -> *const i32 {
    unsafe { &*session }.out.as_ptr()
}

// ---- its tree ----------------------------------------------------------------------------------------------------

fn tree_of<'a>(session: *mut Session) -> &'a mut Tree {
    &mut unsafe { &mut *session }.ground.tree
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_tree_size(session: *mut Session) -> usize {
    tree_of(session).size
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_tree_leaves(session: *mut Session) -> usize {
    tree_of(session).leaves()
}

/// The tree's arrays, as the JavaScript names them: 0 kid, 1 up, 2 nb (three a node), 3 ax, 4 ay (32 bits each),
/// 5 dir, 6 depth, 9 flag (8 bits), 7 reg, 8 hold (16 bits), 10 the pairs of halves let go (32 bits).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_tree_field(session: *mut Session, which: u32) -> *const u8 {
    let t = tree_of(session);
    match which {
        0 => t.kid.as_ptr() as *const u8,
        1 => t.up.as_ptr() as *const u8,
        2 => t.nb.as_ptr() as *const u8,
        3 => t.ax.as_ptr() as *const u8,
        4 => t.ay.as_ptr() as *const u8,
        5 => t.dir.as_ptr(),
        6 => t.depth.as_ptr(),
        7 => t.reg.as_ptr() as *const u8,
        8 => t.hold.as_ptr() as *const u8,
        9 => t.flag.as_ptr(),
        _ => t.free.as_ptr() as *const u8,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_tree_free_count(session: *mut Session) -> usize {
    tree_of(session).free.len()
}

/// The first of the tree's two numbers (bintree.rs hash); fc_tree_hash_b gives the second, of the same look.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_tree_hash(session: *mut Session) -> u32 {
    let session = unsafe { &mut *session };
    session.hash = session.ground.tree.hash();
    session.hash[0]
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_tree_hash_b(session: *mut Session) -> u32 {
    unsafe { &*session }.hash[1]
}

/// The owner each hold of the tree stands for (0 first, for the holder in the records).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_names(session: *mut Session) -> *const u32 {
    unsafe { &*session }.ground.names.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_names_count(session: *mut Session) -> usize {
    unsafe { &*session }.ground.names.len()
}

/// Of a region, each holder but the one in the records and the finest triangles he holds, in the order they came
/// to hold any: fc_out is [hold, cells low, cells high, ...]. Returns how many holders.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_held(session: *mut Session, region: u32) -> usize {
    let session = unsafe { &mut *session };
    session.out.clear();
    let Some(each) = session.ground.tree.held.get(region as usize) else { return 0 };
    for (hold, cells) in each {
        session.out.push(*hold as i32);
        session.out.push(*cells as u64 as u32 as i32);
        session.out.push((*cells as u64 >> 32) as u32 as i32);
    }
    each.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_region_cells(session: *mut Session, region: u32) -> f64 {
    tree_of(session).region_cells.get(region as usize).copied().unwrap_or(0) as f64
}

/// The leaves holding painted ground of a region not their own: fc_out is [leaf, region, hold, ...], leaf by leaf
/// and of each leaf in the order its regions came to be held. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sides(session: *mut Session) -> usize {
    let session = unsafe { &mut *session };
    session.out.clear();
    let t = &session.ground.tree;
    let mut sided: Vec<&i32> = t.side.keys().collect();
    sided.sort_unstable();
    for n in sided {
        for (region, hold) in &t.side[n] {
            session.out.extend_from_slice(&[*n, *region as i32, *hold as i32]);
        }
    }
    session.out.len() / 3
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_leaf_at(session: *mut Session, lng: f64, lat: f64) -> i32 {
    unsafe { &mut *session }.ground.leaf_near(lng, lat)
}

/// `places` [lng, lat] each; `out` a leaf each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_leaf_at_batch(session: *mut Session, places: *const f64, count: usize, out: *mut i32) {
    let ground = &unsafe { &*session }.ground;
    let (places, out) = unsafe { (list(places, count * 2), list_mut(out, count)) };
    for at in 0..count {
        out[at] = ground.leaf_at(places[at * 2], places[at * 2 + 1]);
    }
}

/// Who holds a place, an owner's number (0 nobody).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_holder_at(session: *mut Session, lng: f64, lat: f64) -> u32 {
    let (session, world) = parts!(session);
    session.ground.holder_at(world, lng, lat)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_holder_at_batch(session: *mut Session, places: *const f64, count: usize, out: *mut u32) {
    let (session, world) = parts!(session);
    let (places, out) = unsafe { (list(places, count * 2), list_mut(out, count)) };
    for at in 0..count {
        out[at] = session.ground.holder_at(world, places[at * 2], places[at * 2 + 1]);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_locate(session: *mut Session, x: f64, y: f64) -> i32 {
    tree_of(session).locate(x, y)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_node_holding(session: *mut Session, west: f64, south: f64, east: f64, north: f64) -> i32 {
    tree_of(session).node_holding(west, south, east, north)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_code_of(session: *mut Session, n: i32) -> f64 {
    tree_of(session).code_of(n)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_code_of_batch(session: *mut Session, nodes: *const i32, count: usize, out: *mut f64) {
    let t = tree_of(session);
    let (nodes, out) = unsafe { (list(nodes, count), list_mut(out, count)) };
    for at in 0..count {
        out[at] = t.code_of(nodes[at]);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_split(session: *mut Session, n: i32) {
    let (session, world) = parts!(session);
    session.ground.tree.split(world, n, false);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_ensure(session: *mut Session, code: f64, depth: u32) -> i32 {
    let (session, world) = parts!(session);
    session.ground.tree.ensure(world, code, depth as u8, false)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_cut_region(session: *mut Session, region: i32) {
    let (session, world) = parts!(session);
    session.ground.tree.cut_region(world, region);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_hold_in(session: *mut Session, n: i32, region: u32) -> u32 {
    tree_of(session).hold_in(n, region as u16) as u32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_set_hold_in(session: *mut Session, n: i32, region: u32, hold: u32) {
    let (session, world) = parts!(session);
    session.ground.tree.set_hold_in(world, n, region as u16, hold as u16);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_merge_all(session: *mut Session, nodes: *const i32, count: usize) -> usize {
    let (session, world) = parts!(session);
    session.ground.tree.merge_all(world, unsafe { list(nodes, count) })
}

/// The leaves joined to some first ones across their edges through those of a region and a hold (-1: any), in the
/// order they were reached: fc_out. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_flood(session: *mut Session, starts: *const i32, count: usize, region: i32, hold: i32) -> usize {
    let session = unsafe { &mut *session };
    let mut out = std::mem::take(&mut session.out);
    session.ground.tree.flood(unsafe { list(starts, count) }, |t, n| (region < 0 || t.reg[n as usize] as i32 == region) && (hold < 0 || t.hold[n as usize] as i32 == hold), &mut out);
    session.out = out;
    session.out.len()
}

/// Every leaf whose triangle meets a box (in units), in the tree's order: fc_out. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_leaves_in(session: *mut Session, west: f64, south: f64, east: f64, north: f64) -> usize {
    let session = unsafe { &mut *session };
    let mut out = std::mem::take(&mut session.out);
    session.ground.tree.leaves_in(west, south, east, north, &mut out);
    session.out = out;
    session.out.len()
}

/// The regions a leaf reaches into: fc_out. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_regions_in(session: *mut Session, n: i32) -> usize {
    let (session, world) = parts!(session);
    let mut found = Vec::new();
    session.ground.tree.regions_in(world, n, &mut found);
    session.out.clear();
    session.out.extend(found.iter().map(|region| *region as i32));
    session.out.len()
}

// ---- the formations, and what stands near a place (forces.rs, sheet.rs) ----------------------------------------------

/// A sheet of things filed by place, `degrees` a side, on a map's measure; `metric` 1 for a world projection whose
/// tables (`kx`, `m`, `step`) are read.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_new(degrees: f64, flat: i32, scale: f64, factor: f64, metric: i32, kx: *const f64, kx_length: usize, m: *const f64, m_length: usize, step: f64) -> *mut Sheet {
    let measure = Measure::new(flat != 0, scale, factor);
    let tables = if metric != 0 { Some(unsafe { (list(kx, kx_length), list(m, m_length), step) }) } else { None };
    Box::into_raw(Box::new(Sheet::new(&measure, tables, degrees)))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_free(sheet: *mut Sheet) {
    if !sheet.is_null() {
        drop(unsafe { Box::from_raw(sheet) });
    }
}

/// 1 where everything filed is near everything (a world projection whose tables say nothing).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_everything(sheet: *mut Sheet) -> i32 {
    unsafe { &*sheet }.everything() as i32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_add(sheet: *mut Sheet, id: u32, lng: f64, lat: f64, owner: u32) {
    unsafe { &mut *sheet }.add(id, lng, lat, owner);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_add_span(sheet: *mut Sheet, id: u32, lng_a: f64, lat_a: f64, lng_b: f64, lat_b: f64, owner: u32) {
    unsafe { &mut *sheet }.add_span(id, lng_a, lat_a, lng_b, lat_b, owner);
}

/// How many are near; their numbers at fc_sheet_out.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_near(sheet: *mut Sheet, lng: f64, lat: f64, km: f64) -> usize {
    unsafe { &mut *sheet }.near(lng, lat, km)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_out(sheet: *mut Sheet) -> *const u32 {
    unsafe { &*sheet }.out.as_ptr()
}

/// The owners of the things numbered from 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_set_owners(sheet: *mut Sheet, owners: *const u32, length: usize) {
    let owners = unsafe { list(owners, length) };
    unsafe { &mut *sheet }.set_owners(owners);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_has_view(sheet: *mut Sheet, view: u32) -> i32 {
    unsafe { &*sheet }.has_view(view) as i32
}

/// A view's table: a 1 or 0 for each owner's number.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_set_view(sheet: *mut Sheet, view: u32, table: *const u8, length: usize) {
    let table = unsafe { list(table, length) };
    unsafe { &mut *sheet }.set_view(view, table);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sheet_near_where(sheet: *mut Sheet, lng: f64, lat: f64, km: f64, view: u32) -> usize {
    unsafe { &mut *sheet }.near_where(lng, lat, km, view)
}

#[unsafe(no_mangle)]
pub extern "C" fn fc_forces_new() -> *mut Forces {
    Box::into_raw(Box::new(Forces::default()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_forces_free(forces: *mut Forces) {
    if !forces.is_null() {
        drop(unsafe { Box::from_raw(forces) });
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_forces_resize(forces: *mut Forces, count: usize) {
    unsafe { &mut *forces }.resize(count);
}

/// Room for so many formations in every column, those the taking reads with them (forces.rs resize_all).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_forces_resize_all(forces: *mut Forces, count: usize) {
    unsafe { &mut *forces }.resize_all(count);
}

/// Where a column lies, to be written in place: 0 lng, 1 lat (f64), 2 region (i32), 3 owner (u32), 4 flags (u8), 6
/// strength (f64), 12 id (u32); and those of resize_all: 5 mode (u8), 7 brush, 8 moved, 9 from_lng, 10 from_lat (f64), 11
/// from_region (i32), 13 flags2 (u8), 14 facing (2 f64 each), 15 stood (3 f64 each), 16 laid_on, 17
/// part_day (f64), 18 part_count (u8), 19 part_ends (8 f64 each).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_forces_column(forces: *mut Forces, which: u32) -> *mut u8 {
    let forces = unsafe { &mut *forces };
    match which {
        0 => forces.lng.as_mut_ptr() as *mut u8,
        1 => forces.lat.as_mut_ptr() as *mut u8,
        2 => forces.region.as_mut_ptr() as *mut u8,
        3 => forces.owner.as_mut_ptr() as *mut u8,
        5 => forces.mode.as_mut_ptr(),
        6 => forces.strength.as_mut_ptr() as *mut u8,
        7 => forces.brush.as_mut_ptr() as *mut u8,
        8 => forces.moved.as_mut_ptr() as *mut u8,
        9 => forces.from_lng.as_mut_ptr() as *mut u8,
        10 => forces.from_lat.as_mut_ptr() as *mut u8,
        11 => forces.from_region.as_mut_ptr() as *mut u8,
        12 => forces.id.as_mut_ptr() as *mut u8,
        13 => forces.flags2.as_mut_ptr(),
        14 => forces.facing.as_mut_ptr() as *mut u8,
        15 => forces.stood.as_mut_ptr() as *mut u8,
        16 => forces.laid_on.as_mut_ptr() as *mut u8,
        17 => forces.part_day.as_mut_ptr() as *mut u8,
        18 => forces.part_count.as_mut_ptr(),
        19 => forces.part_ends.as_mut_ptr() as *mut u8,
        _ => forces.flags.as_mut_ptr(),
    }
}

/// Where one formation now stands, whether it is gone (1) or broken (2), and its strength, as a part of the day the door
/// works out changed it (forces.rs place; store.js place).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_forces_place(forces: *mut Forces, at: usize, lng: f64, lat: f64, region: i32, bits: u32, strength: f64) {
    unsafe { &mut *forces }.place(at, lng, lat, region, bits as u8, strength);
}

/// Every formation on land and not gone filed in a sheet by its place in the run's list.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_forces_file(forces: *mut Forces, sheet: *mut Sheet) {
    unsafe { &*forces }.file(unsafe { &mut *sheet });
}

// ---- who may take ground where (rules.rs) --------------------------------------------------------------------------

#[unsafe(no_mangle)]
pub extern "C" fn fc_rules_new() -> *mut Rules {
    Box::into_raw(Box::new(Rules::default()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_rules_free(rules: *mut Rules) {
    if !rules.is_null() {
        drop(unsafe { Box::from_raw(rules) });
    }
}

/// Room for the relations of so many owners (both tables cleared), and for so many regions.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_rules_size(rules: *mut Rules, owners: usize, regions: usize) {
    let rules = unsafe { &mut *rules };
    if rules.owners != owners {
        rules.set_owners(owners);
    }
    rules.set_regions(regions);
}

/// Where a table lies, to be written in place: 0 together, 1 hostile, 7 feeds (owners × owners, u8); 8 fights (u8 by
/// owner); 2 holder, 3 land, 4 sovereign, 6 said_to (u32 by region); 5 said, 9 barred (u8 by region).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_rules_column(rules: *mut Rules, which: u32) -> *mut u8 {
    let rules = unsafe { &mut *rules };
    match which {
        0 => rules.together.as_mut_ptr(),
        1 => rules.hostile.as_mut_ptr(),
        7 => rules.feeds.as_mut_ptr(),
        8 => rules.fights.as_mut_ptr(),
        2 => rules.holder.as_mut_ptr() as *mut u8,
        3 => rules.land.as_mut_ptr() as *mut u8,
        4 => rules.sovereign.as_mut_ptr() as *mut u8,
        5 => rules.said.as_mut_ptr(),
        9 => rules.barred.as_mut_ptr(),
        _ => rules.said_to.as_mut_ptr() as *mut u8,
    }
}

/// 0 takeable, 1 reclaimable, 2 wholly its side's, 3 to 6 may stand there (3 plus 1 falling back, plus 2 trespassing):
/// 1 where it is.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_rules_ask(rules: *mut Rules, session: *mut Session, what: u32, owner: u32, region: u32) -> i32 {
    let rules = unsafe { &*rules };
    let (session, world) = parts!(session);
    let region = region as usize;
    if region >= rules.holder.len() {
        return 0;
    }
    (match what {
        0 => rules.takeable(&mut session.ground, world, owner, region),
        1 => rules.reclaimable(&mut session.ground, world, owner, region),
        2 => rules.wholly_ours(&mut session.ground, world, owner, region),
        _ => rules.may_stand(owner, (what - 3) & 1 == 1, (what - 3) & 2 == 2, region),
    }) as i32
}

/// What an owner painted today in each of `regions`, noted at the door's `clock` (ground.js noteLaid).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_note_laid(session: *mut Session, regions: *const i32, count: usize, owner: u32, clock: u32) {
    let session = unsafe { &mut *session };
    for region in unsafe { list(regions, count) } {
        session.ground.note_laid(*region as u16, owner, clock);
    }
}

/// The way a band was laid along noted, a place every WAY_KM in each region it was let paint (ground.rs note_way).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_note_way(session: *mut Session, owner: u32, from_lng: f64, from_lat: f64, to_lng: f64, to_lat: f64, regions: *const i32, count: usize) {
    let (session, world) = parts!(session);
    session.ground.note_way(world, owner, [from_lng, from_lat], [to_lng, to_lat], unsafe { list(regions, count) });
}

/// 1 where anybody `wanted` says yes to (a 1 or 0 by owner) painted in a region at the clock `since` or after.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_laid_since(session: *mut Session, region: u32, since: f64, wanted: *const u8, length: usize) -> i32 {
    let session = unsafe { &*session };
    session.ground.laid_since(region as u16, since, unsafe { list(wanted, length) }) as i32
}

// ---- the day's taking (taking.rs) ----------------------------------------------------------------------------------

/// What a run keeps for its taking, on a map's measure: `metric` 1 for a world projection whose tables (`kx`, `m`,
/// `from`, `step`) are read.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_new(flat: i32, scale: f64, factor: f64, metric: i32, kx: *const f64, kx_length: usize, m: *const f64, m_length: usize, from: f64, step: f64) -> *mut Taking {
    let mut measure = Measure::new(flat != 0, scale, factor);
    let mut tables = None;
    if metric != 0 {
        let (kx, m) = unsafe { (list(kx, kx_length).to_vec(), list(m, m_length).to_vec()) };
        measure.metric = Some(globe::Metric { kx: kx.clone(), m: m.clone(), from, step });
        tables = Some((kx, m, step));
    }
    Box::into_raw(Box::new(Taking::new(measure, tables)))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_free(taking: *mut Taking) {
    if !taking.is_null() {
        drop(unsafe { Box::from_raw(taking) });
    }
}

/// The run's seed, as UTF-16 units.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_seed(taking: *mut Taking, text: *const u16, length: usize) {
    unsafe { &mut *taking }.seed = unsafe { list(text, length) }.to_vec();
}

/// A formation's id (UTF-16 units) as the number its `id` column gives.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_id(taking: *mut Taking, number: u32, text: *const u16, length: usize) {
    let taking = unsafe { &mut *taking };
    let at = number as usize;
    if taking.ids.len() <= at {
        taking.ids.resize(at + 1, Vec::new());
    }
    taking.ids[at] = unsafe { list(text, length) }.to_vec();
}

/// Room for the day's lines (`drawn` 0 where the run drew none) and the regions they pass near, and for the
/// formations filed by region (`regions` 0 where they are filed by squares).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_size(taking: *mut Taking, drawn: i32, links: usize, link_regions: usize, regions: usize, filed: usize) {
    let taking = unsafe { &mut *taking };
    taking.links_drawn = drawn != 0;
    taking.link_a.resize(links, 0);
    taking.link_b.resize(links, 0);
    taking.link_offsets.resize(links + 1, 0);
    taking.link_regions.resize(link_regions, 0);
    taking.by_offsets.resize(if regions > 0 { regions + 1 } else { 0 }, 0);
    taking.by_list.resize(filed, 0);
}

/// Where a column lies, to be written in place (i32 each): 0 link_a, 1 link_b, 2 link_offsets, 3 link_regions, 4
/// by_offsets, 5 by_list.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_column(taking: *mut Taking, which: u32) -> *mut i32 {
    let taking = unsafe { &mut *taking };
    match which {
        0 => taking.link_a.as_mut_ptr(),
        1 => taking.link_b.as_mut_ptr(),
        2 => taking.link_offsets.as_mut_ptr(),
        3 => taking.link_regions.as_mut_ptr(),
        4 => taking.by_offsets.as_mut_ptr(),
        _ => taking.by_list.as_mut_ptr(),
    }
}

/// The day's taking (taking.rs claim_ground). `sheet`: the run's formations filed by squares, or null. `day`: [TAKE_KM,
/// CONTACT_KM, LINK_KM, TRIAL_FRONT_OF_BRUSH, the run's day, the ground's clock at the door, 1 for a trial]. Returns
/// how many claims it made.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_claim_ground(taking: *mut Taking, rules: *mut Rules, session: *mut Session, forces: *mut Forces, sheet: *mut Sheet, day: *const f64) -> usize {
    let (session, world) = parts!(session);
    let numbers = unsafe { list(day, 7) };
    let day = DayOf { base: numbers[0], contact: numbers[1], link_km: numbers[2], trial_front: numbers[3], day: numbers[4], clock: numbers[5] as u32, trial: numbers[6] != 0.0 };
    let taking = unsafe { &mut *taking };
    let sheet = if sheet.is_null() { None } else { Some(unsafe { &mut *sheet }) };
    taking::claim_ground(taking, &mut session.ground, world, unsafe { &*rules }, unsafe { &mut *forces }, sheet, &day);
    taking.claims.len()
}

/// How many nets a run's evenings laid to read narrow ground on (narrow.rs NetRegions).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_nets(taking: *mut Taking) -> usize {
    unsafe { &*taking }.net_regions.nets()
}

/// Where the lines ended yesterday (taking.rs set_line_ends: [a, b, day, n, then n times lng and lat, ...]).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_line_ends(taking: *mut Taking, numbers: *const f64, length: usize) {
    unsafe { &mut *taking }.set_line_ends(unsafe { list(numbers, length) });
}

/// What the day's taking did: 0 the bands laid (taking.rs laid_numbers: 10 numbers a band), 1 the claims, 2 where the
/// lines ended on the day `day` (as fc_taking_line_ends takes them), as numbers; how many numbers, at
/// fc_taking_numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_out(taking: *mut Taking, which: u32, day: f64) -> usize {
    let taking = unsafe { &mut *taking };
    match which {
        0 => taking.laid_numbers(),
        1 => {
            taking.numbers.clear();
            taking.numbers.extend_from_slice(&taking.claims);
            taking.numbers.len()
        }
        _ => taking.line_ends_numbers(day),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_numbers(taking: *mut Taking) -> *const f64 {
    unsafe { &*taking }.numbers.as_ptr()
}

// ---- narrow ground surrounded (narrow.rs) ---------------------------------------------------------------------------

pub struct NarrowHandle {
    narrow: Narrow,
    numbers: Vec<f64>,
}

macro_rules! reading {
    ($taking:expr, $rules:expr, $session:expr) => {{
        let (session, world) = parts!($session);
        let taking = unsafe { &mut *$taking };
        Reading { ground: &mut session.ground, world, rules: unsafe { &*$rules }, regions: &mut taking.net_regions }
    }};
}

fn cells_out(out: &mut Vec<f64>, cells: &[Cell]) {
    for cell in cells {
        out.extend_from_slice(&[cell.col as f64, cell.row as f64, cell.lng, cell.lat, cell.region as f64, cell.hold as f64]);
    }
}

fn round_out(out: &mut Vec<f64>, round: &[Round]) {
    for entry in round {
        out.extend_from_slice(&[entry.owner as f64, entry.count as f64, if entry.took { 1.0 } else { 0.0 }, entry.first.hold as f64, entry.first.region as f64]);
    }
}

/// An evening's reading of narrow ground (narrow.rs), on the run's measure, its net TAKE_KM × NARROW_OF_TAKE.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_new(taking: *mut Taking, base: f64) -> *mut NarrowHandle {
    let measure = unsafe { &*taking }.measure.clone();
    Box::into_raw(Box::new(NarrowHandle { narrow: Narrow::new(measure, base), numbers: Vec::new() }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_free(narrow: *mut NarrowHandle) {
    if !narrow.is_null() {
        drop(unsafe { Box::from_raw(narrow) });
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_forget(narrow: *mut NarrowHandle) {
    unsafe { &mut *narrow }.narrow.forget();
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_numbers(narrow: *mut NarrowHandle) -> *const f64 {
    unsafe { &*narrow }.numbers.as_ptr()
}

/// The looks round the bands the day laid that painted (taking.rs laid), from the first: quiet ground's look begun.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_begin(narrow: *mut NarrowHandle, taking: *mut Taking, session: *mut Session) {
    let session = unsafe { &mut *session };
    session.ground.quiet.looks += 1;
    let taking = unsafe { &*taking };
    unsafe { &mut *narrow }.narrow.begin(&taking.laid);
}

/// The looks gone on with: 1 where one stopped for the door (fc_narrow_pending), 0 when all are done.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_go_on(narrow: *mut NarrowHandle, taking: *mut Taking, rules: *mut Rules, session: *mut Session) -> i32 {
    let mut r = reading!(taking, rules, session);
    unsafe { &mut *narrow }.narrow.go_on(&mut r) as i32
}

/// A look at the ground a place lies in (taking.js lookAt): 1 where it stopped for the door.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_look_at(narrow: *mut NarrowHandle, taking: *mut Taking, rules: *mut Rules, session: *mut Session, lng: f64, lat: f64) -> i32 {
    let mut r = reading!(taking, rules, session);
    unsafe { &mut *narrow }.narrow.look_at(lng, lat, &mut r) as i32
}

/// The edge of a fill of `owner`'s, to be read finely (narrow.rs edge_begin; taking.js edgeOf): `numbers` its rings.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_edge(narrow: *mut NarrowHandle, owner: u32, numbers: *const f64, length: usize) {
    unsafe { &mut *narrow }.narrow.edge_begin(owner, unsafe { list(numbers, length) });
}

/// On along the edge (narrow.rs edge_go_on): 1 where a sliver was found shut in, for the door (fc_narrow_pending).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_edge_go_on(narrow: *mut NarrowHandle, taking: *mut Taking, rules: *mut Rules, session: *mut Session) -> i32 {
    let mut r = reading!(taking, rules, session);
    unsafe { &mut *narrow }.narrow.edge_go_on(&mut r) as i32
}

/// A place read finely (taking.js fineLook): 1 where a sliver was found shut in, for the door (fc_narrow_pending).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_fine_look(narrow: *mut NarrowHandle, taking: *mut Taking, rules: *mut Rules, session: *mut Session, owner: u32, lng: f64, lat: f64, near: i32) -> i32 {
    let mut r = reading!(taking, rules, session);
    unsafe { &mut *narrow }.narrow.fine_look(owner, lng, lat, near, &mut r) as i32
}

/// The ground of a side joined to a point near a place (taking.js floodAt): its flood's number, or -1.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_flood_at(narrow: *mut NarrowHandle, taking: *mut Taking, rules: *mut Rules, session: *mut Session, lng: f64, lat: f64, side: u32, deep_ends: i32) -> i32 {
    let mut r = reading!(taking, rules, session);
    unsafe { &mut *narrow }.narrow.flood_at(lng, lat, side, deep_ends != 0, &mut r).map(|flood| flood as i32).unwrap_or(-1)
}

/// Ground about to fall at these places ([lng, lat, ...]): the bands left out near them read first.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_falling(narrow: *mut NarrowHandle, taking: *mut Taking, rules: *mut Rules, session: *mut Session, places: *const f64, count: usize) {
    let mut r = reading!(taking, rules, session);
    let places: Vec<[f64; 2]> = unsafe { list(places, count * 2) }.chunks_exact(2).map(|each| [each[0], each[1]]).collect();
    unsafe { &mut *narrow }.narrow.falling(&places, &mut r);
}

/// Where the reading stopped, as numbers at fc_narrow_numbers: [1, flood, by] for a flood to decide, [2, owner, lng0,
/// lat0, step x, step y, step, cells, round, then the cells (col, row, lng, lat, region, hold) and who stands round
/// (owner, count, took, hold, region)] for a sliver; [0] for nothing. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_pending(narrow: *mut NarrowHandle) -> usize {
    let handle = unsafe { &mut *narrow };
    let out = &mut handle.numbers;
    out.clear();
    match handle.narrow.pending.take() {
        None => out.push(0.0),
        Some(Pending::Falls { flood, by }) => out.extend_from_slice(&[1.0, flood as f64, by as f64]),
        Some(Pending::Sliver { owner, cells, round, lng0, lat0, step_x, step_y, step }) => {
            out.extend_from_slice(&[2.0, owner as f64, lng0, lat0, step_x, step_y, step, cells.len() as f64, round.len() as f64]);
            cells_out(out, &cells);
            round_out(out, &round);
        }
    }
    out.len()
}

/// A flood as numbers at fc_narrow_numbers: [side, open, capped, step x, step y, cells, round, points, then the cells
/// (col, row, lng, lat, region, hold), who stands round (owner, count, took, hold, region), and the points of the net
/// still its own (col, row)]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_narrow_flood(narrow: *mut NarrowHandle, flood: u32) -> usize {
    let handle = unsafe { &mut *narrow };
    let at = flood as usize;
    let points = handle.narrow.points_of(at);
    let (step_x, step_y) = handle.narrow.steps_of(at);
    let found = &handle.narrow.floods[at];
    let out = &mut handle.numbers;
    out.clear();
    out.extend_from_slice(&[found.side as f64, found.open as u8 as f64, found.capped as u8 as f64, step_x, step_y, found.cells.len() as f64, found.round.len() as f64, points.len() as f64]);
    cells_out(out, &found.cells);
    round_out(out, &found.round);
    for (col, row) in points {
        out.extend_from_slice(&[col as f64, row as f64]);
    }
    out.len()
}

// ---- ground surrounded, by the regions' own places (surround.rs) ----------------------------------------------------

pub struct SurroundHandle {
    surround: Surround,
    numbers: Vec<f64>,
}

/// An evening's reading of ground surrounded (surround.rs; taking.js fillSurrounded).
#[unsafe(no_mangle)]
pub extern "C" fn fc_surround_new() -> *mut SurroundHandle {
    Box::into_raw(Box::new(SurroundHandle { surround: Surround::default(), numbers: Vec::new() }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_surround_free(surround: *mut SurroundHandle) {
    if !surround.is_null() {
        drop(unsafe { Box::from_raw(surround) });
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_surround_numbers(surround: *mut SurroundHandle) -> *const f64 {
    unsafe { &*surround }.numbers.as_ptr()
}

/// The reading begun: `numbers` [reach, painted, the regions painted as the evening began..., conquering, their places
/// (lng, lat)..., standing, the run's formations by region (region, lng, lat, owner, gone)...]. 1 where anything is
/// looked at.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_surround_begin(surround: *mut SurroundHandle, session: *mut Session, numbers: *const f64, length: usize) -> i32 {
    let (session, world) = parts!(session);
    let numbers = unsafe { list(numbers, length) };
    let reach = numbers[0];
    let mut at = 1;
    let painted: Vec<i32> = numbers[at + 1..at + 1 + numbers[at] as usize].iter().map(|region| *region as i32).collect();
    at += 1 + painted.len();
    let conquering = &numbers[at + 1..at + 1 + numbers[at] as usize * 2];
    at += 1 + conquering.len();
    let standing = &numbers[at + 1..at + 1 + numbers[at] as usize * 5];
    unsafe { &mut *surround }.surround.begin(&mut session.ground, world, reach, &painted, conquering, standing) as i32
}

/// The reading gone on with: 1 where ground was found closed round (fc_surround_found), 0 when it is done.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_surround_go_on(surround: *mut SurroundHandle, session: *mut Session, rules: *mut Rules) -> i32 {
    let (session, world) = parts!(session);
    unsafe { &mut *surround }.surround.go_on(&mut session.ground, world, unsafe { &*rules }) as i32
}

/// What was found, as numbers at fc_surround_numbers: [held, pieces, round, then each piece (region, index, hold,
/// places or -1 for a whole region, then its places), then who holds what lies round it (hold, region, count)].
/// Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_surround_found(surround: *mut SurroundHandle) -> usize {
    let handle = unsafe { &mut *surround };
    let out = &mut handle.numbers;
    out.clear();
    let Some(found) = handle.surround.found.as_ref() else { return 0 };
    out.extend_from_slice(&[found.held as u8 as f64, found.area.len() as f64, found.round.len() as f64]);
    for (region, index) in &found.area {
        let node = handle.surround.node(*region, *index);
        out.extend_from_slice(&[*region as f64, *index as f64, node.hold as f64]);
        match &node.members {
            None => out.push(-1.0),
            Some(members) => {
                out.push(members.len() as f64);
                out.extend(members.iter().map(|at| *at as f64));
            }
        }
    }
    for (_, hold, region, count) in &found.round {
        out.extend_from_slice(&[*hold as f64, *region as f64, *count as f64]);
    }
    out.len()
}

/// The piece of a region a place is in (taking.js nodeAt): its index, or -1.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_surround_node_at(surround: *mut SurroundHandle, session: *mut Session, region: u32, lng: f64, lat: f64) -> i32 {
    let (session, world) = parts!(session);
    unsafe { &mut *surround }.surround.node_at(&mut session.ground, world, region as u16, lng, lat)
}

// ---- the lines formations make (lines.rs) --------------------------------------------------------------------------

fn places_of(numbers: &[f64]) -> Vec<lines::Place> {
    numbers.chunks_exact(5).map(|each| lines::Place { lng: each[0], lat: each[1], at: each[2], owner: each[3] as u32, region: each[4] as i32 }).collect()
}

/// The day's lines among the formations standing in one (lines.js drawLines), on the run's measure: `numbers` [reach,
/// count, then each (lng, lat, at, owner, region)]; who may be linked the rules' together rows; what stands near one
/// filed by squares, or by region where the map is measured its own way. fc_taking_numbers is [links, then each (a, b,
/// km, the middle's lng and lat, regions near it, then those regions)]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_draw_lines(taking: *mut Taking, rules: *mut Rules, session: *mut Session, numbers: *const f64, length: usize) -> usize {
    let (_, world) = parts!(session);
    let taking = unsafe { &mut *taking };
    let rules = unsafe { &*rules };
    let numbers = unsafe { list(numbers, length) };
    let reach = numbers[0];
    let places = places_of(&numbers[2..2 + numbers[1] as usize * 5]);
    let near = if taking.measure.metric.is_some() { lines::Near::Regions } else { lines::Near::Squares };
    let links = lines::links_among(&places, |one, other| rules.together(one, other), reach, &taking.measure, near, Some(&mut world.places));
    let out = &mut taking.numbers;
    out.clear();
    out.push(links.len() as f64);
    let mut regions = Vec::new();
    for link in &links {
        // (And the regions it passes near kept with it: how near the enemy's lines are, taking.rs enemy_near_shape.)
        world.places.regions_near(link.mid[0], link.mid[1], link.km / 2.0 + reach / 4.0, &mut regions);
        out.extend_from_slice(&[link.a as f64, link.b as f64, link.km, link.mid[0], link.mid[1], regions.len() as f64]);
        out.extend(regions.iter().map(|region| *region as f64));
    }
    out.len()
}

/// The links among places (lines.js linksAmong), on a measure's taking: `numbers` [reach, count, then each (lng, lat,
/// at, owner, region)], `table` whether two owners may be linked, `owners` × `owners`. fc_taking_numbers is [links,
/// then each (a, b, km, the middle's lng and lat)]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_links_among(taking: *mut Taking, table: *const u8, owners: usize, numbers: *const f64, length: usize) -> usize {
    let taking = unsafe { &mut *taking };
    let table = unsafe { list(table, owners * owners) };
    let numbers = unsafe { list(numbers, length) };
    let places = places_of(&numbers[2..2 + numbers[1] as usize * 5]);
    let linked = |one: u32, other: u32| (one as usize) < owners && (other as usize) < owners && table[one as usize * owners + other as usize] == 1;
    let links = lines::links_among(&places, linked, numbers[0], &taking.measure, lines::Near::All, None);
    let out = &mut taking.numbers;
    out.clear();
    out.push(links.len() as f64);
    for link in &links {
        out.extend_from_slice(&[link.a as f64, link.b as f64, link.km, link.mid[0], link.mid[1]]);
    }
    out.len()
}

// ---- supply (supply.rs) ----------------------------------------------------------------------------------------------

/// The map's links, as supply reads them (worlds.js linkFacts; supply.rs tell_links).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_links(world: *mut WorldHandle, numbers: *const f64, length: usize) {
    unsafe { &mut *world }.world.tell_links(unsafe { list(numbers, length) });
}

/// The era's numbers for a run's supply (supply.rs Era::of).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_era(taking: *mut Taking, numbers: *const f64) {
    let taking = unsafe { &mut *taking };
    taking.supply.era = crate::supply::Era::of(unsafe { list(numbers, 10) });
    taking.supply.told();
}

/// Of the things the run's sheet files, where each now stands and whether it is gone: room for [lng, lat, gone] each, to
/// be written in place, good until the next call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_live(taking: *mut Taking, count: usize) -> *mut f64 {
    let supply = &mut unsafe { &mut *taking }.supply;
    supply.live.clear();
    supply.live.resize(count * 3, 0.0);
    supply.told();
    supply.live.as_mut_ptr()
}

/// Where nothing is filed by place, the regions a side has the enemy about in (march.js markDanger): `told` 0 where the
/// run marks none (and every side's is let go), else an owner's row, `count` long, to be written in place.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_danger(taking: *mut Taking, told: i32, owner: u32, count: usize) -> *mut u8 {
    let supply = &mut unsafe { &mut *taking }.supply;
    supply.told();
    if told == 0 {
        supply.danger = None;
        return std::ptr::null_mut();
    }
    let rows = supply.danger.get_or_insert_with(Default::default);
    let row = rows.entry(owner).or_default();
    row.clear();
    row.resize(count, 0);
    row.as_mut_ptr()
}

/// Every side's rows of the regions it has the enemy about in let go, to be told again (a new day's).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_danger_clear(taking: *mut Taking) {
    let supply = &mut unsafe { &mut *taking }.supply;
    supply.danger = Some(Default::default());
    supply.told();
}

/// The ways troops went, as the ground keeps them (ground.rs ways_changed), told the run's supply: of each region whose
/// ways changed since it was last told (`all` 1: every region's that has any), as they now are.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_ways(taking: *mut Taking, session: *mut Session, all: i32) {
    let session = unsafe { &mut *session };
    let supply = &mut unsafe { &mut *taking }.supply;
    for (region, ways) in session.ground.ways_changed(all != 0) {
        supply.set_ways(region as usize, &ways);
    }
}

/// Whether a place is under `side`'s enemies' guns (supply.js underGuns), kept for the day by `kind`, `a` and `b`
/// (supply.rs Key::of): 1 or 0. `sheet` the run's (run.nearby), or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_guns(taking: *mut Taking, rules: *mut Rules, session: *mut Session, sheet: *mut Sheet, day: f64, side: u32, lng: f64, lat: f64, kind: i32, a: u32, b: u32) -> i32 {
    let (session, world) = parts!(session);
    let taking = unsafe { &mut *taking };
    let mut reads = crate::supply::Reads { world, ground: &mut session.ground, rules: unsafe { &*rules }, sheet: if sheet.is_null() { None } else { Some(unsafe { &mut *sheet }) }, measure: &taking.measure };
    taking.supply.under_guns(&mut reads, day, side, lng, lat, crate::supply::Key::of(kind, a, b, lng, lat)) as i32
}

/// What `km` carried from one place to another counts as (supply.js carriedKm), each end kept as fc_supply_guns keeps it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_carried(taking: *mut Taking, rules: *mut Rules, session: *mut Session, sheet: *mut Sheet, day: f64, side: u32, km: f64, from_lng: f64, from_lat: f64, from_kind: i32, from_a: u32, from_b: u32, to_lng: f64, to_lat: f64, to_kind: i32, to_a: u32, to_b: u32) -> f64 {
    let (session, world) = parts!(session);
    let taking = unsafe { &mut *taking };
    let mut reads = crate::supply::Reads { world, ground: &mut session.ground, rules: unsafe { &*rules }, sheet: if sheet.is_null() { None } else { Some(unsafe { &mut *sheet }) }, measure: &taking.measure };
    let from = ([from_lng, from_lat], crate::supply::Key::of(from_kind, from_a, from_b, from_lng, from_lat));
    let to = ([to_lng, to_lat], crate::supply::Key::of(to_kind, to_a, to_b, to_lng, to_lat));
    taking.supply.carried_km(&mut reads, day, side, from, to, km)
}

/// The morning's supply of each formation asked of (supply.js feedOf): `asked` [region, lng, lat, owner] each, on its owner's net. Its
/// feed at fc_supply_feeds, and 1 where it came by sea at fc_supply_seas.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_feed(taking: *mut Taking, rules: *mut Rules, session: *mut Session, sheet: *mut Sheet, day: f64, asked: *const f64, length: usize) {
    let (session, world) = parts!(session);
    let taking = unsafe { &mut *taking };
    let mut reads = crate::supply::Reads { world, ground: &mut session.ground, rules: unsafe { &*rules }, sheet: if sheet.is_null() { None } else { Some(unsafe { &mut *sheet }) }, measure: &taking.measure };
    taking.supply.feed(&mut reads, day, unsafe { list(asked, length) });
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_feeds(taking: *mut Taking) -> *const f64 {
    unsafe { &*taking }.supply.feeds.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_supply_seas(taking: *mut Taking) -> *const u8 {
    unsafe { &*taking }.supply.seas.as_ptr()
}

// ---- the supply nets (nets.rs) ---------------------------------------------------------------------------------------

/// Each region's coast and size (worlds.js coastFacts; nets.rs Coast::read): [lng, lat, coastKm, spanKm, landing lng,
/// landing lat] each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_world_coasts(world: *mut WorldHandle, numbers: *const f64, length: usize) {
    unsafe { &mut *world }.world.coasts = crate::nets::Coast::read(unsafe { list(numbers, length) });
}

/// A run's nets (or a taking's of its own measure, the war room's), read with what they read: the run's ground (`session`)
/// and the roads under `side`'s enemies' guns where `guns`, or, where `session` is null, the holders of the borders'
/// places as told (fc_nets_told) on the map `world`.
#[allow(clippy::too_many_arguments)]
unsafe fn with_nets<R>(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, session: *mut Session, sheet: *mut Sheet, day: f64, side: u32, guns: bool, run: impl FnOnce(&mut crate::nets::Nets, &crate::supply::Links, &[crate::nets::Coast], &crate::globe::Measure, &mut dyn crate::nets::Holds, &Rules) -> R) -> R {
    let taking = unsafe { &mut *taking };
    let rules = unsafe { &*rules };
    let mut nets = std::mem::take(&mut taking.supply.nets);
    let result = if session.is_null() {
        let world = &unsafe { &*world }.world;
        let mut told = nets.told.take().unwrap_or_default();
        let result = run(&mut nets, &world.links, &world.coasts, &taking.measure, &mut told, rules);
        nets.told = Some(told);
        result
    } else {
        let (session, world) = parts!(session);
        // (The links and coasts taken out while the ground and the guns read the map.)
        let links = std::mem::take(&mut world.links);
        let coasts = std::mem::take(&mut world.coasts);
        let result = {
            let mut reads = crate::supply::Reads { world: &mut *world, ground: &mut session.ground, rules, sheet: if sheet.is_null() { None } else { Some(unsafe { &mut *sheet }) }, measure: &taking.measure };
            let mut holds = crate::supply::OnGround::new(&mut taking.supply, &mut reads, day, side, guns);
            run(&mut nets, &links, &coasts, &taking.measure, &mut holds, rules)
        };
        world.links = links;
        world.coasts = coasts;
        result
    };
    taking.supply.nets = nets;
    result
}

/// Room for the lines' levels (run.level), `count` long, to be written in place; read back after fc_nets_lay.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_level(taking: *mut Taking, count: usize) -> *mut f64 {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    nets.level.resize(count, 1.0);
    nets.level.as_mut_ptr()
}

/// Room for where the towns are (run.cityRegions), `count` long, to be written in place; `any` whether there are any.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_city(taking: *mut Taking, count: usize, any: i32) -> *mut u8 {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    nets.city.clear();
    nets.city.resize(count, 0);
    nets.any_city = any == 1;
    nets.city.as_mut_ptr()
}

/// Room for each region's group as an owner's number, `count` long, to be written in place (a group's net reads it).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_group(taking: *mut Taking, count: usize) -> *mut u32 {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    nets.group.clear();
    nets.group.resize(count, 0);
    nets.group.as_mut_ptr()
}

/// A net begun (nets.rs begin): fc_nets_out is [coasts, then each region whose coast it may ask, seats, then each owner
/// whose seat it asks]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_begin(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, owner: u32, is_group: i32, sea: i32) -> usize {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    let world = &unsafe { &*world }.world;
    nets.begin(&world.coasts, unsafe { &*rules }, owner, is_group == 1, sea == 1);
    nets.out.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_out(taking: *mut Taking) -> *const f64 {
    unsafe { &*taking }.supply.nets.out.as_ptr()
}

/// The net begun, made (nets.rs finish): `numbers` [coasts, then whether each is open (1) or shut, seats, then each one's
/// region (-1 none)], in fc_nets_begin's orders; `guns` 1 where the roads under the enemy's guns count dearer (the
/// run's supply told: supply.js tellSupply). fc_nets_out is [ports, asked, then each (region, 1 open or 0 shut)]. Returns
/// how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_finish(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, session: *mut Session, sheet: *mut Sheet, day: f64, owner: u32, guns: i32, numbers: *const f64, length: usize) -> usize {
    let numbers = unsafe { list(numbers, length) };
    let coasts = numbers[0] as usize;
    let open: Vec<u8> = numbers[1..1 + coasts].iter().map(|said| *said as u8).collect();
    let seats = &numbers[2 + coasts..];
    unsafe {
        with_nets(taking, world, rules, session, sheet, day, owner, guns == 1, |nets, links, coast, measure, holds, rules| {
            nets.finish(links, coast, measure, holds, rules, &open, seats);
            nets.out.len()
        })
    }
}

/// A day's laying of lines (nets.rs lay_lines) from region `start` on: the region whose holder's net is to be made
/// before it goes on, or -1 when done.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_lay(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, session: *mut Session, start: u32, railhead_km: f64, home_relink: f64) -> i32 {
    unsafe { with_nets(taking, world, rules, session, std::ptr::null_mut(), 0.0, 0, false, |nets, links, coasts, measure, holds, rules| nets.lay_lines(links, coasts, measure, holds, rules, start as usize, railhead_km, home_relink)) }
}

/// Whether a region is joined to its holder's country (nets.rs joined; taking.js joinedToCountry), its net made: 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_joined(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, session: *mut Session, holder: u32, region: u32) -> i32 {
    unsafe { with_nets(taking, world, rules, session, std::ptr::null_mut(), 0.0, 0, false, |nets, links, _coasts, _measure, holds, rules| nets.joined(links, holds, rules, holder, region) as i32) }
}

/// How far each region of an owner's net is from a source (`count` + 1 long, the sea last): none reached where it has no
/// net.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_far(taking: *mut Taking, owner: u32, count: usize) -> *const f64 {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    nets.kept.entry(owner).or_insert_with(|| crate::nets::Net { far: vec![f64::INFINITY; count + 1], ..Default::default() }).far.as_ptr()
}

/// The nets kept, for a checkpoint: fc_nets_out is [owner, how far the sea is, ports] each, by owner. Returns how many
/// numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_list(taking: *mut Taking) -> usize {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    let mut owners: Vec<u32> = nets.kept.keys().copied().collect();
    owners.sort_unstable();
    nets.out.clear();
    for owner in owners {
        let net = &nets.kept[&owner];
        nets.out.extend_from_slice(&[owner as f64, net.sea_far, net.ports as f64]);
    }
    nets.out.len()
}

/// A net's column, kept or (from a checkpoint) to be written in place: 0 far (`count` + 1, f64), 1 sea (`count` + 1),
/// 2 usable (`count`). A net not kept is made, reaching nothing.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_column(taking: *mut Taking, owner: u32, which: u32, count: usize) -> *mut u8 {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    let net = nets.kept.entry(owner).or_insert_with(|| crate::nets::Net { far: vec![f64::INFINITY; count + 1], sea: vec![0; count + 1], usable: vec![0; count], sea_far: f64::INFINITY, ports: 0 });
    match which {
        0 => net.far.as_mut_ptr() as *mut u8,
        1 => net.sea.as_mut_ptr(),
        _ => net.usable.as_mut_ptr(),
    }
}

/// A net from a checkpoint: how far the sea is, and its ports (its columns written by fc_nets_column).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_put(taking: *mut Taking, owner: u32, sea_far: f64, ports: u32) {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    if let Some(net) = nets.kept.get_mut(&owner) {
        net.sea_far = sea_far;
        net.ports = ports;
    }
}

/// A net let go (`all` 0: the owner's; 1 every one, and the holders told).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_drop(taking: *mut Taking, owner: u32, all: i32) {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    if all == 1 {
        nets.clear();
        nets.told = None;
    } else {
        nets.drop_net(owner);
    }
}

/// Whether a line was laid in full since last asked (run.networksStale): 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_stale(taking: *mut Taking) -> i32 {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    let stale = nets.stale;
    nets.stale = false;
    stale as i32
}

/// The holders of the borders' places as told, where there is no ground of the core's (the war room's morning): `has` 1
/// by region where anything has been taken of it, `entries` [link, which, region, holder] each (nets.rs Told).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_nets_told(taking: *mut Taking, count: usize, has: *const u8, entries: *const f64, length: usize) {
    let nets = &mut unsafe { &mut *taking }.supply.nets;
    nets.told = Some(crate::nets::Told::read(count, unsafe { list(has, count) }, unsafe { list(entries, length) }));
}

// ---- the sea (sea.rs) -------------------------------------------------------------------------------------------------

/// What the map tells of its sea, once (sea.rs Told::read; sealanes.js seaFacts): what was worked out of an earlier
/// telling is let go.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_tell(world: *mut WorldHandle, numbers: *const f64, length: usize) {
    let handle = unsafe { &mut *world };
    handle.world.sea = crate::sea::Sea::default();
    handle.world.sea.told = Some(crate::sea::Told::read(unsafe { list(numbers, length) }));
}

// (The sea of a map, asked on a taking's measure.)
unsafe fn with_sea<R>(world: *mut WorldHandle, taking: *mut Taking, run: impl FnOnce(&mut crate::sea::Sea, &mut crate::sea::Ask, &mut Vec<f64>) -> R) -> R {
    let handle = unsafe { &mut *world };
    let taking = unsafe { &*taking };
    let World { places, links, coasts, sea, .. } = &mut handle.world;
    let mut ask = crate::sea::Ask { places, links, coasts, measure: &taking.measure };
    run(sea, &mut ask, &mut handle.numbers)
}

/// The harbours and the open sea's own places (sealanes.js harboursOf) at fc_world_numbers: [lng, lat, region, shore,
/// off lng, off lat] each. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_harbours(world: *mut WorldHandle, taking: *mut Taking) -> usize {
    unsafe {
        with_sea(world, taking, |sea, ask, out| {
            sea.harbours(ask);
            out.clear();
            for node in &sea.nodes {
                out.extend_from_slice(&[node.lng, node.lat, node.region as f64, node.shore, node.off[0], node.off[1]]);
            }
            out.len()
        })
    }
}

/// Whether the course between two places is over water all the way (waters.js clearWater): 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_clear(world: *mut WorldHandle, taking: *mut Taking, a_lng: f64, a_lat: f64, b_lng: f64, b_lat: f64) -> i32 {
    unsafe { with_sea(world, taking, |sea, ask, _| sea.clear_water(ask, [a_lng, a_lat], [b_lng, b_lat]) as i32) }
}

/// Whether a place lies on water a fleet may lie on (sealanes.js atOpenSea): 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_open_at(world: *mut WorldHandle, taking: *mut Taking, lng: f64, lat: f64) -> i32 {
    unsafe { with_sea(world, taking, |sea, ask, _| sea.at_open_sea(ask, lng, lat) as i32) }
}

/// The place a little out to sea from a coast place of a region (sealanes.js offshoreOf) at fc_world_numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_offshore(world: *mut WorldHandle, taking: *mut Taking, lng: f64, lat: f64, region: i32, km: f64) -> usize {
    unsafe {
        with_sea(world, taking, |_, ask, out| {
            let place = crate::sea::Sea::offshore_of(ask, lng, lat, region, km);
            out.clear();
            out.extend_from_slice(&place);
            2
        })
    }
}

/// The water a harbour or place of the open sea lies on (`at` its index; sealanes.js waterOf), or a place at sea
/// (`at` -2; waterAt): -1 none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_water(world: *mut WorldHandle, taking: *mut Taking, at: i32, lng: f64, lat: f64) -> i32 {
    unsafe { with_sea(world, taking, |sea, ask, _| if at == -2 { sea.water_at(ask, lng, lat) } else { sea.water_of(ask, at as i64) }) }
}

/// The place of a water nearest a place within `km` (sealanes.js waterNear) at fc_world_numbers: 2 numbers, or 0 for
/// none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_water_near(world: *mut WorldHandle, taking: *mut Taking, lng: f64, lat: f64, water: i32, km: f64) -> usize {
    unsafe {
        with_sea(world, taking, |sea, ask, out| {
            out.clear();
            if let Some(place) = sea.water_near(ask, [lng, lat], water, km) {
                out.extend_from_slice(&place);
            }
            out.len()
        })
    }
}

/// The course between two places at sea (sealanes.js seaCourse) at fc_world_numbers, [lng, lat] each: -1 where no
/// water joins them.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_course(world: *mut WorldHandle, taking: *mut Taking, from_lng: f64, from_lat: f64, to_lng: f64, to_lat: f64) -> i32 {
    unsafe {
        with_sea(world, taking, |sea, ask, out| {
            out.clear();
            match sea.sea_course(ask, [from_lng, from_lat], [to_lng, to_lat]) {
                None => -1,
                Some(points) => {
                    for point in points {
                        out.extend_from_slice(&point);
                    }
                    out.len() as i32
                }
            }
        })
    }
}

/// The way by sea from one region's coast to another's (sealanes.js seaWay) at fc_world_numbers: [km, then each point's
/// lng, lat]; -1 where no water joins them. `given` 1 near, plus 2 toward, plus 4 from a water, plus 8 to one.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_way(world: *mut WorldHandle, taking: *mut Taking, from: i32, to: i32, given: u32, near_lng: f64, near_lat: f64, toward_lng: f64, toward_lat: f64, from_water: i32, to_water: i32) -> i32 {
    let near = (given & 1 == 1).then_some([near_lng, near_lat]);
    let toward = (given & 2 == 2).then_some([toward_lng, toward_lat]);
    let from_water = (given & 4 == 4).then_some(from_water);
    let to_water = (given & 8 == 8).then_some(to_water);
    unsafe {
        with_sea(world, taking, |sea, ask, out| {
            out.clear();
            match sea.sea_way(ask, from, to, near, toward, from_water, to_water) {
                None => -1,
                Some(way) => {
                    out.push(way.km);
                    for point in way.points {
                        out.extend_from_slice(&point);
                    }
                    out.len() as i32
                }
            }
        })
    }
}

/// The harbour nearest a place: as the crow flies (`open` 0, sealanes.js harbourNearest) or the nearest it has open
/// water to (`open` 1, nearestHarbour), of the regions `table` says yes to (by region; null every region): its index,
/// or -1.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_harbour(world: *mut WorldHandle, taking: *mut Taking, open: i32, lng: f64, lat: f64, table: *const u8, length: usize) -> i32 {
    let wanted = if table.is_null() { None } else { Some(unsafe { list(table, length) }) };
    unsafe { with_sea(world, taking, |sea, ask, _| (if open == 1 { sea.nearest_harbour(ask, lng, lat, wanted) } else { sea.harbour_nearest(ask, lng, lat, wanted) }) as i32) }
}

/// Whether a harbour sees the open sea (sealanes.js seesOpenSea): 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_sees(world: *mut WorldHandle, taking: *mut Taking, at: u32) -> i32 {
    unsafe { with_sea(world, taking, |sea, ask, _| sea.sees_open_sea(ask, at) as i32) }
}

/// The lanes worked out so far, in the order they were (sealanes.js `sea.lanes`) at fc_world_numbers: [from, lanes, then
/// each (to, km)] each. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_lanes(world: *mut WorldHandle) -> usize {
    let handle = unsafe { &mut *world };
    let sea = &handle.world.sea;
    let out = &mut handle.numbers;
    out.clear();
    for from in &sea.lanes_order {
        let lanes = &sea.lanes[from];
        out.push(*from as f64);
        out.push(lanes.len() as f64);
        for (to, km) in lanes {
            out.push(*to as f64);
            out.push(*km);
        }
    }
    out.len()
}

/// The shoreline's sizes (waters.js shorelineOf): [stretches, shores, rays, corners, legs] at fc_world_numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_shore(world: *mut WorldHandle, taking: *mut Taking) -> usize {
    unsafe {
        with_sea(world, taking, |sea, ask, out| {
            let sizes = sea.shore_sizes(ask);
            out.clear();
            out.extend(sizes.iter().map(|size| *size as f64));
            out.len()
        })
    }
}

// ---- the rule pockets fall by (pocket.rs) ----------------------------------------------------------------------------

/// What the rule reads of the evening (pocket.rs Pockets::tell): its numbers, and those conquering in the run's store.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_pocket_tell(taking: *mut Taking, forces: *mut Forces, numbers: *const f64, length: usize) {
    unsafe { &mut *taking }.pocket.tell(unsafe { list(numbers, length) }, unsafe { &*forces });
}

/// What a side holds in all, in square kilometres, as the ground has it (pocket.rs land_of; taking.js landOf).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_pocket_land(taking: *mut Taking, rules: *mut Rules, session: *mut Session, side: u32) -> f64 {
    let (session, world) = parts!(session);
    unsafe { &mut *taking }.pocket.land_of(&mut session.ground, world, unsafe { &*rules }, side)
}

/// Whoever ground shut in falls to (pocket.rs falls_as, falls_to; taking.js fallsAs, fallsTo): 0 where it does not
/// fall. `numbers` [seat (-1 none asked: fallsAs alone; 0 no capital town; 1 one), capital lng, lat, region, cells, net,
/// side, by, middle lng, lat, span, rounds, then each (owner, count, 1 took today), regions, then each region, then what
/// it was closed round as within_of reads it].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_pocket_falls(taking: *mut Taking, rules: *mut Rules, session: *mut Session, forces: *mut Forces, numbers: *const f64, length: usize) -> u32 {
    let (session, world) = parts!(session);
    let taking = unsafe { &mut *taking };
    let all = unsafe { list(numbers, length) };
    let seat = (all[0] >= 0.0).then(|| crate::pocket::Seat { capital: (all[0] == 1.0).then_some(([all[1], all[2]], all[3] as i32)), cells: all[4], net: all[5] });
    let n = &all[6..];
    let rounds = n[5] as usize;
    let round: Vec<(u32, f64, bool)> = n[6..6 + rounds * 3].chunks_exact(3).map(|each| (each[0] as u32, each[1], each[2] == 1.0)).collect();
    let mut at = 6 + rounds * 3;
    let count = n[at] as usize;
    at += 1;
    let regions: Vec<u32> = n[at..at + count].iter().map(|region| *region as u32).collect();
    at += count;
    let Some(within) = within_of(&n[at..]) else { return 0 };
    let found = crate::pocket::Found { side: n[0] as u32, round: &round, regions: &regions, middle: [n[2], n[3]], span: n[4], within: &within, by: n[1] as u32 };
    match seat {
        Some(seat) => taking.pocket.falls_to(unsafe { &*forces }, &mut session.ground, world, unsafe { &*rules }, &taking.measure, &found, &seat),
        None => taking.pocket.falls_as(unsafe { &*forces }, &mut session.ground, world, unsafe { &*rules }, &taking.measure, &found),
    }
}

/// The places of a region where a pocket falls (pocket.rs places_in; taking.js fall): `numbers` what it was closed round
/// as within_of reads it. Their indexes at fc_taking_numbers; returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_pocket_places(taking: *mut Taking, rules: *mut Rules, session: *mut Session, side: u32, to: u32, region: u32, numbers: *const f64, length: usize) -> usize {
    let (session, world) = parts!(session);
    let taking = unsafe { &mut *taking };
    let Some(within) = within_of(unsafe { list(numbers, length) }) else { return 0 };
    let places = taking.pocket.places_in(&mut session.ground, world, unsafe { &*rules }, side, to, region as usize, &within);
    taking.numbers.clear();
    taking.numbers.extend(places.iter().map(|at| *at as f64));
    taking.numbers.len()
}

// ---- the commander's reading of its war (planner.rs) ---------------------------------------------------------------

/// A look at a war (planner.rs read; staff.js readWar, planner.js standingOf, situationOf, detailOf): `numbers` what it
/// is told, as planner.rs Told::read reads them; the run's store, rules and ground. What it asked for, or what it stopped
/// for, at fc_taking_numbers (planner.rs read says how); returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_plan_read(taking: *mut Taking, rules: *mut Rules, session: *mut Session, forces: *mut Forces, numbers: *const f64, length: usize) -> usize {
    let (session, world) = parts!(session);
    let taking = unsafe { &mut *taking };
    let rules = unsafe { &*rules };
    let told = crate::planner::Told::read(unsafe { list(numbers, length) }, world.regions.facts.len(), rules.owners);
    let mut reads = crate::planner::Reads { forces: unsafe { &*forces }, ground: &mut session.ground, world, rules, measure: &taking.measure, told: &told };
    crate::planner::read(&mut reads, &mut taking.numbers);
    taking.numbers.len()
}

/// The line a region's border with the enemy is held on (planner.rs border_line; staff.js borderLine), on a taking's
/// measure and a map: `enemy` 1 for each of the region's links, in order, whose region across is the enemy's. At
/// fc_taking_numbers [km, points, then each lng, lat], or nothing where it has no such border; returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_border_line(taking: *mut Taking, world: *mut WorldHandle, region: u32, enemy: *const u8, length: usize, take_km: f64, path_points_most: f64) -> usize {
    let taking = unsafe { &mut *taking };
    let world = &unsafe { &*world }.world;
    let flags = unsafe { list(enemy, length) };
    let links = &world.links.of_region[region as usize];
    let enemys = |other: usize| links.iter().zip(flags).any(|(link, flag)| *flag == 1 && world.links.across(*link as usize, region) as usize == other);
    taking.numbers.clear();
    if let Some((path, km)) = crate::planner::border_line(world, &taking.measure, region as usize, &enemys, take_km, path_points_most) {
        taking.numbers.push(km);
        taking.numbers.push(path.len() as f64);
        for place in path {
            taking.numbers.extend_from_slice(&place);
        }
    }
    taking.numbers.len()
}

/// What a commander has learnt (planner.rs Policy; plannerPolicy.js), as planner.rs Policy::read reads it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_policy_new(numbers: *const f64, length: usize) -> *mut crate::planner::Policy {
    Box::into_raw(Box::new(crate::planner::Policy::read(unsafe { list(numbers, length) })))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_policy_free(policy: *mut crate::planner::Policy) {
    if !policy.is_null() {
        drop(unsafe { Box::from_raw(policy) });
    }
}

/// Each plan's worth for a reading (planner.rs Policy::worth; planner.js worthOf): `x` the summary (its first
/// `features`) and the detail; `out` room for one a plan. Returns how many plans.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_policy_worth(policy: *mut crate::planner::Policy, x: *const f64, length: usize, features: usize, out: *mut f64) -> usize {
    let policy = unsafe { &*policy };
    let worth = policy.worth(unsafe { list(x, length) }, features);
    unsafe { list_mut(out, worth.len()) }.copy_from_slice(&worth);
    worth.len()
}

// ---- no two formations on one place (apart.rs) ----------------------------------------------------------------------

/// Things kept apart (apart.rs keep_apart; separation.js keepApart), on a taking's measure and a map: `things` as
/// apart.rs things_of reads them, `steps` the spacings, widest first; `session` the run's ground and `rules` its rules
/// (or null, where no thing asks of them), `table` who holds each region (by region, for a world's formations as a game
/// first has them). fc_taking_numbers is [moved, then each (its place in the list, lng, lat, region)]. Returns how many
/// numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_keep_apart(taking: *mut Taking, world: *mut WorldHandle, session: *mut Session, rules: *mut Rules, table: *const u32, table_length: usize, things: *const f64, length: usize, apart_km: f64, steps: *const f64, steps_length: usize) -> usize {
    let taking = unsafe { &mut *taking };
    let world = &mut unsafe { &mut *world }.world;
    let ground = if session.is_null() { None } else { Some(&mut unsafe { &mut *session }.ground) };
    let mut reads = crate::apart::Reads { world, ground, rules: if rules.is_null() { None } else { Some(unsafe { &*rules }) }, table: unsafe { list(table, table_length) }, measure: &taking.measure };
    let things = crate::apart::things_of(unsafe { list(things, length) });
    let metric = taking.metric.as_ref().map(|(kx, m, step)| (kx.as_slice(), m.as_slice(), *step));
    let moved = crate::apart::keep_apart(&mut reads, metric, &things, apart_km, unsafe { list(steps, steps_length) });
    let out = &mut taking.numbers;
    out.clear();
    out.push(moved.len() as f64);
    for (at, place, region) in moved {
        out.extend_from_slice(&[at as f64, place[0], place[1], region as f64]);
    }
    out.len()
}

/// The run's formations kept apart (separation.js keepRunApart), as the run's store holds them (`forces`: where each
/// stands, whose it is): `rows` their places in the run's list in the order they are kept apart, `bits` each one's (1
/// falling back, 2 trespassing); at sea only at sea, ashore as apart.rs Kind::Ashore. Those moved are moved in the store.
/// fc_taking_numbers is [moved, then each (its place in the run's list, lng, lat, region)]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_keep_run_apart(taking: *mut Taking, world: *mut WorldHandle, session: *mut Session, rules: *mut Rules, forces: *mut Forces, rows: *const u32, bits: *const u8, count: usize, apart_km: f64, steps: *const f64, steps_length: usize) -> usize {
    let taking = unsafe { &mut *taking };
    let world = &mut unsafe { &mut *world }.world;
    let forces = unsafe { &mut *forces };
    let rules = unsafe { &*rules };
    let (rows, bits) = unsafe { (list(rows, count), list(bits, count)) };
    let things: Vec<crate::apart::Thing> = rows
        .iter()
        .zip(bits)
        .map(|(&row, &bits)| {
            let at = row as usize;
            let region = forces.region[at];
            let kind = if region < 0 { crate::apart::Kind::Sea } else { crate::apart::Kind::Ashore { region, owner: forces.owner[at], back: bits & 1 != 0, trespass: bits & 2 != 0 } };
            crate::apart::Thing { at: [forces.lng[at], forces.lat[at]], kind }
        })
        .collect();
    let mut reads = crate::apart::Reads { world, ground: Some(&mut unsafe { &mut *session }.ground), rules: Some(rules), table: &[], measure: &taking.measure };
    let metric = taking.metric.as_ref().map(|(kx, m, step)| (kx.as_slice(), m.as_slice(), *step));
    let moved = crate::apart::keep_apart(&mut reads, metric, &things, apart_km, unsafe { list(steps, steps_length) });
    let out = &mut taking.numbers;
    out.clear();
    out.push(moved.len() as f64);
    for (at, place, region) in moved {
        let row = rows[at as usize] as usize;
        forces.lng[row] = place[0];
        forces.lat[row] = place[1];
        forces.region[row] = region;
        out.extend_from_slice(&[row as f64, place[0], place[1], region as f64]);
    }
    out.len()
}

/// Where each move ends, held apart (apart.rs stand_apart; tasks.js standApart), on the run's taking, map, ground and
/// rules: `endings` [end lng, lat, kept (1 or 0), kept lng, lat, owner, falling back, trespassing] each; `others` [lng,
/// lat, passed over] each, near a place by `sheet` (the run's, or null) or else by region (`by_offsets`, `by_list`);
/// `numbers` [spacing, apart, least, tries]. fc_taking_numbers is each ending's (0 its end, 1 the place kept, 2 a place
/// found; lng, lat). Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_stand_apart(taking: *mut Taking, session: *mut Session, rules: *mut Rules, sheet: *mut Sheet, endings: *const f64, endings_length: usize, others: *const f64, others_length: usize, by_offsets: *const i32, offsets_length: usize, by_list: *const i32, list_length: usize, numbers: *const f64) -> usize {
    let taking = unsafe { &mut *taking };
    let (session, world) = parts!(session);
    let rules = unsafe { &*rules };
    let numbers = unsafe { list(numbers, 4) };
    let mut reads = crate::apart::Reads { world, ground: Some(&mut session.ground), rules: Some(rules), table: &rules.land, measure: &taking.measure };
    let mut near = crate::apart::Near { sheet: if sheet.is_null() { None } else { Some(unsafe { &mut *sheet }) }, others: unsafe { list(others, others_length) }, by_offsets: unsafe { list(by_offsets, offsets_length) }, by_list: unsafe { list(by_list, list_length) }, reach: numbers[1] };
    let endings: Vec<crate::apart::Ending> = unsafe { list(endings, endings_length) }
        .chunks_exact(8)
        .map(|each| crate::apart::Ending { end: [each[0], each[1]], kept: if each[2] == 1.0 { Some([each[3], each[4]]) } else { None }, owner: each[5] as u32, back: each[6] == 1.0, trespass: each[7] == 1.0 })
        .collect();
    let placed = crate::apart::stand_apart(&mut reads, &mut near, &endings, numbers[0], numbers[1], numbers[2], numbers[3] as usize);
    let out = &mut taking.numbers;
    out.clear();
    for (code, at) in placed {
        out.extend_from_slice(&[code as f64, at[0], at[1]]);
    }
    out.len()
}

// ---- the way overland (route.rs) ------------------------------------------------------------------------------------

/// What each region's ground makes of a kilometre marched (route.rs; march.js): room for one a region, to be written in
/// place, good until the next call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_taking_weights(taking: *mut Taking, count: usize) -> *mut f64 {
    let weights = &mut unsafe { &mut *taking }.weights;
    weights.clear();
    weights.resize(count, 1.0);
    weights.as_mut_ptr()
}

/// The way overland from one place to another (route.rs find_route; atlas.js findRoute), on a taking's measure and a
/// map: `numbers` [from lng, lat, its region (or -1), to lng, lat, its region (or -1), what it may go into (0 all, 1
/// `table`, 2 where an owner may stand, 3 where an owner's side holds the region and the region given), owner, falling
/// back, trespassing, that region, straits (1 or 0), weighed (1 by the taking's weights, else 0), kept (1: a route kept
/// with the map where its search's answers are today's, route.rs route_kept)]. fc_taking_numbers is [found (1 or 0), km,
/// points, then each point's lng and lat, then each leg's region]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_find_route(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, numbers: *const f64, table: *const u8, table_length: usize) -> usize {
    use crate::route::{Ask, Enter};
    let taking = unsafe { &mut *taking };
    let world = &mut unsafe { &mut *world }.world;
    let n = unsafe { list(numbers, 14) };
    let rules = if rules.is_null() { None } else { Some(unsafe { &*rules }) };
    let enter = match n[6] as i32 {
        1 => Enter::Table(unsafe { list(table, table_length) }),
        2 => Enter::Stands(n[7] as u32, n[8] == 1.0, n[9] == 1.0),
        3 => Enter::Together(n[7] as u32, n[10] as i32),
        _ => Enter::All,
    };
    let weights = if n[12] == 1.0 { Some(taking.weights.as_slice()) } else { None };
    let mut ask = Ask::new(world, rules, enter, weights, n[11] == 1.0, &taking.measure);
    let (from, to) = ([n[0], n[1]], [n[3], n[4]]);
    let route = if n[13] == 1.0 { crate::route::route_kept(&mut ask, from, n[2] as i32, to, n[5] as i32) } else { crate::route::find_route(&mut ask, from, n[2] as i32, to, n[5] as i32) };
    let out = &mut taking.numbers;
    out.clear();
    match route {
        None => out.extend_from_slice(&[0.0, 0.0, 0.0]),
        Some(route) => {
            out.extend_from_slice(&[1.0, route.km, route.points.len() as f64]);
            for point in &route.points {
                out.extend_from_slice(point);
            }
            out.extend(route.regions.iter().map(|region| *region as f64));
        }
    }
    out.len()
}

/// Whether a place lies in one given region (places.rs in_region; atlas.js inRegion): 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_in_region(world: *mut WorldHandle, region: i32, lng: f64, lat: f64) -> i32 {
    (region >= 0 && unsafe { &mut *world }.world.places.in_region(region as usize, lng, lat)) as i32
}

/// Whether the straight way between two places of a region keeps to it (route.rs; atlas.js staysInside), on a taking's
/// measure: 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_stays_inside(taking: *mut Taking, world: *mut WorldHandle, region: i32, a_lng: f64, a_lat: f64, b_lng: f64, b_lat: f64) -> i32 {
    let measure = &unsafe { &*taking }.measure;
    (unsafe { &mut *world }.world.stays_inside(measure, if region < 0 { usize::MAX } else { region as usize }, [a_lng, a_lat], [b_lng, b_lat])) as i32
}

// ---- a day's marching (march.rs) -------------------------------------------------------------------------------------

/// Room for the map's regions as the march reads them (march.rs March size). The formations are the run's store's.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_size(taking: *mut Taking, regions: usize) {
    unsafe { &mut *taking }.march.size(regions);
}

/// A column to be written in place: 5 the ground's pace by region, 6 the day's sky by region, 7 the rail's level by
/// region (f64 each).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_column(taking: *mut Taking, which: u32) -> *mut u8 {
    let march = &mut unsafe { &mut *taking }.march;
    match which {
        5 => march.pace.as_mut_ptr() as *mut u8,
        6 => march.sky.as_mut_ptr() as *mut u8,
        _ => march.level.as_mut_ptr() as *mut u8,
    }
}

/// Each side's regions the enemy is about in, marked in the core (march.rs mark_danger) of the formations in the run's
/// store (region, owner and flags, as the run filed them); kept for the day's march. Returns how many owners' rows
/// there are (fc_march_marked gives each).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_mark_danger(taking: *mut Taking, rules: *mut Rules, session: *mut Session, forces: *mut Forces, regions: usize) -> usize {
    let (_, world) = parts!(session);
    let march = &mut unsafe { &mut *taking }.march;
    march.mark_danger(unsafe { &*forces }, world, unsafe { &*rules }, regions);
    march.danger.len()
}

/// An owner's marks as the core made them: null where it has none (fc_march_mark_danger), else `regions` long.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_marked(taking: *mut Taking, owner: u32) -> *const u8 {
    let march = &unsafe { &*taking }.march;
    match march.danger.get(owner as usize) {
        Some(row) if !row.is_empty() => row.as_ptr(),
        _ => std::ptr::null(),
    }
}

/// The fortified lines (march.rs set_works).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_works(taking: *mut Taking, numbers: *const f64, length: usize) {
    unsafe { &mut *taking }.march.set_works(unsafe { list(numbers, length) });
}

/// The march's reading of the run, borrowed for a call.
macro_rules! march_reads {
    ($taking:expr, $rules:expr, $session:expr, $sheet:expr) => {{
        let (session, world) = parts!($session);
        let Taking { march, measure, seed, ids, link_a, link_b, link_offsets, link_regions, links_drawn, by_offsets, by_list, weights, .. } = unsafe { &mut *$taking };
        let reads = crate::march::Reads {
            world,
            ground: &mut session.ground,
            rules: unsafe { &*$rules },
            sheet: if $sheet.is_null() { None } else { Some(unsafe { &mut *$sheet }) },
            measure,
            seed,
            ids,
            link_a,
            link_b,
            link_offsets,
            link_regions,
            weights,
            links_drawn: *links_drawn,
            by_offsets,
            by_list,
        };
        (march, reads)
    }};
}

/// The day's marching begun (march.rs March begin, go): `header` [CONTACT_KM, WARY_KM, ARRIVED_KM, RAIL_KM,
/// UNOPPOSED_PACE, ICE_SPEED, FORCED_PACE, the merchant shipping's km, STRETCH_KM, day], `numbers` the orders. 1 where it
/// stopped for the door (fc_march_out says what), 0 where it is done (fc_march_out is each order's result); what it
/// said on the way is fc_march_events. The formations are the run's store's (`forces`: where each stands, whose it is,
/// whether it is gone or broken), lent to the march for the call: it moves them there.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_begin(taking: *mut Taking, rules: *mut Rules, session: *mut Session, sheet: *mut Sheet, forces: *mut Forces, header: *const f64, numbers: *const f64, length: usize) -> i32 {
    let forces = unsafe { &mut *forces };
    let (march, mut reads) = march_reads!(taking, rules, session, sheet);
    march.lend(forces);
    march.begin(unsafe { list(header, 10) }, unsafe { list(numbers, length) }, &reads);
    let stopped = march.go(&mut reads) as i32;
    march.lend(forces);
    stopped
}

/// The door's answer to what the march stopped for, and on (march.rs March answer, go).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_go_on(taking: *mut Taking, rules: *mut Rules, session: *mut Session, sheet: *mut Sheet, forces: *mut Forces, answer: *const f64, length: usize) -> i32 {
    let forces = unsafe { &mut *forces };
    let (march, mut reads) = march_reads!(taking, rules, session, sheet);
    march.lend(forces);
    march.answer(unsafe { list(answer, length) });
    let stopped = march.go(&mut reads) as i32;
    march.lend(forces);
    stopped
}

/// Today's crossings of frozen water (run.iceToday): `told` 0 where the run has no ice; else [water, a, b, from lng, from
/// lat, to lng, to lat, km] each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_ice(taking: *mut Taking, told: i32, numbers: *const f64, length: usize) {
    let march = &mut unsafe { &mut *taking }.march;
    march.ice = if told == 0 {
        None
    } else {
        Some(unsafe { list(numbers, length) }.chunks_exact(8).map(|n| crate::march::Ice { water: n[0] as i32, a: n[1] as i32, b: n[2] as i32, from: [n[3], n[4]], to: [n[5], n[6]], km: n[7] }).collect())
    };
}

/// The ways planned today (march.rs `planned`): how many numbers, at fc_march_planned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_planned_length(taking: *mut Taking) -> usize {
    unsafe { &*taking }.march.planned.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_planned(taking: *mut Taking) -> *const f64 {
    unsafe { &*taking }.march.planned.as_ptr()
}

/// Where a formation at sea with nowhere to go makes for (march.js homePort): of the harbours of its own side's (the
/// rules' together row of `owner` with each region's holder), the nearest it has open water to, a little in from the
/// quay: at fc_world_numbers, 2 numbers, or 0 for none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_sea_home_port(world: *mut WorldHandle, taking: *mut Taking, rules: *mut Rules, owner: u32, lng: f64, lat: f64) -> usize {
    let rules = unsafe { &*rules };
    unsafe {
        with_sea(world, taking, |sea, ask, out| {
            out.clear();
            let table: Vec<u8> = rules.holder.iter().map(|holder| (*holder != 0 && rules.together(owner, *holder)) as u8).collect();
            let at = sea.nearest_harbour(ask, lng, lat, Some(&table));
            if at < 0 {
                return 0;
            }
            let port = sea.nodes[at as usize];
            let inside = ask.coasts[port.region as usize].at;
            out.extend_from_slice(&globe::point_between(port.lng, port.lat, inside[0], inside[1], 0.1, ask.measure));
            2
        })
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_out(taking: *mut Taking) -> *const f64 {
    unsafe { &*taking }.march.out.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_out_length(taking: *mut Taking) -> usize {
    unsafe { &*taking }.march.out.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_events(taking: *mut Taking) -> *const f64 {
    unsafe { &*taking }.march.events.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_events_length(taking: *mut Taking) -> usize {
    unsafe { &*taking }.march.events.len()
}

/// A formation's pace in a region today (march.rs pace_in; march.js paceIn): `numbers` [the era's nine (as
/// fc_march_begin's header), owner, lng, lat, its region, the region, march, advance, speed, stride, forced, stock, stock
/// factor, legs, air legs, driven, drive's pace, falling back, the region's ground pace, sky, level, marked].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_pace(rules: *mut Rules, session: *mut Session, numbers: *const f64) -> f64 {
    let (session, _) = parts!(session);
    let n = unsafe { list(numbers, 30) };
    let era = crate::march::Era::of(n);
    let fig = crate::march::Figures { march: n[14], advance: n[15], speed: n[16], stride: n[17], forced: n[18] == 1.0, stock: n[19], stock_factor: n[20], legs: n[21], air_legs: n[22], driven: n[23] == 1.0, drive: n[24], back: n[25] == 1.0 };
    let here = crate::march::Here { ground: n[26], weather: n[27], level: n[28], danger: n[29] == 1.0 };
    crate::march::pace_in(&era, unsafe { &*rules }, &mut session.ground, n[9] as u32, &fig, [n[10], n[11]], n[12] as i32, n[13] as i32, -1.0, None, &here)
}

/// Whether the enemy of `owner` stands in contact with a place (march.rs in_contact; march.js inContactAt), of those
/// near it: `candidates` [lng, lat, away (gone or broken), owner] each. 1 or 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_march_contact(taking: *mut Taking, rules: *mut Rules, owner: u32, lng: f64, lat: f64, reach: f64, candidates: *const f64, count: usize) -> i32 {
    let measure = &unsafe { &*taking }.measure;
    let list = unsafe { list(candidates, count * 4) };
    let each = list.chunks_exact(4).map(|c| (c[0], c[1], c[2] == 1.0, c[3] as u32));
    crate::march::in_contact(unsafe { &*rules }, measure, owner, lng, lat, reach, each) as i32
}

// ---- the evening's reading of the regions with ground taken in them (settle.rs) -------------------------------------

/// The reading begun (settle.rs Settle begin) and gone on with until a region has something to be done: 1, and
/// fc_settle_out says what; 0 where every region is read.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_settle_begin(taking: *mut Taking, rules: *mut Rules, session: *mut Session, numbers: *const f64, length: usize) -> i32 {
    let (session, _) = parts!(session);
    let settle = &mut unsafe { &mut *taking }.settle;
    settle.begin(unsafe { list(numbers, length) });
    settle.go_on(unsafe { &*rules }, &session.ground) as i32
}

/// What was asked done, and on from the next region.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_settle_go_on(taking: *mut Taking, rules: *mut Rules, session: *mut Session) -> i32 {
    let (session, _) = parts!(session);
    unsafe { &mut *taking }.settle.go_on(unsafe { &*rules }, &session.ground) as i32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_settle_out(taking: *mut Taking) -> *const f64 {
    unsafe { &*taking }.settle.out.as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_settle_out_length(taking: *mut Taking) -> usize {
    unsafe { &*taking }.settle.out.len()
}

// ---- a day's fighting (fight.rs) ------------------------------------------------------------------------------------

/// Room for the run's formations and the map's regions as the fight reads them (where each stands, whose it is, its
/// strength and its id's number are the run's store's, lent for each call: fight.rs lend).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fight_size(taking: *mut Taking, count: usize, regions: usize) {
    unsafe { &mut *taking }.fight.size(count, regions);
}

/// A column to be written in place: 3 attack, 4 defence, 5 ready, 6 works, 7 ground, 8 front
/// x, 9 front y, 10 the day it last faced (f64 each), 14 flags (u8), 15
/// the sky's attack by region (f64); for the ground given, 16 give flags (u16), 17 moved, 18 advance, 19 speed (f64).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fight_column(taking: *mut Taking, which: u32) -> *mut u8 {
    let fight = &mut unsafe { &mut *taking }.fight;
    match which {
        3 => fight.attack.as_mut_ptr() as *mut u8,
        4 => fight.defence.as_mut_ptr() as *mut u8,
        5 => fight.ready.as_mut_ptr() as *mut u8,
        6 => fight.works.as_mut_ptr() as *mut u8,
        7 => fight.ground.as_mut_ptr() as *mut u8,
        8 => fight.front_x.as_mut_ptr() as *mut u8,
        9 => fight.front_y.as_mut_ptr() as *mut u8,
        10 => fight.front_day.as_mut_ptr() as *mut u8,
        14 => fight.flags.as_mut_ptr(),
        15 => fight.sky.as_mut_ptr() as *mut u8,
        16 => fight.give_flags.as_mut_ptr() as *mut u8,
        17 => fight.moved.as_mut_ptr() as *mut u8,
        18 => fight.advance.as_mut_ptr() as *mut u8,
        _ => fight.speed.as_mut_ptr() as *mut u8,
    }
}

/// The day's pairs (fight.rs Fight pairs): `numbers` [the 16 numbers (fight.rs Numbers), regions, then each region's
/// offset and one more, filed, then each filed, barred, then each (one barred, the one it meets, his thinness), the
/// walls' numbers' length, then those (one assaulting, how many man the stretch, then each)]. fc_fight_out is [those in
/// a pair, then each]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fight_pairs(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, forces: *mut Forces, numbers: *const f64, length: usize) -> usize {
    let forces = unsafe { &mut *forces };
    let world = &mut unsafe { &mut *world }.world;
    let Taking { fight, measure, seed, ids, link_a, link_b, .. } = unsafe { &mut *taking };
    let n = unsafe { list(numbers, length) };
    let numbers = crate::fight::Numbers::of(&n[..16]);
    let mut k = 16;
    let regions = n[k] as usize;
    k += 1;
    let offsets: Vec<i32> = n[k..k + regions + 1].iter().map(|v| *v as i32).collect();
    k += regions + 1;
    let filed = n[k] as usize;
    k += 1;
    let by_list: Vec<i32> = n[k..k + filed].iter().map(|v| *v as i32).collect();
    k += filed;
    let barred = n[k] as usize;
    k += 1;
    let barred_list = &n[k..k + barred * 3];
    k += barred * 3;
    let walls = n[k] as usize;
    k += 1;
    let walls_list = &n[k..k + walls];
    let mut reads = crate::fight::Reads { world, rules: unsafe { &*rules }, measure, seed, ids, link_a, link_b };
    fight.lend(forces);
    fight.pairs(&mut reads, &numbers, &offsets, &by_list, barred_list, walls_list);
    fight.lend(forces);
    fight.out.len()
}

/// The day's blows (fight.rs Fight strike), what those in a pair fight with told: `date` the day's date as UTF-16 units.
/// fc_fight_out is what it did. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fight_strike(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, forces: *mut Forces, date: *const u16, length: usize) -> usize {
    let forces = unsafe { &mut *forces };
    let world = &mut unsafe { &mut *world }.world;
    let Taking { fight, measure, seed, ids, link_a, link_b, .. } = unsafe { &mut *taking };
    let date = unsafe { list(date, length) }.to_vec();
    let mut reads = crate::fight::Reads { world, rules: unsafe { &*rules }, measure, seed, ids, link_a, link_b };
    fight.lend(forces);
    fight.strike(&mut reads, &date);
    fight.lend(forces);
    fight.out.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fight_out(taking: *mut Taking) -> *const f64 {
    unsafe { &*taking }.fight.out.as_ptr()
}

/// Ground given by the odds (fight.rs Fight give), after the day's toll was taken at the door: `numbers` [GIVE_FROM_ODDS,
/// GIVE_GAIN, GIVE_SOFTNESS, STRETCH_KM, then the fortified lines]. fc_fight_out is what moved. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fight_give(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, forces: *mut Forces, numbers: *const f64, length: usize) -> usize {
    let forces = unsafe { &mut *forces };
    let world = &mut unsafe { &mut *world }.world;
    let Taking { fight, measure, .. } = unsafe { &mut *taking };
    fight.lend(forces);
    fight.give(world, unsafe { &*rules }, measure, unsafe { list(numbers, length) });
    fight.lend(forces);
    fight.out.len()
}

/// The day's toll taken, and who breaks and where for (fight.rs Fight take_toll): `numbers` as it reads them. fc_fight_out
/// is each entry's [place, lost, fate, broke, refuge lng, lat]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_fight_toll(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, forces: *mut Forces, numbers: *const f64, length: usize) -> usize {
    let forces = unsafe { &mut *forces };
    let world = &mut unsafe { &mut *world }.world;
    let Taking { fight, measure, .. } = unsafe { &mut *taking };
    fight.lend(forces);
    fight.take_toll(world, unsafe { &*rules }, measure, unsafe { list(numbers, length) });
    fight.lend(forces);
    fight.out.len()
}

/// Where a broken formation makes for (fight.rs refuge_asked; combat.js refugeOf): `numbers` as it reads them.
/// fc_taking_numbers is [found (1 or 0), lng, lat]. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_refuge(taking: *mut Taking, world: *mut WorldHandle, rules: *mut Rules, numbers: *const f64, length: usize) -> usize {
    let world = &mut unsafe { &mut *world }.world;
    let taking = unsafe { &mut *taking };
    let found = crate::fight::refuge_asked(world, unsafe { &*rules }, &taking.measure, unsafe { list(numbers, length) });
    taking.numbers.clear();
    match found {
        Some(place) => taking.numbers.extend_from_slice(&[1.0, place[0], place[1]]),
        None => taking.numbers.extend_from_slice(&[0.0, 0.0, 0.0]),
    }
    3
}

/// The fortified lines worn by a day's assaults, and mended (fight.rs wear_lines; works.js wearLines): `numbers` as it
/// reads them. fc_taking_numbers is what it gives. Returns how many numbers.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fc_wear_lines(taking: *mut Taking, numbers: *const f64, length: usize) -> usize {
    let taking = unsafe { &mut *taking };
    crate::fight::wear_lines(unsafe { list(numbers, length) }, &mut taking.numbers);
    taking.numbers.len()
}
