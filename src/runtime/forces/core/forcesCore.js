/*! Open Historia — forces: the engine's core in Rust, loaded as WebAssembly © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine is moving to one core in Rust that every version of the game
// shares (crates/forces-core, docs/forces-rust-core.md): WebAssembly here, native
// code in the Godot app. This file loads the module and gives its functions as
// plain JavaScript ones. Nothing of the engine calls it yet: each part of the
// core is first held bit for bit to the JavaScript it is the twin of
// (forcesCore.test.js), and the engine is moved over to it a part at a time.
//
//   const core = await instantiateForcesCore(bytes)     the module's bytes (a build's own file)
//   core.kmBetween(lngA, latA, lngB, latB)              the globe's sums, one at a time...
//   core.kmBetweenBatch(places)                         ...or many at once (a call into the module
//                                                       costs more than most of these sums do)
//   const world = core.world(packWorld(atlas))          a map (recording.js packWorld)
//   world.regionAt(lng, lat)
//   const ground = world.ground(base)                   a ground of it: `base` an owner's number a region
//   ground.claim(owner, from, to, km, regions, more, takes)
//   ground.tick()
//   ground.field("hold")                                the tree's own arrays, looked at where they lie
//
// Owners are whole numbers here (0 nobody): the core is told no names.
//
// Pure, and runs in a page, a worker and bare node alike: it is handed the
// module's bytes and reads no file itself (forcesCoreNode.js does, in node).

const FIELD = { kid: [0, Int32Array, 1], up: [1, Int32Array, 1], nb: [2, Int32Array, 3], ax: [3, Int32Array, 1], ay: [4, Int32Array, 1], dir: [5, Uint8Array, 1], depth: [6, Uint8Array, 1], reg: [7, Uint16Array, 1], hold: [8, Uint16Array, 1], flag: [9, Uint8Array, 1] };

// The door's number this file was written against (crates/forces-core/src/ffi.rs fc_version).
export const FORCES_CORE_VERSION = 1;

export const instantiateForcesCore = async (source) => {
  const bytes = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
  const { exports: x } = await WebAssembly.instantiate(bytes, {});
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
      // A list of whose ground a painter may take (a 1 or 0 for each owner's number): its number, for claim.
      takes: (may) => {
        const at = roomFor(may.length);
        u8(at, may.length).set(may);
        return x.fc_takes_add(session, at, may.length);
      },
      // A band taken. Returns { painted, changed }: the leaves it painted and the regions it changed.
      claim: (owner, from, to, breadth, regions, more = null, takes = -1) => {
        const moreCount = more ? more.length : 0;
        const at = roomFor(moreCount * 8 + regions.length * 4);
        if (moreCount) f64(at, moreCount).set(more);
        i32(at + moreCount * 8, regions.length).set(regions);
        const painted = x.fc_claim(session, owner, from[0], from[1], to[0], to[1], breadth, at + moreCount * 8, regions.length, at, moreCount, takes);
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
      free: () => x.fc_ground_free(session),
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
        regionsNear: (lng, lat, km) => Array.from(i32(x.fc_world_out(handle), x.fc_regions_near(handle, lng, lat, km))),
        // Of many places ([lng, lat, km, ...]): { regions, offsets }, a place's regions those from its offset up to
        // the next place's.
        regionsNearBatch: (asked) => {
          const count = Math.floor(asked.length / 3);
          const at = roomFor(count * 24);
          f64(at, count * 3).set(asked);
          const total = x.fc_regions_near_batch(handle, at, count);
          return { regions: i32(x.fc_world_out(handle), total).slice(), offsets: i32(x.fc_world_offsets(handle), count + 1).slice() };
        },
        // The map's borders as the tree reads them (bintree.js mapOf edges).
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
        free: () => x.fc_world_free(handle),
      };
      return world;
    },
  };
};
