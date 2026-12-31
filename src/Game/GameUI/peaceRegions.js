/*! Open Historia — region names in proposed peace terms. AGPL-3.0-or-later. */
import { resolveRegionName } from "../../runtime/regionNameFixes.js";

const fold = value => String(value ?? "").trim().toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/gu, "").replace(/[’']/gu, "").replace(/[\s‐‑–—-]+/gu, " ");

const coordinate = row => [row.lat, row.lng].every(Number.isFinite)
  ? [row.lat, row.lng].map(n => n.toFixed(2) + "°").join(", ") : row.id;

function place(row, translate, renames) {
  const name = resolveRegionName(row.id, row.name, renames) || row.name;
  return translate(name) || name;
}

// A map id is needed only for a duplicate name. Resolve it in the letter
// and in the report too, keeping the same geographic disambiguation.
export function regionList(refs, catalog, translate, language) {
  const names = refs.map(ref => {
    const row = catalog?.find(r => r.id === ref);
    if (!row || row.name === ref) return translate(ref) || ref;
    return place(row, translate) + " (" + coordinate(row) + ")";
  });
  return new Intl.ListFormat(language, { type: "conjunction" }).format(names);
}

export function regionChoices(available, renames, translate, language) {
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 2 });
  const entries = available.entries.map(r => {
    const label = place(r, translate, renames);
    const details = [];
    if (r.share < 1) details.push(percent.format(r.share));
    if (r.name !== r.ref) details.push(coordinate(r.row));
    if (label !== r.name && resolveRegionName(r.id, r.name, renames) !== r.name) details.push(translate(r.name) || r.name);
    // A translated place within a longer name (e.g. Madrid in
    // Comunidad de Madrid) is a search hint, never a legal shortcut.
    const words = r.name.split(/\s+/u);
    const hints = words.length > 1 ? words.filter(w => w.length >= 3 && /^\p{Lu}/u.test(w))
      .map(translate).filter(hint => hint && !fold(label).includes(fold(hint))) : [];
    if (hints.length === 1 && label === r.name) details.push(hints[0]);
    const text = details.length ? label + " · " + details.join(" · ") : label;
    const keys = [label, r.name, r.ref, translate(r.name), r.id].map(fold).filter(Boolean);
    const search = [...keys, ...hints.map(fold), ...words.map(fold)];
    return { ...r, text, keys, search };
  });
  entries.sort((a, b) => a.text.localeCompare(b.text, language));
  const byId = new Map(entries.map(row => [row.id, row]));
  const known = name => byId.get(available.resolve(name)?.id);
  const exact = name => {
    const raw = known(name);
    if (raw) return raw;
    const key = fold(name);
    const options = entries.filter(row => row.keys.includes(key));
    return options.length === 1 ? options[0] : null;
  };
  return { entries, known, exact };
}

// Free entry remains available for pasting several names at once. Match
// a full place name containing commas before treating commas as separators.
// Never turn an ambiguous prefix or stale selection into an order.
export function regionField(options, field, original = []) {
  // A map can finish loading after the player has already edited the
  // plain input. Keep their changes, including explicitly clearing it.
  const textEdited = typeof field === "string" && field !== original.join(", ");
  const { picked = original, query = "" } = textEdited ? { picked: [], query: field }
    : field && typeof field === "object" ? field : {};
  const selected = picked.map(ref => options.known(ref) ?? { ref, text: ref, missing: true });
  const whole = options.exact(query);
  const typed = !query.trim() ? [] : whole ? [whole] : query.split(/[,，]/u).map(v => v.trim()).filter(Boolean).map(options.exact);
  const all = [...selected, ...typed];
  const refs = all.filter(Boolean).map(row => row.ref);
  const invalid = all.some(row => !row || row.missing) || (query.trim() && !typed.length);
  const taken = new Set(selected.map(row => row.id));
  const key = fold(query);
  const optionsLeft = options.entries.filter(row => !taken.has(row.id) && row.search.some(v => v.includes(key)));
  if (key) optionsLeft.sort((a, b) =>
    Number(b.search.some(v => v.startsWith(key))) - Number(a.search.some(v => v.startsWith(key))));
  return { picked, query, selected, refs, invalid: Boolean(invalid), matches: optionsLeft };
}

// Preserve complete selected names even if map data is reloading.
export function regionText(value) {
  return typeof value === "string" ? value : [...(value?.picked ?? []), value?.query].filter(Boolean).join(", ");
}
