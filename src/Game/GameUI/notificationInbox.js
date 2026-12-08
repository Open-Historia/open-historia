/*! Presentation of existing diplomatic unread state, not a new mail ledger. */
export const chatMessageCount = chat => chat?.messages?.length ?? 0;
export const isChatUnread = (chat, seen) => {
    if (!seen) return false;
    const prev = seen[String(chat.id)];
    return prev === undefined || chatMessageCount(chat) > prev;
};
export const isIncomingDiplomaticMessage = message => ["leader","assistant","npc"].includes(String(message?.role ?? "").trim().toLowerCase());
export const foreignChatSender = (chat, message) => String(message?.speaker || chat?.countries?.[0]?.name || "Diplomatic message").trim();
export const notificationPreview = message => {
    const body = String(message?.text ?? message?.content ?? message?.message ?? "").replace(/\*\*/g,"").replace(/\s+/g," ").trim();
    return !body ? "New diplomatic message received." : body.length <= 180 ? body : body.slice(0,177)+"...";
};
export const unreadNotificationItems = (orderedOpenChats, seen, gameKey) =>
    orderedOpenChats.filter(chat => isChatUnread(chat,seen)).map(chat => {
        const messages = Array.isArray(chat.messages) ? chat.messages : [];
        const message = messages.at(-1);
        return {
            id: "thread:"+String(chat.id), chatId: String(chat.id), gameKey,
            sender: foreignChatSender(chat, message && isIncomingDiplomaticMessage(message) ? message : null),
            preview: notificationPreview(message), gameDate: String(message?.time ?? ""),
            readCount: messages.length, source: "unread-thread",
        };
    });
export const markNotificationItemsRead = (seen, items, gameKey) => {
    const next = {...seen};
    for (const item of items) if (item.source === "unread-thread" && item.gameKey === gameKey && item.chatId && Number.isSafeInteger(item.readCount) && item.readCount >= 0) {
        // Never mark unseen messages that arrived after this displayed snapshot.
        next[item.chatId] = Math.max(next[item.chatId] ?? 0,item.readCount);
    }
    return next;
};
