/*! Open Historia - conservative scope checks on already pinned skip ledger citations. */
import { createWorldActorResolver, eventStructuredPartyNames } from "./nativeWorldIntegrity.js";
import { readEventPlace } from "./eventPlaces.js";
import { eventNamedPolities } from "../../runtime/eventConcerns.js";

const list = value => Array.isArray(value) ? value : [];
const clean = value => String(value ?? "").trim();

// A known event ID establishes identity, not causal relevance. The event's
// independent structured scope must not be explicitly disjoint from the
// record's named participants. A venue alone does not prove who decided an
// event; a cross-border event can name its affected polities in concerns or
// its own operations. A scoped record with no independent matching party has
// insufficient evidence for a causal citation, even if the venue is a city.
// Do not read prose, guess city ownership, or borrow scope from another ledger
// citation (which would make the citation prove itself).
export const screenBoundLedgerProvenance = (candidate, world, { authoredNativeOutcomes = [] } = {}) => {
    const notes = [];
    const resolver = createWorldActorResolver(world);
    const known = names => {
        const raw = [...new Set(list(names).map(clean).filter(Boolean))];
        return new Set(raw.map(name => resolver.canonical(name).toLowerCase()).filter(Boolean));
    };
    const events = new Map(list(candidate?.events).map(event => [clean(event?.id), event]).filter(([id]) => id));
    const eventScope = new Map();
    const scopeOf = event => {
        if (!eventScope.has(event)) eventScope.set(event, known([
            ...eventStructuredPartyNames(event), ...eventNamedPolities(event),
            ...list(event?.places).filter(place => typeof place === "string")
                .map(readEventPlace).filter(place => place?.kind === "country").map(place => place.name),
        ]));
        return eventScope.get(event);
    };
    const priorStorylines = new Map(list(world?.storylines).map(row => [clean(row?.id), row]));
    const families = [
        ["storylineUpdates", row => [
            ...list(priorStorylines.get(clean(row?.id))?.participants), ...list(row?.participants),
        ]],
        ["puppetUpdates", row => [row?.overlord, row?.puppet]],
    ];
    for (const [field, parties] of families) {
        if (!Array.isArray(candidate?.[field])) continue;
        candidate[field] = candidate[field].flatMap(row => {
            const cited = list(row?.eventIds);
            const scope = known(parties(row));
            if (!cited.length || !scope.size) return [row];
            const kept = [];
            for (const id of cited) {
                const event = events.get(clean(id));
                const declared = event ? scopeOf(event) : new Set();
                // Only an exact native-authored record (not a model claim) can establish
                // its own authority. Ordinary ledger validation and authored
                // coverage verification still run after this screen.
                const authored = event && field === "puppetUpdates" && row.op === "install"
                    && list(authoredNativeOutcomes).some(req => req.type === "install_puppet"
                        && req.eventId === id && req.date === event.date
                        && row.id === `scripted-puppet:${req.beatId}:${req.key}`
                        && known([req.a]).has(resolver.canonical(row.overlord).toLowerCase())
                        && known([req.b]).has(resolver.canonical(row.puppet).toLowerCase())
                        && req.kind === row.kind && req.loyalty === row.loyalty && req.secrecy === row.secrecy);
                if (authored || [...declared].some(name => scope.has(name))) {
                    kept.push(id);
                    continue;
                }
                notes.push({
                    field, recordId: clean(row.id), eventId: clean(id), title: clean(event?.title) || clean(id),
                    expected: [...scope], declared: [...declared],
                });
                // Do not let a pre-existing tag restore a refused reference.
                if (field === "storylineUpdates" && Array.isArray(event?.storylineIds)) {
                    event.storylineIds = event.storylineIds.filter(value => clean(value) !== clean(row.id));
                }
            }
            if (kept.length === cited.length) return [row];
            // An explicitly cited but unsupported record must not become an
            // intentional unlinked baseline update. Preserve the event itself.
            return kept.length ? [{ ...row, eventIds: kept, eventIndexes: [] }] : [];
        });
    }
    return notes;
};
