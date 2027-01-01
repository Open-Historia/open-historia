/*! Open Historia — standing instructions for the national trade desk. AGPL-3.0-or-later. */
const automatic = Object.freeze({ share: 100, partner: "" });
const validShare = value => Number.isInteger(value) && value >= 0 && value <= 100;
export const validDirection = side => side === "buy" || side === "sell";
export const validInstruction = order => order && typeof order.partner === "string" &&
  order.partner.length <= 240 && validShare(order.share) && (!order.partner || order.share > 0);

export function tradeRule(world, country, key, side) {
  const order = world.modernDayTrade?.routes?.[country]?.[key]?.[side];
  return validInstruction(order) ? order : automatic;
}

export function amendTradeRule(world, country, key, side, order) {
  const old = world.modernDayTrade;
  const routes = { ...old?.routes };
  const book = { ...routes[country] };
  const rules = { ...book[key] };
  if (order.share === 100 && !order.partner) delete rules[side];
  else rules[side] = { share: order.share, partner: order.partner };
  if (rules.buy || rules.sell) book[key] = rules;
  else delete book[key];
  if (Object.keys(book).length) routes[country] = book;
  else delete routes[country];
  return { ...world, modernDayTrade: { ...old, version: 1, routes } };
}

// Keep the economic identity through renames and unions. Never replace
// a missing partner with an unapproved seller or a contract with oneself.
export function inheritTradeRules(trade, from, to) {
  if (!trade?.routes) return trade;
  let routes;
  for (const [owner, book] of Object.entries(trade.routes)) {
    for (const [key, rules] of Object.entries(book || {})) {
      for (const side of ["buy", "sell"]) {
        if (rules?.[side]?.partner !== from) continue;
        routes ??= { ...trade.routes };
        routes[owner] = { ...routes[owner], [key]: { ...routes[owner][key],
          [side]: owner === to ? { share: 0, partner: "" } : { share: rules[side].share, partner: to } } };
      }
    }
  }
  return routes ? { ...trade, routes } : trade;
}

// The buyer can limit its deficit and the seller its own surplus. These
// limits apply to the total of all contracts, never separately per buyer.
export function tradePoint(world, name, key, home, supply, need, pacts) {
  const sell = tradeRule(world, name, key, "sell");
  const buy = tradeRule(world, name, key, "buy");
  return { name, home, pacts, offer: supply * (sell.share / 100), bid: need * (buy.share / 100),
    supplier: buy.partner, customer: sell.partner };
}
