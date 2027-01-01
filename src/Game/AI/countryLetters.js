/*! Open Historia — contacts about real changes on the map. AGPL-3.0-or-later. */
import { normalizeChatEntry } from "../../runtime/gameState.js";
import { hasActorControl } from "../../runtime/playerControlActions.js";
import { resolveStockCountryCode } from "../../runtime/polityIdentity.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { currentResponses } from "../../runtime/warMeasures.js";
import { responseId } from "../../runtime/warReactions.js";
import { publicRecord } from "../../runtime/internationalCalendar.js";
import { diffGameDays } from "../../runtime/gameDates.js";
import { foldGeneratedChatsIntoStorage } from "./chatFold.js";

const rows = list => Array.isArray(list) ? list : [];
const key = value => String(value ?? "").trim().toLowerCase();
const same = (left, right) => key(left) === key(right);

// Use the ordinary bilateral conversation. Never put private replies into
// a public event, answer on a person's behalf, or issue orders from text.
export function countryLetter({ game, world, sender, id, event, title, text, date = game.gameDate }) {
  if (!sender || !game.country || isSharedGame(game) || same(sender, game.country)) return null;
  const polity = world.polityOverrides?.[sender];
  if (polity?.status === "dissolved") return null;
  const code = polity?.code || resolveStockCountryCode(sender) || "";
  const eventId = event?.id;
  return normalizeChatEntry({
    ...(hasActorControl(game) && { player: game.country }),
    countries: [{ name: sender, code }], linkedEventId: eventId,
    source: "outreach", title, status: "open",
    messages: [{ code, id, eventId, role: "leader", speaker: sender, text, time: date }],
  });
}

const alreadySpoke = (letters, sender) => letters.some(chat =>
  !chat.institutionId && !chat.lifecycleInstitutionId && chat.countries?.length === 1 &&
  chat.messages?.some(m => m.role === "leader" && same(m.speaker, sender)));

// The declaration button, calendar and jumps share the same rule. A
// diplomatic reply already written by the turn takes precedence. An ally
// entering an existing war, a ceasefire ending and loading an old war are
// not new declarations.
export function declarationLetters({ before, world, game, events, letters = [], t, target = "" }) {
  if (!before || !game?.country || isSharedGame(game) || !events?.length) return [];
  const previous = new Set(rows(before.wars).map(war => war.id));
  const result = [];
  for (const war of rows(world.wars)) {
    if (!war.id || previous.has(war.id) || !publicRecord(war) || war.status !== "active" ||
        !same(war.sideA?.[0], game.country)) continue;
    const sender = target || war.sideB?.[0];
    if (!sender || !war.sideB?.some(name => same(name, sender)) || alreadySpoke(letters, sender)) continue;
    const event = events.find(e => war.sourceEventIds?.includes(e.id)) ??
      events.find(e => e.warId === war.id && e.date === war.startedDate);
    if (!event?.id || !war.startedDate || (event.date && event.date !== war.startedDate)) continue;
    const warned = rows(before.borderWatch).some(row => same(row.actor, game.country) && same(row.neighbor, sender) &&
      row.warned && (diffGameDays(row.warned, war.startedDate) ?? -1) >= 0 && diffGameDays(row.warned, war.startedDate) <= warningInterval);
    const called = rows(world.callsToArms).some(call => call.warId === war.id && same(call.defender, sender));
    const lines = [
      t(warned ? "We asked why your troops were gathering at our border. Your declaration of war has answered that question."
        : "We have received your declaration of war. We will defend our territory."),
      ...(called ? [t("We have asked our allies to honour their defence commitments.")] : []),
      t("What would it take for you to halt hostilities?"),
    ];
    const letter = countryLetter({ game, world, sender, id: "msg-declaration-" + event.id, event,
      date: war.startedDate, title: t("War declared"), text: lines.join(" ") });
    if (letter) result.push(letter);
  }
  return result;
}

// Keep a single direct public appeal from a major exposed partner.
// Other statements remain together in the bulletin and in the economy.
// Never offer peace, change terms or duplicate a country's turn letter.
export function protestLetters({ before, world, game, events, letters = [], t }) {
  if (!before || !game?.country || isSharedGame(game) || !events?.length) return [];
  const previous = new Set(rows(before.wars).map(war => war.id));
  const result = [];
  for (const entry of currentResponses(world)) {
    if (previous.has(entry.warId) || !same(entry.target, game.country)) continue;
    const event = events.find(e => e.id === responseId(entry.warId, entry.date) && publicRecord(e));
    if (!event || !world.wars.some(war => war.id === entry.warId && war.status === "active")) continue;
    const score = row => (world.countryStats?.[row.from]?.economy?.gdp ?? 0) * (row.percent ?? 0);
    const candidates = entry.decisions.filter(choice => choice.sector === "none" && choice.since === entry.date &&
      !alreadySpoke(letters, choice.from) && !alreadySpoke(result, choice.from));
    const choice = candidates.sort((a, b) => score(b) - score(a))[0];
    if (!choice) continue;
    const explanation = choice.reason === "investment" ? "Our joint investments are at risk." :
      choice.reason === "buyer" ? "Many of our exporters depend on your market." :
      "Our economy depends on supplies from your country.";
    const text = [t("We are deeply concerned by your decision to go to war."), t(explanation),
      t("We are keeping trade open for now. We urge you to stop the fighting and return to talks.")].join(" ");
    const letter = countryLetter({ game, world, sender: choice.from, id: "msg-appeal-" + event.id, event,
      date: entry.date, title: t("Calls for restraint"), text });
    if (letter) result.push(letter);
  }
  return result;
}

export function withDeclarationLetters(state, patch, events, t, target) {
  const { game, world: before, chats = [] } = state;
  const letters = declarationLetters({ before, game, world: patch.world, events, t, target });
  letters.push(...protestLetters({ before, game, world: patch.world, events, t, letters }));
  if (!letters.length) return patch;
  return { ...patch, chats: foldGeneratedChatsIntoStorage(chats, letters, { stampTime: game.gameDate }) };
}

const warningInterval = 60;
const excluded = (world, actor, neighbor) => {
  if (world.polityOverrides?.[neighbor]?.status === "dissolved") return true;
  if (rows(world.puppets).some(p => p.status === "active" && same(p.overlord, actor) && same(p.puppet, neighbor))) return true;
  // Include ceasefires. An army still standing on an agreed line is not
  // a new peacetime build-up, even if it is temporarily out of combat.
  return rows(world.wars).some(war => {
    if (war.status === "ended") return false;
    const countries = [...rows(war.sideA), ...rows(war.sideB)];
    return countries.some(n => same(n, actor)) && countries.some(n => same(n, neighbor));
  });
};

// Count arrivals across successive days, not standing garrisons. One
// private question per deployment, rearmed by withdrawal and a cooldown.
export function borderLetters({ world, game, presence, letters = [], t }) {
  const actor = game?.country;
  if (!actor || !presence || !same(actor, presence.actor) || isSharedGame(game) || !game.gameDate) return world;
  const date = game.gameDate;
  const kept = rows(world.borderWatch);
  const watch = kept.filter(row => row?.actor && !same(row.actor, actor));
  const previous = new Map(kept.filter(row => same(row?.actor, actor)).map(row => [key(row.neighbor), row]));
  const threshold = Math.min(9, Math.max(2, Math.ceil(presence.size / 50)));
  const contacts = new Map(rows(presence.contacts).map(c => [key(c.neighbor), c]));
  const candidates = [];
  for (const id of new Set([...contacts.keys(), ...previous.keys()])) {
    const prior = previous.get(id);
    const { neighbor, before, after, arrivals } = contacts.get(id) ??
      { neighbor: prior.neighbor, before: prior.count, after: 0, arrivals: 0 };
    if (!neighbor || same(actor, neighbor) || excluded(world, actor, neighbor)) continue;
    const age = prior?.warned ? diffGameDays(prior.warned, date) : null;
    const cooling = age != null && age >= 0 && age < warningInterval;
    const continuity = prior?.count === before;
    const change = Math.min(arrivals, Math.max(0, after - before));
    // Stock changes without physical arrivals reset the baseline. This
    // includes a changed border or troops placed directly by the editor.
    const accumulated = Math.min(after, Math.max(0, (continuity ? prior.increase : 0) +
      (after < before ? after - before : change)));
    const engaged = !!prior?.engaged && after > Math.max(0, prior.floor);
    const row = { actor, neighbor, count: after, increase: accumulated,
      ...(engaged && { engaged: true, floor: prior.floor }), ...(prior?.warned && (cooling || engaged) && { warned: prior.warned }) };
    if ((after && accumulated) || engaged || cooling) watch.push(row);
    if (!engaged && !cooling && accumulated >= threshold && !alreadySpoke(letters, neighbor)) candidates.push(row);
  }
  // Avoid a burst of simultaneous popups. Remaining real concentrations
  // can be noticed tomorrow, provided the troops are still there.
  const first = candidates.sort((a, b) => b.increase - a.increase || (a.neighbor < b.neighbor ? -1 : 1))[0];
  if (first) {
    const letter = countryLetter({ game, world, sender: first.neighbor, id: "msg-border-" + date + "-" + actor + "-" + first.neighbor,
      title: t("Troops at our border"),
      text: t("We have seen more of your divisions arriving at our border. Why are you concentrating troops there, and when will they leave?") });
    if (letter) {
      letters.push(letter);
      Object.assign(first, { warned: date, engaged: true, floor: first.count - first.increase });
    }
  }
  if (JSON.stringify(kept) === JSON.stringify(watch)) return world;
  return { ...world, borderWatch: watch };
}
