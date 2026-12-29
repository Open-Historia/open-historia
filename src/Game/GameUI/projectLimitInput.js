/*! Open Historia — project spending in the selected display currency. AGPL-3.0-or-later. */
import { canonicalMinorFromModeledMoney, economicDisplayMinorValue, normalizeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";

export function limitField(limit, currency) {
    if (limit === null) return "";
    const cents = economicDisplayMinorValue(limit, currency);
    if (cents === null) return "";
    return String(cents / 100n) + (cents % 100n ? "." + String(cents % 100n).padStart(2, "0") : "");
}

// A blank or ambiguous amount never means unlimited or zero.
export function readLimit(text, currency) {
    if (typeof text !== "string" || text.length > 50) return undefined;
    const localized = text.trim().normalize("NFKC").replace(/[٠-٩۰-۹০-৯०-९๐-๙]/gu, digit => {
        for (const zero of ["٠", "۰", "০", "०", "๐"]) {
            const n = digit.codePointAt(0) - zero.codePointAt(0);
            if (n >= 0 && n < 10) return String(n);
        }
        return digit;
    }).replace(/٫/g, ".").replace(/٬/g, " ");
    // Accept a pasted grouped amount without silently changing misplaced digits.
    if (localized.includes(" ") && !/^\d{1,3}( \d{3})+([.,]\d{1,2})?$/.test(localized)) return undefined;
    const input = localized.replace(/ /g, "");
    if (!/^\d{1,15}([.,]\d{1,2})?$/.test(input)) return undefined;
    const [whole, fraction = ""] = input.split(/[.,]/);
    const cents = Number(whole + fraction.padEnd(2, "0"));
    const value = canonicalMinorFromModeledMoney(cents, 2, normalizeEconomicDisplayCurrency(currency));
    if (value === null || (cents && !value)) return undefined;
    return value;
}

// Leave room for construction and loan service, even on a handover.
// This is an estimate based on today's numbers, never a promise of funds.
export function surplusLimit(view) {
    const monthly = BigInt(view.balanceMinor) + BigInt(view.allocation.projectMinor);
    const daily = (BigInt(view.dailyBalanceMinor) + BigInt(view.allocation.dailyProjectMinor)) * 30n;
    return Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Number(monthly), Number(daily)));
}
