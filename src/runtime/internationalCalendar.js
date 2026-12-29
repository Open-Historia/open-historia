/*! Open Historia — public affairs between clock days. AGPL-3.0-or-later. */
import { hashSeed } from "./unitMotion.js";
import { addGameDays, addGameMonths, compareGameDates } from "./gameDates.js";
import { planWorldCalendar } from "./worldCalendar.js";
import { closedTradeRoutes, sanctionsOf } from "./modernDayTrade.js";

const rows = value => Array.isArray(value) ? value : [];
export const publicRecord = row => row && !row.secret && !row.private && !row.confidential && row.public !== false &&
  (row.audience == null || (Array.isArray(row.audience) && !row.audience.length)) &&
  (!row.visibility || row.visibility === "public");
const pair = (a, b) => JSON.stringify([a, b].sort());
const mod = (n, length) => ((n % length) + length) % length;

// Two in seven editions are long dispatches and a third is a shorter
// diplomatic bulletin. Local news and the economic issue keep their dates.
export const longEdition = issue => [1, 4].includes(mod(issue, 7));
export const internationalEdition = issue => longEdition(issue) || mod(issue, 7) === 6;
const topics = ["diplomacy", "environment", "science", "cultural heritage", "public health", "transport",
  "regional security", "elections and observers", "migration", "emergency response", "education", "international law"];
const publicTies = new Set(["alliance", "mutual_defense", "military_cooperation", "guarantee", "trade_economic",
  "friendship_consultation", "non_aggression", "neutrality", "cooperation"]);

// This is also the allow-list for the background request. No secret
// instruments, personal correspondence, descriptions, orders or balances.
export function publicPairs(world, game) {
  const valid = name => {
    const sheet = world.countryStats?.[name];
    return typeof name === "string" && name !== game.country && !!name.trim() && name.length <= 100 &&
      sheet?.economy?.gdp > 0 && !sheet.customStats && !sheet.continuity?.progressionBlocked &&
      (world.polityOverrides?.[name]?.status ?? "active") === "active";
  };
  const campaigns = rows(world.wars).filter(publicRecord);
  const war = closedTradeRoutes({ ...world, wars: campaigns });
  const hot = campaigns.some(w => w.status === "ceasefire")
    ? closedTradeRoutes({ ...world, wars: campaigns.filter(w => w.status === "active") }) : war;
  const sanctions = new Set(sanctionsOf(world).filter(publicRecord).map(r => pair(r.from, r.target)));
  const scores = new Map(rows(world.relations).filter(publicRecord).map(r => [pair(r.a, r.b), Math.round(Number(r.score) || 0)]));
  const links = new Map();
  const add = (a, b, context, group = "") => {
    if (!valid(a) || !valid(b) || a === b) return;
    const key = pair(a, b);
    if (links.has(key)) return;
    const score = scores.get(key) ?? 0;
    const status = hot.get(a)?.has(b) ? "war" : war.get(a)?.has(b) ? "ceasefire" : sanctions.has(key) ? "sanctions" : context;
    links.set(key, { a, b, status, score, ...(status === "forum" && group && { group }) });
  };
  const connect = (names, context, group) => {
    const members = [...new Set(names.filter(valid))].sort();
    // Bound a large international body to a ring, not every possible pair.
    for (let i = 0; i < members.length; i++) add(members[i], members[(i + 1) % members.length], context, group);
  };
  for (const [a, foes] of war) for (const b of foes) add(a, b, "war");
  for (const row of sanctionsOf(world)) if (publicRecord(row)) add(row.from, row.target, "sanctions");
  for (const pact of rows(world.agreements)) {
    if (!publicRecord(pact) || pact.status !== "active" || !publicTies.has(pact.type)) continue;
    connect(rows(pact.parties), pact.type);
  }
  for (const body of Object.values(world.institutions?.byId ?? {})) {
    if (!publicRecord(body) || body.status !== "active" || !publicRecord(body.charter ?? {})) continue;
    const members = rows(body.members).filter(m => publicRecord(m) && m.status === "member").map(m => m.polity);
    const group = String(body.shortName || body.name || "").trim();
    connect(members, "forum", group.length <= 80 ? group : "");
  }
  for (const r of rows(world.relations)) if (publicRecord(r)) add(r.a, r.b, "bilateral");
  // A new or lightly authored map may not have a diplomatic record yet.
  // Contact implies no treaty, membership or endorsement.
  if (links.size < 20) connect(Object.keys(world.countryStats ?? {}), "contact");
  return [...links.values()];
}

const stamp = entry => [entry.status, entry.group ?? "", Math.trunc(entry.score / 10)].join("|");
export function storyStillFits(assignment, pairs) {
  if (!assignment) return false;
  return pairs.some(p => pair(p.a, p.b) === pair(assignment.a, assignment.b) && stamp(p) === stamp(assignment));
}

const agendaItem = (choice, slot) => {
  const { date, issue } = slot;
  const topic = choice.status === "war" ? "humanitarian contacts during fighting" :
    choice.status === "ceasefire" ? "monitoring the ceasefire" :
    choice.status === "sanctions" ? "public diplomatic disagreement" :
      topics[mod(2 * Math.floor(issue / 7) + Number(mod(issue, 7) === 4), topics.length)];
  return { ...choice, date, topic };
};
export function briefForDay(pairs, slot) {
  if (!slot || !internationalEdition(slot.issue) || !pairs.length) return null;
  return agendaItem(pairs[mod(slot.draw, pairs.length)], slot);
}

export function internationalAgenda({ campaignId, world, game, months }) {
  const first = addGameDays(game.gameDate, 1);
  if (!first || ![1, 3].includes(months) || game.humanCountries?.length) return [];
  const pairs = publicPairs(world, game);
  if (!pairs.length) return [];
  const through = addGameMonths(game.gameDate, months);
  const slots = planWorldCalendar({ campaignId, first, months, names: [game.country] });
  const result = [];
  const use = new Map(), used = new Set();
  for (const slot of slots.values()) {
    if (!longEdition(slot.issue) || compareGameDates(slot.date, through) > 0) continue;
    let best, least = Infinity;
    for (const p of pairs) {
      const key = pair(p.a, p.b);
      if (used.has(key)) continue;
      const weight = ["war", "sanctions", "ceasefire"].includes(p.status) ? -2 : p.status === "forum" ? 0 : -.35;
      const priority = (use.get(p.a) ?? 0) + (use.get(p.b) ?? 0) + weight + mod(hashSeed(slot.draw + key), 10000) / 10000;
      if (priority < least) { best = p; least = priority; }
    }
    if (!best) break;
    used.add(pair(best.a, best.b));
    for (const code of [best.a, best.b]) use.set(code, (use.get(code) ?? 0) + 1);
    result.push(agendaItem(best, slot));
  }
  return result;
}
