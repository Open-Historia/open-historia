/*! Open Historia — public news in the Modern Day campaign. AGPL-3.0-or-later. */
import { countriesAtWar } from "./warWeariness.js";
import { sanctionsOf, closedTradeRoutes, tradeMarkets } from "./modernDayTrade.js";
import { localInvestment } from "./supplyDecisions.js";
import { marketEdition } from "./supplyReports.js";

// A dispatch has a headline, the local story, and changes to existing
// readings in points. Add a row and its translations to extend the rotation.
// These are simulated events, never instructions to change borders, parties,
// treaties, bank balances, troop orders or the outcome of an election.
export const editions = [
  ["An education reform wins public support",
    "Evening classes let apprentices finish school without giving up paid work. Employers are offering more placements.",
    { stability: 1, unemployment: -.07 }],
  ["Flood damage disrupts local trade",
    "Flooded roads have cut off several markets. Volunteers are delivering food while crews clear the drains.",
    { inflation: .09, stability: -1 }],
  ["Researchers open their archives",
    "A public collection of weather records now spans generations. Local planners can compare past droughts before allocating water.",
    { internationalReputation: 1 }],
  ["A corruption inquiry shakes public trust",
    "Auditors found duplicate invoices in public contracts. Officials have suspended payments pending a hearing.",
    { stability: -1, internationalReputation: -1 }],
  ["New health centres open in rural communities",
    "Visiting nurses can now treat patients closer to home. Hospitals have shorter queues for routine care.",
    { stability: 1 }, "rural"],
  ["A wage dispute halts production",
    "Workers walked out after talks over unpaid overtime broke down. Both sides have accepted mediation.",
    { unemployment: .09, stability: -1 }],
  ["Diplomats arrange a student exchange",
    "Partner countries will recognise courses taken abroad. The first places go to students training as teachers.",
    { internationalReputation: 1 }, "partners"],
  ["A drought pushes up food prices",
    "Water restrictions have forced growers to leave fields idle. Shops are turning to imported produce.",
    { inflation: .12 }, "rural"],
  ["A public works programme creates jobs",
    "Local crews are replacing leaking pipes. Trainees will qualify for permanent maintenance jobs when the work ends.",
    { unemployment: -.11 }],
  ["Museums return borrowed exhibits",
    "A travelling exhibition has ended. Free digital copies keep the collection available to schools.",
    { internationalReputation: 1 }],
  ["A cabinet dispute delays public investment",
    "Ministers disagree over which districts need repairs first. Contractors have postponed hiring until the funds are released.",
    { stability: -1, unemployment: .06 }],
  ["Clean water reaches more homes",
    "New filters remove pollutants from drinking water. Clinics can stop distributing bottled water to families.",
    { stability: 1 }],
  ["Storm damages the power grid",
    "A storm knocked out local power lines. Hospitals are using generators while crews reconnect homes.",
    { inflation: .04, stability: -1 }],
  ["New bus routes connect industrial parks",
    "New bus routes connect residential areas to industrial parks. Employers can recruit people who previously had no way to commute.",
    { unemployment: -.08 }],
  ["Students challenge exam results",
    "Missing marks have put university places at risk. Independent reviewers will check the disputed papers.",
    { stability: -1 }],
  ["A good harvest brings food prices down",
    "Farmers are selling surplus produce at local markets. School kitchens can serve fresh food more often.",
    { inflation: -.11 }, "rural"],
  ["A rescue drill crosses borders",
    "Emergency teams from partner countries tested a shared radio channel. Crews can now call for help across language barriers.",
    { internationalReputation: 1 }, "partners"],
  ["Housing repairs fall behind",
    "Families are staying in temporary accommodation as repairs drag on. Residents have asked for a public timetable.",
    { stability: -1, inflation: .04 }],
  ["Scientists map air pollution",
    "Portable sensors revealed sharp differences between nearby streets. Schools are moving outdoor activities away from busy roads.",
    { stability: 1 }],
  ["A strike interrupts public transport",
    "Drivers are protesting longer shifts. Hospitals have organised shared rides for staff on night duty.",
    { stability: -1 }],
  ["A neighbourhood vote decides local spending",
    "Residents chose safer crossings near schools over a larger car park. The council has published the vote totals.",
    { stability: 1 }],
  ["A hospital postpones surgery",
    "Staff shortages have forced a hospital to reschedule operations. Emergency care continues around the clock.",
    { stability: -1 }],
  ["A community opens its first sports hall",
    "Local clubs will share the building with schools. Free evening sessions give teenagers a place to train.",
    { stability: 1 }],
  ["Waste collection breaks down",
    "A dispute over collection contracts has left rubbish in the streets. Residents are organising temporary collection points.",
    { stability: -1 }],
];
const wartime = [
  ["Emergency supplies reach displaced families",
    "Volunteers have reopened a reception centre. Families separated by fighting can register there to find relatives.",
    { stability: 1 }],
  ["Wartime shortages push prices higher",
    "Supply delays have left shops short of essentials. Local charities are directing deliveries to the hardest hit neighbourhoods.",
    { inflation: .09, stability: -1 }],
];

const readings = {
  stability: ["Stability", 0, 100],
  internationalReputation: ["International reputation", 0, 100],
  unemployment: ["Unemployment", 0, 100],
  inflation: ["Inflation", -100, 1000],
};
const eligible = (world, country) => {
  const sheet = world.countryStats?.[country];
  return sheet?.economy?.gdp > 0 && !sheet.customStats && !sheet.continuity?.progressionBlocked
    && (world.polityOverrides?.[country]?.status ?? "active") === "active";
};

// Only a public relationship can put both countries on a card. Never reveal
// a secret agreement or invent a new one to fill a diplomatic column.
function partners(world, draw, preferred) {
  const closed = closedTradeRoutes(world);
  const sanctions = sanctionsOf(world);
  const pairs = [];
  const ties = new Set(["trade_economic", "mutual_defense", "military_cooperation", "alliance", "cooperation"]);
  for (const pact of world.agreements ?? []) {
    if (pact?.status !== "active" || !ties.has(pact.type) || pact.secret || pact.private || pact.confidential ||
        (pact.visibility && pact.visibility !== "public") || !Array.isArray(pact.parties)) continue;
    const parties = [...new Set(pact.parties.filter(n => typeof n === "string" && eligible(world, n) && !closed.has(n)))].sort();
    if (parties.length < 2) continue;
    const first = parties.includes(preferred) ? preferred : parties[draw % parties.length];
    const others = parties.filter(n => n !== first && !sanctions.some(s =>
      (s.from === first && s.target === n) || (s.from === n && s.target === first)));
    if (others.length) pairs.push([first, others[draw % others.length]]);
  }
  const direct = pairs.filter(([a]) => a === preferred);
  const choices = direct.length ? direct : pairs;
  return choices.length ? choices[draw % choices.length] : null;
}

function applyStory(world, names, [headline, text, adjustments], game, t, nameOf) {
  const stats = { ...world.countryStats };
  const reputation = {};
  const details = [];
  for (const country of names) {
    const sheet = { ...stats[country] };
    const changes = [];
    for (const [key, increment] of Object.entries(adjustments)) {
      const field = key === "internationalReputation" ? "indices" : key === "stability" ? null : "economy";
      const current = field ? sheet[field]?.[key] : sheet[key];
      const [label, low, high] = readings[key];
      if (!Number.isFinite(current) || current < low || current > high) continue;
      const next = Number(Math.max(low, Math.min(high, current + increment)).toFixed(6));
      if (current === next) continue;
      if (field) sheet[field] = { ...sheet[field], [key]: next };
      else sheet[key] = next;
      if (key === "internationalReputation") reputation[country] = next;
      changes.push(t(label) + " " + Number(current.toFixed(2)) + " → " + Number(next.toFixed(2)));
    }
    if (!changes.length) return null;
    stats[country] = sheet;
    details.push([nameOf(country), ...changes].join(" · "));
  }
  const event = {
    id: "calendar-" + game.gameDate, date: game.gameDate, round: game.round, kind: "world", source: "clock",
    concerns: names, places: names.map(name => ({ kind: "country", name })), playerRelated: names.includes(game.country),
    title: names.map(n => nameOf(n)).join(" / ") + " · " + t(headline),
    description: [t(text), details.join("\n")].join("\n\n"),
  };
  return { event, world: { ...world, countryStats: stats,
    ...(Object.keys(reputation).length && { internationalReputation: { ...world.internationalReputation, ...reputation } }) } };
}

// Every seventh issue is reserved for an economic dispatch. Use a cycle of
// the remaining issues rather than independent random draws: each article
// gets a turn before the first can be repeated. The day, never wall time or
// the amount of calendar look-ahead, determines the edition.
export function worldEdition({ world, slot, game, international, t = key => key, nameOf = key => key }) {
  if (!slot || slot.date !== game.gameDate || !eligible(world, slot.country)
      || world.projectFundingMode === "nonmonetary" || world.customStatGrowthRules?.length
      || world.startingStatBaselines) return { world };
  const { country, issue, draw } = slot;
  const market = tradeMarkets(world).get(country);
  const project = market && localInvestment(world, country, market, game, t, nameOf);
  if (market && issue % 7 === 0) {
    return project || marketEdition({ world, market, country, draw, date: game.gameDate, round: game.round, t, nameOf, player: game.country });
  }
  // Existing projects are funded on their usual dates. File their receipt
  // separately so a public works order doesn't displace the day's article.
  const source = project?.world ?? world;
  const receipt = project ? { ...project.event, id: "clock-investment-" + game.gameDate } : null;
  if (international?.event) return { event: international.event, receipt,
    world: international.relations ? { ...source, relations: international.relations } : source };
  const serial = issue - Math.floor(issue / 7);
  const start = ((serial % editions.length) + editions.length) % editions.length;
  const atWar = countriesAtWar(source.wars).has(country.toLowerCase());
  if (atWar && draw % 3 === 0) {
    const report = applyStory(source, [country], wartime[draw % wartime.length], game, t, nameOf);
    if (report) return { ...report, receipt };
  }
  for (let i = 0; i < editions.length; i++) {
    const offset = i === 0 ? 0 : 1 + (Math.floor(editions.length / 2) + i - 1) % (editions.length - 1);
    const story = editions[(start + offset) % editions.length];
    const condition = story[3];
    if (condition === "rural" && !(source.countryStats[country].population?.total >= 500000)) continue;
    const names = condition === "partners" ? partners(source, draw, country) : [country];
    if (!names) continue;
    const report = applyStory(source, names, story, game, t, nameOf);
    if (report) return { ...report, receipt };
  }
  return { world: source, receipt };
}
