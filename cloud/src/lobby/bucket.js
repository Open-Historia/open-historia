/*! Open Historia — token buckets for the public lobby © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every rate limit in the lobby is one of these: a bucket holds up to `burst`
// tokens and refills at `rate` a second, and each thing that is limited takes
// one. A burst is allowed (a page that opens and lists, hosts and asks for TURN
// all at once); a stream is not.
//
// Ported from server-mp/src/bucket.js unchanged. In the Durable Object the
// buckets live in memory only: when the object hibernates they are gone, and
// the next wake starts them full (LobbyDO.js says why that is acceptable).
//
// Time comes from the caller, so tests can hold the clock still. A clock that
// steps backwards refills nothing rather than draining the bucket.

export const createBucket = ({ rate, burst, at }) => {
  let tokens = burst;
  let last = at;
  const refill = (now) => Math.min(burst, tokens + (Math.max(0, now - last) / 1000) * rate);
  return {
    take(now) {
      tokens = refill(now);
      last = now;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
    // Whether take would succeed, without taking: a request limited by
    // several buckets checks them all first, so one that is refused by one
    // bucket spends nothing from the others.
    ready(now) {
      return refill(now) >= 1;
    },
    // Back to full by `now`, so it holds nothing worth remembering.
    full(now) {
      return refill(now) >= burst;
    },
    // New limits for a bucket sized by something that changed (a room's
    // seats). What was already spent stays spent: shrinking and growing it back
    // does not refill it.
    resize(now, next) {
      tokens = refill(now);
      last = now;
      rate = next.rate;
      burst = next.burst;
      tokens = Math.min(tokens, burst);
    },
  };
};

// Buckets by key (an address, say), each made on first use. There is no
// heartbeat here to prune them on a schedule, so a table prunes itself: when it
// reaches `max` keys it first forgets the buckets that are full again (they
// hold nothing worth keeping), and only if that frees nothing does it start
// afresh rather than grow without end.
export const createBucketTable = ({ rate, burst, max = 50_000 }) => {
  const buckets = new Map();
  const prune = (at) => {
    for (const [key, bucket] of buckets) if (bucket.full(at)) buckets.delete(key);
  };
  return {
    get(key, at) {
      let bucket = buckets.get(key);
      if (!bucket) {
        if (buckets.size >= max) {
          prune(at);
          if (buckets.size >= max) buckets.clear();
        }
        bucket = createBucket({ rate, burst, at });
        buckets.set(key, bucket);
      }
      return bucket;
    },
    prune,
    get size() {
      return buckets.size;
    },
  };
};
