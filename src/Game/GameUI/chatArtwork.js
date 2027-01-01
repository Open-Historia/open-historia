import { useEffect, useState, useSyncExternalStore } from "react";

// One listener per asset kind, shared by every mounted message. An edit or
// save switch invalidates both the lookup cache and the pictures on screen.
export function chatArtworkFeed(eventName, clear, target = globalThis.window) {
    let revision = 0;
    const listeners = new Set();
    const refresh = () => {
        clear?.();
        revision += 1;
        for (const listener of listeners) listener();
    };
    target?.addEventListener?.(eventName, refresh);
    target?.addEventListener?.("oh:active-game-changed", refresh);
    return {
        version: () => revision,
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
}

export function useChatArtwork(feed, key, read) {
    const revision = useSyncExternalStore(feed.subscribe, feed.version, feed.version);
    const [answer, setAnswer] = useState(null);
    useEffect(() => {
        if (!key) return;
        let active = true;
        read(key).then((value) => {
            if (active && feed.version() === revision) setAnswer({ key, revision, value });
        }).catch(() => { /* Keep the fallback for an unavailable image. */ });
        return () => { active = false; };
    }, [key, revision, feed, read]);
    // Never paint a previous country's flag, even for one frame.
    return answer?.key === key && answer?.revision === revision ? answer.value : null;
}
