/*! Open Historia — national supply reports. AGPL-3.0-or-later. */
import { sectors } from "./modernDayTrade.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { buildPublicPoliticalView } from "./politicalKnowledge.js";

const pct = n => Number(n.toFixed(2)) + "%";
export function supplyDescription(market, t) {
  const values = [];
  if (market.pressure > 0) values.push(t("Imports affected") + " " + pct(market.pressure));
  if (market.exportPressure > 0) values.push(t("Export orders affected") + " " + pct(market.exportPressure));
  const worst = Object.keys(sectors).sort((a, b) => market.rows[b].shortage - market.rows[a].shortage)[0];
  if (market.shortage > 0) values.push(t(sectors[worst]) + " · " + t("Shortfall") + " " + pct(market.rows[worst].shortage));
  values.push(t("Economic independence") + " " + pct(market.independence),
    t("Competitiveness") + " " + pct(market.competitiveness));
  if (market.effects.gdpGrowth) values.push(t("Growth impact") + " " + market.effects.gdpGrowth.toFixed(2) + " " + t("percentage points"));
  return values.join(" · ");
}

// A fiscal dispatch may discuss a legislature only when the public record
// identifies the governing parties. A chamber may include vacant seats.
function parliament(world, country, t) {
  const view = buildPublicPoliticalView(world, country);
  const parties = view?.parties || [], total = view?.government?.legislatureSeats;
  if (!(total > 0) || !parties.length || parties.some(p => !Number.isInteger(p.seats)) ||
      parties.reduce((n, p) => n + p.seats, 0) > total) return "";
  const bloc = parties.filter(p => p.ruling || p.coalition || p.role === "governing" || p.role === "coalition");
  const seats = bloc.reduce((n, party) => n + party.seats, 0);
  if (!seats || [...(view.government.rulingPartyIds || []), ...(view.government.coalitionPartyIds || [])]
    .some(id => !bloc.some(p => p.id === id))) return "";
  return t(seats > total / 2
    ? "The governing parties hold {{seats}} of {{total}} seats. They have an outright majority for the budget."
    : "The governing parties hold {{seats}} of {{total}} seats. They lack an outright majority for the budget.", { seats, total });
}

export function productionStory(key, share, t) {
  return [t(sectors[key]) + " · " + t("Imports") + " " + pct(share),
    t("The government has funded an expansion. In 90 days domestic production will cover another ten percentage points of demand.")].join("\n\n");
}

// Choose among stories for which the current edition has evidence. Use the
// live public figures, not a future outcome or a forecast taken a month ago.
export function marketEdition({ world, market, country, date, round, t, nameOf, player, draw = 0 }) {
  const sheet = world.countryStats[country], economy = sheet.economy;
  const related = [country];
  const reading = (key, n) => Number.isFinite(n) ? t(key) + " " + pct(n) : "";
  const summary = [reading("GDP growth", economy.gdpGrowth), reading("Inflation", economy.inflation),
    reading("Unemployment", economy.unemployment)].filter(Boolean).join(" · ");
  const sources = [];
  const add = (title, body, details = summary) => sources.push({ key: title, title: t(title), body, details });
  const sentence = (key, n) => t(key, { share: pct(n) });
  if (market.shortage > .01) {
    const title = market.pressure > 0 ? "Sanctions restrict imports" : market.blockade > 0 ? "Blockades" : "Wartime trade disruption";
    const suppliers = [...market.orders.keys()];
    related.push(...suppliers);
    const routes = suppliers.map(n => nameOf(n)).join(", ");
    add(title, [routes, sentence("Trade disruptions leave {{share}} of demand unmet. Shortages raise costs and make exports less competitive.", market.shortage)].filter(Boolean).join("\n"),
      supplyDescription(market, t));
  }
  if (economy.gdpGrowth < -.01)
    add("Economic contraction", sentence("Output is shrinking. At the current rate the economy would lose {{share}} of its size in a year.", -economy.gdpGrowth));
  if (economy.inflation >= 6)
    add("High inflation", sentence("Prices are rising at an annual rate of {{share}}. Wages must keep pace to preserve purchasing power.", economy.inflation));
  if (economy.unemployment >= 9)
    add("Unemployment", sentence("Unemployment stands at {{share}}. A weak job market puts household spending at risk.", economy.unemployment));
  const funds = modernDayFinanceView(world, country, date, undefined, player ?? "");
  const seats = funds && parliament(world, country, t);
  if (funds && (seats || funds.debtServicePercent >= 8)) {
    const interest = funds.debtServicePercent;
    const context = interest >= .01 && sentence("Interest payments absorb {{share}} of public revenue, leaving less for other spending.", interest);
    add(seats ? "Parliamentary composition" : "Public debt", [seats, context].filter(Boolean).join("\n\n"),
      [reading("Budget balance (% of revenue)", funds.balancePercent), reading("Public debt (% of GDP)", economy.publicDebt)].filter(Boolean).join(" · "));
  }
  const growth = sheet.population?.annualGrowthRate;
  if (growth < -.01)
    add("Annual population growth", sentence("The population is shrinking by {{share}} a year. A smaller workforce could slow growth.", -growth));
  const key = Object.keys(sectors).sort((a, b) => market.rows[b].imports - market.rows[a].imports)[0];
  const row = market.rows[key];
  const production = row.imports > 0
    ? t(sectors[key]) + " · " + sentence("Domestic producers cover {{share}} of domestic demand. The rest depends on imports.", row.domestic)
    : t("Domestic production covers all four basic needs. The country can meet demand without imports.");
  // Keep the last two headline topics, independent of the UI language.
  // Expanding the choices here never changes the economic simulation. An
  // actual interruption of deliveries takes precedence over variety.
  const trade = world.modernDayTrade;
  const recent = Array.isArray(trade?.topics) ? trade.topics.slice(0, 2) : [];
  const first = draw % (sources.length && row.imports < 50 ? sources.length : sources.length + 1);
  if (row.imports > 0) {
    add("Import dependence", production, [reading("Economic independence", market.independence),
      ...Object.keys(sectors).filter(k => k !== key && market.rows[k].imports > 0)
        .map(k => t(sectors[k]) + " · " + t("Imports") + " " + pct(market.rows[k].imports))].join("\n"));
  } else add("Economic independence", production);
  const choices = [...sources.slice(first), ...sources.slice(0, first)];
  const lead = market.shortage > .01 ? sources[0] :
    choices.find(story => !recent.includes(story.key)) ?? choices.find(story => story.key !== recent[0]) ?? choices[0];
  const context = choices.find(story => story !== lead && !recent.includes(story.key));
  const { title, body, details } = lead;
  const event = { id: "calendar-" + date, title: nameOf(country) + " · " + title,
    description: [body, context?.body, details].filter(Boolean).join("\n\n"), date, round, kind: "world",
    source: "clock", concerns: related, playerRelated: related.includes(player) };
  const topics = [lead.key, ...recent.filter(key => key !== lead.key)].slice(0, 2);
  return { event, world: { ...world, modernDayTrade: { ...trade, version: 1, topics } } };
}
