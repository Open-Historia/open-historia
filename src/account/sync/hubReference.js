/*! Open Historia — syncing by reference what the community hub already holds © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The owner, 2026-12-07: "can scenarios be synced by downloading from the ws
// repo to save? can other stuff be done that way too? make it so it doesnt add
// to the import counter to do that".
//
// A scenario that came from the community hub and was not changed is not
// uploaded. What syncs is a small reference, sealed in the vault like
// everything else: the post, the checked copy in the hub's releases it was
// downloaded from, and the fingerprint of the scenario's content as the
// sending device has it. Another device reads the reference and downloads the
// file from the hub itself, through the same reader and the same import an
// ordinary install goes through (their checks, their cleaners, their limits).
//
// "The same scenario" is decided by CONTENT, never by a mark. A scenario's
// link to a post (hubOrigin) and its "edited" stamp are records the stores
// keep, and a file a player imports can carry a link it has no right to. So:
//   - the fingerprint is of what a device's store EXPORTS for the scenario
//     (its data and its assets, keys in order; not its name, dates or ids).
//     A store fills in what a hub file leaves out, so an export is not the
//     file byte for byte; but two installs of one file export the same
//     content (hubReferenceStore.test.js holds the desktop's store to that);
//   - the receiving device imports the hub's file, exports what it became,
//     and compares fingerprints. Equal: it has exactly what the other device
//     had. Different, for whatever reason (the post was updated, the other
//     device's copy was edited without a mark, the link was never true, or
//     this kind of device stores it differently): the hub's file is NOT kept
//     in its place. The sync says so and marks the item in the account
//     (`refuted`), and the device that has the scenario uploads its own copy
//     at its next sync. The same when the post is gone.
//   - the "edited" mark is only ever a shortcut the safe way: a marked copy
//     is uploaded without asking the hub anything.
// What this leaves, said plainly: until another device has restored a
// reference, nobody has checked it. A copy changed without the store marking
// it, on the only device that ever syncs, is in the account as a reference to
// the post, not as the changed copy.
//
// The import counter: every download made here is a download "again"
// (hubPosts.js downloadHubScenario: the copy whose downloads the hub does not
// count, and no report to the counter). sources.js asks for it in one place
// and no other way, and hubReference.test.js fails if a sync ever reports an
// import.

import { sha256 } from "@noble/hashes/sha2.js";
import { toBase64Url } from "../wire.js";

// JSON with every object's keys in order: the same content is the same text
// wherever it was read.
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
};

// A scenario's content as a store exports it: its data and its assets. Not
// its head (the name, the dates, the ids and the link to the post are each
// device's own).
export const scenarioFingerprint = (bundle) => {
  const content = { assets: sorted(bundle?.assets ?? {}), data: sorted(bundle?.data ?? {}) };
  return toBase64Url(sha256(new TextEncoder().encode(JSON.stringify(content))));
};

// What a reference says: enough to fetch the post's file again (the post,
// its file as the post names it, the checked copy that was installed), and
// the fingerprint of the scenario it became.
export const hubReferenceOf = (origin, hash) => {
  if (!origin || typeof origin !== "object" || !origin.release || !hash) return null;
  const postId = Number(origin.postId);
  if (!Number.isInteger(postId) || postId <= 0 || !origin.bundleUrl) return null;
  return {
    postId,
    bundleUrl: String(origin.bundleUrl),
    release: String(origin.release),
    hash: String(hash),
    ...(origin.title ? { title: String(origin.title) } : {}),
    ...(origin.author ? { author: String(origin.author) } : {}),
    ...(origin.syncedAt ? { syncedAt: String(origin.syncedAt) } : {}),
  };
};
