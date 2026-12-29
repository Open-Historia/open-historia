/*! Open Historia — reports from completed days. AGPL-3.0-or-later (see LICENSE). */
import { eventNamesPolity, normalizeEventConcerns } from "./eventConcerns.js";
import { compareGameDates, gameDateDayNumber } from "./gameDates.js";

const rows = value => Array.isArray(value) ? value : [];
const hot = war => war?.status === "active";
const parties = war => [rows(war.sideA).join(", "), rows(war.sideB).join(", ")].filter(Boolean).join(" / ");
const names = values => [...new Set(values.filter(Boolean))].slice(0, 5).join(" · ");

// Reporting is a read of the settled state. Never apply another impact or
// turn a private project or diplomatic exchange into a public event.
export function dayReports({ before, after, country, battles, date }, t = key => key) {
  const reports = [];
  const report = (title, description, countries, details = {}) => {
    if (!description) return;
    const concerns = normalizeEventConcerns(countries);
    reports.push({ title: t(title), description, source: "clock", kind: "world", concerns,
      playerRelated: countries.includes(country), ...details });
  };
  const warNews = (war, previous) => {
    const source = war && parties(war) ? war : previous || war;
    report(hot(war) ? "War declared" : "War ended", parties(source),
      [...rows(source.sideA), ...rows(source.sideB)], { notable: true });
  };
  const old = new Map(rows(before.wars).map(w => [w.id, w]));
  for (const war of rows(after.wars)) {
    const then = old.get(war.id);
    old.delete(war.id);
    if (hot(war) !== hot(then)) warNews(war, then);
  }
  for (const war of old.values()) if (hot(war)) warNews(null, war);
  const ports = new Set(rows(before.blockades).filter(b => b.pressure > 0).map(b => b.country));
  const blocked = rows(after.blockades).filter(b => b.pressure > 0 && !ports.has(b.country)).map(b => b.country);
  report("Blockades", names(blocked), blocked, { notable: true });
  const prior = new Map(rows(before.projects).map(p => [p.id, p.status]));
  const own = { audience: [country], notable: true };
  report("Project completed", names(rows(after.projects).filter(p => (p.ownerCode || p.owner || country) === country && prior.has(p.id)
    && p.status === "complete" && prior.get(p.id) !== p.status).map(p => p.title || p.name)), [country], own);
  const known = new Set(rows(before.agreements).filter(a => a.status === "active").map(a => a.id));
  report("Agreement", names(rows(after.agreements).filter(a => !known.has(a.id) && a.status === "active"
    && rows(a.parties).includes(country)).map(a => a.title || a.name || names(a.parties))), [country], own);
  // Combine contacts into one dispatch, even in a very large war.
  const fronts = rows(battles).filter(b => b.name && !b.secret);
  report("Battles", names(fronts.map(b => b.name)), fronts.flatMap(b => rows(b.sides).map(side => side.owner)), {
    places: fronts.filter(b => b.regionId).slice(0, 5).map(b => ({ kind: "region", name: b.name, regionId: b.regionId })),
  });
  const markets = [];
  for (const [name, sheet] of Object.entries(after.countryStats ?? {})) {
    const previous = before.countryStats?.[name]?.economy?.gdp;
    const gdp = sheet?.economy?.gdp;
    if (!(previous > 0 && gdp > 0) || !Number.isFinite(gdp)) continue;
    markets.push({ name, gdp, change: (gdp / previous - 1) * 100, rate: sheet.economy.gdpGrowth });
  }
  const major = markets.filter(m => Math.abs(m.change) >= 0.25).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  if (major.length) report("GDP", names(major.map(m => m.name + " " + (m.change > 0 ? "+" : "") + m.change.toFixed(2) + "%")), major.slice(0, 5).map(m => m.name));
  if (gameDateDayNumber(date) % 7 === 0) {
    const economies = markets.filter(m => Number.isFinite(m.rate)).sort((a, b) => b.gdp - a.gdp);
    const domestic = economies.find(m => m.name === country);
    const largest = economies.filter(m => m !== domestic).slice(0, 4);
    if (domestic) largest.unshift(domestic);
    report("GDP growth", names(largest.map(m => m.name + " " + m.rate.toFixed(2) + "%")), largest.map(m => m.name));
  }
  return reports;
}

// The same structured country names as the timeline and the country card.
// Neither translated prose nor a substring of a country name is evidence.
export const personalNews = (event, country) => Boolean(event?.playerRelated || event?.audience?.length
  || event?.kind === "espionage" || event?.source === "espionage" || eventNamesPolity(event, country));

// Apply the limit to each channel separately. A long stretch of fighting at
// home must not push the latest dispatches from abroad out of their own feed.
export function newsFeeds(events, date, country, unseen, limit = 50) {
  const all = [], personal = [], foreign = [], seen = new Set();
  for (let i = (events?.length ?? 0) - 1; i >= 0 && (personal.length < limit || foreign.length < limit); i--) {
    const e = events[i];
    if (!e?.title || !e.id || seen.has(e.id) || unseen?.has(e.id) || !e.date || !date || compareGameDates(e.date, date) > 0) continue;
    if (e.audience != null && (!Array.isArray(e.audience) || (e.audience.length && !e.audience.includes(country)))) continue;
    seen.add(e.id);
    if (all.length < limit) all.push(e);
    const channel = personalNews(e, country) ? personal : foreign;
    if (channel.length < limit) channel.push(e);
  }
  const newest = (a, b) => compareGameDates(b.date, a.date);
  return { personal: personal.sort(newest), world: foreign.sort(newest), all: all.sort(newest) };
}

export const recentNews = (events, date, country) => newsFeeds(events, date, country).all;

// Daily tables and lists of contacts from dayReports are filed, but never
// interrupt a reader. Correspondents and other clock sources can submit a
// full story without having to know a specific ID prefix. A skip has its own
// reveal sequence and must not be replayed by the clock.
const bulletin = e => /^(calendar|finance)-/.test(e.id)
  || (e.notable && (e.source === "clock" || String(e.id).startsWith("clock-")))
  || (e.source === "clock" && !/^(clock|supply-order)-/.test(e.id) && Boolean(e.description?.trim()));

// Keep a short backlog across consecutive midnights. Always resolve pending
// cards against the visible ledger again so a hidden or deleted story cannot
// linger. Loading, rewinding and switching preferences never replay old news.
export function newsAlerts(previous, feeds, date, showWorld) {
  const available = [...feeds.personal, ...feeds.world];
  const known = new Set(available.filter(e => e.date === date).map(e => e.id));
  const baseline = !previous?.date || !date || compareGameDates(date, previous.date) < 0;
  if (baseline) return { date, known, queue: [] };
  const sameDay = previous.date === date;
  const eligible = showWorld ? available : feeds.personal;
  const current = new Map(eligible.map(e => [e.id, e]));
  const queue = previous.queue.map(e => current.get(e.id))
    .filter(e => e && gameDateDayNumber(date) - gameDateDayNumber(e.date) <= 1);
  for (const e of eligible) {
    if (e.date !== date || (sameDay && previous.known.has(e.id))) continue;
    if (bulletin(e)) queue.push(e);
  }
  if (sameDay) for (const id of previous.known) known.add(id);
  return { date, known, queue };
}

// Give prose a reading interval of its own. Several pieces from the same
// day share a slot at high speed, but never shorten to an unreadable flash.
export function newsReadingTime(report, dayMs, count) {
  const length = String(report?.description ?? "").length;
  const reading = Math.min(24_000, 9000 + length * 35);
  return Math.max(8000, Math.min(reading, dayMs / Math.max(1, count)));
}

export function newsDisplay(mode, disabledCamera, live) {
  if (mode === "map" && !disabledCamera) return "map";
  if (mode === "off" || (!mode && !live)) return "off";
  return mode === "headlines" ? "headlines" : "reports";
}
