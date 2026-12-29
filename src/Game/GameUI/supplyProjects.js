/*! Open Historia — read-only production entries for the Projects board. AGPL-3.0-or-later. */
import { addGameDays, diffGameDays, formatGameDateShort, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { sectors } from "../../runtime/modernDayTrade.js";
import { SUPPLY_PROJECT_DAYS } from "../../runtime/supplyDecisions.js";

const valid = row => row && Object.hasOwn(sectors, row.key) && isCanonicalGameDate(row.due);

// Only the current country may see its receipts, even when another
// government is also investing in the same sector on the same day.
export function ownSupplyWork(world, country) {
  const ledger = world?.modernDayTrade;
  if (!ledger || !country) return null;
  const ownerCode = toCountryName(country);
  const own = records => records?.[country] ?? records?.[ownerCode];
  const current = own(ledger.projects);
  const history = own(ledger.completed);
  const active = valid(current) ? current : null;
  const completed = Array.isArray(history) ? history.filter(valid) : [];
  return active || completed.length ? { ownerCode, active, completed } : null;
}

// Adapt these rows only for the board's display, sort and search. They
// must never enter world.projects or the monthly finance calculation.
export function supplyProjectCards(work, playerCountry, date, t, language = "en") {
  if (!work || work.ownerCode !== playerCountry || !isCanonicalGameDate(date)) return [];
  const cards = [];
  const add = ({ key, due, cost }, complete) => {
    const startedAt = addGameDays(due, -SUPPLY_PROJECT_DAYS);
    const elapsed = diffGameDays(startedAt, date);
    if (elapsed < 0 || (complete && elapsed < SUPPLY_PROJECT_DAYS)) return;
    const progress = complete ? 100 : Math.min(99, Math.floor(100 * elapsed / SUPPLY_PROJECT_DAYS));
    const dueLabel = formatGameDateShort(due, language);
    cards.push({
      id: "supply-" + due + "-" + playerCountry, ownerCode: playerCountry,
      name: t("Expand domestic production") + " · " + t(sectors[key]),
      tags: [t("Domestic production")], note: [sectors[key], due, dueLabel].join(" "), dueLabel,
      status: complete ? "complete" : "active", progress, startedAt, targetDate: due,
      updatedAt: complete ? due : startedAt,
      ...(complete && { completedAt: due }),
      ...(Number.isSafeInteger(cost) && cost > 0 && { paidMinor: cost }),
      linkedMarkerIds: [], linkedUnitIds: [], eventIds: [],
    });
  };
  if (work.active) add(work.active, false);
  for (const receipt of work.completed) add(receipt, true);
  return cards;
}
