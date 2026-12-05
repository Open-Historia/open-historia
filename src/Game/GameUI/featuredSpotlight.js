/*! Open Historia - local presentation of the checked curated catalogue. */
export const FEATURED_LIMIT = 5;
export const FEATURED_STORAGE_KEY = "oh-featured-spotlight-v1";

export function curatedFeaturedPosts(posts) {
  const seen = new Set();
  return (posts || []).filter(post => {
    if (!post?.pinned || !post.bundleUrl || !post.releaseUrl || !Number.isSafeInteger(post.id) || post.id <= 0 || seen.has(post.id)) return false;
    seen.add(post.id);
    return true;
  }).slice(0, FEATURED_LIMIT);
}

const shuffled = (values, random) => {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.max(0, Math.floor(random() * (i + 1))));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

// One instance per renderer launch, not per mount, search or catalogue refresh.
// Only checked issue IDs are persisted; the checked index remains authoritative.
export function createFeaturedSpotlight({storage, random = Math.random} = {}) {
  let current = null, state = null;
  try {
    const saved = JSON.parse(storage?.getItem(FEATURED_STORAGE_KEY) || "null");
    if (saved && Array.isArray(saved.ids) && saved.ids.length <= FEATURED_LIMIT && saved.ids.every(id => Number.isSafeInteger(id) && id > 0) &&
      new Set(saved.ids).size === saved.ids.length && saved.ids.includes(saved.last) &&
      Array.isArray(saved.remaining) && saved.remaining.length <= FEATURED_LIMIT &&
      new Set(saved.remaining).size === saved.remaining.length &&
      saved.remaining.every(id => saved.ids.includes(id) && id !== saved.last)) state = saved;
  } catch { /* Storage is optional; the session remains stable. */ }
  const save = () => {
    try { storage?.setItem(FEATURED_STORAGE_KEY, JSON.stringify(state)); } catch { /* Unavailable storage is not a catalogue failure. */ }
  };
  return posts => {
    const candidates = curatedFeaturedPosts(posts);
    if (!candidates.length) return [];
    const ids = candidates.map(post => post.id).sort((a,b) => a-b);
    const sameSet = state && ids.length === state.ids.length && ids.every((id,i) => id === state.ids[i]);
    if (current !== null && ids.includes(current)) {
      if (!sameSet) {
        state = { ids, last: current, remaining: shuffled(ids.filter(id => id !== current), random) };
        save();
      }
    } else {
      const last = state?.last;
      let remaining = sameSet ? [...state.remaining] : [];
      if (!remaining.length) remaining = shuffled(ids, random);
      if (remaining.length > 1 && remaining[0] === last) [remaining[0], remaining[1]] = [remaining[1], remaining[0]];
      current = remaining.shift();
      state = { ids, last: current, remaining };
      save();
    }
    return [candidates.find(post => post.id === current), ...candidates.filter(post => post.id !== current)];
  };
}
let rotation;
export function featuredForLaunch(posts) {
  if (!rotation) {
    let storage;
    try { storage = globalThis.localStorage; } catch { /* private or restricted context */ }
    rotation = createFeaturedSpotlight({ storage });
  }
  return rotation(posts);
}
