/*! Open Historia — display units for the Country accounts. AGPL-3.0-or-later. */
import { economicDisplayMinorValue, economicCurrencySymbol, formatEconomicDisplayMinor } from "../../runtime/economicDisplayCurrency.js";
import { diffGameDays } from "../../runtime/gameDates.js";
import { DEFAULT_LANGUAGE, getStoredLanguage, LANGUAGES } from "../../runtime/i18n.js";

// The game language can differ from the desktop locale.
function accountLocale() {
    const code = getStoredLanguage();
    return LANGUAGES.some(language => language.code === code) ? code : DEFAULT_LANGUAGE;
}

// Keep cents exact through conversion. Only the short label is rounded.
export function cashLabel(value, currency, signed = false) {
    // Costs are negated in integer cents. The display helpers accept
    // canonical decimal strings even beyond the safe integer range.
    if (typeof value === "bigint") value = String(value);
    const cents = economicDisplayMinorValue(value, currency);
    if (cents == null) return { text: "—", exact: "—" };
    const positive = cents > 0n;
    const sign = positive && signed ? "+" : "";
    const exact = sign + formatEconomicDisplayMinor(value, currency);
    const magnitude = cents < 0n ? -cents : cents;
    if (magnitude < 10000000n) return { text: exact, exact };
    const compact = new Intl.NumberFormat(accountLocale(), { notation: "compact", maximumSignificantDigits: 4 });
    const text = (cents < 0n ? "−" : sign) + economicCurrencySymbol(currency) + compact.format((magnitude + 50n) / 100n);
    return { text, exact };
}

export function rateLabel(value, signed = false) {
    if (!Number.isFinite(value)) return "—";
    return (signed && value > 0 ? "+" : "") + value.toLocaleString(accountLocale(), { maximumFractionDigits: 3 }) + "%";
}

// Compare the two forecasts at the precision the player sees. Both may be
// below today's reading even when changing the policy improves the outlook.
export function marketForecastRow(today, unchanged, proposed, locale = accountLocale()) {
    const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format;
    const before = format(unchanged), after = format(proposed);
    const change = before === after ? "" : proposed > unchanged ? "up" : "down";
    return { today: format(today), before, after, change };
}

export function spendingBars(view) {
    const revenue = Number(view.revenueMinor);
    const spending = Number(view.expenditureMinor);
    const interest = Math.max(0, Math.min(spending, Number(view.interestMinor)));
    const scale = Math.max(1, revenue, spending);
    return [revenue, spending - interest, interest].map(n => Number.isFinite(n / scale) ? Math.max(0, n / scale * 100) : 0);
}

export function daysToReview(date, view) {
    if (!date || !view?.nextReviewDate) return null;
    const days = diffGameDays(date, view.nextReviewDate);
    return Number.isInteger(days) && days >= 0 ? days : null;
}
