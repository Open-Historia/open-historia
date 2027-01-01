/*! Open Historia — one reply to a signed offer. AGPL-3.0-or-later. */
import { stripBeforeSentinel, unwrapMimickedToolCall } from "./jsonSalvage.js";

const decisions = ["accept", "decline", "counter", "defer"];
const fields = {
  decision: { type: "string", enum: decisions },
  counterTerms: { type: "string", description: "Only for a counter. A single complete revised terms record, otherwise an empty string." },
  reply: { type: "string", description: "Your public answer to the other government in its language, with a brief reason." },
  memorySummary: { type: "string", description: "Complete, updated private memory of this conversation in the same language." },
  reaction: { type: "string", description: "One emoji, or an empty string." },
};

export const peaceDecisionTool = {
  name: "answer_peace_offer",
  description: "Give your own country's decision on the standing offer together with its message.",
  schema: { type: "object", properties: fields, required: Object.keys(fields), additionalProperties: false },
};

export function peaceInstruction({ speakingAs, playerCountry, peaceTurn }) {
  return [
    "Respond only as " + speakingAs + " to " + playerCountry + ". Read the dated note before the transcript. Keep actual commitments. Preserve both sides’ explicit limits. Reassess provisional demands in light of today's front.",
    peaceTurn,
    "Return one answer_peace_offer result. The style and language rules apply to reply and memorySummary. The other fields use the exact codes given here.",
    "decision = accept signs the EXACT offer immediately and unconditionally. decline rejects it. counter submits revised terms for the other side to sign. defer leaves the proposal open only if clarification is essential or the letter is unrelated.",
    "counterTerms must be empty unless decision is counter. Never counter with the original terms. A condition requires a counter.",
    "reply: state your decision and one political reason in the player's language. Why is it in your country's interest? The game prints the exact terms separately. No figures, dates, terms, labels or hidden lines in reply.",
    "memorySummary: keep the complete thread memory under 1200 characters. Preserve each side’s firm limits, any explicit reversals, refusals, deadlines and commitments. Record the decision, never invent implementation or a signature by the other party.",
    "reaction: one emoji if warranted, otherwise empty.",
  ].join("\n");
}

// Re-enter the ordinary envelope reader so that speaker, conditions, names
// and authority get exactly the same checks as a plain diplomatic reply.
// No inferred decisions, repairs to truncated JSON or fallback to another
// action embedded in one of the fields.
export function peaceEnvelope(response) {
  const raw = stripBeforeSentinel(typeof response === "string" ? response : response?.rawText).trim();
  let payload = response?.toolInput;
  if (!payload) {
    const block = raw.match(/^\x60{3}(?:json)?\s+([\s\S]+?)\s+\x60{3}$/iu);
    if (!block && !/^(?:\{|\[\s*[{[]|\x60)/u.test(raw)) {
      if (/^(?:<|[\s\S]*\{\s*"(?:decision|counterTerms|reply|memorySummary)")/u.test(raw)) throw invalid();
      return raw;
    }
    try {
      payload = unwrapMimickedToolCall(JSON.parse(block?.[1] ?? raw), peaceDecisionTool.name);
    } catch {
      throw invalid();
    }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      Object.entries(payload).some(([k, v]) => !Object.hasOwn(fields, k) || typeof v !== "string" || embedded.test(v))) throw invalid();
  const { decision, reply, counterTerms, memorySummary = "", reaction = "" } = payload;
  if (!decisions.includes(decision) || !reply?.trim() || typeof counterTerms !== "string" ||
      /[\r\n\u2028\u2029]/u.test(counterTerms) || (decision === "counter") !== Boolean(counterTerms.trim())) throw invalid();
  return [
    decision === "defer" ? "" : "PEACE:" + decision + (decision === "counter" ? " " + counterTerms.trim() : ""),
    reply.trim(),
    memorySummary.trim() && "DIPLOMATIC_MEMORY:" + memorySummary.trim(),
    /^\S{1,16}$/u.test(reaction) && "REACTION:" + reaction,
  ].filter(Boolean).join("\n");
}

const embedded = /(?:^\s*(?:\*\*)?(?:AGREED|TREATY|PEACE)|DIPLOMATIC_MEMORY|REACTION)\s*:/imu;
const invalid = () => new Error("The diplomatic reply did not contain a valid decision.");
