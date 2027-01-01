/*! Open Historia — the domestic market at the next review. AGPL-3.0-or-later. */
import React from "react";
import { uiString as t } from "../../runtime/translator.js";
import { marketKeys } from "../../runtime/domesticMarket.js";
import { CycleForecast } from "./BusinessCycle.jsx";
import { marketForecastRow, rateLabel } from "./countryAccounts.js";

export const policyHelp = {
  income: "Higher income tax leaves households less to spend.",
  payroll: "Higher contributions raise revenue but make hiring more expensive.",
  business: "Higher corporate tax reduces investment and research.",
  sales: "Higher consumption tax raises prices and weakens demand.",
  customs: "Higher duties raise import costs. Only delivered goods pay duties.",
  health: "Better healthcare keeps people in work and improves stability.",
  schools: "Education builds skills and supports new technology.",
  welfare: "Benefits support demand and help households through a downturn.",
  works: "Better infrastructure lowers distribution costs and speeds up projects.",
  science: "Research improves productivity and attracts investment.",
  security: "Security spending improves stability and tax collection.",
  administration: "Public administration improves tax collection and logistics.",
  defence: "Higher military funding improves combat readiness. Larger forces and active operations cost more.",
  wages: "Higher wages increase spending power. A sharp rise raises prices and can slow hiring.",
};
const names = { demand: "Household demand", labour: "Workforce", logistics: "Logistics",
  technology: "Technology", investment: "Private investment", collection: "Tax collection" };

// A common centre line is the opening index. Give the direction and value
// as text as well, so judging a colour or the length of a bar is optional.
export function DomesticMarket({ current, next, compare, cash }) {
  const market = next.market;
  return <section data-oh-part="budget.market" className="oh-market">
    <CycleForecast current={current.market} next={market} />
    <h3>{t("Quarterly forecast")}</h3>
    <p>{t("Each index starts at 100. The review weighs each policy by the days it was in force.")}</p>
    <table aria-label={t("Domestic market")}>
      <thead><tr><th /><th>{t("Today")}</th><th>{t("Unchanged")}</th><th>{t("With changes")}</th></tr></thead>
      <tbody>{marketKeys.map(key => {
        const today = market.current[key], projected = market.projection[key];
        const row = marketForecastRow(today, current.market.projection[key], projected);
        const size = Math.min(50, Math.abs(projected - 100)*2.5);
        return <tr key={key} data-market-index={key}>
          <th scope="row">{t(names[key])}
            <span className="oh-market-bar" dir="ltr" aria-hidden="true">
              <i style={{ left: (projected < 100 ? 50-size : 50) + "%", width: size + "%" }} data-low={projected < 100} />
            </span>
          </th>
          <td dir="ltr">{row.today}</td>
          <td dir="ltr">{row.before}</td>
          <td dir="ltr" data-change={row.change}>
            {row.change === "up" ? "↑ " : row.change === "down" ? "↓ " : ""}{row.after}
          </td>
        </tr>;
      })}</tbody>
    </table>
    <h3>{t("Today → forecast if other conditions hold")}</h3>
    {compare("Monthly tax impact", market.monthlyImpactMinor, market.nextImpactMinor, v => cash(v, true))}
    {compare("Project speed", market.capacity, market.nextCapacity, v => rateLabel(100*v))}
    <p>{t("These changes affect the next tax receipts and the work done per funded day.")}</p>
  </section>;
}
