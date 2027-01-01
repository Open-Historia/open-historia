/*! Open Historia — productive capacity paid for by a separate budget. AGPL-3.0-or-later. */
import { factoryArea } from "./factoryAtlas.js";
import { commissionPlant, equipmentOf, fitted, plantGain, readEquipment, upgradeKind } from "./factoryUpgrades.js";
import { plantState } from "./factoryLine.js";
import { nameKey } from "./forces/parties.js";
import { addGameDays } from "./gameDates.js";

// Insert a completed, externally funded plant into a recipient's product
// history. Other production and changes of control may share this date.
export function externalPlant(book, industry, { host, region, kind }, date, through, accumulated) {
  const current = industry[host];
  const state = plantState(accumulated ?? book.states.get(host) ?? current);
  if (state[kind] >= 10000) return null;
  state.revision++;
  commissionPlant(state, region, kind);
  const gain = plantGain(factoryArea(region), kind);
  const nation = book.nations.get(nameKey(host));
  const basis = Math.round(nation?.product ?? 0);
  const bonus = Math.round(nation?.bonus ?? 0);
  const dated = Array.isArray(current?.productionDates) ? current.productionDates : [];
  const previous = dated.findLast(([d]) => d <= date) ?? dated[0] ?? [null, basis, bonus, equipmentOf(nation)];
  const history = dated.filter(([d]) => d < date);
  function insert(day, [,amount, extra = 0, raw], add) {
    const gross = Math.round(amount + (upgradeKind(kind) ? 0 : add));
    const value = Math.round(extra + (upgradeKind(kind) ? add : 0));
    const stock = readEquipment(raw);
    history.push(stock ? [day, gross, value, add ? fitted(stock, kind, add) : stock] :
      value ? [day, gross, value] : [day, gross]);
  }
  if (!history.length) insert(addGameDays(date, -1), previous, 0);
  insert(date, previous, gain);
  for (const row of dated) if (row[0] > date) insert(row[0], row, gain);
  return { ...current, ...state, productionDates: history.slice(-128), productionThrough: through };
}
