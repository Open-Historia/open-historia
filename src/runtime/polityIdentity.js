/*!
 * Open Historia — save-aware polity identity resolver
 * v0.3.0 — lifecycle + map-reference aware
 *
 * ownerNames.js answers "what stock country name does this code mean?"
 * this answers the much more annoying question:
 * "which polity in THIS save does that name actually mean?"
 *
 * a polityOverride key is treated as the stable campaign identity/lineage key.
 * a rename changes its display/current name and aliases, not every key in the
 * save. that lets old/new regime names resolve back to one established actor.
 *
 * Identity is an exact lookup, never a guess: a polity answers to its key, its
 * code, its name, its aliases, its former names and its declared map
 * references, and to nothing else. Names are compared through the game's one
 * name fold (server/nameKey.js: case, accents and spacing, in every script), so
 * "Россия" is found as surely as "Russia". No regime word is stripped:
 * "Republic of China" is not "China", and "Greece" is not "Kingdom of Greece"
 * unless the save says so (an alias, a former name, a map reference).
 */

import COUNTRY_NAMES from "./generated/countryNames.js";
import OFFICIAL_COUNTRY_CODES_BY_NAME from "./generated/officialCountryAliases.js";
import { toCountryName } from "./ownerNames.js";
import { lookedUp } from "./worldLookups.js";
import { nameKey } from "../../server/nameKey.js";

const normalizeString = (value) => String(value ?? "").trim();

// The key a name is looked up by ("" for no name). It remembers its answers.
const normalizeIdentityText = nameKey;

const STOCK_COUNTRY_NAMES = new Set(
  Object.values(COUNTRY_NAMES)
    .map(normalizeIdentityText)
    .filter(Boolean),
);

const STOCK_CODES_BY_NAME = (() => {
  const out = new Map();

  const add = (normalizedName, normalizedCode) => {
    if (!normalizedName || !normalizedCode) return;
    const list = out.get(normalizedName) || [];
    if (!list.includes(normalizedCode)) list.push(normalizedCode);
    out.set(normalizedName, list);
  };

  for (const [code, name] of Object.entries(COUNTRY_NAMES)) {
    add(
      normalizeIdentityText(name),
      normalizeString(code).toUpperCase(),
    );
  }

  // Formal ISO names are asset/provenance aliases, not new polity identities.
  // This closes the gap between GADM's short names ("Belarus") and imported
  // official names ("Republic of Belarus") without teaching every UI its own
  // country-name hacks.
  for (const [normalizedName, code] of Object.entries(OFFICIAL_COUNTRY_CODES_BY_NAME)) {
    add(
      normalizeIdentityText(normalizedName),
      normalizeString(code).toUpperCase(),
    );
  }

  return out;
})();

const normalizeMapRefs = (value) => {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const gadm0 = Array.isArray(source.gadm0) ? source.gadm0 : [];
  return {
    gadm0: [...new Set(
      gadm0
        .map((entry) => normalizeString(entry).toUpperCase())
        .filter((entry) => Boolean(COUNTRY_NAMES[entry])),
    )],
  };
};

const stockCodesForToken = (rawToken, stockName) => {
  const raw = normalizeString(rawToken).toUpperCase();
  const direct = COUNTRY_NAMES[raw] ? [raw] : [];
  const byName = STOCK_CODES_BY_NAME.get(normalizeIdentityText(stockName)) || [];
  return [...new Set([...direct, ...byName])];
};

export const isStockPolityName = (value) =>
  STOCK_COUNTRY_NAMES.has(
    normalizeIdentityText(toCountryName(value)),
  );

// Resolve one human-readable stock-country identity to its canonical GADM/ISO3
// code. This is deliberately asset/provenance resolution only: callers may use
// the result to find a standard flag or map reference, but it does NOT rename,
// merge, or replace the campaign polity's stable identity.
export const resolveStockCountryCode = (value) => {
  const raw = normalizeString(value);
  if (!raw) return null;

  const stockName = toCountryName(raw);
  const codes = stockCodesForToken(raw, stockName);
  return codes.length === 1 ? codes[0] : null;
};

const normalizeAliases = (value) =>
  Array.isArray(value)
    ? value.map((entry) => normalizeString(entry)).filter(Boolean)
    : [];

const countOwnedRegions = (world) => {
  const counts = new Map();

  for (const owner of Object.values(
    world?.regionOwnershipOverrides || {},
  )) {
    const name = normalizeString(owner);
    if (!name) continue;

    counts.set(
      name,
      (counts.get(name) || 0) + 1,
    );
  }

  return counts;
};

const buildDeclaredPolities = (world, ownershipCounts) => {
  return Object.entries(
    world?.polityOverrides || {},
  )
    .map(([key, value]) => {
      const canonical = normalizeString(key);
      if (!canonical) return null;

      // A polity's own names (its key, code and name) come before the names it
      // also answers to (aliases, former names): a former name that is now
      // another polity's own name belongs to that polity, as in ownerNames.js
      // buildOwnerAliasMap.
      const ownNames = [
        canonical,
        normalizeString(value?.code),
        normalizeString(value?.name),
      ].filter(Boolean);
      const otherNames = [
        ...normalizeAliases(value?.aliases),
        ...normalizeAliases(value?.formerNames),
      ];
      const keysOf = (list) => [...new Set(list.map(normalizeIdentityText).filter(Boolean))];

      const lifecycleStatus =
        normalizeString(value?.status).toLowerCase();
      const ownedRegions =
        ownershipCounts.get(canonical) || 0;

      return {
        canonical,
        names: [...new Set([...ownNames, ...otherNames])],
        ownKeys: keysOf(ownNames),
        normalizedNames: keysOf([...ownNames, ...otherNames]),
        mapRefs: normalizeMapRefs(value?.mapRefs),
        ownedRegions,
        lifecycleStatus,
        active:
          lifecycleStatus === "active" ||
          ownedRegions > 0,
      };
    })
    .filter(Boolean);
};

const chooseUnique = (candidates) => {
  if (candidates.length === 1) {
    return {
      candidate: candidates[0],
      ambiguous: false,
    };
  }

  if (candidates.length === 0) {
    return {
      candidate: null,
      ambiguous: false,
    };
  }

  // if several regime identities share a base name, prefer exactly one current
  // actor. if two are current, congratulations, you probably have a civil war.
  const active = candidates.filter(
    (candidate) => candidate.active,
  );

  if (active.length === 1) {
    return {
      candidate: active[0],
      ambiguous: false,
    };
  }

  return {
    candidate: null,
    ambiguous: true,
  };
};

// (Every region's owner counted once for both: it is most of the index's cost.)
export const buildPolityIdentityIndex = (world) => lookedUp(world, "polityIdentityIndex", () => {
  const ownershipCounts = countOwnedRegions(world);
  const declared = buildDeclaredPolities(world, ownershipCounts);
  const byOwnKey = new Map();
  const byAllName = new Map();
  const byGadm0 = new Map();
  const add = (map, key, candidate) => {
    if (!key) return;
    let bucket = map.get(key);
    if (!bucket) { bucket = []; map.set(key, bucket); }
    if (!bucket.includes(candidate)) bucket.push(candidate);
  };
  for (const candidate of declared) {
    for (const key of candidate.ownKeys) add(byOwnKey, key, candidate);
    for (const key of candidate.normalizedNames) add(byAllName, key, candidate);
    for (const code of candidate.mapRefs.gadm0) add(byGadm0, code, candidate);
  }
  return {
    declared,
    ownershipCounts,
    byOwnKey,
    byAllName,
    byGadm0,
  };
});

export const resolvePolityIdentity = (
  token,
  world,
  {
    allowUnknown = true,
    requireActive = false,
    allowStockBase = true,
    allowMapRefs = true,
    identityIndex = null,
  } = {},
) => {
  const stockName =
    toCountryName(normalizeString(token));

  if (!stockName) {
    return {
      input: normalizeString(token),
      normalizedInput: "",
      resolved: "",
      status: "empty",
      candidates: [],
    };
  }

  const normalizedInput =
    normalizeIdentityText(stockName);

  // Hot-path callers that resolve many identities against the SAME immutable
  // world snapshot may build this once and reuse it. The default path remains
  // byte-for-byte semantic equivalent: one fresh authoritative index per call.
  const index =
    identityIndex && Array.isArray(identityIndex?.declared)
      ? identityIndex
      : buildPolityIdentityIndex(world);

  const stockCodes = stockCodesForToken(token, stockName);
  const lookupMapRef = (codes) => {
    if (!allowMapRefs || !codes.length) return [];
    if (index.byGadm0 instanceof Map) {
      const seen = new Set();
      const hits = [];
      for (const code of codes) {
        for (const candidate of index.byGadm0.get(code) ?? []) {
          if (!seen.has(candidate)) { seen.add(candidate); hits.push(candidate); }
        }
      }
      return hits;
    }
    return index.declared.filter((candidate) => candidate.mapRefs.gadm0.some((code) => codes.includes(code)));
  };
  const allMapRefMatches = lookupMapRef(stockCodes);
  const mapRefMatches = requireActive ? allMapRefMatches.filter((candidate) => candidate.active) : allMapRefMatches;

  // A name with no letters or digits names nobody.
  const answersTo = (keys) => Boolean(normalizedInput) && keys.includes(normalizedInput);
  const byNameHits = (field) => {
    if (!normalizedInput) return [];
    const map = field === "ownKeys" ? index.byOwnKey : index.byAllName;
    if (map instanceof Map) return map.get(normalizedInput) ?? [];
    return index.declared.filter((candidate) => answersTo(candidate[field]));
  };

  const nameRelated = byNameHits("normalizedNames");
  const declaredRelated = allMapRefMatches.length
    ? [...new Set([...nameRelated, ...allMapRefMatches])]
    : nameRelated;

  // 1. exact declared identity: a polity's own key, code or name first, then
  // the names it also answers to (aliases, former names).
  // declared state beats raw ownership strings, because a poisoned save may
  // already contain one bogus owner called "Greece".
  for (const field of ["ownKeys", "normalizedNames"]) {
    const rawExact = byNameHits(field);
    const exact = requireActive ? rawExact.filter((candidate) => candidate.active) : rawExact;
    const choice = chooseUnique(exact);

    if (choice.candidate) {
      return {
        input: normalizeString(token),
        normalizedInput,
        resolved:
          choice.candidate.canonical,
        status: "exact-declared",
        candidates:
          exact.map(
            (candidate) =>
              candidate.canonical,
          ),
      };
    }

    if (choice.ambiguous) {
      // A legacy save may have multiple stable polity keys differing only in
      // punctuation. The normal name fold deliberately treats them as equal,
      // but the precise registry key is still authoritative when explicitly
      // named: prefer one byte-exact key, then one case-insensitive key. Do
      // NOT infer identity from map ownership; landless governments are valid
      // polities too. Ambiguous aliases, former names and non-exact spellings
      // must continue to fail closed rather than silently merging identities.
      if (field === "ownKeys") {
        const raw = normalizeString(token);
        const literal = exact.filter((candidate) => candidate.canonical === raw);
        const spelling = literal.length ? literal : exact.filter(
          (candidate) => candidate.canonical.toLowerCase() === raw.toLowerCase(),
        );
        if (spelling.length === 1) {
          return {
            input: raw,
            normalizedInput,
            resolved: spelling[0].canonical,
            status: "explicit-declared-key",
            candidates: exact.map((candidate) => candidate.canonical),
          };
        }
      }
      return {
        input: normalizeString(token),
        normalizedInput,
        resolved: "",
        status: "ambiguous-exact",
        candidates:
          exact.map(
            (candidate) =>
              candidate.canonical,
          ),
      };
    }
  }

  // 2. explicit map-reference bridge. A scenario can say that its current
  // political actor is the lineage associated with a stock GADM geography
  // without making that geography the actor's identity. This is how a save can
  // safely establish FRA -> French Republic or GBR -> British Empire without
  // hardcoding either country name or teaching the resolver linguistic guesses.
  //
  // mapRefs are provenance/asset hints, not territorial ownership: empires may
  // own many modern geographies, but only explicitly established refs count here.
  {
    const choice = chooseUnique(mapRefMatches);

    if (choice.candidate) {
      return {
        input: normalizeString(token),
        normalizedInput,
        resolved: choice.candidate.canonical,
        status: "map-ref",
        candidates: mapRefMatches.map((candidate) => candidate.canonical),
      };
    }

    if (choice.ambiguous) {
      return {
        input: normalizeString(token),
        normalizedInput,
        resolved: "",
        status: "ambiguous-map-ref",
        candidates: mapRefMatches.map((candidate) => candidate.canonical),
      };
    }
  }

  // 3. stock/base-map polity. this keeps an ordinary modern scenario working
  // even when it has no polityOverride record yet. but if this save already
  // declares a related historical/current identity (one answering to this very
  // name, or one whose map references name its stock country), do NOT
  // resurrect the base label as a second country just because GADM knows it.
  if (
    allowStockBase &&
    isStockPolityName(stockName) &&
    declaredRelated.length === 0
  ) {
    return {
      input: normalizeString(token),
      normalizedInput,
      resolved: stockName,
      status: "stock-base",
      candidates: [],
    };
  }

  // 4. nothing in this save safely claims the name. unknown pass-through is for
  // explicit lifecycle code only; ordinary world mutations should set it false.
  if (allowUnknown) {
    return {
      input: normalizeString(token),
      normalizedInput,
      resolved: stockName,
      status: "unknown-pass-through",
      candidates: [],
    };
  }

  return {
    input: normalizeString(token),
    normalizedInput,
    resolved: "",
    status: "unresolved",
    candidates:
      declaredRelated.map(
        (candidate) => candidate.canonical,
      ),
  };
};

// Resolve an authored target or human seat through the canonical identity
// registry. Ambiguous/missing identities cannot satisfy either predicate.
export const resolveScriptedPolityIdentity = (world, value) => {
  if (typeof value !== "string" || !value.trim()) return "";
  const result = resolvePolityIdentity(value, world, {
    allowUnknown: false, requireActive: true, allowStockBase: !world?.customRegions,
  });
  if (result.resolved) {
    return normalizeString(world?.polityOverrides?.[result.resolved]?.status).toLowerCase() === "dissolved" ? "" : result.resolved;
  }
  // Legacy custom maps can have an exact owner key but no declared identity.
  // Never override a declared-but-inactive or ambiguous identity with it.
  if (result.status !== "unresolved" || result.candidates.length) return "";
  const key = normalizeString(value);
  const record = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
  if (Object.hasOwn(record(world?.polityOverrides), key)) return "";
  const owners = new Set([
    ...(Array.isArray(world?.ownerCodes) ? world.ownerCodes : []),
    ...Object.values(record(world?.regionOwnershipOverrides)),
  ]);
  return owners.has(key) ? key : "";
};
