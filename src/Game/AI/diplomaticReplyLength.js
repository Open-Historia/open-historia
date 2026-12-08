// Match the existing bilateral average-length convention using actual
// player-authored speech rather than asking a multi-speaker model to count.
import { MESSAGE_MAX_CHARS } from "./chatActions.js";

const fold = value => String(value ?? "").trim().toLowerCase();
export const groupReplyLengthDirective = ({ messages = [], player = "", threadOwner = "", speakers = [], playerMessage = "" } = {}) => {
  const who = fold(player);
  if (!who || !String(playerMessage).trim()) return "";
  const own = messages.filter(row => {
    const speaker = fold(row?.speaker || row?.code);
    return ["user", "leader"].includes(row?.role) && (speaker === who || (!speaker && row.role === "user" && fold(threadOwner || player) === who))
      && typeof row.text === "string" && row.text.trim();
  });
  const targets = speakers.map(speaker => {
    const visible = own.filter(row => Array.isArray(row.heardBy) && row.heardBy.some(name => fold(name) === fold(speaker)));
    const lengths = (visible.length ? visible.map(row => row.text.length) : [String(playerMessage).length]);
    const target = Math.min(MESSAGE_MAX_CHARS, Math.round(lengths.reduce((sum, length) => sum + length, 0) / lengths.length));
    return `- ${speaker}: about ${target} characters (${Math.round(target * 0.9)}–${Math.min(MESSAGE_MAX_CHARS, Math.round(target * 1.1))})`;
  });
  return targets.length ? ["[Reply Length — per government]", ...targets,
    "These are the average lengths of the human player's own messages heard by each government, not a shared budget to divide between participants. For a substantive reply, match that scale as in bilateral diplomacy, including a complete response to the relevant proposals. Shorter replies and silence remain valid when there is little to add; do not pad, duplicate other speakers, or force everyone to answer. This calibration supersedes generic brevity guidance."
  ].join("\n") : "";
};
