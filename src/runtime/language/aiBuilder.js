/*! Open Historia — "Describe it": a program written from the player's words © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The player says in words what they want (an achievement, a scripted event,
// a mod's program); ONE request to the player's own AI connection asks for the
// program in the language's TEXT form, which is compact and the kind of thing
// models write well, with the language reference of that kind and the
// scenario's names (names only, never ids: language/reference.js). The game
// reads and checks the answer (language/text.js, check.js); if it fails, ONE
// repair request goes back with the exact errors, at their lines. Nothing is
// ever saved here: the result goes back to the editor, which opens it as
// blocks for the player to look at, and to Save or discard.
//
// "Change it with words": the program's current text goes with the request,
// and the edited program comes back the same way.
//
// At most two requests, ever (requests are scarce: a free tier counts them).
// The request itself is the caller's (`callModel`, with callAI's shape:
// (system, messages, options) => text): the page hands in the player's own
// connection (Game/AI/main.jsx callAI); the tests a fake that counts.
//
// Pure, and loads in plain Node.

// i18n-ignore: the whole of this file's words are the model's.
import { checkProgram } from "./check.js";
import { languageReference } from "./reference.js";
import { locateProblem, parseProgramText, printProgramText } from "./text.js";
import { PROBLEM_TEXT } from "./problems.js";

export const AI_BUILDER_TASK_KEY = "programBuilder";
export const AI_BUILDER_MOST_REQUESTS = 2;
export const AI_BUILDER_MAX_TOKENS = 6000;
export const REQUEST_MOST_CHARS = 2000;

// i18n-ignore: the model's words.
// What the model is asked to write, for every kind of program the language has
// (aiBuilder.test.js holds it to vocabulary.js PROGRAM_KINDS).
export const DESCRIBE_KIND_NAMES = Object.freeze({
  achievement: "an achievement",
  event: "a scripted event",
  mod: "a mod's program",
  stage: "a program for a mod's stage (sprites, frames, keys)",
});

// The program's text inside an answer: the first ``` block, else the whole answer.
export const programTextOf = (answer) => {
  const text = String(answer ?? "").replace(/\r\n?/g, "\n");
  const fence = /```[a-zA-Z-]*\n([\s\S]*?)```/.exec(text);
  return (fence ? fence[1] : text).trim();
};

// i18n-ignore: the model's words.
export const buildDescribeSystemPrompt = (kind, names) => [
  `You write programs for Open Historia, a grand-strategy game. Write ${DESCRIBE_KIND_NAMES[kind] ?? DESCRIBE_KIND_NAMES.achievement} in the game's own small scripting language, exactly as the reference below defines it. It is NOT JavaScript: use only the words, values and actions listed.`,
  "Answer with the program only, in one ```oh block, with short // comments where they help a reader. No explanation outside the block.",
  "",
  languageReference(kind, { names }),
].join("\n");

// i18n-ignore: the model's words.
const describeUserMessage = (request, currentText) => (currentText
  ? `Here is the program as it is now:\n\`\`\`oh\n${currentText.trim()}\n\`\`\`\n\nChange it as follows, and give back the whole program: ${request}`
  : `Write a program that does this: ${request}`);

// The errors of a reading, each in words at its line, for the repair request.
export const describeReading = (reading) => {
  if (reading.parseError) {
    const error = reading.parseError;
    return [`Line ${error.line}, column ${error.col}: ${error.message}`];
  }
  return reading.problems.slice(0, 12).map((problem) => {
    const where = problem.line ? `Line ${problem.line}: ` : "";
    return `${where}${PROBLEM_TEXT[problem.code] ?? problem.code}${problem.detail ? ` (${problem.detail})` : ""}`;
  });
};

// Text read and checked as a program of `kind`: { ok, program, text, parseError?, problems }.
// `extraCheck(program)` → [problem]: what the caller also requires (an
// achievement's form, a mod's figures), in the checker's shape.
export const readProgramText = (text, { kind = "achievement", extraCheck = null } = {}) => {
  const parsed = parseProgramText(text, { kind });
  if (!parsed.ok) return { ok: false, program: null, text, parseError: parsed.error, problems: [] };
  const checked = checkProgram(parsed.program, { kind });
  const lineOf = (from) => String(text).slice(0, from).split("\n").length;
  const problems = [...checked.problems, ...(checked.ok && typeof extraCheck === "function" ? extraCheck(checked.program) ?? [] : [])].map((problem) => {
    const place = locateProblem(parsed, problem.path);
    return place ? { ...problem, from: place.from, to: place.to, line: lineOf(place.from) } : problem;
  });
  return { ok: checked.ok && problems.length === 0, program: checked.ok ? checked.program : parsed.program, text, problems };
};

// Writes (or changes) a program from the player's words.
//   kind        "achievement" | "event" | "mod"
//   request     the player's words
//   names       the scenario's names (language/reference.js), names only
//   current     the program as it is (for "Change it with words"), or null
//   callModel   (system, messages, options) => answer text
// → { ok, program, text, requests, problems, parseError?, error? }
export const describeProgram = async ({ kind = "achievement", request = "", names = null, current = null, callModel, extraCheck = null, signal = null } = {}) => {
  const words = String(request ?? "").trim().slice(0, REQUEST_MOST_CHARS);
  if (!words) return { ok: false, requests: 0, error: "empty-request", problems: [] };
  if (typeof callModel !== "function") return { ok: false, requests: 0, error: "no-connection", problems: [] };
  const system = buildDescribeSystemPrompt(kind, names);
  const currentText = current ? printProgramText(current) : "";
  const messages = [{ role: "user", parts: [{ text: describeUserMessage(words, currentText) }] }];
  // i18n-ignore: the debug log's label.
  const options = { taskKey: AI_BUILDER_TASK_KEY, logLabel: `describe it: ${kind}`, languageMode: "none", maxTokens: AI_BUILDER_MAX_TOKENS, ...(signal ? { signal } : {}) };
  let requests = 0;
  let answer;
  try {
    requests += 1;
    answer = await callModel(system, messages, options);
  } catch (error) {
    return { ok: false, requests, error: "request-failed", message: String(error?.message || error).slice(0, 400), problems: [] };
  }
  let text = programTextOf(typeof answer === "string" ? answer : answer?.rawText);
  let reading = readProgramText(text, { kind, extraCheck });
  if (reading.ok) return { ...reading, requests };
  // ONE repair: the answer and its exact errors.
  // i18n-ignore: the model's words.
  const repair = [
    ...messages,
    { role: "model", parts: [{ text: `\`\`\`oh\n${text}\n\`\`\`` }] },
    { role: "user", parts: [{ text: `The game could not use that program:\n${describeReading(reading).map((line) => `- ${line}`).join("\n")}\nGive back the whole corrected program, in one \`\`\`oh block, using only the words of the reference.` }] },
  ];
  try {
    requests += 1;
    // i18n-ignore: the debug log's label.
    const repairLabel = `describe it: ${kind} (repair)`;
    answer = await callModel(system, repair, { ...options, logLabel: repairLabel });
  } catch (error) {
    return { ...reading, ok: false, requests, error: "request-failed", message: String(error?.message || error).slice(0, 400) };
  }
  text = programTextOf(typeof answer === "string" ? answer : answer?.rawText);
  reading = readProgramText(text, { kind, extraCheck });
  return { ...reading, requests, ...(reading.ok ? {} : { error: "still-wrong" }) };
};
