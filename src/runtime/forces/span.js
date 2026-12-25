/*! Open Historia — forces: the days a turn's run covers, and the day each of its events falls on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One door for the days of a turn's land war: the run is laid out by it (Game/AI/forcesTurn.js, forcesApply.js),
// and the map reads the same days back from it as the player goes through the turn's events, so the war shown at
// an event is the war on the day the engine had that event happen (Game/Map/forcesReveal.js).
//
// Pure, and runs in bare node.

import { addGameDays, diffGameDays } from "../gameDates.js";

const list = (value) => (Array.isArray(value) ? value : []);

// How many days a turn's run covers, the date of each of its days, and the day
// an event falls on. A calendar the game cannot read (a fantasy scenario's
// own) gives no dates to count between: the run is then as long as the skip
// asked for, and the events are spread evenly through it in the order told.
export const forcesSpan = ({ fromDate, toDate, requestedDays = 0, events = [] } = {}) => {
  const counted = diffGameDays(fromDate, toDate);
  const days = counted !== null && counted >= 0 ? counted : Math.max(0, Math.round(Number(requestedDays) || 0));
  const told = list(events);
  const dayOf = (event) => {
    const day = diffGameDays(fromDate, event?.date);
    if (day !== null) return Math.max(0, Math.min(days, day));
    const index = told.indexOf(event);
    return index < 0 ? days : Math.round(((index + 1) * days) / (told.length + 1));
  };
  const dateOf = (day) => addGameDays(fromDate, day) ?? `day ${day + 1}`;
  const daysSince = (date) => diffGameDays(date, fromDate) ?? 0;
  return { days, dayOf, dateOf, daysSince };
};
