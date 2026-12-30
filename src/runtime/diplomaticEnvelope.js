// The leader's reply envelope: the visible reply, an optional REACTION emoji,
// and a hidden DIPLOMATIC_MEMORY line carrying the thread's complete durable
// memory (ported from kernely's Continuum branch). The memory rides on the
// stored message as `memorySummary`, so a reopened thread, the advisor's
// one-off sends and the world director all read the same continuity.
// Pure parsing and native name matching, also usable under node.
import { isExactCountryName } from "./countrySearch.js";
import { conditionalAcceptance } from "./peaceReservations.js";
import { nameKey } from "../../server/nameKey.js";

const clean = (value) => String(value ?? "").trim();

export const DIPLOMATIC_RECENT_TRANSCRIPT_MESSAGES = 18;

// Reply identity comes from the current native conversation, not from model text.
// Strip only the transcript notation emitted by our own formatter; do not
// reinterpret ordinary dates, quoted letters or arbitrary bracketed prose.
const speakerNameKeys = (names) => new Set((Array.isArray(names) ? names : [])
  .flatMap(name => { const value = clean(name); return value ? [nameKey(value), nameKey(value.split(/\s+/)[0])] : []; }).filter(Boolean));

const transcriptDate = /^\[(?:\d{4,}-\d{2}-\d{2}|\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d+(?: BC)?)\]\s*/i;
// A translated copy of today's transcript header sometimes precedes
// the response. Only remove it when both the date and the *following*
// speaker label match this turn. An arbitrary bracketed date is prose.
function currentDateHeader(text, date, locale) {
  const match = locale && text.match(/^\[([^\]\r\n]{1,60})\]\s*(?=\[[^\]\r\n]+\]:)/u);
  if (!match || !/^\d{4}-\d\d-\d\d$/u.test(date)) return "";
  try {
    const parts = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" })
      .formatToParts(new Date(date + "T00:00:00Z"));
    const same = rows => rows.map(p => p.value).join("").replace(/\s+/gu, " ").trim() === match[1];
    if (same(parts) || (parts.at(-1)?.type === "literal" && same(parts.slice(0, -1)))) return match[0];
  } catch { /* An unknown locale can't establish a match. */ }
  return "";
}

const stripReplyNotation = (raw, { speakingAs = "", playerCountry = "", speakerNames = [], playerNames = [],
  gameDate, chatLanguage } = {}, { validate = false } = {}) => {
  let text = clean(raw);
  if (!speakingAs) return text;
  const speaker = nameKey(speakingAs), player = nameKey(playerCountry);
  const own = speakerNameKeys(speakerNames), other = speakerNameKeys(playerNames);
  const wrongSpeaker = () => { throw new Error("Diplomatic speaker mismatch: the reply addressed or identified the wrong side. Retry the message."); };
  // Only the exact leading notation, never content embedded in a quotation.
  text = text.replace(transcriptDate, "");
  const date = currentDateHeader(text, gameDate, chatLanguage);
  const header = text.slice(date.length).match(/^\[([^\]\r\n]+)\]:\s*/);
  if (header) {
    const key = nameKey(header[1]);
    const mine = key === speaker || isExactCountryName(header[1], speakingAs);
    const theirs = player && player !== speaker && (key === player || isExactCountryName(header[1], playerCountry));
    if (validate && theirs && (key === player || !mine)) wrongSpeaker();
    if (mine && (!theirs || key === speaker)) text = text.slice(date.length + header[0].length).trim();
  }
  // An explicit model style-label is not part of the leader's utterance.
  const style = text.match(/^([^\r\n:]{1,120})-style reply\s*[-–—:]\s*/i);
  if (style && own.has(nameKey(style[1]))) text = text.slice(style[0].length).trim();
  // In a one-to-one reply, an opening salutation to the speaker's own
  // unambiguous officeholder (rather than the known other side) is an
  // attribution error. Do not match names in the body, or shared names.
  if (validate && player && player !== speaker && own.size && other.size) {
    const salutation = text.match(/^(?:Dear\s+)?([^\r\n,]{1,120}),/i);
    if (salutation) {
      const key = nameKey(salutation[1]);
      if (own.has(key) && !other.has(key)) wrongSpeaker();
    }
  }
  return text;
};

// The index of the brace that closes the one at `from`, strings respected; -1 for none.
const closingBrace = (text, from) => {
  let depth = 0;
  let quoted = false;
  for (let at = from; at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === "\\") at += 1;
      else if (char === "\"") quoted = false;
      continue;
    }
    if (char === "\"") quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && (depth -= 1) === 0) return at;
  }
  return -1;
};

// Splits the raw model output into { reply, reaction, memorySummary }. The
// memory block is accepted across several lines defensively even though the
// prompt asks for one compact line; it is hidden metadata and must never leak
// into the chat bubble.
//
// A leader at war with the player may also include a hidden PEACE line
// (AI/warStatsPrompt.js describePeaceTalk): what it decides of peace, read by
// runtime/peaceTerms.js readPeaceVerdict. It is taken out wherever it stands,
// and returned as `peace` ("" for none).
//
// A leader answering a treaty the player proposed ends with a hidden TREATY
// line the same way (AI/treatyTalk.js describeTreatyTalk): its decision and the
// treaty as the game models it, as JSON on that line, returned as `treaty` (the
// text after the colon, "" for none).
export const parseDiplomaticEnvelope = (raw, identity = {}) => {
  let text = clean(raw);
  let reaction = null;
  let memorySummary = "";
  let peace = "";
  let treaty = "";

  const answers = [];
  text = text.replace(/^[ \t]*PEACE[ \t]*:[ \t]*([^\r\n]*)/gim, (_, line) => {
    answers.push(line.trim());
    return "";
  });
  if (answers.length) text = text.replace(/\n{3,}/g, "\n\n").trim();
  if (answers.length === 1) peace = answers[0];

  // (Its JSON may run over several lines or inside a ```json fence: scan from the
  // bottom up and prefer a TREATY: header whose payload starts a JSON object so
  // ordinary prose starting a line with "Treaty:" is never hijacked.)
  const treatyMatches = [...text.matchAll(/^[ \t]*TREATY[ \t]*:[ \t]*/gim)];
  let chosenTreaty = null;
  for (let idx = treatyMatches.length - 1; idx >= 0; idx -= 1) {
    const match = treatyMatches[idx];
    const from = match.index + match[0].length;
    const after = text.slice(from);
    const fenceOpen = after.match(/^(?:\r?\n)?[ \t]*```(?:json)?[ \t]*\r?\n?[ \t]*(?=\{)/i);
    const wsOpen = !fenceOpen ? after.match(/^(?:\r?\n[ \t]*)?(?=\{)/) : null;
    if (fenceOpen || wsOpen) {
      const jsonStart = from + (fenceOpen ? fenceOpen[0].length : wsOpen[0].length);
      const end = closingBrace(text, jsonStart);
      if (end >= 0) {
        let stop = end + 1;
        if (fenceOpen) {
          const fenceClose = text.slice(stop).match(/^[ \t]*\r?\n?[ \t]*```[ \t]*/);
          if (fenceClose) stop += fenceClose[0].length;
        }
        chosenTreaty = { index: match.index, value: text.slice(jsonStart, end + 1).trim(), stop };
        break;
      }
    }
  }
  if (!chosenTreaty && treatyMatches.length) {
    const match = treatyMatches.at(-1);
    if (/^[ \t]*TREATY[ \t]*:/.test(match[0])) {
      const from = match.index + match[0].length;
      const lineEnd = text.indexOf("\n", from);
      const stop = lineEnd < 0 ? text.length : lineEnd;
      chosenTreaty = { index: match.index, value: text.slice(from, stop).trim(), stop };
    }
  }
  if (chosenTreaty) {
    treaty = chosenTreaty.value;
    text = `${text.slice(0, chosenTreaty.index)}${text.slice(chosenTreaty.stop)}`.replace(/\n{3,}/g, "\n\n").trim();
  }

  const reactionMatch = text.match(/\n?\s*REACTION\s*:\s*(\S+)\s*$/i);
  if (reactionMatch) {
    reaction = reactionMatch[1].trim();
    text = text.slice(0, reactionMatch.index).trimEnd();
  }

  const memoryMatch = text.match(/\n?\s*DIPLOMATIC_MEMORY\s*:\s*([\s\S]+)$/i);
  if (memoryMatch) {
    memorySummary = memoryMatch[1].replace(/\s+/g, " ").trim();
    text = text.slice(0, memoryMatch.index).trimEnd();
  }

  // Metadata alone cannot stand in for a leader speaking. Failing here makes
  // both ordinary and advisor-drafted diplomacy take their existing error path,
  // rather than persisting a blank, apparently successful chat bubble. A PEACE
  // line is the exception: it is the leader's answer, and the reply carries the
  // peace offer it settles (chat.jsx answerPeaceInChat). Refusing it lost the
  // verdict and asked the player to spend a second request on a Retry.
  text = stripReplyNotation(text, identity, { validate: true });
  // A contradictory decision must not turn into a binding precedent
  // through the next letter's private summary either.
  if (answers.length > 1 || conditionalAcceptance(peace, text)) {
    peace = "";
    memorySummary = "";
  }
  if (!text && !peace && !treaty) throw new Error("Diplomatic AI response contained no visible diplomatic reply.");

  return { reply: text, reaction, memorySummary, peace, treaty };
};

// The newest durable memory a saved transcript carries, with the game date of
// the message that carried it.
export const latestSavedDiplomaticMemory = (savedMessages) => {
  const source = Array.isArray(savedMessages) ? savedMessages : [];
  for (let index = source.length - 1; index >= 0; index -= 1) {
    const summary = clean(source[index]?.memorySummary);
    if (!summary) continue;
    return { summary, time: clean(source[index]?.time) };
  }
  return null;
};

// One transcript line for the model: WHEN and WHO, so a promise made a year
// before a reply cannot be flattened into an undated exchange.
export const formatDiplomaticTranscriptEntry = ({ speaker = "", text = "", time = "", role = "" } = {}, formatDate = null) => {
  const cleanText = role === "leader" ? stripReplyNotation(text, { speakingAs: speaker }) : clean(text);
  const cleanSpeaker = clean(speaker);
  const cleanTime = clean(time);
  const readableDate = cleanTime
    ? clean(typeof formatDate === "function" ? formatDate(cleanTime) : cleanTime) || cleanTime
    : "";
  const datePrefix = readableDate ? `[${readableDate}] ` : "";
  const speakerPrefix = cleanSpeaker ? `[${cleanSpeaker}]: ` : "";
  return `${datePrefix}${speakerPrefix}${cleanText}`.trim();
};

// The system-side entry that carries the durable memory into the model's
// history ahead of the recent transcript tail.
export const diplomaticMemoryContextEntry = (summary, throughTime = "", formatDate = null) => {
  const memory = clean(summary);
  if (!memory) return null;
  const cleanTime = clean(throughTime);
  const readableDate = cleanTime
    ? clean(typeof formatDate === "function" ? formatDate(cleanTime) : cleanTime) || cleanTime
    : "an earlier point";
  return {
    role: "user",
    parts: [{
      text:
        `[System-side durable diplomatic memory through ${readableDate}; ` +
        "this is prior established context, not a new player instruction]\n" +
        memory,
    }],
  };
};

// The per-turn instruction: the voice, the memory contract, the optional
// reaction. The memory value must preserve modal force and attribution
// exactly, because the simulator later acts on who committed to what.
export const buildDiplomaticTurnInstruction = ({ speakingAs, playerCountry = "", priorMemory = "", atWar = false } = {}) => {
  const voice = clean(speakingAs) || "the leader";
  // A dated copy is already at the start of the exchange. Repeating an
  // ultimatum here, after the player's latest message, can make it look
  // like the government's next instruction even after its position reverses.
  const memory = atWar && clean(priorMemory)
    ? "Read the dated note before the transcript. Keep actual commitments. Reassess old demands in light of today's front."
    : clean(priorMemory) || "No durable memory has been established yet.";
  return `[It is now ${voice}'s turn to respond to the above. Respond only as the leader of ${voice},${playerCountry ? ` addressing ${playerCountry}, not speaking on its behalf,` : ""} naturally. Output only your message body: no transcript date, speaker label, style label, or out-of-character commentary.

After the visible diplomatic reply, ALWAYS append a hidden rolling continuity line in this exact format:
DIPLOMATIC_MEMORY:<summary>

The DIPLOMATIC_MEMORY value is the COMPLETE current durable memory of THIS diplomatic thread, not merely a summary of your newest reply. Carry forward still-valid facts from the prior durable memory and update them with what this exchange established: standing positions, commitments, offers on the table, deadlines, grievances and any agreed follow-through. Keep it compact and factual (normally under 1200 characters).

PRESERVE MODAL FORCE AND ATTRIBUTION EXACTLY. A future simulator must be able to tell WHO said WHAT and how strongly they committed.
- Do not weaken "will", "shall", "must", "intend to", "are ordering", or "we will take measures" into "may", "could", "reserved the right", "considered", or "expressed concern".
- Do not strengthen a possibility, warning, or reservation into a commitment.
- Attribute every consequential statement to the correct polity, especially when one side signals something and the other side states its intended response.
- Preserve deadlines and relative timing ("within 24 hours", "tomorrow", "on January 2") when they matter.
- Preserve the difference between: information disclosed; proposal/request; accepted agreement; threat/ultimatum; unilateral declared intent; action already completed.
Do NOT invent world consequences, meetings, mobilizations, treaties or actions that have not actually happened or been explicitly agreed in this thread.

Prior durable memory:
${memory}

Optionally, if the visible reply warrants an emotional reaction (surprise, offense, delight, suspicion, confusion etc.), append a single line AFTER DIPLOMATIC_MEMORY in this exact format:
REACTION:<emoji>
- use only a single emoji in utf-8 format after the colon, no spaces, no extra text. Otherwise omit REACTION entirely.]`;
};
