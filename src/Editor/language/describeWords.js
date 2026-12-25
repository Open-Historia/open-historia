/*! Open Historia — "Describe it": the dialog's words for each kind of program © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One entry for every kind of program the language has (language/vocabulary.js
// PROGRAM_KINDS; aiBuilder.test.js holds it to that): a kind without its own
// words would be described, and asked of the model, as another kind.
//
// Pure, and loads in plain Node.

export const DESCRIBE_WORDS = Object.freeze({
  achievement: { title: "Describe an achievement", placeholder: "Unlocked when the player wins three wars against the largest country on the map." },
  event: { title: "Describe a scripted event", placeholder: "On 28 June 1914 the archduke is shot; Austria-Hungary declares war on Serbia, and the player is asked whether Russia mobilises." },
  mod: { title: "Describe what the mod does", placeholder: "Every country has a Faith figure that rises in peace and falls in war; a Pray button raises it." },
  stage: { title: "Describe what the stage does", placeholder: "A ball bounces off the edges of the stage; the arrow keys move a paddle, and each catch adds one to a score shown at the top." },
});
