/*! Open Historia — country choices in Cheats, AGPL-3.0-or-later (see LICENSE). */
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import { buildPolityIdentityIndex } from "../../runtime/polityIdentity.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import SCENARIO_NAMES from "../../runtime/generated/cheatCountryAliases.js";
import NAME_TO_ALPHA2 from "../../runtime/generated/nameToAlpha2.js";

const list = value => Array.isArray(value) ? value : [];
const folded = value => String(value ?? "").trim().toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/gu, "").replace(/[’']/gu, "").replace(/[\s‐‑–—-]+/gu, " ");

// Resolve flags and alternate names once per refresh. Nothing typed in the
// input changes ownership, resolves a new polity or starts a network lookup.
export const cheatCountryChoices = (polities, world, flags) => {
  const identityIndex = buildPolityIdentityIndex(world);
  return polities.map(({ code, name }) => {
    const record = world?.polityOverrides?.[code];
    const flag = resolvePolityFlag({
      polity: { polityKey: code, code: record?.code || code, name },
      world, flags, identityIndex,
    });
    const aliases = [...new Set([record?.code, ...list(record?.aliases), ...list(record?.formerNames)]
      .filter(alias => typeof alias === "string" && alias.trim() && alias !== code && alias !== name))];
    return { code, name, aliases, flagUrl: bundledFlagUrl(flag.imageUrl) };
  });
};

export const cheatCountryRows = (choices, translate, language) => {
  let display;
  try { display = new Intl.DisplayNames([language], { type: "region", fallback: "none" }); }
  catch { /* Older WebViews still have the game and scenario translations. */ }
  const occurrences = new Map();
  const rows = choices.map(choice => {
    // A translated scenario label wins. Only standard country names may
    // fall back to the device's locale data, never a custom name or alias.
    const alpha2 = NAME_TO_ALPHA2[choice.name.toLowerCase()];
    const label = translate(choice.name)
      || (language !== "en" && typeof alpha2 === "string" && display?.of(alpha2.toUpperCase())) || choice.name;
    const search = folded(label);
    occurrences.set(search, (occurrences.get(search) || 0) + 1);
    const aliases = list(choice.aliases).flatMap(alias => [alias, translate(alias)]).filter(Boolean);
    const extra = list(SCENARIO_NAMES[choice.name]).map(folded);
    return { ...choice, label, search, extra, names: [choice.code, choice.name, ...aliases].map(folded) };
  });
  const compare = new Intl.Collator(display?.resolvedOptions().locale, { sensitivity: "base", numeric: true }).compare;
  return rows.map(row => ({ ...row, duplicate: occurrences.get(row.search) > 1 }))
    .sort((a, b) => compare(a.label, b.label) || compare(a.code, b.code));
};

// Prefer the names the player can see. Keep aliases and other languages in
// the results without letting a substring outrank the country typed in full.
export const findCheatCountries = (rows, query) => {
  const needle = folded(query);
  if (!needle) return rows;
  const groups = [[], [], [], [], []];
  for (const row of rows) {
    if (row.search === needle || row.names.includes(needle)) groups[0].push(row);
    else if (row.search.startsWith(needle)) groups[1].push(row);
    else if (row.names.some(name => name.startsWith(needle))) groups[2].push(row);
    else if (row.search.includes(needle) || row.names.some(name => name.includes(needle))) groups[3].push(row);
    else if ((!/^[a-z]$/.test(needle) && row.extra.some(name => name.startsWith(needle) || (needle.length >= 3 && name.includes(" " + needle))))
      || matchesCountrySearch(query, row.name, row.code)) groups[4].push(row);
  }
  return groups.flat();
};
