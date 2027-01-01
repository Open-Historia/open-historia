/*! Open Historia — reviewed standing import and export instructions. AGPL-3.0-or-later. */
import { industrialGoods } from "./industrialGoods.js";
import { closedTradeRoutes, priceTrade, sanctionsOf, sectors, tradeMarkets, tradingCountry } from "./modernDayTrade.js";
import { amendTradeRule, tradeRule, validDirection, validInstruction } from "./tradeRules.js";

export const resourceName = key => industrialGoods[key]?.label || sectors[key];
const known = key => typeof key === "string" && (Object.hasOwn(industrialGoods, key) || Object.hasOwn(sectors, key));

export function listing(market, key) {
  if (!market || !known(key)) return null;
  if (market.goods?.[key]) return market.goods[key];
  const row = market.rows[key];
  if (!row) return null;
  const production = row.domestic * row.demand / 100;
  const deficit = Math.max(0, row.demand - production);
  return { ...row, production, offer: Math.max(0, production - row.demand), deficit,
    unmet: row.shortage * row.demand / 100 };
}

export function partnersFor(world, markets, actor, key, side) {
  const local = markets.get(actor);
  if (!local || !validDirection(side) || !known(key)) return [];
  const sector = industrialGoods[key]?.sector || key;
  const closed = closedTradeRoutes(world).get(actor);
  const barred = new Set();
  for (const row of sanctionsOf(world)) {
    if (row.sector !== sector && row.sector !== "all") continue;
    if (row.from === actor) barred.add(row.target);
    if (row.target === actor) barred.add(row.from);
  }
  const buying = side === "buy";
  const active = tradeRule(world, actor, key, side).partner;
  const result = [];
  for (const [name, market] of markets) {
    if (name === actor) continue;
    const row = listing(market, key);
    if (!row) continue;
    const basis = buying ? row.offer : row.deficit;
    if (!basis && active !== name) continue;
    const rule = tradeRule(world, name, key, buying ? "sell" : "buy");
    const volume = buying ? row.listed ?? row.offer * .98 * rule.share / 100 * (1 - market.blockade)
      : row.ordered ?? row.deficit * rule.share / 100 * (1 - market.blockade);
    const reason = closed?.has(name) ? "War" : barred.has(name) ? "Sanctions" :
      !volume || (rule.partner && rule.partner !== actor) ? "Unavailable" : "";
    result.push({ name, volume, reason, pact: local.partners.includes(name) });
  }
  return result.sort((a, b) => Number(!!a.reason) - Number(!!b.reason) ||
    Number(b.pact) - Number(a.pact) || b.volume - a.volume || (a.name < b.name ? -1 : 1));
}

// Settle the whole exchange for the preview. Quoting an exporter alone
// would promise the same cargo to multiple buyers. No payment on click.
export function tradeQuote(world, actor, order, markets) {
  if (!validInstruction(order) || !validDirection(order.side) || !known(order.key) || !tradingCountry(world, actor)) return null;
  const { key, side, partner, share } = order;
  const old = tradeRule(world, actor, key, side);
  if (old.partner === partner && old.share === share) return null;
  markets ??= tradeMarkets(world);
  const before = listing(markets.get(actor), key);
  if (!before) return null;
  if (partner && !partnersFor(world, markets, actor, key, side).some(p => p.name === partner && !p.reason)) return null;
  const next = amendTradeRule(world, actor, key, side, order);
  const settled = tradeMarkets(next);
  const market = settled.get(actor);
  const after = listing(market, key);
  if (!after) return null;
  const review = JSON.stringify([actor, key, side, old.partner, old.share, partner, share,
    before.price, before.receipts, before.importBill, after.price, after.receipts, after.importBill,
    after.unmet, market.tradeTax]);
  return { before, after, market, review, world: priceTrade(next, settled) };
}
