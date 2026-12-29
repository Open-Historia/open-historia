/*
 * Open Historia — polity flag resolver / mutable campaign flag state.
 *
 * Political identity is a stable polity key. A flag is presentation state attached
 * to that lineage, not to a modern ISO/GADM code and not to the current display
 * name. mapRefs are used only as a stock-image fallback when the scenario has not
 * assigned a custom flag.
 */
import COUNTRY_NAMES from "./generated/countryNames.js";
import { JSON_URLS, readJson } from "./assets.js";
import { mutateFlagsState } from "./gameState.js";
import { modernFlagKey } from "./modernDayFlags.js";
import { flagImageUrlFromGid } from "./countryFlags.js";
import { buildPolityIdentityIndex, resolvePolityIdentity, resolveStockCountryCode } from "./polityIdentity.js";
import { inSharedGame, requestFromHost } from "../multiplayer/client/sharedGameBridge.js";
import { flagValueForStorage } from "../../server/flagSvg.js";
import { drawableFlag } from "./flagDoor.js";
import { flagForPlayers } from "./flagPicture.js";

const str = (value) => String(value ?? "").trim();
const norm = (value) => str(value).toLowerCase();

const STOCK_CODES_BY_NAME = (() => {
  const out = new Map();
  for (const [code, name] of Object.entries(COUNTRY_NAMES)) {
    const key = norm(name);
    if (!key) continue;
    const list = out.get(key) || [];
    list.push(str(code).toUpperCase());
    out.set(key, list);
  }
  return out;
})();

const flagIndexCache = new WeakMap();
const flagIndex = (flags) => {
  if (!flags || typeof flags !== "object" || Array.isArray(flags)) return new Map();
  const cached = flagIndexCache.get(flags);
  if (cached) return cached;
  const index = new Map();
  for (const [key, value] of Object.entries(flags)) {
    if (!str(key) || !str(value)) continue;
    index.set(norm(key), { key, value });
  }
  flagIndexCache.set(flags, index);
  return index;
};

const uniqueResolvedIdentity = (polity, world, givenIdentityIndex = null) => {
  const input = typeof polity === "string" ? { name: polity } : (polity || {});
  const directKey = str(input.polityKey || input.identityKey);
  if (directKey && world?.polityOverrides?.[directKey]) return directKey;

  const tokens = [input.name, input.code]
    .map(str)
    .filter(Boolean);
  const found = new Set();
  // (One index for both names: building it reads every region's owner.)
  let identityIndex = givenIdentityIndex;
  for (const token of tokens) {
    identityIndex ??= buildPolityIdentityIndex(world);
    const result = resolvePolityIdentity(token, world, {
      allowUnknown: false,
      requireActive: false,
      allowStockBase: true,
      identityIndex,
    });
    if (result.resolved) found.add(result.resolved);
  }
  return found.size === 1 ? [...found][0] : "";
};

const stockCodesFor = (polity) => {
  const input = typeof polity === "string" ? { name: polity } : (polity || {});
  const codes = new Set();
  for (const candidate of [input.code, input.name]) {
    const code = modernFlagKey(candidate) || resolveStockCountryCode(candidate);
    if (code) codes.add(code);
  }
  return [...codes];
};

// Resolve a standard built-in flag from polity-record metadata without
// confusing that presentation fallback with political identity.
//
// record.code is the strongest bridge because the Workshop/importer can preserve
// an explicit stock country code there. Older imported maps may predate that
// field, so name/alias fallback is allowed only when every resolvable candidate
// points to the SAME built-in flag. Ambiguous historical/composite identities
// therefore still require an authored flag or mapRef.
const stockFlagForRecord = (record) => {
  if (!record || typeof record !== "object") return null;

  const candidates = [
    record.code,
    record.name,
    ...(Array.isArray(record.aliases) ? record.aliases : []),
  ].map(str).filter(Boolean);

  const codes = new Set();
  for (const candidate of candidates) {
    const code = modernFlagKey(candidate) || resolveStockCountryCode(candidate);
    if (code) codes.add(code);
  }

  if (codes.size !== 1) return null;
  const mapCode = [...codes][0];
  const imageUrl = flagImageUrlFromGid(mapCode);
  return imageUrl
    ? {
        imageUrl,
        mapCode,
        source: "stock-record-identity",
      }
    : null;
};

const customFlagForCandidates = (flags, candidates) => {
  const index = flagIndex(flags);
  for (const candidate of candidates) {
    const hit = index.get(norm(candidate));
    if (hit?.value) return { imageUrl: hit.value, key: hit.key };
  }
  return null;
};

// `identityIndex`: the world's (polityIdentity.js buildPolityIdentityIndex), for a caller resolving many flags at once.
//
// A chosen flag (flags.json, or the flag on the polity's record) is handed out
// only as the flag door makes it (runtime/flagDoor.js drawableFlag): an SVG one
// cleaned again, so a save from before the cleaner or a file from elsewhere is
// never drawn as it came; null when it must not be drawn (the cleaner refuses
// it, or it is an address other than a built-in flag's). A chosen flag that is
// refused is still the answer: nothing falls back to the value as written.
export const resolvePolityFlag = ({ polity, world, flags = {}, identityIndex = null } = {}) => {
  const input = typeof polity === "string" ? { name: polity } : (polity || {});
  const polityKey = uniqueResolvedIdentity(input, world, identityIndex);
  const record = polityKey ? world?.polityOverrides?.[polityKey] : null;

  const custom = customFlagForCandidates(flags, [
    polityKey,
    record?.name,
    ...(Array.isArray(record?.aliases) ? record.aliases : []),
    input.name,
    input.code,
  ]);
  if (custom) {
    return {
      imageUrl: drawableFlag(custom.imageUrl),
      polityKey: polityKey || custom.key,
      source: "custom",
    };
  }

  if (str(record?.flag)) {
    return {
      imageUrl: drawableFlag(str(record.flag)),
      polityKey,
      source: "legacy-polity",
    };
  }

  const mapRefs = Array.isArray(record?.mapRefs?.gadm0)
    ? [...new Set(record.mapRefs.gadm0.map((code) => str(code).toUpperCase()).filter(Boolean))]
    : [];

  // A single explicit base reference is safe as an asset fallback. Multiple refs
  // can be legitimate for composite/fantasy polities, but choosing one flag would
  // be arbitrary, so those require an authored flag instead.
  if (mapRefs.length === 1) {
    const imageUrl = flagImageUrlFromGid(mapRefs[0]);
    if (imageUrl) {
      return {
        imageUrl,
        mapCode: mapRefs[0],
        polityKey,
        source: "map-ref",
      };
    }
  }

  // A declared polity record does not mean "no standard flag". Modern/custom
  // maps legitimately create stable polity records for names, aliases, colours,
  // tags and ownership while still using OpenHistoria's built-in national flag.
  //
  // Custom/legacy flags and explicit mapRefs already won above. At this point an
  // unambiguous stock bridge is only a presentation fallback; it never changes
  // the polity's stable identity.
  if (record) {
    const stock = stockFlagForRecord(record);
    if (stock?.imageUrl) {
      return {
        ...stock,
        polityKey,
      };
    }
  } else {
    // Ordinary stock scenarios have no declared polity record at all. Preserve
    // their existing native built-in flag path unchanged.
    const stockCodes = stockCodesFor(input);
    if (stockCodes.length === 1) {
      const imageUrl = flagImageUrlFromGid(stockCodes[0]);
      if (imageUrl) {
        return {
          imageUrl,
          mapCode: stockCodes[0],
          polityKey: polityKey || str(input.name) || str(input.code),
          source: "stock",
        };
      }
    }
  }

  return {
    imageUrl: null,
    polityKey,
    source: "none",
  };
};

// A landless polity's flag: only one chosen for it (flags.json, or the flag on
// its record) — never one derived from a code (map-ref, stock, the record's
// stock bridge), since a stateless actor is not the country its code resolves
// to. A faction or group the player founds is landless and keeps the flag they
// picked for it.
export const resolveChosenPolityFlag = (args = {}) => {
  const resolved = resolvePolityFlag(args);
  if (resolved.source === "custom" || resolved.source === "legacy-polity") return resolved;
  return { imageUrl: null, polityKey: resolved.polityKey, source: "none" };
};

export const canonicalizeFlagMap = (flags, world) => {
  const source = flags && typeof flags === "object" && !Array.isArray(flags) ? flags : {};
  const out = {};
  for (const [rawKey, value] of Object.entries(source)) {
    if (!str(rawKey) || !str(value)) continue;
    const resolved = resolvePolityIdentity(rawKey, world, {
      allowUnknown: false,
      requireActive: false,
      allowStockBase: true,
    });
    const key = resolved.resolved || rawKey;
    // Stable/canonical keys win collisions over a stale alias encountered later.
    if (!(key in out) || norm(rawKey) === norm(key)) out[key] = value;
  }
  return out;
};

export const resolveWritablePolityKey = (polity, world) => {
  const resolved = uniqueResolvedIdentity(polity, world);
  if (resolved) return resolved;
  const raw = typeof polity === "string"
    ? str(polity)
    : str(polity?.polityKey || polity?.name || polity?.code);
  return raw;
};

// `fence`: the entry of a shared game's host queue it is set in (the "flag"
// request, multiplayer/host/gameHost.js), which its write carries.
// `draw`: how an SVG flag is drawn as a PNG for a shared game (the browser's
// drawing, runtime/flagPicture.js, unless a test gives its own).
//
// Every flag set here passes flagValueForStorage first (server/flagSvg.js): an
// SVG flag is cleaned to the flag SVG policy and stored as base64, anything
// else is kept as it is. This is the one door for a country's flag, so the
// flag creator, an upload, a community flag, and a shared game's guest (whose
// request the host applies through this same function) all arrive cleaned.
export const setPolityFlag = async ({ polity, world, dataUrl: rawDataUrl, fence = null, draw = undefined }) => {
  const key = resolveWritablePolityKey(polity, world);
  if (!key) throw new Error("Cannot change a flag without a resolvable polity identity.");
  const dataUrl = flagValueForStorage(str(rawDataUrl));

  // In a shared game the flags are the host's, drawn on every map: a page asks
  // for the change ("flag" request), the host makes it for the asker's own
  // country, or for a country the AI plays when the asker is the host (the
  // owner, 2026-11-16), and the next view brings it. A page's own write was
  // answered "saved" and dropped. Resolves with the flags as they will stand.
  //
  // What goes to the host is a picture, never SVG: a flag made on this device
  // (the flag creator's, or an SVG file) is drawn here as a PNG first, so no
  // player's SVG is ever drawn on another player's device.
  if (inSharedGame()) {
    const image = str(dataUrl) ? await flagForPlayers(str(dataUrl), draw ? { draw } : undefined) : "";
    if (str(dataUrl) && !image) throw new Error("That flag could not be made into a picture for the other players.");
    const answer = await requestFromHost("flag", { country: key, image });
    if (!answer.ok) throw new Error(answer.error || "The host did not take that flag.");
    const held = canonicalizeFlagMap(await readJson(JSON_URLS.flags, { defaultValue: {} }).catch(() => ({})), world);
    if (image) held[key] = image;
    else delete held[key];
    return held;
  }

  // force=true matters for an old save with no game-level flags.json yet: this read
  // returns the scenario's complete effective starting map, which we then clone and
  // write as the game's first mutable flag state rather than shadowing it with one key.
  //
  // Read with no default: the whole map is written back, so a read that failed
  // must stop the write rather than pass for an empty file and erase every other
  // authored flag. A game without its own flags.json reads as {} and succeeds.
  // Read and written in the game's one write order (gameState.js
  // mutateFlagsState): a flag set beside another write of them was lost to it.
  let next = null;
  let read = false;
  try {
    await mutateFlagsState((current) => {
      read = true;
      next = canonicalizeFlagMap(current, world);
      const value = str(dataUrl);
      if (value) next[key] = value;
      else delete next[key];
      return next;
    }, { pretty: true, fence });
  } catch (error) {
    // (A write refused for an entry its host let go is said as that.)
    if (read || (fence && !fence.live)) throw error;
    console.warn("[flags] could not read flags.json; nothing was changed:", error);
    throw new Error("The game's flags could not be read, so nothing was changed. Try again.");
  }
  return next;
};
