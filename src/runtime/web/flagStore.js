/*! Open Historia — web flag library store © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Browser port of server/flagStore.js. Backs /api/flags* in web mode so the editor's
// "My flags" shelf works identically on the website and the download.
//
// One record per flag in its own `flags` object store — the same shape every other
// collection here uses (scenarios, games, basemapMeta). The `kv` store is for small
// singletons (manifests, ui-settings); a growing library kept there would mean
// rewriting the entire set on every save.
//
// Hash canonicalization must stay identical to server/flagStore.js (sha256 of the
// data URL), or the same flag dedupes on the download and duplicates on the website.

import { STORES, idbGetAll, idbPut, idbDelete } from "./idb.js";
import { serializeByKey } from "./writeQueue.js";
// The shared SHA-256 (runtime/sha256.js): WebCrypto on the website, pure JS in
// the Android app, whose http origin has no crypto.subtle — a flag upload
// there used to throw right here.
import { sha256Hex } from "../sha256.js";
// The same rule as the desktop library, so a flag one build keeps the other does too.
import { flagValueForStorage } from "../../../server/flagSvg.js";
import { validateFlagDataUrl } from "../../../server/flagValidation.js";
import { nameId } from "../../../server/nameId.js";

// Same rule as server/flagStore.js: the game's one rule for an id made from a
// name (server/nameId.js).
const slug = (raw, fallback = "flag") =>
  nameId(raw, (name) => String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48)) || fallback;

// Same rule as server/flagStore.js: a polity name is kept exactly, or dropped.
const exactPolity = (value) => (typeof value === "string" && value.length <= 200 ? value : "");

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Newest first, matching the server's [new, ...rest] order so both builds list the
// library the same way.
const listFlags = async () => {
  const all = await idbGetAll(STORES.flags);
  return all.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
};

const createFlag = (body = {}) => serializeByKey("flags", async () => {
  // An SVG flag is cleaned first (server/flagSvg.js), as on the desktop.
  const dataUrl = flagValueForStorage(String(body.dataUrl || ""));
  validateFlagDataUrl(dataUrl);
  const flags = await listFlags();
  const contentHash = await sha256Hex(dataUrl);
  const existing = flags.find((f) => f.contentHash === contentHash);
  if (existing) return existing;

  const base = slug(body.name || body.code);
  let id = base;
  for (let n = 2; flags.some((f) => f.id === id); n += 1) id = `${base}-${n}`;

  const flag = {
    id,
    name: String(body.name || body.code || "Flag").slice(0, 80),
    code: String(body.code || "").toUpperCase().slice(0, 12),
    polity: exactPolity(body.polity),
    author: String(body.author || "").slice(0, 80),
    dataUrl,
    contentHash,
    // See server/flagStore.js — marks a flag installed from the community hub so
    // it isn't re-offered to the hub when a scenario using it is published.
    source: body.source && typeof body.source === "object" ? JSON.parse(JSON.stringify(body.source)) : null,
    createdAt: new Date().toISOString(),
  };
  await idbPut(STORES.flags, flag);
  return flag;
});

const deleteFlag = (id) => serializeByKey("flags", async () => {
  await idbDelete(STORES.flags, String(id ?? ""));
  return { id, deleted: true };
});

// Router entry: /api/flags  and  /api/flags/:id
export const handleFlags = async ({ method, segments, body }) => {
  if (segments.length === 0 && method === "GET") return jsonResponse(await listFlags());
  if (segments.length === 0 && method === "POST") {
    try {
      return jsonResponse(await createFlag(body ?? {}), 201);
    } catch (error) {
      return jsonResponse({ error: error.message }, 400);
    }
  }
  if (segments.length === 1 && method === "DELETE") {
    return jsonResponse(await deleteFlag(decodeURIComponent(segments[0])));
  }
  return jsonResponse({ error: "Unsupported flag request." }, 404);
};
