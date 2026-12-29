/*! Open Historia — chat threads as an event log © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A diplomatic thread used to be a title, a list of countries and a list of
// messages. That shape cannot answer the questions a real negotiation asks:
//
//   Who was in the room when this was said? (a polity added on turn six did not
//   hear turn two, and must not be written as though it had)
//   Who renamed it, and when did Italy leave?
//   What was the vote, and who voted which way?
//
// So a thread is an EVENT LOG — chat_created, member_joined, member_left,
// title_changed, message, reaction, poll_created, poll_option_added,
// poll_vote_cast — and everything else is a projection of it. The projection
// produces exactly the old shape (countries, messages, title, status), so every
// existing reader of a chat goes on working unchanged; the new things (polls,
// membership windows, per-participant knowledge cursors) read the log.
//
// A thread saved before this existed is migrated on read, idempotently: its
// countries become joins and its messages become message events, in order.
//
// DELIBERATELY IMPORT-FREE, like projects.js and reports.js, but for the
// import-free id maker (runtime/blindIds.js): the rules on plain data, tested
// on their own.

import { blindId } from "./blindIds.js";

export const CHAT_EVENT_KINDS = Object.freeze([
    "chat_created",
    "member_joined",
    "member_left",
    "title_changed",
    "message",
    "reaction",
    "poll_created",
    "poll_option_added",
    "poll_vote_cast",
    // A demand an Overlord makes of its own Puppet, and each answer to it, in the
    // one-on-one thread between them (see "Demands" below).
    "demand_made",
    "demand_answered",
]);

// Demands. An Overlord telling its own Puppet to do something is kept the way a
// poll is — as events appended to the thread's log, its state projected from
// them — and never as a flag written onto a message: a flag on a message was
// erased by the next save from any chat panel holding an older copy, which is
// how the refusal rule this replaces spent three commits never firing.
//
//   open ──accepted──────────────────► accepted     (no cost)
//   open ──refused───────────────────► refused      (costs Loyalty, once)
//   open ──alternative───────────────► countered
//   countered ──alternative_accepted─► settled      (no cost)
//   open | countered ──superseded────► superseded   (no cost)
//
// An Overlord that declines an alternative does so by DEMANDING AGAIN — revised,
// or the same demand restated — which supersedes the old one. Countering is
// negotiating, so it never costs anything; only a refusal does.
export const DEMAND_ANSWERS = Object.freeze(["accepted", "refused", "alternative", "alternative_accepted"]);
export const DEMAND_SUMMARY_MAX_CHARS = 240;
export const DEMAND_ALTERNATIVE_MAX_CHARS = 600;
const DEMAND_SETTLED = new Set(["accepted", "refused", "settled", "superseded"]);
// What a Puppet may still answer. A REFUSAL is not the end of the conversation:
// a player who refuses, thinks again and agrees is answering the same demand
// over, not being handed a new one — so the card stays live. What has been
// AGREED is final, by either side. The refusal's Loyalty cost is the turn's
// (gameState.chargeRefusals): changing your mind before the turn ends costs
// nothing, and after it the price has already been paid.
const DEMAND_ANSWERABLE = new Set(["open", "refused"]);

// A thread keeps this many events. A long negotiation is summarised into the
// rolling memory on its messages (diplomaticEnvelope.js), not kept whole.
export const CHAT_EVENTS_LIMIT = 600;
export const POLL_OPTION_LIMIT = 10;
export const POLL_QUESTION_MAX_CHARS = 500;
export const POLL_LABEL_MAX_CHARS = 120;

const asArray = (value) => (Array.isArray(value) ? value : []);
const asText = (value) => String(value ?? "").trim();
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const fold = (value) => asText(value).toLowerCase();

// Every member of a thread reads its ids: random, so that two of them never
// tell what else was made between them, or when (runtime/blindIds.js).
const mintId = (prefix) => blindId(prefix);

// A participant is a name, or {name, code} — the shape chats have always
// stored. Kept as an object so the projection can hand back what readers expect.
export const normalizeMember = (value) => {
    if (!value) return null;
    if (typeof value === "string") {
        const name = asText(value);
        return name ? { code: "", name } : null;
    }
    if (typeof value !== "object") return null;
    const name = asText(value.name ?? value.label ?? value.country);
    const code = asText(value.code ?? value.id);
    if (!name && !code) return null;
    const polityKey = asText(value.polityKey);
    return { code, name: name || code, ...(polityKey ? { polityKey } : {}) };
};

const sameMember = (left, right) => (Boolean(asText(left?.polityKey)) && fold(left?.polityKey) === fold(right?.polityKey))
    || fold(left?.name) === fold(right?.name)
    || (Boolean(asText(left?.code)) && fold(left?.code) === fold(right?.code));

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

// A reply is requested by an explicit stamp on the outgoing player line.
// Never infer one from its wording, the author credit or a legacy thread.
export const isChatReplyRequest = (message) => message?.role === "user"
    && (message.replyRequest === "letter" || message.replyRequest === "proposal");

// A decision card can arrive in an ordinary thread while an answer is
// being written. It has a stable id of its own and never answers a letter.
// Do not look past a real reply, a new question or a change to the roster.
export const isDiplomaticCard = line => (line?.role === "leader" || line?.role === "system")
    && /^msg-(?:peace|call)-.+/.test(String(line.id ?? ""));

export const conversationLine = (messages, end = messages?.length) => {
    let at = (end || 0) - 1;
    while (at >= 0 && (messages[at]?.role === "error" || isDiplomaticCard(messages[at]))) at--;
    return at >= 0 ? messages[at] : undefined;
};

export const normalizeChatEvent = (entry, index = 0) => {
    if (!entry || typeof entry !== "object") return null;
    const kind = fold(entry.kind ?? entry.type);
    if (!CHAT_EVENT_KINDS.includes(kind)) return null;
    const base = {
        id: asText(entry.id) || `chat-event-${index + 1}`,
        kind,
        // In-game date, as messages have always carried.
        time: asText(entry.time ?? entry.date),
        // Who did it: a polity name, or "" for the engine/system.
        by: asText(entry.by ?? entry.actor ?? entry.speaker),
    };

    if (kind === "chat_created") {
        return { ...base, title: asText(entry.title), source: asText(entry.source) || "manual", linkedEventId: asText(entry.linkedEventId) };
    }
    if (kind === "member_joined" || kind === "member_left") {
        const member = normalizeMember(entry.member ?? entry.country ?? entry.target);
        return member ? { ...base, member } : null;
    }
    if (kind === "title_changed") {
        const title = asText(entry.title);
        return title ? { ...base, title } : null;
    }
    if (kind === "message") {
        const text = asText(entry.text ?? entry.message ?? entry.content);
        if (!text) return null;
        return {
            ...base,
            role: asText(entry.role) || (base.by ? "leader" : "system"),
            code: asText(entry.code),
            text,
            memorySummary: asText(entry.memorySummary),
            // A turn's own message: shown when this event is revealed
            // (runtime/unseenEvents.js).
            ...(asText(entry.eventId) ? { eventId: asText(entry.eventId) } : {}),
            // The catch-up the player's message was sent with
            // (AI/conversationCatchUp.js buildThreadCatchUp).
            ...(asText(entry.catchUp) ? { catchUp: asText(entry.catchUp), ...(asText(entry.catchUpLabel) ? { catchUpLabel: asText(entry.catchUpLabel) } : {}) } : {}),
            // The advisor's drafted letter a player's line was sent from (GameUI/advisorDrafts.js).
            ...(asText(entry.fromDraft) ? { fromDraft: asText(entry.fromDraft) } : {}),
            ...(isChatReplyRequest(entry) ? { replyRequest: entry.replyRequest } : {}),
            ...(entry.role === "leader" && ["ready", "prepare", "decline"].includes(entry.accession) ? { accession: entry.accession } : {}),
            // The player's line their advisor wrote (AI/advisorCarryOut.js).
            ...(entry.byAdvisor === true ? { byAdvisor: true } : {}),
            // In a shared game, the country whose player's own device wrote this
            // government's words (multiplayer/host/gameHost.js "reply"): its
            // account, which binds the government to nothing.
            ...(asText(entry.writtenBy) ? { writtenBy: asText(entry.writtenBy).slice(0, 200) } : {}),
        };
    }
    if (kind === "reaction") {
        const emoji = asText(entry.emoji);
        const target = asText(entry.target ?? entry.targetId ?? entry.messageId);
        return emoji && target ? { ...base, target, emoji, code: asText(entry.code) } : null;
    }
    if (kind === "poll_created") {
        const pollId = asText(entry.pollId ?? entry.id);
        const question = clip(asText(entry.question), POLL_QUESTION_MAX_CHARS);
        const options = asArray(entry.options)
            .map((option, optionIndex) => ({
                id: asText(option?.id ?? option?.optionId) || `option-${optionIndex + 1}`,
                label: clip(asText(option?.label ?? option), POLL_LABEL_MAX_CHARS),
            }))
            .filter((option) => option.label)
            .slice(0, POLL_OPTION_LIMIT);
        if (!pollId || !question || options.length < 2) return null;
        return { ...base, pollId, question, options, allowCustom: entry.allowCustom === true };
    }
    if (kind === "poll_option_added") {
        const pollId = asText(entry.pollId);
        const label = clip(asText(entry.label), POLL_LABEL_MAX_CHARS);
        return pollId && label ? { ...base, pollId, optionId: asText(entry.optionId) || mintId("option"), label } : null;
    }
    if (kind === "demand_made") {
        const demandId = asText(entry.demandId);
        const target = asText(entry.target);
        const summary = clip(asText(entry.summary), DEMAND_SUMMARY_MAX_CHARS);
        if (!demandId || !base.by || !target || !summary) return null;
        return {
            ...base,
            demandId,
            target,
            summary,
            ...(asText(entry.messageId) ? { messageId: asText(entry.messageId) } : {}),
            ...(asText(entry.supersedes) ? { supersedes: asText(entry.supersedes) } : {}),
        };
    }
    if (kind === "demand_answered") {
        const demandId = asText(entry.demandId);
        const answer = fold(entry.answer);
        if (!demandId || !base.by || !DEMAND_ANSWERS.includes(answer)) return null;
        const text = clip(asText(entry.text), DEMAND_ALTERNATIVE_MAX_CHARS);
        if (answer === "alternative" && !text) return null;
        return { ...base, demandId, answer, ...(text ? { text } : {}) };
    }
    // poll_vote_cast
    const pollId = asText(entry.pollId);
    const optionId = asText(entry.optionId);
    return pollId && optionId && base.by ? { ...base, pollId, optionId } : null;
};

// A poll explicitly opened by the human player. The chat event log is the
// canonical owner of conversational polls, so the UI builds the same
// `poll_created` record an AI action would have produced instead of maintaining
// parallel component state. This is DIPLOMATIC conversation state only; it has
// no institution-law authority (formal institutional ballots live elsewhere).
export const createPlayerPollEvent = ({ player = "", question = "", options = [], time = "", idFor = mintId } = {}) => {
    const by = asText(player);
    const prompt = clip(asText(question), POLL_QUESTION_MAX_CHARS);
    if (!by || !prompt || typeof idFor !== "function") return null;
    const labels = [];
    const seen = new Set();
    for (const option of asArray(options)) {
        const label = clip(asText(typeof option === "string" ? option : option?.label ?? option?.text), POLL_LABEL_MAX_CHARS);
        const key = fold(label);
        if (!label || seen.has(key)) continue;
        seen.add(key);
        labels.push(label);
        if (labels.length >= POLL_OPTION_LIMIT) break;
    }
    if (labels.length < 2) return null;
    const pollId = asText(idFor("poll"));
    const id = asText(idFor("pollev"));
    if (!pollId || !id) return null;
    return {
        id, kind: "poll_created", time: asText(time), by, pollId, question: prompt,
        options: labels.map((label, index) => ({ id: `${pollId}-o${index + 1}`, label })),
        allowCustom: false,
    };
};

export const normalizeChatEvents = (events) => {
    const seen = new Set();
    const list = [];
    asArray(events).forEach((entry, index) => {
        const event = normalizeChatEvent(entry, index);
        if (!event || seen.has(event.id)) return;
        seen.add(event.id);
        list.push(event);
    });
    // The newest events are the ones a negotiation needs; an ancient join is
    // still needed to know who is in the room, so those are never dropped.
    if (list.length <= CHAT_EVENTS_LIMIT) return list;
    const structural = new Set(["chat_created", "member_joined", "member_left", "title_changed"]);
    const keep = list.filter((event) => structural.has(event.kind));
    const room = Math.max(0, CHAT_EVENTS_LIMIT - keep.length);
    const rest = room > 0 ? list.filter((event) => !structural.has(event.kind)).slice(-room) : [];
    const retained = new Set([...keep, ...rest]);
    return list.filter((event) => retained.has(event));
};

// ---------------------------------------------------------------------------
// Migration: the old shape becomes a log
// ---------------------------------------------------------------------------

// A thread stored before the log existed: its countries joined at the start and
// its messages were said in order. Idempotent — a thread that already has a log
// is returned untouched — so this can run on every read.
export const eventsFromLegacyChat = (chat) => {
    const created = {
        id: `${asText(chat?.id) || "chat"}-created`,
        kind: "chat_created",
        time: asText(asArray(chat?.messages)[0]?.time),
        by: "",
        title: asText(chat?.title),
        source: asText(chat?.source) || "manual",
        linkedEventId: asText(chat?.linkedEventId ?? chat?.eventId),
    };
    const joins = asArray(chat?.countries ?? chat?.participants)
        .map(normalizeMember)
        .filter(Boolean)
        .map((member, index) => ({
            id: `${created.id}-join-${index + 1}`,
            kind: "member_joined",
            time: created.time,
            by: "",
            member,
        }));
    const messages = [];
    asArray(chat?.messages).forEach((message, index) => {
        const text = asText(message?.text ?? message?.message ?? message?.content);
        if (!text) return;
        const id = asText(message?.id) || `${created.id}-message-${index + 1}`;
        messages.push({
            id,
            kind: "message",
            time: asText(message?.time ?? message?.date),
            by: asText(message?.speaker ?? message?.senderName),
            role: asText(message?.role ?? message?.sender) || "system",
            code: asText(message?.code),
            text,
            memorySummary: asText(message?.memorySummary ?? message?.diplomaticMemorySummary),
            eventId: asText(message?.eventId),
            catchUp: asText(message?.catchUp),
            catchUpLabel: asText(message?.catchUpLabel),
            fromDraft: asText(message?.fromDraft),
            ...(isChatReplyRequest(message) ? { replyRequest: message.replyRequest } : {}),
            byAdvisor: message?.byAdvisor === true,
            accession: message?.accession,
            writtenBy: asText(message?.writtenBy),
        });
        // Reactions were a map on the message; each becomes its own event.
        const reactions = message?.reactions && typeof message.reactions === "object" ? message.reactions : {};
        Object.entries(reactions).forEach(([by, value], reactionIndex) => {
            const emoji = asText(typeof value === "object" ? value?.emoji : value);
            if (!emoji) return;
            messages.push({
                id: `${id}-reaction-${reactionIndex + 1}`,
                kind: "reaction",
                time: asText(message?.time),
                by: asText(typeof value === "object" ? value?.country : "") || asText(by),
                target: id,
                emoji,
                code: asText(typeof value === "object" ? value?.code : ""),
            });
        });
    });
    return normalizeChatEvents([created, ...joins, ...messages]);
};

// ---------------------------------------------------------------------------
// The projection
// ---------------------------------------------------------------------------

// Everything a reader wants, derived from the log: the participants as they
// stand, the messages with their reactions folded back on, the polls with their
// tallies, and — new — which members were present for each message.
export const projectChatThread = (events) => {
    const log = normalizeChatEvents(events);
    let title = "";
    let source = "manual";
    let linkedEventId = "";
    const members = [];
    const messages = [];
    const messageById = new Map();
    const polls = new Map();
    const demands = new Map();

    for (const event of log) {
        if (event.kind === "chat_created") {
            title = event.title || title;
            source = event.source || source;
            linkedEventId = event.linkedEventId || linkedEventId;
            continue;
        }
        if (event.kind === "title_changed") { title = event.title; continue; }
        if (event.kind === "member_joined") {
            if (!members.some((member) => sameMember(member, event.member))) members.push({ ...event.member });
            continue;
        }
        if (event.kind === "member_left") {
            const index = members.findIndex((member) => sameMember(member, event.member));
            if (index >= 0) members.splice(index, 1);
            continue;
        }
        if (event.kind === "message") {
            const message = {
                id: event.id,
                code: event.code,
                role: event.role,
                speaker: event.by,
                text: event.text,
                time: event.time,
                memorySummary: event.memorySummary,
                reactions: {},
                // Who was in the room when this was said (E5): a member added
                // later did not hear it, and must not be written as though it did.
                heardBy: members.map((member) => member.name),
                ...(event.eventId ? { eventId: event.eventId } : {}),
                ...(event.catchUp ? { catchUp: event.catchUp, ...(event.catchUpLabel ? { catchUpLabel: event.catchUpLabel } : {}) } : {}),
                ...(event.fromDraft ? { fromDraft: event.fromDraft } : {}),
                ...(isChatReplyRequest(event) ? { replyRequest: event.replyRequest } : {}),
                ...(event.byAdvisor ? { byAdvisor: true } : {}),
                ...(event.accession ? { accession: event.accession } : {}),
                ...(event.writtenBy ? { writtenBy: event.writtenBy } : {}),
            };
            messages.push(message);
            messageById.set(event.id, message);
            continue;
        }
        if (event.kind === "reaction") {
            const message = messageById.get(event.target);
            if (message && event.by) {
                // A participant may react more than once to the same line. The
                // old country-keyed projection silently replaced the earlier
                // reaction, which made the UI capable of showing only one.
                // Keep the first legacy key stable, suffix later entries, and
                // carry the real country name in the value so round-tripping
                // the projected shape still recreates the correct actor.
                let key = event.by;
                let suffix = 2;
                while (Object.prototype.hasOwnProperty.call(message.reactions, key)) {
                    key = `${event.by}#${suffix}`;
                    suffix += 1;
                }
                message.reactions[key] = {
                    emoji: event.emoji,
                    code: event.code,
                    ...(key === event.by ? {} : { country: event.by }),
                };
            }
            continue;
        }
        if (event.kind === "poll_created") {
            polls.set(event.pollId, {
                id: event.pollId,
                question: event.question,
                options: event.options.map((option) => ({ ...option })),
                allowCustom: event.allowCustom,
                openedBy: event.by,
                time: event.time,
                votes: {},
            });
            continue;
        }
        if (event.kind === "poll_option_added") {
            const poll = polls.get(event.pollId);
            if (poll && poll.options.length < POLL_OPTION_LIMIT && !poll.options.some((option) => option.id === event.optionId)) {
                poll.options.push({ id: event.optionId, label: event.label });
            }
            continue;
        }
        if (event.kind === "demand_made") {
            // A demand made again replaces the one it answers — but only one still
            // in play. A refusal that stands is still charged, whatever follows.
            const replaced = event.supersedes ? demands.get(event.supersedes) : null;
            if (replaced && !DEMAND_SETTLED.has(replaced.status)) {
                replaced.status = "superseded";
                replaced.supersededBy = event.demandId;
            }
            if (!demands.has(event.demandId)) {
                demands.set(event.demandId, {
                    id: event.demandId,
                    by: event.by,
                    target: event.target,
                    summary: event.summary,
                    messageId: event.messageId || "",
                    time: event.time,
                    status: "open",
                    alternative: "",
                    ...(event.supersedes ? { supersedes: event.supersedes } : {}),
                });
            }
            continue;
        }
        if (event.kind === "demand_answered") {
            // Only the Puppet answers a demand, and only its Overlord accepts the
            // Puppet's alternative: a model may not answer for either side, nor a
            // third party for anyone. The first answer that settles it is final.
            const demand = demands.get(event.demandId);
            if (!demand) continue;
            const byPuppet = fold(event.by) === fold(demand.target);
            const byOverlord = fold(event.by) === fold(demand.by);
            if (event.answer === "alternative_accepted") {
                if (byOverlord && demand.status === "countered") demand.status = "settled";
                continue;
            }
            if (!byPuppet || !DEMAND_ANSWERABLE.has(demand.status)) continue;
            if (event.answer === "alternative") {
                demand.status = "countered";
                demand.alternative = event.text;
            } else {
                demand.status = event.answer;
            }
            demand.answeredAt = event.time;
            continue;
        }
        // poll_vote_cast — the first vote an actor casts on a poll is final.
        const poll = polls.get(event.pollId);
        const alreadyVoted = poll && Object.keys(poll.votes).some((voter) => fold(voter) === fold(event.by));
        if (!poll || alreadyVoted || !poll.options.some((option) => option.id === event.optionId)) continue;
        poll.votes[event.by] = event.optionId;
    }

    return {
        title,
        source,
        linkedEventId,
        countries: members,
        messages,
        polls: [...polls.values()].map((poll) => ({
            ...poll,
            tally: poll.options.map((option) => ({
                ...option,
                votes: Object.values(poll.votes).filter((optionId) => optionId === option.id).length,
            })),
        })),
        demands: [...demands.values()],
    };
};

// The members present at a point in the log — what a newcomer may be shown of
// what was said before it arrived (nothing), and what the roster was then.
export const membersAtEvent = (events, eventId) => {
    const log = normalizeChatEvents(events);
    const members = [];
    for (const event of log) {
        if (event.kind === "member_joined" && !members.some((member) => sameMember(member, event.member))) members.push({ ...event.member });
        else if (event.kind === "member_left") {
            const index = members.findIndex((member) => sameMember(member, event.member));
            if (index >= 0) members.splice(index, 1);
        }
        if (event.id === eventId) break;
    }
    return members;
};

// What one participant may be shown of a thread: everything said while it was a
// member. A polity that joined on turn six is not shown turn two — it was not
// there, and showing it is how a model comes to write as though it had been.
export const threadAsSeenBy = (events, polity) => {
    const log = normalizeChatEvents(events);
    const wanted = fold(polity);
    if (!wanted) return projectChatThread(log);
    let inside = false;
    const present = [];
    const visibleMembers = [];
    const pendingLeaves = [];
    let pendingTitle = null;
    const visible = [];
    const matchesWanted = (member) => (
        fold(member?.name) === wanted
        || fold(member?.code) === wanted
        || fold(member?.polityKey) === wanted
    );
    const removeMember = (arr, member, getMember) => {
        const index = arr.findIndex((entry) => sameMember(getMember(entry), member));
        if (index >= 0) arr.splice(index, 1);
    };
    for (const event of log) {
        if (event.kind === "chat_created") { visible.push(event); continue; }
        if (event.kind === "title_changed") {
            if (inside) visible.push(event);
            else pendingTitle = event;
            continue;
        }
        if (event.kind === "member_joined") {
            const isWanted = matchesWanted(event.member);
            if (!inside && isWanted) {
                inside = true;
                if (pendingTitle) {
                    visible.push(pendingTitle);
                    pendingTitle = null;
                }
                for (const leave of pendingLeaves) {
                    if (!present.some((entry) => sameMember(entry.member, leave.member))
                        && visibleMembers.some((member) => sameMember(member, leave.member))) {
                        visible.push(leave);
                        removeMember(visibleMembers, leave.member, (member) => member);
                    }
                }
                pendingLeaves.length = 0;
                for (const active of present) {
                    if (!visibleMembers.some((member) => sameMember(member, active.member))) {
                        visible.push(active);
                        visibleMembers.push(active.member);
                    }
                }
            }
            if (!present.some((entry) => sameMember(entry.member, event.member))) present.push(event);
            if (inside) {
                visible.push(event);
                if (!visibleMembers.some((member) => sameMember(member, event.member))) visibleMembers.push(event.member);
            }
            continue;
        }
        if (event.kind === "member_left") {
            const wasInside = inside;
            removeMember(present, event.member, (entry) => entry.member);
            if (matchesWanted(event.member)) inside = false;
            if (wasInside) {
                visible.push(event);
                removeMember(visibleMembers, event.member, (member) => member);
            } else if (visibleMembers.some((member) => sameMember(member, event.member))) {
                pendingLeaves.push(event);
            }
            continue;
        }
        if (inside) visible.push(event);
    }
    return projectChatThread(visible);
};

// Messages a writer put in a thread's `messages` without going through its log
// — the one-on-one panel, the rotation fallback, a note a turn folded into an
// open thread, the player's own line before a group turn — appended to the log
// in the order they appear. Without this the log, being the truth of a thread,
// silently dropped them on the next read: the second one-request group turn
// lost the very message the player had just sent.
//
// A message with an id is in the log when the log has that id. Words alone do
// not make it so: a player who says "Agreed." twice said it twice. The one
// exception is a copy of the thread whose ids differ from the log's (a legacy
// thread given fresh ids by two reads): a logged line that no message here
// claims by id answers for ONE message with its speaker and words. A message
// without an id (an older writer's) is recognised by speaker and words, and
// gets an id from its content, so reading a thread twice gives the same log. An
// error bubble is the panel's, not the thread's, and never enters it.
const contentId = (text) => {
    let value = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        value ^= text.charCodeAt(index);
        value = Math.imul(value, 0x01000193) >>> 0;
    }
    return value.toString(36);
};

export const withUnloggedMessages = (events, messages, { threadId = "" } = {}) => {
    const log = normalizeChatEvents(events);
    if (!log.length) return log;
    const logged = projectChatThread(log).messages;
    const ids = new Set(logged.map((message) => asText(message.id)).filter(Boolean));
    const said = new Set(logged.map((message) => `${fold(message.speaker)}|${asText(message.text)}`));
    const claimed = new Set(asArray(messages).map((message) => asText(message?.id)).filter(Boolean));
    const unclaimed = new Map();
    for (const message of logged) {
        if (claimed.has(asText(message.id))) continue;
        const key = `${fold(message.speaker)}|${asText(message.text)}`;
        unclaimed.set(key, (unclaimed.get(key) ?? 0) + 1);
    }
    const additions = [];
    for (const message of asArray(messages)) {
        const role = asText(message?.role ?? message?.sender);
        if (role === "error") continue;
        const text = asText(message?.text ?? message?.message ?? message?.content);
        if (!text) continue;
        const speaker = asText(message?.speaker ?? message?.senderName);
        const id = asText(message?.id);
        const key = `${fold(speaker)}|${text}`;
        if (id) {
            if (ids.has(id)) continue;
            const left = unclaimed.get(key) ?? 0;
            if (left > 0) { unclaimed.set(key, left - 1); continue; }
        } else if (said.has(key)) continue;
        said.add(key);
        additions.push({
            id: id || `${asText(threadId) || "chat"}-unlogged-${contentId(`${key}|${asText(message?.time)}`)}`,
            kind: "message",
            time: asText(message?.time ?? message?.date),
            by: speaker,
            role: role || (speaker ? "leader" : "system"),
            code: asText(message?.code),
            text,
            memorySummary: asText(message?.memorySummary ?? message?.diplomaticMemorySummary),
            eventId: asText(message?.eventId),
            catchUp: asText(message?.catchUp),
            catchUpLabel: asText(message?.catchUpLabel),
            fromDraft: asText(message?.fromDraft),
            ...(isChatReplyRequest(message) ? { replyRequest: message.replyRequest } : {}),
            byAdvisor: message?.byAdvisor === true,
            accession: message?.accession,
            writtenBy: asText(message?.writtenBy),
        });
    }
    return additions.length ? normalizeChatEvents([...log, ...additions]) : log;
};
