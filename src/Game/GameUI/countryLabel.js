/*! Open Historia — display names in the language selected for the interface. AGPL-3.0-or-later. */
import { polityDisplayName } from "../../runtime/polityNames.js";
import { lookupLabel } from "../../runtime/translator.js";

// A renamed or fictional polity may have a title but no dictionary entry.
// Localise its label at display time without touching the stored identity.
export function countryLabel(code) {
  const name = polityDisplayName(code);
  return lookupLabel(name) || name;
}
