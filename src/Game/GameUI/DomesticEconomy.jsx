/*! Open Historia — economic pressure in the player's Politics view */
import React from "react";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getLanguageOptions, getStoredLanguage } from "../../runtime/i18n.js";
import { domesticEconomySnapshot } from "../../runtime/politicalStructuralPressure.js";
import { uiString } from "../../runtime/translator.js";

const labels = {
  gdpGrowth: ["GDP growth", "Economic strain"],
  inflation: ["Inflation", "Cost-of-living pressure"],
  unemployment: ["Unemployment", "Job market strain"],
};

export function DomesticEconomy({ economy, onOpenAdvisor }) {
  const snapshot = domesticEconomySnapshot(economy);
  if (!snapshot) return null;
  const storedLanguage = getStoredLanguage();
  const language = getLanguageOptions().some(entry => entry.code === storedLanguage) ? storedLanguage : "en";
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 2 });
  const points = new Intl.NumberFormat(language, { signDisplay: "exceptZero", maximumFractionDigits: 2 });
  const since = snapshot.since && uiString("Since {{readableDate}}", { readableDate: formatGameDateShort(snapshot.since, language) });
  const rows = snapshot.rows.map(({ key, value, change, pressure }) => ({
    key,
    name: uiString(labels[key][0]),
    level: percent.format(value / 100),
    delta: change === null ? "" : uiString("{{value}} pp", { value: points.format(change) }),
    issue: pressure ? uiString(labels[key][1]) : "",
  }));
  const draft = () => onOpenAdvisor([
    uiString("Suggest two ways to respond to these figures. Compare costs and likely public reactions. Do not issue orders."),
    since,
    ...rows.map(row => [row.name, row.level, row.delta, row.issue].filter(Boolean).join(" · ")),
  ].filter(Boolean).join("\n"));

  return (
    <section className="oh-country-domestic-economy" data-oh-part="country.domesticEconomy" data-no-translate>
      <div className="oh-country-politics-section-head">
        <span className="oh-country-politics-kicker">{uiString("Economy and society")}</span>
        {since && <span>{since}</span>}
      </div>
      {rows.map(row => (
        <div key={row.key} className="oh-country-economy-row" data-economy-metric={row.key} data-pressure={Boolean(row.issue)}>
          <div>{row.name}{row.issue && <small>{row.issue}</small>}</div>
          <strong><bdi>{row.level}</bdi></strong>
          {since && <span><bdi>{row.delta}</bdi></span>}
        </div>
      ))}
      {onOpenAdvisor && (
        <button type="button" className="oh-country-politics-button" data-oh-part="country.askEconomy" onClick={draft}>
          {uiString("Ask advisor")}
        </button>
      )}
    </section>
  );
}
