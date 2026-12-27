/*! Open Historia — forces: the cores a war's theatres are fought on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The theatres of a war (theatres.js) fought each on a core of its own: a pool of workers, each sent the map once,
// and then a theatre's run at a time as it is free. What a worker answers is the theatre's part; the war is the same
// war on one core or on sixteen (theatres.js runTheatres), and what a worker could not fight (it failed, or none could
// be had) the caller fights itself.
//
//   theatreThreadsOf({ cores, memoryGb, theatres, most })   how many cores fight a war's theatres: none (a turn's
//                    war is then the one run: forcesTurnCore.js theatresAllowed) on a machine of fewer than three, or where the memory has no
//                    room for two theatres' runs at once, or is not told; never more than there are theatres
//   createTheatrePool({ size, spawn, map, idleMs })
//     size     how many workers at most (theatreThreadsOf): each made when a run first waits for one
//     spawn    (index) => a worker: { postMessage(message), terminate() }, its messages to its onmessage and its
//              failures to its onerror (theatrePoolNode.js: node's worker_threads; Game/AI/forcesApply.js's turn worker:
//              Web Workers)
//     map      { key, regions, options }: what each worker builds the map from (atlas.js buildAtlas), sent as
//              { kind: "map", key, regions, options } once a worker
//     idleMs   how long the workers are kept with nothing to do (and what they keep: a forecast's checkpoints, for the
//              applied run of the same turn): their memory is given back after, and they are made again when next needed
//   pool.start(message, { at, onDay })   { done, abort }: `done` a Promise of the worker's answer to { ...message, id }:
//              { value, at } (`at`: the worker it ran on; asked for by `at` where it is still the one it was, else the
//              first free). A worker answers { kind: "day", id, ... } as it goes (onDay), then { kind: "done", id, value }
//              or { kind: "failed", id, error }; `abort()` takes it out of the queue, or tells its worker
//              { kind: "abort", id }
//   pool.run(message, options)   the same, its `done`
//   pool.size  how many cores it may fight on: a worker lost is made again (until LOSSES_MOST are), and 0 once closed
//   pool.letGo()   the workers with nothing to do ended, their memory given back at once (made again when next needed),
//              and those still at work told { kind: "forget" }
//   pool.post(message)   the message to every worker there is (a forecast's checkpoints let go)
//   pool.close()
//
// Pure of any platform: the caller spawns the workers.

// How much memory a theatre's run is given, in gigabytes: the map, and a world war's theatre at its height (measured at
// 280 to 1000 MB a theatre of the world's five wars), with what a worker of its own costs besides.
export const THEATRE_GB = 1;
// How much of the device's memory a war's theatres may take between them: the game, its map and the rest of the machine
// need the others. (All but two gigabytes of it was theirs: eight workers on a machine of 16 GB, some 3 GB of them at a
// quiet war's first turn.)
export const THEATRES_SHARE = 1 / 4;
// The most cores a war's theatres are fought on, whatever the memory: they all live in the page's own process, and
// Chromium gives every JavaScript heap of a process together four gigabytes and no more.
export const THEATRE_CORES_MOST = 4;
export const theatreThreadsOf = ({ cores = 1, memoryGb = null, theatres = Infinity, most = THEATRE_CORES_MOST } = {}) => {
  const count = Math.floor(Number(cores) || 0);
  // (One core is the page's, or the machine's other work: the rest fight.)
  const free = count >= 3 ? count - 1 : 0;
  // (And no more than the memory has room for: where it is not told, none is taken to be there.)
  const room = Number(memoryGb) > 0 ? Math.floor((Number(memoryGb) * THEATRES_SHARE) / THEATRE_GB) : 0;
  const threads = Math.max(0, Math.min(free, room, Math.floor(Number(theatres) || 0), Math.max(0, Math.floor(Number(most) || 0))));
  return threads >= 2 ? threads : 0;
};

// Workers that fail this many times are not made again: the caller fights its theatres itself.
const LOSSES_MOST = 3;

export const createTheatrePool = ({ size = 2, spawn = null, map = null, idleMs = 60000 } = {}) => {
  // (Fewer from when one could not be made.)
  let most = Math.max(0, Math.floor(Number(size) || 0));
  let workers = [];
  const queue = [];
  let made = 0;
  let losses = 0;
  // (Each worker's place, never given twice: a worker made in place of a lost one is another, without what it kept.)
  let spawned = 0;
  let resting = null;
  let closed = typeof spawn !== "function" || most < 1 || !map;

  const end = (worker) => {
    worker.gone = true;
    try {
      worker.core.terminate();
    } catch {
      // (gone already)
    }
    if (worker.job) worker.job.reject(new Error("The theatre's worker was let go."));
  };
  const letGo = () => {
    for (const worker of workers) end(worker);
    workers = [];
  };
  const rest = () => {
    if (resting) clearTimeout(resting);
    resting = null;
    if (!(idleMs > 0) || workers.length === 0) return;
    resting = setTimeout(() => {
      resting = null;
      if (queue.length === 0 && workers.every((worker) => !worker.job)) letGo();
    }, idleMs);
    resting?.unref?.();
  };
  // A worker made, and sent the map at once.
  const make = () => {
    const worker = { core: spawn(spawned), at: spawned, job: null, gone: false };
    spawned += 1;
    worker.core.onmessage = (event) => heard(worker, event?.data);
    worker.core.onerror = (error) => lost(worker, error);
    worker.core.onmessageerror = (error) => lost(worker, error);
    worker.core.postMessage({ kind: "map", key: map.key, regions: map.regions, options: map.options ?? {} });
    workers.push(worker);
    return worker;
  };
  // A worker lost: what it was fighting is fought again on another (or by the caller, where none is left), and another
  // is made in its place: left one short, the pool still said it had `size` cores, and a war split into theatres for
  // them was fought one theatre after another on those left, which costs more than the one run.
  const lost = (worker, error) => {
    if (worker.gone) return;
    worker.gone = true;
    losses += 1;
    try {
      worker.core.terminate();
    } catch {
      // (gone already)
    }
    const job = worker.job;
    worker.job = null;
    workers = workers.filter((other) => other !== worker);
    if (losses >= LOSSES_MOST) {
      closed = true;
      letGo();
      for (const waiting of queue.splice(0)) waiting.reject(error ?? new Error("No worker could fight the theatre."));
      if (job) job.reject(error ?? new Error("The theatre's worker failed."));
      return;
    }
    if (job) job.reject(error ?? new Error("The theatre's worker failed."));
    try {
      make();
    } catch {
      // (None could be made: the pool is as many as are left, `size`.)
      most = workers.length;
    }
    if (workers.length === 0) {
      closed = true;
      for (const waiting of queue.splice(0)) waiting.reject(error ?? new Error("No worker could fight the theatre."));
      return;
    }
    serve();
  };
  const heard = (worker, data) => {
    const job = worker.job;
    if (!job || data?.id !== job.id) return;
    if (data.kind === "day") {
      job.onDay?.(data);
      return;
    }
    worker.job = null;
    if (data.kind === "done") job.resolve({ value: data.value, at: worker.at });
    else job.reject(Object.assign(new Error(String(data?.error ?? "The theatre's run failed.")), { aborted: data?.aborted === true }));
    serve();
  };
  // A worker made for each run waiting that none is free for, up to `most` (and again after they were let go): as many
  // as there are theatres to fight at once, and no more. False where none can be had at all.
  const staff = () => {
    const anyones = queue.filter((waiting) => waiting.at === null || !workers.some((other) => other.at === waiting.at)).length;
    let wanted = anyones - workers.filter((worker) => !worker.job).length;
    while (wanted > 0 && workers.length < most) {
      try {
        make();
      } catch {
        most = workers.length;
      }
      wanted -= 1;
    }
    if (workers.length === 0) closed = true;
    return !closed;
  };
  // Each free worker given the first waiting run that asked for it, else the first waiting that asked for none or for
  // one no longer there.
  const serve = () => {
    for (const worker of workers) {
      if (worker.job || worker.gone) continue;
      let pick = queue.findIndex((waiting) => waiting.at === worker.at);
      if (pick < 0) pick = queue.findIndex((waiting) => waiting.at === null || !workers.some((other) => other.at === waiting.at));
      if (pick < 0) continue;
      const [job] = queue.splice(pick, 1);
      worker.job = job;
      try {
        worker.core.postMessage({ ...job.message, id: job.id });
      } catch (error) {
        worker.job = null;
        job.reject(error);
      }
    }
    if (queue.length === 0 && workers.every((worker) => !worker.job)) rest();
  };
  return {
    // (How many cores there may be: they are made as runs wait for them, and fewer where one could not be made.)
    get size() {
      return closed ? 0 : most;
    },
    start: (message, { at = null, onDay = null } = {}) => {
      made += 1;
      const id = made;
      let job = null;
      const done = new Promise((resolve, reject) => {
        if (closed) {
          reject(new Error("No worker can be had."));
          return;
        }
        if (resting) clearTimeout(resting);
        resting = null;
        job = { id, message, at: Number.isInteger(at) ? at : null, onDay, resolve, reject };
        queue.push(job);
        if (!staff()) {
          for (const waiting of queue.splice(0)) waiting.reject(new Error("No worker can be had."));
          return;
        }
        serve();
      });
      // (Called off: taken out of the queue, or its worker told to stop at the end of its day.)
      const abort = () => {
        if (!job) return;
        const waiting = queue.indexOf(job);
        if (waiting >= 0) {
          queue.splice(waiting, 1);
          job.reject(Object.assign(new Error("The theatre's run was called off."), { aborted: true }));
          return;
        }
        const worker = workers.find((one) => one.job === job);
        if (worker) {
          try {
            worker.core.postMessage({ kind: "abort", id });
          } catch {
            // (A worker that cannot be told finishes its run, and is not waited for.)
          }
        }
      };
      return { done, abort };
    },
    run(message, options) {
      return this.start(message, options).done;
    },
    post: (message) => {
      for (const worker of workers) {
        try {
          worker.core.postMessage(message);
        } catch {
          // (A worker that cannot be told is no worse for it.)
        }
      }
    },
    letGo: () => {
      const idle = workers.filter((worker) => !worker.job);
      workers = workers.filter((worker) => worker.job);
      for (const worker of idle) end(worker);
      for (const worker of workers) {
        try {
          worker.core.postMessage({ kind: "forget" });
        } catch {
          // (A worker that cannot be told is no worse for it.)
        }
      }
    },
    close: () => {
      closed = true;
      if (resting) clearTimeout(resting);
      resting = null;
      for (const waiting of queue.splice(0)) waiting.reject(new Error("The theatres' pool was closed."));
      letGo();
    },
  };
};
