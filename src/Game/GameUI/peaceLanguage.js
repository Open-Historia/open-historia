/*! Open Historia — display wording for saved diplomatic clauses. AGPL-3.0-or-later (see LICENSE). */

// The machine fields stay in their original language. These are exact
// whole-clause matches for historical saves. Never infer a new settlement
// from a word embedded in a longer condition, particularly a negation.
import { peaceClause } from "../../runtime/peaceTerms.js";

const fixed = new Map([
  ["immediate ceasefire upon agreement", "Immediate ceasefire upon agreement"],
  ["immediate ceasefire", "Immediate ceasefire"],
  ["ceasefire", "Ceasefire"],
  ["direct military communication mechanism for incident prevention", "A direct military hotline to prevent incidents"],
  ["no reparations", "nobody pays reparations"],
  ["no reparations payments", "nobody pays reparations"],
  ["no annexations", "No annexations"],
  ["prisoner exchange", "Exchange of prisoners"],
  ["exchange of prisoners", "Exchange of prisoners"],
  ["security guarantees", "Security guarantees"],
]);
function localClause(original, t) {
  const part = original.replace(/[.]$/, "");
  const key = fixed.get(part.toLowerCase());
  if (key) return t(key);
  const independence = part.match(/^(.+?) remains sovereign and (?:is )?not a puppet of (.+)$/i);
  if (independence) return t("{{country}} remains sovereign and is not a puppet of {{other}}", {
    country: t(independence[1]), other: t(independence[2]),
  });
  const talks = part.match(/^separate security talks on (.+?) without prejudice to status$/i);
  if (talks) {
    const places = talks[1].split(/, | and /i).map(name => t(name)).join(", ");
    return t("Separate security talks without prejudging the status of these territories ({{places}})", { places });
  }
  return t(original);
}

// Localize the displayed wording after validation. A translation can be
// longer than the saved field, so it must not go through its length cap.
export const localConditions = (conditions, t) => conditions.replace(/[^;]+/gu, original => {
  const part = original.trim();
  if (!part) return original;
  return original.replace(part, () => localClause(peaceClause(part), t));
});
