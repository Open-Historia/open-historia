/*! Bounded optional provider diagnostics; absent measurements remain unknown. */
import { normalizeTransportEvent } from "../transportDiagnostics.js";
const number = v => typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
const text = v => typeof v === "string" ? v.trim().slice(0,160) : "";
const METRIC_KEYS = ["promptTokens","outputTokens","totalTokens","cachedTokens","cacheWriteTokens","thinkingTokens","estimatedRequestTokens","outputLimitTokens","firstByteMs","providerResponses","elapsedMs","systemChars","userChars","replyChars"];
export const PW_CALL_METRIC_LIMIT = 512;
export const normalizePoliticalWorldCallMetric = row => {
  const call = number(row?.call);
  if (!call) return null;
  const out = { call, type: text(row.type), outcome: ["error","empty"].includes(row.outcome) ? row.outcome : "answered" };
  if(["foundations","substance","behavior"].includes(row.actorStage))out.actorStage=row.actorStage;
  for (const key of ["provider","model","outputLimitSource"]) if (text(row[key])) out[key] = text(row[key]);
  for (const key of METRIC_KEYS) if (number(row[key]) !== undefined) out[key] = number(row[key]);
  for (const key of ["stoppedAtOutputLimit","streamEndedUnmarked"]) if (typeof row[key] === "boolean") out[key] = row[key];
  if (["tool","text","empty","reasoning-only"].includes(row.answerKind)) out.answerKind = row.answerKind;
  if (Array.isArray(row.transportEvents)) out.transportEvents = row.transportEvents.slice(0,48).map(normalizeTransportEvent).filter(Boolean);
  if (Array.isArray(row.targets)) out.targets = [...new Set(row.targets.map(text).filter(Boolean))].slice(0,48);
  return out;
};
export const normalizePoliticalWorldCallMetrics = rows => {
  const byCall = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const metric = normalizePoliticalWorldCallMetric(row);
    if (metric) byCall.set(metric.call,metric);
  }
  return [...byCall.values()].sort((a,b)=>a.call-b.call).slice(-PW_CALL_METRIC_LIMIT);
};
