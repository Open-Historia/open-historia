/*! Open Historia — model-output JSON salvage © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Turning whatever a model actually said back into the payload the schema
// wants. Kept import-free (and separate from gameplay.js, which pulls in the
// whole browser runtime) so the salvage rules can be unit-tested directly —
// see jsonSalvage.test.js.

const normalizeString = (value) => String(value ?? "").trim();

const maybeJsonParse = (value) => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

// Parse, and when that fails, repair the JSON slips small local models make
// most: trailing commas before } or ], and curly "smart" quotes as string
// delimiters. Repairs are only ever attempted AFTER a strict parse failed, so
// well-formed output is never touched.
const lenientJsonParse = (value) => {
  const direct = maybeJsonParse(value);
  if (direct) return direct;
  const repaired = value
    .replace(/[“”]/g, '"')
    .replace(/,\s*([}\]])/g, "$1");
  return maybeJsonParse(repaired)
    ?? maybeJsonParse(escapeInnerQuotes(repaired))
    ?? maybeJsonParse(repairLooseJson(repaired))
    ?? maybeJsonParse(escapeInnerQuotes(repairLooseJson(repaired)));
};

// A repaired envelope must not silently overwrite duplicate object keys.
// The strict JSON parse is still the syntax authority; this lexical pass
// only detects repeated keys (including escaped spellings).
const uniqueJsonObjectKeys = source => {
  const stack=[];
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(c==="{" || c==="[") stack.push(c==="{"?new Set():null);
    else if(c==="}" || c==="]") stack.pop();
    else if(c==='"'){
      const start=i++;
      for(;i<source.length;i++){if(source[i]==="\\")i++;else if(source[i]==='"')break;}
      let j=i+1;while(/\s/.test(source[j]||""))j++;
      const keys=stack.at(-1);
      if(keys&&source[j]===":"){const key=JSON.parse(source.slice(start,i+1));if(keys.has(key))return false;keys.add(key);}
    }
  }
  return true;
};

// Jump events can arrive as one JSON array serialized into a string. Only
// repair an unambiguous missing event-object closer at a sibling boundary:
// [{...,"impacts":{...}, {"date":...}] -> [{...,"impacts":{...}}, {"date":...}]
// A comma followed by an object cannot be a property in a JSON object. The
// stack must be exactly the outer array and its event, and the previous
// character must close an inner object. Never close an incomplete tail,
// recover a prefix or discard any provider value. A premature event closer
// immediately before another property of that event is the inverse slip.
const repairJumpEventArrayText = (text,allowEnvelopeTail=false) => {
  if (!text.trimStart().startsWith("[")) return null;
  const stack = [], insertions = [], deletions = [], splitIndexes = new Set();
  let quoted = false, escaped = false, previous = "", eventIndex = -1;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') { quoted = true; previous = char; continue; }
    if (char === "{" || char === "[") {
      if(char==="{"&&stack.length===1&&stack[0]==="[")eventIndex++;
      stack.push(char);
    }
    else if (char === "}" || char === "]") {
      // A closer after a complete nested object followed by a quoted key
      // cannot end an array element. Remove only that premature delimiter.
      if (char === "}" && stack.length === 2 && stack[0] === "[" && stack[1] === "{" && previous === "}") {
        const keyAfter = /\s*,\s*"(?:[^"\\]|\\.)+"\s*:/y;
        keyAfter.lastIndex = at + 1;
        if (keyAfter.test(text)) {
          deletions.push(at);
          if (deletions.length > 32) return null;
          continue;
        }
      }
      if (stack.pop() !== (char === "}" ? "{" : "[")) return null;
      if (allowEnvelopeTail && stack.length === 0) break;
    } else if (char === "," && stack.length === 2 && stack[0] === "[" && stack[1] === "{" && previous === "}") {
      let next = at + 1;
      while (next < text.length && /\s/.test(text[next])) next++;
      if (text[next] === "{") {
        insertions.push(at);
        splitIndexes.add(eventIndex+1);
        stack.pop();
        if (insertions.length > 4) return null;
      }
    }
    if (!/\s/.test(char)) previous = char;
  }
  if (quoted || stack.length || (!insertions.length && !deletions.length)) return null;
  let fixed = text;
  const edits=[...insertions.map(at=>({at,insert:true})),...deletions.map(at=>({at,insert:false}))].sort((a,b)=>b.at-a.at);
  for (const {at,insert} of edits) fixed = fixed.slice(0,at)+(insert?"}":"")+fixed.slice(at+(insert?0:1));
  return {text:fixed,splitIndexes};
};
// An event with a complete date and supplied narrative does not need another
// generation just because its headline was omitted. A digest is its own text.
const hasText = value => typeof value === "string" && Boolean(value.trim());
const completeRecoveredEvent = event => event && typeof event==="object" && !Array.isArray(event) &&
  hasText(event.date) && (hasText(event.title)||hasText(event.digest)) &&
  (hasText(event.description)||hasText(event.digest));
const continuationFields = new Set(["title","importance","kind","notable","playerRelated","places","scriptedBeat","warId","combatants","tags","quote","audience","actors","concerns","storylineIds"]);
// Only the exact boundary where a missing event closer was repaired can
// contain a continuation. A metadata-only fragment with no date, narrative,
// or impacts belongs to the preceding untitled narrative when fields agree.
const joinRecoveredEventMetadata = (events, splitIndexes) => {
  const joined=[];
  for(const [index,event] of events.entries()){
    const prior=joined.at(-1);
    if(splitIndexes.has(index) && completeRecoveredEvent(prior) && !hasText(prior.title) &&
      event && typeof event==="object" && !Array.isArray(event) && hasText(event.title) &&
      Object.keys(event).every(key=>continuationFields.has(key) &&
        (!Object.hasOwn(prior,key)||JSON.stringify(prior[key])===JSON.stringify(event[key])))){
      joined[joined.length-1]={...prior,...event};
    }else joined.push(event);
  }
  return joined;
};
export const decodeCompleteJumpEventArray = text => {
  if (typeof text !== "string") return null;
  try {
    const direct = JSON.parse(text);
    return Array.isArray(direct) && uniqueJsonObjectKeys(text) ? direct : null;
  } catch { /* Only bounded sibling delimiter slips are recoverable. */ }
  const fixed = repairJumpEventArrayText(text);
  if (!fixed) return null;
  try {
    const decoded = JSON.parse(fixed.text);
    if(!uniqueJsonObjectKeys(fixed.text)||!Array.isArray(decoded))return null;
    const events=joinRecoveredEventMetadata(decoded,fixed.splitIndexes);
    return events.length>1&&events.every(completeRecoveredEvent)?events:null;
  } catch { return null; }
};

// Decode an encoded political repair array or its complete spilled envelope.
// Reject duplicate keys, overlapping siblings and incomplete tails.
export const decodePoliticalClaimRepairEnvelope = source => {
  if (!source || typeof source.eventRepairs !== "string" || !source.eventRepairs.trimStart().startsWith("[")) return null;
  const text = source.eventRepairs;
  try {
    const rows = JSON.parse(text);
    return Array.isArray(rows) && uniqueJsonObjectKeys(text) ? {...source,eventRepairs:rows} : null;
  } catch { /* The complete remainder of the envelope may be in the string. */ }
  try {
    const raw = '{"eventRepairs":' + text;
    const inner = JSON.parse(raw);
    if (!uniqueJsonObjectKeys(raw) || !Array.isArray(inner.eventRepairs) ||
        Object.keys(inner).some(key=>!["eventRepairs","electionRepairs","summary"].includes(key) ||
          (key!=="eventRepairs" && Object.hasOwn(source,key))) ||
        Object.keys(inner).length < 2 ||
        (Object.hasOwn(inner,"electionRepairs") && !Array.isArray(inner.electionRepairs)) ||
        (Object.hasOwn(inner,"summary") && typeof inner.summary !== "string")) return null;
    return {...source,...inner};
  } catch { return null; }
};

// Some providers place the array and the remainder of the root object in
// the events string. Recover only a fully parseable envelope. Identical
// repeated fields agree; a presentation-only summary is read from the outer
// answer. Conflicting canonical fields remain invalid.
export const decodeSpilledJumpEnvelope = source => {
  if (!source || typeof source.events !== "string" || !source.events.trimStart().startsWith("[")) return null;
  try {
    let raw = '{"events":' + source.events, inner, repaired=false, splitIndexes=new Set();
    try { inner = JSON.parse(raw); } catch {
      // Some encoded root envelopes have a single redundant array closer
      // after their complete root object. Remove only that exact delimiter;
      // require a full parse and the same complete-event/duplicate-key checks.
      const trimmed=raw.replace(/(\})\s*\]\s*$/,"$1");
      if(trimmed!==raw){
        try { inner=JSON.parse(trimmed); raw=trimmed; repaired=true; } catch { /* No partial recovery. */ }
      }
      if(!repaired){
        const fixed=repairJumpEventArrayText(source.events,true);
        if (!fixed) return null;
        raw='{"events":'+fixed.text;
        inner=JSON.parse(raw);
        splitIndexes=fixed.splitIndexes;
        repaired=true;
      }
    }
    if (!uniqueJsonObjectKeys(raw) || !Array.isArray(inner.events))return null;
    const events=joinRecoveredEventMetadata(inner.events,splitIndexes);
    if (!events.length || !events.every(completeRecoveredEvent) ||
        Object.keys(inner).length < 2 ||
        Object.keys(inner).some(key=>key!=="events" && Object.hasOwn(source,key) &&
          !(key==="summary" && typeof source.summary==="string" && typeof inner.summary==="string") &&
          JSON.stringify(source[key])!==JSON.stringify(inner[key]))) return null;
    return {...inner,...source,events};
  } catch { return null; }
};

// An answer written as a JavaScript object rather than as JSON: keys with no
// quotes, strings in single quotes, a comment, a comma before a closing brace.
//
// It is what a model reaches for when the contract it was shown is not JSON
// either. The first real time skip asked of Gemini as JSON text (2026-10-05,
// gemini-3.5-flash-lite, the contract as an outline in the prompt) wrote its
// top level and its events as JSON and then, three levels down, this:
//     "unitOps": [ { op: "spawn", unit: { name: "Northern Vanguard Task Force", ...
// The whole answer stopped parsing over the missing quotes, and the skip cost a
// second request to be told what the first one had already said. The mime type
// application/json does not hold that model to JSON's syntax; only a response
// schema does, and the skip's contract does not fit in one (schemaOutline.js).
//
// Rewritten to JSON, string by string so nothing inside a string is touched:
//   a bare word in key position (after `{` or a `,` in an object, before `:`)
//   gets its quotes; a 'single-quoted' string becomes a "double-quoted" one;
//   // and /* */ comments go; a comma before `}` or `]` goes; and so does a `?`
//   between a key and its `:`, the outline's mark for an optional field copied
//   into the answer with the key.
// Nothing is invented and no value is reinterpreted: text that was not such an
// object comes back changed in none of those ways and still does not parse.
// Like every repair here it is tried only after a strict parse failed.
const WORD_START = /[A-Za-z_$]/;
const WORD_CHAR = /[A-Za-z0-9_$]/;
const BLANK = /\s/;

// A line break, a tab or any other control character written straight into a
// string, where JSON wants its escape. A model writing several paragraphs into
// one field (the history document a time skip carries, an agent's long
// message) presses Enter between them, and the whole answer stops being JSON
// over text that reads perfectly well. Never valid JSON as written, so putting
// the escape in changes no answer that parsed.
const escapeControlCharacter = (char) => {
  if (char === "\n") return "\\n";
  if (char === "\r") return "\\r";
  if (char === "\t") return "\\t";
  return char < " " ? `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}` : char;
};
// Everything below a space, written as "not a space or anything above it".
const RAW_CONTROL = /[^ -￿]/g;
const escapeControlCharacters = (text) => text.replace(RAW_CONTROL, escapeControlCharacter);

export const repairLooseJson = (text) => {
  const source = String(text ?? "");
  const length = source.length;
  const out = [];
  const stack = [];
  // Whether a word met here would be a key: just inside an object, or after a
  // comma in one.
  let keyPosition = false;
  let at = 0;
  const dropTrailingComma = () => {
    let end = out.length - 1;
    while (end >= 0 && BLANK.test(out[end])) end -= 1;
    if (end >= 0 && out[end] === ",") out.splice(end, 1);
  };
  while (at < length) {
    const char = source[at];
    if (char === '"') {
      let end = at + 1;
      let escaped = false;
      while (end < length) {
        const inner = source[end];
        if (escaped) escaped = false;
        else if (inner === "\\") escaped = true;
        else if (inner === '"') break;
        end += 1;
      }
      out.push(escapeControlCharacters(source.slice(at, Math.min(end + 1, length))));
      at = end + 1;
      keyPosition = false;
      continue;
    }
    if (char === "'") {
      let end = at + 1;
      let value = "";
      while (end < length && source[end] !== "'") {
        if (source[end] === "\\" && end + 1 < length) {
          value += source[end + 1] === "'" ? "'" : source[end] + source[end + 1];
          end += 2;
          continue;
        }
        value += source[end] === '"' ? "\\\"" : source[end];
        end += 1;
      }
      out.push(`"${value}"`);
      at = end + 1;
      keyPosition = false;
      continue;
    }
    if (char === "/" && source[at + 1] === "/") {
      while (at < length && source[at] !== "\n") at += 1;
      continue;
    }
    if (char === "/" && source[at + 1] === "*") {
      const end = source.indexOf("*/", at + 2);
      at = end === -1 ? length : end + 2;
      continue;
    }
    if (char === "{" || char === "[") {
      stack.push(char);
      keyPosition = char === "{";
      out.push(char);
      at += 1;
      continue;
    }
    if (char === "}" || char === "]") {
      dropTrailingComma();
      stack.pop();
      keyPosition = false;
      out.push(char);
      at += 1;
      continue;
    }
    if (char === ",") {
      keyPosition = stack[stack.length - 1] === "{";
      out.push(char);
      at += 1;
      continue;
    }
    if (char === ":") {
      keyPosition = false;
      out.push(char);
      at += 1;
      continue;
    }
    // `"note"?: "..."`, or `note?: "..."`: nothing else puts a ? before a colon
    // outside a string.
    if (char === "?") {
      let after = at + 1;
      while (after < length && BLANK.test(source[after])) after += 1;
      if (source[after] === ":") {
        at += 1;
        continue;
      }
    }
    if (keyPosition && WORD_START.test(char)) {
      let end = at + 1;
      while (end < length && WORD_CHAR.test(source[end])) end += 1;
      let after = end;
      if (source[after] === "?") after += 1;
      while (after < length && BLANK.test(source[after])) after += 1;
      if (source[after] === ":") {
        out.push(`"${source.slice(at, end)}"`);
        at = end;
        keyPosition = false;
        continue;
      }
    }
    out.push(char);
    at += 1;
  }
  return out.join("");
};

// One value out of a text that is JSON or nearly: strict, then every repair
// above. Null when none of them makes it parse. For a caller that already has
// exactly the text of one value (streamedEvents.js, one finished event).
export const parseLooseJson = (text) => lenientJsonParse(String(text ?? ""));

// A quote copied into a string without its backslash. The board prompt titles
// entries `Operation "Name"`, and a model copying that into its answer wrote
// `"name":"Operation "Name""` — one unescaped pair, and the whole reply stopped
// being JSON, which held the turn (a DeepSeek V4 Flash field report).
//
// Inside a string, a quote can only END it if what follows is a separator (`,`
// `:` `}` `]`) or the end of the text; any other quote is content and gets its
// backslash. Only reached after a strict parse AND the other repairs failed, so
// well-formed output is never touched, and whatever this produces still has to
// pass the schema.
const escapeInnerQuotes = (text) => {
  let out = "";
  let inString = false;
  let escaped = false;
  let keyString = false;
  let stringStart = 0;
  let previous = "";
  const containers = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!inString) {
      if (ch === '"') {
        inString = true;
        keyString = containers.at(-1) === "{" && (previous === "{" || previous === ",");
        stringStart = i;
      } else {
        if (ch === "{" || ch === "[") containers.push(ch);
        else if (ch === "}" || ch === "]") containers.pop();
        if (!BLANK.test(ch)) previous = ch;
      }
      out += ch;
      continue;
    }
    if (escaped) {
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (ch === '"') {
      let k = i + 1;
      while (k < text.length && /\s/.test(text[k])) k += 1;
      const next = k < text.length ? text[k] : "";
      // A quote followed by a colon can close an outer object key. Inside a
      // value, however, an escaped opening quote of a nested JSON property
      // followed by a bare closing quote is a missing backslash (e.g. \"onSign":).
      // Repair only that identifiable shape; never infer a missing key/value,
      // separator, or container. The entire result must still parse as JSON.
      const nestedKeyEnd = next === ":" && !keyString
        && /[,{]\s*\\"[A-Za-z_$][\w$]*$/.test(text.slice(Math.max(stringStart + 1, i - 256), i));
      if (!nestedKeyEnd && (next === "" || ",:}]".includes(next))) {
        inString = false;
        previous = '"';
      } else {
        out += "\\\"";
        continue;
      }
    } else if (ch < " ") {
      // A raw line break inside the string (escapeControlCharacter above).
      out += escapeControlCharacter(ch);
      continue;
    }
    out += ch;
  }
  return out;
};

const closersFor = (stack) => stack
  .map((ch) => (ch === "{" ? "}" : "]"))
  .reverse()
  .join("");

// Every balanced top-level {...} or [...] block in the text, string-aware, in
// order of appearance. A greedy first-{-to-last-} regex dies when the model
// writes prose containing a brace after its JSON, or emits two objects; walking
// candidates and parsing each one survives both.
//
// A block left OPEN when the text runs out yielded nothing at all, so a turn
// whose only flaw was a forgotten closing bracket — the model opening two
// arrays around a mimicked tool call and closing one — was discarded whole to
// the canned fallback. That one shape gets its missing closers appended and is
// offered as a last-resort candidate, after every intact block.
//
// The repair is deliberately narrow, because the alternative is worse than the
// fallback: closing off a response that was genuinely cut off mid-flight would
// apply a shortened turn — some of the events, some of the projectOps — while
// presenting it as the whole thing. A turn either lands as the model wrote it
// or it falls back; it never half-lands. So a fragment is repaired ONLY when
// appending the closers cannot change its content, which needs all three:
//   - the text ends outside a string, on a closed value (`}` or `]`), so no
//     token is sitting half-written;
//   - every unclosed container is an ARRAY — an unclosed object is missing a
//     key/value pair by definition, so its content is not yet knowable;
//   - each of those arrays holds exactly ONE member (no comma at its level),
//     which is the tool-call envelope and nothing else. Two members means the
//     model was mid-list and a third may have been lost.
// Anything else — mid-string, mid-number, a dangling comma, an open object, a
// half-written array — is left unparseable on purpose.
const CLOSED_VALUE_TAIL = /[}\]]$/;

// A bracket that prose opens and never closes ("[Action Planning", a lone "{"
// in a sentence) swallows everything after it: the scan is still inside that
// block when the text runs out, so an answer further on is never offered.
// Asked to (`readOn`), the scan goes back to just past such a bracket and
// reads on, a bounded number of times, and marks what it then finds `inner`.
// Only for a reader that can tell the answer from a part of one: the same
// walk over an answer that was cut off finds the finished pieces inside it,
// and a turn never half-lands (above).
const UNCLOSED_RESTARTS = 64;

// The blocks in the order they stand in the text, as { text, inner }, then the
// last-resort repair.
const orderedJsonCandidates = (text, { readOn = false } = {}) => {
  const candidates = [];
  const repairs = [];
  const stack = [];
  // Commas seen at each still-open level, i.e. how many members that container
  // has already taken on. Parallel to `stack`.
  const commas = [];
  let start = -1;
  let inString = false;
  let escaped = false;
  let restarts = 0;
  const open = (ch) => {
    stack.push(ch);
    commas.push(0);
  };
  for (let i = 0; i <= text.length; i += 1) {
    if (i === text.length) {
      if (start === -1) break;
      // The text ran out inside a block. The first time, that block is the
      // one a forgotten closer may be mended on (below).
      if (restarts === 0 && !inString && stack.length
          && stack.every((ch, level) => ch === "[" && commas[level] === 0)) {
        const fragment = text.slice(start).trimEnd();
        if (CLOSED_VALUE_TAIL.test(fragment)) repairs.push(`${fragment}${closersFor(stack)}`);
      }
      if (!readOn || restarts >= UNCLOSED_RESTARTS) break;
      restarts += 1;
      i = start;
      start = -1;
      continue;
    }
    const ch = text[i];
    if (start === -1) {
      if (ch === "{" || ch === "[") {
        start = i;
        stack.length = 0;
        commas.length = 0;
        open(ch);
        inString = false;
        escaped = false;
      }
      continue;
    }
    if (escaped) {
      escaped = false;
    } else if (ch === "\\") {
      escaped = inString;
    } else if (ch === '"') {
      inString = !inString;
    } else if (!inString) {
      if (ch === "{" || ch === "[") open(ch);
      else if (ch === ",") commas[commas.length - 1] += 1;
      else if (ch === "}" || ch === "]") {
        stack.pop();
        commas.pop();
        if (stack.length === 0) {
          candidates.push({ text: text.slice(start, i + 1), inner: restarts > 0 });
          start = -1;
        }
      }
    }
  }
  return { candidates, repairs };
};

const balancedJsonCandidates = (text) => {
  const { candidates, repairs } = orderedJsonCandidates(text);
  // Objects first: the payload is an object, and a stray inline array (e.g. in
  // the model's commentary) must not shadow it.
  const sorted = candidates.map((candidate) => candidate.text).sort((a, b) => (a[0] === "{" ? 0 : 1) - (b[0] === "{" ? 0 : 1));
  return [...sorted, ...repairs];
};

// An object whose LAST fields are riders: things carried at the end of an answer
// that the answer is whole without. A time skip's answer ends with the agents'
// reports and the history document's fold (gameplay.js, "The folded time
// skip"), each of which fails open by itself: a report that is missing is
// asked for with the next skip, a fold that is missing waits for it. They are
// also the longest free text in the answer and the part an answer that runs out
// of room loses, and a broken or cut-off rider must not cost the turn written
// in full before it.
//
// So when the text does not parse, it is tried again without its riders, the
// last one first: cut where that field's key begins at the top level, and
// closed there. Nothing is closed that was open inside the turn itself (the
// rule balancedJsonCandidates keeps): everything before the cut is a complete
// member, or the text still does not parse and nothing is returned.
//
// `fields` in the order the contract gives them. Returns { value, dropped } or
// null; `dropped` names the riders that were cut away.
export const parseWithoutTrailingFields = (rawText, fields) => {
  const text = String(rawText ?? "");
  const riders = (Array.isArray(fields) ? fields : []).map((name) => String(name ?? "")).filter(Boolean);
  const start = text.indexOf("{");
  if (start < 0 || !riders.length) return null;
  // Where each rider's key begins at the top level: the comma before it.
  const cuts = new Map();
  let depth = 0;
  let lastComma = -1;
  let at = start;
  while (at < text.length) {
    const char = text[at];
    if (char === '"') {
      let end = at + 1;
      let escaped = false;
      while (end < text.length) {
        if (escaped) escaped = false;
        else if (text[end] === "\\") escaped = true;
        else if (text[end] === '"') break;
        end += 1;
      }
      if (depth === 1 && lastComma >= 0) {
        const name = text.slice(at + 1, end);
        let after = end + 1;
        while (after < text.length && BLANK.test(text[after])) after += 1;
        if (text[after] === ":" && riders.includes(name) && !cuts.has(name)) cuts.set(name, lastComma);
      }
      at = end + 1;
      // Past the first rider the text may be broken in any way: the cuts that
      // matter are found, and the later riders' keys are looked for by name.
      continue;
    }
    if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") depth -= 1;
    else if (char === "," && depth === 1) lastComma = at;
    if (depth <= 0) break;
    at += 1;
  }
  // The last rider first, so a break in the history still keeps the reports.
  const order = [...riders].reverse().filter((name) => cuts.has(name));
  for (const name of order) {
    const value = lenientJsonParse(`${text.slice(start, cuts.get(name))}}`);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const dropped = riders.filter((rider) => cuts.has(rider) && cuts.get(rider) >= cuts.get(name));
      return { value, dropped };
    }
  }
  return null;
};

// The OpenAI wire's own tool call, written out as text:
// `{ "id": "call_001", "type": "function", "function": { "name": …,
// "arguments": … } }`. The call is its `function` member, returned here; null
// when `value` is not such a call. Everything around that member has to be the
// wire's own fields, so a payload that merely has a field named `function` is
// not taken for one.
const WIRE_CALL_KEYS = new Set(["id", "type", "index", "function"]);
const wireCallFunction = (value) => {
  const inner = value.function;
  if (!inner || typeof inner !== "object" || Array.isArray(inner)) return null;
  if (Object.keys(value).some((key) => !WIRE_CALL_KEYS.has(key))) return null;
  if (value.type !== undefined && normalizeString(value.type).toLowerCase() !== "function") return null;
  return inner;
};

// Some openai-compatible endpoints/models (seen with nvidia/nemotron models)
// are asked to call the tool (tool_choice: "required") but don't actually
// populate tool_calls — they answer with a normal text message that just
// writes out what a tool call would look like, e.g.
// `[{ "name": "submit_jump_result", "parameters": { events: [...], ... } }]`,
// sometimes wrapped in an extra array. response.toolInput is null in that
// case (there is no real tool_calls entry to extract), and extractJsonPayload
// happily parses the text into that wrapper shape rather than the bare
// arguments object the schema expects, so it fails validation (or, if the
// wrapping breaks strict JSON parsing, fails to parse at all) and the whole
// turn is discarded to the canned fallback. Unwrap it back to the actual
// arguments object so the real content underneath still gets applied.
//
// Small local models go one level further and write the wire's whole call
// around it (wireCallFunction above), usually as the one member of an array,
// once a lookup conversation has shown them what a call looks like. A player's
// koboldcpp model answered the Projects board that way, and "$ must be object;
// received array" held a turn whose events were already written.
export const unwrapMimickedToolCall = (value, toolName) => {
  let current = value;
  for (let hops = 0; hops < 3 && Array.isArray(current) && current.length === 1; hops += 1) {
    current = current[0];
  }
  if (!current || typeof current !== "object" || Array.isArray(current)) return value;
  current = wireCallFunction(current) ?? current;
  const name = normalizeString(current.name);
  if (toolName && name && name !== toolName) return value;
  // getGameplayTool returns null for tasks with no registered tool, so a name
  // match can't always be demanded. When there is nothing to check against,
  // require the wrapper to be NOTHING BUT an envelope — a real payload that
  // happened to carry `name`/`parameters` would bring its own other fields
  // along, and unwrapping it would throw the rest of the turn away.
  if (!toolName || !name) {
    const envelopeKeys = new Set(["name", "parameters", "arguments", "input"]);
    if (Object.keys(current).some((key) => !envelopeKeys.has(key))) return value;
  }
  let args = current.parameters ?? current.arguments ?? current.input;
  // The openai wire format these models are imitating carries `arguments` as a
  // JSON *string*, not an object — which is exactly what a model reproducing
  // that format from memory tends to write, so it is the likeliest shape here.
  if (typeof args === "string") {
    try { args = JSON.parse(args); } catch { return value; }
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) return value;
  return args;
};

// An explicit gear-change for a model that will not stop planning.
//
// `<think>` tags only help when the model emits them; plenty do not, and simply
// narrate their plan as ordinary content until the budget runs out. Asking for a
// literal marker before the payload does two jobs: it gives the model a defined
// moment to STOP deliberating and start answering — which is the actual failure,
// not the formatting — and it gives us an unambiguous cut point that does not
// depend on guessing where prose ends and JSON begins.
//
// Deliberately ugly and unlikely to appear in narrative prose about diplomacy.
export const ANSWER_SENTINEL = "<<<JSON>>>";

// How to ask for it. Kept next to the marker so the two can never drift apart.
export const ANSWER_SENTINEL_DIRECTIVE =
  `Think silently if you must, but you MUST finish by writing the line ${ANSWER_SENTINEL} `
  + "on its own, and then the JSON object and nothing else. Everything before that line is "
  + "discarded, so the answer itself must come after it. Do not stop before writing it.";

// Everything after the LAST sentinel. Last rather than first: a model that
// restates the instruction while planning ("...then I write <<<JSON>>>...")
// would otherwise have its own plan treated as the answer.
export const stripBeforeSentinel = (text) => {
  const body = String(text ?? "");
  const at = body.lastIndexOf(ANSWER_SENTINEL);
  return at === -1 ? body : body.slice(at + ANSWER_SENTINEL.length);
};

// One JSON ARRAY out of a text that should be one. Strict first; then the
// same repairs extractJsonPayload makes (smart quotes, trailing commas, an
// unescaped inner quote); then the first balanced [...] block in the text that
// parses, so a comment or a second array after the real one no longer costs
// the whole transaction. Null when nothing array-shaped survives — the caller
// decides whether that is an error.
export const extractJsonArray = (rawText) => {
  const text = normalizeString(rawText);
  if (!text) return null;
  const direct = lenientJsonParse(text);
  if (Array.isArray(direct)) return direct;
  for (const fence of text.matchAll(/```[a-z]*\s*([\s\S]*?)```/gi)) {
    const parsed = fence[1] ? lenientJsonParse(fence[1].trim()) : null;
    if (Array.isArray(parsed)) return parsed;
  }
  for (const candidate of balancedJsonCandidates(text)) {
    if (candidate[0] !== "[") continue;
    const parsed = lenientJsonParse(candidate);
    if (Array.isArray(parsed)) return parsed;
  }
  return null;
};

// `prefer`: how well a parsed value fits what the task asked for, as a number
// (0 for not at all). With it, the answer is the value that fits BEST, wherever
// it stands in the text, and the last of several that fit equally: a model that
// plans in its answer writes drafts and fragments before the thing itself.
// Without it, the first value that parses is taken, as it always was. With it,
// when nothing fits at all: a value that is most of what was written is the
// answer in the wrong shape, and is handed on so that the caller's own check
// says what is wrong with it; a small value in a long text is a scrap of the
// model's planning, and null comes back instead (MISSHAPEN_ANSWER_SHARE).
//
// A player's log (2026-10-12): a time skip's answer was some thirty thousand
// characters of planning with small JSON in it ('{"op":"spawn",…}', a list of
// order ids). The first fragment that parsed was taken for the answer, and the
// skip failed with "$.events is required." whatever stood further on.
//
// `minFit`: with `prefer`, the least fit a value must have to be returned at
// all (the caller is reading something that is not an answer, and wants the
// whole contract or nothing).
// `fullFit`: the fit of a value that has everything the contract requires. A
// value found by reading on past a bracket the text left open counts only at
// that fit, so a piece of an answer that was cut off is never taken for it.
const MISSHAPEN_ANSWER_SHARE = 0.5;

export const extractJsonPayload = (rawText, { prefer = null, minFit = 0, fullFit = Infinity } = {}) => {
  // Reasoning models (and several Ollama chat templates) prepend a think block
  // the strict parser chokes on; the answer follows it.
  const text = stripBeforeSentinel(rawText)
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^[\s\S]*?<\/think>/i, "")
    .trim();

  if (typeof prefer === "function") {
    const fitOf = (value) => {
      const fit = Number(prefer(value));
      return Number.isFinite(fit) ? fit : 0;
    };
    const whole = lenientJsonParse(text);
    // The whole text is one value: that is the answer, fitting or not.
    if (whole && minFit <= 0) return whole;
    if (whole && fitOf(whole) >= minFit) return whole;
    const parsedInOrder = [];
    for (const fence of text.matchAll(/```[a-z]*\s*([\s\S]*?)```/gi)) {
      const parsed = fence[1] ? lenientJsonParse(fence[1].trim()) : null;
      if (parsed && typeof parsed === "object") parsedInOrder.push({ parsed, inner: false, chars: fence[1].length });
    }
    const { candidates, repairs } = orderedJsonCandidates(text, { readOn: true });
    for (const candidate of [...candidates, ...repairs.map((repair) => ({ text: repair, inner: false }))]) {
      const parsed = lenientJsonParse(candidate.text);
      if (parsed && typeof parsed === "object") parsedInOrder.push({ parsed, inner: candidate.inner, chars: candidate.text.length });
    }
    let best = null;
    let bestFit = 0;
    for (const { parsed, inner } of parsedInOrder) {
      const fit = fitOf(parsed);
      if (inner && fit < fullFit) continue;
      if (fit > 0 && fit >= bestFit) {
        best = parsed;
        bestFit = fit;
      }
    }
    if (best && bestFit >= minFit) return best;
    if (minFit > 0) return null;
    // Nothing fits. The answer in the wrong shape, if one value is most of the
    // text; otherwise nothing, and never a scrap.
    const largest = parsedInOrder
      .filter((entry) => !entry.inner)
      .sort((a, b) => b.chars - a.chars)[0];
    return largest && largest.chars >= text.length * MISSHAPEN_ANSWER_SHARE ? largest.parsed : null;
  }

  const direct = lenientJsonParse(text);
  if (direct) return direct;

  // Any fenced block, not just ```json — small models label fences ```JSON,
  // ```javascript, or not at all.
  for (const fence of text.matchAll(/```[a-z]*\s*([\s\S]*?)```/gi)) {
    const parsed = fence[1] ? lenientJsonParse(fence[1].trim()) : null;
    if (parsed && typeof parsed === "object") return parsed;
  }

  for (const candidate of balancedJsonCandidates(text)) {
    const parsed = lenientJsonParse(candidate);
    if (parsed && typeof parsed === "object") return parsed;
  }

  return null;
};
