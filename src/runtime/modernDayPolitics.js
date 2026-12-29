/*! Open Historia — public starting rosters, AGPL-3.0-or-later (see LICENSE). */
import { modernDayActor } from "../../server/modernDayGovernment.js";
import { getPoliticalProfile, normalizePoliticalActorRecord } from "./politicalActors.js";
import { buildPublicPoliticalViewOfActor } from "./politicalKnowledge.js";

// An old game without an actor may show an opening reference without
// committing a political change. Never mix a new roster into an existing
// government. The Stats panel receives only the ordinary public projection.
export function publicOpeningRoster(world, country, profile, eligible) {
    const actor = getPoliticalProfile(world, country);
    const reference = eligible && !actor && !profile && !world?.politics?.[country]
        ? normalizePoliticalActorRecord(modernDayActor(country), country) : null;
    const source = actor?.openingPolitics ?? reference?.openingPolitics;
    const estimated = source?.estimated === true;
    const year = /^\d{4}-\d{2}-\d{2}$/.test(source?.election) ? source.election.slice(0, 4) : null;
    return {
        profile: profile || buildPublicPoliticalViewOfActor(reference, country),
        openingPolitics: estimated || year ? { estimated, year } : null,
    };
}
