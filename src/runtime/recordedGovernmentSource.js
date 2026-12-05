/*! Open Historia - exact accepted government-event source identity. AGPL-3.0-or-later. */
import { compareGameDates, normalizeGameDate } from "./gameDates.js";

// These checks establish the currently recorded in-campaign source, not
// independent historical truth or a numerical interpretation of its prose.
export const governmentSourceText = (event) =>
  JSON.stringify([event?.id, event?.date, event?.title, event?.description]);

export const eligibleGovernmentSource = (event, actor, resolve = (value) => value) => Boolean(
  event?.id
  && event?.date
  && typeof event.description === "string"
  && event.description.trim()
  && event.playerRelated
  && !event.audience?.length
  && event.kind !== "espionage"
  && (
    !event.agency?.principal
    || [
      event.agency.principal,
      event.agency.sovereignPolity,
      ...(event.agency.sovereignActors ?? []).map((row) => row.polity),
    ].some((name) => name && resolve(name) === actor)
  ),
);

export const findExactGovernmentSource = ({ events, sourceId, expectedSource, currentDate, actor, resolve }) => {
  const matches = Array.isArray(events) ? events.filter((event) => event?.id === sourceId) : [];
  const event = matches[0];
  return matches.length === 1
    && eligibleGovernmentSource(event, actor, resolve)
    && governmentSourceText(event) === expectedSource
    && normalizeGameDate(event.date) === event.date
    && compareGameDates(event.date, currentDate) <= 0
    ? event : null;
};
