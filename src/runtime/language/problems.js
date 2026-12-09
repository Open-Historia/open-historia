/*! Open Historia — what the language's checker found, in words © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The checker (language/check.js) names each problem by a code; every editor
// (the Workshop's achievements and scripted events, the Modding tab, the text
// editor's inline marks) and the AI builder's repair request say it with these
// words. The words are the interface's (the language packs translate them);
// the AI is given them in English, with the place each was found.
//
// Pure, and loads in plain Node.

export const PROBLEM_TEXT = Object.freeze({
  "not-a-program": "Its program could not be read.",
  "wrong-format": "This was written for another kind of file.",
  "bad-version": "Its version number could not be read.",
  "newer-version": "It was made with a newer version of Open Historia. Update the game to use it.",
  "not-a-list": "A list in its program could not be read.",
  "too-many-variables": "It has more variables than an achievement may have.",
  "bad-variable": "One of its variables could not be read.",
  "bad-variable-name": "A variable needs a name of letters, digits, spaces, dashes or underscores, at most 40 long.",
  "duplicate-variable": "Two of its variables have the same name.",
  "bad-scope": "A variable is kept neither for this game nor for every game.",
  "bad-variable-type": "A variable is of no kind the game knows.",
  "bad-initial": "A variable's starting value does not fit its kind.",
  "too-deep": "Its blocks are nested too deeply.",
  "unknown-value": "One of its blocks is of a kind this version of the game does not know.",
  "missing-value": "A slot that needs a value is empty.",
  "bad-number": "A number block holds no number.",
  "bad-text": "A text block holds too much text.",
  "bad-bool": "A yes-or-no block holds neither.",
  "unknown-field": "A trigger's detail is used under a trigger that does not give it.",
  "unknown-variable": "A block uses a variable this achievement does not have.",
  "not-a-set": "A list block is used on a variable that is not a list.",
  "not-a-number": "A number block is used on a variable that is not a number.",
  "set-not-settable": "A list variable is set with a single value; add to it instead.",
  "wrong-type": "A block is in a slot of another kind: a number where a yes-or-no is needed, or the like.",
  "missing-trigger": "A script has no trigger.",
  "unknown-trigger": "A script's trigger is of a kind this version of the game does not know.",
  "bad-date": "A date must be written as year-month-day, for example 1945-05-08.",
  "unknown-statement": "One of its blocks is of a kind this version of the game does not know.",
  "missing-statement": "A step of a script could not be read.",
  "bad-toast": "A message must have words, at most 160 letters.",
  "no-scripts": "It has no script: put a trigger block and something under it.",
  "too-many-scripts": "It has more scripts than an achievement may have (16).",
  "bad-script": "A script could not be read.",
  "too-many-nodes": "Its program is larger than an achievement may be (600 blocks).",
  "not-an-achievement": "This achievement could not be read.",
  "bad-id": "Its id could not be read.",
  "bad-title": "It needs a name of at most 80 letters.",
  "bad-description": "Its description is longer than 240 letters.",
  "bad-category": "Its category is of no kind the game knows.",
  "bad-target": "Its progress bar needs a goal between 1 and 100000.",
  "too-many-achievements": "A scenario may have at most 100 achievements; this one is past them.",
  "duplicate-id": "Two achievements share one id.",
  "tier-unknown": "It opens after an achievement this scenario does not have (or one with problems of its own).",
  "tier-ring": "Its tiers lead back to it, so none of them could ever open: one of them must open after none.",
  // The language beyond achievements.
  "not-in-kind": "A block is used where it is not allowed: an achievement only watches and unlocks, and only a scripted event or a mod may change the world.",
  "trigger-not-in-kind": "A script's trigger is not one this kind of program can listen for.",
  "scope-not-in-kind": "A scripted event's or a mod's variables are kept for the game only.",
  "bad-binding": "A trigger's details are named with one plain word, such as war.",
  "bad-note": "A comment is too long.",
  // A mod's file.
  "not-a-mod": "This mod could not be read.",
  "bad-mod-id": "A mod needs a short id of small letters, digits and dashes.",
  "reserved-mod-id": "A mod's id cannot begin with scenario--: that is how a scenario's own mods are told apart.",
  "bad-mod-name": "A mod needs a name of at most 80 letters.",
  "bad-mod-version": "A mod's version is at most 24 letters, such as 1.2.",
  "too-many-stats": "A mod may have at most 16 figures of its own.",
  "bad-stat": "One of the mod's figures could not be read.",
  "bad-stat-id": "A figure needs a short key of letters and digits, starting with a letter.",
  "bad-stat-name": "A figure needs a name.",
  "duplicate-stat": "Two of the mod's figures share one key.",
  "bad-stat-bounds": "A figure's lowest value must not be above its highest.",
  "too-many-programs": "A mod may have at most 16 programs.",
  "bad-program": "One of the mod's programs could not be read.",
  "bad-program-id": "A program needs a short id of small letters, digits and dashes.",
  "duplicate-program": "Two of the mod's programs share one id.",
  "too-many-rules": "A mod may have at most 8 AI rules.",
  "rule-too-long": "An AI rule is at most 600 letters.",
  "rules-too-long": "A mod's AI rules together are at most 2000 letters.",
  "too-many-panels": "A mod may have at most 4 panels.",
  "bad-panel": "One of the mod's panels could not be read.",
  "bad-panel-title": "A panel needs a title.",
  "too-many-rows": "A panel may have at most 12 rows.",
  "bad-row": "A row of a panel could not be read.",
  "unknown-stat": "A panel shows a figure the mod does not have.",
  "mod-too-large": "This mod's file is too large.",
  "too-many-mods": "A scenario may have at most 12 mods; this one is past them.",
  "duplicate-mod": "Two of the scenario's mods share one id.",
  // A mod's stage and interface.
  "bad-stage": "The mod's stage could not be read.",
  "bad-picture": "A picture is not a PNG, JPEG, GIF or WebP picture, or is too large.",
  "pictures-too-large": "The mod's pictures together are too large.",
  "too-many-sprite": "A stage may have at most 64 sprites.",
  "bad-sprite": "A sprite needs a name.",
  "duplicate-sprite": "Two sprites share one name, or a sprite has the name of one of the game's own buttons.",
  "reserved-sprite-name": "A sprite cannot be named edge, mouse, myself or random: the scripts already use those words.",
  "too-many-costume": "A sprite may have at most 24 costumes.",
  "bad-costume": "A costume needs a name.",
  "duplicate-costume": "Two costumes of one sprite share one name.",
  "no-costume": "A sprite needs at least one costume.",
  "too-many-blocks": "A program may have at most 32 blocks of its own.",
  "bad-block-name": "A block of your own needs a name of one plain word that the language does not already use.",
  "duplicate-block": "Two blocks of your own share one name.",
  "bad-block-inputs": "A block of your own takes at most four inputs, each named with one plain word that the language does not already use, no two alike.",
  "unknown-block": "A step runs a block of your own that this program does not have.",
  "unknown-input": "A value reads an input that its block does not have.",
  "bad-sound": "A sound is not an MP3, WAV or Ogg sound, or is too large.",
  "bad-part": "The mod changes a button the game does not have, or the same one twice.",
});

// The same problems for a scripted event or a mod: only the words that name
// the kind of program differ.
const OTHER_KIND_TEXT = Object.freeze({
  "too-many-variables": "It has more variables than it may have.",
  "unknown-variable": "A block uses a variable this program does not have.",
  "too-many-scripts": "It has more scripts than it may have.",
  "too-many-nodes": "Its program is larger than it may be.",
});

// A problem's words, for a program of `kind`.
export const problemText = (code, { kind = "achievement" } = {}) => (
  (kind !== "achievement" ? OTHER_KIND_TEXT[code] : null) ?? PROBLEM_TEXT[code] ?? PROBLEM_TEXT["not-a-program"]
);
