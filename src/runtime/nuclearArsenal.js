/*! Open Historia — campaign inventories. AGPL-3.0-or-later. */
// Each slot is a game allowance, never a count of physical weapons.
// The split and the upkeep weights are deliberately coarse balance values.
export const arsenalTypes = ["air", "land", "sea"];
export const arsenalLabels = { air: "Air-based", land: "Land-based", sea: "Sea-based" };
export const RESERVE_MARKS = 3;
export const MAX_RESERVE = 8;
const patterns = new Map([
  ["China", [1, 2, 1]], ["France", [2, 0, 3]], ["India", [1, 2, 0]],
  ["Israel", [1, 1, 0]], ["North Korea", [0, 1, 0]], ["Pakistan", [1, 2, 0]],
  ["Russia", [2, 4, 2]], ["United Kingdom", [0, 0, 4]], ["United States", [2, 3, 3]],
]);
const each = f => Object.fromEntries(arsenalTypes.map(type => [type, f(type)]));
const sum = stock => arsenalTypes.reduce((n, type) => n + stock[type], 0);
const valid = (stock, total) => stock && arsenalTypes.every(type =>
  Number.isInteger(stock[type]) && stock[type] >= 0 && stock[type] <= MAX_RESERVE) && sum(stock) === total;
const weights = { air: 4, land: 3, sea: 5 };
export const openingPowers = () => [...patterns.keys()];
export const openingSize = country => patterns.get(country)?.reduce((a, n) => a + n, 0) ?? RESERVE_MARKS;

function remaining(slots, reserve) {
  // A legacy draw has no service attached. Keep the same total, starting
  // with one mark in each represented service, then filling spare slots.
  const stock = each(() => 0);
  for (let i = 0; i < MAX_RESERVE && reserve > 0; i++) {
    for (const type of arsenalTypes) if (reserve && stock[type] < slots[type]) {
      stock[type]++;
      reserve--;
    }
  }
  return stock;
}

export function arsenalFor(country, capacity, reserve, saved) {
  let slots;
  if (valid(saved?.slots, capacity)) slots = each(type => saved.slots[type]);
  else if (patterns.has(country) && openingSize(country) === capacity) {
    slots = Object.fromEntries(arsenalTypes.map((type, i) => [type, patterns.get(country)[i]]));
  } else slots = each(type => Math.floor(capacity / 3) + Number(arsenalTypes.indexOf(type) < capacity % 3));
  const stock = valid(saved?.stock, reserve) && arsenalTypes.every(type => saved.stock[type] <= slots[type])
    ? each(type => saved.stock[type]) : remaining(slots, reserve);
  const inactive = arsenalTypes.filter(type => stock[type] && Array.isArray(saved?.inactive) && saved.inactive.includes(type));
  return { slots, stock, inactive };
}

export const inventory = member => member?.arsenal ??
  arsenalFor("", member?.capacity ?? RESERVE_MARKS, member?.reserve ?? 0);
export const availableReserve = (member, type) => {
  if (!member?.reserve || !arsenalTypes.includes(type)) return 0;
  const { stock, inactive } = inventory(member);
  return inactive.includes(type) ? 0 : stock[type];
};

// A response is a single national consequence, never an order for a
// second player's forces. A stood-down service cannot be counted twice.
export const responseService = member => ["sea", "land", "air"].find(type => availableReserve(member, type)) || "";

export function updateReserve(member, type, change) {
  const prior = inventory(member);
  if (!prior.stock[type]) return member;
  const stock = { ...prior.stock };
  if (change === "remove") stock[type]--;
  const inactive = arsenalTypes.filter(key => stock[key] && (key === type && change !== "remove"
    ? change === "standDown" : prior.inactive.includes(key)));
  return { ...member, reserve: sum(stock), arsenal: { ...prior, stock, inactive } };
}

// The opening appropriation is unchanged. An inactive service still costs
// half its share. No hidden charge survives the last mark.
const shares = ({ stock, inactive }) => each(type => stock[type] * weights[type] * (inactive.includes(type) ? 1 : 2));
export function arsenalCost(member) {
  if (!member?.reserve) return 0;
  const arsenal = inventory(member);
  const initial = sum(shares({ stock: arsenal.slots, inactive: [] }));
  const current = sum(shares(arsenal));
  const capacity = member.capacity ?? RESERVE_MARKS;
  return (1 + capacity) * (current / initial) * (member.pledged ? 1 : 1.5);
}

// Apportion the posted bill in minor units. Telescoping differences keep
// the three rows equal to the exact treasury debit in every currency.
export function arsenalBills(member, total) {
  const parts = shares(inventory(member));
  const denominator = BigInt(sum(parts) || 1);
  let cumulative = 0n, posted = 0n;
  return each(type => {
    cumulative += BigInt(parts[type]);
    const next = BigInt(total || 0) * cumulative / denominator;
    const amount = next - posted;
    posted = next;
    return String(amount);
  });
}
