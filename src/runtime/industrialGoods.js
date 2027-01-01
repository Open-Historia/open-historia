/*! Open Historia — industrial goods and factory input mixes. AGPL-3.0-or-later. */
// The gross sale value is quantity × multiplier × quote. The quote is
// per MWh, tonne, kilogram, or 100 units at constant 2016 game prices.
export const industrialGoods = {
  fuel: { label: "Fossil fuels", sector: "energy", unit: "TWh", base: 19, multiplier: 1e6 },
  steel: { label: "Steel", sector: "metals", unit: "t", base: 460, multiplier: 1 },
  aluminium: { label: "Aluminium", sector: "metals", unit: "t", base: 1600, multiplier: 1 },
  copper: { label: "Copper", sector: "metals", unit: "t", base: 4850, multiplier: 1 },
  gold: { label: "Gold", sector: "metals", unit: "kg", base: 40000, multiplier: 1 },
  rubber: { label: "Natural rubber", sector: "industry", unit: "t", base: 1450, multiplier: 1 },
  chips: { label: "Microchips", sector: "industry", unit: "$M", base: 100, multiplier: 1e4, estimate: true },
  composites: { label: "Composites", sector: "industry", unit: "$M", base: 100, multiplier: 1e4, estimate: true },
};

export const goodsKeys = Object.keys(industrialGoods);

// Share of the specialized manufacturing chain exposed to a missing
// input. Two factories do not receive the same idle capacity twice.
export const inputMix = {
  civil: { steel: 50, fuel: 25, copper: 15, aluminium: 10 },
  gear: { steel: 40, rubber: 25, copper: 16, chips: 15, gold: 4 },
  vehicles: { fuel: 30, steel: 30, rubber: 20, aluminium: 10, chips: 10 },
  air: { aluminium: 34, chips: 21, composites: 18, fuel: 15, copper: 8, gold: 4 },
  sea: { steel: 48, fuel: 20, chips: 13, copper: 10, composites: 7, gold: 2 },
};

export function manufacturingDelays(goods) {
  if (!goods) return;
  let delays;
  for (const [line, mix] of Object.entries(inputMix)) {
    const missing = [];
    let total = 0;
    for (const [key, share] of Object.entries(mix)) {
      const idle = share * (goods[key]?.shortage || 0) / 100;
      if (idle > 1e-8) {
        missing.push({ key, idle });
        total += idle;
      }
    }
    if (!missing.length) continue;
    (delays ??= {})[line] = { missing: missing.sort((a, b) => b.idle - a.idle), idle: Math.min(100, total) };
  }
  return delays;
}
