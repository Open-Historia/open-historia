/*! Open Historia — national flag preview. AGPL-3.0-or-later. */
// i18n-ignore: instruction to the model.
export function advisorFlagDirective(searchable) {
  return [
    "[National flags — review]",
    "Only if explicitly asked to change a country's flag, offer one flag for that named country or the player's country. Use its exact canonical name. Describe a preview in the conversation language. Never claim it is adopted yet. The preview also sets the country's map colour from the main visible field.",
    searchable ? "First use list_flags to look for the requested design by name or colour. Reuse an accurate match by its exact catalogue name. A flag that only contains the colour is not a match for a plain field." : "Reuse an existing flag by name when it matches exactly.",
    'Give one fenced ```flagdraft block with ONE JSON object. Existing flag: {"country":"Portugal","flagOf":"Exact saved name"}. Otherwise design it, for example {"country":"Portugal","pattern":"solid","colors":["#BB2030"]}. Allowed patterns: solid (one colour), horizontal or vertical (2–5), diagonal (2), cross (2 or 3). Optionally add "symbol":"star", "disc" or "diamond" with "ink":"#FFFFFF". Use six-digit hex. Never include code, markup or URLs.',
    "This supersedes ordinary action instructions for changing a flag. Keep the reply to this review. Do not mix in other blocks or queue a second version.",
  ].join("\n");
}
