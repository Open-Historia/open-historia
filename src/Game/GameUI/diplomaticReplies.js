/*! Open Historia — solo correspondence, independent of the visible panel. AGPL-3.0-or-later. */
import { conversationLine, isChatReplyRequest } from "../../runtime/chatThreads.js";
import { promoteChatActivity } from "../../runtime/chatInboxOrder.js";

const name = value => String(value ?? "").trim().toLowerCase();
const roster = chat => (chat?.countries ?? []).map(row => name(row.name || row.code)).sort().join("\n");

// A saved player line is the request. An old unmarked line can be answered
// explicitly, but merely loading an old campaign must not spend any tokens.
export const unansweredLine = (chat, player) => {
    if (!chat?.id || chat.status === "closed" || chat.institutionId || chat.lifecycleInstitutionId
        || !chat.countries?.length || !player || (chat.player && name(chat.player) !== name(player))
        || String(chat.id).startsWith("advisor-desk-")) return null;
    const line = conversationLine(chat.messages);
    return line?.role === "user" && line.id && line.text?.trim() && name(line.speaker) === name(player)
        ? line : null;
};

export const replyScope = (campaign, game, id) =>
    JSON.stringify([campaign, game?.country, game?.playerControl?.revision ?? 0, String(id)]);

export const matchQuestion = (current, chat, line, player) => {
    const target = current.find(row => String(row.id) === String(chat.id));
    const saved = unansweredLine(target, player);
    return saved && saved.id === line.id && saved.text === line.text && saved.time === line.time
        && roster(target) === roster(chat) ? target : null;
};

// Check the recipient again when the terms and message are about to
// become public to the other government. A new member makes a different
// table. Never deliver a private offer to it, or reopen a closed chat.
export const appendPeaceLetter = (current, chat, line, player, to, date) => {
    const target = current.find(row => String(row.id) === String(chat.id));
    if (!target || target.status === "closed" || target.institutionId || target.lifecycleInstitutionId
        || !line?.id || !line.text?.trim() || line.role !== "user" || line.replyRequest !== "letter"
        || !name(player) || name(line.speaker) !== name(player) || target.player && name(target.player) !== name(player)
        || target.messages.some(row => row.id === line.id) || roster(target) !== roster(chat)) return null;
    const parties = (target.countries ?? []).map(row => name(row.name || row.code)).filter(country => country !== name(player));
    if (parties.length !== 1 || !name(to) || parties[0] !== name(to)) return null;
    return promoteChatActivity(current, target.id, [...target.messages, { ...line, time: date || line.time }]);
};

// A cancelled or failed request remains available to Retry but will not loop
// on every store refresh. The event log is authoritative when one exists.
export const clearReplyRequest = (current, chat, line, player) => {
    const target = matchQuestion(current, chat, line, player);
    if (!target || !isChatReplyRequest(unansweredLine(target, player))) return null;
    const release = row => {
        if (row.id !== line.id) return row;
        const copy = { ...row };
        delete copy.replyRequest;
        return copy;
    };
    return current.map(row => row !== target ? row : { ...row, messages: row.messages.map(release),
        ...(row.events?.length ? { events: row.events.map(release) } : {}) });
};

// Compare again *inside* the canonical write. Never replace another thread
// with an old render, resurrect a deleted thread or add a second answer.
export const appendDiplomaticReply = (current, chat, line, player, replies, reaction, date) => {
    const target = matchQuestion(current, chat, line, player);
    if (!target || !replies?.length || replies.some(row => !row.text?.trim() || !row.id
        || target.messages.some(message => message.id === row.id))) return null;
    const questionAt = target.messages.findIndex(row => row.id === line.id);
    // Keep decision cards received in the meantime, including their ids.
    const messages = target.messages.filter((row, i) => i <= questionAt || row.role !== "error");
    let list = current;
    if (reaction) {
        const { speaker, code, id } = replies[0];
        const question = messages[questionAt];
        messages[questionAt] = { ...question, reactions: { ...question.reactions, [speaker]: { emoji: reaction, code } } };
        if (target.events?.length) {
            const event = { id: id + "-reaction", kind: "reaction", by: speaker, code, emoji: reaction, target: line.id, time: date || line.time };
            list = current.map(row => row !== target ? row : { ...row, events: [...row.events, event] });
        }
    }
    const delivered = date ? replies.map(row => ({ ...row, time: date })) : replies;
    return promoteChatActivity(list, target.id, [...messages, ...delivered]);
};

// Subscribe by conversation, not component instance. Strict Mode, reopening
// the panel and storage notifications may all announce the very same line.
export const createReplyQueue = () => {
    const listeners = new Set();
    const jobs = new Map();
    const publish = (key, state) => {
        if (state) jobs.set(key, state);
        else jobs.delete(key);
        for (const fn of listeners) fn();
    };
    const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };
    const get = key => jobs.get(key) ?? null;
    const run = (key, line, work, manual = false) => {
        const old = jobs.get(key);
        if (old?.pending) {
            if (old.id === line.id) return old.pending;
            // Another letter was sent to this thread while the first was
            // pending. The next worker re-reads the thread before requesting.
            return old.pending.then(() => run(key, line, work, manual));
        }
        if (!manual && (!isChatReplyRequest(line) || old?.id === line.id)) return Promise.resolve();
        const proposal = line.replyRequest === "proposal" || (old?.id === line.id && old.proposal === true);
        const pending = Promise.resolve().then(work).then(
            result => {
                publish(key, result === null ? null : { id: line.id, proposal, error: result || "" });
            },
            error => publish(key, { id: line.id, proposal, error: error?.message || "No one replied to this message." }),
        );
        publish(key, { id: line.id, proposal, pending });
        return pending;
    };
    const reserve = key => {
        if (jobs.get(key)?.pending || jobs.get(key)?.sending) return false;
        publish(key, { sending: true });
        return true;
    };
    const release = key => { if (jobs.get(key)?.sending) publish(key, null); };
    return { subscribe, get, run, reserve, release };
};
