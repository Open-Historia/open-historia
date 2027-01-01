/*! Open Historia — reports from completed days. AGPL-3.0-or-later (see LICENSE). */
import { eventNamesPolity, normalizeEventConcerns } from "./eventConcerns.js";
import { liftedByPeace } from "./warReactions.js";
import { publicRecord } from "./internationalCalendar.js";
import { LIVE_WAR_STATUSES, warPolityName } from "./warRecord.js";
import { compareGameDates, gameDateDayNumber } from "./gameDates.js";

const rows = value => Array.isArray(value) ? value : [];
const participants = war => [rows(war.sideA).map(warPolityName), rows(war.sideB).map(warPolityName)];
const names = values => [...new Set(values.filter(Boolean))].slice(0, 5).join(" · ");

// Reporting is a read of the settled state. Never apply another impact or
// turn a private project or diplomatic exchange into a public event.
export function dayReports({ before, after, country, battles, withdrawals }, t = key => key, nameOf = key => key) {
  const reports = [];
  const report = (title, description, countries, details = {}) => {
    if (!description) return;
    const concerns = normalizeEventConcerns(countries);
    reports.push({ title: t(title), description, source: "clock", kind: "world", concerns,
      playerRelated: countries.includes(country), places: concerns.slice(0, 5).map(name => ({ kind: "country", name })), ...details });
  };
  const warNews = (war, previous) => {
    if ((war && !publicRecord(war)) || (previous && !publicRecord(previous))) return;
    const live = LIVE_WAR_STATUSES.has(war?.status);
    const wasLive = LIVE_WAR_STATUSES.has(previous?.status);
    if (!live && !wasLive) return;
    const sides = participants(live ? war : previous);
    const countries = sides.flat();
    const details = { notable: true, warId: war?.id || previous.id, combatants: countries };
    const label = sides.map(side => side.map(nameOf).join(", ")).filter(Boolean).join(" / ");
    if (war?.status === previous?.status) {
      const prior = new Set(participants(previous).flat());
      for (const [index, side] of sides.entries()) {
        const added = side.filter(n => !prior.has(n));
        if (!added.length) continue;
        const partners = side.filter(n => prior.has(n));
        const lines = [names(added.map(nameOf))];
        if (partners.length) lines.push(t("Allies") + " · " + names(partners.map(nameOf)));
        lines.push(t("Opponents") + " · " + names(sides[1 - index].map(nameOf)));
        report("Joined the war", lines.join("\n"), countries, details);
      }
      return;
    }
    const title = !live ? "War ended" : war.status === "ceasefire" ? "Ceasefire" :
      previous?.status === "ceasefire" ? "Fighting resumed" : "War declared";
    const lifted = live ? 0 : liftedByPeace(before, after, previous.id);
    report(title, lifted ? label + "\n" + t("Sanctions lifted") + " · " + lifted : label, countries, details);
  };
  const old = new Map(rows(before.wars).map(w => [w.id, w]));
  for (const war of rows(after.wars)) {
    const then = old.get(war.id);
    old.delete(war.id);
    warNews(war, then);
  }
  for (const war of old.values()) warNews(null, war);
  const ports = new Set(rows(before.blockades).filter(b => b.pressure > 0).map(b => b.country));
  const blocked = rows(after.blockades).filter(b => b.pressure > 0 && !ports.has(b.country)).map(b => b.country);
  report("Blockades", names(blocked.map(nameOf)), blocked, { notable: true });
  const prior = new Map(rows(before.projects).map(p => [p.id, p.status]));
  const own = { audience: [country], notable: true };
  report("Project completed", names(rows(after.projects).filter(p => (p.ownerCode || p.owner || country) === country && prior.has(p.id)
    && p.status === "complete" && prior.get(p.id) !== p.status).map(p => p.title || p.name)), [country], own);
  const known = new Set(rows(before.agreements).filter(a => a.status === "active").map(a => a.id));
  report("Agreement", names(rows(after.agreements).filter(a => !known.has(a.id) && a.status === "active"
    && rows(a.parties).includes(country)).map(a => a.title || a.name || names(a.parties))), [country], own);
  const pacts = new Map(rows(before.agreements).map(p => [p.id, p]));
  const announce = (pact, ended) => {
    if (!pact || rows(pact.parties).length < 2) return;
    if (pact.parties.includes(country)) {
      if (ended) report("Agreement ended", pact.title || pact.name || names(pact.parties.map(nameOf)), [country], own);
      return;
    }
    if (!publicRecord(pact)) return;
    const parties = normalizeEventConcerns(pact.parties);
    const detail = names(parties.map(nameOf));
    report(ended ? "Agreement ended" : "Agreement signed", [detail, pact.title || pact.name].filter(Boolean).join(" · "),
      parties, { notable: true });
  };
  for (const pact of rows(after.agreements)) {
    const priorPact = pacts.get(pact.id);
    if (pact.status === "active" && !known.has(pact.id)) announce(pact, false);
    else if (known.has(pact.id) && ["ended", "expired", "broken"].includes(pact.status) &&
      (publicRecord(pact) || rows(pact.parties).includes(country))) announce(priorPact, true);
  }
  const members = body => rows(body.members).filter(m => publicRecord(m) && m.status === "member").map(m => m.polity);
  for (const [id, body] of Object.entries(after.institutions?.byId ?? {})) {
    const priorBody = before.institutions?.byId?.[id];
    if (!publicRecord(body) || !publicRecord(priorBody) || body.status !== "active" || priorBody.status !== "active" ||
        !publicRecord(body.charter ?? {}) || !publicRecord(priorBody.charter ?? {})) continue;
    const earlier = new Set(members(priorBody)), now = new Set(members(body));
    const joining = [...now].filter(p => !earlier.has(p));
    const leaving = [...earlier].filter(p => !now.has(p) && !withdrawals?.get(id)?.has(p) && !rows(body.members).some(m => m.polity === p && !publicRecord(m)));
    for (const [label, changed] of [["New members", joining], ["Withdrawal", leaving]]) {
      if (changed.length) report(label, [body.name || body.shortName, names(changed.map(nameOf))].filter(Boolean).join(" · "),
        changed, { notable: true });
    }
  }
  // Combine contacts into one dispatch, even in a very large war.
  const fronts = rows(battles).filter(b => b.name && !b.secret);
  report("Battles", names(fronts.map(b => b.name)), fronts.flatMap(b => rows(b.sides).map(side => side.owner)), {
    places: fronts.filter(b => b.regionId).slice(0, 5).map(b => ({ kind: "region", name: b.name, regionId: b.regionId })),
  });
  // Ordinary GDP movements already appear in the economy and rankings.
  // Keep the journal for events, including actual defaults and recoveries.
  return reports;
}

// The same structured country names as the timeline and the country card.
// Neither translated prose nor a substring of a country name is evidence.
export const isOrderResult = event => event?.source === "clock" && typeof event.id === "string" &&
  event.id.startsWith("clock-action-") && Boolean(event.impacts?.actionIds?.length);

export const mayReadEvent = (event, country) => event?.audience == null ||
  (Array.isArray(event.audience) && (!event.audience.length || (Boolean(country) && event.audience.includes(country))));

// Public orders have a single card on the world wire. A private result
// follows its distribution list, including in saves from earlier versions.
export const personalNews = (event, country) => isOrderResult(event) ? Boolean(event.audience?.length)
  : Boolean(event?.playerRelated || event?.audience?.length
  || event?.kind === "espionage" || (event?.source === "espionage" && !event.concerns?.length) || eventNamesPolity(event, country));

// Apply the limit to each channel separately. A long stretch of fighting at
// home must not push the latest dispatches from abroad out of their own feed.
export function newsFeeds(events, date, country, unseen, limit = 50) {
  const all = [], personal = [], foreign = [], seen = new Set();
  for (let i = (events?.length ?? 0) - 1; i >= 0 && (personal.length < limit || foreign.length < limit); i--) {
    const e = events[i];
    if (!e?.title || !e.id || seen.has(e.id) || unseen?.has(e.id) || !e.date || !date || compareGameDates(e.date, date) > 0) continue;
    if (!mayReadEvent(e, country)) continue;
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
