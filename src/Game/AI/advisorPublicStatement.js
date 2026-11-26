/*! Open Historia — the door a public statement the advisor makes goes through. AGPL-3.0-or-later. */
// A public statement in the player's name is a feature of its own (the
// statement the government issues to the world), not a post on Rostra. When a
// reply carries out a "statement" entry (advisorCarryOut.js), the game hands it
// to this door: an async function ({ text }) => ({}), which makes the statement
// through that feature and throws, with the reason in plain words, when it
// cannot.
//
// Null while the game has no such feature: the advisor is then never offered
// statements (main.jsx buildAdvisorSystemPrompt), and an entry that names one
// anyway is refused with a note on the reply's card (readCarryOutBlock).
export const advisorPublicStatementDoor = null;

export const advisorCanMakeStatements = () => typeof advisorPublicStatementDoor === "function";
