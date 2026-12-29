/*! Open Historia — where a note the game writes lands among the player's chats © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every message the game itself puts into a diplomatic thread passes through
// foldGeneratedChatsIntoStorage — the notes a jump generates, the idle pulse,
// an Event Editor reaction, and the advisor's own "send this to <country>".
// Moved out of gameplay.js so node tests can drive it.

import { logDebugEvent } from "../../runtime/debugLog.js";
import { nextChatActivityOrdinal } from "../../runtime/chatInboxOrder.js";
import { isChatReplyRequest } from "../../runtime/chatThreads.js";

const clean = (value) => String(value ?? "").trim();
const asArray = (value) => (Array.isArray(value) ? value : []);

const participantNameKey = (value) => clean(value)
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/\s+/g, " ");

// Case/diacritic-insensitive identity for a chat's participant SET (order-blind:
// "France, Spain" and "Spain, France" are the same conversation). Drives the
// dedup below: a country picking up an old thread must land back in that thread,
// not beside it in a freshly forked one.
export const chatParticipantKey = (countries) =>
  asArray(countries)
    .map((country) => participantNameKey(country?.name))
    .filter(Boolean)
    .sort()
    .join("|");

export const isLifecycleNegotiationChat = (chat) => Boolean(
  chat?.lifecycleInstitutionId && asArray(chat?.lifecycleCaseIds).length,
);

// The fold records every note in a detailed log, with WHICH thread it landed
// in: "it opened a second thread with France instead of answering in the one I
// had" is invisible without that.
export const logGeneratedChat = (built, outcome) => {
  const participants = (built?.countries ?? [])
    .map((country) => country?.name || country?.code || "")
    .filter(Boolean)
    .join(", ") || "(no participants)";
  logDebugEvent("diplomacy",
    `Generated note ${outcome} — ${participants}: "${built?.title || "(untitled)"}" (source: ${built?.source || "unknown"}).`,
    (built?.messages ?? []).map((msg) => `${msg?.speaker || msg?.role || "?"}: ${msg?.text ?? ""}`),
    { verbose: true });
};

// A lifecycle negotiation (an institution's invitation, application or
// discipline case) is its own channel, tied to its case. It never takes an
// ordinary note, and it never becomes one: it joins only an open negotiation
// for the same institution that already holds one of its cases, bringing its
// other cases with it, or opens its own. An invitation from Germany used to be
// appended to the player's ordinary Germany thread, and the open case was left
// with no channel.
// Sharing a case is the lifecycle code's own test for the same channel
// (institutionLifecycleCore.js): one institution can hold several negotiations
// at once, such as a hearing for each of two applicants, and each keeps its own
// participants and title.
// The lifecycle code may hand back a negotiation it already had (an accession
// hearing reopened on a new case) as the SAME chat, old messages included: that
// one replaces its stored copy rather than joining another.
const sameOwner = (left,right) => participantNameKey(left?.player)===participantNameKey(right?.player);
const sameNegotiation = (chat, built) => {
  if (!sameOwner(chat,built)) return false;
  if (chat?.status === "closed" || !isLifecycleNegotiationChat(chat)) return false;
  if (clean(chat.lifecycleInstitutionId) !== clean(built.lifecycleInstitutionId)) return false;
  const cases = new Set(asArray(chat.lifecycleCaseIds).map(clean).filter(Boolean));
  return asArray(built.lifecycleCaseIds).some((id) => cases.has(clean(id)));
};

// A thread's messages with the incoming ones after them, less any that says
// again, word for word, what the same speaker said directly before it. A skip
// can carry one letter twice (an event's createdChats and the skip's own
// outreach, or two events opening the same chat), and both copies landed in the
// one thread: the same condemnation shown twice in a row (the owner, 2026-11-04).
const sameLineKey = (msg) => `${participantNameKey(msg?.speaker)}\u001f${clean(msg?.text).replace(/\s+/g, " ")}`;
const appendMessages = (messages, incoming) => {
  const out = [...asArray(messages)];
  for (const msg of asArray(incoming)) {
    const previous = out[out.length - 1];
    // Two outgoing letters can say the same thing. Their pending replies
    // belong to the individual message ids. Replaying a write keeps one copy.
    if (isChatReplyRequest(msg) && clean(msg.id)) {
      if (!out.some(line => clean(line?.id) === clean(msg.id))) out.push(msg);
      continue;
    }
    // The first copy stays: the skip folds its own outreach first, so a peace
    // offer's letter keeps the message id the offer is shown on.
    // A later offer may use the same wording. Its new id carries new
    // buttons, so keep it even if the earlier offer went unanswered.
    const newOffer = clean(msg?.id).startsWith("msg-peace-") && msg.id !== previous?.id;
    if (!newOffer && previous && clean(msg?.text) && sameLineKey(previous) === sameLineKey(msg)) continue;
    out.push(msg);
  }
  return out;
};

const messageKey = (msg) =>[msg?.role, msg?.speaker, msg?.text, msg?.time].map(clean).join("\u001f");

// The negotiation with the incoming one's cases added and its messages after its
// own, less any it already holds.
const withCases = (chat, built, messages) => {
  const held = new Set(asArray(chat.messages).map(messageKey));
  return {
    ...chat,
    lifecycleCaseIds: [...new Set([...asArray(chat.lifecycleCaseIds), ...asArray(built.lifecycleCaseIds)])],
    messages: [...asArray(chat.messages), ...messages.filter((msg) => !held.has(messageKey(msg)))],
  };
};

// Route freshly-generated chats into whichever existing OPEN thread already has
// the same participants (appending their messages there) instead of always
// forking a new one. `built` may itself contain chats that duplicate each other
// (two events in the same turn both reaching out to France), so a match against
// an entry already folded in THIS pass counts too, not just against `storageChats`.
// Every message gets stamped with `stampTime` when it has none of its own —
// including a brand-new chat's own opener: the UI groups and sorts chats by
// their messages' own `time`, so an unstamped opener left the whole chat
// looking dateless.
//
// (A note that "echoed" a line of its thread used to be dropped: its words
// inside a line's, or a line's inside its, case and punctuation aside. That
// dropped real notes that quoted what they answered, and its floor of twelve
// characters, a few words in English, let most lines in Chinese or Japanese
// through unread. What caused the echoes was a prompt that did not say who
// wrote each line, and every line the model is shown now names its speaker:
// runtime/idleConversationContext.js.)
export const foldGeneratedChatsIntoStorage = (storageChats, builtChats, { stampTime = "" } = {}) => {
  let chats = [...storageChats];
  const created = [];
  let nextOrdinal = nextChatActivityOrdinal(storageChats);
  const touchExisting = (index, updated) => {
    const previous = chats[index];
    const gainedMessages = asArray(updated.messages).length > asArray(previous.messages).length;
    const gainedCases = asArray(updated.lifecycleCaseIds).length > asArray(previous.lifecycleCaseIds).length;
    if (!gainedMessages && !gainedCases) {
      chats = chats.map((chat, at) => at === index ? updated : chat);
      return;
    }
    const touched = { ...updated, activityOrdinal: nextOrdinal++ };
    // Source order doubles as a legacy fallback; keep it consistent with the
    // durable ordinal for clients that have not upgraded their inbox UI.
    chats = [touched, ...chats.filter((_, at) => at !== index)];
  };
  const stamp = (messages) => (stampTime
    ? messages.map((msg) => (msg.time ? msg : { ...msg, time: stampTime }))
    : messages);

  for (const built of builtChats) {
    if (isLifecycleNegotiationChat(built)) {
      const sameIdIdx = clean(built.id) ? chats.findIndex((chat) => clean(chat?.id) === clean(built.id)) : -1;
      if (sameIdIdx !== -1) {
        if (!sameOwner(chats[sameIdIdx],built)) throw new Error("Diplomacy: lifecycle thread identity belongs to another government");
        logGeneratedChat(built, "updated its negotiation");
        touchExisting(sameIdIdx, withCases(
          { ...chats[sameIdIdx], ...built, messages: chats[sameIdIdx].messages },
          chats[sameIdIdx],
          stamp(asArray(built.messages)),
        ));
        continue;
      }
      const storedIdx = chats.findIndex((chat) => sameNegotiation(chat, built));
      if (storedIdx !== -1) {
        logGeneratedChat(built, "joined the open negotiation that holds its case");
        touchExisting(storedIdx, withCases(chats[storedIdx], built, stamp(asArray(built.messages))));
        continue;
      }
      const createdIdx = created.findIndex((chat) => sameNegotiation(chat, built));
      if (createdIdx !== -1) {
        logGeneratedChat(built, "merged into another negotiation from the same turn");
        created[createdIdx] = { ...withCases(created[createdIdx], built, stamp(built.messages)), activityOrdinal: nextOrdinal++ };
        continue;
      }
      logGeneratedChat(built, "opened a negotiation of its own");
      created.push({ ...built, messages: stamp(built.messages), activityOrdinal: nextOrdinal++ });
      continue;
    }
    // A shared game's thread is one person's (chat.player, blank for the
    // host's): the same governments writing to another person is another thread.
    const key = chatParticipantKey(built.countries);
    const owner = clean(built.player).toLowerCase();
    const existingIdx = key ? chats.findIndex((chat) =>
      chat.status !== "closed"
      && !isLifecycleNegotiationChat(chat)
      && clean(chat.player).toLowerCase() === owner
      && chatParticipantKey(chat.countries) === key) : -1;
    if (existingIdx !== -1) {
      logGeneratedChat(built, "appended to an existing thread");
      touchExisting(existingIdx, {
        ...chats[existingIdx],
        messages: appendMessages(chats[existingIdx].messages, stamp(built.messages)),
      });
      continue;
    }
    const createdIdx = key ? created.findIndex((chat) =>
      !isLifecycleNegotiationChat(chat)
      && clean(chat.player).toLowerCase() === owner
      && chatParticipantKey(chat.countries) === key) : -1;
    if (createdIdx !== -1) {
      logGeneratedChat(built, "merged into another note from the same turn");
      const appended = appendMessages(created[createdIdx].messages, stamp(built.messages));
      if (appended.length > asArray(created[createdIdx].messages).length) {
        created[createdIdx] = { ...created[createdIdx], messages: appended, activityOrdinal: nextOrdinal++ };
      }
      continue;
    }
    logGeneratedChat(built, "opened a new thread");
    created.push({ ...built, messages: appendMessages([], stamp(built.messages)), activityOrdinal: nextOrdinal++ });
  }

  return [...created, ...chats];
};
