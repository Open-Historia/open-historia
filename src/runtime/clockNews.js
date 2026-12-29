/*! Open Historia — reports from completed days. AGPL-3.0-or-later (see LICENSE). */
import { compareGameDates, gameDateDayNumber } from "./gameDates.js";

const rows = value => Array.isArray(value) ? value : [];
const hot = war => war?.status === "active";
const parties = war => [rows(war.sideA).join(", "), rows(war.sideB).join(", ")].filter(Boolean).join(" / ");
const names = values => [...new Set(values.filter(Boolean))].slice(0, 5).join(" · ");

// Reporting is a read of the settled state. Never apply another impact or
// turn a private project or diplomatic exchange into a public event.
export function dayReports({ before, after, country, battles, date }, t = key => key) {
  const reports = [];
  const report = (title, description) => {
    if (description) reports.push({ title: t(title), description, source: "clock", kind: "world" });
  };
  const old = new Map(rows(before.wars).map(w => [w.id, w]));
  for (const war of rows(after.wars)) {
    const then = old.get(war.id);
    old.delete(war.id);
    if (hot(war) !== hot(then)) report(hot(war) ? "War declared" : "War ended", parties(war) || parties(then));
  }
  for (const war of old.values()) if (hot(war)) report("War ended", parties(war));
  const ports = new Set(rows(before.blockades).filter(b => b.pressure > 0).map(b => b.country));
  report("Blockades", names(rows(after.blockades).filter(b => b.pressure > 0 && !ports.has(b.country)).map(b => b.country)));
  const prior = new Map(rows(before.projects).map(p => [p.id, p.status]));
  report("Project completed", names(rows(after.projects).filter(p => (p.ownerCode || p.owner || country) === country && prior.has(p.id)
    && p.status === "complete" && prior.get(p.id) !== p.status).map(p => p.title || p.name)));
  const known = new Set(rows(before.agreements).filter(a => a.status === "active").map(a => a.id));
  report("Agreement", names(rows(after.agreements).filter(a => !known.has(a.id) && a.status === "active"
    && rows(a.parties).includes(country)).map(a => a.title || a.name || names(a.parties))));
  // Combine contacts into one dispatch, even in a very large war.
  const fronts = rows(battles).filter(b => b.name && !b.secret);
  report("Battles", names(fronts.map(b => b.name)));
  const markets = [];
  for (const [name, sheet] of Object.entries(after.countryStats ?? {})) {
    const previous = before.countryStats?.[name]?.economy?.gdp;
    const gdp = sheet?.economy?.gdp;
    if (!(previous > 0 && gdp > 0) || !Number.isFinite(gdp)) continue;
    markets.push({ name, gdp, change: (gdp / previous - 1) * 100, rate: sheet.economy.gdpGrowth });
  }
  const major = markets.filter(m => Math.abs(m.change) >= 0.25).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  if (major.length) report("GDP", names(major.map(m => m.name + " " + (m.change > 0 ? "+" : "") + m.change.toFixed(2) + "%")));
  if (gameDateDayNumber(date) % 7 === 0) {
    const economies = markets.filter(m => Number.isFinite(m.rate)).sort((a, b) => b.gdp - a.gdp);
    const domestic = economies.find(m => m.name === country);
    const largest = economies.filter(m => m !== domestic).slice(0, 4);
    if (domestic) largest.unshift(domestic);
    report("GDP growth", names(largest.map(m => m.name + " " + m.rate.toFixed(2) + "%")));
  }
  return reports;
}

export const recentNews = (events, date, country) => {
  const latest = [];
  for (let i = (events?.length ?? 0) - 1; i >= 0 && latest.length < 50; i--) {
    const e = events[i];
    if (!e?.title || !e.date || !date || compareGameDates(e.date, date) > 0) continue;
    if (e.audience?.length && !e.audience.includes(country)) continue;
    latest.push(e);
  }
  return latest.sort((a, b) => compareGameDates(b.date, a.date));
};
