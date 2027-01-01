/*! Open Historia — display only. Midnight belongs to the campaign clock. */
import { DAY_MS } from "../../runtime/continuousClock.js";

export function countryUpdate({ enabled, hour, minute, speed, waiting, committing, running }) {
    if (!enabled) return null;
    const pending = waiting || committing;
    const elapsed = pending ? 1440 : hour * 60 + minute;
    const remaining = Math.ceil((1440 - elapsed) * DAY_MS[speed] / 1440000);
    const two = n => String(n).padStart(2, "0");
    return { elapsed, pending, paused: !running && !pending, time: two(Math.floor(remaining / 60)) + ":" + two(remaining % 60) };
}
