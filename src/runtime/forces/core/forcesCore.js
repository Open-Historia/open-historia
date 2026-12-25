/*! Open Historia — forces: the engine's core in Rust, loaded as WebAssembly © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine is moving to one core in Rust that every version of the game
// shares (crates/forces-core, docs/forces-rust-core.md): WebAssembly here, native
// code in the Godot app. This file loads the module and gives its functions as
// plain JavaScript ones. The engine's ground calls it (ground.js, the door):
// each part of the core was first held bit for bit to the JavaScript it is the
// twin of (forcesCore.test.js, eq runs), and the engine moved over to it a part
// at a time.
//
//   const core = await instantiateForcesCore(bytes)     the module's bytes (a build's own file)
//   core.kmBetween(lngA, latA, lngB, latB)              the globe's sums, one at a time...
//   core.kmBetweenBatch(places)                         ...or many at once (a call into the module
//                                                       costs more than most of these sums do)
//   const world = core.world(packWorld(atlas))          a map (recording.js packWorld)
//   world.regionAt(lng, lat)
//   const ground = world.ground(base)                   a ground of it: `base` an owner's number a region
//   ground.claim(owner, from, to, km, regions, takes)
//   ground.tick()
//   ground.field("hold")                                the tree's own arrays, looked at where they lie
//
// Owners are whole numbers here (0 nobody): the core is told no names.
//
// Pure, and runs in a page, a worker and bare node alike: it is handed the
// module's bytes and reads no file itself (forcesCoreReady.js loads it).

const FIELD = { kid: [0, Int32Array, 1], up: [1, Int32Array, 1], nb: [2, Int32Array, 3], ax: [3, Int32Array, 1], ay: [4, Int32Array, 1], dir: [5, Uint8Array, 1], depth: [6, Uint8Array, 1], reg: [7, Uint16Array, 1], hold: [8, Uint16Array, 1], flag: [9, Uint8Array, 1] };

// The door's number this file was written against (crates/forces-core/src/ffi.rs fc_version).
export const FORCES_CORE_VERSION = 23;

// The core from the module's bytes (or the module compiled), waiting on the compiling: in a page, a worker or node.
export const instantiateForcesCore = async (source) => {
  const module = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
  const { exports } = await WebAssembly.instantiate(module, {});
  return coreOf(exports);
};
// ...and at once (node, and a worker: a page's own thread compiles only small modules this way).
export const instantiateForcesCoreSync = (source) => {
  const module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
  return coreOf(new WebAssembly.Instance(module, {}).exports);
};

const coreOf = (x) => {
  if (x.fc_version() !== FORCES_CORE_VERSION) throw new Error(`The forces core is version ${x.fc_version()}, and version ${FORCES_CORE_VERSION} was asked for.`);
  const { memory } = x;

  // Room in the module's memory for what a call hands over and is handed back: one block, grown as asked, good
  // until the next call asks for room.
  let room = 0;
  let roomBytes = 0;
  const roomFor = (bytes) => {
    if (bytes > roomBytes) {
      if (room) x.fc_free(room, roomBytes);
      roomBytes = Math.max(4096, bytes * 2);
      room = x.fc_alloc(roomBytes);
    }
    return room;
  };
  // (Views are made as they are needed: the module's memory moves when it grows.)
  const f64 = (at, length) => new Float64Array(memory.buffer, at, length);
  const i32 = (at, length) => new Int32Array(memory.buffer, at, length);
  const u32 = (at, length) => new Uint32Array(memory.buffer, at, length);
  const u8 = (at, length) => new Uint8Array(memory.buffer, at, length);
  // (The whole memory as whole numbers, made again only when the memory grows: a view made each call was garbage made
  // each call, and a sheet is asked of hundreds of thousands of times a day.)
  let heap32 = new Uint32Array(memory.buffer);
  const heapU32 = () => {
    if (heap32.buffer !== memory.buffer) heap32 = new Uint32Array(memory.buffer);
    return heap32;
  };
  const measureOf = (measure) => [measure?.flat ? 1 : 0, Number(measure?.scale) > 0 ? Number(measure.scale) : 0, Number(measure?.factor) > 0 ? Number(measure.factor) : 0];
  // Many of a sum at once: `places` so many numbers a call, `out` so many a call.
  const batch = (run, places, perIn, perOut, measure = undefined) => {
    const count = Math.floor(places.length / perIn);
    const at = roomFor((count * perIn + count * perOut) * 8);
    f64(at, count * perIn).set(places.length === count * perIn ? places : places.subarray(0, count * perIn));
    const out = at + count * perIn * 8;
    if (measure === undefined) run(at, count, out);
    else run(at, count, out, ...measureOf(measure));
    return f64(out, count * perOut).slice();
  };

  const forcesAll = (handle, count, columns) => ({
    ...columns,
    mode: u8(x.fc_forces_column(handle, 5), count),
    brush: f64(x.fc_forces_column(handle, 7), count),
    moved: f64(x.fc_forces_column(handle, 8), count),
    fromLng: f64(x.fc_forces_column(handle, 9), count),
    fromLat: f64(x.fc_forces_column(handle, 10), count),
    fromRegion: i32(x.fc_forces_column(handle, 11), count),
    flags2: u8(x.fc_forces_column(handle, 13), count),
    facing: f64(x.fc_forces_column(handle, 14), count * 2),
    stood: f64(x.fc_forces_column(handle, 15), count * 3),
    laidOn: f64(x.fc_forces_column(handle, 16), count),
    partDay: f64(x.fc_forces_column(handle, 17), count),
    partCount: u8(x.fc_forces_column(handle, 18), count),
    partEnds: f64(x.fc_forces_column(handle, 19), count * 8),
  });
  const u16 = (at, length) => new Uint16Array(memory.buffer, at, length);
  // A text handed over as its UTF-16 units (as JavaScript reads it), in the room.
  const textIn = (text) => {
    const value = String(text);
    const at = roomFor(value.length * 2 + 2);
    const units = u16(at, value.length);
    for (let k = 0; k < value.length; k += 1) units[k] = value.charCodeAt(k);
    return [at, value.length];
  };

  const groundOf = (session, world) => {
    const tree = {
      size: () => x.fc_tree_size(session),
      leaves: () => x.fc_tree_leaves(session),
      // One of the tree's arrays as it lies in the module (kid, up, nb, ax, ay, dir, depth, reg, hold, flag): good
      // until the tree next changes.
      field: (name) => {
        const [which, Type, per] = FIELD[name];
        return new Type(memory.buffer, x.fc_tree_field(session, which), x.fc_tree_size(session) * per);
      },
      free: () => i32(x.fc_tree_field(session, 10), x.fc_tree_free_count(session)),
      // The tree's two numbers (recording.js treeHash makes the same of the JavaScript's tree).
      hash: () => {
        const a = x.fc_tree_hash(session) >>> 0;
        return [a, x.fc_tree_hash_b(session) >>> 0];
      },
      locate: (px, py) => x.fc_locate(session, px, py),
      nodeHolding: (west, south, east, north) => x.fc_node_holding(session, west, south, east, north),
      codeOf: (n) => x.fc_code_of(session, n),
      codeOfBatch: (nodes) => {
        const at = roomFor(nodes.length * 12 + 8);
        const out = at + Math.ceil((nodes.length * 4) / 8) * 8;
        i32(at, nodes.length).set(nodes);
        x.fc_code_of_batch(session, at, nodes.length, out);
        return f64(out, nodes.length).slice();
      },
      split: (n) => x.fc_split(session, n),
      ensure: (code, depth) => x.fc_ensure(session, code, depth),
      cutRegion: (region) => x.fc_cut_region(session, region),
      holdIn: (n, region) => x.fc_hold_in(session, n, region),
      setHoldIn: (n, region, hold) => x.fc_set_hold_in(session, n, region, hold),
      mergeAll: (nodes) => {
        const at = roomFor(nodes.length * 4);
        i32(at, nodes.length).set(nodes);
        return x.fc_merge_all(session, at, nodes.length);
      },
      // The leaves joined to some first ones through those of a region and a hold (-1: any), in the order reached.
      flood: (starts, region = -1, hold = -1) => {
        const at = roomFor(starts.length * 4);
        i32(at, starts.length).set(starts);
        const count = x.fc_flood(session, at, starts.length, region, hold);
        return i32(x.fc_out(session), count).slice();
      },
      leavesIn: (west, south, east, north) => {
        const count = x.fc_leaves_in(session, west, south, east, north);
        return i32(x.fc_out(session), count).slice();
      },
      regionsIn: (n) => {
        const count = x.fc_regions_in(session, n);
        return Array.from(i32(x.fc_out(session), count));
      },
      // Of a region, [[hold, cells], ...] in the order its holders came to hold any.
      held: (region) => {
        const count = x.fc_held(session, region);
        const raw = u32(x.fc_out(session), count * 3);
        const out = [];
        for (let at = 0; at < count; at += 1) out.push([raw[at * 3], raw[at * 3 + 1] + raw[at * 3 + 2] * 4294967296]);
        return out;
      },
      regionCells: (region) => x.fc_region_cells(session, region),
      // [[leaf, region, hold], ...]
      sides: () => {
        const count = x.fc_sides(session);
        const raw = i32(x.fc_out(session), count * 3);
        const out = [];
        for (let at = 0; at < count; at += 1) out.push([raw[at * 3], raw[at * 3 + 1], raw[at * 3 + 2]]);
        return out;
      },
    };
    return {
      tree,
      // (Its number in the module, for what is asked of it with another of the core's: rules().)
      handle: session,
      // A list of whose ground a painter may take (a 1 or 0 for each owner's number): its number, for claim.
      takes: (may) => {
        const at = roomFor(may.length);
        u8(at, may.length).set(may);
        return x.fc_takes_add(session, at, may.length);
      },
      // A list of whose ground a painter may take put in the place of the one numbered `id`: its number.
      setTakes: (id, may) => {
        const at = roomFor(may.length);
        u8(at, may.length).set(may);
        return x.fc_takes_set(session, id, at, may.length);
      },
      // A band taken. Returns { painted, changed }: the leaves it painted and the regions it changed.
      claim: (owner, from, to, breadth, regions, takes = -1) => {
        const at = roomFor(regions.length * 4);
        i32(at, regions.length).set(regions);
        const painted = x.fc_claim(session, owner, from[0], from[1], to[0], to[1], breadth, at, regions.length, takes);
        return { painted: i32(x.fc_painted(session), painted).slice(), changed: Array.from(i32(x.fc_changed(session), x.fc_changed_count(session))) };
      },
      tick: () => x.fc_tick(session),
      // Many claims and evenings at once, as a recording writes them (recording.js). Returns how many claims.
      runOps: (ops) => {
        const at = roomFor(ops.length * 8);
        f64(at, ops.length).set(ops);
        return x.fc_run_ops(session, at, ops.length);
      },
      names: () => Array.from(u32(x.fc_names(session), x.fc_names_count(session))),
      leafAt: (lng, lat) => x.fc_leaf_at(session, lng, lat),
      leafAtBatch: (places) => {
        const count = Math.floor(places.length / 2);
        const at = roomFor(count * 16 + count * 4);
        f64(at, count * 2).set(places);
        x.fc_leaf_at_batch(session, at, count, at + count * 16);
        return i32(at + count * 16, count).slice();
      },
      holderAt: (lng, lat) => x.fc_holder_at(session, lng, lat),
      holderAtBatch: (places) => {
        const count = Math.floor(places.length / 2);
        const at = roomFor(count * 16 + count * 4);
        f64(at, count * 2).set(places);
        x.fc_holder_at_batch(session, at, count, at + count * 16);
        return u32(at + count * 16, count).slice();
      },
      clone: () => groundOf(x.fc_ground_clone(session), world),
      // (A ground on this one's tree alone, copied in the core's memory: what readGround makes of its bytes tree only.)
      copyTree: () => groundOf(x.fc_ground_copy_tree(session), world),
      free: () => x.fc_ground_free(session),
      // ---- what ground.js asks of it (the door: ground.js) ----
      // Who holds a region in the records, as an owner's number.
      setBase: (region, owner) => x.fc_set_base(session, region, owner),
      // The hold an owner's ground is kept under, made the first time he holds any.
      codeFor: (owner) => x.fc_code_for(session, owner),
      ready: (region) => x.fc_ready(session, region),
      give: (n, region, hold) => x.fc_give(session, n, region, hold) === 1,
      splitPending: (n) => x.fc_split_pending(session, n),
      ensurePending: (code, depth) => x.fc_ensure_pending(session, code, depth),
      joinPending: () => x.fc_join_pending(session),
      setTrial: (trial) => x.fc_ground_set_trial(session, trial ? 1 : 0),
      gave: () => x.fc_gave(session),
      // The leaves painted today, each with its painter's hold: [leaf, hold, ...].
      todayLaid: () => {
        const count = x.fc_today_laid(session);
        return i32(x.fc_out(session), count).slice();
      },
      quietLook: () => x.fc_quiet_look(session),
      quietStats: (since) => {
        const at = roomFor(56);
        x.fc_quiet_stats(session, since, at);
        return Array.from(f64(at, 7));
      },
      // Whether nobody a table says yes to (a 1 or 0 by owner) holds ground in a box of the map, in degrees.
      noneHeld: (west, south, east, north, wanted) => {
        const at = roomFor(wanted.length);
        u8(at, wanted.length).set(wanted);
        return x.fc_none_held(session, west, south, east, north, at, wanted.length) === 1;
      },
      // Who holds a place of a region: its hold, 0 the region's holder in the records, -1 none.
      holdAt: (lng, lat, region) => x.fc_hold_at(session, lng, lat, region),
      anyPainted: (region) => x.fc_any_painted(session, region) === 1,
      sidesOf: (region) => x.fc_sides_of(session, region),
      stampOf: (region) => x.fc_stamp_of(session, region),
      isCut: (region) => x.fc_is_cut(session, region) === 1,
      paintedRegions: () => {
        const count = x.fc_painted_regions(session);
        return Array.from(i32(x.fc_out(session), count));
      },
      room: () => x.fc_tree_room(session),
      has: (region) => x.fc_has(session, region) === 1,
      // The small ground shut in by one hostile to its holder, in the regions `near` (in order); who is hostile to whom
      // read from `rules`' hostile rows (rules(), every owner's row told). [[who, region, lng, lat], ...]: who a hold,
      // or -1 less the region for its holder in the records.
      shutToday: (near, rules) => {
        const at = roomFor(near.length * 4);
        i32(at, near.length).set(near);
        const count = x.fc_shut_today(session, at, near.length, rules.handle);
        const raw = f64(x.fc_numbers(session), count * 4);
        const out = [];
        for (let k = 0; k < count; k += 1) out.push([raw[k * 4], raw[k * 4 + 1], raw[k * 4 + 2], raw[k * 4 + 3]]);
        return out;
      },
      // Ground a ring has all but closed round today: whose side each owner is on read from `rules`' rows (together,
      // hostile, feeds; rules(), every owner's told). [{ holder (a hold, or -1 less a region), to (a hold), leaves,
      // km2, box }, ...].
      roomsClosed: (rules, widthKm, mostKm2, most) => {
        const length = x.fc_rooms_closed(session, rules.handle, widthKm, mostKm2, most);
        const raw = f64(x.fc_numbers(session), length);
        const out = [];
        let k = 0;
        while (k < length) {
          const count = raw[k + 2];
          out.push({ holder: raw[k], to: raw[k + 1], km2: raw[k + 3], box: [raw[k + 4], raw[k + 5], raw[k + 6], raw[k + 7]], leaves: Array.from(raw.subarray(k + 8, k + 8 + count)) });
          k += 8 + count;
        }
        return out;
      },
      handOver: (region, from, code) => x.fc_hand_over(session, region, from, code) === 1,
      // What an owner painted today in each of `regions`, noted at the door's clock; and whether anybody a table by
      // owner says yes to painted in a region at the clock `since` or after.
      noteLaid: (regions, owner, clock) => {
        const at = roomFor(regions.length * 4);
        i32(at, regions.length).set(regions);
        x.fc_note_laid(session, at, regions.length, owner, clock);
      },
      // The way a band was laid along, kept where carts can go (ground.rs note_way): `regions` those it was let paint.
      noteWay: (owner, from, to, regions) => {
        const at = roomFor(regions.length * 4);
        i32(at, regions.length).set(regions);
        x.fc_note_way(session, owner, from[0], from[1], to[0], to[1], at, regions.length);
      },
      laidSince: (region, since, wanted) => {
        const at = roomFor(wanted.length);
        u8(at, wanted.length).set(wanted);
        return x.fc_laid_since(session, region, since, at, wanted.length) === 1;
      },
      // (`keep`: a 1 or 0 by owner, or null for nothing kept.)
      drop: (region, keep) => {
        if (!keep) return x.fc_drop(session, region, 0, 0);
        const at = roomFor(keep.length);
        u8(at, keep.length).set(keep);
        return x.fc_drop(session, region, at, keep.length);
      },
      pin: (region, code) => x.fc_pin(session, region, code),
      settle: (region) => x.fc_settle(session, region),
      regionsRound: (leaves) => {
        const at = roomFor(leaves.length * 4);
        i32(at, leaves.length).set(leaves);
        const count = x.fc_regions_round(session, at, leaves.length);
        return Array.from(i32(x.fc_out(session), count));
      },
      // A room's leaves given: `may` a 1 or 0 by region, `fromSide` by owner. [[region, [code, depth, ...]], ...].
      fillRoom: (code, leaves, may, fromSide) => {
        const at = roomFor(leaves.length * 4 + may.length + fromSide.length);
        i32(at, leaves.length).set(leaves);
        u8(at + leaves.length * 4, may.length).set(may);
        u8(at + leaves.length * 4 + may.length, fromSide.length).set(fromSide);
        const length = x.fc_fill_room(session, code, at, leaves.length, at + leaves.length * 4, may.length, at + leaves.length * 4 + may.length, fromSide.length);
        const raw = f64(x.fc_numbers(session), length);
        const out = [];
        let k = 0;
        while (k < length) {
          const count = raw[k + 1];
          out.push([raw[k], Array.from(raw.subarray(k + 2, k + 2 + count * 2))]);
          k += 2 + count * 2;
        }
        return out;
      },
      // Ground a ring closed round falls: `places` the region's [lng, lat, ...], `taken` the places it took, `from`
      // owners, `starts` [lng, lat, ...], `within` numbers as ffi.rs within_of reads them. [code, depth, ...].
      fill: (owner, region, places, areaKm2, kx, ky, taken, from, starts, within) => {
        const sizes = [places.length * 8, taken.length * 4, from.length * 4, starts.length * 8, within.length * 8];
        const room = sizes.map((size) => Math.ceil(size / 8) * 8);
        const at = roomFor(room.reduce((sum, size) => sum + size, 0));
        let k = at;
        const where = room.map((size) => {
          const here = k;
          k += size;
          return here;
        });
        f64(where[0], places.length).set(places);
        i32(where[1], taken.length).set(taken);
        u32(where[2], from.length).set(from);
        f64(where[3], starts.length).set(starts);
        f64(where[4], within.length).set(within);
        const length = x.fc_fill(session, owner, region, where[0], places.length, areaKm2, kx, ky, where[1], taken.length, where[2], from.length, where[3], starts.length, where[4], within.length);
        return Array.from(f64(x.fc_numbers(session), length));
      },
      // The small ground a place lies in, shut in by an owner's ground: `takes` a 1 or 0 by owner. null, or { took,
      // speck: [[leaf, region, who, lng, lat x 3], ...] }.
      shutAt: (owner, region, lng, lat, takes) => {
        const at = roomFor(takes.length);
        u8(at, takes.length).set(takes);
        const length = x.fc_shut_at(session, owner, region, lng, lat, at, takes.length);
        if (length === 0) return null;
        const raw = f64(x.fc_numbers(session), length);
        const speck = [];
        for (let k = 1; k < length; k += 9) speck.push(Array.from(raw.subarray(k, k + 9)));
        return { took: raw[0] === 1, speck };
      },
      namesCount: () => x.fc_names_count(session),
      // Every leaf that holds ground of a region, on a ground nobody paints (the map's drawing tree): the region cut,
      // its painted leaves (`cells` [code, depth, ...]) made where it is coarser. [code, depth, ...] in the tree's order.
      regionLeaves: (region, cells) => {
        const at = roomFor(cells.length * 8);
        f64(at, cells.length).set(cells);
        const count = x.fc_region_leaves(session, region, at, cells.length / 2);
        return f64(x.fc_numbers(session), count * 2).slice();
      },
      // A world's old ground (world.oldGround) laid into the tree; `rank` each owner's place in the names' order.
      convert: (old, rank) => {
        const at = roomFor(rank.length * 4);
        u32(at, rank.length).set(rank);
        x.fc_convert(session, old.handle, at, rank.length);
      },
      // A region's kept leaves read into the tree: `cells` [code, depth, hold, ...].
      readRow: (region, cells) => {
        const at = roomFor(cells.length * 8);
        f64(at, cells.length).set(cells);
        x.fc_read_row(session, region, at, cells.length / 3);
      },
      // A region's painted leaves as a world keeps them: [own, side], each { codes, depths, holds } in the tree's order.
      rows: (region) => {
        const length = x.fc_rows(session, region);
        const raw = f64(x.fc_numbers(session), length);
        const rows = [];
        let k = 2;
        for (const size of [raw[0], raw[1]]) {
          const row = { codes: [], depths: [], holds: [] };
          for (let each = 0; each < size; each += 1, k += 3) {
            row.codes.push(raw[k]);
            row.depths.push(raw[k + 1]);
            row.holds.push(raw[k + 2]);
          }
          rows.push(row);
        }
        return rows;
      },
      // The days' first look, and each evening: `due` [region, holder this morning, holder now, ...] as owners.
      // [{ region, changed: [[code, depth, hold], ...], was: { codes, depths, holds } }, ...], a hold 0 for the region's
      // holder in the records.
      eveningBegin: () => x.fc_evening_begin(session),
      evening: (due) => {
        const at = roomFor(due.length * 4);
        u32(at, due.length).set(due);
        const length = x.fc_evening(session, at, due.length / 3);
        const raw = f64(x.fc_numbers(session), length);
        const out = [];
        let k = 0;
        while (k < length) {
          const region = raw[k];
          const changes = raw[k + 1];
          const was = raw[k + 2];
          k += 3;
          const changed = [];
          for (let each = 0; each < changes; each += 1, k += 3) changed.push([raw[k], raw[k + 1], raw[k + 2]]);
          const codes = [];
          const depths = [];
          const holds = [];
          for (let each = 0; each < was; each += 1, k += 3) {
            codes.push(raw[k]);
            depths.push(raw[k + 1]);
            holds.push(raw[k + 2]);
          }
          out.push({ region, changed, was: { codes, depths, holds } });
        }
        return out;
      },
      // The ground as bytes (a checkpoint's), copied out of the module.
      write: () => {
        const length = x.fc_ground_write(session);
        return u8(x.fc_bytes(session), length).slice();
      },
    };
  };

  return {
    exports: x,
    memory,
    sine: x.fc_sine,
    cosine: x.fc_cosine,
    arcTan2: x.fc_arc_tan2,
    planeY: x.fc_plane_y,
    toX: x.fc_to_x,
    toY: x.fc_to_y,
    toLng: x.fc_to_lng,
    toLat: x.fc_to_lat,
    codeAt: x.fc_code_at,
    kmBetween: (lngA, latA, lngB, latB, measure = null) => x.fc_km_between(lngA, latA, lngB, latB, ...measureOf(measure)),
    bearingOf: (lngA, latA, lngB, latB, measure = null) => x.fc_bearing_of(lngA, latA, lngB, latB, ...measureOf(measure)),
    offsetBy: (lng, lat, eastKm, northKm, measure = null) => {
      const at = roomFor(16);
      x.fc_offset_by(lng, lat, eastKm, northKm, ...measureOf(measure), at);
      const out = f64(at, 2);
      return [out[0], out[1]];
    },
    // Of many codes ([code, depth, ...]), their triangles: [ax, ay, lx, ly, rx, ry, ...].
    cornersOfCodeBatch: (cells) => {
      const count = Math.floor(cells.length / 2);
      const at = roomFor(count * 64);
      f64(at, count * 2).set(cells.length === count * 2 ? cells : cells.slice(0, count * 2));
      x.fc_corners_of_code_batch(at, count, at + count * 16);
      return f64(at + count * 16, count * 6).slice();
    },
    cornersOfCode: (code, depth) => {
      const at = roomFor(48);
      x.fc_corners_of_code(code, depth, at);
      return Array.from(f64(at, 6));
    },
    // Many at once: `places` [lngA, latA, lngB, latB, ...] (offsetByBatch: [lng, lat, eastKm, northKm, ...];
    // arcTan2Batch: [y, x, ...]; codeOfPlaceBatch: [lng, lat, ...]).
    kmBetweenBatch: (places, measure = null) => batch(x.fc_km_between_batch, places, 4, 1, measure),
    bearingOfBatch: (places, measure = null) => batch(x.fc_bearing_of_batch, places, 4, 1, measure),
    offsetByBatch: (places, measure = null) => batch(x.fc_offset_by_batch, places, 4, 2, measure),
    arcTan2Batch: (pairs) => batch(x.fc_arc_tan2_batch, pairs, 2, 1),
    codeOfPlaceBatch: (places) => batch(x.fc_code_of_place_batch, places, 2, 1),
    // A sheet of squares things are filed on by place, `degrees` a side, on a map's measure (sheet.rs): each thing by
    // its number (the caller keeps the things) and an owner's number. A list it gives is a view of the module's memory,
    // good until the next call.
    sheet: (measure, degrees) => {
      const metric = measure?.metric ?? null;
      let handle;
      if (metric) {
        const kx = Float64Array.from(metric.kx ?? [], Number);
        const m = Float64Array.from(metric.m ?? [], Number);
        const at = x.fc_alloc((kx.length + m.length) * 8 + 8);
        f64(at, kx.length).set(kx);
        f64(at + kx.length * 8, m.length).set(m);
        handle = x.fc_sheet_new(degrees, ...measureOf(measure), 1, at, kx.length, at + kx.length * 8, m.length, Number(metric.step));
        x.fc_free(at, (kx.length + m.length) * 8 + 8);
      } else handle = x.fc_sheet_new(degrees, ...measureOf(measure), 0, 0, 0, 0, 0, 0);
      const pick = (things, count) => {
        const heap = heapU32();
        const at = x.fc_sheet_out(handle) >>> 2;
        const found = new Array(count);
        for (let k = 0; k < count; k += 1) found[k] = things[heap[at + k]];
        return found;
      };
      return {
        handle,
        everything: x.fc_sheet_everything(handle) === 1,
        add: (id, lng, lat, owner = 0) => x.fc_sheet_add(handle, id, lng, lat, owner),
        addSpan: (id, lngA, latA, lngB, latB, owner = 0) => x.fc_sheet_add_span(handle, id, lngA, latA, lngB, latB, owner),
        // (Of `things`, those whose numbers near gives.)
        near: (lng, lat, km, things) => pick(things, x.fc_sheet_near(handle, lng, lat, km)),
        // (The owners of the things numbered from 0, told at once.)
        setOwners: (owners) => {
          const at = roomFor(owners.length * 4);
          u32(at, owners.length).set(owners);
          x.fc_sheet_set_owners(handle, at, owners.length);
        },
        hasView: (view) => x.fc_sheet_has_view(handle, view) === 1,
        // (A view's table: a 1 or 0 for each owner's number.)
        setView: (view, table) => {
          const at = roomFor(table.length);
          u8(at, table.length).set(table);
          x.fc_sheet_set_view(handle, view, at, table.length);
        },
        nearWhere: (lng, lat, km, view, things) => pick(things, x.fc_sheet_near_where(handle, lng, lat, km, view)),
        // (The formations the core was last handed, filed: forces().)
        file: (forces) => x.fc_forces_file(forces.handle, handle),
        free: () => x.fc_sheet_free(handle),
      };
    },
    // The run's formations as the core keeps them, a column each (forces.rs; one store a run, store.js): `write(count)`
    // makes room for so many and gives the columns to be written in place ({ lng, lat, region, owner, flags }), good
    // until the next call.
    forces: () => {
      const handle = x.fc_forces_new();
      const columns = (count) => ({
        lng: f64(x.fc_forces_column(handle, 0), count),
        lat: f64(x.fc_forces_column(handle, 1), count),
        region: i32(x.fc_forces_column(handle, 2), count),
        owner: u32(x.fc_forces_column(handle, 3), count),
        flags: u8(x.fc_forces_column(handle, 4), count),
        strength: f64(x.fc_forces_column(handle, 6), count),
        id: u32(x.fc_forces_column(handle, 12), count),
      });
      return {
        handle,
        write: (count) => {
          x.fc_forces_resize(handle, count);
          return columns(count);
        },
        // (And the columns the day's taking reads and writes back, forces.rs resize_all, what each keeps through the run
        // left as it was: `readAll(count)` gives them again, as they are after a call.)
        writeAll: (count) => {
          x.fc_forces_resize_all(handle, count);
          return forcesAll(handle, count, columns(count));
        },
        readAll: (count) => forcesAll(handle, count, columns(count)),
        // (Where one formation now stands, whether it is gone or broken, `bits` 1 gone, 2 broken, and its strength:
        // forces.rs place.)
        place: (at, lng, lat, region, bits, strength) => x.fc_forces_place(handle, at, lng, lat, region, bits, strength),
        free: () => x.fc_forces_free(handle),
      };
    },
    // What a run keeps for its day's taking (taking.rs), on a map's measure: its seed and its formations' ids told
    // once, the day's lines and (where the map is measured its own way) the formations by region told each day, and
    // `claim(...)` the day's taking (taking.js claimGround) in one call: [TAKE_KM, CONTACT_KM, LINK_KM,
    // TRIAL_FRONT_OF_BRUSH, day, clock, trial]. What it did: `laid()` (10 numbers a band), `claims()`.
    taking: (measure) => {
      const metric = measure?.metric ?? null;
      let handle;
      if (metric) {
        const kx = Float64Array.from(metric.kx ?? [], Number);
        const m = Float64Array.from(metric.m ?? [], Number);
        const at = x.fc_alloc((kx.length + m.length) * 8 + 8);
        f64(at, kx.length).set(kx);
        f64(at + kx.length * 8, m.length).set(m);
        handle = x.fc_taking_new(...measureOf(measure), 1, at, kx.length, at + kx.length * 8, m.length, Number(metric.from), Number(metric.step));
        x.fc_free(at, (kx.length + m.length) * 8 + 8);
      } else handle = x.fc_taking_new(...measureOf(measure), 0, 0, 0, 0, 0, 0, 0);
      const out = (count) => f64(x.fc_taking_numbers(handle), count).slice();
      return {
        handle,
        seed: (text) => x.fc_taking_seed(handle, ...textIn(text)),
        // Where a broken formation makes for (fight.rs refuge_asked; combat.js refugeOf): [found, lng, lat].
        refuge: (world, rules, numbers) => {
          const at = roomFor(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          return out(x.fc_refuge(handle, world.handle, rules.handle, at, numbers.length));
        },
        // The fortified lines worn by a day's assaults, and mended (fight.rs wear_lines): `numbers` as it reads them.
        wearLines: (numbers) => {
          const at = roomFor(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          return out(x.fc_wear_lines(handle, at, numbers.length));
        },
        id: (number, text) => x.fc_taking_id(handle, number, ...textIn(text)),
        // (Room for the day's lines and the regions they pass near, and the formations by region: each column to be
        // written in place, good until the next call.)
        size: (drawn, links, linkRegions, regions, filed) => {
          x.fc_taking_size(handle, drawn ? 1 : 0, links, linkRegions, regions, filed);
          return {
            linkA: i32(x.fc_taking_column(handle, 0), links),
            linkB: i32(x.fc_taking_column(handle, 1), links),
            linkOffsets: i32(x.fc_taking_column(handle, 2), links + 1),
            linkRegions: i32(x.fc_taking_column(handle, 3), linkRegions),
            byOffsets: i32(x.fc_taking_column(handle, 4), regions > 0 ? regions + 1 : 0),
            byList: i32(x.fc_taking_column(handle, 5), filed),
          };
        },
        claim: (rules, ground, forces, sheetHandle, numbers) => {
          const at = roomFor(numbers.length * 8);
          f64(at, numbers.length).set(numbers);
          return x.fc_claim_ground(handle, rules.handle, ground.handle, forces.handle, sheetHandle || 0, at);
        },
        // (Where the lines ended yesterday, and where they ended on a day: [a, b, day, n, then n times lng and lat, ...],
        // a and b the numbers of the two formations' ids.)
        lineEnds: (numbers) => {
          const at = roomFor(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          x.fc_taking_line_ends(handle, at, numbers.length);
        },
        lineEndsOn: (day) => out(x.fc_taking_out(handle, 2, day)),
        laid: () => out(x.fc_taking_out(handle, 0, 0)),
        claims: () => out(x.fc_taking_out(handle, 1, 0)),
        // (How many nets its evenings laid to read narrow ground on.)
        nets: () => x.fc_taking_nets(handle),
        // The day's lines among the formations standing in one (lines.rs; lines.js drawLines): `numbers` [reach, count,
        // then each (lng, lat, at, owner, region)], who may be linked the rules' together rows. [links, then each (a, b,
        // km, mid lng, mid lat, regions, then those regions)].
        drawLines: (rules, ground, numbers) => {
          const at = roomFor(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          return out(x.fc_draw_lines(handle, rules.handle, ground.handle, at, numbers.length));
        },
        // What the run keeps for its supply (supply.rs; supply.js underGuns, carriedKm, feedTroops). `era(numbers)` its
        // numbers ([CORRIDOR_KM, CORRIDOR_TROOPS_KM, CORRIDOR_COST, HAUL_KM, FORWARD_KM, SUPPLY_FULL_KM, SUPPLY_FAR,
        // SUPPLY_LEAST, TAKE_KM, trial]); `live(count)` room for where the run's filed things now stand ([lng, lat, gone]
        // each), to be written in place; `danger(...)` the regions each side has the enemy about in, where nothing is
        // filed by place.
        supply: {
          era: (numbers) => {
            const at = roomFor(80);
            f64(at, 10).set(numbers);
            x.fc_supply_era(handle, at);
          },
          live: (count) => f64(x.fc_supply_live(handle, count), count * 3),
          // (`told` false: the run marks none. Else an owner's row, `count` long, to be written in place.)
          danger: (told, owner = 0, count = 0) => (told ? u8(x.fc_supply_danger(handle, 1, owner, count), count) : x.fc_supply_danger(handle, 0, 0, 0)),
          dangerClear: () => x.fc_supply_danger_clear(handle),
          // (The ways troops went, as the ground keeps them, of each region whose ways changed since last told; `all`:
          // every region's.)
          ways: (ground, all) => x.fc_supply_ways(handle, ground.handle, all ? 1 : 0),
          // (Kept for the day by `kind`, `a` and `b`: -1 nothing, 0 a region's inside, 1 a place of a border, 2 a
          // railhead, 3 the place itself. `sheet` the run's core sheet, or 0.)
          guns: (rules, ground, sheet, day, side, lng, lat, kind, a, b) => x.fc_supply_guns(handle, rules.handle, ground.handle, sheet, day, side, lng, lat, kind, a, b) === 1,
          carried: (rules, ground, sheet, day, side, km, from, to) => x.fc_supply_carried(handle, rules.handle, ground.handle, sheet, day, side, km, from[0], from[1], from[2], from[3], from[4], to[0], to[1], to[2], to[3], to[4]),
          // The morning's supply of each formation (`asked` [region, lng, lat, owner] each, on its owner's net): { feeds,
          // seas }.
          feed: (rules, ground, sheet, day, asked) => {
            const at = roomFor(asked.length * 8 + 8);
            f64(at, asked.length).set(asked);
            x.fc_supply_feed(handle, rules.handle, ground.handle, sheet, day, at, asked.length);
            const count = asked.length / 4;
            return { feeds: f64(x.fc_supply_feeds(handle), count).slice(), seas: u8(x.fc_supply_seas(handle), count).slice() };
          },
        },
        // The commander's reading of a war (planner.rs read; staff.js readingOf): `numbers` as planner.rs Told::read
        // reads them, on the run's rules, ground and store. What it asked for, or what it stopped for (planner.rs read).
        plan: (rules, ground, forces, numbers) => {
          const at = roomFor(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          return out(x.fc_plan_read(handle, rules.handle, ground.handle, forces.handle, at, numbers.length));
        },
        // The line a region's border with the enemy is held on (planner.rs border_line; staff.js borderLine), `enemy` a
        // Uint8Array, 1 for each of the region's links whose region across is the enemy's: [km, points, then each lng,
        // lat], or [] where it has no such border.
        borderLine: (world, region, enemy, takeKm, most) => {
          const at = roomFor(enemy.length + 8);
          u8(at, enemy.length).set(enemy);
          return out(x.fc_border_line(handle, world.handle, region, at, enemy.length, takeKm, most));
        },
        // The rule pockets fall by (pocket.rs; taking.js narrowReader): `tell(forces, numbers)` what it reads of the
        // evening (the formations: the run's store, store.js), `land(rules, ground, side)` what a side holds in all,
        // `falls(rules, ground, forces, numbers)` whoever ground shut in falls to (0 nobody), `numbers` as ffi.rs
        // fc_pocket_falls reads them.
        pocket: {
          tell: (forces, numbers) => {
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            x.fc_pocket_tell(handle, forces.handle, at, numbers.length);
          },
          land: (rules, ground, side) => x.fc_pocket_land(handle, rules.handle, ground.handle, side),
          falls: (rules, ground, forces, numbers) => {
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            return x.fc_pocket_falls(handle, rules.handle, ground.handle, forces.handle, at, numbers.length);
          },
          // (The places of a region where a pocket falls: their indexes among the region's samples.)
          places: (rules, ground, side, to, region, within) => {
            const at = roomFor(within.length * 8 + 8);
            f64(at, within.length).set(within);
            return Array.from(out(x.fc_pocket_places(handle, rules.handle, ground.handle, side, to, region, at, within.length)));
          },
        },
        // Each side's supply net, the lines laid and the regions cut off (nets.rs; supply.js networkOf, layLines; taking.js
        // joinedToCountry). `ground` the run's (or null: the war room's morning, its borders' holders `told`), `world` the
        // map's. `level(count)`, `city(count, any)` and `group(count)` room to be written in place. `begin(...)` a net
        // begun: { coasts, seats } it may ask of; `finish(...)` it made with their answers: { ports, asked: [region,
        // open, ...] }. `lay(...)` the region whose holder's net is to be made first, or -1 when done.
        supplyNets: {
          level: (count) => f64(x.fc_nets_level(handle, count), count),
          city: (count, any) => u8(x.fc_nets_city(handle, count, any ? 1 : 0), count),
          group: (count) => u32(x.fc_nets_group(handle, count), count),
          begin: (world, rules, owner, isGroup, sea) => {
            const count = x.fc_nets_begin(handle, world.handle, rules.handle, owner, isGroup ? 1 : 0, sea ? 1 : 0);
            const numbers = f64(x.fc_nets_out(handle), count).slice();
            const coasts = numbers.subarray(1, 1 + numbers[0]);
            return { coasts, seats: numbers.subarray(2 + numbers[0]) };
          },
          finish: (world, rules, ground, sheet, day, owner, guns, open, seats) => {
            const length = 2 + open.length + seats.length;
            const at = roomFor(length * 8 + 8);
            const numbers = f64(at, length);
            numbers[0] = open.length;
            numbers.set(open, 1);
            numbers[1 + open.length] = seats.length;
            numbers.set(seats, 2 + open.length);
            const count = x.fc_nets_finish(handle, world.handle, rules.handle, ground ? ground.handle : 0, sheet || 0, day, owner, guns ? 1 : 0, at, length);
            const back = f64(x.fc_nets_out(handle), count).slice();
            return { ports: back[0], asked: back.subarray(2) };
          },
          lay: (world, rules, ground, start, railheadKm, homeRelink) => x.fc_nets_lay(handle, world.handle, rules.handle, ground.handle, start, railheadKm, homeRelink),
          joined: (world, rules, ground, holder, region) => x.fc_nets_joined(handle, world.handle, rules.handle, ground ? ground.handle : 0, holder, region) === 1,
          // (How far each region of an owner's net is from a source, `count` + 1 long: the sea last.)
          far: (owner, count) => {
            const at = x.fc_nets_far(handle, owner, count);
            return f64(at, count + 1).slice();
          },
          // (The nets kept, for a checkpoint: [{ owner, seaFar, ports, far, sea, usable }]; and put back from one.)
          kept: (count) => {
            const length = x.fc_nets_list(handle);
            const listed = f64(x.fc_nets_out(handle), length).slice();
            const nets = [];
            for (let at = 0; at < listed.length; at += 3) {
              const owner = listed[at];
              nets.push({ owner, seaFar: listed[at + 1], ports: listed[at + 2], far: f64(x.fc_nets_column(handle, owner, 0, count), count + 1).slice(), sea: u8(x.fc_nets_column(handle, owner, 1, count), count + 1).slice(), usable: u8(x.fc_nets_column(handle, owner, 2, count), count).slice() });
            }
            return nets;
          },
          put: (count, nets) => {
            for (const net of nets) {
              f64(x.fc_nets_column(handle, net.owner, 0, count), count + 1).set(net.far);
              u8(x.fc_nets_column(handle, net.owner, 1, count), count + 1).set(net.sea);
              u8(x.fc_nets_column(handle, net.owner, 2, count), count).set(net.usable);
              x.fc_nets_put(handle, net.owner, net.seaFar, net.ports);
            }
          },
          drop: (owner) => x.fc_nets_drop(handle, owner, 0),
          clear: () => x.fc_nets_drop(handle, 0, 1),
          stale: () => x.fc_nets_stale(handle) === 1,
          // (`has` 1 by region where anything has been taken of it; `entries` [link, which, region, holder] each: which
          // 0 the link's first end, 1 its other, 2 and on its places along it.)
          told: (has, entries) => {
            const at = roomFor(has.length + entries.length * 8 + 16);
            const entriesAt = at + Math.ceil(has.length / 8) * 8;
            u8(at, has.length).set(has);
            f64(entriesAt, entries.length).set(entries);
            x.fc_nets_told(handle, has.length, at, entriesAt, entries.length);
          },
        },
        // The links among places (lines.rs; lines.js linksAmong): `table` whether two owners may be linked, `owners` ×
        // `owners`; `numbers` as drawLines'. [links, then each (a, b, km, mid lng, mid lat)].
        linksAmong: (table, owners, numbers) => {
          const at = roomFor(numbers.length * 8 + table.length + 8);
          f64(at, numbers.length).set(numbers);
          u8(at + numbers.length * 8, table.length).set(table);
          return out(x.fc_links_among(handle, at + numbers.length * 8, owners, at, numbers.length));
        },
        // Things kept apart (apart.rs; separation.js keepApart) on a map (`world`): `things` [lng, lat, kind, region,
        // owner, falling back, trespassing] each (kind 0 at sea, 1 on land, 2 a run's formation ashore, 3 a world's as a
        // game first has it), `ground` and `rules` the run's (or null), `table` who holds each region (a Uint32Array, or
        // null). [moved, then each (its place in the list, lng, lat, region)].
        keepApart: (world, ground, rules, table, things, apartKm, steps) => {
          const tableLength = table ? table.length : 0;
          const at = roomFor(things.length * 8 + steps.length * 8 + tableLength * 4 + 16);
          f64(at, things.length).set(things);
          f64(at + things.length * 8, steps.length).set(steps);
          const tableAt = at + things.length * 8 + steps.length * 8;
          if (table) u32(tableAt, tableLength).set(table);
          return out(x.fc_keep_apart(handle, world.handle, ground ? ground.handle : 0, rules ? rules.handle : 0, tableAt, tableLength, at, things.length, apartKm, at + things.length * 8, steps.length));
        },
        // The run's formations kept apart (separation.js keepRunApart) as the run's store holds them (`forces`): `rows`
        // their places in the run's list in the order they are kept apart, `bits` each one's (1 falling back, 2
        // trespassing); those moved are moved in the store. [moved, then each (its place in the list, lng, lat, region)].
        keepRunApart: (world, ground, rules, forces, rows, bits, apartKm, steps) => {
          const count = rows.length;
          const at = roomFor(count * 4 + count + steps.length * 8 + 16);
          const stepsAt = at;
          const rowsAt = at + steps.length * 8;
          const bitsAt = rowsAt + count * 4;
          f64(stepsAt, steps.length).set(steps);
          u32(rowsAt, count).set(rows);
          u8(bitsAt, count).set(bits);
          return out(x.fc_keep_run_apart(handle, world.handle, ground.handle, rules.handle, forces.handle, rowsAt, bitsAt, count, apartKm, stepsAt, steps.length));
        },
        // Where each move ends, held apart (apart.rs stand_apart; tasks.js standApart): `endings` [end lng, lat, kept (1
        // or 0), kept lng, lat, owner, falling back, trespassing] each; `others` [lng, lat, passed over] each, found near
        // a place by `sheet` (the run's core sheet, or 0) or else by region (`byOffsets`, `byList`); `numbers` [spacing,
        // apart, least, tries]. Each ending's (0 its end, 1 the place kept, 2 a place found; lng, lat).
        standApart: (ground, rules, sheet, endings, others, byOffsets, byList, numbers) => {
          const sizes = [endings.length * 8, others.length * 8, byOffsets.length * 4, byList.length * 4, numbers.length * 8].map((size) => Math.ceil(size / 8) * 8);
          const at = roomFor(sizes.reduce((sum, size) => sum + size, 0) + 8);
          let k = at;
          const where = sizes.map((size) => {
            const here = k;
            k += size;
            return here;
          });
          f64(where[0], endings.length).set(endings);
          f64(where[1], others.length).set(others);
          i32(where[2], byOffsets.length).set(byOffsets);
          i32(where[3], byList.length).set(byList);
          f64(where[4], numbers.length).set(numbers);
          return out(x.fc_stand_apart(handle, ground.handle, rules.handle, sheet, where[0], endings.length, where[1], others.length, where[2], byOffsets.length, where[3], byList.length, where[4]));
        },
        // Whether the straight way between two places of a region keeps to it, on this taking's measure (route.rs).
        staysInside: (world, region, a, b) => x.fc_stays_inside(handle, world.handle, region, a[0], a[1], b[0], b[1]) === 1,
        // What each region's ground makes of a kilometre marched (route.rs), one a region, to be written in place.
        weights: (count) => f64(x.fc_taking_weights(handle, count), count),
        // The way overland from one place to another (route.rs; atlas.js findRoute) on a map (`world`): `numbers` as
        // ffi.rs fc_find_route reads them, `table` 1 by region where it may go (or null). null, or { points, regions,
        // km }.
        findRoute: (world, rules, numbers, table = null) => {
          const at = roomFor(numbers.length * 8 + (table ? table.length : 0) + 8);
          f64(at, numbers.length).set(numbers);
          if (table) u8(at + numbers.length * 8, table.length).set(table);
          const length = x.fc_find_route(handle, world.handle, rules ? rules.handle : 0, at, table ? at + numbers.length * 8 : 0, table ? table.length : 0);
          const raw = f64(x.fc_taking_numbers(handle), length);
          if (raw[0] !== 1) return null;
          const count = raw[2];
          const points = [];
          for (let k = 0; k < count; k += 1) points.push([raw[3 + k * 2], raw[4 + k * 2]]);
          const regions = Array.from(raw.subarray(3 + count * 2, 3 + count * 2 + Math.max(0, count - 1)));
          return { points, regions, km: raw[1] };
        },
        // The day's marching (march.rs; march.js moveTroops). `size(regions)` room for the map's regions, and
        // `columns(regions)` their columns to be written in place (pace, sky and level), good until the next call (the
        // formations are the run's store's, `forces`, lent to the march for each call: it moves them there); `markDanger(rules, ground, forces, regions)` each
        // side's regions the enemy is about in marked of the formations in the run's store (how many owners' rows: `marked(owner,
        // regions)` each, a view good until the next call, or null); `works(numbers)` the fortified lines; `begin(...)` and
        // `goOn(...)` true where the march stopped for the door (`out()` says what), false where it is done (`out()` the
        // results); `events()` what it said since the last call.
        march: {
          size: (regions) => x.fc_march_size(handle, regions),
          columns: (regions) => ({
            pace: f64(x.fc_march_column(handle, 5), regions),
            sky: f64(x.fc_march_column(handle, 6), regions),
            level: f64(x.fc_march_column(handle, 7), regions),
          }),
          markDanger: (rules, ground, forces, regions) => x.fc_march_mark_danger(handle, rules.handle, ground.handle, forces.handle, regions),
          marked: (owner, regions) => {
            const at = x.fc_march_marked(handle, owner);
            return at === 0 ? null : u8(at, regions);
          },
          works: (numbers) => {
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            x.fc_march_works(handle, at, numbers.length);
          },
          begin: (rules, ground, sheet, forces, header, numbers) => {
            const at = roomFor((header.length + numbers.length) * 8 + 8);
            f64(at, header.length).set(header);
            f64(at + header.length * 8, numbers.length).set(numbers);
            return x.fc_march_begin(handle, rules.handle, ground.handle, sheet || 0, forces.handle, at, at + header.length * 8, numbers.length) === 1;
          },
          goOn: (rules, ground, sheet, forces, answer) => {
            const at = roomFor(answer.length * 8 + 8);
            f64(at, answer.length).set(answer);
            return x.fc_march_go_on(handle, rules.handle, ground.handle, sheet || 0, forces.handle, at, answer.length) === 1;
          },
          out: () => f64(x.fc_march_out(handle), x.fc_march_out_length(handle)).slice(),
          // (Today's crossings of frozen water, [{ water, a, b, from, to, km }], or null where the run has none.)
          ice: (crossings) => {
            if (!crossings) {
              x.fc_march_ice(handle, 0, 0, 0);
              return;
            }
            const numbers = [];
            for (const crossing of crossings) numbers.push(crossing.water, crossing.a, crossing.b, crossing.from[0], crossing.from[1], crossing.to[0], crossing.to[1], crossing.km);
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            x.fc_march_ice(handle, 1, at, numbers.length);
          },
          // (The ways planned today: [at, passed, found, ice water, landing, points, then each point, then each leg's
          // region] each.)
          planned: () => {
            const length = x.fc_march_planned_length(handle);
            return f64(x.fc_march_planned(handle), length).slice();
          },
          events: () => f64(x.fc_march_events(handle), x.fc_march_events_length(handle)).slice(),
          // A formation's pace in a region today (march.rs pace_in): `numbers` as ffi.rs fc_march_pace reads them.
          pace: (rules, ground, numbers) => {
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            return x.fc_march_pace(rules.handle, ground.handle, at);
          },
          // Whether `owner`'s enemy stands in contact with a place, of those near it ([lng, lat, away, owner] each).
          contact: (rules, owner, lng, lat, reach, candidates) => {
            const at = roomFor(candidates.length * 8 + 8);
            f64(at, candidates.length).set(candidates);
            return x.fc_march_contact(handle, rules.handle, owner, lng, lat, reach, at, candidates.length / 4) === 1;
          },
        },
        // The evening's reading of the regions with ground taken in them (settle.rs; taking.js settleGround): `begin(rules,
        // ground, numbers)` and `goOn(rules, ground)` true where a region has something to be done (`out()` says what),
        // false where every one is read.
        settle: {
          begin: (rules, ground, numbers) => {
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            return x.fc_settle_begin(handle, rules.handle, ground.handle, at, numbers.length) === 1;
          },
          goOn: (rules, ground) => x.fc_settle_go_on(handle, rules.handle, ground.handle) === 1,
          out: () => f64(x.fc_settle_out(handle), x.fc_settle_out_length(handle)).slice(),
        },
        // The day's fighting (fight.rs; combat.js fightDay): `size(count, regions)` room, `columns(count, regions)` the
        // columns to be written in place (where each stands and whose it is are the run's store's, `forces`, lent to the
        // fight for each call: ground given moves them there); `pairs(world, rules, numbers)` the day's pairs ([those in one, then each]),
        // then `strike(world, rules, date)` their blows, what those in a pair fight with written first.
        fight: {
          size: (count, regions) => x.fc_fight_size(handle, count, regions),
          columns: (count, regions) => {
            const column = (which) => x.fc_fight_column(handle, which);
            return {
              attack: f64(column(3), count),
              defence: f64(column(4), count),
              ready: f64(column(5), count),
              works: f64(column(6), count),
              ground: f64(column(7), count),
              frontX: f64(column(8), count),
              frontY: f64(column(9), count),
              frontDay: f64(column(10), count),
              flags: u8(column(14), count),
              sky: f64(column(15), regions),
              giveFlags: new Uint16Array(memory.buffer, column(16), count),
              moved: f64(column(17), count),
              advance: f64(column(18), count),
              speed: f64(column(19), count),
            };
          },
          // Ground given by the odds (fight.rs give), after the day's toll: [moved, then each (at, lng, lat, region, moved,
          // gave)], [entered, then each (at, from, to)], [shifted, then each].
          give: (world, rules, forces, numbers) => {
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            const length = x.fc_fight_give(handle, world.handle, rules.handle, forces.handle, at, numbers.length);
            return f64(x.fc_fight_out(handle), length).slice();
          },
          // The day's toll taken, and who breaks and where for (fight.rs take_toll): each entry's [at, lost, fate (0, 1
          // destroyed, 2 surrendered), broke, refuge lng, lat].
          toll: (world, rules, forces, numbers) => {
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            const length = x.fc_fight_toll(handle, world.handle, rules.handle, forces.handle, at, numbers.length);
            return f64(x.fc_fight_out(handle), length).slice();
          },
          pairs: (world, rules, forces, numbers) => {
            const at = roomFor(numbers.length * 8 + 8);
            f64(at, numbers.length).set(numbers);
            const length = x.fc_fight_pairs(handle, world.handle, rules.handle, forces.handle, at, numbers.length);
            return f64(x.fc_fight_out(handle), length).slice();
          },
          strike: (world, rules, forces, date) => {
            const text = String(date);
            const at = roomFor(text.length * 2 + 8);
            const units = new Uint16Array(memory.buffer, at, text.length);
            for (let k = 0; k < text.length; k += 1) units[k] = text.charCodeAt(k);
            const length = x.fc_fight_strike(handle, world.handle, rules.handle, forces.handle, at, text.length);
            return f64(x.fc_fight_out(handle), length).slice();
          },
        },
        free: () => x.fc_taking_free(handle),
      };
    },
    // An evening's reading of narrow ground (narrow.rs), on a run's taking's measure, its net TAKE_KM × NARROW_OF_TAKE:
    // the looks round the day's bands gone through until one stops for the door (`goOn()`: true, and `pending()` says
    // why), a place looked at or read finely, the ground of a side joined to a place (`floodAt`: its flood's number or
    // -1), a flood as numbers (`flood(n)`), and ground about to fall told (`falling([lng, lat, ...])`).
    narrow: (taking, base) => {
      const handle = x.fc_narrow_new(taking.handle, base);
      const out = (count) => f64(x.fc_narrow_numbers(handle), count).slice();
      return {
        begin: (ground) => x.fc_narrow_begin(handle, taking.handle, ground.handle),
        goOn: (rules, ground) => x.fc_narrow_go_on(handle, taking.handle, rules.handle, ground.handle) === 1,
        lookAt: (rules, ground, lng, lat) => x.fc_narrow_look_at(handle, taking.handle, rules.handle, ground.handle, lng, lat) === 1,
        fineLook: (rules, ground, owner, lng, lat, near) => x.fc_narrow_fine_look(handle, taking.handle, rules.handle, ground.handle, owner, lng, lat, near) === 1,
        // (The edge of a fill of `owner`'s read finely: `rings` [[lng, lat]...] each, every polygon's in order; then on
        // along it, true where a sliver was found shut in.)
        edge: (owner, rings) => {
          const numbers = [rings.length];
          for (const ring of rings) {
            numbers.push(ring.length);
            for (const point of ring) numbers.push(point[0], point[1]);
          }
          const at = roomFor(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          x.fc_narrow_edge(handle, owner, at, numbers.length);
        },
        edgeGoOn: (rules, ground) => x.fc_narrow_edge_go_on(handle, taking.handle, rules.handle, ground.handle) === 1,
        floodAt: (rules, ground, lng, lat, side, deepEnds) => x.fc_narrow_flood_at(handle, taking.handle, rules.handle, ground.handle, lng, lat, side, deepEnds ? 1 : 0),
        falling: (rules, ground, places) => {
          const at = roomFor(places.length * 8 + 8);
          f64(at, places.length).set(places);
          x.fc_narrow_falling(handle, taking.handle, rules.handle, ground.handle, at, places.length / 2);
        },
        pending: () => out(x.fc_narrow_pending(handle)),
        flood: (n) => out(x.fc_narrow_flood(handle, n)),
        forget: () => x.fc_narrow_forget(handle),
        free: () => x.fc_narrow_free(handle),
      };
    },
    // An evening's reading of ground surrounded by the regions' own places (surround.rs): begun on a ground
    // (`begin(ground, numbers)`: false where nothing is looked at), gone on with until it finds ground closed round
    // (`goOn(rules, ground)`: true, and `found()` says what), and the piece of a region a place is in (`nodeAt`).
    surround: () => {
      const handle = x.fc_surround_new();
      return {
        begin: (ground, numbers) => {
          const at = roomFor(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          return x.fc_surround_begin(handle, ground.handle, at, numbers.length) === 1;
        },
        goOn: (rules, ground) => x.fc_surround_go_on(handle, ground.handle, rules.handle) === 1,
        // { held, area: [{ region, index, hold, members (the places it holds, or null for a whole region) }], round:
        // [{ hold, region, count }] }: who holds a piece, and what lies round it, as a hold of the ground and its region.
        found: () => {
          const count = x.fc_surround_found(handle);
          const raw = f64(x.fc_surround_numbers(handle), count).slice();
          const area = [];
          let k = 3;
          for (let n = 0; n < raw[1]; n += 1) {
            const members = raw[k + 3] < 0 ? null : Array.from(raw.subarray(k + 4, k + 4 + raw[k + 3]));
            area.push({ region: raw[k], index: raw[k + 1], hold: raw[k + 2], members });
            k += 4 + (members ? members.length : 0);
          }
          const round = [];
          for (let n = 0; n < raw[2]; n += 1, k += 3) round.push({ hold: raw[k], region: raw[k + 1], count: raw[k + 2] });
          return { held: raw[0] === 1, area, round };
        },
        nodeAt: (ground, region, lng, lat) => x.fc_surround_node_at(handle, ground.handle, region, lng, lat),
        free: () => x.fc_surround_free(handle),
      };
    },
    // Who may take ground where (rules.rs): the run's relations, holders and the story's word, told as tables
    // (`tables(owners, regions)`: made the size asked, the relations cleared, each given to be written in place, good
    // until the next call), and asked of a ground: `ask(ground, what, owner, region)`, what 0 takeable, 1 reclaimable,
    // 2 wholly the owner's side's.
    // What a commander has learnt (planner.rs Policy; planner.js worthOf), as Policy::read reads it: `worth(x,
    // features)` each plan's worth for a reading (the summary's first `features`, then the detail).
    policy: (numbers) => {
      const at = x.fc_alloc(numbers.length * 8 + 8);
      f64(at, numbers.length).set(numbers);
      const handle = x.fc_policy_new(at, numbers.length);
      x.fc_free(at, numbers.length * 8 + 8);
      return {
        worth: (values, features) => {
          const room = roomFor(values.length * 8 + 4096);
          f64(room, values.length).set(values);
          const out = room + values.length * 8;
          const count = x.fc_policy_worth(handle, room, values.length, features, out);
          return Array.from(f64(out, count));
        },
        free: () => x.fc_policy_free(handle),
      };
    },
    rules: () => {
      const handle = x.fc_rules_new();
      return {
        tables: (owners, regions) => {
          x.fc_rules_size(handle, owners, regions);
          return {
            together: u8(x.fc_rules_column(handle, 0), owners * owners),
            hostile: u8(x.fc_rules_column(handle, 1), owners * owners),
            holder: u32(x.fc_rules_column(handle, 2), regions),
            land: u32(x.fc_rules_column(handle, 3), regions),
            sovereign: u32(x.fc_rules_column(handle, 4), regions),
            said: u8(x.fc_rules_column(handle, 5), regions),
            saidTo: u32(x.fc_rules_column(handle, 6), regions),
            barred: u8(x.fc_rules_column(handle, 9), regions),
          };
        },
        // (One owner's row of a relations table, `owners` long, to be written in place: 0 together, 1 hostile, 7 feeds.)
        row: (which, owner, owners) => u8(x.fc_rules_column(handle, which) + owner * owners, owners),
        // (Whether each owner fights, at war or in an incursion: by owner, to be written in place.)
        fights: (owners) => u8(x.fc_rules_column(handle, 8), owners),
        // (`what` 0 takeable, 1 reclaimable, 2 wholly the owner's side's, 3 to 6 whether he may stand there: 3, plus 1
        // falling back, plus 2 trespassing.)
        ask: (ground, what, owner, region) => x.fc_rules_ask(handle, ground.handle, what, owner, region) === 1,
        handle,
        free: () => x.fc_rules_free(handle),
      };
    },
    // A map from its numbers (recording.js packWorld).
    world: (numbers) => {
      const handle = (() => {
        const at = x.fc_alloc(numbers.length * 8);
        f64(at, numbers.length).set(numbers);
        const made = x.fc_world_new(at, numbers.length);
        x.fc_free(at, numbers.length * 8);
        return made;
      })();
      const world = {
        regionAt: (lng, lat) => x.fc_region_at(handle, lng, lat),
        squareAt: (lng, lat) => x.fc_square_at(handle, lng, lat),
        regionAtBatch: (places) => {
          const count = Math.floor(places.length / 2);
          const at = roomFor(count * 16 + count * 4);
          f64(at, count * 2).set(places);
          x.fc_region_at_batch(handle, at, count, at + count * 16);
          return i32(at + count * 16, count).slice();
        },
        regionsNear: (lng, lat, km) => {
          const count = x.fc_regions_near(handle, lng, lat, km);
          return Array.from(i32(x.fc_world_out(handle), count));
        },
        // Of many places ([lng, lat, km, ...]): { regions, offsets }, a place's regions those from its offset up to
        // the next place's.
        regionsNearBatch: (asked) => {
          const count = Math.floor(asked.length / 3);
          const at = roomFor(count * 24);
          f64(at, count * 3).set(asked);
          const total = x.fc_regions_near_batch(handle, at, count);
          return { regions: i32(x.fc_world_out(handle), total).slice(), offsets: i32(x.fc_world_offsets(handle), count + 1).slice() };
        },
        // The map's borders as the tree reads them (bintree.rs mapOf edges).
        edges: () => {
          const count = x.fc_map_edge_count(handle);
          return {
            x0: f64(x.fc_map_edges(handle, 0), count).slice(),
            y0: f64(x.fc_map_edges(handle, 1), count).slice(),
            x1: f64(x.fc_map_edges(handle, 2), count).slice(),
            y1: f64(x.fc_map_edges(handle, 3), count).slice(),
            a: new Uint16Array(memory.buffer, x.fc_map_edges(handle, 4), count).slice(),
            b: new Uint16Array(memory.buffer, x.fc_map_edges(handle, 5), count).slice(),
          };
        },
        // A ground of it as nobody has painted it. `base`: who holds each region in the records, an owner's number
        // each. `trial`: a copy of the war trying a plan (painted coarser, joined never).
        ground: (base, { trial = false } = {}) => {
          const at = roomFor(base.length * 4);
          u32(at, base.length).set(base);
          return groundOf(x.fc_ground_new(handle, at, base.length, trial ? 1 : 0), world);
        },
        // A ground read back from its bytes (ground.write): null where they are not a ground of this map. `treeOnly`:
        // its tree and its holds' owners alone, the rest as a ground is made.
        readGround: (bytes, { treeOnly = false } = {}) => {
          const at = roomFor(bytes.length);
          u8(at, bytes.length).set(bytes);
          const made = x.fc_ground_read(handle, at, bytes.length, treeOnly ? 1 : 0);
          return made ? groundOf(made, world) : null;
        },
        // A triangle named by its code's ground of a region, and a region's whole area, in the finest triangles.
        partOfCode: (code, depth, region) => x.fc_part_of_code(handle, code, depth, region),
        regionCellsOf: (region) => x.fc_region_cells_of(handle, region),
        // A region's box on the flat world, in units: [west, south, east, north].
        regionBox: (region) => {
          const at = roomFor(32);
          x.fc_region_box(handle, region, at);
          return Array.from(f64(at, 4));
        },
        // A world's ground from before the tree, read from its numbers (oldGround.js packOldGround): { holderAt(lng,
        // lat, region, base), regions(), free() }, owners as numbers.
        oldGround: (numbers) => {
          const at = x.fc_alloc(numbers.length * 8);
          f64(at, numbers.length).set(numbers);
          const old = x.fc_old_new(handle, at, numbers.length);
          x.fc_free(at, numbers.length * 8);
          return {
            handle: old,
            holderAt: (lng, lat, region, base) => x.fc_old_holder_at(old, lng, lat, region, base),
            holderOfPlace: (region, place, base) => x.fc_old_holder_of_place(old, region, place, base),
            regions: () => {
              const count = x.fc_old_regions(old);
              return Array.from(i32(x.fc_old_out(old), count));
            },
            free: () => x.fc_old_free(old),
          };
        },
        // Whether a band may cover any of a region: their boxes meet.
        reaches: (region, from, to, breadth) => x.fc_reaches(handle, region, from[0], from[1], to[0], to[1], breadth) === 1,
        // What the map tells of its regions, once (worlds.js regionFacts).
        tellRegions: (numbers) => {
          const at = x.fc_alloc(numbers.length * 8);
          f64(at, numbers.length).set(numbers);
          x.fc_world_regions(handle, at, numbers.length);
          x.fc_free(at, numbers.length * 8);
        },
        // Whether a place lies in one given region.
        inRegion: (region, lng, lat) => x.fc_in_region(handle, region, lng, lat) === 1,
        // The map's links as supply reads them (worlds.js linkFacts), once.
        // The map's sea (sea.rs; waters.js and sealanes.js are its doors), each asked on a taking of the map's measure:
        // told once (`tellSea(numbers)`: sealanes.js seaFacts), then worked out as asked and kept with the map.
        tellSea: (numbers) => {
          const at = x.fc_alloc(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          x.fc_sea_tell(handle, at, numbers.length);
          x.fc_free(at, numbers.length * 8 + 8);
        },
        // Where a formation at sea with nowhere to go makes for (march.js homePort): [lng, lat], or null.
        homePort: (taking, rules, owner, lng, lat) => {
          const count = x.fc_sea_home_port(handle, taking.handle, rules.handle, owner, lng, lat);
          if (count === 0) return null;
          const out = f64(x.fc_world_numbers(handle), 2);
          return [out[0], out[1]];
        },
        sea: {
          // [lng, lat, region, shore, off lng, off lat] each.
          harbours: (taking) => {
            const count = x.fc_sea_harbours(handle, taking.handle);
            return f64(x.fc_world_numbers(handle), count).slice();
          },
          clear: (taking, a, b) => x.fc_sea_clear(handle, taking.handle, a[0], a[1], b[0], b[1]) === 1,
          openAt: (taking, lng, lat) => x.fc_sea_open_at(handle, taking.handle, lng, lat) === 1,
          offshore: (taking, lng, lat, region, km) => {
            x.fc_sea_offshore(handle, taking.handle, lng, lat, region, km);
            const out = f64(x.fc_world_numbers(handle), 2);
            return [out[0], out[1]];
          },
          waterOf: (taking, at) => x.fc_sea_water(handle, taking.handle, at, 0, 0),
          waterAt: (taking, lng, lat) => x.fc_sea_water(handle, taking.handle, -2, lng, lat),
          waterNear: (taking, lng, lat, water, km) => {
            const count = x.fc_sea_water_near(handle, taking.handle, lng, lat, water, km);
            if (count === 0) return null;
            const out = f64(x.fc_world_numbers(handle), 2);
            return [out[0], out[1]];
          },
          // [[lng, lat]...], or null.
          course: (taking, from, to) => {
            const count = x.fc_sea_course(handle, taking.handle, from[0], from[1], to[0], to[1]);
            if (count < 0) return null;
            const out = f64(x.fc_world_numbers(handle), count);
            const points = [];
            for (let at = 0; at < count; at += 2) points.push([out[at], out[at + 1]]);
            return points;
          },
          // { points, km }, or null.
          way: (taking, from, to, near, toward, fromWater, toWater) => {
            const given = (near ? 1 : 0) + (toward ? 2 : 0) + (fromWater === null ? 0 : 4) + (toWater === null ? 0 : 8);
            const count = x.fc_sea_way(handle, taking.handle, from, to, given, near ? near[0] : 0, near ? near[1] : 0, toward ? toward[0] : 0, toward ? toward[1] : 0, fromWater ?? 0, toWater ?? 0);
            if (count < 0) return null;
            const out = f64(x.fc_world_numbers(handle), count);
            const points = [];
            for (let at = 1; at < count; at += 2) points.push([out[at], out[at + 1]]);
            return { points, km: out[0] };
          },
          // The harbour nearest a place (`open` false as the crow flies, true by open water) of the regions `table` says
          // yes to (a Uint8Array by region, or null): its index, or -1.
          harbour: (taking, open, lng, lat, table) => {
            if (!table) return x.fc_sea_harbour(handle, taking.handle, open ? 1 : 0, lng, lat, 0, 0);
            const at = roomFor(table.length + 8);
            u8(at, table.length).set(table);
            return x.fc_sea_harbour(handle, taking.handle, open ? 1 : 0, lng, lat, at, table.length);
          },
          sees: (taking, at) => x.fc_sea_sees(handle, taking.handle, at) === 1,
          // The lanes worked out so far, in the order they were: [[from, [{ to, km }...]]...].
          lanes: () => {
            const count = x.fc_sea_lanes(handle);
            const out = f64(x.fc_world_numbers(handle), count).slice();
            const lanes = [];
            for (let at = 0; at < count;) {
              const from = out[at];
              const many = out[at + 1];
              at += 2;
              const list = [];
              for (let k = 0; k < many; k += 1, at += 2) list.push({ to: out[at], km: out[at + 1] });
              lanes.push([from, list]);
            }
            return lanes;
          },
          // [stretches, shores, rays, corners, legs].
          shore: (taking) => {
            const count = x.fc_sea_shore(handle, taking.handle);
            return Array.from(f64(x.fc_world_numbers(handle), count));
          },
        },
        tellCoasts: (numbers) => {
          const at = x.fc_alloc(numbers.length * 8 + 8);
          f64(at, numbers.length).set(numbers);
          x.fc_world_coasts(handle, at, numbers.length);
          x.fc_free(at, numbers.length * 8 + 8);
        },
        tellLinks: (numbers) => {
          const at = x.fc_alloc(numbers.length * 8);
          f64(at, numbers.length).set(numbers);
          x.fc_world_links(handle, at, numbers.length);
          x.fc_free(at, numbers.length * 8);
        },
        // The places a region is measured at (surround.rs samples_of): a Float64Array [lng, lat, ...] of its own.
        samples: (region) => {
          const count = x.fc_world_samples(handle, region);
          return f64(x.fc_world_numbers(handle), count).slice();
        },
        handle,
        free: () => x.fc_world_free(handle),
      };
      return world;
    },
  };
};
