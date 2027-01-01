/*! Open Historia — stored quantities and days of cover. AGPL-3.0-or-later. */
// Each saved unit is a millionth of a day's consumption on the date of
// the last delivery or withdrawal. Retain the annual demand at that time.
// A commissioning or occupation changes cover, never the fuel on hand.
export const RESERVE_DAY = 1_000_000;
export const RESERVE_LIMIT = 30 * RESERVE_DAY;
const valid = amount => Number.isFinite(amount) && amount > 0;
const ceiling = 10000 * RESERVE_LIMIT;

export function stockUnits(account, key, row) {
  const value = account?.units?.[key];
  const demand = account?.basis?.[key];
  if (!Number.isSafeInteger(value) || value <= 0 || value > ceiling) return 0;
  if (!valid(demand)) return value <= RESERVE_LIMIT ? value : 0;
  if (!valid(row?.demand) || demand === row.demand) return value;
  const amount = Math.round(value * (demand / row.demand));
  return amount <= ceiling ? amount : 0;
}

// A smaller economy can have more than 30 days in storage. Suspend
// further inflows until withdrawals bring it back below the fill target.
export const roomForStock = stored => Math.max(0, RESERVE_LIMIT - stored);

// Unchanged goods retain their exact original basis across successive
// changes of demand. Anchor earlier saves at the first known market.
// Never mutate an opening account shared by a forecast and a real turn.
export function storeBalances(account, rows, amounts) {
  let basis = account?.basis;
  for (const [key, row] of Object.entries(rows)) {
    if (!valid(row?.demand)) continue;
    if (amounts?.[key] === undefined && (valid(basis?.[key]) || !stockUnits(account, key))) continue;
    if (basis?.[key] === row.demand) continue;
    if (basis === account?.basis) basis = { ...basis };
    basis[key] = row.demand;
  }
  if (!amounts && basis === account?.basis) return account;
  return { ...account, ...(basis && { basis }),
    ...(amounts && { units: { ...account?.units, ...amounts } }) };
}

// The national switch pauses all withdrawals without changing individual
// protections. Factories, households and prospective trade partners agree.
export const reserveHeld = (account, key) => Boolean(account?.hold || account?.protected?.[key] === true);
