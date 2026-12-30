/*! Open Historia — public finance milestones. AGPL-3.0-or-later (see LICENSE). */
import { addGameMonths, compareGameDates } from "./gameDates.js";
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
  const entry = world.modernDayFinance?.byPolity?.[country];
  // A budget warning is for the government alone. Once the deadline
  // passes, the public restructuring report takes its place.
  const due = entry?.distressDate;
  const cleared = entry?.resolvedDate;
  const date = due || (!entry?.defaulted && cleared);
  if (date && compareGameDates(date, from) > 0 && compareGameDates(date, to) <= 0) {
    reports.push({
      id: "solvency-" + date + "-" + country, date, round: game.round,
      kind: "world", notable: true, playerRelated: true, audience: [country], concerns: [country],
      title: translate(due ? "Time to default" : "Default averted"),
      description: due ? addGameMonths(date, 12) + "\n" +
        translate("Cover the shortfall or cut interest below 55% of revenue. Keep debt within 1,000% of GDP.")
        : translate("Your country can service its debt again."),
    });
  }
  const change = entry?.rateDecision;
  if (change && compareGameDates(change.date, from) > 0 && compareGameDates(change.date, to) <= 0) {
    reports.push({
      id: "bank-" + change.date + "-" + country, date: change.date, round: game.round,
      kind: "world", playerRelated: true, audience: [country], concerns: [country],
      title: translate("Central bank") + " · " + nameOf(country),
      description: translate("Policy rate") + " " + change.from + "% → " + change.to + "%\n" +
        translate("Next quarterly review") + " · " + translate("Automatic"),
    });
  }
  return reports.sort((a, b) => compareGameDates(a.date, b.date));
}
