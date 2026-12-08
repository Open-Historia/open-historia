/*! Open Historia — where the notification button is drawn © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The button's state belongs to the diplomacy toolbar (chat.jsx) and its place
// is beside the date (time.jsx). The date bar publishes the element here and the
// toolbar portals into it, so the button follows the bar wherever it moves.
import { useSyncExternalStore } from "react";

let slot = null;
const listeners = new Set();

export const setNotificationSlot = (element) => {
    if (element === slot) return;
    slot = element;
    listeners.forEach((listener) => listener());
};

const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export const useNotificationSlot = () => useSyncExternalStore(subscribe, () => slot, () => null);
