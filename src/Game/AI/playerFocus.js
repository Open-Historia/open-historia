/*! Open Historia — Player focus: how much of a jump belongs to the player © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/Game/AI/playerFocus.test.js
//
// A player chooses how much of each jump is about their own country: World
// first, Balanced, Focused or Spotlight. Each level is a minimum share of Player
// events, the mirror of the world share a scenario author sets for World events
// (worldDirection.js). When the two ask for more than the whole jump, the
// player's focus wins and the world keeps what is left (docs/adr/0003).
//
// The minimum only counts what the player actually has going on. A quiet
// stretch lowers it rather than inventing Player events, and the World fills
// the jump up to its usual event count, never beyond it.
//
// Import-free: the rules on plain data, tested under bare node. gameplay.js
// gathers the data and wires the answers in.

const asText = (value) => String(value ?? "").trim();

export const PLAYER_FOCUS_LEVELS = Object.freeze([
  Object.freeze({ key: "world-first", label: "World first", share: 25, contextShare: 1 }),
  Object.freeze({ key: "balanced", label: "Balanced", share: 40, contextShare: 1 }),
  Object.freeze({ key: "focused", label: "Focused", share: 60, contextShare: 0.6 }),
  Object.freeze({ key: "spotlight", label: "Spotlight", share: 75, contextShare: 0.4 }),
]);

export const PLAYER_FOCUS_DEFAULT = "balanced";

const levelOf = (focus) => PLAYER_FOCUS_LEVELS.find((level) => level.key === normalizePlayerFocus(focus));

export const normalizePlayerFocus = (value) => {
  const key = asText(value).toLowerCase().replace(/[\s_]+/g, "-");
  return PLAYER_FOCUS_LEVELS.some((level) => level.key === key) ? key : PLAYER_FOCUS_DEFAULT;
};

// --- Player events ---
//
// Anything involving the player's polity: what it does, what is done to it or
// said about it, and what happens inside its territory, so riots in Lahore are
// the British Empire's even when the event never names it. The simulator says
// which by marking the event playerRelated (the directive below tells it to),
// and the mark is all that is counted. The player's names and the names of the
// places it holds used to be looked for in the event's words too: a game told
// in Chinese has no spaces to find a name between, a name in another case or
// language ("Россия", "России") was another word, and "Georgia" the US state
// read as the country. The same period counted differently in every language.
export const isPlayerEvent = (event) => event?.playerRelated === true;

// A name or a title, case, accents and spacing aside, for the exact comparisons
// below (whose Project, whose war, which order was given already); never for
// finding a name in prose.
const fold = (value) => ` ${asText(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;

// --- What the player has going on ---
//
// Everything a jump could write a Player event about, for its window:
//   order       a queued order                         — must be answered
//   milestone   a checkpoint of one of the player's Projects the engine
//               reaches in the window (projectEngine.js, the period's
//               forecast) — must be told
//   target      one of the player's Projects the engine completes, sets up or
//               stalls in the window — must be told
//   storyline   an unresolved Storyline the player is part of
//   war         a war the player is in
//   relation    a relation with the player that moved recently
//   chat        a thread with the player carrying recent diplomatic memory
//   consequence one of the player's own recent events, so it can be followed through
// `required` marks what the jump must give an outcome; the rest is what the
// player's share may be drawn from. Only the player's own Board entries count.
const RECENT_DAYS = 60;
const CHAT_MEMORY_DAYS = 90;
const MAX_CONSEQUENCES = 3;
// What the engine decided for a Project this period that the jump must tell.
const TOLD_OUTCOMES = new Set(["milestone", "complete", "established", "stall"]);

const asArray = (value) => (Array.isArray(value) ? value : []);
const nameKey = (value) => fold(value).trim();

// A date as a count of days: proleptic Gregorian, negative years included.
export const dayNumber = (iso) => {
  const match = /^(-?)(\d{1,4})-(\d{2})-(\d{2})/.exec(asText(iso));
  if (!match) return null;
  const date = new Date(0);
  date.setUTCFullYear(Number(match[2]) * (match[1] ? -1 : 1), Number(match[3]) - 1, Number(match[4]));
  const value = Math.round(date.getTime() / 86400000);
  return Number.isFinite(value) ? value : null;
};

const isPlayersEntry = (project, playerKeys) => {
  const owner = nameKey(project?.ownerCode);
  return !owner || playerKeys.has(owner);
};

export const collectPlayerMaterial = ({
  playerNames = [],
  isPlayerEvent: playersEvent = isPlayerEvent,
  originDate = "",
  targetDate = "",
  actions = [],
  projects = [],
  // The period's outcomes, as the engine forecast them (projectEngine.js
  // tickProjects): what happens to the Projects is decided, and the jump tells it.
  projectOutcomes = [],
  storylines = [],
  wars = [],
  relations = [],
  chats = [],
  recentEvents = [],
  // What the player's own troops do in the period, as the forces engine fought it before the story was asked
  // (forcesNews.js playerForcesNews): no order of the turn, but the player's own doing all the same, and what
  // the world answers (the owner, 2026-11-27: an invasion of Mexico nobody reacted to).
  forces = [],
} = {}) => {
  const playerKeys = new Set(asArray(playerNames).map(nameKey).filter(Boolean));
  const isPlayer = (name) => playerKeys.has(nameKey(name));
  const origin = dayNumber(originDate);
  const end = dayNumber(targetDate) ?? origin;
  const within = (iso, from, to) => {
    const day = dayNumber(iso);
    return day !== null && (from === null || day >= from) && (to === null || day <= to);
  };
  const recentFrom = origin === null ? null : origin - RECENT_DAYS;
  const items = [];

  for (const action of asArray(actions)) {
    if (asText(action?.status) !== "planned") continue;
    // In a shared game every order names the polity that gave it (ownerCode).
    const owner = asText(action.ownerCode);
    const label = asText(action.text || action.rawInput);
    items.push({ kind: "order", id: asText(action.id), label: owner ? `(${owner}) ${label}` : label, overdue: action.overdue === true, required: true });
  }

  for (const outcome of asArray(projectOutcomes)) {
    if (!TOLD_OUTCOMES.has(asText(outcome?.type))) continue;
    const project = asArray(projects).find((entry) => asText(entry?.name) === asText(outcome.project));
    if (!project || !isPlayersEntry(project, playerKeys)) continue;
    const name = asText(project.name);
    const date = asText(outcome.date);
    const label = outcome.type === "milestone"
      ? `${name}: reaches "${asText(outcome.milestone)}" on ${date}`
      : outcome.type === "complete" ? `${name}: completed on ${date}`
        : outcome.type === "established" ? `${name}: set up and running from ${date}`
          : `${name}: stalls for want of funds on ${date}`;
    items.push({
      kind: outcome.type === "milestone" ? "milestone" : "target",
      id: `${asText(project.id)}:${outcome.type}:${asText(outcome.milestone)}`,
      projectId: asText(project.id),
      projectName: name,
      label,
      date,
      required: true,
    });
  }

  // (First of what is going on: it is the player's own doing, in this very period.)
  // Named in a few words: [Forces] tells each in full.
  for (const [index, item] of asArray(forces).entries()) {
    if (!isPlayer(item?.by) || !asText(item?.brief)) continue;
    items.push({ kind: "forces", id: `forces:${index}`, label: asText(item.brief), date: asText(item.date), required: false });
  }

  for (const storyline of asArray(storylines)) {
    if (asText(storyline?.status) === "resolved" || !asArray(storyline?.participants).some(isPlayer)) continue;
    items.push({ kind: "storyline", id: asText(storyline.id), label: asText(storyline.title), required: false });
  }

  for (const war of asArray(wars)) {
    if (asText(war?.status) === "ended" || ![...asArray(war?.sideA), ...asArray(war?.sideB)].some(isPlayer)) continue;
    items.push({ kind: "war", id: asText(war.id), label: asText(war.title), required: false });
  }

  for (const relation of asArray(relations)) {
    const other = isPlayer(relation?.a) ? relation?.b : isPlayer(relation?.b) ? relation?.a : "";
    if (!asText(other) || !within(relation.lastUpdatedDate, recentFrom, end)) continue;
    items.push({ kind: "relation", id: asText(relation.id) || asText(other), label: `Relations with ${asText(other)}: ${asText(relation.status)}`, required: false });
  }

  const chatFrom = origin === null ? null : origin - CHAT_MEMORY_DAYS;
  for (const chat of asArray(chats)) {
    if (!asArray(chat?.countries).some((country) => isPlayer(typeof country === "string" ? country : country?.name ?? country?.code))) continue;
    const remembered = asArray(chat.messages).some((message) => asText(message?.memorySummary) && within(message.time, chatFrom, end));
    if (remembered) items.push({ kind: "chat", id: asText(chat.id), label: asText(chat.title), required: false });
  }

  const consequences = asArray(recentEvents)
    .filter((event) => within(event?.date, recentFrom, origin) && playersEvent(event))
    .slice(-MAX_CONSEQUENCES);
  for (const event of consequences) {
    items.push({ kind: "consequence", id: asText(event.id), label: asText(event.title), date: asText(event.date), required: false });
  }

  return items;
};

// The two minimums a jump is held to, in percent.
export const combinedShares = ({ focus, worldShare = 0 } = {}) => {
  const player = levelOf(focus).share;
  const world = Math.max(0, Math.min(Number(worldShare) || 0, 100 - player));
  return { player, world };
};

// Below this many events a share is not a meaningful thing to ask for — the
// same threshold the world share uses (worldDirection.js).
export const PLAYER_FOCUS_MIN_EVENTS = 3;

// null when the minimum is met or does not apply; otherwise what to tell the
// simulator at the top of its next turn. Never a reason to ask again.
export const playerFocusShortfall = (events, { focus, isPlayerEvent: playersEvent = isPlayerEvent, material = [], playerName = "" } = {}) => {
  const list = asArray(events);
  if (list.length < PLAYER_FOCUS_MIN_EVENTS) return null;
  const level = levelOf(focus);
  const needed = Math.min(Math.ceil((list.length * level.share) / 100), asArray(material).length);
  const have = list.filter((event) => playersEvent(event)).length;
  if (have >= needed) return null;
  const player = asText(playerName) || "the player's polity";
  return {
    needed,
    have,
    text: `${have} of your ${list.length} events ${have === 1 ? "was" : "were"} marked playerRelated; the player's focus (${level.label}) asks for at least ${needed} while ${player} has this much going on. `
      + `Give ${player}'s orders, Projects, wars, Storylines and recent events their consequences before reaching for distant news, and mark each such event playerRelated.`,
  };
};

// --- After the jump: orders ---
//
// A queued order is resolved only by an event that says so in its actionIds.
// One the jump left unanswered stays queued, marked overdue, and the next jump
// is told to answer it first. Resolving the whole queue whenever a jump ran is
// how orders used to disappear with nothing to show for them.
// A queued entry no event could ever cite is settled by the engine instead: a
// Deploy request, which the unit engine accepts, and a chat request, which is
// answered by the conversation opening. Only an ordinary order needs an event.
//
// Never by an event's words. An event that shared most of an order's longer
// words used to be given its id (citeNarratedOrders, gone 2026-11-13): in
// English it closed whichever order shared the most words, the wrong one among
// orders about the same treaty or the same fleet, and in Chinese, Japanese or
// any inflected language it never matched at all. An order told without its id
// is carried over as overdue, and the next skip is told to answer it by id.
export const actionNeedsEvent = (action) => asText(action?.kind) !== "chat" && !action?.unitRevert;

export const settleOrders = (actions, events, { round } = {}) => {
  // A citation still proves which order the event was about; it does not
  // prove that a refused political consequence happened. Keep such orders
  // queued. A separately reviewed fiscal outcome is settled by its own native
  // transaction; never leave its paid Action queued for a second payment.
  const cited = asArray(events);
  const fiscalActions = new Set(asArray(actions).filter(action=>action?.fiscalIntent!==undefined).map(action=>asText(action.id)));
  const fiscal = new Set(cited.filter(event=>fiscalActions.has(asText(event?.fiscalOutcome?.actionId)) && event?.fiscalOutcome?.actionId &&
    asArray(event.impacts?.actionIds).includes(event.fiscalOutcome.actionId))
    .map(event=>asText(event.fiscalOutcome.actionId)));
  const answered = new Set(cited.flatMap(event=>asArray(event?.impacts?.actionIds)
    .map(asText).filter(id=>id&&(event?.politicalOutcomeIncomplete!==true||fiscal.has(id)))));
  // The round an order was carried out in, so the advisor can tell an order it
  // just gave from one it gave months ago (repeatedOrder below).
  const stamp = Number.isInteger(round) ? { resolvedRound: round } : {};
  return asArray(actions).map((action) => {
    if (asText(action?.status) !== "planned") return action;
    if (!actionNeedsEvent(action)) {
      const { overdue: _overdue, ...rest } = action;
      return { ...rest, status: "resolved", ...stamp };
    }
    if (answered.has(asText(action.id))) {
      const { overdue: _overdue, ...rest } = action;
      return { ...rest, status: "resolved", ...stamp };
    }
    return action.overdue === true ? action : { ...action, overdue: true };
  });
};

export const isRecentlySettled = (action, round) => asText(action?.status) === "resolved"
  && Number.isInteger(action?.resolvedRound) && Number.isInteger(round)
  && action.resolvedRound >= round - 1;

// The order already given under this title: one still queued, or one carried
// out in the last two skips. The advisor re-queued orders word for word when the
// player only asked how things stood; a second copy is not a second order. An
// order settled before rounds were recorded cannot be dated, so it never blocks.
// The whole title, compared exactly (case, accents and spacing aside), never a
// share of its words: a new entry carries no id of the order it repeats (one
// that names an existing id is an edit of that order, advisorBlocks.js).
export const repeatedOrder = (actions, title, { round } = {}) => {
  const wanted = fold(title).replace(/\s+/g, " ").trim();
  if (!wanted) return null;
  return asArray(actions).find((action) =>
    fold(action?.title).replace(/\s+/g, " ").trim() === wanted
    && (asText(action?.status) === "planned" || isRecentlySettled(action, round))) || null;
};

// --- The filler filter ---
//
// An event that answers one of the player's orders (its actionIds), or that
// tells of a Project the engine moves this period (one of its
// board ops addresses that Project, by its id or by the board's own name for
// it, as the board's ops find an entry: projects.js opTargetsEntry), is exactly
// what the player asked the jump for. The filler filter may not remove it,
// however routine it reads; the rest of the player's events are judged as
// usual. A Project's name found in the event's words used to spare it too,
// which a telling in another language or another case of the name never did.
// `boardOpsOf(event)`: the board ops an event carried. A folded skip has lifted
// them off its events by the time the filter runs (gameplay.js
// foldedTurnReview), so the caller looks them up; by default, the event's own.
export const createSpareTest = (material, { boardOpsOf = (event) => asArray(event?.impacts?.projectOps) } = {}) => {
  const due = asArray(material).filter((item) => item?.required && asText(item.projectId));
  const dueIds = new Set(due.map((item) => asText(item.projectId)));
  const dueNames = new Set(due.map((item) => asText(item.projectName).toLowerCase()).filter(Boolean));
  const movesDueProject = (op) => dueIds.has(asText(op?.projectId || op?.id))
    || dueNames.has(asText(op?.name).toLowerCase());
  return (event) => {
    if (asArray(event?.impacts?.actionIds).length) return true;
    if (!dueIds.size) return false;
    return asArray(boardOpsOf(event)).some(movesDueProject);
  };
};

// --- The jump's context ---
//
// How much of the other powers' part of the jump context survives: all of it
// at World first and Balanced, about 60% at Focused, about 40% at Spotlight.
// Items arrive ranked, most pressing first, so the world keeps its strongest
// lanes and evidence and loses the weakest; everything about the player stays,
// and at least one world item always does.
export const trimWorldForFocus = (items, { focus, isPlayerItem = () => false } = {}) => {
  const list = asArray(items);
  const worldCount = list.filter((item) => !isPlayerItem(item)).length;
  const keep = Math.max(1, Math.ceil(worldCount * levelOf(focus).contextShare));
  let kept = 0;
  return list.filter((item) => {
    if (isPlayerItem(item)) return true;
    kept += 1;
    return kept <= keep;
  });
};

// --- What the simulator is told ---
//
// Appended by code after the scenario's own guidance, beside the world
// direction block, so an author's edits cannot remove it. It names the level
// and its minimum, lists what the jump must answer (overdue orders first, each
// with the id its event cites in actionIds), and what the player's share may be
// drawn from. A quiet stretch asks for no share at all.
const MATERIAL_HEADINGS = {
  storyline: "Storylines",
  war: "Wars",
  relation: "Relations",
  chat: "Diplomatic threads",
  forces: "What its own troops do this period, which the world answers (told under [Forces])",
  consequence: "Recent events to follow through",
};

// `ordersAbove`: the prompt lists the orders with their ids and words already
// (a time skip's [This Round], promptContext.js buildActionHistoryText ids), so
// they are named here by id alone.
export const buildPlayerFocusDirective = ({ focus, worldShare = 0, material = [], playerName = "", ordersAbove = false } = {}) => {
  const level = levelOf(focus);
  const player = asText(playerName) || "the player's polity";
  const items = asArray(material);
  const heading = `[Player Focus — ${level.label}, chosen by the player]`;
  if (!items.length) {
    return `${heading}\n${player} has nothing in particular going on this period: no orders, no dates due, no open threads. Let the world fill the period, within its usual number of events; do not invent business for ${player}.`;
  }
  const { player: playerShare } = combinedShares({ focus, worldShare });
  const orders = items.filter((item) => item.kind === "order").sort((a, b) => Number(b.overdue === true) - Number(a.overdue === true));
  const due = items.filter((item) => item.required && item.kind !== "order");
  const optional = items.filter((item) => !item.required);
  const lines = [
    heading,
    `At least ${playerShare}% of this period's events should be Player events — anything ${player} does, anything done to or said about ${player}, and anything that happens inside ${player}'s territory — but never more than the ${items.length} thing${items.length === 1 ? "" : "s"} listed below gives reason for. `
      + `Mark every Player event playerRelated: that mark is what the engine counts. `
      + `The share is a minimum only as far as the items below allow, not a quota to fill: never invent business for ${player} to reach it, and when these run out the world fills the period within its usual number of events.`,
  ];
  if (orders.length) {
    lines.push("", `ORDERS${ordersAbove ? " (their words are under [This Round] above, by the same ids)" : ""} — every one gets an outcome this period (success, partial success, delay or failure), in an event that lists its id in actionIds. One event may answer several orders when they are genuinely the same thing.`);
    for (const order of orders) lines.push(`- [${order.id}]${ordersAbove ? "" : ` ${order.label}`}${order.overdue ? " (OVERDUE: carried over unanswered from the last period; answer it first)" : ""}`);
  }
  if (due.length) {
    lines.push("", `DECIDED THIS PERIOD — what the engine has already worked out for ${player}'s Projects: tell each in an event on its date that names the Project exactly. It happens as listed; never say otherwise.`);
    for (const item of due) lines.push(`- ${item.label}`);
  }
  const grouped = new Map();
  for (const item of optional) grouped.set(item.kind, [...(grouped.get(item.kind) ?? []), item]);
  if (grouped.size) {
    lines.push("", `ALSO GOING ON — draw ${player}'s share from these, following through on what earlier events set in motion.`);
    for (const [kind, group] of grouped) lines.push(`${MATERIAL_HEADINGS[kind] ?? kind}: ${group.map((item) => item.label).join("; ")}`);
  }
  return lines.join("\n");
};
