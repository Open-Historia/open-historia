/*! Shared scenario/game prompt editing; technical templates remain app-owned. */
import {guidanceSegmentsFor} from "./promptGuidance.js";

export const promptPackFromImport = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Prompt import must be a JSON object.");
  }

  const candidate =
    value.data?.prompts && typeof value.data.prompts === "object" && !Array.isArray(value.data.prompts)
      ? value.data.prompts
      : value.prompts && typeof value.prompts === "object" && !Array.isArray(value.prompts)
        ? value.prompts
        : value;

  if (!("promptModel" in candidate) && !("guidance" in candidate)) {
    throw new Error("That file does not contain an Open Historia prompt pack.");
  }

  return candidate;
};

export function patchPromptGuidance(pack, section, segmentId, value) {
  const segments=guidanceSegmentsFor(section?.key);
  if(!segments.length || section.type!==(["advisor","leader"].includes(section.key)?"root":"task") || (segmentId!==null&&!segments.some(s=>s.id===segmentId)) || (value!==null&&typeof value!=="string"))throw new Error("Unknown editable prompt passage.");
  const guidance = pack?.guidance ?? { advisor: {}, leader: {}, tasks: {} };
  const bucket =
    section.type === "root" ? guidance[section.key] ?? {} : guidance.tasks?.[section.key] ?? {};
  let nextBucket = {};
  if (segmentId !== null) {
    nextBucket = { ...bucket };
    if (value === null) delete nextBucket[segmentId];
    else nextBucket[segmentId] = value;
  }
  const nextGuidance =
    section.type === "root"
      ? { ...guidance, [section.key]: nextBucket }
      : { ...guidance, tasks: { ...(guidance.tasks ?? {}), [section.key]: nextBucket } };
  return { ...pack, guidance: nextGuidance };
}
