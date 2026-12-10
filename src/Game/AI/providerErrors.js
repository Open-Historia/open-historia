// Reading the error a provider sends INSTEAD of an answer, and turning it into
// something the player can act on.
//
// A provider under load does not always answer with an HTTP 503. The busy ones
// answer 200, open an event stream, and put the refusal inside it:
//
//   {"error":{"message":"Service temporarily overloaded","type":"service_unavailable","code":503}}
//
// main.jsx's status-code retry never sees that — the status was 200 — and
// neither did anything else: the frame carried no content delta, so the reply
// came back empty and the player was told their model might be out of context
// and to try a shorter message. It was none of those things. The provider was
// busy, and waiting five seconds would have fixed it.
//
// DELIBERATELY IMPORT-FREE, the same as advisorBlocks.js: nothing in main.jsx
// can be unit-tested (it reaches settings, fetch and the DOM), and deciding
// whether a provider is merely busy is exactly the kind of string handling that
// needs to be.

// The human-readable part of an error payload, whatever shape it arrived in.
// Gateways disagree on which field carries the text, and some send a bare
// string, so try each in the order they are worth showing.
export const errorPayloadText = (error) => {
    if (!error) return "";
    if (typeof error === "string") return error.trim();
    return String(error.message ?? error.detail ?? error.type ?? error.code ?? "").trim();
};

// What a failed response's body says, for the message the player reads; the
// caller's own words (`fallback`) when it says nothing. `payload` is the parsed
// body, or { rawText } when it was not JSON (main.jsx readErrorPayload).
export const extractErrorMessage = (payload, fallback) => {
    if (!payload) return fallback;
    if (typeof payload === "string" && payload.trim()) return describeHtmlErrorPage(payload, fallback) || payload.trim();
    if (payload.error?.message) return payload.error.message;
    if (payload.message) return payload.message;
    // { "error": "model 'x' not found" }: Ollama, koboldcpp and the game's own
    // relay say it as a plain string, which used to be dropped for the fallback
    // (a relayed "ECONNREFUSED" read "…is busy right now"). After `message`,
    // which is the detail when a gateway sends both
    // ({ "error": "Bad Request", "message": "…" }).
    if (typeof payload.error === "string" && payload.error.trim()) return payload.error.trim();
    if (typeof payload.rawText === "string" && payload.rawText.trim()) {
        return describeHtmlErrorPage(payload.rawText, fallback) || payload.rawText.trim();
    }
    return fallback;
};

// Deliberately generous. A wrong guess here costs one extra request five seconds
// later; a missed one costs the player their turn and tells them to go and debug
// a model that was never the problem.
//
// What decides is what the provider's JSON says it is: the HTTP status, its
// error code, type or status. The words of its message are read only after
// those, for the providers that send nothing else (a third party's protocol
// text, never the game's): the HTTP reason phrases ("Service Unavailable",
// "Too Many Requests"), Anthropic's and Gemini's "Overloaded", a gateway's
// "rate limit", and DeepSeek's mid-stream "Please try again later" refusal,
// which carries no code at all.
const BUSY_ERROR_CODES = new Set([
    "429", "502", "503", "504", "529",
    "service_unavailable", "unavailable", "overloaded", "overloaded_error",
    "rate_limit_error", "rate_limit_exceeded", "resource_exhausted", "capacity_exceeded",
]);

const BUSY_ERROR_TEXT = /overloaded|too many requests|rate.?limit|temporarily unavailable|service unavailable|currently unavailable|try again later|server is busy/i;

// The parameter an OpenAI-shaped error names (`"param": "temperature"`), from
// the parsed body or its `error` field; "" when it names none.
export const errorParamOf = (payload) => {
    const error = payload && typeof payload === "object" ? (payload.error && typeof payload.error === "object" ? payload.error : payload) : null;
    return String(error?.param ?? "").trim().toLowerCase();
};

// Was this the provider being busy, rather than anything wrong with the request?
// Checked against the code/type/status fields first (Anthropic's
// "overloaded_error", Gemini's "UNAVAILABLE", the OpenAI-shaped
// "service_unavailable"), then against the message text, which is all some
// gateways send.
export const isBusyErrorPayload = (error) => {
    if (!error || isQuotaExhaustedPayload(error)) return false;
    if (typeof error === "object") {
        for (const key of ["code", "type", "status"]) {
            const value = String(error[key] ?? "").toLowerCase();
            if (value && BUSY_ERROR_CODES.has(value)) return true;
        }
    }
    return BUSY_ERROR_TEXT.test(errorPayloadText(error));
};

// ---------------------------------------------------------------------------
// Telling a rate limit apart from a spent quota
// ---------------------------------------------------------------------------
//
// HTTP 429 is two completely different situations wearing the same status code:
//
//   Rate limited — too many requests in the last minute. Waiting fixes it. This
//                  is what a free-tier key hits constantly, and it is the common
//                  case by a wide margin.
//   Quota spent  — the daily allowance or the billing balance is gone. Waiting
//                  fifteen seconds fixes nothing, so failing fast is kinder than
//                  three retries that cannot possibly succeed.
//
// Gemini answered BOTH with the same fatal "your balance or quota appears to be
// exhausted" and never retried, so a single per-minute trip on the free tier
// cost the player a whole timeline jump and dropped them to canned events —
// while every other provider simply retried the same status code.
//
// Default to RETRYABLE. A wrong guess here costs one wasted request; the
// opposite costs a turn.

// The codes that say the allowance or the balance is gone (OpenAI's).
const QUOTA_SPENT_CODES = new Set(["insufficient_quota", "billing_hard_limit_reached", "billing_not_active"]);

// Matched against the whole serialized error, because the decisive evidence is
// often not in `message` at all but in Google's quota id
// ("GenerateRequestsPerDayPerProjectPerModel-FreeTier"). No trailing \b: the ids
// are camelCase, so "PerDay" has to match inside "PerDayPerProject". The words
// are read only where no quota id or code says it: Anthropic's "credit balance
// is too low" (a 400 invalid_request_error with nothing else), and the per-day
// or per-minute windows gateways name only in their message.
const QUOTA_SPENT_TEXT =
    /per\s*-?\s*day|\bdaily\b|billing|payment|credit balance|insufficient[_ ]?quota|plan and billing/i;
const RATE_LIMITED_TEXT =
    /per\s*-?\s*minute|per\s*-?\s*second|\brpm\b|too many requests|rate.?limit/i;

const errorHaystack = (error) => {
    if (!error) return "";
    if (typeof error === "string") return error;
    try {
        return JSON.stringify(error.error ?? error);
    } catch {
        return errorPayloadText(error.error ?? error);
    }
};

// Google's own quota ids ("GenerateRequestsPerDayPerProjectPerModel-FreeTier"),
// wherever they sit in the payload.
const quotaIdsOf = (node, found = [], depth = 0) => {
    if (!node || typeof node !== "object" || depth > 6) return found;
    for (const [field, value] of Object.entries(node)) {
        if (field === "quotaId" && typeof value === "string") found.push(value);
        else quotaIdsOf(value, found, depth + 1);
    }
    return found;
};

// Is this 429 the kind that waiting will NOT fix? Only then is it worth failing
// the turn over.
export const isQuotaExhaustedPayload = (error) => {
    // The quota id, when there is one, is the answer: Google names the window
    // that ran out. Everything else in its 429 is boilerplate that says both
    // things at once — every one, per-day included, carries a "retry in 47s"
    // hint and links to ".../rate-limits" — and the wording below once read a
    // spent day as a one-minute pause and left the list waiting on it.
    const quotaIds = quotaIdsOf(typeof error === "object" ? error : null);
    if (quotaIds.some((id) => /PerDay/i.test(id))) return true;
    if (quotaIds.length && quotaIds.every((id) => /PerMinute|PerSecond/i.test(id))) return false;
    const node = error && typeof error === "object" ? (error.error && typeof error.error === "object" ? error.error : error) : null;
    if (node && ["code", "type"].some((key) => QUOTA_SPENT_CODES.has(String(node[key] ?? "").toLowerCase()))) return true;
    // No quota id: judge the words, minus any URL (a help link to a "rate-limits"
    // page says nothing about which limit this was).
    const haystack = errorHaystack(error).replace(/https?:\/\/[^\s"\\]+/g, " ");
    if (!haystack.trim()) return false;
    // A per-minute limit that also happens to mention billing boilerplate ("check
    // your plan and billing details" is in Gemini's generic 429 blurb) is still a
    // per-minute limit, so the retryable signal wins the tie.
    if (RATE_LIMITED_TEXT.test(haystack)) return false;
    return QUOTA_SPENT_TEXT.test(haystack);
};

// ---------------------------------------------------------------------------
// Sorting a failed call for the Fallback list
// ---------------------------------------------------------------------------
//
// The Fallback list (fallbackRunner.js) moves a call down to the next entry
// only for failures that say something about the ENTRY: its allowance is Spent,
// it is Unusable (a bad key, a model the provider does not know), or it is
// Rate limited or busy for the moment — and for one that says something about
// the REQUEST: it is too big for this model's context window ("tooBig"), which
// the next entry's larger window may take. Everything else is "other" and is
// never a reason to change model: a malformed answer is the task runner's
// business, not the list's.
export const classifyProviderFailure = ({ status, payload } = {}) => {
    const error = payload?.error ?? payload;
    const code = Number(status) || Number(error?.code) || (String(error?.status ?? "").toUpperCase() === "RESOURCE_EXHAUSTED" ? 429 : 0);
    const text = errorPayloadText(error) || String(payload?.rawText ?? "");
    // First: it is not the entry's fault, and the next entry may fit it. The
    // wording is kept — contextWindow.js reads the numbers out of it.
    if (isContextWindowErrorPayload(error)) return { kind: "tooBig", reason: text };
    if (isQuotaExhaustedPayload(payload)) return { kind: "spent", reason: "used today's allowance" };
    if (code === 429) return { kind: "rateLimited", reason: "rate limited", waitMs: retryDelayMsFromPayload(payload) };
    if (code === 401 || code === 403 || saysBadKey(error) || BAD_KEY_TEXT.test(text)) return { kind: "unusable", reason: `key rejected (${code || "no status"})` };
    if (saysModelNotFound(error) || MODEL_NOT_FOUND_TEXT.test(text)) return { kind: "unusable", reason: `model not found (${code || "no status"})` };
    if (code === 404) return { kind: "unusable", reason: "not found (404): check the endpoint address" };
    if (BUSY_HTTP_STATUSES.has(code) || isBusyErrorPayload(error)) return { kind: "busy", reason: "busy" };
    return { kind: "other", reason: text };
};

// Whether a provider should ask the same entry again, or give up and let the
// Fallback list move on. Shared by every provider path so they agree:
//
//   Spent, Unusable, other — never; waiting fixes none of them.
//   Busy — never while there is a backup: the next entry answers at once, and
//          the next call starts at the top again, by when the spell is usually
//          over (fallbackRunner.js).
//   Rate limited — the same, unless the player chose to wait (Settings → AI,
//                  "wait"; the default is "next").
//
// With no entry left to fall back to, busy and Rate limited keep the full retry
// count they had before the list existed: giving up early then would only lose
// the turn sooner.
export const shouldRetryProviderFailure = ({ failure, attempt, retries, canFallBack, rateLimitPolicy } = {}) => {
    const kind = failure?.kind;
    if (kind !== "busy" && kind !== "rateLimited") return false;
    if (attempt >= retries) return false;
    if (!canFallBack) return true;
    return kind === "rateLimited" && rateLimitPolicy === "wait";
};

// 529 is Anthropic's own status for overloaded_error.
const BUSY_HTTP_STATUSES = new Set([502, 503, 504, 529]);

// The codes each provider puts on a bad key: OpenAI's code, Anthropic's type,
// and the reason in Google's ErrorInfo (Gemini says a bad key with a 400, so
// the status alone is not enough).
const BAD_KEY_CODES = new Set(["invalid_api_key", "authentication_error", "api_key_invalid", "api_key_expired"]);
const errorNodeOf = (error) => (error && typeof error === "object" ? error : null);
const googleReasonsOf = (error) => (Array.isArray(errorNodeOf(error)?.details) ? error.details : [])
    .map((detail) => String(detail?.reason ?? "").toLowerCase())
    .filter(Boolean);
const saysBadKey = (error) => {
    const node = errorNodeOf(error);
    if (!node) return false;
    return ["code", "type"].some((key) => BAD_KEY_CODES.has(String(node[key] ?? "").toLowerCase()))
        || googleReasonsOf(node).some((reason) => BAD_KEY_CODES.has(reason));
};
// And a model that does not exist: OpenAI's code, Anthropic's type.
const MODEL_NOT_FOUND_CODES = new Set(["model_not_found", "not_found_error"]);
const saysModelNotFound = (error) => {
    const node = errorNodeOf(error);
    return Boolean(node) && ["code", "type"].some((key) => MODEL_NOT_FOUND_CODES.has(String(node[key] ?? "").toLowerCase()));
};

// The words, for a gateway that sends no code: Gemini's "API key not valid",
// and OpenAI's and Anthropic's "Incorrect API key" / "invalid x-api-key" passed
// on by proxies without their status.
const BAD_KEY_TEXT = /api key not valid|invalid api key|incorrect api key|invalid x-api-key|invalid_api_key|api key expired/i;

// The same for a model the server does not have, where no code says it:
// Gemini's "is not found for API version", OpenAI-compatible servers' "does not
// exist", Ollama's "model 'x' not found".
// Model ids carry dots ("gemini-3.5-flash"), so the gap may too.
const MODEL_NOT_FOUND_TEXT = /model_not_found|\bmodels?\b[^\n]{0,100}?\b(?:not found|does not exist|is not supported for generateContent)|no such model|unknown model/i;

// Google answers a 429 with a RetryInfo telling you exactly how long to wait:
//   {"error":{"details":[{"@type":".../google.rpc.RetryInfo","retryDelay":"35s"}]}}
// Honouring it beats a fixed 15s guess in both directions. Returns null when the
// provider did not say, so the caller keeps its own default.
export const retryDelayMsFromPayload = (error) => {
    const haystack = errorHaystack(error);
    if (!haystack) return null;
    const match = /"retry(?:_?delay|-?after)"\s*:\s*"?(\d+(?:\.\d+)?)s?"?/i.exec(haystack);
    if (!match) return null;
    const seconds = Number(match[1]);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    // Cap it: a provider asking for an hour is telling you to give up, not to
    // hold a jump open that long.
    return Math.min(Math.round(seconds * 1000), 120000);
};

// ---------------------------------------------------------------------------
// The model wrote words instead of calling the tool
// ---------------------------------------------------------------------------
//
// main.jsx already recovers from "it spent its whole budget reasoning", but that
// test reads the `reasoning` / `reasoning_content` DELTA FIELDS. Plenty of
// models put their chain of thought straight into `content` instead, which is
// indistinguishable from an answer by field alone.
//
// Field report: an NVIDIA model on openai-compatible fell back on 3 of 4 turns
// against a round-356 save. Every jump came back with viaToolCall:false and text
// like:
//
//   "We need to produce JSON with events between 2032-11-15 and 2033-02-13...
//    We must produce events with dates spread across period. Probably 11 events.
//    We need to include projectOps for each project that needs decision..."
//
// It planned until the budget ran out and never emitted the call. Both attempts
// were spent on it, so the turn fell back to canned events. Its small-schema task
// (idleDiplomacy) succeeded every time, so the model is capable — it is the size
// of the jump contract that tips it into deliberating.
//
// This is judged only where the call asked for a structured answer and no tool
// call came back, so any text is ALREADY a failure. What it is decided by is
// the reply's structure, never its language: text with nothing in it that
// could hold a JSON payload is no answer, whether it is a plan, an apology or a
// story, and whatever language it is written in. It used to be decided by an
// English planning register ("we need to", "let me"), so a model deliberating
// in French or Chinese was never given the step down, and an English one
// writing its events as prose was not either.

/**
 * Where a structured answer was asked for and no tool call came back: is the
 * text words with no payload in them?
 *
 * Returns false for empty text, and for anything that might carry a payload —
 * a fenced block, a brace or a bracket, whole or cut off — because that is the
 * tolerant-parsing path's job (jsonSalvage.js), not this one, and asking again
 * would throw away an answer it could salvage.
 */
export const isProseWithoutPayload = (text) => {
    const body = String(text ?? "").trim();
    if (!body) return false;
    return !(body.includes("```") || body.includes("{") || body.includes("["));
};

// What to add to the system prompt for the one retry. Deliberately blunt and
// short: the model has already read a very long contract and talked itself out
// of answering, so this has to cut through rather than add nuance.
export const TOOL_CALL_INSISTENCE =
    "\n\nCRITICAL: Do NOT think out loud, plan, or explain. Do not write any prose at all. "
    + "Your entire response must be a single call to the provided function. "
    + "Begin the function call immediately.";

// Says whose fault it is, which is the whole point: the previous message sent
// the player off to shorten their question and check their model was healthy,
// and none of that would have helped.
export const busyProviderMessage = (providerLabel, detail, retried) =>
    `${providerLabel} is overloaded right now${detail ? ` — it said: ${detail}` : ""}. `
    + (retried ? "It was still busy when the request was retried five seconds later. " : "")
    + "Nothing is wrong with your game, your model or your message — the provider is under load. Retry in a moment.";

// Not busy, but still an error rather than an answer: quote it rather than
// guessing at a cause.
export const providerErrorReplyMessage = (providerLabel, detail) =>
    `${providerLabel} returned an error instead of a reply${detail ? `: ${detail}` : ""}.`;

// A structured task asked for a tool call and got back nothing at all — no call,
// no text — except the provider's own error inside the stream. The providers retry
// a busy one once; if it is still refusing after that, THIS is what to throw.
//
// Every tool path used to return an empty answer here instead. The task runner
// then logged the provider as having "answered" with 0 characters, told the model
// its reply "did not contain parseable JSON", and re-sent the whole prompt at once
// to a provider that had just said it was overloaded. A DeepSeek V4 Flash field
// report lost two held turns and a jump to exactly that, each one following a
// "reported ... mid-stream; retrying once" warning a few minutes earlier.
//
// `providerRefusal` is how the task runner tells this apart from a real failure:
// there was no answer to correct, so it spends its second attempt re-asking — after
// a proper pause when the provider said it was busy — rather than falling back.
export const toolStreamRefusalError = (providerLabel, error, retried) => {
    const detail = errorPayloadText(error);
    const busy = isBusyErrorPayload(error);
    const refusal = new Error(busy
        ? busyProviderMessage(providerLabel, detail, retried)
        : providerErrorReplyMessage(providerLabel, detail));
    refusal.providerRefusal = { busy, detail };
    // And for the Fallback list: busy after the provider's one retry moves the
    // call to the next entry.
    refusal.providerFailure = classifyProviderFailure({ payload: error });
    return refusal;
};

// ---------------------------------------------------------------------------
// The connection, not the provider
// ---------------------------------------------------------------------------
//
// A server that cannot be reached, or a connection that drops while the answer
// is arriving, is neither the provider being busy nor the model misbehaving,
// and used to be reported as one or the other. A player's log has both. Their
// local model's server went down in the middle of a skip: the answer being read
// failed as a bare "network error" (so the turn's report blamed "the provider
// URL, API key or model name"), and every call after it was told the server was
// "busy" and waited fifteen seconds twice over before saying so, because the
// game's relay reports a refused connection with the status a busy gateway uses.
//
// For the Fallback list both are the mark it has always had for a server the
// browser could not reach (main.jsx asUnreachable): the entry sits out and the
// call goes on to the next one, with no wait and no second try on this one.
export const couldNotBeReached = () => ({ kind: "busy", reason: "could not be reached" });

// fetch() itself failing: the server could not be reached at all. Matched on
// the browsers' own wording, so a TypeError from a bug in the game is never
// mistaken for one. An error that already carries the mark is one too. The
// browser gives fetch's network TypeError no code, only these words, the same
// in every locale (Chromium's "Failed to fetch", Firefox's "NetworkError when
// attempting to fetch resource.", Safari's "Load failed", Node's "fetch failed").
const UNREACHABLE_TEXT = /failed to fetch|fetch failed|networkerror|network error|load failed|network request failed|error in (?:input|body) stream/i;
export const isUnreachableError = (error) => {
    for (let cur = error, depth = 0; cur && depth < 4; cur = cur.cause, depth += 1) {
        if (cur?.providerFailure?.reason === "could not be reached") return true;
        if (cur instanceof TypeError && UNREACHABLE_TEXT.test(String(cur.message))) return true;
    }
    return false;
};

// The same thing happening later: fetch() had answered, and the connection
// broke while the body was being read. Chromium words that "network error" and
// Firefox "Error in input stream" (or "body stream"). The list above knew
// neither, so a model whose server went down mid-answer left no mark at all.
const BROKEN_BODY_TEXT = /^network error$|^error in (?:input|body) stream$/i;
export const isBrokenBodyError = (error) => {
    for (let cur = error, depth = 0; cur && depth < 4; cur = cur.cause, depth += 1) {
        if (cur instanceof TypeError && BROKEN_BODY_TEXT.test(String(cur.message).trim())) return true;
    }
    return false;
};

// The connection closed while the answer was still arriving. What the player
// reads, whichever way it showed: a body that failed to read partway, or a
// stream that ended before the provider said it had finished and left a
// structured answer short or no answer at all (a reply in words is kept:
// toolResponsePayload.js unmarkedEndVerdict).
export const CONNECTION_CLOSED_MESSAGE = "The connection closed before the model finished its answer.";

// `connectionClosed` lets the task runner say so in the turn's report instead
// of the note it writes for a request that never got an answer at all.
export const connectionClosedError = (cause) => {
    const error = new Error(CONNECTION_CLOSED_MESSAGE, cause ? { cause } : undefined);
    error.providerFailure = couldNotBeReached();
    error.connectionClosed = true;
    return error;
};

// A body that should be one JSON object and is not, because it stops partway
// or never starts: the buffered form of the same closed connection. Anything
// else that fails to parse (a complete object a gateway got wrong, plain text)
// is left to say what it always said.
export const isCutOffJsonBody = (text) => {
    const body = String(text ?? "").trim();
    return !body || (/^[{[]/.test(body) && !/[}\]]$/.test(body));
};

// ---------------------------------------------------------------------------
// The model ran into its output limit
// ---------------------------------------------------------------------------
//
// Every provider says so on the answer itself: finish_reason "length" (OpenAI
// and everything shaped like it), finishReason "MAX_TOKENS" (Gemini),
// stop_reason "max_tokens" (Anthropic). Nothing read it. A structured answer
// cut there does not parse, the task runner told the model its JSON was invalid
// and asked for it again under the same limit, and it was cut at the same
// place: the same log has a local server's replies stopping mid-sentence at
// about 4,100 characters time after time, two requests spent on each.
//
// `data` is the envelope as the provider sent it or as streamAssembly.js
// rebuilt it. The answer is still handed back: text that holds a whole JSON
// payload is used as it always was, and what to do with one that does not is
// the caller's to decide (gameplay.js runJsonTask stops instead of asking again).
export const stoppedAtOutputLimit = (data) =>
    data?.choices?.[0]?.finish_reason === "length"
    || data?.candidates?.[0]?.finishReason === "MAX_TOKENS"
    || data?.stop_reason === "max_tokens";

// What the player reads when such an answer could not be used.
export const OUTPUT_LIMIT_MESSAGE = "The model stopped at its output limit before it finished its answer.";

// What the player reads when a structured task's reply was the model's
// reasoning and nothing else: no tool call, no content, and no answer anywhere
// in what it thought. The reader used to be handed the reasoning as if it were
// the answer, and the player was told "$.events is required."
export const REASONING_ONLY_MESSAGE = "The model wrote only its reasoning and no answer.";
// A visible textual reply that did not parse is NOT evidence that the model
// returned only reasoning. In particular, a JSON-looking (possibly truncated)
// time-skip reply must not be misdiagnosed as an absent answer.
export const UNPARSEABLE_STRUCTURED_TEXT_MESSAGE = "The model returned text, but no complete parseable JSON answer or tool arguments were found.";
// What stands above that reasoning where a report prints the rejected reply,
// so nobody reads the model's planning as the answer it gave.
export const REASONING_ONLY_NOTE = "(the model wrote no answer; this is its reasoning)";

// The server never answered: nothing is listening at the address, the name
// does not resolve, the connection was refused or reset. `server` is its
// address as the player entered it and `reason` what the connection reported
// (ECONNREFUSED, ENOTFOUND), which between them say which of those it was.
export const unreachableServerMessage = (server, reason) => {
    return `${server} could not be reached (${reason}). Check that the AI server is running and that its address in Settings → AI is right.`;
};

export const unreachableServerError = (server, reason) => {
    const error = new Error(unreachableServerMessage(server, reason));
    // Keep the upstream transport code separately from the fallback policy.
    error.transportCode = reason;
    error.providerFailure = couldNotBeReached();
    return error;
};

// A web page where an API reply should be. It means the endpoint address points
// at a website rather than its API: a gateway's own 404 page, a login screen, a
// proxy's error page, or — when the address has no http(s):// — the game's own
// server answering "Cannot POST /inference.example.com/v1/chat/completions".
//
// The page used to become the error message verbatim. A field report's log
// carried a 10 KB Next.js 404 page in every failed call, a dozen times over,
// until the log had nearly spent its whole 1 MB budget on one misconfigured
// endpoint — and the player saw a wall of markup rather than "check the address".
//
// Returns "" for anything that is not an HTML page, so callers fall back to
// what they did before.
const HTML_PAGE_START = /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|head|body)\b/i;

const decodeBasicEntities = (text) => text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#x27;|&#39;|&apos;/gi, "'");

export const describeHtmlErrorPage = (text, fallback) => {
    const body = String(text ?? "");
    if (!HTML_PAGE_START.test(body)) return "";
    // What a person would read on the page: no head (its title is usually the
    // site's marketing line), no scripts or styles, no tags.
    const visible = decodeBasicEntities(body
        .replace(/<head\b[\s\S]*?<\/head>/gi, " ")
        .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, " ")
        .replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
    const title = decodeBasicEntities(body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "")
        .replace(/\s+/g, " ")
        .trim();
    const quoted = (visible || title).slice(0, 160);
    return `${fallback ? `${fallback}: ` : ""}the endpoint answered with a web page instead of an API reply`
        + `${quoted ? ` ("${quoted}${(visible || title).length > 160 ? "…" : ""}")` : ""}. `
        + "Check the endpoint address in Settings — it should be the provider's API base URL, "
        + "starting with https:// and usually ending in /v1.";
};

// Did the provider reject the request because it was STREAMED (rather than for
// anything about its content)? Tool calls stream so a long timeline jump keeps
// the connection warm, but a few gateways refuse stream and tools together, and
// some self-hosted backends refuse streaming outright. Recognising that lets the
// call retry buffered instead of degrading out of tool mode — losing a keep-alive
// is much cheaper than losing structured output.
//
// Anchored on the word "stream" so an unrelated "not supported" (a model that
// cannot do tools at all) still falls through to the structured-output ladder.
const STREAM_REFUSAL_TEXT =
    /stream\w*[^.]{0,80}(?:not\s+support|unsupported|not\s+allowed|not\s+enabled|not\s+available|must\s+be|cannot|can't)/i;
const STREAM_REFUSAL_PARAM =
    /(?:not\s+support|unsupported|invalid|unknown|unrecognized)[^.]{0,80}\bstream\w*/i;
// "This deployment cannot stream responses" — the negation leads, and `stream` is
// the verb rather than the parameter name.
const STREAM_REFUSAL_VERB =
    /(?:cannot|can't|can not|does\s+not|doesn't|will\s+not|won't|unable\s+to)[^.]{0,40}\bstream/i;

// `payload`, when the caller has the parsed body: an OpenAI-shaped refusal names
// the parameter it refused (`"param": "stream"`), which decides without the
// words. The words are read for the gateways and self-hosted servers that send
// only a message.
export const isStreamingRefusal = (message, payload = null) => {
    if (errorParamOf(payload) === "stream") return true;
    const text = errorPayloadText(message);
    if (!text || !/stream/i.test(text)) return false;
    return STREAM_REFUSAL_TEXT.test(text) || STREAM_REFUSAL_PARAM.test(text) || STREAM_REFUSAL_VERB.test(text);
};

// The opposite complaint, and the reason Anthropic tool calls stream at all: the
// Messages API REFUSES a non-streaming request whose max_tokens implies a long
// generation, and the game sends max_tokens 64000 uncapped. That 400 arrives
// before any tokens are generated, and the existing max_tokens recovery in
// main.jsx only matches ceiling errors ("max_tokens: X > Y"), so without this the
// whole turn fell through to canned events. Anthropic says it only in words
// ("Streaming is strongly recommended for operations that may take longer than
// 10 minutes", a 400 invalid_request_error), so the words are read.
const STREAM_REQUIRED_TEXT =
    /streaming\s+is\s+(?:strongly\s+)?(?:required|recommended)|(?:must|should)\s+(?:be\s+)?use\s+streaming|use\s+streaming|stream\w*\s*[:=]\s*true|long[- ]running[^.]{0,60}stream/i;

export const isStreamingRequired = (message) => {
    const text = errorPayloadText(message);
    if (!text || !/stream/i.test(text)) return false;
    return STREAM_REQUIRED_TEXT.test(text);
};

// Did the provider reject the request because it carried a TEMPERATURE? OpenAI
// names the parameter (`"param": "temperature"`); Anthropic says it only in its
// message ("`temperature` may only be set to 1 when thinking is enabled",
// "`temperature` is deprecated for this model"), which is read where no
// parameter is named.
const TEMPERATURE_REFUSAL =
    /temperature[^.]{0,80}(?:not\s+support|unsupported|deprecated|not\s+allowed|not\s+enabled|not\s+available|must\s+be|may\s+only|can\s+only|only\s+(?:be\s+set|(?:the\s+)?default)|cannot|can't|invalid)|(?:not\s+support|unsupported|unsupported\s+value|invalid|unknown|unrecognized)[^.]{0,80}\btemperature/i;

export const isTemperatureRefusal = (message, payload = null) => {
    if (errorParamOf(payload) === "temperature") return true;
    const text = errorPayloadText(message);
    if (!text || !/temperature/i.test(text)) return false;
    return TEMPERATURE_REFUSAL.test(text);
};

// ---------------------------------------------------------------------------
// The request does not fit the model's context window
// ---------------------------------------------------------------------------
//
// A gateway can say so as a 400 with a code — or, some do, as a perfectly
// normal 200 whose "answer" is the sentence: "Context window exceeded. Your
// conversation has 0 tokens but the maximum is 4096." That used to reach the
// player as "Response did not contain parseable JSON", which sent them hunting
// for a parsing bug in a model that was never asked anything it could answer.
// No retry can help: the retry carries the failed answer too, so it is longer.
// The code decides where there is one (OpenAI's context_length_exceeded); the
// words are read for those that send only them: Anthropic's "prompt is too
// long" and Gemini's "input token count ... exceeds the maximum number of
// tokens" (both a generic 400), and a gateway's 200 body.
const CONTEXT_WINDOW_CODES = new Set([
    "context_length_exceeded", "context_window_exceeded", "max_tokens_exceeded",
    "prompt_too_long", "invalid_prompt_length", "input_too_long",
]);
const CONTEXT_WINDOW_TEXT = /context[ _-]?(?:window|length|size)|maximum context|too many tokens|token limit|prompt is too long|input is too long|reduce the (?:message|prompt|input) length|exceeds? (?:the )?(?:model'?s )?(?:maximum )?(?:number of )?(?:input )?tokens|(?:maximum|max) (?:input|prompt) (?:length|tokens|size)/i;

export const isContextWindowErrorPayload = (error) => {
    if (!error) return false;
    if (typeof error === "object") {
        for (const key of ["code", "type"]) {
            const value = String(error[key] ?? "").toLowerCase();
            if (value && CONTEXT_WINDOW_CODES.has(value)) return true;
        }
    }
    return CONTEXT_WINDOW_TEXT.test(errorHaystack(error));
};

// A 200 whose text IS the refusal rather than an answer. Short on purpose: a
// real answer that happens to discuss context windows is thousands of
// characters long.
export const isContextWindowErrorText = (text) => {
    const value = String(text ?? "").trim();
    return value.length > 0 && value.length <= 600 && CONTEXT_WINDOW_TEXT.test(value);
};

// What the player reads instead of "did not contain parseable JSON".
export const contextWindowMessage = (providerLabel, detail, requestChars = 0) => {
    const chars = Math.max(0, Math.round(Number(requestChars) || 0));
    const size = chars
        ? ` This request was about ${Math.round(chars / 4).toLocaleString("en-US")} tokens (${chars.toLocaleString("en-US")} characters of prompt and history).`
        : "";
    return `${providerLabel} cannot fit this request in the model's context window: it answered "${String(detail ?? "").trim()}".${size} `
        + "A turn needs a model with a large context window (32k tokens or more): pick one in Settings → AI, or a provider that offers one.";
};
