/*! Open Historia — finite bilateral commodity deliveries. AGPL-3.0-or-later. */
import { tradePoint, tradeRule } from "./tradeRules.js";
import { tradingCentres } from "../../server/modernDayTradingCentres.js";
import { commodityKeys, openingCoverage, openingVolume } from "./resourceDemand.js";

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const names = Object.keys(tradingCentres).sort();
const basePrice = key => key === "energy" ? 30 : 100;
// TWh at a price per MWh, or billions expressed at a price index of 100.
const value = (key, price, quantity) => price * quantity * (key === "energy" ? 1e6 : 1e7);
const cash = (key, price, quantity) => Math.round(value(key, price, quantity));
export const stockPrice = (key, row, fractionOfYear) =>
  Math.round(100 * value(key, row.price, row.demand * fractionOfYear));
const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
const biggest = (a, b) => b.quantity - a.quantity || byName(a, b);

// Great-circle distances on the opening map, computed only for trading
// routes that are actually considered. Crossing the date line is cheap.
const distances = new Map();
function freightFrom(home) {
  if (!distances.has(home)) {
    const rad = Math.PI / 180;
    const [lon, lat] = tradingCentres[home];
    const cost = Object.create(null);
    for (const other of names) {
      const [x, y] = tradingCentres[other];
      const half = Math.sin((y - lat) * rad / 2) ** 2 +
        Math.cos(lat * rad) * Math.cos(y * rad) * Math.sin((x - lon) * rad / 2) ** 2;
      cost[other] = Math.asin(Math.sqrt(Math.min(1, half))) * 12.742;
    }
    distances.set(home, cost);
  }
  return distances.get(home);
}

// Buyers seek a second source when possible. A preferred supplier gets
// 65% of the first bid. Competing buyers split oversubscribed offers pro
// rata before moving down their lists. Every round clears at least one
// order or exhausts a supplier. No dependence on save-file key order.
export function match(points) {
  const suppliers = [], buyers = [];
  let offered = 0, wanted = 0;
  const deliveries = new Map();
  for (const point of points) {
    if (point.offer > 0) {
      suppliers.push({ ...point, left: point.offer, demand: 0, bids: [] });
      offered += point.offer;
    }
    if (point.bid > 0) {
      buyers.push({ ...point, need: point.bid, next: 0, orders: new Map() });
      wanted += point.bid;
    }
  }
  for (const b of buyers) {
    const freight = freightFrom(b.home);
    const list = [];
    for (const s of suppliers) {
      if (s.name === b.name || b.excluded?.has(s.name) ||
          (b.supplier && b.supplier !== s.name) || (s.customer && s.customer !== b.name)) continue;
      const cost = (s.customer === b.name ? -24 : 0) + freight[s.home] + 1.5 / (1 + s.offer / b.bid) - (b.pacts?.has(s.name) ? 6 : 0);
      list.push({ seller: s, cost });
    }
    b.list = list.sort((a, z) => a.cost - z.cost || byName(a.seller, z.seller));
    deliveries.set(b.name, b.orders);
  }
  const place = (buyer, seller, quantity) => {
    seller.bids.push({ buyer, quantity });
    seller.demand += quantity;
  };
  for (let round = 0; round <= suppliers.length; round++) {
    let count = 0;
    for (const b of buyers) {
      if (b.need <= b.bid * 1e-12) continue;
      while (b.next < b.list.length && b.list[b.next].seller.left <= 0) b.next++;
      if (b.next === b.list.length) continue;
      const first = b.list[b.next].seller;
      if (round === 0 && b.list.length > 1 && first.customer !== b.name) {
        place(b, first, b.need * .65);
        place(b, b.list[1].seller, b.need * .35);
      } else place(b, first, b.need);
      count++;
    }
    if (!count) break;
    for (const seller of suppliers) {
      if (!seller.bids.length) continue;
      const fill = Math.min(1, seller.left / seller.demand);
      for (const { buyer, quantity } of seller.bids) {
        const sent = quantity * fill;
        buyer.orders.set(seller.name, (buyer.orders.get(seller.name) ?? 0) + sent);
        buyer.need -= sent;
      }
      seller.left = Math.max(0, seller.left - seller.demand);
      seller.bids.length = 0;
      seller.demand = 0;
    }
  }
  return { deliveries, offered, wanted };
}

// A small part of surplus is reserved for domestic stocks and industrial
// use. Unplaced exports join that pool. It is never offered twice.
const available = .98;
const initial = new Map();
function reference(key) {
  if (!initial.has(key)) {
    const points = names.map(name => {
      const surplus = openingVolume(name, key) * (openingCoverage(name, key) - 100) / 100;
      return { name, home: name, offer: Math.max(0, surplus) * available, bid: Math.max(0, -surplus) };
    });
    const orders = match(points);
    const sold = new Map();
    for (const purchases of orders.deliveries.values()) {
      for (const [seller, quantity] of purchases) sold.set(seller, (sold.get(seller) ?? 0) + quantity);
    }
    initial.set(key, { ratio: orders.wanted / orders.offered, sold });
  }
  return initial.get(key);
}

// A small cache for repeated previews, rankings, factory sites and ticks.
// Keys include all deal inputs. No changing game or UI object is retained.
const books = new Map(commodityKeys.map(k => [k, new Map()]));
export function contracts(key, points) {
  if (!books.has(key)) books.set(key, new Map());
  const book = books.get(key);
  const stamp = JSON.stringify(points.map(p => [p.name, p.home, p.offer, p.bid, p.customer, p.supplier,
    p.pacts?.size ? [...p.pacts] : null, p.excluded?.size ? [...p.excluded] : null]));
  if (!book.has(stamp)) {
    if (book.size >= 6) book.delete(book.keys().next().value);
    book.set(stamp, match(points));
  }
  return book.get(stamp);
}

// Close the actual route in both directions. Besides the disruption to
// financing and logistics in the trade ledger, replacing a contracted
// purchase takes time. Pacts and independence make it easier to replace,
// but even a fully independent broker needs a willing seller with stock.
export function exclusions(borders, restrictions, key) {
  const barred = new Map();
  const ban = (country, name) => {
    if (!barred.has(country)) barred.set(country, new Set());
    barred.get(country).add(name);
  };
  for (const [country, enemies] of borders) for (const name of enemies) ban(country, name);
  for (const { from, target, sector } of restrictions) {
    if (sector !== "all" && sector !== key) continue;
    ban(from, target);
    ban(target, from);
  }
  return barred;
}

function interrupted(market, row, deals, excluded, key, borders, name) {
  let war = 0, sanctions = 0;
  row.interrupted = [];
  if (!excluded?.size || !deals) return;
  for (const [seller, quantity] of deals) {
    if (!excluded.has(seller)) continue;
    const points = quantity / row.demand * 100;
    const enemy = borders.get(name)?.has(seller) === true;
    if (enemy) war += points;
    else sanctions += points;
    row.interrupted.push({ name: seller, quantity, enemy });
  }
  if (!row.interrupted.length) return;
  const alternative = market.partners.some(n => !excluded.has(n));
  const delay = alternative ? .35 : .65;
  // Other sectors help a broker, but an abundance of food alone cannot
  // immediately reroute fuel. A deliberate scenario rating still applies.
  const resilience = market.assessed ?? market.independence / 2;
  const embargo = sanctions * delay * (1 - resilience / 100);
  row.stopped = Math.max(row.stopped, war * delay);
  row.denied = Math.min(row.imports - row.stopped, Math.max(row.denied, embargo));
  row.undelivered = Math.min(row.imports, Math.max(row.undelivered, row.stopped + row.denied));
}

export function deliverCommodity(world, markets, key, borders, restrictions, partners) {
  const barred = exclusions(borders, restrictions, key);
  const points = [];
  let diverted = false;
  for (const [name, market] of markets) {
    const row = market.rows[key];
    const offer = Math.max(0, row.domestic - 100) * row.demand / 100 * available;
    const bid = Math.max(0, row.imports - row.distribution) * row.demand / 100;
    points.push(tradePoint(world, name, key, market.home, offer, bid, partners.get(name)));
    if (market.blockade || row.undelivered || barred.has(name)) diverted = true;
    row.exported = 0;
    row.sold = 0;
    row.bought = 0;
    row.suppliers = [];
    row.customers = [];
    row.interrupted = [];
    row.cancelled = [];
    row.normalSales = 0;
  }
  points.sort(byName);
  const regular = contracts(key, points);
  if (diverted) for (const point of points) {
    const { name } = point;
    const market = markets.get(name), row = market.rows[key];
    point.excluded = barred.get(name);
    interrupted(market, row, regular.deliveries.get(name), point.excluded, key, borders, name);
    point.offer *= 1 - market.blockade;
    point.bid = Math.max(0, row.imports - row.distribution - row.undelivered) * row.demand / 100 *
      (tradeRule(world, name, key, "buy").share / 100);
  }
  const trades = diverted ? contracts(key, points) : regular;
  const baseline = reference(key);
  // A worldwide shortage moves the benchmark, a local interruption moves
  // the affected buyer's costs. An isolated buyer cannot inflate all prices.
  const tightness = !regular.wanted ? .25 : !trades.offered ? 4 :
    regular.wanted / trades.offered / baseline.ratio;
  const price = Math.round(basePrice(key) * 100 * clamp(tightness ** 1.25, .25, 4)) / 100;
  // A barred buyer may have been a major customer. Record the ordinary
  // contract once, on the seller's side as well as the importer's.
  for (const [buyer, sales] of regular.deliveries) {
    for (const [seller, quantity] of sales) {
      const row = markets.get(seller).rows[key];
      row.normalSales += cash(key, price, quantity);
      if (barred.get(buyer)?.has(seller)) {
        row.cancelled.push({ name: buyer, quantity, enemy: borders.get(buyer)?.has(seller) === true,
          value: cash(key, price, quantity) });
      }
    }
  }
  for (const [buyer, sales] of trades.deliveries) {
    const imports = markets.get(buyer).rows[key];
    for (const [seller, quantity] of sales) {
      const exports = markets.get(seller).rows[key];
      const receipt = cash(key, price, quantity);
      imports.bought += quantity;
      exports.sold += quantity;
      imports.suppliers.push({ name: seller, quantity, value: receipt });
      exports.customers.push({ name: buyer, quantity, value: receipt });
    }
  }
  const unsold = new Map();
  let reserved = false;
  let uncommitted = 0;
  for (const point of points) {
    if (!point.offer) continue;
    const free = point.offer - markets.get(point.name).rows[key].sold;
    if (free > point.offer * 1e-10) {
      unsold.set(point.name, free);
      if (point.customer) reserved = true;
      else uncommitted += free;
    }
  }
  for (const [name, market] of markets) {
    const row = market.rows[key];
    // Spot purchases by the state also need an open source. The local
    // government can buy from domestic producers during a blockade.
    let overseas = uncommitted;
    const source = tradeRule(world, name, key, "buy");
    const allowed = seller => !barred.get(name)?.has(seller) && name !== seller &&
      (!source.partner || seller === source.partner);
    if (source.partner || reserved) {
      overseas = 0;
      for (const [seller, free] of unsold) {
        const to = tradeRule(world, seller, key, "sell").partner;
        if ((!to || to === name) && allowed(seller)) overseas += free;
      }
    } else {
      overseas -= unsold.get(name) || 0;
      for (const other of barred.get(name) ?? []) overseas -= unsold.get(other) || 0;
    }
    overseas *= source.share / 100;
    row.spareExports = unsold.get(name) || 0;
    row.spot = Math.max(0, overseas) * (1 - market.blockade) +
      Math.max(0, (row.domestic - 100) * row.demand / 100 - row.sold);
    row.price = price;
    row.priceIndex = price / basePrice(key) * 100;
    row.suppliers.sort(biggest);
    row.customers.sort(biggest);
    row.importBill = row.suppliers.reduce((sum, order) => sum + order.value, 0);
    row.receipts = row.customers.reduce((sum, order) => sum + order.value, 0);
    row.cancelled.sort(biggest);
    const displaced = row.cancelled.reduce((sum, order) => sum + order.value, 0);
    // Lost sales are already absent from receipts. Only the part sold
    // elsewhere pays additional yearly freight and insurance. An open
    // trade agreement with a replacement buyer halves this game rate.
    row.redirected = Math.max(0, displaced - Math.max(0, row.normalSales - row.receipts));
    let preferred = 0;
    for (const customer of row.customers) {
      if (!market.partners.includes(customer.name)) continue;
      const usual = regular.deliveries.get(customer.name)?.get(name) || 0;
      preferred += cash(key, price, Math.max(0, customer.quantity - usual));
    }
    row.rerouteCost = Math.round(row.redirected * .10 - Math.min(preferred, row.redirected) * .05);
    const normal = market.members.reduce((sum, n) => sum + (baseline.sold.get(n) ?? 0),
      baseline.sold.get(market.home) ?? 0);
    row.exportChange = row.receipts - row.rerouteCost - cash(key, basePrice(key), normal);
    row.exported = Math.min(Math.max(0, row.domestic - 100), row.sold / row.demand * 100);
    const gap = row.imports - row.distribution - row.bought / row.demand * 100;
    const unmet = Math.max(0, gap - row.undelivered);
    row.unfilled = unmet < 1e-8 ? 0 : unmet;
    // Even a resilient buyer cannot replace a closed monopoly. Charge
    // only the portion of a blocked contract that is still missing.
    let uncovered = row.unfilled;
    for (const { quantity, enemy } of row.interrupted) {
      const field = enemy ? "stopped" : "denied";
      const direct = Math.max(0, quantity / row.demand * 100 - row[field]);
      const lost = Math.min(direct, uncovered);
      row[field] += lost;
      uncovered -= lost;
    }
    row.undelivered = Math.min(row.imports, row.undelivered + row.unfilled);
    row.delivered = Math.max(0, row.imports - row.undelivered);
  }
}
