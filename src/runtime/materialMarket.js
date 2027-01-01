/*! Open Historia — the 2016 industrial supply atlas and factory exchanges. AGPL-3.0-or-later. */
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { materialFigures } from "../../server/modernDayMaterialsData.js";
import { contracts, exclusions, match } from "./commodityMarket.js";
import { tradePoint } from "./tradeRules.js";
import { factoryAreaCount, factoryAreas, plantCount } from "./factoryAtlas.js";
import { landShares } from "./dividedRegions.js";
import { goodsKeys, industrialGoods } from "./industrialGoods.js";

const countries = Object.keys(materialFigures).sort();
const total = fn => countries.reduce((sum, name) => sum + fn(name), 0);
const measures = new Map(), references = new Map();

// Demand changes with the number of local factories. Supply comes from
// a fixed atlas, independent of the number of countries still on the map.
const size = name => {
  const opening = openingFigures[name];
  return Math.sqrt(opening.native.gdp * (opening.native.totalPopulation || opening.mapPopulation));
};
const output = name => materialFigures[name][8];
const activity = total(size), industry = total(output), gdp = total(n => openingFigures[n].native.gdp);
for (const name of countries) {
  const area = size(name) / activity;
  const made = output(name) ? output(name) / industry : area * .35;
  const income = openingFigures[name].native.gdp / gdp;
  measures.set(name, { area, made, income, manufactured: .6 * made + .23 * income + .17 * area });
}
const volumes = new Map();
for (const [index, key] of goodsKeys.entries()) {
  const weight = name => {
    const base = measures.get(name);
    if (key === "fuel") return .5 * base.area + .25 * base.income + .25 * base.made;
    if (key === "chips" || key === "composites") return .57 * base.made + .4 * base.income + .03 * base.area;
    return base.manufactured;
  };
  const perUnit = .93 * total(name => materialFigures[name][index]) / total(weight);
  volumes.set(key, new Map(countries.map(name => [name, perUnit * weight(name)])));
}

export const initialUse = (name, key) => volumes.get(key)?.get(name) || 0;

// The source figures are national. Use the actual map's district weights
// for processed goods, and area shares for extraction and plantations.
// Neither a new factory nor a larger GDP creates a new mineral deposit.
const districts = new Map();
for (const country of countries) {
  const locations = factoryAreas(country);
  const weight = row => 1 + row.grade + plantCount(row);
  const sum = locations.reduce((n, row) => n + weight(row), 0);
  districts.set(country, locations.map(row => ({ id: row.id, home: country,
    processing: weight(row) / sum, natural: 1 / locations.length })));
}

const natural = new Set(["fuel", "copper", "gold", "rubber"]);
function atlas(world, markets) {
  const holders = new Map(), rows = new Map();
  for (const [name, market] of markets) {
    for (const home of [market.home, ...market.members]) holders.set(home, name);
    rows.set(name, goodsKeys.map(() => 0));
  }
  const master = world.regionOwnershipOverrides;
  const holder = id => world.groupAreas?.[id] || master?.[id];
  const parts = landShares(world, holder);
  for (const [home, name] of holders) {
    const original = materialFigures[home];
    if (!original) continue;
    const own = rows.get(name);
    for (let i = 0; i < goodsKeys.length; i++) own[i] += original[i];
    for (const region of districts.get(home)) {
      const id = region.id;
      const owner = holder(id);
      const split = parts.get(id);
      if (!split && (!owner || (holders.get(owner) || owner) === name)) continue;
      const title = world.regionSovereigntyOverrides?.[id] || master?.[id] || name;
      for (const part of split || [{ name: owner, share: 1 }]) {
        const recipient = holders.get(part.name) || part.name;
        if (recipient === name) continue;
        const output = rows.get(recipient);
        const peace = (holders.get(title) || title) === recipient;
        for (let i = 0; i < goodsKeys.length; i++) {
          const weight = natural.has(goodsKeys[i]) ? region.natural : region.processing;
          const amount = original[i] * weight * part.share;
          own[i] -= amount;
          if (output) output[i] += amount * (peace ? 1 : .35);
        }
      }
    }
  }
  return rows;
}

function reference(key, index) {
  if (!references.has(key)) {
    const points = countries.map(name => {
      const net = materialFigures[name][index] - initialUse(name, key);
      return { name, home: name, offer: Math.max(0, net), bid: Math.max(0, -net) };
    });
    const sales = new Map();
    const { offered, wanted, deliveries } = match(points);
    for (const orders of deliveries.values()) {
      for (const [seller, quantity] of orders) {
        const definition = industrialGoods[key];
        const receipt = money(definition, quantity, definition.base);
        sales.set(seller, (sales.get(seller) || 0) + receipt);
      }
    }
    references.set(key, { sales, ratio: wanted / offered });
  }
  return references.get(key);
}

const largest = (a, b) => b.quantity - a.quantity || (a.name < b.name ? -1 : 1);
const cap = x => Math.max(.25, Math.min(4, x));
const money = (definition, quantity, price) => Math.round(definition.multiplier * quantity * price);

// Interrupted orders use the same bids and export caps with the route
// reopened. They are evidence of exposure, never a second set of sales.
// A replacement must have spare supply after all current customers have
// been served and both sides must allow that specific route.
function exposure(points, markets, key, borders, price, barred) {
  const product = industrialGoods[key];
  const goods = name => markets.get(name).goods[key];
  if (barred.size) {
    const open = contracts(key, points.map(p => p.excluded?.size ? { ...p, excluded: null } : p));
    for (const [buyer, orders] of open.deliveries) {
      const closed = barred.get(buyer);
      if (!closed) continue;
      for (const [seller, quantity] of orders) {
        if (!closed.has(seller)) continue;
        const entry = { quantity, value: money(product, quantity, price), enemy: borders.get(buyer)?.has(seller) === true };
        (goods(buyer).interrupted ??= []).push({ ...entry, name: seller });
        (goods(seller).cancelled ??= []).push({ ...entry, name: buyer });
      }
    }
  }
  const sellers = [];
  for (const p of points) {
    const spare = p.offer - goods(p.name).sold;
    if (spare > p.offer * 1e-10) sellers.push({ ...p, spare });
  }
  for (const p of points) {
    const row = goods(p.name);
    if (!row.suppliers.length) continue;
    for (const order of row.suppliers) {
      let replacement = 0;
      for (const s of sellers) {
        if (order.name === s.name || (p.supplier && p.supplier !== s.name) ||
            (s.customer && s.customer !== p.name) || p.excluded?.has(s.name)) continue;
        replacement += s.spare;
        if (replacement >= order.quantity) break;
      }
      if (replacement < order.quantity) (row.exposed ??= Object.create(null))[order.name] = order.quantity - replacement;
    }
  }
}

export function materialMarkets(world, markets, borders, restrictions, partners) {
  // Detached fiscal ledgers and custom maps have no industrial atlas.
  if (!markets.size || Object.keys(world.regionOwnershipOverrides ?? {}).length !== factoryAreaCount ||
      Object.keys(world.customRegions ?? {}).length) return;
  const produced = atlas(world, markets);
  const blocked = new Map();
  for (const m of markets.values()) m.goods = {};
  for (const [index, key] of goodsKeys.entries()) {
    const definition = industrialGoods[key];
    const sector = definition.sector;
    if (!blocked.has(sector)) blocked.set(sector, exclusions(borders, restrictions, sector));
    const barred = blocked.get(sector);
    const points = [];
    for (const [name, market] of markets) {
      const need = market.members.reduce((n, home) => n + initialUse(home, key), initialUse(market.home, key));
      // Detailed contracts are booked at each fiscal review. Ordinary
      // power, metals and component use still begins on opening day.
      const contract = world.modernDayFinance?.byPolity?.[name]?.materialDemand;
      const demand = need * (Number.isFinite(contract) ? Math.min(20, Math.max(.25, contract)) : 1);
      const production = Math.max(0, produced.get(name)[index]);
      const offer = Math.max(0, production - demand), deficit = Math.max(0, demand - production);
      const access = 1 - market.blockade;
      const point = tradePoint(world, name, key, market.home, offer * access, deficit * access, partners.get(name));
      point.excluded = barred.get(name);
      points.push(point);
      market.goods[key] = { demand, production, offer, deficit, bought: 0, sold: 0, importBill: 0,
        receipts: 0, suppliers: [], customers: [], listed: point.offer, ordered: point.bid };
    }
    const { offered, wanted, deliveries } = contracts(key, points);
    const base = reference(key, index);
    const ratio = !wanted ? .25 : !offered ? 4 : cap((wanted / offered / base.ratio) ** 1.15);
    const price = Math.round(definition.base * 100 * ratio) / 100;
    for (const [buyer, orders] of deliveries) {
      const input = markets.get(buyer).goods[key];
      for (const [seller, quantity] of orders) {
        const output = markets.get(seller).goods[key];
        const value = money(definition, quantity, price);
        output.receipts += value;
        output.sold += quantity;
        output.customers.push({ name: buyer, quantity, value });
        input.importBill += value;
        input.bought += quantity;
        input.suppliers.push({ name: seller, quantity, value });
      }
    }
    exposure(points, markets, key, borders, price, barred);
    for (const market of markets.values()) {
      const row = market.goods[key];
      row.price = price;
      row.priceIndex = price / definition.base * 100;
      row.customers.sort(largest);
      row.suppliers.sort(largest);
      row.unmet = Math.max(0, row.deficit - row.bought);
      if (row.unmet < row.demand * 1e-9) row.unmet = 0;
      row.shortage = row.demand ? 100 * row.unmet / row.demand : 0;
      const normal = market.members.reduce((n, home) => n + (base.sales.get(home) || 0), base.sales.get(market.home) || 0);
      row.exportChange = row.receipts - normal;
      // A missed shipment cannot turn into a saving on import prices.
      row.extraCost = money(definition, row.bought, price - definition.base);
    }
  }
}
