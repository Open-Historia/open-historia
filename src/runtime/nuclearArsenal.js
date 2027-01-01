/*! Open Historia — campaign inventories. AGPL-3.0-or-later. */
import { diffGameDays, isCanonicalGameDate } from "./gameDates.js";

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

// Positions are attached to existing marks. A post never creates stock.
// Only issued moves need storage. Older saves start in national reserve.
const postId = value => typeof value === "string" && value.length <= 180 ? value.trim() : null;
function withPosts(arsenal, input) {
  if (!Array.isArray(input)) return arsenal;
  const posts = [];
  for (const row of input.slice(0, MAX_RESERVE)) {
    const { service, mark, date, by } = row ?? {};
    const post = postId(row?.post);
    if (!arsenalTypes.includes(service) || !Number.isInteger(mark) || mark < 1 || mark > arsenal.stock[service] ||
        post == null || !isCanonicalGameDate(date) || !["player", "staff"].includes(by) ||
        posts.some(item => item.service === service && item.mark === mark)) continue;
    const from = postId(row.from);
    posts.push({ service, mark, post, date, by, ...(from && from !== post && { from }) });
  }
  return posts.length ? { ...arsenal, posts } : arsenal;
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
  return withPosts({ slots, stock, inactive }, saved?.posts);
}

export const inventory = member => member?.arsenal ??
  arsenalFor("", member?.capacity ?? RESERVE_MARKS, member?.reserve ?? 0);
export const availableReserve = (member, type) => {
  if (!member?.reserve || !arsenalTypes.includes(type)) return 0;
  const { stock, inactive } = inventory(member);
  return inactive.includes(type) ? 0 : stock[type];
};

export const postOf = (member, service, mark) => inventory(member).posts?.find(row => row.service === service && row.mark === mark);
export const travelling = (row, date) => !!row && !(diffGameDays(row.date, date) >= 1);
export function readyMark(member, service, date) {
  const count = availableReserve(member, service);
  for (let mark = 1; mark <= count; mark++) if (!travelling(postOf(member, service, mark), date)) return mark;
  return 0;
}

export function postReserve(member, move) {
  const arsenal = inventory(member);
  const posts = (arsenal.posts ?? []).filter(row => row.service !== move.service || row.mark !== move.mark);
  return { ...member, arsenal: withPosts(arsenal, [...posts, move]) };
}

// A response is a single national consequence, never an order for a
// second player's forces. A stood-down service cannot be counted twice.
export const responseService = (member, date) => ["sea", "land", "air"].find(type => readyMark(member, type, date)) || "";

export function updateReserve(member, type, change, mark = 1) {
  const prior = inventory(member);
  if (!prior.stock[type] || !Number.isInteger(mark) || mark < 1 || mark > prior.stock[type]) return member;
  const stock = { ...prior.stock };
  if (change === "remove") stock[type]--;
  const inactive = arsenalTypes.filter(key => stock[key] && (key === type && change !== "remove"
    ? change === "standDown" : prior.inactive.includes(key)));
  const posts = change !== "remove" ? prior.posts : prior.posts
    ?.filter(row => row.service !== type || row.mark !== mark)
    .map(row => row.service === type && row.mark > mark ? { ...row, mark: row.mark - 1 } : row);
  return { ...member, reserve: sum(stock), arsenal: withPosts({ slots: prior.slots, stock, inactive }, posts) };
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
