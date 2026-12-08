// Native selection and viewer boundary for unsolicited diplomatic requests.
import { audienceSeesChat, polityMatches, viewerAudience } from "./audience.js";
import { rankRelevantPolities } from "./idlePoliticalDiplomacyContext.js";
import { eventsFromLegacyChat, threadAsSeenBy } from "../../runtime/chatThreads.js";
import { projectWorld, projectEvents, eventsHiddenFrom } from "../../multiplayer/host/projection.js";

const list = (value) => Array.isArray(value) ? value : [];
const clean = (value) => String(value ?? "").trim();
const fold = (value) => clean(value).toLowerCase();
const name = (entry) => clean(entry?.name || entry?.code || entry);
const canReadEvent = (event, actor) => event?.audience == null
  || (Array.isArray(event.audience) && (!event.audience.length || event.audience.some(entry => polityMatches(entry, actor))));

// Pick from known governments, favoring recent dealings/events without giving
// an AI the contents of another government's correspondence to choose a sender.
export const chooseIdleDiplomacyActor = (bundle, { candidates = [], people = [bundle?.game?.country], event = null, random = Math.random } = {}) => {
  const human = new Set(list(people).map(fold));
  const overrides = Object.values(bundle?.world?.polityOverrides || {});
  const names = [...new Set(list(candidates).map(name).filter(Boolean))]
    .filter(actor => !human.has(fold(actor)) && !overrides.some(row => fold(row?.status) === "dissolved" && polityMatches(row, actor)))
    .filter(actor => !event || canReadEvent(event, actor));
  const profiled = new Set(Object.keys(bundle?.world?.politicalActors?.byPolity || {}).map(fold));
  const profiledNames = names.filter(actor => profiled.has(fold(actor)));
  const eligible = profiledNames.length ? profiledNames : names;
  if (!eligible.length) return "";
  const ordered = rankRelevantPolities(bundle, { event, candidates: eligible }).map(row => row.name);
  const recent = ordered.map(actor => eligible.find(candidate => fold(candidate) === fold(actor))).filter(Boolean).slice(0, 20);
  if (event) return recent[0] || eligible[0]; // stable across an event's transport retry
  const roll = Math.max(0, Math.min(0.999999999, Number(random()) || 0));
  if (recent.length && roll < 0.8) return recent[Math.floor(roll / 0.8 * recent.length)];
  return eligible[Math.floor((recent.length ? (roll - 0.8) / 0.2 : roll) * eligible.length)];
};

// Thread membership alone does not grant access to older lines said before
// joining. Never carry derived memory summaries, catch-up text or drafts
// through the boundary: those do not have the source line's visibility proof.
export const idleActorChats = (chats, actor, player) => {
  if (!clean(actor)) return [];
  const audience = viewerAudience([actor]);
  return list(chats).filter(chat => audienceSeesChat(audience, chat, { player }))
    .map(chat => {
      const log = list(chat.events).length ? chat.events : eventsFromLegacyChat(chat);
      const seen = threadAsSeenBy(log, actor);
      const messages = list(seen.messages)
        .filter(row => ["user", "leader"].includes(row.role) && clean(row.text))
        .map(row => ({ id: row.id, role: row.role, speaker: row.speaker, code: row.code, text: row.text, time: row.time }));
      return {
        id: chat.id, countries: seen.countries, status: chat.status,
        ...(chat.player ? { player: chat.player } : {}), messages,
      };
    });
};

// Reuse the host's fail-closed viewer projection. Never spread the narrator's
// bundle into the result: orders, adviser files, folded history and unknown
// fields cannot be exposed by a frozen template or a lookup on this request.
export const buildIdleActorBundle = (bundle, actor, { chats = bundle?.chats } = {}) => {
  if (!clean(actor) || fold(actor) === fold(bundle?.game?.country)) throw new TypeError("Idle diplomacy requires an independent selected government");
  const host = clean(bundle.game.country);
  const game = Object.fromEntries(["country", "gameDate", "startDate", "round", "language", "difficulty", "humanCountries"].filter(key => bundle.game[key] !== undefined).map(key => [key, bundle.game[key]]));
  const allowedEvents = list(bundle.events).filter(event => canReadEvent(event, actor));
  const units = new Map(list(bundle.world?.units).map(unit => [clean(unit.id), clean(unit.ownerCode)]));
  const hiddenEventIds = eventsHiddenFrom(bundle.events, [actor]);
  for (const event of list(bundle.events)) if (!canReadEvent(event, actor) && event?.id) hiddenEventIds.add(clean(event.id));
  const world = projectWorld(bundle.world, actor, { host, readers: [actor], hiddenEventIds, actions: list(bundle.actions), date: game.gameDate });
  const events = projectEvents(allowedEvents, actor, { host, readers: [actor], unitOwner: id => units.get(clean(id)) || "" });
  return { game, world, events, chats: idleActorChats(chats, actor, host), actions: [], advisor: [], intercepts: {} };
};

export const idleActorMatches = (actor, chat, resolved) => Boolean(clean(actor))
  && list(chat?.countries).length === 1 && list(resolved).length === 1
  && polityMatches(resolved[0], actor)
  && fold(chat?.speaker || name(resolved[0])) === fold(actor);
