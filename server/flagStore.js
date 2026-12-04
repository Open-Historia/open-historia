/*! Open Historia — flag library store © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The map-maker's own saved flags — the "My flags" shelf in the editor's flag
// picker, reusable across every map, exactly like "Your basemaps".
//
// Deliberately ONE json file, not basemapStore's meta/payload split. A basemap is
// megabytes, so its picker must list cards without touching the payloads; a flag is
// a 256px PNG (~5-15KB), so the whole library is smaller than a single basemap
// thumbnail sheet and the split would buy nothing but two more files to keep in step.

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { DATA_DIR } from "./dataDir.js";
import { flagValueForStorage } from "./flagSvg.js";
import { validateFlagDataUrl } from "./flagValidation.js";
import { nameId } from "./nameId.js";

const FLAGS_PATH = path.join(DATA_DIR, "flags-library.json");

const readAll = () => {
  try {
    const parsed = JSON.parse(fs.readFileSync(FLAGS_PATH, "utf8"));
    return Array.isArray(parsed?.flags) ? parsed.flags : [];
  } catch {
    return [];
  }
};

const writeAll = (flags) => {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FLAGS_PATH, JSON.stringify({ version: 1, flags }));
};

// Hash server-side and ignore any client-supplied value — the same reasoning as
// basemapStore.js:105-112: trusting a client hash lets a caller poison the dedup
// index so a later genuine upload is silently discarded.
const hashOf = (dataUrl) => crypto.createHash("sha256").update(String(dataUrl)).digest("hex");

// A flag's id, from its name by the game's one rule for an id made from a name
// (nameId.js): a Latin name keeps its slug, a name in another script is its own
// hash instead of "flag". The same rule as the website's (runtime/web/flagStore.js).
const slug = (raw, fallback = "flag") =>
  nameId(raw, (name) => String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48)) || fallback;

// A polity name is an exact key: kept as given, never cut short. One too long
// to be a name is dropped rather than truncated into a different one.
const exactPolity = (value) => (typeof value === "string" && value.length <= 200 ? value : "");

export const listFlags = () => readAll();

export const createFlag = (body = {}) => {
  // An SVG flag is cleaned first (flagSvg.js), as every door that stores a
  // flag does. Then a known image type, real base64, at most 2 MB
  // (flagValidation.js), the same rule as the website's and the app's library.
  const dataUrl = flagValueForStorage(String(body.dataUrl || ""));
  validateFlagDataUrl(dataUrl);
  const flags = readAll();
  const contentHash = hashOf(dataUrl);
  // Same flag already saved: hand back the existing one rather than a duplicate.
  const existing = flags.find((f) => f.contentHash === contentHash);
  if (existing) return existing;

  const base = slug(body.name || body.code);
  let id = base;
  for (let n = 2; flags.some((f) => f.id === id); n += 1) id = `${base}-${n}`;

  const flag = {
    id,
    name: String(body.name || body.code || "Flag").slice(0, 80),
    code: String(body.code || "").toUpperCase().slice(0, 12),
    // The polity the flag is for, exactly as the map names it: `code` above is
    // only an upper-cased 12-character hint, which sharing must not send on.
    polity: exactPolity(body.polity),
    author: String(body.author || "").slice(0, 80),
    dataUrl,
    contentHash,
    // Provenance, mirroring basemapStore: { community: true, url } marks a flag
    // that came FROM the hub, so publishing a scenario doesn't offer it back to
    // the community as if it were new. Null for a flag the map-maker uploaded.
    source: body.source && typeof body.source === "object" ? JSON.parse(JSON.stringify(body.source)) : null,
    createdAt: new Date().toISOString(),
  };
  writeAll([flag, ...flags]);
  return flag;
};

export const deleteFlag = (id) => {
  // No path traversal surface here: ids only ever index into one json file, they
  // never become a filename (which is why this store needs no containment guard).
  const wanted = String(id ?? "");
  const flags = readAll();
  writeAll(flags.filter((f) => f.id !== wanted));
  return { id: wanted, deleted: true };
};
