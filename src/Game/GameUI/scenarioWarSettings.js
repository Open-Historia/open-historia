/*! Open Historia — the Scenario Editor's war settings, as its form holds them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// How a scenario's wars are fought (runtime/warSettings.js: world.warSettings)
// is set in the Advanced Scenario Designer's Military page, Rules tab
// (DesignerWarfareRules.jsx), and saved with the rest of the editor's form
// (libraryBar.jsx buildScenarioEditorState, handleSave): its era, the share of
// people who can fight, the importance of technology in a country's military
// power (militaryPower.js), its default mustering curve, which of the engine's
// mechanics are on, and its merchant shipping. Fields the forces engine does not
// read (the men a counter stands for, fronts or swarms, the "air" and "marching"
// mechanics) are no longer offered, and are kept here as they were saved.
//
// The form holds them COMPACT: as normalizeWarSettings keeps them, but with a
// mechanic that is on left out (one the scenario says nothing of is on), and
// null for a scenario that sets nothing at all. So a scenario never touched
// here builds the same form as one whose author turned a switch off and on
// again, and closing the drawer asks about unsaved changes only when there
// are some (runtime/editorForm.js formDiffers).
//
// No React here, so node can test it.

import { MEN_PER_COUNTER_MOST, TECHNOLOGY_WEIGHT_MOST, normalizeWarSettings } from "../../runtime/warSettings.js";
import { formatPopulationFigure, readPopulationFigure } from "../../runtime/populationFigure.js";
import { armsOf, normalizeShipping } from "../../runtime/unitTypeSets.js";
import { eraOf } from "../../runtime/unitMotion.js";

const EMPTY = Object.freeze({ mechanics: {}, era: null, menPerCounter: null, manpowerShare: null, technologyWeight: null, muster: null, warfare: null });
const within = (value, least, most) => Math.min(most, Math.max(least, value));

// The settings as the form holds them: null where they say nothing.
export const compactWarSettings = (value) => {
  const kept = normalizeWarSettings(value);
  if (!kept) return null;
  const mechanics = Object.fromEntries(Object.entries(kept.mechanics).filter(([, on]) => on === false));
  const compact = { mechanics, era: kept.era, menPerCounter: kept.menPerCounter, manpowerShare: kept.manpowerShare, technologyWeight: kept.technologyWeight, muster: kept.muster, ...(kept.readinessMuster === true ? { readinessMuster: true } : {}), ...(kept.outcomes ? { outcomes: kept.outcomes } : {}), ...(kept.warfare ? { warfare: kept.warfare } : {}),
    // (Its ships and aircraft's set and shipping, and the designer's word on its waters and airfields: unitTypeSets.js,
    // warSettings.js. Kept whole by the drawer, which edits none of them.)
    ...(kept.arms ? { arms: kept.arms } : {}), ...(kept.shipping ? { shipping: kept.shipping } : {}), ...(kept.seaMarks ? { seaMarks: kept.seaMarks } : {}), ...(kept.airfields ? { airfields: kept.airfields } : {}) };
  const empty = Object.keys(mechanics).length === 0 && ["era", "menPerCounter", "manpowerShare", "technologyWeight", "muster"].every((key) => compact[key] === null) && !compact.outcomes && !compact.warfare && !compact.readinessMuster
    && !compact.arms && !compact.shipping && !compact.seaMarks && !compact.airfields;
  return empty ? null : compact;
};

// The settings with some of them changed.
export const withWarSettings = (value, patch) => compactWarSettings({ ...EMPTY, ...(normalizeWarSettings(value) ?? {}), ...patch });

// A war meant to end one way added (warOutcomes.js), or the one at `index` taken off.
export const withWarOutcome = (value, winner, loser) => withWarSettings(value, { outcomes: [...(normalizeWarSettings(value)?.outcomes ?? []), { winner, loser }] });
export const withoutWarOutcome = (value, index) => withWarSettings(value, { outcomes: (normalizeWarSettings(value)?.outcomes ?? []).filter((_, at) => at !== index) });

// One mechanic switched on or off.
export const withWarMechanic = (value, key, on) => {
  const kept = normalizeWarSettings(value) ?? EMPTY;
  return compactWarSettings({ ...kept, mechanics: { ...kept.mechanics, [key]: on === true } });
};

// What the men-a-counter and share-of-people fields show: "" for the default.
export const warNumberText = (value, key) => {
  const number = normalizeWarSettings(value)?.[key];
  if (number === null || number === undefined) return "";
  return key === "menPerCounter" ? formatPopulationFigure(number) : String(number);
};

// The settings after an author typed `text` into the men-a-counter, the
// share-of-people or the importance-of-technology field: { settings, ok }. An
// empty field is the default again; a figure past the bounds is held to them (1
// to MEN_PER_COUNTER_MOST men, 1 to 100 percent, 0 to TECHNOLOGY_WEIGHT_MOST),
// where normalizeWarSettings would drop it; ok is false for text that is no
// figure, the settings then left as they were.
export const withWarNumber = (value, key, text) => {
  const raw = String(text ?? "").trim();
  if (raw === "") return { settings: withWarSettings(value, { [key]: null }), ok: true };
  const number = key === "menPerCounter"
    ? readPopulationFigure(raw)
    : Number(raw.replace(/\s*%$/, "").replace(",", "."));
  // (The importance of technology may be 0: the men alone.)
  const least = key === "technologyWeight" ? 0 : Number.MIN_VALUE;
  if (!Number.isFinite(number) || number < least) return { settings: compactWarSettings(value), ok: false };
  const held = key === "menPerCounter"
    ? within(Math.round(number), 1, MEN_PER_COUNTER_MOST)
    : key === "technologyWeight" ? within(number, 0, TECHNOLOGY_WEIGHT_MOST) : within(number, 1, 100);
  return { settings: withWarSettings(value, { [key]: held }), ok: true };
};

// Merchant shipping (runtime/unitTypeSets.js normalizeShipping): its fields, each with the most it may be.
export const SHIPPING_FIELDS = Object.freeze([["km", 5000], ["lift", 500], ["feeds", 2000]]);

// The merchant shipping a scenario's wars are fought with, as the engine reads it (armsOf): its own (`own` true), or,
// where it says none, the shipping of the set it fights with: the carried-over set for its era where it has no sea or
// air types and has never said where they came from, else the plain one.
//   unitTypes  the form's unit types;  gameDate  the form's start date
export const scenarioShippingOf = (value, unitTypes, gameDate = "") => {
  const kept = normalizeWarSettings(value);
  const date = String(gameDate ?? "");
  const { shipping } = armsOf({ unitTypes, warSettings: value ?? {} }, { era: eraOf(date, kept?.era ?? null), date });
  return { own: Boolean(kept?.shipping), shipping };
};

// The settings with one field of the merchant shipping set to `figure`, the others as `shown` (what the author sees,
// the scenario's own or the default): the whole of it becomes the scenario's own. A figure that is no shipping's (0 or
// below, or no figure) leaves the settings as they were.
export const withShipping = (value, field, figure, shown) => {
  const next = normalizeShipping({ ...(shown ?? {}), [field]: figure });
  return next ? withWarSettings(value, { shipping: next }) : compactWarSettings(value);
};
// The settings with no shipping of their own: the default again.
export const withoutShipping = (value) => withWarSettings(value, { shipping: null });
