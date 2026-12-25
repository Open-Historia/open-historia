/*! Open Historia — conversation request lifetime and transcript updates, AGPL-3.0-or-later (see LICENSE). */
import { campaignChanged } from "../../runtime/campaignGuard.js";
import { eventsFromLegacyChat, normalizeChatEvents, projectChatThread, withUnloggedMessages } from "../../runtime/chatThreads.js";

// A submitted turn belongs to a campaign and thread, not to the view displaying
// it. Closing that view must neither forget the pending turn nor permit another
// request when it is reopened. There is deliberately no cancellation on unsubscribe:
// the explicit AI stop still reaches the provider through aiRequestControl.
export const createChatRequestRegistry = () => {
    const pending = new Map();
    const listeners = new Set();
    const keyOf = (campaignId, chatId) => JSON.stringify([String(campaignId ?? ""), String(chatId ?? "")]);
    const notify = () => { for (const listener of listeners) listener(); };
    return {
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        has: (campaignId, chatId) => pending.has(keyOf(campaignId, chatId)),
        begin(campaignId, chatId) {
            const key = keyOf(campaignId, chatId);
            if (pending.has(key)) return null;
            const ticket = {
                campaignId,
                finish() {
                    if (pending.get(key) !== ticket) return;
                    pending.delete(key);
                    notify();
                },
            };
            pending.set(key, ticket);
            notify();
            return ticket;
        },
    };
};

export const chatRequests = createChatRequestRegistry();

export const runChatRequest = async ({ registry = chatRequests, campaignId, chatId, currentCampaign, runtimeKey }, work) => {
    if (campaignChanged(campaignId, currentCampaign())) return;
    const request = registry.begin(campaignId, chatId);
    if (!request) return;
    const startedIn = runtimeKey();
    request.isCurrent = () => !campaignChanged(campaignId, currentCampaign()) && runtimeKey() === startedIn;
    try { return await work(request); }
    finally { request.finish(); }
};

// Apply a view's edit to the current transcript, preserving messages delivered
// by another writer while its request was pending. Retry can still remove its
// own error bubble. Legacy messages have no ids, so identify those by their
// contents and occurrence rather than treating every id-less message as equal.
const keyed = (messages) => {
    const counts = new Map();
    return (messages ?? []).map((message) => {
        if (message.id) return [String(message.id), message];
        const content = JSON.stringify([message.role, message.speaker, message.text, message.time]);
        const occurrence = counts.get(content) || 0;
        counts.set(content, occurrence + 1);
        return [`legacy:${content}:${occurrence}`, message];
    });
};

export const mergeChatMessageUpdate = (current, previous, next) => {
    const before = new Map(keyed(previous));
    const after = new Map(keyed(next));
    const merged = [];
    const seen = new Set();
    for (const [key, message] of keyed(current)) {
        if (before.has(key) && !after.has(key)) continue;
        const update = after.get(key);
        const original = before.get(key);
        const patch = update && original ? Object.fromEntries(Object.entries(update)
            .filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(original[field]))) : update;
        // A reaction added by this reply does not erase another country's
        // reaction that arrived meanwhile.
        merged.push(patch ? {
            ...message, ...patch,
            ...((message.reactions || patch.reactions) ? { reactions: { ...message.reactions, ...patch.reactions } } : {}),
        } : message);
        seen.add(key);
    }
    // Missing old entries may have been pruned by the transcript's retention
    // limit while a reply was pending. Only append this edit's new entries;
    // resurrecting the old ones makes them look like the newest messages.
    for (const [key, message] of after) if (!seen.has(key) && !before.has(key)) merged.push(message);
    return merged;
};

// Group replies carry the log they were generated from. Merge their delta,
// then project the result: replacing the log or its roster/polls with the old
// projection would erase outreach or votes that landed after the view closed.
export const mergeChatThreadUpdate = (chat, previousEvents, nextEvents) => {
    const previousIds = new Set((previousEvents ?? []).map((event) => String(event.id)));
    const incomingMessageIds = new Set((nextEvents ?? [])
        .filter((event) => event.kind === "message" && !previousIds.has(String(event.id)))
        .map((event) => String(event.id)));
    // The messages callback runs before the log callback, so its reply can be
    // in chat.messages already. Do not synthesize that reply ahead of the
    // member_joined/member_left events that precede it in the actual delta:
    // membership at the time of each message controls who may read it.
    const unloggedMessages = (chat.messages ?? []).filter((message) => !incomingMessageIds.has(String(message.id)));
    const liveEvents = withUnloggedMessages(
        chat.events?.length ? chat.events : eventsFromLegacyChat({ ...chat, messages: unloggedMessages }),
        unloggedMessages, { threadId: chat.id },
    );
    const events = normalizeChatEvents(mergeChatMessageUpdate(liveEvents, previousEvents, nextEvents));
    const projected = projectChatThread(events);
    const currentMessages = new Map((chat.messages ?? []).map((message) => [String(message.id), message]));
    const messages = projected.messages.map((message) => {
        const current = currentMessages.get(String(message.id));
        return { ...current, ...message, reactions: { ...current?.reactions, ...message.reactions } };
    });
    return {
        ...chat,
        events,
        countries: projected.countries,
        title: projected.title || chat.title,
        polls: projected.polls,
        demands: projected.demands,
        // Keep the transcript bounded by the log too. Otherwise the next save
        // sees pruned old messages beside that log and adds them back as new.
        messages: [...messages, ...(chat.messages ?? []).filter((message) => message.role === "error")],
    };
};
