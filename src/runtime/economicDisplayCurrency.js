/*! OpenHistoria - live presentation-only GDP display currency.
 * Pure conversion and validation live in server/ for the desktop and web
 * backends; game.json is the only persisted preference owner.
 */
export {
  DEFAULT_ECONOMIC_DISPLAY_CURRENCY, ECONOMIC_DISPLAY_CURRENCIES,
  normalizeEconomicDisplayCurrency, validEconomicDisplayCurrency,
  assertEconomicDisplayCurrencyChoice, economicCurrencyLabel, economicCurrencySymbol,
  economicDisplayRate, economicDisplayUnitLabel, toDisplayCurrency, fromDisplayCurrency,
  formatEconomicDisplayValue, economicDisplayMinorValue, canonicalMinorFromModeledMoney,
} from "../../server/economicDisplayCurrency.js";
import {
  DEFAULT_ECONOMIC_DISPLAY_CURRENCY,
  normalizeEconomicDisplayCurrency, economicCurrencySymbol, economicDisplayMinorValue,
  formatEconomicDisplayMinor as referenceAmount,
} from "../../server/economicDisplayCurrency.js";
import { DEFAULT_LANGUAGE, getStoredLanguage, LANGUAGES } from "./i18n.js";

// Keep ledger values in integer minor units, including beyond the safe
// range of Number. Both the decimal separator and the last two digits
// follow the game's language, even when the desktop uses another one.
let local;
export function formatEconomicDisplayMinor(value, currency) {
  const language = getStoredLanguage();
  if (language === DEFAULT_LANGUAGE || !LANGUAGES.some(item => item.code === language)) {
    return referenceAmount(value, currency);
  }
  const cents = economicDisplayMinorValue(value, currency);
  if (cents == null) return "—";
  if (local?.language !== language) {
    local = {
      language,
      whole: new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      fraction: new Intl.NumberFormat(language, { minimumIntegerDigits: 2, useGrouping: false }),
    };
  }
  const magnitude = cents < 0n ? -cents : cents;
  const amount = local.whole.formatToParts(magnitude / 100n)
    .map(part => part.type === "fraction" ? local.fraction.format(magnitude % 100n) : part.value).join("");
  return (cents < 0n ? "-" : "") + economicCurrencySymbol(currency) + amount;
}

let activeCurrency = DEFAULT_ECONOMIC_DISPLAY_CURRENCY;
const listeners = new Set();
export const getActiveEconomicDisplayCurrency = () => activeCurrency;
export const subscribeEconomicDisplayCurrency = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const setActiveEconomicDisplayCurrency = (value) => {
  const next = normalizeEconomicDisplayCurrency(value);
  if (next === activeCurrency) return;
  activeCurrency = next;
  for (const listener of listeners) listener();
};
