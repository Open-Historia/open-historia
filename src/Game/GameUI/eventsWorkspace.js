import { eventNamedPolities } from "../../runtime/eventConcerns.js";
import { resolvePolityFlag, resolveChosenPolityFlag } from "../../runtime/polityFlags.js";
import { buildPolityIdentityIndex } from "../../runtime/polityIdentity.js";
import { isPolityLandless } from "../../runtime/gameState.js";

// The event's existing structured link supplies identity, never its rendered
// label or narrative. Use the same campaign resolver as the country drawer.
export const createEventFlagLookup = (world, flags) => {
    const cache = new Map();
    let identityIndex;
    return link => {
        if (link?.kind !== "polity" || !link.polityRef || !world || !flags) return null;
        const ref = link.polityRef;
        if (!cache.has(ref)) {
            identityIndex ??= buildPolityIdentityIndex(world);
            const args = { polity: { polityKey: ref, code: ref }, world, flags, identityIndex };
            const resolved = resolvePolityFlag(args);
            const flag = resolved.polityKey && isPolityLandless(world, resolved.polityKey)
                ? resolveChosenPolityFlag(args) : resolved;
            cache.set(ref, flag.imageUrl || null);
        }
        return cache.get(ref);
    };
};

/*! Open Historia - presentation-only event reader policy. */
export const eventReaderMode = (requested, protectedReading = false) => {
    if (requested === "expanded") return "expanded";
    return requested === "compact" && !protectedReading ? "compact" : "standard";
};

// No source retrieval here: callers supply their already-visible event projection.
export const eventMatchesSearch = (event, query = "") => {
    const needle = String(query).trim().toLocaleLowerCase();
    if (!needle) return true;
    return [event?.title, event?.date, event?.description, ...(Array.isArray(event?.tags) ? event.tags : [])]
        .some(value => String(value ?? "").toLocaleLowerCase().includes(needle));
};

// Search the already visible archive. A translation of a country name can
// find its events even if the correspondent never named it in the prose.
export function searchNewsArchive(events, query, matchesCountry) {
    const needle = query.trim();
    if (!needle) return events;
    const matches = new Map();
    const country = name => {
        if (!matches.has(name)) matches.set(name, matchesCountry(needle, name));
        return matches.get(name);
    };
    return events.filter(event => eventMatchesSearch(event, needle) || eventNamedPolities(event).some(country));
}
