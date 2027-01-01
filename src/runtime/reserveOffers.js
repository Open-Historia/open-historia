/*! Open Historia — same-day offers to national stockpiles. AGPL-3.0-or-later. */
import { exclusions, match } from "./commodityMarket.js";
import { closedTradeRoutes, marketRestrictions } from "./modernDayTrade.js";
import { RESERVE_DAY } from "./stockBalances.js";
import { tradeRule } from "./tradeRules.js";

const year = 365 * RESERVE_DAY;
const valid = order => typeof order?.buyer === "string" && typeof order?.seller === "string" &&
  Number.isFinite(order.quantity) && order.quantity > 0;
const transactions = (trade, key, date) => {
  const rows = trade?.spot?.date === date && trade.spot.sales?.[key];
  return Array.isArray(rows) ? rows.filter(valid) : [];
};

// Store physical lots, not days of the buyer's demand. The original account
// follows a rename. A union inherits both members' sales and purchases.
function cleared(world, markets, key, date) {
  const moved = new Map(), sold = new Map();
  const sales = transactions(world.modernDayTrade, key, date);
  if (!sales.length) return sold;
  for (const [name, market] of markets) {
    moved.set(market.home, name);
    for (const member of market.members) moved.set(member, name);
  }
  for (const { buyer, seller, quantity } of sales) {
    const from = moved.get(seller), to = moved.get(buyer);
    if (!from) continue;
    if (!sold.has(from)) sold.set(from, { all: 0, abroad: 0, clients: new Map() });
    const row = sold.get(from);
    row.all += quantity;
    if (from !== to) row.abroad += quantity;
    row.clients.set(to, (row.clients.get(to) ?? 0) + quantity);
  }
  return sold;
}

// The regular contracts clear first. Local and foreign orders compete
// for the same remainder. A buyer's import share limits the total from
// each seller, even if it is bought in several instalments.
export function reserveOffers(world, markets, country, key, date) {
  const buyer = markets.get(country), row = buyer?.rows[key];
  if (!row || row.need || !(row.spot > 0)) return null;
  const sold = cleared(world, markets, key, date);
  const closed = exclusions(closedTradeRoutes(world), marketRestrictions(world), key).get(country);
  const instruction = tradeRule(world, country, key, "buy");
  const share = (1 - buyer.blockade) * instruction.share / 100;
  let local = 0, total = 0;
  const points = [];
  for (const [name, market] of markets) {
    const source = market.rows[key], sales = sold.get(name);
    const unsold = (source.domestic - 100) * source.demand / 100 - source.sold - (sales?.all ?? 0);
    if (!(unsold > 0)) continue;
    if (name === country) {
      local = unsold;
      continue;
    }
    if (!share || !source.spareExports || closed?.has(name) || (instruction.partner && instruction.partner !== name)) continue;
    const customer = tradeRule(world, name, key, "sell").partner;
    if (customer && customer !== country) continue;
    const offer = Math.min(unsold, source.spareExports - (sales?.abroad ?? 0),
      source.spareExports * share - (sales?.clients.get(country) ?? 0));
    if (!(offer > 0)) continue;
    points.push({ name, home: market.home, offer, customer });
    total += offer;
  }
  const available = Math.floor(Math.min(row.spot, total + local) * year / row.demand + 1e-7);
  if (!(available > 0)) return null;
  return { buyer: buyer.home, country, available, local, points, demand: row.demand, pacts: new Set(buyer.partners) };
}

// Use the trade desk's routes and preferences for any imports. Only
// private suppliers receive the purchase price, as with ordinary sales.
export function reserveShipments(offers, added) {
  const { buyer, country, local, demand, points, pacts } = offers;
  const volume = demand * added / year;
  const lots = [];
  if (local > 0) lots.push({ name: country, seller: buyer, quantity: Math.min(volume, local) });
  const bid = volume - local;
  if (bid > volume * 1e-12) {
    const filled = match([...points, { name: country, home: buyer, bid, pacts }]).deliveries.get(country);
    for (const [name, quantity] of filled) {
      if (quantity > 0) lots.push({ name, seller: points.find(p => p.name === name).home, quantity });
    }
  }
  const shipped = lots.reduce((sum, lot) => sum + lot.quantity, 0);
  return Math.abs(volume - shipped) <= volume * 1e-10 ? lots : null;
}

export function sellToReserves(world, date, key, { buyer, lots }) {
  const trade = world.modernDayTrade;
  const sales = trade?.spot?.date === date ? trade.spot.sales : {};
  const rows = transactions(trade, key, date);
  for (const { seller, quantity } of lots) {
    const index = rows.findIndex(row => row.seller === seller && row.buyer === buyer);
    if (index < 0) rows.push({ seller, buyer, quantity });
    else rows[index] = { seller, buyer, quantity: rows[index].quantity + quantity };
  }
  const spot = { date, sales: { ...sales, [key]: rows } };
  return { ...world, modernDayTrade: { ...trade, version: 1, spot } };
}
