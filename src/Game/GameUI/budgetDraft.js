/*! Open Historia — editing one page of a live national budget. AGPL-3.0-or-later. */
import { civil, receipts } from "../../runtime/budgetPolicy.js";

const fields = [receipts, ["defence", ...civil], ["wages"]];

// Keep only the player's edits. A new fiscal day can update another
// setting while the dialog is open, including one on another page.
export function budgetDraft(current, previous, patch) {
    const next = { ...previous };
    for (const [key, value] of Object.entries(patch)) {
        if (value === current[key]) delete next[key];
        else next[key] = value;
    }
    return next;
}

export function resetBudgetPage(current, previous, page) {
    const patch = Object.fromEntries((fields[page] ?? []).map(key => [key, 100]));
    return budgetDraft(current, previous, patch);
}

export const budgetPages = (plan, base) => fields.map(keys => keys.some(key => plan[key] !== (base?.[key] ?? 100)));
