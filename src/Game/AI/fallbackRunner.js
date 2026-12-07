/*! Open Historia — the Fallback list's rules: which model answers, and when one is skipped © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Fallback list's rules, in one place (docs/world-state.md, "AI access").
//
// Every AI call starts at the top of the player's Fallback list and uses the
// first entry that can answer. It moves down only when an entry cannot: it is
// Spent, Unusable, or busy for a moment. It never spreads calls across entries
// to get more usage — see docs/adr/0001-fallback-never-rotation.md before
// changing anything about the order.
//
// And every call starts at the top again (2026-09-19): an entry that failed a
// moment ago is still tried first next time, because a rate limit is usually
// over by then, and a call that skipped it would run on a weaker model for
// nothing.
//
// Except where the provider has SAID the entry is out for now: a Spent one
// (2026-09-20), whose allowance it told us is gone until a reset hours away,
// and a BUSY one (2026-09-21). The busy rule used to be the other way — "a busy
// spell is usually over in seconds, and guessing wrong costs one fast
// refusal" — until a night on which the refusals were not fast: a 503 that
// took 68 seconds to arrive, three of them in a row before a model answered,
// 101 of a jump's 114 seconds spent being told no, and a retry that a busy
// model did not refuse but served in 191 seconds. So a busy entry sits out for
// one minute, at the owner's word (it was ten, which left a whole list idle
// far longer than a busy spell lasts), and a Spent one until its reset; both sink
// to the BACK of the order rather than out of it: nothing above them answering
// means the guess is worth making after all, and a mark that has quietly
// expired must never be the thing that fails a turn.
//
// Unusable keeps its place, because its mark has no reset to wait for — it is
// cleared by the player fixing the entry (providerConfig.js) or by a later call
// simply working, and a provider that returned one 401 in a bad moment must be
// able to heal itself that way. So does Rate limited: a per-minute limit is
// over within the minute, and the mark is what a Settings row shows.
//
// DELIBERATELY IMPORT-FREE, like providerErrors.js: main.jsx makes the calls and
// cannot be unit-tested, and these rules are exactly what needs to be. The
// caller hands in the list, where entry states are kept, a clock, and one
// function that makes one call on one entry.

// Remembers entry states in memory, for the tests. The game keeps the real one
// in localStorage (providerConfig.js fallbackStateStore); both have this shape.
export const createMemoryStateStore = (initial = {}) => {
    const states = new Map(Object.entries(initial));
    return {
        get: (id) => states.get(id),
        set: (id, state) => { states.set(id, state); },
    };
};

const HOUR_MS = 60 * 60 * 1000;

// The Pacific wall clock at an instant, from the platform's own time-zone data,
// so the change to and from daylight saving is right without a table here.
let pacificFormat = null;
const pacificWallClockMs = (at) => {
    pacificFormat ??= new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Los_Angeles",
        hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    const part = Object.fromEntries(pacificFormat.formatToParts(new Date(at)).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part.year, part.month - 1, part.day, part.hour % 24, part.minute, part.second);
};

// Google resets the Gemini free tier at midnight Pacific time.
export const nextPacificMidnight = (at) => {
    try {
        const offsetAt = (instant) => pacificWallClockMs(instant) - Math.floor(instant / 1000) * 1000;
        const wall = new Date(pacificWallClockMs(at));
        const midnightWall = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + 1);
        // The offset at midnight can differ from the offset now (a change of
        // clocks in between), so settle it at the answer itself.
        const guess = midnightWall - offsetAt(at);
        return midnightWall - offsetAt(guess);
    } catch {
        // No time-zone data: midnight at UTC-8 is at worst an hour out.
        const day = 24 * HOUR_MS;
        return Math.floor((at - 8 * HOUR_MS) / day) * day + day + 8 * HOUR_MS;
    }
};

// When a Spent entry gets its next try. Other providers do not say when they
// reset, so an hour on, one request finds out.
const spentUntil = (entry, at) => (entry.provider === "gemini" ? nextPacificMidnight(at) : at + HOUR_MS);

// A Rate limited entry sits out this long unless the provider said.
export const SHORT_SKIP_MS = 60 * 1000;
// A busy one sits out this long: a 503 is the provider saying it is overloaded,
// and tonight's log showed that asking again in a minute gets the same answer,
// slowly (see the note at the top).
export const BUSY_SKIP_MS = 60 * 1000;

// Spent and Unusable are hard: the entry cannot answer. Spent also carries a
// reset, which is why orderToTry waits it out, and so does busy; a rate-limit
// skip is only advice, and says nothing about where a call starts.
const isAvailable = (state, at) => !state || (!state.unusable && !(state.spentUntil > at));
const isSkipped = (state, at) => Boolean(state && state.skipUntil > at);
const isBusy = (state, at) => Boolean(state && state.skipReason === "busy" && state.skipUntil > at);

// The mark a failure leaves on its entry, or null when the failure says nothing
// about the entry and the call should fail as it always did.
const markFor = (entry, failure, at, rateLimitPolicy) => {
    switch (failure?.kind) {
    case "spent": return { spentUntil: spentUntil(entry, at) };
    case "unusable": return { unusable: failure.reason || "failed" };
    case "busy": return { skipUntil: at + BUSY_SKIP_MS, skipReason: "busy" };
    // On "wait" the provider has already waited as long as it was going to;
    // moving on would spend the backups' allowance on a minute's pause.
    case "rateLimited": return rateLimitPolicy === "next"
        ? { skipUntil: at + (Number(failure.waitMs) > 0 ? Number(failure.waitMs) : SHORT_SKIP_MS), skipReason: "rate limited" }
        : null;
    default: return null;
    }
};

// Every entry, in list order — a task's own pick first, the rest from the top —
// except that a busy one waits at the back for its minute, and a Spent one
// behind that until its reset. A rate limited or Unusable entry does not move.
//
// Nothing is ever dropped. When everything else has failed, the call goes on to
// the busy entries, then the Spent ones, in the order they would otherwise have
// had.
const orderToTry = (entries, preferredEntryId, store, at) => {
    const pick = entries.find((candidate) => candidate.id === preferredEntryId);
    const ordered = pick ? [pick, ...entries.filter((candidate) => candidate !== pick)] : [...entries];
    const rank = (candidate) => {
        const state = store.get(candidate.id);
        if (state?.spentUntil > at) return 2;
        if (isBusy(state, at)) return 1;
        return 0;
    };
    // Array sort is stable, so two entries of the same rank keep the list order
    // the player put them in.
    return ordered.sort((left, right) => rank(left) - rank(right));
};

// What a Settings row says about its entry: ready, Spent (until when),
// Unusable (and why), or busy (back when), and when it last answered.
export const entryStatus = (state, at) => {
    const lastAnsweredAt = Number.isFinite(state?.lastAnsweredAt) ? state.lastAnsweredAt : null;
    if (state?.unusable) return { status: "unusable", reason: state.unusable, until: null, lastAnsweredAt };
    if (state?.spentUntil > at) return { status: "spent", reason: "", until: state.spentUntil, lastAnsweredAt };
    if (state?.skipUntil > at) return { status: "busy", reason: state.skipReason || "busy", until: state.skipUntil, lastAnsweredAt };
    return { status: "ready", reason: "", until: null, lastAnsweredAt };
};

// Can anything in the list answer right now, and if not, what comes back first?
// Asked before a time skip starts, so a turn is not spent finding out.
export const fallbackAvailability = ({ entries, store, now = Date.now }) => {
    const at = now();
    if (entries.some((candidate) => isAvailable(store.get(candidate.id), at))) {
        return { canAnswer: true, nextResetAt: null, nextEntry: null };
    }
    let nextEntry = null;
    let nextResetAt = null;
    for (const candidate of entries) {
        const until = store.get(candidate.id)?.spentUntil;
        if (Number.isFinite(until) && !store.get(candidate.id)?.unusable && (nextResetAt === null || until < nextResetAt)) {
            nextResetAt = until;
            nextEntry = candidate;
        }
    }
    return { canAnswer: false, nextResetAt, nextEntry };
};

// How a reset time is shown to the player: the clock time, in their own
// format. Shared by every message that says when a model comes back.
export const formatResetTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// What to tell the player when nothing in the list can answer: when the first
// Spent entry comes back, or what is wrong with the first Unusable one. The
// runner's error says it, and so does the time-skip gate before a turn starts.
export const describeUnavailable = ({ entries, store, now = Date.now, formatTime = formatResetTime }) => {
    const { nextResetAt, nextEntry } = fallbackAvailability({ entries, store, now });
    const unusable = entries.find((candidate) => store.get(candidate.id)?.unusable);
    if (nextEntry) return `Every model in your Fallback list has used its allowance for now. The first back is ${nextEntry.label}, at ${formatTime(nextResetAt)}.`;
    if (unusable) return `No model in your Fallback list can answer. ${unusable.label}: ${store.get(unusable.id).unusable}. Fix it in Settings → AI.`;
    return "No model in your Fallback list can answer. Add one in Settings → AI.";
};

// The error for a call that found nothing in the list able to answer. Carries
// `fallbackUnavailable` so the UI can tell it from an ordinary failure.
const unavailableError = (entries, store, now, formatTime, cause) => {
    const { nextResetAt, nextEntry } = fallbackAvailability({ entries, store, now });
    const error = new Error(describeUnavailable({ entries, store, now, formatTime }), cause ? { cause } : undefined);
    error.fallbackUnavailable = { nextResetAt, nextEntry };
    return error;
};

// `onMark` hears every mark (the Diagnostics log wants each one). `onSwitch`
// hears the entries THIS call found unable to answer on its way down — only
// those it marked itself, so two calls of one turn that both hit the same Spent
// entry tell the player once, not twice. It hears them whether the call then
// got an answer (`to` is the entry that gave it) or not (`to` is null): either
// way the calls after it start further down, and the player should know why.
//
// `canAttempt(entry)` is asked before each entry is tried: a reason (a string)
// means THIS request must not go to that entry — it cannot fit the model's
// context window (contextWindow.js) — and the runner moves on without sending
// anything, exactly as it would after the provider had refused it. The entry is
// not marked: it is the request that is too big, not the entry that is broken,
// and the next request may fit. When every entry is refused this way the call
// fails with `tooBigError(refused)` before a single request is spent.
//
// `serves(entry)` says whether the entry answers this kind of call at all. An
// Agent Connection answers only the tasks it names (ADR 0008), so every other
// call goes past it as though it were not in the list: no request, no mark, no
// notice to the player, and not counted as too big. It is not that the entry
// failed; it was never meant for this call.
export const NOT_SERVED_MESSAGE = "Nothing in your Fallback list answers this request. An Agent Connection answers time skips only, so add a Connection below it.";
// Why a Fallback list cannot host a shared game, whose every round the host's
// computer asks and no Agent Connection answers (providerConfig.js sharedRoundRefusal).
export const SHARED_GAME_NEEDS_AI_MESSAGE = "Hosting needs an AI on this computer to answer every round: add a Connection with an API key under Settings, AI.";
export const SHARED_GAME_AGENT_MESSAGE = "Your own Agent does not answer a shared game's rounds, and nothing else in your Fallback list can: add a Connection with an API key under Settings, AI, to host.";

export async function runWithFallback({
    entries: listed,
    serves = null,
    preferredEntryId,
    store,
    now = Date.now,
    rateLimitPolicy = "next",
    onChunk,
    attempt,
    canAttempt = null,
    tooBigError = null,
    onMark,
    onSwitch,
    formatTime = formatResetTime,
}) {
    const entries = typeof serves === "function" ? listed.filter((candidate) => serves(candidate)) : listed;
    if (listed.length && !entries.length) throw new Error(NOT_SERVED_MESSAGE);
    let lastError = null;
    let lastTransportError = null;
    const skipped = [];
    const refused = [];
    const fail = (error) => {
        if (skipped.length) onSwitch?.({ skipped, to: null });
        return error;
    };
    const order = orderToTry(entries, preferredEntryId, store, now());
    if (!order.length) throw unavailableError(entries, store, now, formatTime, null);
    const refusalFor = (candidate) => (typeof canAttempt === "function" ? canAttempt(candidate) : "");
    // A backup that could really take this request: one this request fits,
    // that is not Spent, Unusable or sitting out a busy spell. Those still get
    // their turn at the back, but a busy entry above them must not give up its
    // retries on their account — it would hand over to nothing.
    const couldAnswer = (candidate) => {
        const state = store.get(candidate.id);
        const at = now();
        return isAvailable(state, at) && !isBusy(state, at) && !refusalFor(candidate);
    };
    let tried = 0;
    for (const [index, candidate] of order.entries()) {
        const refusal = refusalFor(candidate);
        if (refusal) {
            const failure = { kind: "tooBig", reason: String(refusal) };
            refused.push({ entry: candidate, reason: String(refusal) });
            skipped.push({ entry: candidate, failure });
            onMark?.({ entry: candidate, failure, state: null });
            continue;
        }
        tried += 1;
        // Once any of a streamed reply has reached the player, a failure is
        // theirs to retry: a different model picking the reply up halfway
        // through would read as a glitch.
        let answerStarted = false;
        const context = {
            // Whether anything after this entry could take the request. With a
            // backup, a busy or rate-limited entry hands over at once; without
            // one it keeps its full retries (shouldRetryProviderFailure).
            canFallBack: order.slice(index + 1).some(couldAnswer),
            onChunk: typeof onChunk === "function"
                ? (delta, full) => { answerStarted = true; onChunk(delta, full); }
                : undefined,
        };
        try {
            const result = await attempt(candidate, context);
            // It answered, so whatever it was waiting out is over.
            store.set(candidate.id, { lastAnsweredAt: now() });
            if (skipped.length) onSwitch?.({ skipped, to: candidate });
            return { result, entry: candidate };
        } catch (error) {
            const failure = error?.providerFailure;
            if (failure?.kind === "busy" && failure.reason === "could not be reached") lastTransportError = error;
            // The player sent a request waiting on their own Agent on to the
            // next entry (Use API key, ADR 0008). Nothing failed: no mark, no
            // notice, just the next entry.
            if (failure?.kind === "passedOn") {
                lastError = error;
                continue;
            }
            // The model refused the request as too big for its window. Not a
            // mark on the entry (the next request may fit), but a reason to try
            // the next entry, whose window may be larger.
            if (failure?.kind === "tooBig" && !answerStarted) {
                refused.push({ entry: candidate, reason: failure.reason || "too big for its context window" });
                skipped.push({ entry: candidate, failure });
                onMark?.({ entry: candidate, failure, state: null });
                lastError = error;
                continue;
            }
            const mark = markFor(candidate, failure, now(), rateLimitPolicy);
            if (mark) {
                const at = now();
                const before = store.get(candidate.id);
                // Another call of the same turn may have got there first, but an
                // escalation from temporary busy/rateLimited to spent/unusable must still report.
                const alreadyMarked = mark.unusable
                    ? Boolean(before?.unusable)
                    : mark.spentUntil
                        ? Number(before?.spentUntil) > at
                        : (!isAvailable(before, at) || isSkipped(before, at));
                store.set(candidate.id, { ...before, ...mark });
                if (!alreadyMarked) {
                    skipped.push({ entry: candidate, failure });
                    onMark?.({ entry: candidate, failure, state: mark });
                }
            }
            if (!mark || answerStarted) throw fail(error);
            lastError = error;
        }
    }
    // Nothing was even sent: every entry was refused for size before the call.
    if (!tried && refused.length && typeof tooBigError === "function") throw fail(tooBigError(refused));
    // Everything is Spent or Unusable: say when the list comes back. When the
    // last hope was only busy, its own message says that better.
    if (!fallbackAvailability({ entries, store, now }).canAnswer) throw fail(unavailableError(entries, store, now, formatTime, lastError));
    // A missing local setup on a backup must not conceal a real connection
    // failure. Its own entry still carries the setup mark in Settings.
    if (lastTransportError && lastError?.providerFailure?.kind === "unusable" &&
        ["no API key", "no endpoint set", "no model set"].includes(lastError.providerFailure.reason)) throw fail(lastTransportError);
    // The last thing that went wrong: for a request refused everywhere for its
    // size, the provider's own context-window message.
    throw fail(lastError ?? (typeof tooBigError === "function" && refused.length ? tooBigError(refused) : new Error("No model in your Fallback list answered.")));
}