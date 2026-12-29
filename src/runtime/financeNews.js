/*! Open Historia — public finance milestones. AGPL-3.0-or-later (see LICENSE). */
import { modernDayFinanceEvents } from "./modernDayFinance.js";

// A public default is news. Account balances and the private treasury
// ledger are not. Both clock days and ordinary skips use the same dates.
export function financeNews(world, from, to, game, translate, nameOf = key => key) {
  return modernDayFinanceEvents(world, to, from).map(({ type, date, country }) => {
    const crisis = type === "default";
    const title = crisis ? "{{country}} defaults on its debt" : "{{country}} exits default";
    const details = crisis ? "Debt is restructured. Growth, stability and reputation fall."
      : "Interest is manageable again. Stability and reputation begin to recover.";
    return {
      id: "finance-" + date + "-" + type + "-" + country, date, round: game.round,
      kind: "world", notable: true, playerRelated: game.country === country,
      concerns: [country], title: translate(title, { country: nameOf(country) }), description: translate(details),
    };
  });
}
