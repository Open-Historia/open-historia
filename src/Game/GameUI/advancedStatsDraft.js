/*! Open Historia - Advanced Stats draft operations. No persistence or runtime writes. */
import {
  MAX_CUSTOM_STATS, MAX_STAT_SECTIONS, MAX_STATS_PER_SECTION, STAT_KINDS,
  STAT_INDEX_KEY_PATTERN, NATIONAL_NATIVE_METRICS, normalizeStatSheetDefinition,
  defaultCustomStatSheetDefinition, toStatIndexKey, reconcileStatsLayout, validateStatsLayout,
} from "../../runtime/statIndexDefinitions.js";

const fail = message => { throw new Error(message); };
const rowsOf = sections => sections.flatMap(section => section.stats);
const unique = (label, keys, fallback) => {
  const used = new Set(keys.map(key => key.toLowerCase()));
  const base = toStatIndexKey(label) || fallback;
  let key = base, n = 2;
  while (used.has(key.toLowerCase())) {
    const tail = String(n++);
    key = base.slice(0, 40 - tail.length) + tail;
  }
  return key;
};
export const editableStatsSections = value => Array.isArray(value?.sections)
  ? value.sections : normalizeStatSheetDefinition(value).sections;
export const statsDraftSaveIssue = value => {
  if (!value?.custom) return "";
  if (editableStatsSections(value).some(section => !section.stats.length)) return "Each custom Stats section needs at least one statistic before saving.";
  if (value.layout !== undefined) {
    try { validateStatsLayout(value.layout, editableStatsSections(value)); }
    catch (error) { return String(error.message); }
  }
  return "";
};

// Keep empty groups as deliberate draft-only drop destinations; do not silently
// delete them when moving the last metric. The existing Save door rejects them.
export function validateAdvancedStatsSections(sections) {
  if (!sections.length || sections.length > MAX_STAT_SECTIONS) fail("Invalid number of Stats sections.");
  const rows = rowsOf(sections);
  if (!rows.length || rows.length > MAX_CUSTOM_STATS) fail("Invalid number of statistics.");
  const check = entries => {
    const keys = entries.map(entry => entry.key);
    if (keys.some(key => !STAT_INDEX_KEY_PATTERN.test(key)) || new Set(keys.map(key => key.toLowerCase())).size !== keys.length)
      fail("Statistics need unique stable keys.");
    if (entries.some(entry => typeof entry.label !== "string" || !entry.label.trim() || entry.label.length > 60))
      fail("Enter a name between 1 and 60 characters.");
  };
  check(sections); check(rows);
  if (sections.some(section => section.stats.length > MAX_STATS_PER_SECTION)) fail("This section has reached its statistic limit.");
  // Canonical schema is the only authority for native bounds and growth rules.
  const nonempty = sections.filter(section => section.stats.length);
  const normalized = normalizeStatSheetDefinition({ custom: true, version: 2, sections: nonempty }, { fallbackStandard: false });
  if (JSON.stringify(normalized.sections.map(section => [section.key, section.stats.map(row => row.key)]))
      !== JSON.stringify(nonempty.map(section => [section.key, section.stats.map(row => row.key)])))
    fail("Invalid Stats definition; no changes were applied.");
  return sections;
}
export const advancedStatsValue = (sections, layout) => ({ custom: true, version: 2, sections: validateAdvancedStatsSections(sections), ...(layout === undefined ? {} : { layout: reconcileStatsLayout(layout, sections) }) });
export const customizeStats = () => defaultCustomStatSheetDefinition();
export const standardStats = () => ({ ...defaultCustomStatSheetDefinition(), custom: false });

export function moveStatsItem(sections, source, destination) {
  if (!source || !destination || source.type !== destination.type) return sections;
  if (source.type === "section") {
    const item = sections.find(section => section.key === source.key);
    if (!item || destination.key === source.key || !sections.some(section => section.key === destination.key)) return sections;
    const result = sections.filter(section => section.key !== source.key);
    const index = result.findIndex(section => section.key === destination.key);
    result.splice(index + (destination.after ? 1 : 0), 0, item);
    return result.every((entry, i) => entry === sections[i]) ? sections : result;
  }
  const from = sections.find(section => section.stats.some(row => row.key === source.key));
  const to = sections.find(section => section.key === destination.section);
  if (!from || !to || destination.key === source.key) return sections;
  if (from !== to && to.stats.length >= MAX_STATS_PER_SECTION) return sections;
  if (destination.key && !to.stats.some(row => row.key === destination.key)) return sections;
  const row = from.stats.find(entry => entry.key === source.key);
  const next = sections.map(section => section === from || section === to
    ? { ...section, stats: section.stats.filter(entry => entry.key !== source.key) } : section);
  const target = next.find(section => section.key === to.key);
  const index = destination.key ? target.stats.findIndex(entry => entry.key === destination.key) + (destination.after ? 1 : 0) : target.stats.length;
  target.stats.splice(index, 0, row);
  if (from === to && target.stats.every((entry, i) => entry === from.stats[i])) return sections;
  return next;
}
export function stepStatsItem(sections, source, step) {
  if (step !== -1 && step !== 1) return sections;
  if (source.type === "section") {
    const index = sections.findIndex(section => section.key === source.key), target = sections[index + step];
    return index >= 0 && target ? moveStatsItem(sections, source, { type: "section", key: target.key, after: step > 0 }) : sections;
  }
  const group = sections.findIndex(section => section.stats.some(row => row.key === source.key));
  if (group < 0) return sections;
  const section = sections[group], index = section.stats.findIndex(row => row.key === source.key);
  const neighbor = section.stats[index + step];
  if (neighbor) return moveStatsItem(sections, source, { type: "metric", section: section.key, key: neighbor.key, after: step > 0 });
  const adjacent = sections[group + step];
  return adjacent ? moveStatsItem(sections, source, { type: "metric", section: adjacent.key,
    key: step > 0 ? adjacent.stats[0]?.key : undefined, after: false }) : sections;
}

export function addStatsSection(sections, name) {
  const label = name.trim(), key = unique(label, sections.map(section => section.key), "section");
  return { sections: validateAdvancedStatsSections([...sections, { key, label, icon: "", stats: [] }]), key };
}
export function addStatsMetric(sections, sectionKey, name, kind) {
  if (!sections.some(section => section.key === sectionKey)) fail("Choose a section.");
  if (!STAT_KINDS.includes(kind)) fail("Invalid statistic type.");
  const label = name.trim(), key = unique(label, rowsOf(sections).map(row => row.key), "stat");
  const row = { key, label, kind, icon: "", color: "#94a3b8", description: "", prefix: "", suffix: kind === "percentage" ? "%" : "", decimals: kind === "percentage" ? 1 : 0, compact: false,
    ...(kind === "index" || kind === "percentage" ? { minimum: 0, maximum: 100 } : {}) };
  return { sections: validateAdvancedStatsSections(sections.map(section => section.key === sectionKey ? { ...section, stats: [...section.stats, row] } : section)), key };
}
export function patchStatsSection(sections, key, patch) {
  const allowed = Object.fromEntries(Object.entries(patch).filter(([name]) => ["label", "icon"].includes(name)));
  return validateAdvancedStatsSections(sections.map(section => section.key === key ? { ...section, ...allowed } : section));
}
export function patchStatsMetric(sections, key, patch) {
  const allowed = Object.fromEntries(Object.entries(patch).filter(([name]) => ["label","kind","nativeMetric","compoundGrowth","icon","color","description","prefix","suffix","decimals","compact","minimum","maximum"].includes(name)));
  const next = sections.map(section => ({ ...section, stats: section.stats.map(row => {
    if (row.key !== key) return row;
    const candidate = { ...row, ...allowed };
    if (Object.hasOwn(allowed, "nativeMetric") && allowed.nativeMetric) {
      const native = NATIONAL_NATIVE_METRICS[allowed.nativeMetric];
      if (!native || native.kind !== row.kind) fail("The data source requires a matching statistic type.");
      candidate.minimum = native.minimum;
      candidate.maximum = native.maximum;
    }
    if (candidate.kind !== row.kind) {
      if (row.nativeMetric || candidate.nativeMetric) fail("Disconnect the native source before changing its type.");
      if (!STAT_KINDS.includes(candidate.kind)) fail("Invalid statistic type.");
      candidate.minimum = undefined; candidate.maximum = undefined;
      if (candidate.kind === "index") {
        Object.assign(candidate, { minimum: 0, maximum: 100, decimals: 0, prefix: "", suffix: "" });
      } else if (candidate.kind === "percentage") {
        Object.assign(candidate, { minimum: 0, maximum: 100, suffix: "%" });
      } else if (row.kind === "percentage") candidate.suffix = "";
    }
    if (candidate.minimum !== undefined && candidate.maximum !== undefined && candidate.minimum > candidate.maximum) fail("Minimum cannot exceed maximum.");
    if (candidate.decimals !== undefined && (!Number.isInteger(candidate.decimals) || candidate.decimals < 0 || candidate.decimals > 4)) fail("Decimals must be a whole number from 0 to 4.");
    return candidate;
  }) }));
  return validateAdvancedStatsSections(next);
}
export function removeStatsItem(sections, source) {
  const next = source.type === "section" ? sections.filter(section => section.key !== source.key)
    : sections.map(section => ({ ...section, stats: section.stats.filter(row => row.key !== source.key) }));
  return validateAdvancedStatsSections(next);
}

// Suggestions are only proposals, not evidence of ownership. No fuzzy name
// matching; temporal aliases need explicit unit evidence from their definition.
export function suggestStatsBindings(sections) {
  return rowsOf(sections).flatMap(row => {
    if (row.nativeMetric || row.compoundGrowth || rowsOf(sections).some(other => other.compoundGrowth?.rateKey === row.key)) return [];
    const annual = /annual|per year|each year|yearly/i.test(row.label + " " + (row.description || ""));
    const id = Object.hasOwn(NATIONAL_NATIVE_METRICS,row.key) ? row.key
      : row.key === "gdpGrowthPerMonth" ? "gdpGrowthMonthly"
      : row.key === "populationGrowthRate" && annual ? "annualPopulationGrowth" : null;
    if (!id || NATIONAL_NATIVE_METRICS[id].kind !== row.kind) return [];
    return [{key:row.key,label:row.label,nativeMetric:id}];
  });
}
export function applyStatsBindingSuggestions(sections, keys) {
  const candidates = new Map(suggestStatsBindings(sections).map(row => [row.key,row]));
  if (!Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length || keys.some(key => !candidates.has(key))) fail("Review the current binding suggestions before applying.");
  return keys.reduce((next,key) => patchStatsMetric(next,key,{nativeMetric:candidates.get(key).nativeMetric}),sections);
}
