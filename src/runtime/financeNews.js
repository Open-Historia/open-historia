/*! Open Historia — public finance milestones. AGPL-3.0-or-later (see LICENSE). */
import { compareGameDates } from "./gameDates.js";
import { modernDayFinanceEvents } from "./modernDayFinance.js";

// A public default is news. Account balances and the private treasury
// ledger are not. Both clock days and ordinary skips use the same dates.
export function financeNews(world, from, to, game, translate, nameOf = key => key) {
  const reports = modernDayFinanceEvents(world, to, from).map(({ type, date, country }) => {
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
  // Only the player's bank sends personal updates. A long skip reports
  // its latest decision, without hundreds of foreign rate notifications.
  const country = game.country;
  const change = world.modernDayFinance?.byPolity?.[country]?.rateDecision;
  if (change && compareGameDates(change.date, from) > 0 && compareGameDates(change.date, to) <= 0) {
    reports.push({
      id: "bank-" + change.date + "-" + country, date: change.date, round: game.round,
      kind: "world", playerRelated: true, audience: [country], concerns: [country],
      title: translate("Central bank") + " · " + nameOf(country),
      description: translate("Policy rate") + " " + change.from + "% → " + change.to + "%\n" +
        translate("Next quarterly review") + " · " + translate("Automatic"),
    });
    reports.sort((a, b) => compareGameDates(a.date, b.date));
  }
  return reports;
}
