/*! Open Historia — what a player's troops did, as news the world answers © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "despite invading mexico nobody reacts on rostra, via diplomacy, via events or
// anything" (the owner, 2026-11-27).
//
// A player's troops move only by that player's orders, given in the war room;
// those orders are no action of the turn, so the skip was never told that the
// player had done anything. The [Forces] block listed the invasion last, among
// the engine's figures, and said that whether the country invaded went to war
// was "for the next period": the story went on as though nothing had happened,
// and so did Rostra and every country that might have written.
//
// This is what the forces engine's run of a period (runtime/forces/run.js
// result) did by a player's troops, as plain lines with names, never ids:
//   incursion   troops sent into a country at peace with their own
//   towns       towns they took, from whom
//   regions     whole regions they took, from whom
//   pocket      ground they closed a ring round, and that fell
//   battle      the heaviest fights they attacked in
// The skip's [Forces] block opens with them, and with what the world is to do
// about them (forcesApply.js forcesLiveBlock); the player's focus counts them
// among the player's business (playerFocus.js).
//
// Pure, and loads in plain Node.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// The most lines of each kind, and of fights, one period's news carries.
const PER_KIND_MOST = 4;
const FIGHTS_MOST = 3;
const NAMES_MOST = 6;
const some = (names) => (names.length > NAMES_MOST ? `${names.slice(0, NAMES_MOST).join(", ")} and ${names.length - NAMES_MOST} more` : listed(names));

// Whether two are on opposite sides of a war that is not over.
const atWar = (wars, a, b) => list(wars).some((war) => {
  if (!["active", "ceasefire"].includes(fold(war?.status || "active"))) return false;
  const one = list(war?.sideA).map(fold);
  const other = list(war?.sideB).map(fold);
  return (one.includes(fold(a)) && other.includes(fold(b))) || (one.includes(fold(b)) && other.includes(fold(a)));
});

// The places a taker took from one country, gathered: { by, on, date, dated: ["X on <date>"], names: ["X"] }.
const gather = (map, by, on, date) => {
  const key = `${fold(by)}|${fold(on)}`;
  if (!map.has(key)) map.set(key, { by, on, date, dated: [], names: [] });
  return map.get(key);
};

// What a period's run did by the players' troops: [{ by, on, kind, date, line, brief }], in the order above, each by
// a player. `line` is the whole of it, for [Forces]; `brief` a few words, for the player's focus to name it by.
//   result    the forces run's result (forcesApply.js forecastTurnForces)
//   players   the countries people play
//   wars      the wars as the period began: an incursion is ground taken at peace
export const playerForcesNews = (result, { players = [], wars = [] } = {}) => {
  const played = new Map(list(players).map((name) => [fold(name), clean(name)]).filter(([key]) => key));
  if (!result || played.size === 0) return [];
  const isPlayer = (name) => played.has(fold(name));
  const news = [];
  const incursionTaken = new Set();
  for (const entry of list(result.incursions)) {
    const by = clean(entry?.by);
    const on = clean(entry?.on);
    if (!isPlayer(by) || !on || atWar(wars, by, on)) continue;
    const regions = list(entry.regions).map(clean).filter(Boolean);
    const taken = list(entry.taken).map(clean).filter(Boolean);
    for (const name of taken) incursionTaken.add(`${fold(by)}|${fold(on)}|${fold(name)}`);
    const where = regions.length > 0 ? ` in ${some(regions)}` : "";
    const what = taken.length > 0 ? `, and took ${some(taken)} whole` : ", and took ground there";
    news.push({
      by,
      on,
      kind: "incursion",
      date: clean(entry.date),
      line: `${entry.date ? `From ${clean(entry.date)}, ` : ""}${by}'s troops went into ${on}, a country at peace with ${by},${where}${what}. No war has been declared.`,
      brief: `into ${on}, a country at peace with it`,
    });
  }
  // Each taker's towns, by whom they were taken from.
  const towns = new Map();
  for (const capture of list(result.captures)) {
    const by = clean(capture?.to);
    const town = clean(capture?.town);
    if (!isPlayer(by) || !town) continue;
    const entry = gather(towns, by, clean(capture.from), clean(capture.date));
    entry.dated.push(`${town}${capture.capital ? " (the capital)" : ""} on ${clean(capture.date)}`);
    entry.names.push(town);
  }
  for (const entry of [...towns.values()].slice(0, PER_KIND_MOST)) {
    const from = entry.on ? ` from ${entry.on}` : "";
    news.push({ by: entry.by, on: entry.on, kind: "towns", date: entry.date, line: `${entry.by}'s troops took ${some(entry.dated)}${from}.`, brief: `${some(entry.names)} taken${from}` });
  }
  // Each taker's whole regions, by whom they were taken from (those an incursion's line already names left out).
  const regions = new Map();
  for (const flip of list(result.flips)) {
    const by = clean(flip?.to);
    const on = clean(flip?.from);
    const name = clean(flip?.name);
    if (flip?.kind !== "control" || !isPlayer(by) || !name || incursionTaken.has(`${fold(by)}|${fold(on)}|${fold(name)}`)) continue;
    const entry = gather(regions, by, on, clean(flip.date));
    entry.dated.push(`${name} on ${clean(flip.date)}`);
    entry.names.push(name);
  }
  for (const entry of [...regions.values()].slice(0, PER_KIND_MOST)) {
    const from = entry.on ? ` from ${entry.on}` : "";
    news.push({ by: entry.by, on: entry.on, kind: "regions", date: entry.date, line: `${entry.by}'s troops took the whole of ${some(entry.dated)}${from}.`, brief: `${some(entry.names)} taken whole${from}` });
  }
  // The rings they closed (runtime/forces/taking.js: what was surrounded fell to them), one line for each place and
  // country, however many days a ring closed there.
  const pockets = new Map();
  for (const entry of list(result.log)) {
    if (entry?.k !== "pocket" || !isPlayer(entry.to) || !clean(entry.name)) continue;
    const key = `${fold(entry.to)}|${fold(entry.from)}|${fold(entry.name)}`;
    if (!pockets.has(key)) pockets.set(key, { by: played.get(fold(entry.to)), on: clean(entry.from), name: clean(entry.name), dates: [] });
    if (clean(entry.date) && !pockets.get(key).dates.includes(clean(entry.date))) pockets.get(key).dates.push(clean(entry.date));
  }
  for (const entry of [...pockets.values()].slice(0, PER_KIND_MOST)) {
    const when = entry.dates.length > 0 ? `On ${some(entry.dates)}, ` : "";
    news.push({
      by: entry.by,
      on: entry.on,
      kind: "pocket",
      date: entry.dates[0] ?? "",
      line: `${when}${entry.by}'s troops closed ${entry.dates.length > 1 ? "rings" : "a ring"} round ${entry.on ? `${entry.on}'s ground` : "the ground"} at ${entry.name}, and it fell to them.`,
      brief: `a ring closed at ${entry.name}`,
    });
  }
  // The heaviest fights they attacked in.
  const weight = (battle) => list(battle?.sides).reduce((sum, side) => sum + (Number(side?.lost) || 0), 0);
  const fights = list(result.battles)
    .filter((battle) => list(battle?.sides).some((side) => side?.attacked && isPlayer(side.owner)))
    .sort((one, other) => weight(other) - weight(one))
    .slice(0, FIGHTS_MOST);
  for (const battle of fights) {
    const own = list(battle.sides).filter((side) => side?.attacked && isPlayer(side.owner));
    const others = [...new Set(list(battle.sides).filter((side) => !isPlayer(side?.owner)).map((side) => clean(side.owner)).filter(Boolean))];
    const by = clean(own[0].owner);
    const place = `${clean(battle.name)}${list(battle.towns)[0] ? ` (${clean(battle.towns[0])})` : ""}`;
    news.push({
      by,
      on: others[0] ?? "",
      kind: "battle",
      date: clean(battle.fromDate),
      line: `From ${clean(battle.fromDate)} to ${clean(battle.toDate)}, ${by}'s troops attacked ${others.length > 0 ? `${listed(others)}'s` : "the troops"} in ${place}.`,
      brief: `fighting in ${place}`,
    });
  }
  return news;
};

// The players the news is of, each once, in its order.
export const newsPlayers = (news) => [...new Map(list(news).map((item) => [fold(item.by), item.by])).values()];

// What the skip is to do about it: the world answers, in this period, and never in the player's name.
//   news    playerForcesNews
//   posts   whether the answer has Rostra's posts to write (the socialMedia feature)
export const forcesNewsRule = (news, { posts = false } = {}) => {
  const who = listed(newsPlayers(news));
  if (!who) return "";
  const atPeace = list(news).some((item) => item.kind === "incursion");
  const theirs = newsPlayers(news).length > 1 ? "their" : "its";
  return [
    `These are ${who}'s own acts, by ${theirs} own orders, and the world hears of them as they happen. Answer them in this period, each answer an event of its own dated on or after the day that provoked it:`,
    `  • the government of each country they were done to${atPeace ? `: a protest, demands, an appeal to its allies and to international bodies, a mobilisation, or war. Where one goes to war over it, write that war's start record in warUpdates as for any war, ${who} on the side that began it and that country on the other, tied to the event that tells its decision: the game then calls in those bound to defend it` : ", and how it means to fight on"};`,
    `  • the powers with a stake in it: that country's allies and neighbours, ${who}'s own allies and rivals, and the international bodies;`,
    `  • the governments that would say so to ${who} directly write to it (impacts.createdChats, the writer speaking first)${posts ? ";" : "."}`,
    ...(posts ? ["  • and what the people who make the news post about it (socialPosts)."] : []),
    `A quiet record before this period is no reason for silence: this is the shock the world moves on now. Never write ${who}'s own answer to any of it: ${theirs} government's words and decisions are ${theirs} player's.`,
  ].join("\n");
};

// The lines [Forces] opens with: the news, then the rule. "" when the players' troops did nothing of note.
export const forcesNewsBlock = (news, { posts = false } = {}) => {
  const items = list(news);
  if (items.length === 0) return "";
  const who = listed(newsPlayers(items));
  return [
    `What ${who}'s troops do in this period, by ${newsPlayers(items).length > 1 ? "their" : "its"} own orders:`,
    ...items.map((item) => `- ${item.line}`),
    forcesNewsRule(items, { posts }),
  ].join("\n");
};
