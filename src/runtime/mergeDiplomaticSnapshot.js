// The panel edits a local inbox while other writers can commit to the same
// conversation. Apply its changes to the current store, preserving the store's
// records on conflicts. A retry has no baseline, so only additions are safe.
import { chatActivityOrdinal } from "./chatInboxOrder.js";
import { eventsFromLegacyChat, normalizeChatEvents, projectChatThread } from "./chatThreads.js";

const list = value => Array.isArray(value) ? value : [];
const id = row => String(row?.id ?? "").trim();
const key = value => String(value ?? "").trim().toLowerCase();
const byId = rows => new Map(list(rows).filter(id).map(row => [id(row), row]));
const equal = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const localEdit = (field, disk, local, before) => before && Object.hasOwn(local, field)
  && !equal(local[field], before[field]) && equal(disk[field], before[field]);

const mergeMessages = (disk, local, before) => {
  const prior = byId(before?.messages);
  const edits = byId(local.messages);
  const saved = byId(disk.messages);
  const messages = [];
  for (const original of list(disk.messages)) {
    const old = prior.get(id(original));
    const next = edits.get(id(original));
    // Retry dismisses its own error bubble. Normal messages are append-only.
    if (original.role === "error" && old?.role === "error" && !next && Array.isArray(local.messages)) continue;
    if (old && next && localEdit("reactions", original, next, old)) {
      messages.push({ ...original, reactions: next.reactions });
    } else messages.push(original);
  }
  for (const message of list(local.messages)) {
    if (!id(message)) {
      // Old UI errors have no stable identity and cannot be replayed safely.
      if (message?.role === "error" && before && !list(before.messages).includes(message)) messages.push(message);
      continue;
    }
    if (saved.has(id(message)) || prior.has(id(message))) continue;
    messages.push(message);
    saved.set(id(message), message);
  }
  return messages;
};

const memberKey = member => key(member?.name ?? member?.code ?? member);
const includesMember = (rows, member) => list(rows).some(row => memberKey(row) === memberKey(member));

// An existing log is authoritative. Promote a plain thread to a log only when
// the panel added a poll, demand, group turn or other event. Replay events by
// id, then fold in letters delivered alongside the log, also by id. Do not
// collapse repeated words or synthesize a second vote from a projected poll.
const mergeLog = (disk, local, before, messages) => {
  const log = list(disk.events).length ? [...disk.events] : eventsFromLegacyChat(disk);
  const stored = byId(log);
  const prior = byId(before?.events);
  const updates = byId(local.events);
  const fresh = before || log.every(event => updates.has(id(event)));
  const pollIds = new Set(log.filter(event => event.kind === "poll_created").map(event => event.pollId));
  const demandIds = new Set(log.filter(event => event.kind === "demand_made").map(event => event.demandId));
  const answered = new Set(log.filter(event => event.kind === "demand_answered"
    && !prior.has(id(event)) && !updates.has(id(event))).map(event => event.demandId));
  const addLetters = rows => {
    const missing = list(rows).filter(row => id(row) && row.role !== "error" && !stored.has(id(row)));
    if (!missing.length) return;
    for (const event of eventsFromLegacyChat({ id: disk.id, messages: missing })) {
      if (event.kind === "chat_created" || stored.has(id(event))) continue;
      log.push(event);
      stored.set(id(event), event);
    }
  };
  addLetters(disk.messages);
  for (const [eventId, event] of updates) {
    if (stored.has(eventId) || prior.has(eventId) || event.kind === "chat_created") continue;
    if (event.kind === "title_changed" && (!fresh || (before && !equal(disk.title ?? "", before.title ?? "")))) continue;
    if (event.kind === "member_joined" || event.kind === "member_left") {
      const present = includesMember(disk.countries, event.member);
      if (!fresh || (before && present !== includesMember(before.countries, event.member))) continue;
    }
    if (event.kind === "poll_created") {
      if (pollIds.has(event.pollId)) continue;
      pollIds.add(event.pollId);
    }
    if (event.kind === "poll_vote_cast" && log.some(existing => existing.kind === event.kind
      && existing.pollId === event.pollId && key(event.by) === key(existing.by))) continue;
    if (event.kind === "demand_made") {
      if (demandIds.has(event.demandId)) continue;
      demandIds.add(event.demandId);
    }
    if (event.kind === "demand_answered" && answered.has(event.demandId)) continue;
    log.push(event);
    stored.set(eventId, event);
  }
  addLetters(messages);
  const events = normalizeChatEvents(log);
  const projected = projectChatThread(events);
  return {
    events,
    messages: projected.messages,
    countries: projected.countries.length ? projected.countries : disk.countries,
    title: projected.title || disk.title,
    polls: projected.polls,
    demands: projected.demands,
  };
};

const mergeThread = (disk, local, before) => {
  if (disk.status === "closed" || key(disk.player) !== key(local.player)) return disk;
  const merged = { ...disk };
  if (local.status === "closed" && (!before || before.status !== "closed")) merged.status = "closed";
  const messages = mergeMessages(disk, local, before);
  if (list(disk.events).length || list(local.events).length) {
    const savedIds = byId(disk.events);
    if (equal(messages, disk.messages) && list(local.events).every(event => savedIds.has(id(event)))) {
      return merged.status === disk.status ? disk : merged;
    }
    Object.assign(merged, mergeLog(disk, local, before, messages));
  } else {
    merged.messages = messages;
    for (const field of ["title", "countries", "polls", "demands"]) {
      if (localEdit(field, disk, local, before)) merged[field] = local[field];
    }
  }
  return merged;
};

export const mergeDiplomaticSnapshot = (current, snapshot, previous) => {
  const stored = byId(current);
  const prior = byId(previous);
  const edits = byId(snapshot);
  const promoted = [];
  let latest = list(current).reduce((max, row) => Math.max(max, chatActivityOrdinal(row)), 0);
  for (const [chatId, local] of edits) {
    const before = prior.get(chatId);
    if (equal(local, before)) continue;
    const disk = stored.get(chatId);
    if (!disk && before) continue;
    const updated = disk ? mergeThread(disk, local, before) : local;
    if (!disk || list(updated.messages).length > list(disk.messages).length) {
      promoted.push(updated);
      stored.delete(chatId);
    } else stored.set(chatId, updated);
  }
  // The panel lists the latest activity first. Allocate fresh ordinals above
  // unrelated background traffic and never promote an already applied retry.
  for (let i = promoted.length - 1; i >= 0; i--) {
    latest = Math.max(latest + 1, chatActivityOrdinal(promoted[i]));
    promoted[i] = { ...promoted[i], activityOrdinal: latest };
  }
  return [...promoted, ...stored.values()];
};
