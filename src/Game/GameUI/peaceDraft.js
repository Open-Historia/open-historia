/*! Open Historia — editing a proposal in the diplomatic chat. AGPL-3.0-or-later (see LICENSE). */
import { localConditions } from "./peaceLanguage.js";
import {
  PEACE_CONDITIONS_MOST, PEACE_CONDITION_CHARS, PEACE_CESSIONS_MOST, REPARATIONS_SHARE_CAP,
  REPARATIONS_SHARE_LEAST, REPARATIONS_YEARS_CAP, TERRITORY_RESTORED, normalizeTerms, samePeaceTerms, termsInWords,
} from "../../runtime/peaceTerms.js";

const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();
const percentOf = share => Math.round(share * 10000) / 100;
const names = (terms, to) => (terms?.cessions ?? []).filter(entry => same(entry.to, to)).map(entry => entry.region);

// Everything is read in the viewer's direction. A demand that we become the
// subject must never turn into a demand that the other country become ours.
export const peaceDraft = (viewer, enemy, existing) => {
  const terms = normalizeTerms(existing);
  const payment = terms.reparations;
  const target = terms.annexed?.country || terms.puppet?.subject;
  const country = same(target, viewer) && target ? "keep"
    : terms.annexed ? "annex" : terms.puppet?.kind || "free";
  return {
    ground: terms.territory, country,
    money: payment ? (same(payment.payer, viewer) ? "we" : "they") : "none",
    percent: payment ? String(percentOf(payment.share)) : "1",
    years: payment ? String(payment.years) : "5",
    theirs: names(terms, viewer).join(", "),
    ours: names(terms, enemy).join(", "),
    more: (terms.conditions ?? []).join("\n"),
  };
};

const decimal = text => Number(String(text).trim().replace(",", "."));
const paymentOf = ({ money, percent, years }, mine, other) => {
  if (money === "none") return null;
  const [payer, receiver] = money.startsWith("they") ? [other, mine] : [mine, other];
  const heavy = money.endsWith("heavy");
  return {
    payer, receiver,
    share: percent == null ? (heavy ? 0.03 : 0.01) : Math.round(decimal(percent) * 100) / 10000,
    years: years == null ? (heavy ? 10 : 5) : Number(years),
  };
};

export const termsFromForm = ({ viewer, enemy, original, ground = TERRITORY_RESTORED, money = "none", country = "free",
  percent, years, theirs = "", ours = "", more = "" } = {}) => {
  const mine = clean(viewer);
  const other = clean(enemy);
  const cede = (text, to) => {
    // Preserve names containing commas when the field was left as received.
    const before = names(original, to);
    const regions = text === before.join(", ") ? before : text.split(",").map(clean).filter(Boolean);
    return regions.map(region => ({ region, to }));
  };
  const annexed = country === "annex" ? { country: other, by: mine } : country === "keep" && original?.annexed;
  const puppet = ["satellite", "protectorate", "client"].includes(country)
    ? { subject: other, overlord: mine, kind: country } : country === "keep" && original?.puppet;
  return {
    territory: ground,
    reparations: paymentOf({ money, percent, years }, mine, other),
    ...(annexed ? { annexed } : {}),
    ...(puppet ? { puppet } : {}),
    cessions: [
      ...(same(annexed?.country, other) ? [] : cede(theirs, mine)),
      ...(same(annexed?.country, mine) ? [] : cede(ours, other)),
    ],
    conditions: String(more ?? "").split(/\r?\n/).map(clean).filter(Boolean),
  };
};

export const draftProblem = (draft, terms, original) => {
  const { share, years } = terms.reparations ?? {};
  if (terms.reparations && (!(share >= REPARATIONS_SHARE_LEAST / 2 && share <= REPARATIONS_SHARE_CAP)
      || decimal(draft.percent) !== percentOf(share) || !Number.isInteger(years) || years < 1 || years > REPARATIONS_YEARS_CAP)) return "payment";
  const { cessions, conditions } = terms;
  const regions = new Set(cessions.map(({ region }) => region.toLowerCase()));
  if (cessions.length > PEACE_CESSIONS_MOST || regions.size !== cessions.length || cessions.some(entry => entry.region.length > 120)
      || conditions.length > PEACE_CONDITIONS_MOST || new Set(conditions).size !== conditions.length
      || conditions.some(line => line.length > PEACE_CONDITION_CHARS)) return "conditions";
  if (original && samePeaceTerms(terms, original)) return "unchanged";
  return "";
};

// Use the same language pack as the settlement and keep free text intact.
export const peaceWording = (terms, translate) => termsInWords(terms, {
  word: key => translate(key),
  say: (key, values) => translate(key, Object.fromEntries(Object.entries(values).map(([field, value]) => [
    field, field === "conditions" ? localConditions(value, translate) : ["country", "value", "to", "subject", "overlord", "payer", "receiver"].includes(field) ? translate(value) : value,
  ]))),
});
