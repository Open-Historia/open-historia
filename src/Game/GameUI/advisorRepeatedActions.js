/*! Classify only the engine's two duplicate notices, including older saved replies.
 * No lookup in today's queue: it may have changed since that conversation. */
const recent = /^"(.+)" was carried out in a recent skip, so no new proposal was offered\.$/su;
const pending = /^"(.+)" is already queued \(([^\r\n]+)\), so no new proposal was offered\.$/su;
export const classifyActionProblems = problems => {
  const resolved = new Set();
  const queued = new Set();
  const errors = [];
  for (const problem of Array.isArray(problems) ? problems : []) {
    const text = String(problem ?? "").trim();
    const done = recent.exec(text);
    const plan = pending.exec(text);
    if (done) resolved.add(done[1]);
    else if (plan) queued.add(plan[1]);
    else if (text) errors.push(text);
  }
  return { resolved: [...resolved], queued: [...queued], errors };
};

export const alternativesPrompt = "Suggest distinct next steps for review. Check the queue and recent turns first. Do not repeat or rename these actions. If no further step is needed, explain why.";
export const composeAlternatives = (input, message, titles) => {
  const quoted = [...new Set(titles)].map(name => "• " + String(name).replace(/\s+/gu, " ").trim()).join("\n");
  const prompt = message + "\n" + quoted;
  const current = String(input ?? "");
  if (current.trimEnd().endsWith(prompt)) return current;
  return current.trim() ? current.trimEnd() + "\n\n" + prompt : prompt;
};
