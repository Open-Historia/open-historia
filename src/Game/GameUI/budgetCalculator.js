/*! Open Historia — comparing orders before the longer quarterly estimate. AGPL-3.0-or-later. */
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";
import { budgetOutlook } from "../../runtime/budgetOutlook.js";

// Run the same calculation in the worker and in the local fallback.
// Retain one opening ledger for this window. A change of date, owner,
// clock mode or source world supplies a fresh opening.
export function budgetCalculator(quote = modernDayFinanceView, forecast = budgetOutlook) {
    let base, current, previous, lastDraft;
    return ({ opening, changes, quarterly = true, sameDraft }, deliver) => {
        if (opening) {
            base = opening;
            current = previous = lastDraft = undefined;
        }
        const { world, country, date, book } = base;
        const draft = !changes ? world : sameDraft && lastDraft ? lastDraft : { ...world, ...changes };
        const monthly = !changes ? book : draft === lastDraft ? previous : quote(draft, country, date);
        previous = monthly;
        lastDraft = draft;
        if (!quarterly || !monthly) return deliver({ current: book, next: monthly });
        if (changes) deliver({ current: book, next: monthly, partial: true });
        current ??= forecast(world, country, date, book, base);
        const next = changes ? forecast(draft, country, date, monthly, base) : current;
        deliver({ current, next });
    };
}
