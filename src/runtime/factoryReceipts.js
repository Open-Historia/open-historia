/*! Open Historia — productive capacity paid for by a separate budget. AGPL-3.0-or-later. */
import { factoryArea, plantWeights, recordPlant } from "./factoryAtlas.js";
import { plantState } from "./factoryLine.js";
import { nameKey } from "./forces/parties.js";
import { addGameDays } from "./gameDates.js";

// Insert a completed, externally funded plant into a recipient's product
// history. Other production and changes of control may share this date.
export function externalPlant(book, industry, { host, region, kind }, date, through, accumulated) {
  const current = industry[host];
  const state = plantState(accumulated ?? book.states.get(host) ?? current);
  if (state[kind] >= 10000) return null;
  state[kind]++;
  state.revision++;
  recordPlant(state, region, kind);
  const gain = factoryArea(region).unit * plantWeights[kind];
  const basis = Math.round(book.nations.get(nameKey(host))?.product ?? 0);
  const dated = Array.isArray(current?.productionDates) ? current.productionDates : [];
  const previous = dated.findLast(([d]) => d <= date)?.[1] ?? dated[0]?.[1] ?? basis;
  const history = dated.filter(([d]) => d < date);
  if (!history.length) history.push([addGameDays(date, -1), previous]);
  history.push([date, Math.round(previous + gain)]);
  for (const [d, amount] of dated) if (d > date) history.push([d, Math.round(amount + gain)]);
  return { ...current, ...state, productionDates: history.slice(-128), productionThrough: through };
}
