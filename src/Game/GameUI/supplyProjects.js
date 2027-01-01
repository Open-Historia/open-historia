/*! Open Historia — read-only production entries for the Projects board. AGPL-3.0-or-later. */
import { investmentName, investmentRows, invested } from "../../runtime/investmentBook.js";
import { diffGameDays, compareGameDates, formatGameDateShort, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { sectors } from "../../runtime/modernDayTrade.js";
import { constructionReceipt, phaseProgress, phaseStart, productionTasks,
  validSupplyProject as valid } from "../../runtime/constructionBilling.js";

// Only the current country may see its receipts, even when another
// government is also investing in the same sector on the same day.
export function ownSupplyWork(world, country) {
  const ledger = world?.modernDayTrade;
  if (!ledger || !country) return null;
  const ownerCode = toCountryName(country);
  const own = records => records?.[country] ?? records?.[ownerCode];
  const history = own(ledger.completed);
  const [active = null, ...queue] = productionTasks(world, ledger.projects?.[country] ? country : ownerCode);
  const completed = Array.isArray(history) ? history.filter(valid) : [];
  const capital = investmentRows(world).filter(r => (r.investor === country || r.investor === ownerCode) &&
    r.signed && (r.opened || invested(r)));
  return active || completed.length || capital.length ?
    { ownerCode, active, completed, queue, ...(capital.length && { capital }) } : null;
}

// Adapt these rows only for the board's display, sort and search. They
// must never enter world.projects or the monthly finance calculation.
export function supplyProjectCards(work, playerCountry, date, t, language = "en") {
  if (!work || work.ownerCode !== playerCountry || !isCanonicalGameDate(date)) return [];
  const cards = [];
  const add = (row, complete, place = 0) => {
    const { key, due, serial } = row;
    const startedAt = phaseStart(due);
    if ((!place && compareGameDates(startedAt, date) > 0) || (complete && compareGameDates(due, date) > 0)) return;
    const progress = complete ? 100 : place ? 0 : phaseProgress(due, date);
    const dueLabel = formatGameDateShort(due, language);
    cards.push({
      id: "supply-" + (serial ? "order-" + serial : due) + "-" + playerCountry, ownerCode: playerCountry,
      serial, name: row.repair
        ? t(complete ? "Industrial capacity restored" : "Rebuild industry") + " · " + t(sectors[key])
        : t("Expand domestic production") + " · " + t(sectors[key]),
      tags: [t("Domestic production")], note: [sectors[key], due, dueLabel].join(" "), dueLabel,
      status: complete ? "complete" : place ? "planning" : "active", progress, startedAt, targetDate: due,
      ...(place && { place }),
      updatedAt: complete ? due : place ? phaseStart(work.active.due) : startedAt,
      ...(complete && { completedAt: due }),
      ...constructionReceipt(row, date),
      linkedMarkerIds: [], linkedUnitIds: [], eventIds: [],
    });
  };
  if (work.active) add(work.active, false);
  for (const [i, row] of (work.queue ?? []).entries()) add(row, false, i + 1);
  for (const receipt of work.completed) add(receipt, true);
  for (const row of work.capital ?? []) {
    const complete = !!row.opened && row.opened <= date;
    const targetDate = complete ? row.opened : row.next;
    const days = Math.max(1, diffGameDays(row.signed, targetDate));
    const progress = Math.max(0, Math.min(99, Math.floor(100 * diffGameDays(row.signed, date) / days)));
    const parts = [t("Investments"), t(investmentName[row.kind]), t(row.host)];
    if (row.signed > date) continue;
    cards.push({
      id: "supply-capital-" + row.id + "-" + playerCountry, ownerCode: playerCountry,
      name: parts.join(" · "), tags: [t("Investments")], note: [...parts, targetDate].join(" "),
      dueLabel: formatGameDateShort(targetDate, language), status: complete ? "complete" : "active",
      progress: complete ? 100 : progress, startedAt: row.signed, targetDate, updatedAt: complete ? targetDate : row.signed,
      ...(complete && { completedAt: targetDate }),
      paidMinor: row.principal, investment: { stake: row.stake, tax: row.tax, blocked: !complete && row.status === "suspended" },
      linkedMarkerIds: [], linkedUnitIds: [], eventIds: [],
    });
  }
  return cards;
}
