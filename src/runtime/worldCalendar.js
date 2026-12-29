/*! Open Historia — the world between time skips. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, addGameMonths, compareGameDates, gameDateDayNumber } from "./gameDates.js";
import { hashSeed } from "./unitMotion.js";
import { countriesAtWar } from "./warWeariness.js";

// Each reading is a change in points. Annual growth and inflation are rates,
// so a news item never makes a second payment or rewrites a territory's GDP.
const readings = {
  gdpGrowth: ["GDP growth", -99, 100],
  unemployment: ["Unemployment", 0, 100],
  inflation: ["Inflation", -100, 1000],
  stability: ["Stability", 0, 100],
  budgetBalance: ["Budget balance", -100, 100],
};
export const stories = [
  ["A good harvest brings food prices down", { inflation: -.16, gdpGrowth: .08 }],
  ["Flood damage disrupts local trade", { gdpGrowth: -.12, budgetBalance: -.07 }],
  ["A public works programme creates jobs", { unemployment: -.12, budgetBalance: -.04 }],
  ["A corruption inquiry shakes public trust", { stability: -2 }],
  ["A wage dispute halts production", { gdpGrowth: -.11, stability: -1 }],
  ["An export boom creates new jobs", { gdpGrowth: .15, unemployment: -.06 }],
  ["New health centres open in rural communities", { stability: 1, budgetBalance: -.03 }],
  ["A drought pushes up food prices", { inflation: .23, stability: -1 }],
  ["Transport improvements cut delivery costs", { inflation: -.08, gdpGrowth: .09 }],
  ["Small businesses gain access to credit", { gdpGrowth: .12, unemployment: -.04 }],
  ["A cabinet dispute delays public investment", { stability: -1, gdpGrowth: -.08 }],
  ["A tax reform improves revenue collection", { budgetBalance: .12 }],
  ["An education reform wins public support", { stability: 2 }],
  ["Rising fuel costs hit local producers", { inflation: .17, gdpGrowth: -.08 }],
  ["Lower demand puts jobs at risk", { unemployment: .11, gdpGrowth: -.1 }],
  ["New trade routes open up foreign markets", { gdpGrowth: .13 }],
];
const supply = ["Wartime shortages push prices higher", { inflation: .17, stability: -1 }];
const relief = ["Emergency supplies reach displaced families", { stability: 1, budgetBalance: -.04 }];
const protest = ["Rising living costs spark demonstrations", { stability: -1 }];
const cooperation = ["Trading partners ease customs checks", { gdpGrowth: .08, inflation: -.03 }];
const active = (world, country) => {
  const sheet = world.countryStats?.[country];
  return sheet && !sheet.customStats && !sheet.continuity?.progressionBlocked &&
    sheet.economy?.gdp > 0 && (world.polityOverrides?.[country]?.status ?? "active") === "active";
};

// A slot always belongs to the same calendar date. A reload, a three-month
// buffer or a rewind cannot reroll tomorrow by requesting a fresh batch.
export function planWorldCalendar({ campaignId, first, months, names }) {
  const slots = new Map();
  if (![1, 3].includes(months) || !names.length || !first) return slots;
  const until = addGameMonths(first, months);
  const seed = hashSeed(campaignId);
  let date = first;
  for (let n = 0; date && until && compareGameDates(date, until) < 0 && n < 93; n++, date = addGameDays(date, 1)) {
    const ordinal = gameDateDayNumber(date);
    // One dispatch in every two-day period, plus occasional extra days.
    const pair = Math.floor(ordinal / 2);
    const draw = hashSeed(campaignId + "|" + date);
    const extra = ordinal - pair * 2 !== (hashSeed(seed + "|" + pair) % 2);
    // A fifth issue every four pairs. Its absolute issue number also
    // survives a reload in the middle of a month and an empty cache.
    const period = pair + seed;
    if (extra && (period % 4 + 4) % 4 !== 3) continue;
    const issue = period + Math.floor(period / 4) + Number(extra);
    const take = index => names[((index % names.length) + names.length) % names.length];
    const deck = Math.floor(pair / stories.length);
    const offset = extra ? 7 : 0;
    const kind = ((pair + offset + hashSeed(seed + "|" + deck + "|news")) % stories.length + stories.length) % stories.length;
    const country = take(pair + seed + offset);
    slots.set(date, { date, country, kind, draw, issue });
  }
  return slots;
}

// Only the clock owns this bounded look-ahead. There is no future event in
// the timeline or the save. All consequences are recalculated on the due day.
export function createWorldCalendar() {
  let batch;
  return ({ campaignId, first, months, world }) => {
    if (!months) { batch = null; return null; }
    const names = Object.keys(world.countryStats ?? {}).filter(name => active(world, name)).sort();
    if (!names.length) return null;
    const roster = JSON.stringify(names);
    if (!batch || batch.campaignId !== campaignId || batch.months !== months || batch.roster !== roster ||
        compareGameDates(first, batch.first) < 0 || compareGameDates(first, batch.until) >= 0) {
      const shuffled = names.map(name => ({ name, index: hashSeed(campaignId + "|" + name) }))
        .sort((a, b) => a.index - b.index).map(row => row.name);
      batch = { first, months, campaignId, roster, until: addGameMonths(first, months),
        slots: planWorldCalendar({ campaignId, first, months, names: shuffled }) };
    }
    return batch.slots.get(first) ?? null;
  };
}

function participants(world, slot) {
  const { country, draw, kind } = slot;
  const one = [country];
  const fighting = countriesAtWar(world.wars);
  const folded = country.toLowerCase();
  if (fighting.has(folded)) return [draw % 2 ? supply : relief, one];
  const sheet = world.countryStats[country];
  if (sheet.economy.inflation > 8 && sheet.stability < 60 && draw % 3 === 0) return [protest, one];
  if (kind === 15 || draw % 5 === 0) {
    const partners = (world.agreements ?? []).filter(a => a.type === "trade_economic" && a.status === "active"
      && !a.secret && !a.private && !a.confidential && (!a.visibility || a.visibility === "public")
      && Array.isArray(a.parties) && a.parties.includes(country)).flatMap(a => a.parties).filter(name => typeof name === "string" && name !== country &&
        !fighting.has(name.toLowerCase()) && active(world, name));
    if (partners.length) return [cooperation, [country, partners[draw % partners.length]]];
  }
  return [stories[kind], one];
}

// The result belongs to a provisional day. Rejection by the normal write
// fence discards both the effects and the dispatch, just like a battle.
export function resolveWorldEvent({ world, slot, date, round, t = key => key, nameOf = key => key }) {
  if (!slot || slot.date !== date || !active(world, slot.country) || world.projectFundingMode === "nonmonetary"
      || world.customStatGrowthRules?.length || world.startingStatBaselines) return { world };
  const [[headline, changes], names] = participants(world, slot);
  const stats = { ...world.countryStats };
  const details = [];
  for (const name of names) {
    const sheet = stats[name];
    const next = { ...sheet, economy: { ...sheet.economy } };
    const differences = [];
    for (const [field, step] of Object.entries(changes)) {
      const row = field === "stability" ? next : next.economy;
      const previous = row[field];
      const [label, low, high] = readings[field];
      if (!Number.isFinite(previous) || previous < low || previous > high) continue;
      const value = Number(Math.max(low, Math.min(high, previous + step)).toFixed(6));
      const delta = Number((value - previous).toFixed(6));
      if (!delta) continue;
      row[field] = value;
      differences.push(t(label) + " " + (delta > 0 ? "+" : "−") + Math.abs(delta));
    }
    if (!differences.length) return { world };
    stats[name] = next;
    details.push([nameOf(name), ...differences].join(" · "));
  }
  return {
    world: { ...world, countryStats: stats },
    event: {
      id: "calendar-" + date, title: t(headline), date, round, kind: "world", source: "clock",
      description: details.join("\n"), concerns: names, places: names.map(name => ({ kind: "country", name })),
    },
  };
}
